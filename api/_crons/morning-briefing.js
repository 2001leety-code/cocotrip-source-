/**
 * 아침 요약 cron — 매일 KST 08:30, 운영자 텔레그램으로 **하루 한 통**.
 *
 * 2026-12-22 운영자 "텔레그램에 이렇게 알림이 계속와": 아침마다 따로 오던 글(모닝 리포트 07:00 · 콘텐츠 초안 08:00 ·
 *   To-do 10:00 · 교통 한도 경고)을 이 한 통으로 모았다. 규칙 두 가지:
 *   1) 0건인 줄은 쓰지 않는다. 대신 조회에 실패한 것은 반드시 "못 불러온 것" 줄로 남긴다(0건과 실패를 헷갈리지 않게).
 *   2) 예약·결제·취소/환불·오류·손님 문의 즉시 알림은 여기로 옮기지 않는다(tests/unit/telegram-one-morning-digest.test.ts).
 * AI 0% = 순수 코드 집계 + HogQL(SQL) + Firestore. 집계 로직은 morningBriefingAggregate.js(순수, 단위 테스트).
 * cron-runner JOBS + vercel.json("30 23 * * *", KST 08:30) 등록. 텔레그램 /briefing 으로 아무 때나 부를 수 있다.
 */
import { Timestamp } from 'firebase-admin/firestore';
import { initAdminDb } from '../_shared/firebase-admin.js';
import { isNotificationSuppressed } from '../_shared/preview-notification-policy.js';
import { notifyOperatorLong } from '../_shared/operator-alerts.js';
import { getBooksRate } from '../_exchange-rate.js';
import { allUnknown } from '../_shared/booking-amount.js';
import {
  aggregateMorningBriefing, kstYesterdayWindow, kstWeekStartMs, kstMonthStartMs,
} from '../_shared/morningBriefingAggregate.js';
import { fetchMarketingMetrics } from '../_shared/morningBriefingMarketing.js';
import { aggregateDecisionSummary, isObsoleteDecision, DECISION_COLLECTION, DECISION_FETCH_LIMIT } from '../_shared/decisionQueue.js';
import { aggregateApiUsage } from '../_shared/apiPricing.js';
import { mergeOpsV1IntoBriefing } from '../_shared/opsBriefingBridge.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { monthlyBooksForBriefing } from '../_shared/monthly-books.js';
import { hasExplicitTestSignal } from '../_shared/booking-test-flags.js';
import { SHARED_TOUR, isSharedTourGuest, isSharedTourProduct } from '../_shared/shared-tour.js';
import { bookingPickupTime } from '../_shared/pickup-time.js';
import { productDisplayLabel } from '../_shared/pricing.js';
import { isCancelledByAdmin } from '../_shared/admin-cancelled.js';
import { collectDateWatch } from '../_shared/dateWatch.js';
import { isUnassigned } from './dispatch-reminder.js';
import { collectOperatorTodo, groupOperatorTodo } from './operator-todo-reminder.js';
import { isStuckPayment } from '../_shared/payment-settle.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** 매출 칸의 금액. 예약은 있는데 금액을 하나도 모르면 $0.00 이라고 하지 않는다. */
const fmtBucket = (b) => (allUnknown(b) ? '금액 모름' : fmtUsd(b.usd));
const fmtUsd = (n) => `$${(Number(n) || 0).toFixed(2)}`;
/** " (₩133,910)". 실제 환율을 못 받은 날에는 원화를 지어내지 않고 비운다. */
const krwNote = (usd, rate) => (rate ? ` (₩${Math.round((Number(usd) || 0) * rate).toLocaleString()})` : '');

/** 실 epoch → KST 날짜 "2026-12-23". */
function isoKST(ms) {
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 실 epoch → 제목 날짜 "12월 23일 (수)". */
function dayLabelKST(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${['일', '월', '화', '수', '목', '금', '토'][d.getUTCDay()]})`;
}

const MOOD_SERVICE_LABEL = { vehicle: '차량', airport: '공항', manager: '매니저' };
const NOT_RUNNING = new Set(['CANCELED', 'CANCELLED', 'REFUNDED']);
const TODO_SOURCE_LABEL = {
  couponWarnings: '수동 환불 대상', cs_tickets: '미답변 문의', plan_complaints: '일정 신고', users: '가입 쿠폰',
  unprocessedBookings: '바우처 누락', refundRequests: '환불 요청', charterInquiries: '차터 문의', routeChecks: '길 확인할 예약',
};

/**
 * 오늘(KST) 출발하는 예약 — 코코트립 bookings + MOOD. 순수 함수.
 * 손님 이름·연락처는 넣지 않는다(시간·상품·인원만). 테스트·취소·환불·AI 플래너(차가 없는 상품)는 뺀다.
 */
export function buildTodayTrips(bookingDocs = [], moodDocs = []) {
  const trips = [];
  for (const b of bookingDocs) {
    if (NOT_RUNNING.has(String(b.status || '').toUpperCase()) || isCancelledByAdmin(b) || hasExplicitTestSignal(b.id, b)) continue;
    if (String(b.productType || '').replace(/-/g, '_').startsWith('ai_planner')) continue;
    const pax = Number(b.paxCount) || 0;
    const pending = String(b.status || '').toUpperCase() === 'PENDING';
    trips.push({
      time: bookingPickupTime(b) || '',
      text: `${productDisplayLabel(b.productType)}${pax > 0 ? ` ${pax}명` : ''}${pending ? ' (확정 전)' : ''}`,
      unassigned: isUnassigned(b),
    });
  }
  for (const m of moodDocs) {
    if (NOT_RUNNING.has(String(m.status || '').toUpperCase())) continue;
    trips.push({ time: String(m.startTime || ''), text: `MOOD ${MOOD_SERVICE_LABEL[m.serviceType] || '예약'}`, unassigned: false });
  }
  // 시간 없는 예약은 맨 아래로.
  return trips.sort((x, y) => (x.time || '99:99').localeCompare(y.time || '99:99'));
}

// 서울 나이트투어 = 다른 손님과 같이 타는 투어(운영자 2026-12-23). 숫자는 src/data/tours.ts minPax·maxPax 와 같아야 한다(시험이 잠근다).

/**
 * 오늘·내일·모레 나이트투어 중 인원이 모자라거나 넘친 날만 한 줄씩. 순수 함수 — 손님에게 보내거나 환불하는 일은 하지 않는다.
 * 이틀 전에 손님께 알리기로 했으므로 모레 줄이 "오늘 알릴 것"이다. 확정 전(PENDING)은 따로 센다.
 */
export function buildSharedTourLines(bookingDocs = [], dayISOs = []) {
  const byDay = new Map();
  for (const b of bookingDocs) {
    if (!isSharedTourProduct(b.productType) || !dayISOs.includes(b.tourDate)) continue;
    const confirmed = isSharedTourGuest(b.id, b); // 예약 검사와 같은 판정 — 환불 중인 손님을 세면 모자란 날을 놓친다
    const pending = String(b.status || '').toUpperCase() === 'PENDING' && !hasExplicitTestSignal(b.id, b);
    if (!confirmed && !pending) continue;
    const day = byDay.get(b.tourDate) || { pax: 0, pending: 0 };
    day[confirmed ? 'pax' : 'pending'] += Number(b.paxCount) || 0;
    byDay.set(b.tourDate, day);
  }
  const lines = [];
  dayISOs.forEach((iso, i) => {
    const day = byDay.get(iso);
    if (!day) return;
    const label = `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))} 야경 투어 <b>${day.pax}명</b>${day.pending ? ` (확정 전 ${day.pending}명 따로)` : ''}`;
    if (day.pax < SHARED_TOUR.min) lines.push(`${label} · 최소 ${SHARED_TOUR.min}명에서 ${SHARED_TOUR.min - day.pax}명 모자람${i === 2 ? ' → 오늘 손님께 날짜 변경이나 전액 환불을 안내해 주세요' : ''}`);
    else if (day.pax > SHARED_TOUR.max) lines.push(`${label} · 한 차 ${SHARED_TOUR.max}명을 넘음`);
  });
  return lines;
}

/**
 * 아침 한 통. 0건인 줄은 쓰지 않는다.
 * @param {object} extra { trips, sharedTourLines, todoGroups, draftCount, dateWatch }
 */
export function buildMessage(agg, rate, marketing, decisions, apiCost, failedSections, ops, extra) {
  const { revenue, trends, byProduct, aiPlanner, newUsers, errors, customer, window } = agg;
  const { trips = [], sharedTourLines = [], todoGroups = [], draftCount = 0, openRefunds = 0, openPayments = 0 } = extra || {};
  const failed = [...(failedSections || [])];
  // 방문자 통계: 키를 아예 안 넣은 상태(not_configured)는 매일 알릴 일이 아니다. 그 밖의 실패만 알린다.
  if (!marketing || (marketing.skipped && marketing.reason !== 'not_configured')) failed.push('방문자 통계');

  // 🚐 오늘
  const today = [];
  if (trips.length) {
    today.push(`🚐 오늘 출발 <b>${trips.length}건</b>`);
    today.push(...trips.slice(0, 10).map((t) => `  · ${esc(t.time || '시간 미정')} ${esc(t.text)}${t.unassigned ? ' · <b>기사 미배정</b>' : ''}`));
    if (trips.length > 10) today.push(`  · 그 밖에 ${trips.length - 10}건`);
  }
  if (sharedTourLines.length) today.push('🌙 야경 투어 인원 확인', ...sharedTourLines.map((line) => `  · ${line}`));

  // 어제
  const yesterday = [];
  if (revenue.count > 0) {
    const month = trends.month.count > 0 ? ` · 이번달 ${fmtBucket(trends.month)}(${trends.month.count}건)` : '';
    yesterday.push(`💰 어제 매출 <b>${fmtBucket(revenue)}</b> · ${revenue.count}건${revenue.unknown ? `(달러 금액 모름 ${revenue.unknown}건 뺌)` : ''}${allUnknown(revenue) ? '' : krwNote(revenue.usd, rate)}${revenue.dueKRW ? ` · 만나는 날 받을 잔금 ${revenue.dueKRW.toLocaleString('ko-KR')}원 포함` : ''}${month}`);
    yesterday.push(...Object.entries(byProduct).filter(([, v]) => v.count > 0).map(([k, v]) => `  · ${esc(k)} ${v.count}건 ${fmtBucket(v)}`));
  }
  if (aiPlanner.paidCount > 0) yesterday.push(`🤖 AI 플래너 유료 <b>${aiPlanner.paidCount}건</b>`);
  if (newUsers > 0) yesterday.push(`👤 신규 가입 <b>${newUsers}명</b>`);
  if (customer.newTickets > 0) yesterday.push(`💬 신규 문의 <b>${customer.newTickets}건</b>`);
  if (errors.total > 0) {
    const sev = errors.bySeverity;
    yesterday.push(`🛠️ 어제 오류 <b>${errors.total}건</b> (심각 ${sev.critical} · 높음 ${sev.high} · 보통 ${sev.medium} · 낮음 ${sev.low})`);
    yesterday.push(...errors.top.map((t) => `  · ${esc(t.key)} ${t.count}회`));
  }
  const quietYesterday = yesterday.length === 0;
  if (marketing && !marketing.skipped && marketing.visitors > 0) yesterday.push(`👀 어제 방문자 <b>${marketing.visitors.toLocaleString()}명</b>`);
  if (ops && Array.isArray(ops.changes) && ops.changes.length > 0) {
    yesterday.push(`운영원장 변경 감지 <b>${ops.changes.length}건</b>`);
    yesterday.push(...ops.changes.slice(0, 3).map((item) => `  · ${esc(item.title)}`));
  }
  if (ops && Array.isArray(ops.failures) && ops.failures.length > 0) {
    const failureLabel = {
      queued: '실행 대기', claimed: '담당 지정', running: '실행 중', validating: '검증 중',
      awaiting_approval: '승인 대기', succeeded: '완료', partial: '일부 실패', blocked: '차단',
      failed: '실패', skipped: '건너뜀', stale: '갱신 지연',
    };
    const severityLabel = { warning: '경고', critical: '심각', unknown: '상태 미상' };
    yesterday.push(`운영원장 실패/경보 <b>${ops.failures.length}건</b>`);
    yesterday.push(...ops.failures.slice(0, 3).map((item) => {
      const status = item.runStatus === 'succeeded'
        ? (severityLabel[item.severity] || failureLabel[item.runStatus])
        : (failureLabel[item.runStatus] || severityLabel[item.severity] || '경보');
      const detail = item.summary ? ` · ${esc(item.summary)}` : '';
      return `  · ${esc(item.title)} (${esc(status)})${detail}`;
    }));
  }

  // 📌 챙길 일 (건수만 — 건별 목록은 /admin/decisions)
  const todo = todoGroups.map((g) => `  · ${esc(g.label)} <b>${g.count}건</b>`);
  if (openPayments > 0) todo.unshift(`  · 아직 확인 중인 결제 <b>${openPayments}건</b>`);
  if (openRefunds > 0) todo.unshift(`  · 아직 끝나지 않은 환불 <b>${openRefunds}건</b>`);
  let decisionLink = todoGroups.length > 0;
  if (decisions && decisions.total > 0) {
    const opsTotal = Number(decisions.opsTotal) || 0;
    todo.push(opsTotal > 0
      ? `  · 확인/승인 대기 <b>${decisions.total}건</b> (운영원장 ${opsTotal}건)`
      : `  · 승인/거절 대기 <b>${decisions.total}건</b>`);
    todo.push(...decisions.top.map((d) => `     - ${esc(d.title)}${d.type === 'ops' ? ' <i>(운영원장)</i>' : ''}`));
    if (opsTotal > 0) todo.push('     - Brain 운영 원장에서 확인');
    if (opsTotal === 0 || Number(decisions.queueTotal) > 0) decisionLink = true;
  }

  const rest = [...((extra && extra.monthlyBooks) || [])]; // 📒 지난달 장부 (1일·8일, monthly-books.js)
  if (draftCount > 0) { rest.push(`🗂 SNS 글 초안 <b>${draftCount}건</b>`); decisionLink = true; }
  // AI 사용료는 $1 넘을 때만(몇 센트를 매일 적지 않는다).
  if (apiCost && apiCost.totalUsd >= 1) rest.push(`💸 이번달 AI 사용료 <b>${fmtUsd(apiCost.totalUsd)}</b>${krwNote(apiCost.totalUsd, rate)}`);
  if (failed.length) rest.push(`⚠️ 못 불러온 것: ${failed.map(esc).join(', ')} (0건이라는 뜻이 아니에요)`);

  if (quietYesterday && failed.length === 0) yesterday.unshift('어제는 새 예약·가입·문의·오류가 없었어요.');
  // 🗓 곧 끝나거나 낡는 것 (dateWatch.js)
  const { lines: watchLines = [], privacy = null } = (extra && extra.dateWatch) || {};
  const watch = [...(privacy ? [esc(privacy)] : []), ...(watchLines.length ? ['🗓 곧 끝나거나 다시 볼 것', ...watchLines.map((line) => `  · ${esc(line)}`)] : [])];

  const L = ['☀️ <b>코코트립 아침 요약</b>', `📅 ${dayLabelKST(window.todayStartMs)}`];
  for (const part of [today, yesterday, todo.length ? ['📌 챙길 일', ...todo] : [], watch, rest]) if (part.length) L.push('', ...part);
  L.push('', decisionLink ? '🌐 cocotripkr.com/admin/decisions' : '🌐 cocotripkr.com/admin');
  return L.join('\n');
}

// onDemand: 텔레그램 어드민봇 /briefing 에서 직접 호출 가능하도록 export.
//   내부에서 notifyOperatorLong 으로 운영자 텔레그램에 직접 발송(send-type) — 호출자는
//   별도 재전송 금지(중복 발송 방지). cron-runner / vercelHandler 경로는 무변경.
export async function morningBriefingTask(options = {}) {
  const opsV1Input = options && Object.prototype.hasOwnProperty.call(options, 'opsV1Input')
    ? options.opsV1Input
    : undefined;
  const db = initAdminDb();
  if (!db) {
    await notifyOperatorLong('todo', '⚠️ <b>코코트립 아침 요약</b>\n데이터베이스에 연결하지 못해 오늘 요약을 만들지 못했어요.', { skipPrefix: true }).catch(() => {});
    return { statusCode: 200, body: 'no-db' };
  }

  const now = new Date();
  const { yStartMs, todayStartMs } = kstYesterdayWindow(now);
  const weekStartMs = kstWeekStartMs(now);
  const monthStartMs = kstMonthStartMs(now);
  const trendStartMs = Math.min(weekStartMs, monthStartMs); // 추세용 bookings fetch 시작(이른 쪽).

  // createdAt 타입: bookings/users/cs_tickets = Firestore Timestamp / plans = createdAtMs(number) / error_log = number(Date.now()).
  //   ⚠️ cs_tickets 는 serverTimestamp(Timestamp) — number 로 쿼리하면 타입버킷 불일치로 0건(신규문의 항상 0이던 버그, 2026-06-15 fix).
  const sinceTrend = Timestamp.fromMillis(trendStartMs);
  const sinceY = Timestamp.fromMillis(yStartMs);
  const untilY = Timestamp.fromMillis(todayStartMs);

  const todayISO = isoKST(todayStartMs);
  const nextDays = [0, 1, 2].map((d) => isoKST(todayStartMs + d * 24 * 3600 * 1000));

  // 📒 지난달 장부 — 1일과 8일에만 읽는다. 다른 조회와 같이 시작하고, 오류가 나거나 느려도 나머지 요약은 그대로 간다.
  const booksRead = monthlyBooksForBriefing(db, todayISO);

  const [bk, pl, us, er, cs, dq, au, tb, tm, td, st, rf, ps] = await Promise.allSettled([
    db.collection('bookings').where('createdAt', '>=', sinceTrend).get(),                                  // 추세용 ~한달치
    db.collection('plans').where('createdAtMs', '>=', yStartMs).where('createdAtMs', '<', todayStartMs).get(),
    db.collection('users').where('createdAt', '>=', sinceY).where('createdAt', '<', untilY).get(),
    db.collection('error_log').where('createdAt', '>=', yStartMs).where('createdAt', '<', todayStartMs).get(), // number
    db.collection('cs_tickets').where('createdAt', '>=', sinceY).where('createdAt', '<', untilY).get(), // Timestamp
    db.collection(DECISION_COLLECTION).where('status', '==', 'pending').limit(DECISION_FETCH_LIMIT).get(), // 📥 결정 대기(현재)
    db.collection('api_usage').where('ms', '>=', monthStartMs).get(),                                      // 💸 이번달 AI 사용량(number ms)
    db.collection('bookings').where('tourDate', '==', todayISO).get(),                                      // 🚐 오늘 출발(단일 필드 = 색인 불필요)
    db.collection('mood_bookings').where('date', '==', todayISO).get(),                                     // 🚐 MOOD 오늘
    collectOperatorTodo(db),                                                                               // 📌 챙길 일
    db.collection('bookings').where('tourDate', 'in', nextDays).get(),                                      // 🌙 같이 타는 투어 인원(단일 필드 = 색인 불필요)
    db.collection('bookings').where('refundOpen', '==', true).get(),                                        // 환불 스윕이 멈춰도 아침엔 보이게
    db.collection('used_paypal_orders').where('settleOpen', '==', true).get(),                              // 결제 스윕도 같다
  ]);

  const failed = [];
  const docs = (r, label) => {
    if (r.status === 'fulfilled') return r.value.docs.map((d) => ({ id: d.id, ...d.data() }));
    console.error(`[morning-briefing] ${label} 조회 실패:`, r.reason && r.reason.message);
    failed.push(label);
    return [];
  };

  const agg = aggregateMorningBriefing({
    bookingDocs: docs(bk, '예약'),
    planDocs: docs(pl, '플랜'),
    userDocs: docs(us, '가입'),
    errorDocs: docs(er, '오류'),
    cstDocs: docs(cs, '문의'),
  }, { now });

  // 해결된 문제의 묵은 카드(교통 한도 헛경보)는 빼고, SNS 초안은 "챙길 일" 이 아니라 따로 건수만.
  const pendingDocs = docs(dq, '승인 대기').filter((d) => !isObsoleteDecision(d));
  const decisionDocs = pendingDocs.filter((d) => d.type !== 'content_publish');
  const decisions = aggregateDecisionSummary(decisionDocs);
  const apiCost = aggregateApiUsage(docs(au, 'AI 사용료'));
  const briefing = mergeOpsV1IntoBriefing({ agg, decisions }, opsV1Input, { existingDecisionDocs: decisionDocs });

  const extra = {
    trips: buildTodayTrips(docs(tb, '오늘 출발'), docs(tm, 'MOOD 오늘 예약')),
    sharedTourLines: buildSharedTourLines(docs(st, '야경 투어 인원'), nextDays),
    todoGroups: [],
    draftCount: pendingDocs.length - decisionDocs.length,
    openRefunds: docs(rf, '끝나지 않은 환불').filter((b) => now.getTime() - Number((b.refundRequest || {}).requestedAtMs || 0) > 1_200_000).length,
    openPayments: docs(ps, '확인 중인 결제').filter((lock) => isStuckPayment(lock, now.getTime())).length,
  };
  if (td.status === 'fulfilled') {
    extra.todoGroups = groupOperatorTodo(td.value.data);
    failed.push(...td.value.collectionMissing.map((k) => TODO_SOURCE_LABEL[k] || k));
    if (td.value.data.scanIncomplete) failed.push('오래된 예약 일부');
  } else {
    console.error('[morning-briefing] 챙길 일 조회 실패:', td.reason && td.reason.message);
    failed.push('챙길 일');
  }

  // 🗓 곧 끝나거나 낡는 것 — 던지지 않는다. 못 읽은 표는 "못 불러온 것" 에 남는다.
  extra.dateWatch = await collectDateWatch(db, todayISO, now.getTime());
  failed.push(...extra.dateWatch.failed);

  // 마케팅 — graceful (네트워크).
  const marketing = await fetchMarketingMetrics(yStartMs, todayStartMs).catch((e) => ({ skipped: true, reason: (e && e.message) || 'error' }));

  const realRate = await getBooksRate();
  const rate = realRate ? realRate.krwPerUsd : null;

  const books = await booksRead; // 못 읽은 것은 "못 불러온 것" 에 남는다
  extra.monthlyBooks = books.lines;
  failed.push(...books.failed);

  const msg = buildMessage(briefing.agg, rate, marketing, briefing.decisions, apiCost, failed, briefing.ops, extra);
  const result = await notifyOperatorLong('todo', msg, { skipPrefix: true });
  if (isNotificationSuppressed(result)) return { statusCode: 200, body: 'suppressed', notification: result };
  if (!result.ok) {
    console.error('[morning-briefing] 텔레그램 발송 실패:', result.error);
    return { statusCode: 500, body: `send-fail:${result.error || 'unknown'}` };
  }
  return { statusCode: 200, body: `sent (매출 ${agg.revenue.count} · 오류 ${agg.errors.total} · 문의 ${agg.customer.newTickets})` };
}

export default async function vercelHandler(req, res) {
  if (req && req.method === 'OPTIONS') return res.status(200).end();
  const auth = await verifyCronRequest(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  }
  try {
    const r = await morningBriefingTask();
    return res.status(r.statusCode || 200).json({ ok: (r.statusCode || 200) < 400, body: r.body, ...(isNotificationSuppressed(r.notification) ? { notification: r.notification } : {}) });
  } catch (e) {
    console.error('[morning-briefing] 실패:', e && e.message);
    return res.status(500).json({ error: e && e.message });
  }
}
