/**
 * GET /api/admin-ai-ops-center            운영센터 전체
 * GET /api/admin-ai-ops-center?view=glance 첫 화면 '정할 것부터' 한 덩어리(control-glance.js)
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
import { loadRecordedAiUsage } from './_shared/adminRecordedAiUsage.js';
import { readOwnerDispatchReadiness } from './_shared/ownerDispatchReadiness.js';
import { readChannelResponseReadiness } from './_shared/channel-response-readiness.js';
import { DECISION_FETCH_LIMIT, isContentDraft, isObsoleteDecision } from './_shared/decisionQueue.js';
import {
  compareReservations,
  dedupeConfirmedPendingMirrors,
  isStuckRetry,
  normalizeCsTicket,
  normalizeDecision,
  normalizeInquiry,
  normalizePaymentReview,
  normalizeReservation,
  publicReservation,
  retryQueueHealth,
  summarizeOps,
} from './_shared/adminAiOpsAggregate.js';
import { buildGlance, salesFromMs } from './_shared/control-glance.js';
import { CRON_HEARTBEAT_COLLECTION } from './_shared/cron-heartbeat.js';

export const maxDuration = 20;
export const config = { runtime: 'nodejs' };

const CORS_METHODS = 'GET, OPTIONS';
const DEFAULT_LIMIT = 120;
const MAX_LIMIT = 250;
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
  drivers: '기사 명단',
  cron_heartbeats: '자동 작업 기록',
  bookings_month: '이번 달과 지난달 매출',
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

/** 멈춘 뒤처리의 예약. 시험 결제라는 표시는 예약에만 있다. 못 읽은 것은 빼서, 모르는 예약으로 알리게 둔다. */
async function stuckBookings(db, retries, nowMs) {
  const stuck = retries.filter((row) => isStuckRetry(row.data, nowMs)).slice(0, 50);
  const read = await Promise.all(stuck.map(async ({ id }) => {
    const late = new Promise((resolve) => { setTimeout(resolve, 3_000, null).unref?.(); });
    const booking = await Promise.race([db.collection('bookings').doc(id).get().catch(() => null), late]);
    return booking && booking.exists ? { id, data: booking.data() || {} } : null;
  }));
  return read.filter(Boolean);
}

function resultDocs(key, result, failures) {
  if (result.status === 'fulfilled') return docs(result.value);
  failures.push(key);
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

/** 어제부터 여드레 뒤까지 떠나는 예약. 필드 하나로만 찾아 복합 색인이 필요 없다. */
function tripsAhead(db, collectionName, field, nowMs) {
  const day = (offset) => new Date(nowMs + (9 + 24 * offset) * 60 * 60 * 1000).toISOString().slice(0, 10);
  return db.collection(collectionName).where(field, '>=', day(-1)).where(field, '<=', day(8)).get();
}

/** 기사님을 정해야 하는 예약에 누구에게 물었고 어떻게 되었는지. */
async function askedDrivers(db, workItems, failures) {
  const ids = workItems.filter((item) => item.type === 'reservation' && item.nextAction.startsWith('배차')).map((item) => item.sourceRecordId).slice(0, 30);
  if (!ids.length) return [];
  try {
    return docs(await db.collection('dispatch_messages').where('orderID', 'in', ids).get());
  } catch (error) {
    failures.push('dispatch_messages');
    console.error('[admin-ai-ops-center] dispatch_messages read failed:', error && error.message);
    return [];
  }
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
  // 글 초안이 매일 쌓여 최근 180건 한도를 채우면 결제 점검 같은 카드가 안 읽힌다 → 결정할 일 화면과 같은 한도.
  const decisionLimit = auth.scoped ? 1 : DECISION_FETCH_LIMIT;
  const nowMs = Date.now();
  const glance = !auth.scoped && url.searchParams.get('view') === 'glance';
  // Independent source: a usage read failure must not turn reservation counts unknown.
  // Uses existing admin authorization; no new permissions, customer reads or writes.
  const recordedAiUsageRead = glance ? null : loadRecordedAiUsage(db, nowMs);

  const reads = [
    ['bookings', recent(db, 'bookings', limit)],
    ['pending_bookings', recent(db, 'pending_bookings', limit)],
    ['mood_bookings', recent(db, 'mood_bookings', limit)],
    ['charter_inquiries', recent(db, 'charter_inquiries', limit)],
    ['pending_free_claims', recent(db, 'pending_free_claims', limit)],
    ['cs_tickets', recent(db, 'cs_tickets', limit)],
    ['payment_reviews', db.collection('payment_reviews').where('resolvedAt', '==', null).limit(limit).get()],
    ['decision_queue', db.collection('decision_queue').where('status', '==', 'pending').limit(decisionLimit).get()],
    ['runtime_flags', db.collection('admin_config').doc('runtime_flags').get()],
    ['pending_processor_retries', activeRetries(db, 'pending_processor_retries', limit)],
    ['pending_email_retries', activeRetries(db, 'pending_email_retries', limit)],
    ['pending_ai_planner_retries', activeRetries(db, 'pending_ai_planner_retries', limit)],
    ...(glance ? [
      ['drivers', db.collection('drivers').get()],
      ['cron_heartbeats', db.collection(CRON_HEARTBEAT_COLLECTION).get()],
      ['bookings_month', db.collection('bookings').where('createdAt', '>=', new Date(salesFromMs(nowMs))).get()],
      // 최근에 만든 예약만 읽으면 오래전에 예약한 오늘 손님이 빠진다. 곧 떠나는 예약은 여행일로 한 번 더 읽는다.
      ['bookings_ahead', tripsAhead(db, 'bookings', 'tourDate', nowMs)],
      ['mood_ahead', tripsAhead(db, 'mood_bookings', 'date', nowMs)],
    ] : []),
  ];

  try {
    const settled = await Promise.allSettled(reads.map((entry) => entry[1]));
    const byKey = {};
    reads.forEach((entry, index) => { byKey[entry[0]] = settled[index]; });
    const failures = [];

    const together = (key, aheadKey) => {
      const recentDocs = resultDocs(key, byKey[key], failures);
      if (!glance) return recentDocs;
      const seen = new Set(recentDocs.map((row) => row.id));
      return [...recentDocs, ...resultDocs(aheadKey, byKey[aheadKey], failures).filter((row) => !seen.has(row.id))];
    };
    const bookingDocs = together('bookings', 'bookings_ahead');
    const pendingDocs = resultDocs('pending_bookings', byKey.pending_bookings, failures);
    const moodDocs = together('mood_bookings', 'mood_ahead');
    const reservationsRaw = [
      ...bookingDocs.map((row) => normalizeReservation('bookings', row.id, row.data, nowMs)),
      ...pendingDocs.map((row) => normalizeReservation('pending_bookings', row.id, row.data, nowMs)),
      ...moodDocs.map((row) => normalizeReservation('mood_bookings', row.id, row.data, nowMs)),
    ];
    const deduped = dedupeConfirmedPendingMirrors(reservationsRaw);
    const reservations = deduped.items.sort((a, b) => compareReservations(a, b, nowMs));

    const inquiryItems = [
      ...resultDocs('charter_inquiries', byKey.charter_inquiries, failures)
        .map((row) => normalizeInquiry('charter_inquiries', row.id, row.data, nowMs)),
      ...resultDocs('pending_free_claims', byKey.pending_free_claims, failures)
        .map((row) => normalizeInquiry('pending_free_claims', row.id, row.data, nowMs)),
    ];
    const csItems = resultDocs('cs_tickets', byKey.cs_tickets, failures)
      .map((row) => normalizeCsTicket(row.id, row.data, nowMs));
    const inboxItems = [...inquiryItems, ...csItems];

    const paymentReviews = resultDocs('payment_reviews', byKey.payment_reviews, failures)
      .map((row) => normalizePaymentReview(row.id, row.data, nowMs));
    const decisions = resultDocs('decision_queue', byKey.decision_queue, failures)
      .filter((row) => !isContentDraft(row.data) && !isObsoleteDecision(row.data))
      .map((row) => normalizeDecision(row.id, row.data, nowMs));

    const processorRetryDocs = retryDocs('pending_processor_retries', byKey.pending_processor_retries, failures);
    const emailRetryDocs = retryDocs('pending_email_retries', byKey.pending_email_retries, failures);
    const plannerRetryDocs = retryDocs('pending_ai_planner_retries', byKey.pending_ai_planner_retries, failures);

    let autoAckEnabled = false;
    let autoAckKnown = false;
    let heartbeatOn = false;
    let glanceHome = false;
    const runtimeResult = byKey.runtime_flags;
    if (runtimeResult.status === 'fulfilled') {
      const runtimeData = runtimeResult.value.exists ? (runtimeResult.value.data() || {}) : {};
      autoAckEnabled = runtimeData.inquiry_auto_ack_enabled === true;
      autoAckKnown = true;
      heartbeatOn = runtimeData.cron_heartbeat_enabled === true;
      glanceHome = runtimeData.control_glance_enabled === true;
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

    const sources = reads.map((entry) => sourceState(entry[0], byKey[entry[0]], entry[0] === 'decision_queue' ? decisionLimit : limit));
    if (auth.scoped) {
      // 집계는 위에서 끝까지 돌려 고장을 잡되, 예약·문의 내용은 돌려주지 않는다.
      return json(req, res, 200, {
        ok: true,
        data: { generatedAt: new Date(nowMs).toISOString(), sources, partialErrors: [...new Set(failures)] },
      });
    }
    if (glance) {
      const extra = ['drivers', 'cron_heartbeats', 'bookings_month', 'bookings_ahead', 'mood_ahead'];
      const read = Object.fromEntries(reads.filter(([key]) => key !== 'runtime_flags')
        .map(([key]) => [key, byKey[key].status === 'fulfilled' ? docs(byKey[key].value) : []]));
      read.bookings = bookingDocs;
      read.mood_bookings = moodDocs;
      for (const key of ['drivers', 'cron_heartbeats', 'bookings_month']) if (byKey[key].status === 'rejected') resultDocs(key, byKey[key], failures);
      [read.dispatch_messages, read.stuck_bookings] = await Promise.all([
        askedDrivers(db, aggregate.workItems, failures),
        stuckBookings(db, read.pending_processor_retries, nowMs),
      ]);
      return json(req, res, 200, {
        ok: true,
        data: {
          generatedAt: new Date(nowMs).toISOString(),
          glanceHome,
          limited: sources.some((source) => !extra.includes(source.key) && source.possiblyTruncated),
          ...buildGlance({
            nowMs, workItems: aggregate.workItems, reservations, summary: aggregate.summary,
            docs: read, failures: [...new Set(failures)], heartbeatOn,
            cut: sources.filter((source) => source.possiblyTruncated).map((source) => source.key),
          }),
        },
      });
    }
    return json(req, res, 200, {
      ok: true,
      data: {
        generatedAt: new Date(nowMs).toISOString(),
        glanceHome,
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
