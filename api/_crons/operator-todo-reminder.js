/**
 * CocoTripKR — 운영자 일일 To-do 알림 (PR-G)
 *
 * 2026-12-22: 예약 실행(KST 10:00)을 껐다. 건수는 08:30 아침 요약(morning-briefing)이 한 통에 싣고,
 * 건별 목록은 관리자 화면(/admin/decisions "챙길 일")이 dryRun 으로 읽는다. 이 job 은 수동 실행용으로 남는다.
 *
 * 검출 항목 (각 컬렉션별):
 *   a) bookings.couponWarning 가 있는 booking — 쿠폰 race fix 후 자동 환불 못한 케이스 (수동 환불)
 *   b) cs_tickets.status='open' AND createdAt > 24h 경과 — 미답변 CS
 *   c) plan_complaints.status='open' AND createdAt > 24h — 미응답 신고
 *   d) users 가입 후 1h+ AND coupons 0건 AND onboardingCouponsIssued≠true — 가입 쿠폰 0건
 *   e) bookings status='CONFIRMED' AND createdAt > 24h AND voucher 미발송 — booking-processor
 *      처리 누락 (voucher/email 미발송). 1차 시그널: `voucherSentAt` 비어있음 (PR-L 도입).
 *      2차 fallback: 기존 booking (PR-L 이전) 은 `voucherSentAt` 미보유 → `bookingRef`
 *      누락을 backward-compat proxy 로 병행 검출. 둘 다 비면 미발송으로 분류.
 *   f) bookings status='CANCELED' OR 'REFUNDED' AND refundRequestedAt > 24h AND refundedAt 비어있음
 *      — 환불 요청 후 미처리. 현재 자동 환불이라 거의 0건이지만 manual-payment / 결제 누락
 *      케이스 cover.
 *
 *   h) 투어나 들르는 곳이 쉬는 날의 예약인데 손님이 다른 길에 동의한 기록이 없음 — 휴무표보다 먼저 받은 예약, 수동 예약.
 *      손님과 정한 뒤 배차 메모에 '길 확정: …'을 적으면 빠진다.
 *
 * 모두 0건이면 메시지 발송 X (조용한 날).
 *
 * 컬렉션 미존재 시 graceful skip (CLAUDE.md 정신).
 *
 * 운영자 manual trigger:
 *   GET /api/cron-runner?job=operator-todo-reminder
 *   GET /api/cron-runner?job=operator-todo-reminder&dryRun=1
 */

import { initAdminDb } from '../_shared/firebase-admin.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { isNotificationSuppressed } from '../_shared/preview-notification-policy.js';
import { notifyOperatorLong } from '../_shared/operator-alerts.js';
import { captureError } from '../_shared/sentry.js';
import { isKnownTestBooking } from '../_shared/booking-test-flags.js';
import { tripDayCheck } from '../_shared/closed-days.js';
import { isOnboardingPromoOpen } from '../onboarding-coupons.js';
import { bookingAt, planAt } from '../_shared/decision-card.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// (e) 처리 누락 — 이 기간 안의 건만 건별로 나열하고, 더 오래된 건은 건수만 한 줄로 알린다(2026-10-23).
export const UNPROCESSED_RECENT_DAYS = 30;
// (e) CONFIRMED 예약 스캔 — 페이지 크기·최대 건수. orderBy 없이 startAfter(마지막 문서)로 넘긴다(복합 인덱스 회피).
const UNPROCESSED_PAGE_SIZE = 200;
const UNPROCESSED_MAX_SCAN = 1000;
// 오래된(30일+) 실제 미처리 건의 식별자 보존 상한 — 텔레그램엔 건수만, ID 는 dryRun 응답·일반 실행 응답의 staleItems 로.
const STALE_ITEMS_MAX = 50;

function todayKSTLabel() {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 10);
}

/**
 * Firestore Timestamp / Date / string 통합 변환 → ms epoch.
 */
function tsToMs(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return new Date(v).getTime();
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v.seconds) return v.seconds * 1000;
  if (v instanceof Date) return v.getTime();
  return 0;
}

// ── (a) 쿠폰 race warning — 수동 환불 대상 ──────────────────────────
async function fetchCouponWarnings(db) {
  try {
    const snap = await db.collection('bookings')
      .where('couponWarning', '!=', null)
      .limit(50)
      .get();
    const items = [];
    snap.forEach((doc) => {
      const b = doc.data();
      // 이미 환불 처리된 건은 스킵
      if (b.status === 'REFUNDED' || b.refundedAt) return;
      items.push({
        bookingRef: b.bookingRef || doc.id,
        go: bookingAt(b.bookingRef || doc.id),
        userEmail: b.bookerEmail || b.userEmail || b.payerEmail || '-',
        couponWarning: b.couponWarning || '-',
        amountUSD: b.amountUSD || '-',
      });
    });
    return { items };
  } catch (err) {
    console.warn('[operator-todo] couponWarning query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── (b) 미답변 CS 티켓 (24h+) ──────────────────────────────────────
async function fetchOverdueCSTickets(db) {
  try {
    const cutoffMs = Date.now() - DAY_MS;
    const snap = await db.collection('cs_tickets')
      .where('status', '==', 'open')
      .limit(50)
      .get();
    const items = [];
    snap.forEach((doc) => {
      const t = doc.data();
      const createdMs = tsToMs(t.createdAt);
      if (createdMs && createdMs <= cutoffMs) {
        items.push({
          ticketId: doc.id.slice(0, 12),
          userEmail: t.userEmail || t.email || '-',
          subject: (t.subject || t.title || t.firstMessage || '').slice(0, 60),
          ageHours: Math.round((Date.now() - createdMs) / HOUR_MS),
        });
      }
    });
    return { items };
  } catch (err) {
    console.warn('[operator-todo] cs_tickets query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── (c) 미응답 plan 신고 (24h+) ────────────────────────────────────
async function fetchOverdueComplaints(db) {
  try {
    const cutoffMs = Date.now() - DAY_MS;
    const snap = await db.collection('plan_complaints')
      .where('status', '==', 'open')
      .limit(50)
      .get();
    const items = [];
    snap.forEach((doc) => {
      const c = doc.data();
      const createdMs = tsToMs(c.createdAt);
      if (createdMs && createdMs <= cutoffMs) {
        items.push({
          complaintId: doc.id.slice(0, 12),
          planId: (c.planId || '').slice(0, 16),
          go: planAt(c.planId),
          reason: c.reason || '-',
          ageHours: Math.round((Date.now() - createdMs) / HOUR_MS),
        });
      }
    });
    return { items };
  } catch (err) {
    console.warn('[operator-todo] plan_complaints query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── (d) 가입 쿠폰 0건 신규 회원 ────────────────────────────────────
export async function fetchUsersMissingOnboardingCoupons(db) {
  try {
    const cutoffMs = Date.now() - HOUR_MS; // 가입 후 1h+
    // 신규 회원 위주로 최근 200명만 스캔 — 가입 시점 ASC 정렬 시 인덱스 필요해서
    // 단순 fetch + 클라이언트 필터.
    const snap = await db.collection('users')
      .limit(200)
      .get();

    const items = [];
    for (const doc of snap.docs) {
      const u = doc.data();
      if (u.onboardingCouponsIssued === true) continue;
      const createdMs = tsToMs(u.createdAt || u.signupAt);
      if (!createdMs || createdMs > cutoffMs) continue; // 가입한 지 1h 미만이면 시간 더 줌
      // 2026-10-23: 프로모 마감 **뒤** 가입자는 쿠폰 0건이 정상(onboarding-coupons.js 가 발급하지 않는다) → 제외.
      //   기간 안에 가입했는데 0건이면 진짜 누락이라 계속 보고한다(전역 마감 여부가 아니라 가입 시각 기준).
      if (!isOnboardingPromoOpen(createdMs)) continue;

      // 7일 이상 된 회원은 더 이상 자동 알림 안 함 (큐 누적 방지) — 운영자 backlog
      // 정리는 manually 처리. 최근 7일 내 가입자만 알림 대상.
      const sevenDaysAgoMs = Date.now() - 7 * DAY_MS;
      if (createdMs < sevenDaysAgoMs) continue;

      // coupons 서브컬렉션 카운트
      try {
        const couponsSnap = await doc.ref.collection('coupons').limit(1).get();
        if (!couponsSnap.empty) continue; // 이미 쿠폰 있음
      } catch (subErr) {
        console.warn('[operator-todo] coupons subcollection check failed for', doc.id, subErr.message);
        continue;
      }

      items.push({
        uid: doc.id.slice(0, 12),
        email: u.email || '-',
      });
      if (items.length >= 20) break; // 메시지 길이 cap
    }
    return { items };
  } catch (err) {
    console.warn('[operator-todo] users query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── (e) booking-processor 처리 누락 (24h+) ─────────────────────────
// PR-L: 1차 시그널은 `voucherSentAt` 빈 booking. PR-L 이전 booking 은 해당 필드
// 미존재 → `bookingRef` 누락 backward-compat proxy 병행. 둘 중 하나라도 채워져
// 있으면 정상 처리된 booking 으로 간주 (false positive 방지).
export async function fetchUnprocessedBookings(db) {
  try {
    const cutoffMs = Date.now() - DAY_MS;
    // 2026-10-23: 5월 Braintree 테스트 예약 18건(4100h+, voucherSentAt·bookingRef 없음)이 매일 건별로 재보고됐다.
    //   명시적 테스트 신호(sandbox·admin-bypass·TEST-/ADMIN-BYPASS-)는 제외. 30일보다 오래된 실제 미처리 건은
    //   숨기지 않고 **건수만**(staleCount) 알린다 — 예전엔 limit(100) 한 페이지만 봐서 오래된 건이 앞을 채우면
    //   최근 실제 누락이 보이지 않았다 → 페이지 처리(최대 UNPROCESSED_MAX_SCAN 건).
    //   식별자는 staleItems(doc.id 전체, 최대 STALE_ITEMS_MAX)로 남긴다 — /admin/reconciliation 은 최신 50건만 봐서
    //   오래된 건을 찾을 수 없다. 상한에 걸려 멈추면 scanIncomplete 로 "이후 건 미확인" 을 알린다.
    const recentCutoffMs = Date.now() - UNPROCESSED_RECENT_DAYS * DAY_MS;
    const items = [];
    const staleItems = [];
    let staleCount = 0;
    let scanned = 0;
    let last = null;
    while (scanned < UNPROCESSED_MAX_SCAN) {
      let query = db.collection('bookings')
        .where('status', '==', 'CONFIRMED')
        .limit(UNPROCESSED_PAGE_SIZE);
      if (last) query = query.startAfter(last);
      const snap = await query.get();
      if (snap.empty) break;
      snap.forEach((doc) => {
        const b = doc.data();
        const createdMs = tsToMs(b.createdAt);
        if (!createdMs || createdMs > cutoffMs) return;
        if (isKnownTestBooking(doc.id, b)) return;
        // 1차: voucherSentAt 가 채워져 있으면 정상 처리된 booking
        const hasVoucherSent = !!b.voucherSentAt;
        if (hasVoucherSent) return;
        // 2차 (backward-compat): PR-L 이전 booking 은 voucherSentAt 미존재.
        // bookingRef 가 채워져 있으면 booking-processor 가 돌았다고 간주.
        const hasBookingRef = !!(b.bookingRef && String(b.bookingRef).trim());
        if (hasBookingRef) return;
        if (createdMs < recentCutoffMs) {
          staleCount += 1;
          if (staleItems.length < STALE_ITEMS_MAX) {
            staleItems.push({
              orderID: doc.id,
              userEmail: b.bookerEmail || b.userEmail || b.payerEmail || '-',
              amountUSD: b.amountUSD || '-',
              ageHours: Math.round((Date.now() - createdMs) / HOUR_MS),
            });
          }
          return;
        }
        items.push({
          orderID: doc.id.slice(0, 16),
          userEmail: b.bookerEmail || b.userEmail || b.payerEmail || '-',
          amountUSD: b.amountUSD || '-',
          ageHours: Math.round((Date.now() - createdMs) / HOUR_MS),
          // 진단용 — 운영자가 voucherFailedAt 조회 시 원인 파악
          voucherError: b.voucherError ? String(b.voucherError).slice(0, 80) : null,
        });
      });
      scanned += snap.size;
      last = snap.docs[snap.docs.length - 1];
      if (snap.size < UNPROCESSED_PAGE_SIZE) break;
    }
    // 상한에 걸려 멈췄을 때만 남은 건이 있는지 1건 더 본다(정확히 상한 건수면 미완 아님).
    let scanIncomplete = false;
    if (scanned >= UNPROCESSED_MAX_SCAN && last) {
      const probe = await db.collection('bookings')
        .where('status', '==', 'CONFIRMED')
        .startAfter(last)
        .limit(1)
        .get();
      scanIncomplete = !probe.empty;
    }
    return { items, staleCount, staleItems, scanIncomplete };
  } catch (err) {
    console.warn('[operator-todo] unprocessed bookings query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── (f) 환불 요청 미처리 (24h+) ────────────────────────────────────
async function fetchUnprocessedRefunds(db) {
  try {
    // refundRequestedAt 필드는 manual-payment-request 등에서 향후 추가될 수 있음.
    // 현재는 cancelBooking.js 가 즉시 환불 처리하므로 거의 0건.
    // refundRequestedAt 이 있고 refundedAt 이 없으면 미처리로 분류.
    const cutoffMs = Date.now() - DAY_MS;
    const snap = await db.collection('bookings')
      .where('refundRequestedAt', '!=', null)
      .limit(50)
      .get();
    const items = [];
    snap.forEach((doc) => {
      const b = doc.data();
      if (b.refundedAt) return; // 처리됨
      const reqMs = tsToMs(b.refundRequestedAt);
      if (!reqMs || reqMs > cutoffMs) return;
      items.push({
        bookingRef: b.bookingRef || doc.id,
        go: bookingAt(b.bookingRef || doc.id),
        userEmail: b.bookerEmail || b.userEmail || b.payerEmail || '-',
        amountUSD: b.amountUSD || '-',
        ageHours: Math.round((Date.now() - reqMs) / HOUR_MS),
      });
    });
    return { items };
  } catch (err) {
    console.warn('[operator-todo] refund requests query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── (g) 미답변 차터 문의 (24h+) ────────────────────────────────────
// charter_inquiries 는 cs_tickets 와 별도 컬렉션 (Bus/VIP 견적 상담폼, inquiry-submit.js).
// status 'NEW'|'pending' + createdAt 24h+ = 미답변. 차터는 고단가(₩33k~110k/h)라 방치 = 매출 손실.
// telegram /inquiries 명령은 status 만 보고 24h 게이트가 없어 매일 누적 — 여기서 24h+ 만 to-do 화.
async function fetchOverdueCharterInquiries(db) {
  try {
    const cutoffMs = Date.now() - DAY_MS;
    const snap = await db.collection('charter_inquiries')
      .where('status', 'in', ['NEW', 'pending'])
      .limit(50)
      .get();
    const items = [];
    snap.forEach((doc) => {
      const c = doc.data();
      const createdMs = tsToMs(c.createdAt);
      if (createdMs && createdMs <= cutoffMs) {
        items.push({
          inquiryId: String(c.inquiryId || doc.id).slice(0, 12),
          email: c.email || '-',
          vehicle: c.vehicle || '-',
          eventDate: c.eventDate || '-',
          ageHours: Math.round((Date.now() - createdMs) / HOUR_MS),
        });
      }
    });
    return { items };
  } catch (err) {
    console.warn('[operator-todo] charter_inquiries query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── (h) 투어나 들르는 곳이 쉬는 날의 예약 ──────────
const ROUTE_PAGE_SIZE = 200;
const ROUTE_MAX_PAGES = 20;
/** 운영자가 손님과 정한 뒤 배차 메모에 적는 말. "답변 기다리는 중"이나 "길 확정: 답변 대기" 같은 메모로는 빠지지 않는다. */
const ROUTE_SETTLED = /길\s*확정\s*[:：]\s*(?!\s|.*(?:대기|기다|미정|아직|확인\s*중))\S/;
const ROUTE_ASK = {
  ask: '오두산이 쉬는 날. 손님께 마장호수로 가도 되는지 여쭤 주세요',
  closed: '투어가 쉬는 날. 손님과 다른 날이나 다른 코스를 정해 주세요',
};
const ROUTE_HOW = "정해지면 배차 메모에 '길 확정: 마장호수'처럼 적어 주세요";

export async function fetchRouteChecks(db) {
  try {
    const items = [];
    let last = null;
    for (let page = 0; page < ROUTE_MAX_PAGES; page += 1) {
      // 앞으로 떠날 예약만 읽는다(칸 하나라 복합 인덱스가 필요 없다). 상품은 읽은 뒤 가린다.
      let query = db.collection('bookings').where('tourDate', '>=', todayKSTLabel()).limit(ROUTE_PAGE_SIZE);
      if (last) query = query.startAfter(last);
      const snap = await query.get();
      snap.forEach((doc) => {
        const b = doc.data();
        const check = b.status === 'CONFIRMED' && !isKnownTestBooking(doc.id, b) && !ROUTE_SETTLED.test(String(b.dispatchMemo || '')) && tripDayCheck(b);
        if (check) items.push({ bookingRef: b.bookingRef || doc.id, tourDate: b.tourDate, kind: check.kind });
      });
      if (snap.size < ROUTE_PAGE_SIZE) return { items: items.sort((x, y) => x.tourDate.localeCompare(y.tourDate)) };
      last = snap.docs[snap.docs.length - 1];
    }
    // 다 못 읽었으면 본 것은 알리고, 못 읽은 것이 있다고도 알린다.
    return { items, skipped: true, error: 'SCAN_LIMIT' };
  } catch (err) {
    console.warn('[operator-todo] route check query failed:', err.message);
    return { items: [], error: err.message, skipped: true };
  }
}

// ── 메시지 빌드 ──────────────────────────────────────────────────────
export function buildMessage({
  couponWarnings, csTickets, complaints, missingCoupons, unprocessedBookings, refundRequests,
  charterInquiries,
  routeChecks,
  unprocessedStaleCount = 0,
  scanIncomplete = false,
  collectionMissing,
}) {
  const totalCount =
    (Number(unprocessedStaleCount) || 0) +
    (couponWarnings?.length || 0) +
    (csTickets?.length || 0) +
    (complaints?.length || 0) +
    (missingCoupons?.length || 0) +
    (unprocessedBookings?.length || 0) +
    (refundRequests?.length || 0) +
    (charterInquiries?.length || 0) +
    (routeChecks?.length || 0);

  if (totalCount === 0 && !scanIncomplete && (!collectionMissing || collectionMissing.length === 0)) {
    return null;
  }

  const lines = [`📋 운영자 To-do (${todayKSTLabel()})`, ''];

  if (collectionMissing && collectionMissing.length > 0) {
    lines.push(`⚠️ 수집 미작동 컬렉션: ${collectionMissing.join(', ')}`);
    lines.push('  → 인덱스/권한 점검 필요');
    lines.push('');
  }

  if (couponWarnings && couponWarnings.length > 0) {
    lines.push(`⚠️ 수동 환불 대상 (couponWarning): ${couponWarnings.length}건`);
    couponWarnings.slice(0, 10).forEach((w) => {
      lines.push(` - <code>${w.bookingRef}</code> ${w.userEmail} 사유: ${w.couponWarning}`);
    });
    if (couponWarnings.length > 10) lines.push(` ... 외 ${couponWarnings.length - 10}건`);
    lines.push('');
  }

  if (csTickets && csTickets.length > 0) {
    lines.push(`💬 미답변 CS 티켓 (24h+): ${csTickets.length}건`);
    csTickets.slice(0, 10).forEach((t) => {
      lines.push(` - <code>${t.ticketId}</code> ${t.userEmail} (${t.ageHours}h) ${t.subject || ''}`);
    });
    if (csTickets.length > 10) lines.push(` ... 외 ${csTickets.length - 10}건`);
    lines.push('');
  }

  if (complaints && complaints.length > 0) {
    lines.push(`🚩 미응답 plan 신고 (24h+): ${complaints.length}건`);
    complaints.slice(0, 10).forEach((c) => {
      lines.push(` - <code>${c.complaintId}</code> plan=${c.planId} 사유=${c.reason} (${c.ageHours}h)`);
    });
    if (complaints.length > 10) lines.push(` ... 외 ${complaints.length - 10}건`);
    lines.push('');
  }

  if (missingCoupons && missingCoupons.length > 0) {
    lines.push(`🎁 가입 쿠폰 0건 회원: ${missingCoupons.length}건`);
    missingCoupons.slice(0, 10).forEach((u) => {
      lines.push(` - ${u.email} (uid ${u.uid})`);
    });
    if (missingCoupons.length > 10) lines.push(` ... 외 ${missingCoupons.length - 10}건`);
    lines.push('  → /admin/claims 또는 admin-coupon-fix endpoint 보정');
    lines.push('');
  }

  if (unprocessedBookings && unprocessedBookings.length > 0) {
    lines.push(`📄 booking-processor 처리 누락 (24h+): ${unprocessedBookings.length}건`);
    unprocessedBookings.slice(0, 10).forEach((b) => {
      const errSuffix = b.voucherError ? ` err=${b.voucherError}` : '';
      lines.push(` - <code>${b.orderID}</code> ${b.userEmail} $${b.amountUSD} (${b.ageHours}h)${errSuffix}`);
    });
    if (unprocessedBookings.length > 10) lines.push(` ... 외 ${unprocessedBookings.length - 10}건`);
    lines.push('  → /api/admin-replay-booking-notifications 재실행 가능');
    lines.push('');
  }

  if (Number(unprocessedStaleCount) > 0) {
    // 텔레그램 HTML 모드 — URL 의 & 는 &amp; 로(그대로 두면 "can't parse entities" 로 알림 자체가 실패).
    lines.push(`📄 오래된 미처리(${UNPROCESSED_RECENT_DAYS}일+): ${unprocessedStaleCount}건 — 목록 생략`);
    lines.push('  → GET /api/cron-runner?job=operator-todo-reminder&amp;dryRun=1 의 staleItems 에서 ID 확인');
    lines.push('');
  }

  if (scanIncomplete) {
    lines.push(`⚠️ 스캔 상한(${UNPROCESSED_MAX_SCAN}건) 도달 — 이후 건 미확인`);
    lines.push('');
  }

  if (refundRequests && refundRequests.length > 0) {
    lines.push(`💰 환불 요청 미처리 (24h+): ${refundRequests.length}건`);
    refundRequests.slice(0, 10).forEach((r) => {
      lines.push(` - <code>${r.bookingRef}</code> ${r.userEmail} $${r.amountUSD} (${r.ageHours}h)`);
    });
    if (refundRequests.length > 10) lines.push(` ... 외 ${refundRequests.length - 10}건`);
    lines.push('');
  }

  if (charterInquiries && charterInquiries.length > 0) {
    lines.push(`🚐 미답변 차터 문의 (24h+): ${charterInquiries.length}건`);
    charterInquiries.slice(0, 10).forEach((c) => {
      lines.push(` - <code>${c.inquiryId}</code> ${c.email} ${c.vehicle}/${c.eventDate} (${c.ageHours}h)`);
    });
    if (charterInquiries.length > 10) lines.push(` ... 외 ${charterInquiries.length - 10}건`);
    lines.push('  → 텔레그램 /inquiries 또는 /admin 에서 응답');
    lines.push('');
  }

  if (routeChecks && routeChecks.length > 0) {
    lines.push(`🧭 길 확인할 예약 (들르는 곳이 쉬는 날): ${routeChecks.length}건`);
    routeChecks.slice(0, 10).forEach((r) => lines.push(` - <code>${r.bookingRef}</code> ${r.tourDate} ${ROUTE_ASK[r.kind]}`));
    if (routeChecks.length > 10) lines.push(` ... 외 ${routeChecks.length - 10}건`);
    lines.push(`  → ${ROUTE_HOW}`);
    lines.push('');
  }

  return lines.join('\n').trimEnd();
}

/**
 * 할 일 전부 모으기(발송 없음). 아침 요약(morning-briefing)과 이 job(수동 실행·관리자 화면)이 같이 쓴다.
 * @returns {Promise<{ data: object, collectionMissing: string[] }>}
 */
export async function collectOperatorTodo(db) {
  // 6 카테고리 병렬 fetch (Promise.allSettled — 일부 실패해도 진행)
  const results = await Promise.allSettled([
    fetchCouponWarnings(db),
    fetchOverdueCSTickets(db),
    fetchOverdueComplaints(db),
    fetchUsersMissingOnboardingCoupons(db),
    fetchUnprocessedBookings(db),
    fetchUnprocessedRefunds(db),
    fetchOverdueCharterInquiries(db),
    fetchRouteChecks(db),
  ]);

  const labels = ['couponWarnings', 'cs_tickets', 'plan_complaints', 'users', 'unprocessedBookings', 'refundRequests', 'charterInquiries', 'routeChecks'];
  const collectionMissing = [];
  const data = {};

  results.forEach((r, i) => {
    const label = labels[i];
    if (r.status === 'fulfilled') {
      data[label] = r.value.items || [];
      if (label === 'unprocessedBookings') {
        data.unprocessedStaleCount = Number(r.value.staleCount) || 0;
        data.staleItems = Array.isArray(r.value.staleItems) ? r.value.staleItems : [];
        data.scanIncomplete = r.value.scanIncomplete === true;
      }
      if (r.value.skipped) collectionMissing.push(label);
    } else {
      data[label] = [];
      collectionMissing.push(label);
      console.warn(`[operator-todo] ${label} fetch rejected:`, r.reason?.message);
    }
  });

  return { data, collectionMissing };
}

const ref = (v) => String(v || '-');

/**
 * 할 일을 요약·화면용 묶음으로. 0건인 묶음은 뺀다.
 *   label = 아침 요약과 디스코드 사본이 같이 쓰는 이름표(discord-safe-text.js STAT_LABELS).
 *   lines = 관리자 화면에서만 보는 건별 줄(번호·경과 시간). 이메일·이름은 넣지 않는다.
 *   links = 줄마다 바로 여는 주소. lines 와 순서가 같고, 바로 못 여는 줄은 ''.
 */
export function groupOperatorTodo(data = {}) {
  const list = (key) => (Array.isArray(data[key]) ? data[key] : []);
  return [
    { key: 'refundRequests', label: '환불 요청 미처리', count: list('refundRequests').length,
      lines: list('refundRequests').map((r) => `${ref(r.bookingRef)} · $${r.amountUSD} · ${r.ageHours}시간 지남`) },
    { key: 'couponWarnings', label: '수동 환불 대상', count: list('couponWarnings').length,
      lines: list('couponWarnings').map((w) => `${ref(w.bookingRef)} · 예약 금액 $${w.amountUSD}`) },
    { key: 'unprocessedBookings', label: '바우처 처리 누락', count: list('unprocessedBookings').length,
      lines: list('unprocessedBookings').map((b) => `${ref(b.orderID)} · $${b.amountUSD} · ${b.ageHours}시간 지남`) },
    { key: 'routeChecks', label: '길 확인할 예약', count: list('routeChecks').length,
      lines: list('routeChecks').map((r) => `${ref(r.bookingRef)} · ${r.tourDate} · ${ROUTE_ASK[r.kind]}. ${ROUTE_HOW}`) },
    { key: 'charterInquiries', label: '미답변 차터 문의', count: list('charterInquiries').length,
      lines: list('charterInquiries').map((c) => `${ref(c.inquiryId)} · ${c.vehicle} · ${c.eventDate} · ${c.ageHours}시간 지남`) },
    { key: 'cs_tickets', label: '미답변 문의', count: list('cs_tickets').length,
      lines: list('cs_tickets').map((t) => `${ref(t.ticketId)} · ${t.ageHours}시간 지남`) },
    { key: 'plan_complaints', label: '미응답 일정 신고', count: list('plan_complaints').length,
      lines: list('plan_complaints').map((c) => `${ref(c.complaintId)} · ${c.reason} · ${c.ageHours}시간 지남`) },
    { key: 'users', label: '가입 쿠폰 못 받은 회원', count: list('users').length,
      lines: list('users').map((u) => ref(u.uid)) },
    { key: 'stale', label: '오래된 미처리 예약', count: Number(data.unprocessedStaleCount) || 0,
      lines: list('staleItems').map((b) => `${ref(b.orderID)} · $${b.amountUSD} · ${Math.round((Number(b.ageHours) || 0) / 24)}일 지남`) },
  ].filter((g) => g.count > 0).map((g) => ({ ...g, links: g.lines.map((_, i) => String((list(g.key)[i] || {}).go || '')) }));
}

// ── 메인 ─────────────────────────────────────────────────────────────
export const operatorTodoTask = async (dryRun = false) => {
  console.log('[operator-todo] 시작 (dryRun=' + dryRun + ')');

  const db = initAdminDb('cron/operator-todo-reminder');
  if (!db) {
    const msg = 'Firestore unavailable — FIREBASE_* env 확인';
    console.error('[operator-todo]', msg);
    return { statusCode: 503, body: { ok: false, error: msg } };
  }

  try {
    const { data, collectionMissing } = await collectOperatorTodo(db);

    const msg = buildMessage({
      couponWarnings: data.couponWarnings,
      csTickets: data.cs_tickets,
      complaints: data.plan_complaints,
      missingCoupons: data.users,
      unprocessedBookings: data.unprocessedBookings,
      refundRequests: data.refundRequests,
      charterInquiries: data.charterInquiries,
      routeChecks: data.routeChecks,
      unprocessedStaleCount: data.unprocessedStaleCount || 0,
      scanIncomplete: data.scanIncomplete === true,
      collectionMissing,
    });

    const totalCount =
      (data.unprocessedStaleCount || 0) +
      (data.couponWarnings?.length || 0) +
      (data.cs_tickets?.length || 0) +
      (data.plan_complaints?.length || 0) +
      (data.users?.length || 0) +
      (data.unprocessedBookings?.length || 0) +
      (data.refundRequests?.length || 0) +
      (data.charterInquiries?.length || 0) +
      (data.routeChecks?.length || 0);

    console.log(
      `[operator-todo] counts: couponWarnings=${data.couponWarnings?.length || 0} ` +
      `cs=${data.cs_tickets?.length || 0} complaints=${data.plan_complaints?.length || 0} ` +
      `missingCoupons=${data.users?.length || 0} unprocessed=${data.unprocessedBookings?.length || 0} ` +
      `refunds=${data.refundRequests?.length || 0} charter=${data.charterInquiries?.length || 0} missing=[${collectionMissing.join(',')}]`,
    );

    if (!msg) {
      console.log('[operator-todo] 모두 0건 — 알림 스킵 (조용한 날)');
      return { statusCode: 200, body: { ok: true, totalCount: 0, skipped: 'no_pending' } };
    }

    if (dryRun) {
      return {
        statusCode: 200,
        body: { ok: true, dryRun: true, totalCount, message: msg, groups: groupOperatorTodo(data), counts: {
          couponWarnings: data.couponWarnings?.length || 0,
          cs_tickets: data.cs_tickets?.length || 0,
          plan_complaints: data.plan_complaints?.length || 0,
          users: data.users?.length || 0,
          unprocessedBookings: data.unprocessedBookings?.length || 0,
          unprocessedStale: data.unprocessedStaleCount || 0,
          refundRequests: data.refundRequests?.length || 0,
          charterInquiries: data.charterInquiries?.length || 0,
          routeChecks: data.routeChecks?.length || 0,
        }, collectionMissing,
        unprocessedStale: data.unprocessedStaleCount || 0,
        staleItems: data.staleItems || [],
        scanIncomplete: data.scanIncomplete === true },
      };
    }

    const result = await notifyOperatorLong('todo', msg);
    if (!result.ok && !isNotificationSuppressed(result)) {
      console.error('[operator-todo] Telegram 발송 실패:', result.error);
    }

    return {
      statusCode: 200,
      body: {
        ok: true,
        totalCount,
        notified: result.ok,
        notifyError: result.ok || isNotificationSuppressed(result) ? null : result.error,
        ...(isNotificationSuppressed(result) ? { notification: result } : {}),
        collectionMissing,
        unprocessedStale: data.unprocessedStaleCount || 0,
        staleItems: data.staleItems || [],
        scanIncomplete: data.scanIncomplete === true,
      },
    };
  } catch (err) {
    console.error('[operator-todo] 오류:', err.message);
    try { await captureError(err, { route: 'cron/operator-todo-reminder' }); } catch {}
    return { statusCode: 500, body: { ok: false, error: err.message } };
  }
};

export default async function vercelHandler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await verifyCronRequest(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  }

  try {
    const dryRun = req.query?.dryRun === '1' || req.query?.dryRun === 'true';
    const r = await operatorTodoTask(dryRun);
    return res.status(r.statusCode || 200).json(r.body);
  } catch (e) {
    console.error('[operator-todo] handler error:', e);
    return res.status(500).json({ ok: false, error: e.message });
  }
}
