/**
 * GET /api/admin-ai-ops-center
 *
 * 예약·문의·CS·결제 검토·자동화 재시도 상태를 한 화면에서 읽기 위한 관리자 전용
 * read model. 어떤 컬렉션도 쓰지 않으며, 한 원본이 실패해도 나머지 원본은 반환한다.
 * 응답에는 고객 이름·이메일·전화번호를 넣지 않는다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { HEALTH_CHECK_ROLE } from './_shared/user-auth.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { captureError } from './_shared/sentry.js';
import { buildAdminCors, buildAdminJsonCors } from './_shared/cors.js';
import { isCsTicketOpen } from './_shared/cs-ticket-status.js';
import { REFUND_COPY_WORDS, kstDate, linkedBookingIds, withPendingRefund } from './_shared/booking-state.js';
import { findLinkedBookings } from './_shared/linked-bookings.js';
import { loadRecordedAiUsage } from './_shared/adminRecordedAiUsage.js';
import { readOwnerDispatchReadiness } from './_shared/ownerDispatchReadiness.js';
import { readChannelResponseReadiness } from './_shared/channel-response-readiness.js';
import {
  compareReservations,
  dedupeConfirmedPendingMirrors,
  normalizeCsTicket,
  normalizeDecision,
  normalizeInquiry,
  normalizePaymentReview,
  normalizeReservation,
  publicReservation,
  retryQueueHealth,
  summarizeOps,
} from './_shared/adminAiOpsAggregate.js';

export const maxDuration = 20;
export const config = { runtime: 'nodejs' };

const CORS_METHODS = 'GET, OPTIONS';
const DEFAULT_LIMIT = 120;
const MAX_LIMIT = 250;
const REFUND_WORDS = ['REFUND_FAILED', 'REFUND_UNKNOWN', 'REFUND_PENDING', 'REFUND_REQUESTED', 'CANCELING', 'CANCEL_REQUESTED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const UNSETTLED_LIMIT = 2000; // 돈이 걸린 것은 오래됐어도 빠지면 안 된다. 끝난 환불도 함께 걸려 최근 목록보다 넉넉해야 한다
const OPEN_WORDS = ['NEW', 'new', 'PENDING', 'pending'];
const GITHUB_ACTIONS_URL = 'https://github.com/2001leety-code/cocotrip-source-/actions';

const SOURCE_LABELS = Object.freeze({
  bookings: '온라인·정식 예약',
  pending_bookings: '입금 대기 예약',
  mood_bookings: 'MOOD 예약',
  charter_inquiries: '차터·맞춤 문의',
  pending_free_claims: '무료 플랜 신청',
  cs_tickets: '예약 손님 문의',
  payment_reviews: '금액이 안 맞는 결제',
  decision_queue: '결정 대기',
  runtime_flags: '자동응대 설정',
  pending_processor_retries: '예약 후속처리 재시도',
  pending_email_retries: '고객 이메일 재시도',
  pending_ai_planner_retries: 'AI 플래너 재시도',
});

function json(req, res, status, body) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    ...buildAdminJsonCors(req, { methods: CORS_METHODS }),
  });
  return res.end(JSON.stringify(body));
}

function docs(snapshot) {
  return snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() || {} }));
}

function sourceState(key, result, limit) {
  if (result.status === 'rejected') {
    return {
      key,
      label: SOURCE_LABELS[key] || key,
      ok: false,
      count: 0,
      possiblyTruncated: false,
    };
  }
  const value = result.value;
  const count = value && Array.isArray(value.docs) ? value.docs.length : value && value.exists ? 1 : 0;
  return {
    key,
    label: SOURCE_LABELS[key] || key,
    ok: true,
    count,
    possiblyTruncated: count >= limit,
  };
}

function resultDocs(key, result, failures) {
  if (result.status === 'fulfilled') return docs(result.value);
  if (!failures.includes(key)) failures.push(key);
  console.error(`[admin-ai-ops-center] ${key} read failed:`, result.reason && result.reason.message);
  return [];
}

function retryDocs(key, result, failures) {
  return resultDocs(key, result, failures).map((row) => ({ id: row.id, ...row.data }));
}

function recent(db, collectionName, limit) {
  return db.collection(collectionName).orderBy('createdAt', 'desc').limit(limit).get();
}

function activeRetries(db, collectionName, limit) {
  return db.collection(collectionName)
    // 'held' (2026-10-20): capture-time intents that were never opened must be visible to the operator.
    .where('status', 'in', ['pending', 'held', 'manual-intervention', 'permanent-failure'])
    .limit(limit)
    .get();
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(200, buildAdminCors(req, { methods: CORS_METHODS }));
    return res.end();
  }
  if (req.method !== 'GET') {
    return json(req, res, 405, { ok: false, error: 'Method Not Allowed', code: 'METHOD_NOT_ALLOWED' });
  }

  // 자동 검사 계정(HEALTH_CHECK_ROLE)은 scoped 로 통과 — 원본별 1건만 읽고, 응답은 원본 상태만.
  const auth = await verifyAdminToken(req, { allowRoles: [HEALTH_CHECK_ROLE] });
  if (!auth.ok) {
    return json(req, res, auth.status, { ok: false, error: auth.error, code: 'AUTH_FAILED' });
  }

  const db = initAdminDb('admin-ai-ops-center');
  if (!db) {
    return json(req, res, 503, { ok: false, error: 'Firestore unavailable', code: 'DB_UNAVAILABLE' });
  }

  const url = new URL(req.url, `https://${req.headers.host}`);
  const requestedLimit = parseInt(url.searchParams.get('limit') || '', 10);
  const limit = auth.scoped
    ? 1
    : Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, MAX_LIMIT)
      : DEFAULT_LIMIT;
  const nowMs = Date.now();
  // Independent source: a usage read failure must not turn reservation counts unknown.
  // Uses existing admin authorization; no new permissions, customer reads or writes.
  const recordedAiUsageRead = loadRecordedAiUsage(db, nowMs);

  const reads = [
    ['bookings', recent(db, 'bookings', limit)],
    ['pending_bookings', recent(db, 'pending_bookings', limit)],
    ['mood_bookings', recent(db, 'mood_bookings', limit)],
    ['charter_inquiries', recent(db, 'charter_inquiries', limit)],
    ['pending_free_claims', recent(db, 'pending_free_claims', limit)],
    ['cs_tickets', recent(db, 'cs_tickets', limit)],
    ['payment_reviews', db.collection('payment_reviews').where('resolvedAt', '==', null).limit(limit).get()],
    ['decision_queue', db.collection('decision_queue').where('status', '==', 'pending').limit(limit).get()],
    ['runtime_flags', db.collection('admin_config').doc('runtime_flags').get()],
    ['pending_processor_retries', activeRetries(db, 'pending_processor_retries', limit)],
    ['pending_email_retries', activeRetries(db, 'pending_email_retries', limit)],
    ['pending_ai_planner_retries', activeRetries(db, 'pending_ai_planner_retries', limit)],
  ];

  // 최근 것만 읽으면 오래전에 들어온 미해결 문의와, 일찍 예약해 곧 떠나는 여행이 새 자료에 밀려 사라진다. 끝나지 않은 것은 따로 읽어 합친다.
  const day = (offset) => kstDate(nowMs + offset * 24 * 60 * 60 * 1000);
  const stillOpen = auth.scoped ? [] : [
    // 문의 상태는 빈 값이나 새 말이 있을 수 있어 고르지 않고 모두 읽고, 해결된 것은 판정에서 뺀다 (문의 화면과 같다).
    ['cs_tickets', db.collection('cs_tickets').get()],
    ['charter_inquiries', db.collection('charter_inquiries').where('status', 'in', OPEN_WORDS).limit(MAX_LIMIT).get()],
    ['pending_free_claims', db.collection('pending_free_claims').where('status', 'in', OPEN_WORDS).limit(MAX_LIMIT).get()],
    ['pending_bookings', db.collection('pending_bookings').where('status', '==', 'AWAITING_VERIFICATION').limit(UNSETTLED_LIMIT).get()],
    ['pending_bookings', db.collection('pending_bookings').where('status', 'in', REFUND_COPY_WORDS).limit(UNSETTLED_LIMIT).get()], // 취소나 환불이 여기에만 적혔을 수도 있다
    ['bookings', db.collection('bookings').where('tourDate', '>=', day(-14)).where('tourDate', '<=', day(8)).limit(MAX_LIMIT).get()],
    ['mood_bookings', db.collection('mood_bookings').where('date', '>=', day(-1)).where('date', '<=', day(8)).limit(MAX_LIMIT).get()],
    // 먼 여행이라도 돈이 걸렸거나, 손님이 날짜를 옮겨 기사가 옛 날짜로 아는 예약
    ['bookings', db.collection('bookings').where('status', 'in', REFUND_WORDS).limit(UNSETTLED_LIMIT).get()],
    ['bookings', db.collection('bookings').where('refundStatus', 'in', ['PENDING', 'FAILED', 'UNKNOWN']).limit(UNSETTLED_LIMIT).get()],
    ['bookings', db.collection('bookings').where('refundSource', '==', 'manual-pending').limit(UNSETTLED_LIMIT).get()],
    ['bookings', db.collection('bookings').where('lastChangeRequest.at', '>=', new Date(nowMs - 60 * 24 * 60 * 60 * 1000).toISOString()).limit(MAX_LIMIT).get()],
  ];

  try {
    const [settled, openSettled] = await Promise.all([Promise.allSettled(reads.map((entry) => entry[1])), Promise.allSettled(stillOpen.map((entry) => entry[1]))]);
    const byKey = {};
    reads.forEach((entry, index) => { byKey[entry[0]] = settled[index]; });
    const failures = [];
    /** 최근 목록에 끝나지 않은 것을 더한다. 같은 문서는 한 번만 둔다. */
    const allDocs = (key) => [...new Map([
      ...stillOpen.flatMap((entry, index) => (entry[0] === key ? resultDocs(key, openSettled[index], failures) : [])),
      ...resultDocs(key, byKey[key], failures),
    ].map((row) => [row.id, row])).values()];

    const bookingDocs = allDocs('bookings');
    const pendingDocs = allDocs('pending_bookings');
    const moodDocs = allDocs('mood_bookings');
    // 실제 예약이 최근 목록 밖에 있어도 그쪽을 읽는다. 못 찾으면 입금 목록에 적힌 것으로 판정한다.
    const known = new Set(bookingDocs.map((row) => row.id));
    const older = await findLinkedBookings(db, pendingDocs.filter((row) => !linkedBookingIds(row.id, row.data).some((id) => known.has(id))))
      .catch((error) => { console.error('[admin-ai-ops-center] linked booking lookup failed:', error.message); failures.push('bookings'); return new Map(); });
    const realBookings = [...bookingDocs, ...new Map([...older.values()].map((row) => [row.id, row])).values()];
    // 환불이 입금 목록에만 적힌 예약도 '확정' 으로 지나가지 않게 함께 읽는다.
    const pendingOf = new Map(pendingDocs.flatMap((row) => linkedBookingIds(row.id, row.data).map((id) => [id, row.data])));
    const reservationsRaw = [
      ...realBookings.map((row) => normalizeReservation('bookings', row.id, pendingOf.has(row.id) ? withPendingRefund(row.data, pendingOf.get(row.id)) : row.data, nowMs)),
      ...pendingDocs.map((row) => normalizeReservation('pending_bookings', row.id, row.data, nowMs)),
      ...moodDocs.map((row) => normalizeReservation('mood_bookings', row.id, row.data, nowMs)),
    ];
    const deduped = dedupeConfirmedPendingMirrors(reservationsRaw);
    const reservations = deduped.items.sort((a, b) => compareReservations(a, b, nowMs));

    const inquiryItems = [
      ...allDocs('charter_inquiries')
        .map((row) => normalizeInquiry('charter_inquiries', row.id, row.data, nowMs)),
      ...allDocs('pending_free_claims')
        .map((row) => normalizeInquiry('pending_free_claims', row.id, row.data, nowMs)),
    ];
    const recentCs = new Set(resultDocs('cs_tickets', byKey.cs_tickets, failures).map((row) => row.id));
    const csItems = allDocs('cs_tickets')
      .filter((row) => recentCs.has(row.id) || isCsTicketOpen(row.data.status))
      .map((row) => normalizeCsTicket(row.id, row.data, nowMs));
    const inboxItems = [...inquiryItems, ...csItems];

    const paymentReviews = resultDocs('payment_reviews', byKey.payment_reviews, failures)
      .map((row) => normalizePaymentReview(row.id, row.data, nowMs));
    const decisions = resultDocs('decision_queue', byKey.decision_queue, failures)
      .map((row) => normalizeDecision(row.id, row.data, nowMs));

    const processorRetryDocs = retryDocs('pending_processor_retries', byKey.pending_processor_retries, failures);
    const emailRetryDocs = retryDocs('pending_email_retries', byKey.pending_email_retries, failures);
    const plannerRetryDocs = retryDocs('pending_ai_planner_retries', byKey.pending_ai_planner_retries, failures);

    let autoAckEnabled = false;
    let autoAckKnown = false;
    const runtimeResult = byKey.runtime_flags;
    if (runtimeResult.status === 'fulfilled') {
      const runtimeData = runtimeResult.value.exists ? (runtimeResult.value.data() || {}) : {};
      autoAckEnabled = runtimeData.inquiry_auto_ack_enabled === true;
      autoAckKnown = true;
    } else {
      failures.push('runtime_flags');
      console.error('[admin-ai-ops-center] runtime_flags read failed:', runtimeResult.reason && runtimeResult.reason.message);
    }

    const channelResponseReadiness = readChannelResponseReadiness({
      runtimeAutoAckKnown: autoAckKnown,
      runtimeAutoAckEnabled: autoAckEnabled,
      nowMs,
    });
    const autoAckReadiness = channelResponseReadiness.autoAck;
    const automation = [
      {
        key: 'inquiry_auto_ack',
        label: '문의 자동 접수확인',
        status: !autoAckKnown ? 'unknown' : autoAckReadiness.ready ? 'ok' : 'off',
        pending: 0,
        manual: 0,
        count: 0,
        detail: !autoAckKnown ? '상태 확인 실패'
          : autoAckReadiness.ready ? '켜짐 · 발송 성공은 별도 확인 · 최종 답변은 사람 승인'
            : autoAckEnabled ? '켜기 요청됨 · 서버 설정 미완료 · 발송 검증 전' : '꺼짐',
        deepLink: '/admin/claims?tab=inquiries',
      },
      retryQueueHealth(
        'processor_retry',
        '예약 후속처리',
        processorRetryDocs,
        !failures.includes('pending_processor_retries'),
      ),
      retryQueueHealth(
        'email_retry',
        '고객 이메일',
        emailRetryDocs,
        !failures.includes('pending_email_retries'),
      ),
      retryQueueHealth(
        'planner_retry',
        'AI 플래너 생성',
        plannerRetryDocs,
        !failures.includes('pending_ai_planner_retries'),
      ),
      {
        key: 'github_checks',
        label: 'GitHub 정기검사',
        status: 'unlinked',
        pending: 0,
        manual: 0,
        count: 0,
        detail: '실행 이력 미연동 · GitHub에서 확인',
        deepLink: GITHUB_ACTIONS_URL,
      },
    ];

    const aggregate = summarizeOps({
      reservations,
      inboxItems,
      paymentReviews,
      decisions,
      automation,
      sourceFailures: failures,
    }, nowMs);

    const sources = reads.map((entry) => sourceState(entry[0], byKey[entry[0]], limit));
    if (auth.scoped) {
      // 집계는 위에서 끝까지 돌려 고장을 잡되, 예약·문의 내용은 돌려주지 않는다.
      return json(req, res, 200, {
        ok: true,
        data: { generatedAt: new Date(nowMs).toISOString(), sources, partialErrors: [...new Set(failures)] },
      });
    }
    return json(req, res, 200, {
      ok: true,
      data: {
        generatedAt: new Date(nowMs).toISOString(),
        recordedAiUsage: await recordedAiUsageRead,
        ownerDispatchReadiness: readOwnerDispatchReadiness(process.env),
        channelResponseReadiness,
        summary: aggregate.summary,
        workItems: aggregate.workItems.slice(0, 80),
        reservations: reservations.map(publicReservation),
        inboxItems,
        automation,
        sources,
        partialErrors: [...new Set(failures)],
        deduplication: {
          rule: 'confirmed-pending-exact-identifier-only',
          removedMirrorCount: deduped.removed.length,
        },
        window: {
          perSourceLimit: limit,
          note: '최근 자료 기준',
        },
      },
    });
  } catch (error) {
    console.error('[admin-ai-ops-center] aggregate failed:', error && error.message);
    await captureError(error, { route: '/api/admin-ai-ops-center', method: req.method });
    return json(req, res, 500, { ok: false, error: 'Failed to build operations view', code: 'AGGREGATE_FAILED' });
  }
}
