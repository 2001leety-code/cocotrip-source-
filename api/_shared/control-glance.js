/**
 * 관리 첫 화면(1안 '정할 것부터')이 읽을 한 덩어리 (2026-12-25).
 *
 * 운영센터의 '할 일' 은 사이트가 다시 해 보는 중인 일과, 눌러도 아무 일이 없는 알림 카드까지 한 줄로 세었다.
 * 여기서는 같은 자료를 네 갈래로 나눈다. 읽기만 하고 아무것도 바꾸지 않는다.
 *
 *   decide   = 운영자가 꼭 정할 것. 다섯 종류뿐이다(운영자 결정 "5종류로 줄여").
 *   troubles = 사이트가 하다가 못 끝낸 일. 저절로는 안 풀린다.
 *   retrying = 사이트가 다시 해 보는 중. 할 일로 세지 않는다.
 *   notices  = 알아 두면 되는 것.
 *
 * 응답에 손님 이름·메일·전화번호를 넣지 않는다. 시험 예약은 세지 않고 몇 건을 뺐는지만 말한다.
 */
import { aggregateAdminSales } from './adminSalesAggregate.js';
import { isStuckRetry, kstDayStartMs, toMillis } from './adminAiOpsAggregate.js';
import { isAdminBypassBooking } from './admin-bypass-detector.js';
import { isKnownTestBooking } from './booking-test-flags.js';
import { cronHealth } from './cron-heartbeat.js';
import { DISPATCH_ANSWER_MS, dispatchState } from './dispatch-state.js';
import { surgeName } from './error-surge-names.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_MS = 9 * 60 * 60 * 1000;
const RETRY_LIMIT = 5; // api/_crons/*-retry-sweep.js MAX_ATTEMPTS
const RETRY_NAMES = { processor_retry: '예약 뒤처리', email_retry: '손님 메일', planner_retry: 'AI 일정' };
const RETRY_ROWS = { processor_retry: 'pending_processor_retries', email_retry: 'pending_email_retries', planner_retry: 'pending_ai_planner_retries' };
const CLOSED = new Set(['canceled', 'cancelled', 'refunded', 'rejected', 'failed']);

export const DECIDE_KINDS = Object.freeze(['driver', 'refund', 'money', 'answer', 'quote']);

const text = (value) => String(value || '').trim();
const isTestRow = (id, data) => isAdminBypassBooking({ id, ...data }) || isKnownTestBooking(id, data);

/** 할 일 한 줄이 어느 갈래인지. 모르는 것은 숨기지 않고 '못 끝낸 일' 로 올린다. */
export function sortWorkItem(item, { decisionType = '', processorRetrying = false } = {}) {
  switch (item.type) {
    case 'reservation':
      if (item.sourceSystem === 'pending_bookings') return 'money';
      if (item.nextAction.startsWith('배차')) return 'driver';
      if (item.nextAction.startsWith('환불')) return 'refund';
      return processorRetrying ? 'retrying' : 'trouble'; // 확인 메일·바우처 뒤처리
    case 'payment_review': return 'money';
    case 'cs': return 'answer';
    case 'inquiry': return item.sourceSystem === 'pending_free_claims' ? 'notice' : 'quote'; // 무료 신청은 2026-11-22 에 닫혔다
    case 'automation': return item.status === 'retrying' ? 'retrying' : 'trouble';
    case 'decision':
      if (decisionType === 'payment-audit') return 'money';
      return decisionType === 'plan-stuck' ? 'trouble' : 'notice'; // 나머지는 승인·거절을 눌러도 아무 일이 없는 알림
    default: return 'trouble';
  }
}

function tripFacts(data) {
  const van = data.van && typeof data.van === 'object' ? data.van : {};
  return {
    date: text(data.tourDate || data.dateStart || data.date || data.eventDate).slice(0, 10),
    time: text(data.tourTime || data.pickupTime || van.pickupTime || data.refundStartTime || data.startTime).slice(0, 5),
    product: text(data.productType || data.product || data.serviceType),
    pax: Number(data.paxCount || data.passengers || data.pax) || 0,
    usd: Number(data.amountUSD || data.priceUSD) || 0,
  };
}

/** 이 예약을 이 기사님께 이미 물었다면 그 결과. 텔레그램 기록(dispatch_messages)이 먼저, 없으면 예약에 남은 마지막 요청. */
function askedBefore(messages, id, data, nowMs) {
  const asked = new Map();
  for (const { data: message } of messages) {
    if (String(message.orderID) !== id) continue;
    if (message.closedReason === 'REPLACED') continue; // 답을 안 한 것이 아니라 우리가 거둔 요청
    const sent = toMillis(message.sentAt);
    const word = message.status === 'rejected' ? 'rejected' : message.status === 'sent' && nowMs - sent < DISPATCH_ANSWER_MS ? 'waiting' : ['sent', 'expired'].includes(message.status) ? 'no_answer' : '';
    if (word) asked.set(String(message.driverChatId), word);
  }
  const last = data.dispatchedTo && data.dispatchedTo.chatId ? String(data.dispatchedTo.chatId) : '';
  const { state } = dispatchState(data, nowMs);
  if (last && !asked.has(last) && ['rejected', 'no_answer', 'waiting'].includes(state)) asked.set(last, state);
  return asked;
}

function driverChoices(drivers, date, bookings, exceptId, asked) {
  const busy = new Set();
  for (const { id, data } of bookings) {
    if (id === exceptId || CLOSED.has(text(data.status).toLowerCase()) || text(data.tourDate).slice(0, 10) !== date) continue;
    const { state } = dispatchState(data);
    if (data.driverChatId && !['rejected', 'none', 'no_answer'].includes(state)) busy.add(String(data.driverChatId));
  }
  return drivers
    .filter((driver) => driver.data.active !== false)
    .map((driver) => ({ id: driver.id, name: text(driver.data.name), vehicle: text(driver.data.vehicle), busy: busy.has(driver.id), asked: asked.get(driver.id) || '' }))
    .sort((a, b) => Number(a.busy || a.asked !== '') - Number(b.busy || b.asked !== '') || Number(a.busy) - Number(b.busy) || a.name.localeCompare(b.name, 'ko'));
}

/** 이번 달과 지난달의 날마다 매출. 매출 화면과 같은 셈(aggregateAdminSales)을 쓴다. */
export function monthSales(rows, nowMs) {
  const wall = new Date(nowMs + KST_MS);
  const [year, month, today] = [wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()];
  const lastDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const { daily } = aggregateAdminSales(rows, { now: wall, days: today + lastDays });
  const slim = ({ usd, count, unknown, dueKRW }) => ({ usd, count, ...(unknown ? { unknown } : {}), ...(dueKRW ? { dueKRW } : {}) });
  return {
    month: `${year}-${String(month + 1).padStart(2, '0')}`,
    today,
    days: new Date(Date.UTC(year, month + 1, 0)).getUTCDate(),
    daily: daily.slice(lastDays).map(slim),
    last: daily.slice(0, lastDays).map(slim),
  };
}

/** 지난달 1일(한국) 0시. 이 뒤의 예약만 읽으면 된다. */
export function salesFromMs(nowMs) {
  const wall = new Date(nowMs + KST_MS);
  return Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() - 1, 1) - KST_MS;
}

function doneToday(cron, salesRows, nowMs) {
  const dayStart = kstDayStartMs(nowMs);
  const items = cron.jobs.filter((job) => job.work > 0).map((job) => ({ key: job.job, label: job.label, count: job.work }));
  const booked = (salesRows || []).filter((row) => row._createdAtMs >= dayStart
    && row.paymentVerified === true && text(row.status).toLowerCase() === 'confirmed').length;
  if (booked) items.push({ key: 'booked', label: '결제 확인하고 예약 확정', count: booked });
  items.sort((a, b) => b.count - a.count);
  return { total: items.reduce((sum, item) => sum + item.count, 0), items };
}

/**
 * @param {{ nowMs: number, workItems: object[], reservations: object[], summary: object,
 *   docs: Record<string, { id: string, data: object }[]>, failures: string[], heartbeatOn: boolean }} args
 *   docs 의 bookings_month 는 지난달 1일부터의 예약 전부(순서와 상한 없음). 못 읽은 원본은 failures 에 이름이 있다.
 */
export function buildGlance({ nowMs, workItems, reservations, summary, docs, failures, heartbeatOn, cut = [] }) {
  const failed = new Set(failures);
  const rows = (key) => docs[key] || [];
  const raw = new Map(['bookings', 'pending_bookings', 'mood_bookings', 'charter_inquiries', 'cs_tickets', 'payment_reviews', 'decision_queue']
    .flatMap((key) => rows(key).map((row) => [`${key}:${row.id}`, row.data])));
  // 다시 해 보는 중인 예약만 '다시 하는 중' 으로 본다. 다른 예약의 일까지 숨기지 않게.
  const retryingIds = new Set(rows('pending_processor_retries').filter((row) => row.data.status === 'pending')
    .flatMap((row) => [row.id, text((row.data.payload || {}).orderID)]).filter(Boolean));

  const out = { decide: [], troubles: [], retrying: [], notices: [] };
  let tests = 0;
  let stuckTests = 0;
  const stuckBooking = new Map(rows('stuck_bookings').map((row) => [row.id, row.data]));
  // 예약을 보고 가리는 것은 예약 뒤처리뿐이다. 메일과 AI 일정의 문서 이름은 예약 번호가 아닐 수 있다.
  const isTestRetry = (source, row) => {
    if (isTestRow(row.id, row.data)) return true;
    // 장바구니의 뒤처리 이름은 '주문번호__줄' 이고, 안에는 줄 없는 주문번호만 적히기도 한다.
    const orderID = text((row.data.payload || {}).orderID);
    const sameOrder = !orderID || row.id === orderID || row.id.startsWith(`${orderID}__`);
    return source === 'pending_processor_retries' && sameOrder && stuckBooking.has(row.id) && isTestRow(row.id, stuckBooking.get(row.id));
  };
  const showRetrying = (item, base, list) => {
    const tries = list.filter((row) => row.data.status === 'pending').map((row) => Number(row.data.attempts) || 0);
    out.retrying.push({ ...base, label: RETRY_NAMES[item.sourceSystem] || item.title, count: tries.length, tried: Math.min(RETRY_LIMIT, Math.max(0, ...tries)), limit: RETRY_LIMIT });
  };
  const surges = [];
  for (const item of workItems) {
    const data = raw.get(item.workItemId) || {};
    if (item.type === 'reservation' && isTestRow(item.sourceRecordId, data)) { tests += 1; continue; }
    const place = sortWorkItem(item, { decisionType: text(data.type), processorRetrying: retryingIds.has(item.sourceRecordId) });
    const base = { id: item.workItemId, link: item.deepLink, ageHours: item.ageHours };
    if (DECIDE_KINDS.includes(place)) {
      out.decide.push({
        ...base, kind: place, urgent: item.priority === 'P0', source: item.sourceSystem, recordId: item.sourceRecordId,
        ...(item.type === 'decision' ? { title: text(data.title) } : tripFacts(data)),
        ...(place === 'driver' ? {
          dispatch: { state: dispatchState(data, nowMs).state, driver: dispatchState(data, nowMs).driver },
          drivers: ['drivers', 'bookings', 'bookings_ahead', 'dispatch_messages'].some((key) => failed.has(key)) ? null
            : driverChoices(rows('drivers'), text(data.tourDate).slice(0, 10), rows('bookings'), item.sourceRecordId, askedBefore(rows('dispatch_messages'), item.sourceRecordId, data, nowMs)),
        } : {}),
      });
    } else if (place === 'retrying') {
      if (item.type !== 'automation') continue; // 같은 일이 아래 자동 처리 한 줄로 이미 나온다
      showRetrying(item, base, rows(RETRY_ROWS[item.sourceSystem]));
    } else if (place === 'trouble') {
      // 시험 예약에서 멈춘 것뿐이면 못 끝낸 일이 아니다. 하나라도 진짜이거나 모르면 그대로 알린다.
      const source = item.type === 'automation' ? RETRY_ROWS[item.sourceSystem] : '';
      const stuck = rows(source).filter((row) => isStuckRetry(row.data, nowMs));
      // 목록이 상한에서 잘렸으면 뒤에 진짜가 있을 수 있다. 그때는 가리지 않는다.
      if (stuck.length && !cut.includes(source) && stuck.every((row) => isTestRetry(source, row))) {
        stuckTests += stuck.length;
        const others = rows(source).filter((row) => row.data.status === 'pending' && !isTestRetry(source, row));
        if (others.length) showRetrying(item, base, others);
        continue;
      }
      out.troubles.push({ ...base, label: item.type === 'automation' ? RETRY_NAMES[item.sourceSystem] || '자동 처리' : text(data.title) || '예약 뒤처리', detail: item.type === 'automation' ? '여러 번 해 봤지만 안 됐어요. 눌러서 확인해 주세요.' : text(data.summary).slice(0, 120), count: 1 });
    } else if (item.type === 'decision' && text(data.type) === 'error-surge') {
      surges.push({ ...base, name: surgeName(data.title), at: toMillis(data.createdAtMs || data.createdAt) });
    } else if (item.type === 'decision') {
      out.notices.push({ ...base, label: text(data.title) || '알림', detail: text(data.summary).slice(0, 120) });
    }
  }
  // 기사님을 찾을 예약끼리는 먼저 떠나는 것이 앞. 할 일 목록은 날짜까지만 보고 줄을 세워, 같은 날 새벽 예약이 뒤로 갈 수 있다.
  const seats = out.decide.flatMap((item, i) => (item.kind === 'driver' ? [i] : []));
  const leaves = (item) => `${item.date || '9999'} ${item.time || '99:99'}`;
  seats.map((i) => out.decide[i]).sort((a, b) => Number(b.urgent) - Number(a.urgent) || leaves(a).localeCompare(leaves(b))).forEach((item, n) => { out.decide[seats[n]] = item; });

  const oldClaims = workItems.filter((item) => item.sourceSystem === 'pending_free_claims').length;
  if (oldClaims) out.notices.push({ id: 'old-claims', link: '/admin/claims?tab=claims', label: `예전 무료 플랜 신청 ${oldClaims}건`, detail: '새 신청은 받지 않아요. 답하지 않아도 됩니다.', ageHours: 0 });
  if (surges.length) {
    const names = [...new Set(surges.map((item) => item.name))];
    const lastMs = Math.max(...surges.map((item) => item.at));
    const last = lastMs > 0 ? new Date(lastMs + KST_MS) : null;
    out.notices.push({ id: 'error-surge', link: surges[0].link, label: `같은 오류가 하루에 여러 번 난 것 ${surges.length}가지`, detail: `${last ? `마지막은 ${last.getUTCMonth() + 1}월 ${last.getUTCDate()}일. ` : ''}${names.join(', ')}`, ageHours: Math.min(...surges.map((item) => item.ageHours)) });
  }
  if (stuckTests) out.notices.push({ id: 'stuck-tests', link: '/admin/reconciliation', label: `시험 예약에서 멈춘 뒤처리 ${stuckTests}건은 빼고 세었어요`, detail: '', ageHours: 0 });
  if (tests) out.notices.push({ id: 'tests', link: '/admin/all-bookings', label: `시험 예약 ${tests}건은 빼고 세었어요`, detail: '', ageHours: 0 });

  const cron = cronHealth(failed.has('cron_heartbeats') ? null : rows('cron_heartbeats'), { enabled: heartbeatOn, nowMs });
  const monthRows = failed.has('bookings_month') ? null : rows('bookings_month')
    .filter((row) => !isTestRow(row.id, row.data))
    .map((row) => ({ id: row.id, ...row.data, _createdAtMs: toMillis(row.data.createdAt) }));

  const dayStart = kstDayStartMs(nowMs);
  const live = reservations.filter((item) => !item.isTest && !CLOSED.has(text(item.reservationStatus).toLowerCase())
    && !isTestRow(item.sourceRecordId, raw.get(item.workItemId) || {}));
  const within = (days) => live.filter((item) => item.tripAtMs >= dayStart && item.tripAtMs < dayStart + days * DAY_MS);
  const reservationsKnown = !['bookings', 'pending_bookings', 'mood_bookings', 'bookings_ahead', 'mood_ahead'].some((key) => failed.has(key));
  const inboxKnown = !['charter_inquiries', 'cs_tickets'].some((key) => failed.has(key));

  return {
    ...out,
    cron: { ...cron, jobs: cron.jobs.map(({ job, label, state, lastRunAtMs, lastOkAtMs, work }) => ({ job, label, state, lastRunAtMs, lastOkAtMs, work })) },
    done: doneToday(cron, monthRows, nowMs),
    sales: monthRows ? monthSales(monthRows, nowMs) : null,
    counts: {
      today: reservationsKnown ? within(1).length : null,
      week: reservationsKnown ? within(8).length : null,
      waiting: inboxKnown ? summary.openCs + out.decide.filter((item) => item.kind === 'quote').length : null,
    },
    trips: reservationsKnown ? within(1).map((item) => {
      const data = raw.get(item.workItemId) || {};
      const { state, driver } = dispatchState(data, nowMs);
      const facts = tripFacts(data);
      return { id: item.workItemId, link: item.deepLink, time: facts.time, source: item.sourceSystem, product: facts.product, driver, dispatch: item.sourceSystem === 'bookings' ? state : '' };
    }).sort((a, b) => (a.time || '99').localeCompare(b.time || '99')) : null,
    unread: [...failed],
  };
}
