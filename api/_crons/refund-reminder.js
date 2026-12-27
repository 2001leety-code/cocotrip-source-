import { verifyCronRequest } from '../_shared/cron-auth.js';
import { isNotificationSuppressed, isPreviewSuppressed, operatorSuppressedReceipt } from '../_shared/preview-notification-policy.js';
/**
 * CocoTripKR — Free Cancellation Deadline Reminder (Vercel Cron)
 *
 * 매일 23:00 UTC (= 다음날 08:00 KST) 실행 — daily-report 1시간 후
 *
 * 로직:
 *   - Firestore bookings where status=CONFIRMED, freeCancelReminderSent absent
 *   - tourDate == today_KST + 4d (D-4)
 *   - 자유 취소 데드라인 = 투어 24h 전(2026-07-14 정책). D-4 조기 알림 = 여유 있게 결정 시간 제공.
 *     (원한다면 발송일 D-2로 재조정 가능 — 운영자 판단. 현 이메일 본문은 24h 정책 정확 반영.)
 *   - 4언어 i18n (ko/en/ja/zh) — payerName/payerEmail로 detectLanguage
 *   - 발송 후 freeCancelReminderSent: serverTimestamp() 마킹 → 중복 발송 방지
 *
 * 수동 호출:
 *   GET /api/cron-runner?job=refund-reminder         실제 발송
 *   GET /api/cron-runner?job=refund-reminder&dryRun=1  매칭만 리턴, 발송 안 함
 */

import { Buffer } from 'buffer';
import { sendEmail } from '../_send-email.js';
import { sendPlainOperatorAlert } from '../_shared/notify.js';
import { escapeHtml } from '../_shared/escape.js';
import { customerServiceLabel } from '../_shared/customer-labels.js';
import { customerPickupLabel } from '../_shared/place-labels.js';
import { isMeetingPointBooking, MEETING_POINT } from '../_shared/booking-details.js';
import { asGuestSees } from '../_shared/refund-request.js';
import { isCancelledByAdmin } from '../_shared/admin-cancelled.js';
import { sendHandEnteredReminders } from '../_shared/manual-booking-reminder.js';
import { WHATSAPP_DISPLAY } from '../../src/lib/contactInfo.js';

// ── Firebase Admin 초기화 (daily-report.js 패턴 — FIREBASE_* / GOOGLE_SERVICE_ACCOUNT_KEY fallback) ──
async function getDb() {
  if (process.env.VERCEL_ENV === 'preview') {
    const { initAdminDb } = await import('../_shared/firebase-admin.js');
    const { FieldValue } = await import('firebase-admin/firestore');
    const db = initAdminDb();
    if (!db) throw new Error('PREVIEW_FIREBASE_UNAVAILABLE');
    return { db, FieldValue };
  }
  const { initializeApp, cert, getApps } = await import('firebase-admin/app');
  const { getFirestore, FieldValue } = await import('firebase-admin/firestore');
  if (!getApps().length) {
    let credential = null;
    const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
    const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
    let rawKey = (process.env.FIREBASE_PRIVATE_KEY || '')
      .replace(/^﻿/, '').replace(/^["']|["']$/g, '').replace(/\\n/g, '\n').trim();

    if (projectId && clientEmail && rawKey) {
      const pemMatch = rawKey.match(/-----BEGIN[^-]*-----([^-]+)-----END[^-]*-----/s);
      if (pemMatch) {
        const b = pemMatch[1].replace(/\s+/g, '');
        rawKey = '-----BEGIN PRIVATE KEY-----\n' + (b.match(/.{1,64}/g) || []).join('\n') + '\n-----END PRIVATE KEY-----\n';
      }
      credential = cert({ projectId, clientEmail, privateKey: rawKey });
    } else if (process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
      const sa = JSON.parse(Buffer.from(process.env.GOOGLE_SERVICE_ACCOUNT_KEY, 'base64').toString('utf8'));
      credential = cert(sa);
    }
    if (!credential) throw new Error('Firebase admin credentials not configured (FIREBASE_* or GOOGLE_SERVICE_ACCOUNT_KEY)');
    initializeApp({ credential });
  }
  return { db: getFirestore(), FieldValue };
}

// ── 언어 감지 (booking-processor.js 패턴 재사용) ──────────────────────
function detectLanguage(email = '', name = '') {
  if (email.endsWith('.jp') || /[぀-ヿ]/.test(name)) return 'ja';
  if (email.endsWith('.cn') || /[一-鿿]/.test(name)) return 'zh';
  if (/[가-힯]/.test(name)) return 'ko';
  return 'en';
}

// ── KST 기준 날짜 유틸 ───────────────────────────────────────────────
function todayKST() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000);
}
function addDaysISO(base, days) {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ── 4언어 i18n ───────────────────────────────────────────────────────
const I18N = {
  ko: {
    subject: '[CocoTrip] 투어 4일 전 안내 — 자유 취소 데드라인 임박',
    greeting: (n) => `안녕하세요 ${n || '고객'}님,`,
    intro: '예약하신 투어가 4일 앞으로 다가왔습니다. 일정 변경이나 취소가 필요하시면 미리 알려주세요.',
    deadlineBox: '투어 시작 24시간 전까지 무료 취소(100% 환불) 가능합니다.',
    refundTitle: '환불 정책',
    refundLines: [
      '투어 시작 24시간 이상 전: 100% 환불',
      '투어 시작 24시간 이내·노쇼: 환불 불가',
    ],
    tierNote: '* 전 고객 동일 정책입니다.',
    bookingTitle: '예약 정보',
    refLabel: '예약번호',
    productLabel: '상품',
    dateLabel: '투어일',
    pickupLabel: '픽업',
    paxLabel: '인원',
    paxUnit: '명',
    actionBtn: '예약 관리하기',
    contactTitle: '문의',
    contactLines: [
      `WhatsApp: ${WHATSAPP_DISPLAY}`,
      'Email: cocotripkr@gmail.com',
    ],
    footer: '즐거운 한국 여행을 위해 코코트립이 함께합니다',
  },
  en: {
    subject: '[CocoTrip] Tour in 4 Days — Free Cancellation Deadline Approaching',
    greeting: (n) => `Hi ${n || 'there'},`,
    intro: 'Your booked tour is 4 days away. If you need to modify or cancel, please let us know soon.',
    deadlineBox: 'Free cancellation (100% refund) is available up to 24 hours before the tour start.',
    refundTitle: 'Refund Policy',
    refundLines: [
      '24+ hours before tour start: 100% refund',
      'Within 24 hours / no-show: no refund',
    ],
    tierNote: '* Same policy for all customers.',
    bookingTitle: 'Booking Details',
    refLabel: 'Booking Ref',
    productLabel: 'Service',
    dateLabel: 'Tour Date',
    pickupLabel: 'Pickup',
    paxLabel: 'Pax',
    paxUnit: 'person(s)',
    actionBtn: 'Manage Booking',
    contactTitle: 'Contact',
    contactLines: [
      `WhatsApp: ${WHATSAPP_DISPLAY}`,
      'Email: cocotripkr@gmail.com',
    ],
    footer: 'CocoTrip — your private guide to Korea',
  },
  ja: {
    subject: '[CocoTrip] ツアー4日前のご案内 — 無料キャンセル期限が近づいています',
    greeting: (n) => `${n || 'お客様'}、こんにちは。`,
    intro: 'ご予約のツアーまであと4日です。日程の変更やキャンセルが必要な場合は、お早めにご連絡ください。',
    deadlineBox: 'ツアー開始24時間前まで無料キャンセル(100%返金)が可能です。',
    refundTitle: 'キャンセル・返金ポリシー',
    refundLines: [
      'ツアー開始24時間以上前: 100%返金',
      'ツアー開始24時間以内・ノーショー: 返金不可',
    ],
    tierNote: '* 全てのお客様に同一のポリシーです。',
    bookingTitle: 'ご予約内容',
    refLabel: '予約番号',
    productLabel: 'サービス',
    dateLabel: 'ツアー日',
    pickupLabel: 'ピックアップ',
    paxLabel: '人数',
    paxUnit: '名',
    actionBtn: '予約を管理する',
    contactTitle: 'お問い合わせ',
    contactLines: [
      `WhatsApp: ${WHATSAPP_DISPLAY}`,
      'Email: cocotripkr@gmail.com',
    ],
    footer: '韓国の素敵な旅をCocoTripがサポートします',
  },
  zh: {
    subject: '[CocoTrip] 行程前4日提醒 — 免费取消截止日临近',
    greeting: (n) => `${n || '尊敬的客户'},您好,`,
    intro: '您预订的行程距出发还有4天。如需更改或取消,请尽早告知我们。',
    deadlineBox: '旅游开始24小时前均可免费取消(全额退款)。',
    refundTitle: '退款政策',
    refundLines: [
      '旅游开始24小时以上前: 全额退款',
      '旅游开始24小时内·未到场: 不予退款',
    ],
    tierNote: '* 所有客户政策相同。',
    bookingTitle: '预订信息',
    refLabel: '预订编号',
    productLabel: '服务',
    dateLabel: '行程日期',
    pickupLabel: '接送地点',
    paxLabel: '人数',
    paxUnit: '位',
    actionBtn: '管理预订',
    contactTitle: '联系方式',
    contactLines: [
      `WhatsApp: ${WHATSAPP_DISPLAY}`,
      'Email: cocotripkr@gmail.com',
    ],
    footer: 'CocoTrip 与您一起探索韩国',
  },
};

// ── 이메일 HTML/Text 빌더 ────────────────────────────────────────────
export function buildReminderEmail(booking, lang) {
  const t = I18N[lang] || I18N.en;
  // 집합 장소 상품(서울 나이트투어): 손님 호텔 대신 집합 장소 — 확인 메일·바우처와 같은 글(booking-details.js).
  const meet = isMeetingPointBooking(booking) ? (MEETING_POINT[lang] || MEETING_POINT.en) : null;
  const placeLabel = meet ? meet.label : t.pickupLabel;
  const placeValue = meet ? meet.place : (customerPickupLabel(booking.pickupLocation, lang) || '-');
  const mypageUrl = 'https://cocotripkr.com/mypage';
  const refundList = t.refundLines.map((l) => `<li style="margin:6px 0;">${l}</li>`).join('');
  const contactList = t.contactLines.map((l) => `<li style="margin:4px 0;">${l}</li>`).join('');
  // 2026-12-13: 상품 칸 = 내부 코드 대신 손님 언어 이름.
  const productLabel = customerServiceLabel({ productType: booking.productType, memo: booking.memo }, lang);

  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="UTF-8"><title>${t.subject}</title></head>
<body style="font-family:Arial,sans-serif;background:#f5f5f5;padding:20px;margin:0;">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
    <div style="background:#1a1a2e;padding:28px 30px;text-align:center;">
      <h1 style="color:#C4956A;margin:0;font-size:22px;letter-spacing:2px;">COCOTRIPKR</h1>
      <p style="color:#aaa;margin:6px 0 0;font-size:12px;">Korea Private Tour & Transfer</p>
    </div>
    <div style="padding:30px;">
      <p style="font-size:15px;margin:0 0 12px;color:#1a1a2e;"><strong>${t.greeting(booking.payerName || booking.customerName)}</strong></p>
      <p style="font-size:14px;color:#374151;margin:0 0 20px;line-height:1.6;">${t.intro}</p>

      <div style="background:#fef3c7;border-left:4px solid #f59e0b;border-radius:6px;padding:14px 18px;margin:20px 0;">
        <p style="margin:0;font-size:14px;font-weight:600;color:#92400e;">${t.deadlineBox}</p>
      </div>

      <div style="background:#eff6ff;border-radius:8px;padding:18px 20px;margin:20px 0;">
        <h2 style="margin:0 0 12px;font-size:15px;color:#1a1a2e;">${t.bookingTitle}</h2>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <tr><td style="padding:6px 0;color:#6b7280;width:120px;">${t.refLabel}</td><td style="font-family:monospace;font-weight:600;">${booking.bookingRef || '-'}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">${t.productLabel}</td><td style="font-weight:600;">${escapeHtml(productLabel)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">${t.dateLabel}</td><td style="font-weight:600;">${booking.tourDate || '-'}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">${placeLabel}</td><td>${escapeHtml(placeValue)}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;">${t.paxLabel}</td><td>${booking.paxCount || '-'} ${t.paxUnit}</td></tr>
        </table>
      </div>

      <h3 style="margin:24px 0 10px;font-size:14px;color:#1a1a2e;">${t.refundTitle}</h3>
      <ul style="margin:0 0 8px;padding-left:20px;color:#374151;font-size:13px;line-height:1.8;">
        ${refundList}
      </ul>
      <p style="margin:8px 0 20px;font-size:11px;color:#9ca3af;">${t.tierNote}</p>

      <div style="text-align:center;margin:28px 0;">
        <a href="${mypageUrl}" style="display:inline-block;background:#1a1a2e;color:#C4956A;text-decoration:none;font-weight:bold;font-size:14px;padding:14px 32px;border-radius:10px;letter-spacing:0.5px;">${t.actionBtn}</a>
      </div>

      <div style="background:#f9fafb;border-radius:8px;padding:14px 18px;margin:20px 0;">
        <h3 style="margin:0 0 8px;font-size:13px;color:#1a1a2e;">${t.contactTitle}</h3>
        <ul style="margin:0;padding-left:20px;color:#374151;font-size:12px;list-style:none;">
          ${contactList}
        </ul>
      </div>

      <p style="text-align:center;color:#9ca3af;font-size:12px;margin:24px 0 0;">${t.footer}<br><a href="https://cocotripkr.com" style="color:#C4956A;text-decoration:none;">cocotripkr.com</a></p>
    </div>
  </div>
</body>
</html>`;

  const text = [
    t.greeting(booking.payerName || booking.customerName),
    '',
    t.intro,
    '',
    t.deadlineBox,
    '',
    `── ${t.bookingTitle} ──`,
    `${t.refLabel}: ${booking.bookingRef || '-'}`,
    `${t.productLabel}: ${productLabel}`,
    `${t.dateLabel}: ${booking.tourDate || '-'}`,
    `${placeLabel}: ${placeValue}`,
    `${t.paxLabel}: ${booking.paxCount || '-'} ${t.paxUnit}`,
    '',
    `── ${t.refundTitle} ──`,
    ...t.refundLines.map((l) => `- ${l}`),
    '',
    t.tierNote,
    '',
    `${t.actionBtn}: ${mypageUrl}`,
    '',
    `── ${t.contactTitle} ──`,
    ...t.contactLines,
    '',
    t.footer,
    'cocotripkr.com',
  ].join('\n');

  return { subject: t.subject, html, text };
}

// ── Telegram 운영자 알림 (best-effort) ────────────────────────────────
async function sendOperatorSummary({ targetDate, sentCount, skippedCount, errorCount }) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', 'operator-summary');
  try {
    const msg =
      `🔔 [환불 reminder 발송 — D-4]\n` +
      `대상일: ${targetDate}\n` +
      `발송 성공: ${sentCount}건\n` +
      `이미 발송됨: ${skippedCount}건\n` +
      `오류: ${errorCount}건`;
    await sendPlainOperatorAlert(msg); // 텔레그램 설정이 없어도 디스코드로는 간다
  } catch (err) {
    console.error('[refund-reminder] telegram skipped:', err.message);
  }
}

// ── 메인 작업 ────────────────────────────────────────────────────────
const refundReminderTask = async (dryRun = false) => {
  console.log('[refund-reminder] 시작 (dryRun=' + dryRun + ')');
  const target = addDaysISO(todayKST(), 4);
  console.log('[refund-reminder] 대상 tourDate:', target);

  const { db, FieldValue } = await getDb();

  const snap = await db.collection('bookings')
    .where('status', '==', 'CONFIRMED')
    .where('tourDate', '==', target)
    .get();

  let sentCount = 0;
  let suppressedCount = 0, emailNotification = null, operatorNotification = null;
  let skippedCount = 0;
  let errorCount = 0;
  let cancelledCount = 0;
  const matched = [];

  for (const doc of snap.docs) {
    let b = doc.data();
    if (isCancelledByAdmin(b)) { cancelledCount++; continue; } // 관리자 캘린더에서 취소한 예약에는 보내지 않는다
    matched.push({ id: doc.id, ref: b.bookingRef, email: b.payerEmail, sent: !!b.freeCancelReminderSent });

    if (b.freeCancelReminderSent || asGuestSees(b).status !== 'CONFIRMED') { // 취소를 눌러 두고 기다리는 손님에게 "아직 취소할 수 있다"고 하지 않는다
      skippedCount++;
      continue;
    }
    if (b.seatUnconfirmed === true || b.checksPending === true) { // 아직 확정하지 않은 예약 — 손님께 확정된 것처럼 말하지 않는다
      skippedCount++;
      continue;
    }
    if (!b.payerEmail) {
      console.warn('[refund-reminder] no email, skip:', doc.id);
      skippedCount++;
      continue;
    }
    if (dryRun) continue;

    try {
      // 앞 손님들께 보내는 사이 취소·변경됐을 수 있다. 보내기 바로 전에 다시 읽는다.
      const now = await doc.ref.get();
      b = (now.exists && now.data()) || {};
      if (asGuestSees(b).status !== 'CONFIRMED' || b.tourDate !== target || isCancelledByAdmin(b)) { cancelledCount++; continue; }
      if (b.freeCancelReminderSent || !b.payerEmail) { skippedCount++; continue; }
      // 2026-12-13: 결제 때 저장한 손님 화면 언어가 먼저(없을 때만 이름·메일로 짐작).
      const lang = ['ko', 'en', 'ja', 'zh'].includes(b.language) ? b.language : detectLanguage(b.payerEmail, b.payerName || '');
      const email = buildReminderEmail(b, lang);
      const emailResult = await sendEmail({ to: b.payerEmail, subject: email.subject, html: email.html, text: email.text });
      if (isNotificationSuppressed(emailResult)) {
        suppressedCount++;
        emailNotification = emailResult;
        continue;
      }
      await doc.ref.update({
        freeCancelReminderSent: FieldValue.serverTimestamp(),
        freeCancelReminderLang: lang,
      });
      sentCount++;
      console.log('[refund-reminder] sent:', b.bookingRef, '(' + lang + ')');
    } catch (err) {
      errorCount++;
      console.error('[refund-reminder] send failed:', b.bookingRef, err.message);
    }
  }

  if (!dryRun && (sentCount > 0 || errorCount > 0)) {
    operatorNotification = await sendOperatorSummary({ targetDate: target, sentCount, skippedCount, errorCount });
  }

  // 손으로 넣은 예약(꺼져 있으면 null). 여기서 실패해도 위에서 끝난 일의 답은 그대로다.
  const handEntered = await sendHandEnteredReminders({ db, FieldValue, targetDate: target, languageOf: detectLanguage, dryRun })
    .catch((err) => { console.error('[refund-reminder] hand-entered failed:', err.message); return { error: true }; });

  return {
    statusCode: 200,
    body: { dryRun, targetDate: target, totalMatched: snap.size, sentCount, skippedCount, errorCount, cancelledCount, matched, ...(handEntered ? { handEntered } : {}), ...(suppressedCount > 0 ? { suppressedCount, emailNotification } : {}), ...(operatorNotification && isNotificationSuppressed(operatorNotification) ? { operatorNotification } : {}) },
  };
};

export default async function vercelHandler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end();
  const auth = await verifyCronRequest(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  }
  try {
    const dryRun = req.query?.dryRun === '1' || req.query?.dryRun === 'true';
    const r = await refundReminderTask(dryRun);
    return res.status(r.statusCode || 200).json(r.body);
  } catch (e) {
    console.error('[refund-reminder] error:', e);
    return res.status(500).json({ error: e.message });
  }
}
