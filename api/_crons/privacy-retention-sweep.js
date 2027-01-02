/**
 * 개인정보 보관 기간 정기 작업 — GET /api/cron-runner?job=privacy-retention-sweep
 *
 * 🔒 기본은 "개수만 셈". 실제로 지우려면 운영자가 PRIVACY_RETENTION_DELETE_ENABLED='true' 를 따로 켠다.
 * 결과는 개수만 `privacy_retention_state/last` 에 남긴다(이름·이메일·문서 내용 없음).
 *
 * 🔒 배차 메모(bookings.dispatchMemo)는 스위치가 하나 더 있다: PRIVACY_RETENTION_DISPATCH_MEMO_ENABLED='true' 까지 켜야 지운다.
 *   그 전에는 위 스위치가 켜져 있어도 세기만 한다(dueCountOnly).
 *
 * - 예약·결제 문서는 통째로 지우지 않는다: 여행 준비 칸만 "칸 삭제"(FieldValue.delete)로 비운다.
 *   빈 값 덮어쓰기·문서 통째 다시 쓰기 금지(undefined 쓰기 거부, Timestamp 뭉개짐 — src/lib/firestore-safe.ts 참고).
 *   배열 칸(cart_orders.lines)만 다시 쓰며, 그때도 평범한 객체만 복사한다(withoutKeysDeep).
 * - 칸·기간 근거: api/_shared/privacy-retention.js 머리말, 칸별 표(작업 보고서).
 * - 시트 `Leads` 탭은 동향용으로 남기되(운영자 11/21) 1개월 지난 줄의 이메일·이름·일정 번호를 비우고 시각을 달로 줄인다.
 * - 무료 플랜 신청 영수증(Storage `free_claims/`)도 스위치가 켜졌을 때만 지운다. 꺼져 있으면 개수(receiptFilesDue)만.
 */
import { isDeepStrictEqual } from 'node:util';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import * as R from '../_shared/privacy-retention.js';
import { isAiPlannerProduct } from '../_shared/ai-planner-policy.js';
import { tripEndMs } from '../_shared/guest-messenger.js';

const MONTH = Object.freeze({ months: 1 });
const THIRTY_DAYS = Object.freeze({ days: 30 });
const THREE_YEARS = Object.freeze({ years: 3 });
const ONE_YEAR = Object.freeze({ years: 1 });
/** 속도 제한·자동 답장 표(운영자 11/22): 창이 1시간(IP)·하루(대화·자동 답장)라 그 뒤엔 쓸 데가 없다. */
const ONE_DAY = Object.freeze({ days: 1 });
const TWO_DAYS = Object.freeze({ days: 2 });
const lower = value => String(value || '').trim().toLowerCase();
const PAGE = 300;
const TIME_BUDGET_MS = 45_000;
const DISPATCH_MEMO_TARGET = 'bookings_dispatch_memo';
/** 이 시간 안에 바뀐 예약의 배차 메모는 지우지 않고 다음 날 본다. 하루보다 짧아야 어제 정리가 고친 예약이 또 밀리지 않는다. */
const MEMO_QUIET_MS = 12 * 60 * 60 * 1000;
/** 켠 뒤에도 하루 이만큼만 바꾼다(문서 하나 또는 예약 하나와 그 사본 묶음 = 1). 남은 것은 다음 날. */
export const DAILY_WRITE_CAP = 200;
/**
 * 속도 제한·자동 답장 표(내용 없는 IP·회원 해시 문서)는 개인정보 대상과 따로 센다(운영자 11/22 "추천대로").
 * - 하루 3000개: 300개(PAGE)씩 묶어 지운다(Firestore 묶음 한도 500 안) → 쓰기 왕복 10번. 표 19곳이 하루에 새로 만드는
 *   문서(방문자 IP 하나 = 표마다 문서 하나)를 넉넉히 넘고, 6월부터 밀린 것도 며칠 안에 따라잡는 크기.
 * - 시간: 45초 중 마지막 10초는 이 표들 몫(개인정보 대상이 일찍 끝나면 남은 시간도 이쪽). 10초 = 묶음 삭제 + 다음 장 읽기
 *   한 바퀴를 넉넉히 0.5초로 잡아 20바퀴 = 6000개 > 3000개. 개인정보 대상 몫은 35초 ÷ 대상 수(전에는 45초를 이 표들과 나눔).
 */
export const RATE_LIMIT_DAILY_CAP = 3000;
const RATE_LIMIT_TIME_MS = 10_000;

export const retentionMode = env => (env.PRIVACY_RETENTION_DELETE_ENABLED === 'true' ? 'delete' : 'count');

/** 배차 메모까지 지우는가 — 두 스위치가 모두 정확히 'true' 일 때만. */
export const dispatchMemoDelete = env => retentionMode(env) === 'delete' && env.PRIVACY_RETENTION_DISPATCH_MEMO_ENABLED === 'true';

function makeRun({ db, nowMs, mode, clock }) {
  const counts = {};
  const run = {
    db, nowMs, mode, clock, counts, writes: 0, rateLimitWrites: 0, errors: [],
    /** 대상마다 받은 시간 몫(ms) — 다시 볼 때 첫 몫보다 길 때만 다시 본다(retryStopped). */
    shares: {},
    /** 정산·변경 다툼이 열린 협력사 예약의 날짜 — 그 날 일정 메모도 남긴다. */
    heldMoodDates: new Set(),
    /** 배차 메모를 이번 실행에서 본 예약 번호 → 결과. 다시 만나도 두 번 보거나 세지 않고, 예약 정리가 결과를 읽는다(applied = 우리가 지움, heldChanged = 방금 바뀐 예약). */
    memoDone: new Map(),
    /** 배차 메모까지 지우는가(dispatchMemoDelete). 아니면 세기만. */
    eraseMemo: false,
    deadline: clock() + TIME_BUDGET_MS,
    /** 지금 대상의 몫(runTargets 가 정함). 한 대상이 시간을 다 써서 뒤 대상이 세지도 못하는 일을 막는다. */
    targetDeadline: clock() + TIME_BUDGET_MS,
    outOfTime: () => clock() > run.targetDeadline,
    /** 시간 몫을 다 써서 멈춘 대상 — 끝까지 못 봤으니 그 대상이 채우는 목록(heldMoodDates 등)도 믿지 않는다. */
    stopped: new Set(),
    /** 멈춘 대상 → { from: 마지막으로 끝낸 자리(null = 첫 문서 전), until·wrap, redo: { 보다 멈춘 문서 번호: 그 문서의 첫 셈 } } — 다시 보기는 그 뒤부터(scan, retryStopped). */
    resume: {},
    /** 어제 멈춘 자리(상태 문서 cursors) — 오늘 첫 훑기는 그 뒤부터 보고 처음으로 돌아가 그 자리까지(scan). */
    cursors: {},
    /** 오늘 멈춘 자리 — 상태 문서에 남겨 내일 이어 본다. 한 바퀴를 다 돌았거나 오류 난 대상은 없음(내일 처음부터). */
    nextCursors: {},
    /** 시간 몫을 다 써서 멈춤 — 그 대상 개수는 빠진 것이지 0 이 아니다. 한 번 멈춘 대상은 한 번만 센다. */
    stop(target) { if (run.stopped.has(target)) return; run.stopped.add(target); run.tally(target, 'timedOut'); },
    tally(target, key, n = 1) { const c = (counts[target] ||= {}); c[key] = (c[key] || 0) + n; },
    /** 지울 것 하나를 센다. 실제로 써도 되면 true(삭제 모드 + 하루 상한·시간 안). 속도 제한 표는 따로 센 상한. */
    claim(target, { rateLimit = false } = {}) {
      run.tally(target, 'due');
      if (mode !== 'delete') return false;
      const key = rateLimit ? 'rateLimitWrites' : 'writes';
      const cap = rateLimit ? RATE_LIMIT_DAILY_CAP : DAILY_WRITE_CAP;
      if (run[key] >= cap) { run.tally(target, 'deferred'); return false; }
      // 시간 때문에 못 쓴 것은 그 대상을 멈춘 것으로 센다 — 마지막 문서였어도 다시 보기에 들어가고 결과가 PARTIAL 이 되게(Astra 30).
      // 다른 이름으로 세는 셈(cart_orders_unpaid 등)은 그 셈을 하는 작업(cart_orders)을 멈춘다 — 다시 보기는 작업 이름으로 고른다(Astra 31).
      if (run.outOfTime()) { run.tally(target, 'deferred'); run.stop(JOB_OF[target] || target); return false; }
      run[key] += 1;
      return true;
    },
  };
  return run;
}

/** 문서(시트 줄) 하나의 오류 — 그 대상의 나머지는 계속 본다. 오류 글은 손님 값이 섞일 수 있어 코드만 남긴다. */
function docFailed(run, target, error) {
  run.tally(target, 'docError');
  if (!run.errors.includes(target)) run.errors.push(target);
  console.warn('[privacy-retention] doc failed:', target, error?.code || error?.name || 'error');
}

// 쿼리 범위: Timestamp 칸은 Date, ms 숫자 칸은 숫자, 'YYYY-MM-DD' 칸은 문자열로 비교해야 한다(타입이 다르면 0건).
const cutoffMs = (run, period) => R.scanCutoffMs(run.nowMs, period);
const cutoffDate = (run, period) => new Date(cutoffMs(run, period));
const cutoffYmd = (run, period) => R.kstYmd(cutoffMs(run, period));
const marker = run => ({ version: R.RETENTION_VERSION, scrubbedAtMs: run.nowMs });

const scrubArgs = (run, paths) => [...paths.flatMap(path => [new FieldPath(...path), FieldValue.delete()]), 'privacyRetention', marker(run)];
async function scrubPaths(run, target, ref, paths) {
  await ref.update(...scrubArgs(run, paths));
  run.tally(target, 'applied');
}

/**
 * 범위 쿼리를 끝까지 넘겨 본다. 문서 하나가 오류를 내도 그 문서만 건너뛴다(docError).
 * 시간 몫에 걸려 멈추면 마지막으로 끝낸 문서를 run.resume 에 남기고, 같은 실행의 다시 보기는 그 뒤부터 본다(Astra 30:
 * 처음부터 다시 읽으면 앞 문서들 조회에 남은 시간을 다 써 기한 지난 뒤 문서까지 못 간다). 문서를 보던 중에 멈추면
 * (claim 이 시간 때문에 못 씀) 그 문서 번호와 그 문서가 더한 셈을 남긴다 — 다시 보기는 그 문서부터 보고, 실제로 그 문서를 볼 때만 그 셈을 뺀다.
 *
 * 날을 넘는 이어 보기(전체 검토 2026-12-21, 운영자 "밴 켜기 전에"): 멈춘 자리를 상태 문서(cursors)에 남기고, 다음 날은
 * 그 뒤부터 끝까지 본 다음 처음으로 돌아가 그 자리까지 본다. 앞쪽에 오래 남는 문서(확인 안 끝난 결제 사본 등)가 많아
 * 하루 몫을 다 먹어도 날마다 앞으로 나아가니, 뒤쪽 문서가 매일 같은 곳에서 멈춰 기한을 넘기지 않는다.
 * 한 바퀴를 다 돌면 자리를 지운다(다음 날은 처음부터). carry=false(속도 제한 표)는 남기지 않는다 — 범위 안 문서가 모두 기한이 지나 늘 지우며 나아간다.
 */
async function scan(run, target, query, orderField, onDoc, { carry = true } = {}) {
  const byId = typeof orderField !== 'string';
  const ordered = byId ? query.orderBy(orderField) : query.orderBy(orderField).orderBy(FieldPath.documentId());
  const entry = run.resume[target];
  const saved = carry && !entry ? run.cursors[target] : null;
  // from = 여기부터(doc = 같은 실행에서 끝낸 문서, at/after = 어제 멈춘 자리), until = 처음으로 돌아간 뒤 여기까지, wrap = 끝에 닿으면 처음으로 돌아가 여기까지.
  let from = entry ? entry.from : saved;
  let until = entry ? entry.until : null;
  let wrap = entry ? entry.wrap : saved;
  // 보다 멈춘 문서마다 그 문서가 더한 첫 셈 — 그 문서를 실제로 다시 볼 때만 뺀다. 그 전에 또 멈추거나 앞에 새 문서가
  // 끼어 그것을 먼저 봐도 첫 셈(due·deferred)은 남는다(Astra 31·32). ponytail: 그 사이 지워진 문서의 첫 셈은 남는다(세기만 많음).
  const redo = { ...(entry?.redo || {}) };
  delete run.resume[target];
  if (carry) delete run.nextCursors[target];
  const pause = (doc, before) => {
    if (doc) redo[doc.id] = addedCounts(before, countsOf(run, target));
    run.resume[target] = { from, until, wrap, redo };
    const next = carry && from ? (from.doc ? cursorOf(from.doc, orderField) : from) : null;
    if (next) run.nextCursors[target] = next;
    run.stop(target);
  };
  for (;;) {
    if (run.outOfTime()) return pause();
    let q = ordered.limit(PAGE);
    if (from) q = from.doc ? q.startAfter(from.doc) : from.at ? q.startAt(...from.at) : q.startAfter(...from.after);
    if (until) q = until.at ? q.endBefore(...until.at) : q.endAt(...until.after);
    const snap = await q.get();
    for (const doc of snap.docs) {
      if (run.outOfTime()) return pause();
      if (redo[doc.id]) { dropCounts(run, target, redo[doc.id]); delete redo[doc.id]; }
      const before = countsOf(run, target);
      try { await onDoc(doc, doc.data() || {}); } catch (error) { docFailed(run, target, error); }
      if (run.stopped.has(target)) return pause(doc, before);
      from = { doc };
    }
    if (snap.docs.length < PAGE) {
      if (!wrap) return;
      // 어제 자리 뒤를 끝까지 봤다 → 처음으로 돌아가 그 자리까지.
      from = null; until = wrap; wrap = null;
    }
  }
}

/**
 * 다음 날 이어 볼 자리. 날짜(YYYY-MM-DD)처럼 같은 값이 많은 칸·문서 번호 순은 문서 번호까지 남기고(그 뒤부터),
 * 시각 칸은 시각만 남긴다(그 시각부터, 같은 시각 문서는 한 번 더 봄) — 문서 번호가 이메일 해시인 표(preview_leads)의
 * 번호를 지운 뒤에도 상태 문서에 남기지 않게.
 */
const COARSE_ORDER = Object.freeze(['tourDate', 'dateStart', 'date', 'month']);
/** 상태 문서에서 읽은 자리 — 꼴이 맞는 것만(at 값 하나, after 값 하나~둘). 이상한 것은 버리고 처음부터. */
function savedCursors(saved) {
  const ok = c => c && typeof c === 'object'
    && ((Array.isArray(c.at) && c.at.length === 1 && c.at[0] != null && !c.after)
      || (Array.isArray(c.after) && c.after.length >= 1 && c.after.length <= 2 && c.after.every(v => v != null) && !c.at));
  return Object.fromEntries(Object.entries(saved).filter(([, c]) => ok(c)).map(([t, c]) => [t, c.at ? { at: c.at } : { after: c.after }]));
}
function cursorOf(doc, orderField) {
  if (typeof orderField !== 'string') return { after: [doc.id] };
  const value = (doc.data() || {})[orderField];
  if (value === undefined || value === null) return null; // 범위 쿼리라 늘 있지만, 없으면 남기지 않는다(다음 날 처음부터)
  return COARSE_ORDER.includes(orderField) ? { after: [value, doc.id] } : { at: [value] };
}

const countNames = target => [target, ...(TALLIES_INTO[target] || [])];
const countsOf = (run, target) => countNames(target).map(name => ({ ...(run.counts[name] || {}) }));
const KEPT_KEYS = () => [...DONE_KEYS, ...ERROR_KEYS, 'timedOut'];
/** 문서 하나가 더한 셈(after − before) — 이미 한 쓰기·오류·멈춤 셈은 빼지 않으니 넣지 않는다. */
function addedCounts(before, after) {
  return after.map((now, i) => Object.fromEntries(Object.entries(now)
    .filter(([key, n]) => !KEPT_KEYS().includes(key) && n > (before[i][key] || 0))
    .map(([key, n]) => [key, n - (before[i][key] || 0)])));
}
/** 다시 보는 문서의 첫 셈을 뺀다 — 이번에 다시 센다(두 번 세지 않게). */
function dropCounts(run, target, added) {
  countNames(target).forEach((name, i) => {
    const c = run.counts[name];
    if (!c) return;
    for (const [key, n] of Object.entries(added[i] || {})) { c[key] = (c[key] || 0) - n; if (c[key] <= 0) delete c[key]; }
    if (!Object.keys(c).length) delete run.counts[name];
  });
}

/**
 * AI 플래너 결제 전 검사 입력(도시·식이·출발일, prepay-coverage.js) = 여행 준비 정보 → 예약과 같은 때 비운다.
 * 지문(prepayFingerprint)은 남긴다 — 지우면 발급 검사가 옛 주문으로 보고 새 입력을 다시 고정한다(paymentGate.js).
 */
const PREPAY_INPUT_KEY = 'prepayInput';
const topLevelPaths = (data, keys) => keys.filter(key => data && data[key] !== undefined).map(key => [key]);
const alreadyMarked = d => Number(d?.privacyRetention?.version) >= R.RETENTION_VERSION;

const plainRead = target => target.get();
async function snapshotEnd(db, orderId, read = plainRead) {
  if (!orderId) return null;
  const snap = await read(db.collection('paypal_order_snapshots').doc(String(orderId)));
  return snap.exists ? (snap.data() || {}).dateEnd || null : null;
}

// ── 예약 (결제·계약 칸 남김) ─────────────────────────────────────────────────
/** 예약 끝날. 결제 스냅샷은 tourEndDate 가 없을 때만 읽는다(읽기 줄이기). */
async function bookingEndYmd(run, id, d, read = plainRead) {
  const snapshot = R.validYmd(d.tourEndDate) ? null : await snapshotEnd(run.db, d.orderID || String(id).split('__')[0], read);
  return R.tripEndYmd(d.tourDate, [d.tourEndDate, snapshot]);
}

/** 다시 읽은 예약이 처음 읽은 것과 같은가. 이번 실행이 배차 메모를 지웠으면 그 칸만 없어도 된다 — 그 쓰기로 수정 시각은 달라지니 내용으로 견준다. */
function sameBooking(fresh, first, memoErased) {
  if (!fresh) return false;
  const { [R.DISPATCH_MEMO_KEY]: memo, ...rest } = fresh;
  const { [R.DISPATCH_MEMO_KEY]: firstMemo, ...firstRest } = first;
  return (memo === firstMemo || (memoErased && memo === undefined)) && isDeepStrictEqual(rest, firstRest);
}

async function sweepBookings(run) {
  const T = 'bookings';
  await scan(run, T, run.db.collection(T).where('tourDate', '<=', cutoffYmd(run, MONTH)), 'tourDate', async (doc, d) => {
    const paths = topLevelPaths(d, R.bookingTripKeys(d));
    if (!paths.length && alreadyMarked(d)) return run.tally(T, 'alreadyClean');
    // 싼 판정 먼저(상태·날짜), 읽기(스냅샷·배차 기록)는 그 뒤 — 쌓인 예약이 많아도 시간 예산 안에 들게.
    if (!R.bookingSettled(d.status)) return run.tally(T, 'heldStatus');
    const state = R.bookingRetentionState(await bookingEndYmd(run, doc.id, d), d, run.nowMs);
    if (state !== 'due') return run.tally(T, state);
    const texts = run.db.collection('dispatch_messages').where('orderID', '==', doc.id);
    if (!paths.length && !(await texts.get()).docs.length) return run.tally(T, 'alreadyClean');
    if (run.mode === 'delete') await memoBeforeScrub(run, doc, d);
    // 메모 정리가 방금 바뀐 예약으로 보고 남겼으면 다른 칸도 배차 기록도 오늘은 두고 다음 날 본다 — 여기서 새로 읽은 값에 새 픽업 장소가 들어 있다.
    if (run.memoDone.get(doc.id) === 'heldChanged') return run.tally(T, 'heldChanged');
    if (!run.claim(T)) return;
    // 지우기 직전에 다시 읽는다: 그 사이 밖에서 무엇이든 바뀌었으면(날짜, 픽업 장소, 메모) 배차 기록까지 그대로 두고 다음 날 본다.
    // 배차 기록과 예약은 한 번에 — 예약에 표시(privacyRetention)가 붙은 뒤엔 배차 기록을 다시 찾지 않는다.
    const deleted = await run.db.runTransaction(async tx => {
      if (!sameBooking((await tx.get(doc.ref)).data(), d, run.memoDone.get(doc.id) === 'applied')) return null;
      const end = await bookingEndYmd(run, doc.id, d, target => tx.get(target)); // 결제 사본의 끝날도 다시 읽는다
      if (R.bookingRetentionState(end, d, run.nowMs) !== 'due') return null;
      const dispatches = (await tx.get(texts)).docs;
      for (const dispatch of dispatches) tx.delete(dispatch.ref);
      tx.update(doc.ref, ...scrubArgs(run, paths));
      return dispatches.length;
    });
    if (deleted === null) { run.writes -= 1; return run.tally(T, 'heldChanged'); } // 안 지웠으니 하루 상한에서 뺀다
    if (deleted) run.tally('dispatch_messages', 'applied', deleted);
    run.tally(T, 'applied');
  });
}

/** 이 예약과 결제를 잇는 번호 — 문서 번호, 장바구니 부모(부모__줄), 예약 번호, PayPal 주문 번호. */
const bookingKeys = (id, d) => [...new Set([id, String(id).split('__')[0], d.orderID, d.bookingRef, d.parentOrderID, d.paypalOrderId])]
  .filter(v => typeof v === 'string' && v && !v.includes('/'));

/**
 * 이 예약의 배차 메모를 지금 남길 이유 또는 null(지워도 됨). 싼 판정 먼저(상태·날짜), 문의·신고·결제 검토 읽기는 그 뒤.
 * read = 읽는 방법. 지우기 직전에는 트랜잭션으로 읽어, 그 사이 새로 열린 문의·신고·검토나 바뀐 예약이 있으면 지우기가 무효가 된다.
 */
async function memoHold(run, id, d, read) {
  const db = run.db;
  if (!R.bookingSettled(d.status)) return 'heldStatus';
  const end = await bookingEndYmd(run, id, { ...d, orderID: d.orderID || d.paypalOrderId }, read);
  const state = R.bookingRetentionState(end, d, run.nowMs);
  if (state !== 'due') return state;
  if (R.bookingRefundOpen(d)) return 'heldRefund';
  const open = snap => snap.docs.some(doc => !R.disputeClosed((doc.data() || {}).status));
  if (d.planId && open(await read(db.collection('plan_complaints').where('planId', '==', String(d.planId))))) return 'heldDispute';
  for (const key of bookingKeys(id, d)) {
    if (open(await read(db.collection('cs_tickets').where('bookingId', '==', key)))) return 'heldDispute';
    const review = await read(db.collection('payment_reviews').doc(key));
    if (review.exists && (review.data() || {}).resolvedAt == null) return 'heldDispute';
  }
  return null;
}

/**
 * 배차 메모 = 그 예약의 다른 여행 준비 정보와 같은 때(여행 끝 + 1개월).
 * - 다른 칸을 이미 비운 예약(privacyRetention 표시)의 메모도 본다 — 그 전까지 한 번도 지운 적이 없는 칸이라.
 * - 다른 칸보다 더 남긴다: 환불이 안 끝났거나(상태가 CANCELED 여도) 문의·신고·결제 검토가 열려 있으면 건너뛴다(못 읽으면 오류로 세고 남김).
 * - 예약 표시(privacyRetention)는 붙이지 않는다. 붙이면 sweepBookings 가 다 비운 예약으로 보고 배차 기록(dispatch_messages)을 안 지운다.
 * - 정리 시작 12시간 전부터 지금까지 바뀐 예약(날짜를 옮김, 다시 배차, 메모 고침)은 지우지 않고 다음 날 본다. 언제 다시 읽어도
 *   (다음 장, 시간 몫에 걸려 다시 보기, 12시간 안에 또 돌림) 방금 고친 메모를 지우지 않는다. 읽고 쓰는 사이는 트랜잭션이 막는다.
 * - 예약 정리(sweepBookings)보다 먼저 돈다 — 그 정리가 예약을 고치면 위 규칙에 걸려 메모가 하루 늦게 지워진다.
 *   여기서 시간 몫에 걸려 못 본 예약은 그 정리가 고치기 바로 전에 본다(memoBeforeScrub).
 * - 여행 날짜 순으로 본다(예약 정리와 같은 범위). 메모 글 순으로 보면 멈춘 자리에 손님 주소가 남아 다음 날 이어 볼 수 없다.
 * ponytail: 지난 예약을 sweepBookings 와 따로 한 번 더 읽는다 — 예약이 수만 건이 되면 한 훑기로 합칠 것.
 */
async function sweepDispatchMemos(run) {
  await scan(run, DISPATCH_MEMO_TARGET, run.db.collection('bookings').where('tourDate', '<=', cutoffYmd(run, MONTH)), 'tourDate',
    (doc, d) => sweepMemo(run, doc, d));
}

/** 예약 하나의 배차 메모. */
async function sweepMemo(run, doc, d) {
  const T = DISPATCH_MEMO_TARGET;
  const key = R.DISPATCH_MEMO_KEY;
  if (!d[key] || run.memoDone.has(doc.id)) return;
  const done = outcome => { run.memoDone.set(doc.id, outcome); run.tally(T, outcome); };
  run.memoDone.set(doc.id, ''); // 오류가 나도 이번 실행에서는 다시 보지 않는다(오류를 두 번 세지 않게)
  if (doc.updateTime.toMillis() > run.nowMs - MEMO_QUIET_MS) return done('heldChanged');
  const hold = await memoHold(run, doc.id, d, plainRead);
  if (hold) return done(hold);
  if (!run.eraseMemo) return done('dueCountOnly');
  if (!run.claim(T)) { run.memoDone.delete(doc.id); return; }
  const outcome = await run.db.runTransaction(async tx => {
    const fresh = await tx.get(doc.ref);
    if (!fresh.exists || !fresh.updateTime.isEqual(doc.updateTime)) return 'heldChanged';
    const late = await memoHold(run, doc.id, d, target => tx.get(target));
    if (!late) tx.update(doc.ref, new FieldPath(key), FieldValue.delete());
    return late || 'applied';
  });
  if (outcome !== 'applied') run.writes -= 1; // 안 지웠으니 하루 상한에서 뺀다
  done(outcome);
}

/** 예약 정리가 이 예약을 고치기 전에, 아직 못 본 메모를 먼저 본다. 메모 쪽 오류로 예약 정리가 막히지는 않는다. */
async function memoBeforeScrub(run, doc, d) {
  const T = DISPATCH_MEMO_TARGET;
  if (!d[R.DISPATCH_MEMO_KEY] || run.memoDone.has(doc.id)) return;
  const before = countsOf(run, T);
  try { await sweepMemo(run, doc, d); } catch (error) { return docFailed(run, T, error); }
  // 상한·시간에 걸려 못 끝냈으면 센 것을 되돌린다 — 예약 정리도 곧 같은 이유로 멈추고, 다시 볼 때 센다.
  if (!run.memoDone.has(doc.id)) return dropCounts(run, T, addedCounts(before, countsOf(run, T)));
  // 메모 정리가 이 예약을 보다 멈췄던 것이면 그때 센 것(due·deferred)은 뺀다 — 방금 다시 셌다.
  const { redo } = run.resume[T] || {};
  if (redo?.[doc.id]) { dropCounts(run, T, redo[doc.id]); delete redo[doc.id]; }
}

async function sweepPendingBookings(run) {
  const T = 'pending_bookings';
  await scan(run, T, run.db.collection(T).where('dateStart', '<=', cutoffYmd(run, MONTH)), 'dateStart', async (doc, d) => {
    const paths = topLevelPaths(d, [...R.BOOKING_TRIP_KEYS, PREPAY_INPUT_KEY]);
    // 결제 전 검사 실패 설명에도 도시·식이·날짜가 글로 든다(manual-payment-request.js) — code 는 남김.
    if (d.prepayCheckFailed?.details != null) paths.push(['prepayCheckFailed', 'details']);
    if (!paths.length) return run.tally(T, 'alreadyClean');
    if (!R.bookingSettled(d.status)) return run.tally(T, 'heldStatus');
    // AI 플래너 QR 결제도 예약 문서와 같은 규칙. 결제일 = 입금 확인 시각(booking-confirm.js 가 예약 createdAt 에 쓰는 값).
    const paid = { productType: d.productType, createdAt: d.confirmedAt || d.createdAt };
    const state = R.bookingRetentionState(R.tripEndYmd(d.dateStart, [d.dateEnd]), paid, run.nowMs);
    if (state !== 'due') return run.tally(T, state);
    if (run.claim(T)) await scrubPaths(run, T, doc.ref, paths);
  });
}

/**
 * 결제 기록 안 사본 — 문서는 남긴다(used_paypal_orders 는 이중 결제 잠금). 문서 번호 = PayPal 주문 번호.
 * hold(data, id) = 건너뛸 이유 또는 null. 끝날 = 사본 날짜와 예약 문서의 지금 날짜 중 늦은 날
 * (손님이 날짜를 뒤로 옮기면 modifyBooking.js 는 예약 문서만 바꾸고 사본은 옛 날짜로 둔다).
 */
async function sweepPaymentCopy(run, T, query, orderField, under, hold, keys = R.PAYMENT_COPY_TRIP_KEYS) {
  await scan(run, T, query, orderField, async (doc, d) => {
    const paths = R.findKeyPaths(d, keys, { under, maxDepth: 1 });
    if (!paths.length) return run.tally(T, 'alreadyClean');
    const body = under.reduce((node, key) => (node && typeof node === 'object' ? node[key] : undefined), d) || {};
    // 사본 자신의 날짜로 아직 기한 전이면 결제·예약을 읽지 않고 넘긴다(Astra 29): 아래 끝날은 이 날짜를 포함한 가장 늦은 날이라
    // 이 날짜보다 앞설 수 없다(주문 사본의 끝날 = 이 문서의 dateEnd). 공연이 먼 밴 주문이 매일 조회를 반복해 시간 몫을 먹고
    // 기한 지난 주문까지 못 가는 일을 막는다. 날짜가 없거나 이미 기한이 지났으면 아래 확인을 그대로 한다.
    const known = R.tripEndYmd(null, [body.tourDate, T === 'paypal_order_snapshots' ? d.dateEnd : null]);
    if (known && !R.isDue(known, MONTH, run.nowMs)) return run.tally(T, 'notYet');
    const reason = await hold(d, doc.id);
    if (reason) return run.tally(T, reason);
    const booking = await findBookingByOrderId(run, doc.id);
    // 환불·취소 진행 중인 예약은 예약 문서도 남기므로 그 결제 사본도 남긴다.
    if (booking && !R.bookingSettled(booking.data.status)) return run.tally(T, 'heldBookingStatus');
    const end = R.tripEndYmd(null, [R.tripEndYmd(body.tourDate, [await snapshotEnd(run.db, doc.id)]),
      booking ? await bookingEndYmd(run, booking.id, booking.data) : null]);
    // 예약 문서가 없으면(예약 쓰기 실패·검토 건) 사본의 상품·만든 시각으로 본다(AI 플래너 결제일 규칙).
    const state = R.bookingRetentionState(end, booking?.data
      || { productType: body.productType || body.product, createdAt: d.createdAtMs || d.createdAt }, run.nowMs);
    if (state !== 'due') return run.tally(T, state);
    if (run.claim(T)) await scrubPaths(run, T, doc.ref, paths);
  });
}

/**
 * 결제 전(created) 장바구니 = 만든 날 + 1개월에 문서 삭제(운영자 11/22). 결제 시도 기록(used_paypal_orders, 같은 번호)이
 * 없거나 돈을 안 가져간 것이 확실할 때만. 돈을 가져갔을 수 있으면 결제 복구가 이 문서를 읽으므로 남긴다.
 */
async function sweepUnpaidCart(run, doc, d) {
  const T = 'cart_orders_unpaid';
  const base = R.msToKstYmd(d.createdAt);
  if (!base) return run.tally(T, 'noDate');
  if (!R.isDue(base, MONTH, run.nowMs)) return run.tally(T, 'notYet');
  const lock = await run.db.collection('used_paypal_orders').doc(doc.id).get();
  if (lock.exists && !R.attemptTookNoMoney(lock.data() || {})) return run.tally(T, 'heldPaymentAttempt');
  if (!run.claim(T)) return;
  await doc.ref.delete();
  run.tally(T, 'applied');
}

async function sweepCartOrders(run) {
  const T = 'cart_orders';
  await scan(run, T, run.db.collection(T).where('createdAt', '<=', cutoffDate(run, MONTH)), 'createdAt', async (doc, d) => {
    if (lower(d.status) === 'created') return sweepUnpaidCart(run, doc, d);
    const lines = Array.isArray(d.lines) ? d.lines : [];
    if (!lines.some(line => topLevelPaths(line?.booking, R.PAYMENT_COPY_TRIP_KEYS).length)) return run.tally(T, 'alreadyClean');
    // 결제 끝난 것만(칸표). payment_review 등은 남기고 개수만 센다.
    if (!R.cartPaid(d.status)) return run.tally(T, 'heldStatus');
    const ends = lines.map(line => R.tripEndYmd(line?.booking?.dateStart, [line?.booking?.dateEnd]));
    if (ends.some(end => !end)) return run.tally(T, 'noDate');
    if (!R.isDue([...ends].sort().pop(), MONTH, run.nowMs)) return run.tally(T, 'notYet');
    if (!run.claim(T)) return;
    const cleaned = lines.map(line => (line && line.booking
      ? { ...line, booking: R.withoutKeysDeep(line.booking, R.PAYMENT_COPY_TRIP_KEYS) } : line));
    await doc.ref.update('lines', cleaned, 'privacyRetention', marker(run));
    run.tally(T, 'applied');
  });
}

// ── 협력사 포털 (운행일 = 끝날, 하루짜리) ────────────────────────────────────
/** 협력사 예약 꼴의 여행 준비 칸: 맨 위 칸 + breakdown 안 출발·도착·경유지. */
function moodPaths(d) {
  return [...topLevelPaths(d, R.MOOD_TRIP_KEYS),
    ...R.findKeyPaths(d, ['origin', 'destination', 'waypoints'], { under: ['breakdown'], maxDepth: 1 })];
}
/** 변경 이력·견적: 자기 칸 + 예약 통째 사본(before·after·requestSnapshot) 안의 같은 칸. */
function moodCopyPaths(d) {
  const out = moodPaths(d);
  for (const root of ['before', 'after', 'requestSnapshot']) {
    if (d[root] && typeof d[root] === 'object') out.push(...moodPaths(d[root]).map(path => [root, ...path]));
  }
  return out;
}

async function sweepMoodBookings(run) {
  const T = 'mood_bookings';
  await scan(run, T, run.db.collection(T).where('date', '<=', cutoffYmd(run, MONTH)), 'date', async (doc, d) => {
    const paths = moodPaths(d);
    if (!paths.length && alreadyMarked(d)) return run.tally(T, 'alreadyClean');
    if (!R.moodBookingSettled(d)) { if (R.validYmd(d.date)) run.heldMoodDates.add(d.date); return run.tally(T, 'heldStatus'); }
    if (!R.validYmd(d.date)) return run.tally(T, 'noDate');
    if (!R.isDue(d.date, MONTH, run.nowMs)) return run.tally(T, 'notYet');
    const copies = [];
    for (const name of ['mood_booking_change_events', 'mood_booking_change_quotes']) {
      for (const copy of (await run.db.collection(name).where('bookingId', '==', doc.id).get()).docs) {
        const copyPaths = moodCopyPaths(copy.data() || {});
        if (copyPaths.length) copies.push({ name, ref: copy.ref, paths: copyPaths });
      }
    }
    if (!paths.length && !copies.length) return run.tally(T, 'alreadyClean');
    if (!run.claim(T)) return;
    for (const copy of copies) await scrubPaths(run, copy.name, copy.ref, copy.paths);
    await scrubPaths(run, T, doc.ref, paths);
  });
}

/**
 * 협력사 예약 변경 중복 막기 기록 = 끝난 뒤 + 1개월에 요청자 이메일·응답 사본만 비우고 문서는 남긴다(운영자 11/22).
 * 문서가 남아 있으면 늦게 다시 온 같은 요청은 다시 처리되지 않고 409(IDEMPOTENCY_RESPONSE_MISSING)를 받는다(mood-change.js).
 */
async function sweepMoodIdempotency(run) {
  const T = 'mood_booking_change_idempotency';
  await scan(run, T, run.db.collection(T).where('completedAt', '<=', cutoffMs(run, MONTH)), 'completedAt', async (doc, d) => {
    const paths = topLevelPaths(d, ['actorEmail', 'response']);
    if (!paths.length) return run.tally(T, 'alreadyClean');
    if (lower(d.status) !== 'completed') return run.tally(T, 'heldStatus');
    const base = R.msToKstYmd(d.completedAt);
    if (!base) return run.tally(T, 'noDate');
    if (!R.isDue(base, MONTH, run.nowMs)) return run.tally(T, 'notYet');
    if (run.claim(T)) await scrubPaths(run, T, doc.ref, paths);
  });
}

/**
 * 협력사 예약 변경 감사 기록(mood_booking_change_events)·알림 대기열(mood_notification_outbox)
 * = 변경을 마친 날(createdAt) + 1개월에 직원 이메일 칸(…Email·…Emails, 예약 사본 before·after 안 포함)만 비운다(운영자 11/22).
 * 협력사 계정 번호(clientId)·금액·문서는 남긴다. 두 표는 mood-change.js 가 쓰기만 하고 다시 읽지 않는다.
 * 그 예약에 정산·변경 다툼이 처리 중이면 남긴다(세기만). 끝났으면 "변경 마친 날"과 "다툼 끝난 날" 중 늦은 날 + 1개월(운영자 11/22).
 * 예약을 못 찾거나(번호 없음·문서 없음) 다툼 끝난 시각을 모르면 남긴다. 예약 읽기가 실패하면 그 문서는 건너뛴다(docError).
 */
async function sweepMoodChangeEmails(run, name) {
  const T = `${name}_emails`;
  const bookings = new Map(); // 같은 예약의 기록이 여럿 — 한 번만 읽는다
  const bookingOf = async id => {
    if (!bookings.has(id)) {
      const snap = await run.db.collection('mood_bookings').doc(id).get();
      bookings.set(id, snap.exists ? snap.data() || {} : null);
    }
    return bookings.get(id);
  };
  await scan(run, T, run.db.collection(name).where('createdAt', '<=', cutoffMs(run, MONTH)), 'createdAt', async (doc, d) => {
    const paths = R.findEmailKeyPaths(d);
    if (!paths.length) return run.tally(T, 'alreadyClean');
    const base = R.msToKstYmd(d.createdAt);
    if (!base) return run.tally(T, 'noDate');
    if (!R.isDue(base, MONTH, run.nowMs)) return run.tally(T, 'notYet');
    const bookingId = typeof d.bookingId === 'string' && !d.bookingId.includes('/') ? d.bookingId.trim() : '';
    const booking = bookingId ? await bookingOf(bookingId) : null;
    if (!booking) return run.tally(T, 'heldBookingUnknown');
    if (R.moodDisputeOpen(booking)) return run.tally(T, 'heldDispute');
    const disputeEnd = R.moodDisputeEndMs(booking);
    if (disputeEnd !== undefined) {
      const endYmd = R.msToKstYmd(disputeEnd);
      if (!endYmd) return run.tally(T, 'heldDisputeDateUnknown');
      if (!R.isDue(endYmd, MONTH, run.nowMs)) return run.tally(T, 'notYetDispute');
    }
    if (run.claim(T)) await scrubPaths(run, T, doc.ref, paths);
  });
}

/**
 * "이미 예약했어요 → 무료 플랜" 신청 = 승인·거절된 날 + 1개월에 문서와 그 문서가 가리키는 영수증 파일 삭제(운영자 11/22).
 * 처리 전(pending)은 세기만. 영수증 하나라도 우리 버킷 `free_claims/` 파일로 못 읽으면 신청째 남긴다(파일을 놓치지 않게).
 * 파일 먼저 지우고 문서는 마지막 — 중간에 실패하면 다음 날 문서로 다시 찾는다(없는 파일은 넘어감).
 * ponytail: 작은 컬렉션이라 세 상태를 매일 다 읽는다 — 커지면 reviewedAt 범위 쿼리로.
 */
async function sweepFreeClaims(run, storage, buckets) {
  const T = 'pending_free_claims';
  const query = run.db.collection(T).where('status', 'in', ['pending', 'approved', 'rejected']);
  await scan(run, T, query, FieldPath.documentId(), async (doc, d) => {
    if (d.status === 'pending') {
      const created = R.msToKstYmd(d.createdAt);
      return run.tally(T, created && !R.isDue(created, MONTH, run.nowMs) ? 'notYet' : 'heldPending');
    }
    const base = R.msToKstYmd(d.reviewedAt);
    if (!base) return run.tally(T, 'noDate');
    if (!R.isDue(base, MONTH, run.nowMs)) return run.tally(T, 'notYet');
    const files = (Array.isArray(d.receipts) ? d.receipts : []).map(receipt => R.freeClaimReceiptObject(receipt?.url, buckets));
    if (files.some(file => !file)) return run.tally(T, 'heldReceiptUnknown');
    if (files.length) run.tally(T, 'receiptFilesDue', files.length);
    if (!run.claim(T)) return;
    for (const file of files) { await storage.deleteFile(file.bucket, file.path); run.tally(T, 'receiptFilesDeleted'); }
    await doc.ref.delete();
    run.tally(T, 'applied');
  });
}

// ── 문서 통째로 지우는 곳 ───────────────────────────────────────────────────
/**
 * baseOf(data) = 기준 시각, 또는 baseYmd(data, id) = 기준 한국 날짜. hold(data, id) = 건너뛸 이유 또는 null.
 * holdWhenDue(data, id) = 때가 된 문서만 한 번 더 보는 (비싼) 확인, 건너뛸 이유 또는 null. countOnly = 세기만.
 * remove(doc, data) = 지우는 법이 따로 있을 때. 남겼으면 그 이유를, 지웠으면 null 을 돌려준다.
 */
/** 돈을 받았거나, 링크로 낸 돈이 아직 정리되지 않은 견적(quote-pay.js: 답을 모름, 확인할 일)은 남긴다. */
const heldQuote = d => (d.status === 'paid' || d.status === 'done' || (d.pay && (d.pay.money || !['open', 'dead'].includes(d.pay.state))) ? 'heldPaid' : null);
/** 지우기 바로 앞에 다시 읽는다: 그 순간 운영자가 보증금을 적었으면 남긴다. */
function deleteQuote(run, doc) {
  return run.db.runTransaction(async tx => {
    const now = (await tx.get(doc.ref)).data();
    if (now && (heldQuote(now) || now.updatedAtMs !== doc.data().updatedAtMs)) return 'heldChanged';
    tx.delete(doc.ref);
    return null;
  });
}

async function sweepWholeDocs(run, T, { query, orderField, period, baseOf, baseYmd = null, hold = () => null, holdWhenDue = null, countOnly = false, remove = null }) {
  await scan(run, T, query, orderField, async (doc, d) => {
    const reason = hold(d, doc.id);
    if (reason) return run.tally(T, reason);
    const base = baseYmd ? baseYmd(d, doc.id) : R.msToKstYmd(await baseOf(d, doc.id));
    if (!base) return run.tally(T, 'noDate');
    if (!R.isDue(base, period, run.nowMs)) return run.tally(T, 'notYet');
    const dueReason = holdWhenDue ? await holdWhenDue(d, doc.id) : null;
    if (dueReason) return run.tally(T, dueReason);
    if (countOnly) return run.tally(T, 'dueCountOnly');
    if (!run.claim(T)) return;
    const kept = remove ? await remove(doc, d) : await doc.ref.delete().then(() => null);
    run.tally(T, kept || 'applied');
  });
}

/**
 * 속도 제한 표: 문서 내용이 없어 묶음(batch)으로 지운다. 묶음이 실패하면 그 묶음은 남고(docError) 다음 날 다시.
 * ponytail: 마지막 묶음은 시간 몫 끝 직후 한 번 더 쓸 수 있다(왕복 하나) — 45초 안 여유로 충분.
 */
async function sweepRateLimitDocs(run, T, { query, orderField, period, baseOf }) {
  let refs = [];
  const flush = async () => {
    if (!refs.length) return;
    const chunk = refs;
    refs = [];
    const batch = run.db.batch();
    for (const ref of chunk) batch.delete(ref);
    try { await batch.commit(); run.tally(T, 'applied', chunk.length); } catch (error) {
      run.rateLimitWrites -= chunk.length; // 못 지운 묶음은 상한을 안 쓴 것으로 — 뒤 표가 몫을 잃지 않게
      docFailed(run, T, error);
    }
  };
  try {
    await scan(run, T, query, orderField, async (doc, d) => {
      const base = R.msToKstYmd(baseOf(d));
      if (!base) return run.tally(T, 'noDate');
      if (!R.isDue(base, period, run.nowMs)) return run.tally(T, 'notYet');
      if (!run.claim(T, { rateLimit: true })) return;
      refs.push(doc.ref);
      if (refs.length >= PAGE) await flush();
    }, { carry: false });
  } finally {
    await flush(); // 다음 장 읽기가 실패해도 이미 센 것은 지운다(오류는 그대로 위로)
  }
}

/**
 * 대화 하나를 글·전달 기록·못 답한 질문 자리와 함께 지운다. 한 달 넘게 조용하던 손님이 바로 이때 다시 쓰면 새 글은 남아야 한다:
 * 하루 안에 생긴 것은 지우지 않고, 세션은 훑을 때 본 마지막 시각이 그대로일 때만 지운다(트랜잭션). 달라졌으면 세션과 새 글이 남는다.
 * @returns {Promise<string|null>} 남긴 이유, 지웠으면 null
 */
async function deleteChatSession(run, sessionDoc, seen) {
  const lastMs = data => R.latestMs(data?.lastMessageAt);
  const same = snapshot => snapshot.exists && lastMs(snapshot.data()) === lastMs(seen);
  if (!same(await sessionDoc.ref.get())) return 'heldNewMessage';
  const isNew = ms => ms !== null && ms > run.nowMs - 24 * 3_600_000;
  // ponytail: 하나씩 지움 — 한 대화 메시지가 수백 개를 넘으면 batch 로 바꿀 것.
  let children = 0;
  const removeOld = async (snapshot, atOf) => {
    for (const child of snapshot.docs) if (!isNew(atOf(child.data() || {}))) { await child.ref.delete(); children += 1; }
  };
  const bySession = name => run.db.collection(name).where('sessionId', '==', sessionDoc.id).get();
  await removeOld(await sessionDoc.ref.collection('messages').get(), d => R.latestMs(d.ts));
  await removeOld(await bySession('inquiry_messages'), d => R.latestMs(d.sentAt));
  await removeOld(await bySession('manual_gaps'), d => R.latestMs(d.createdAtMs));
  const removed = await run.db.runTransaction(async tx => {
    if (!same(await tx.get(sessionDoc.ref))) return false;
    // A message that stands without a new lastMessageAt keeps its session too: a message is never left without one.
    if (!(await tx.get(sessionDoc.ref.collection('messages').limit(1))).empty) return false;
    tx.delete(sessionDoc.ref);
    return true;
  });
  run.tally('chat_sessions', 'childrenDeleted', children);
  return removed ? null : 'heldNewMessage';
}

/**
 * 인스타그램 대화의 시각 기록과 '손님이 지운 글' 표시(instagram-inbox.js). 손님 글은 없다. 지우기 직전에 다시 읽는다: 그 사이 손님이나 담당자가 쓴 대화는 남는다.
 * 끝난 상담이 새 글로 다시 열려 있으면(before) 그 상담이 바뀔 때까지 남긴다: 손님이 새 글을 지울 때 원래 지울 날로 돌아가려면 이 기록이 있어야 한다.
 * @returns {Promise<string|null>} 남긴 이유, 지웠으면 null
 */
const deleteInstagramTalk = (run, doc) => run.db.runTransaction(async tx => {
  const fresh = await tx.get(doc.ref);
  if (!fresh.exists || !fresh.updateTime.isEqual(doc.updateTime)) return 'heldChanged';
  const { before } = fresh.data();
  if (before) {
    const inboxCase = await tx.get(run.db.collection('external_inbox_cases').doc(doc.id));
    if (inboxCase.exists && inboxCase.data().status === 'open' && inboxCase.data().revision === before.revision) return 'heldOpenCase';
  }
  tx.delete(doc.ref);
  return null;
}).then(kept => {
  if (kept) run.writes -= 1; // 안 지웠으니 하루 상한에서 뺀다
  return kept;
});

/** 예약 손님 메신저: 여행이 끝난 날과 마지막 대화 가운데 늦은 때. 날짜를 바꾼 예약이 있어 지금 예약의 날짜로 센다(예약이 없으면 적어 둔 날). */
async function guestTalkBase(run, talk) {
  const booking = await run.db.collection('bookings').doc(String(talk.bookingID)).get();
  return R.latestMs(talk.lastMessageAt, (booking.exists && tripEndMs(booking.data())) || talk.keepFromMs);
}

/** 처리 안 끝난 일정 신고가 걸린 일정 번호 — 분쟁 증거라 남긴다. */
async function openComplaintPlanIds(run) {
  const ids = new Set();
  for (const status of ['open', 'reviewed']) {
    for (const doc of (await run.db.collection('plan_complaints').where('status', '==', status).get()).docs) {
      const planId = (doc.data() || {}).planId;
      if (planId) ids.add(String(planId));
    }
  }
  return ids;
}

/** ctx.complainedPlanIds 는 앞 대상(plan_complaints_open)이 채운다 — 훑을 때 읽는다. */
function wholeDocTargets(run, ctx) {
  const where = (name, field, value) => run.db.collection(name).where(field, '<=', value);
  const target = (name, field, value, period, options) => [name, { query: where(name, field, value), orderField: field, period, ...options }];
  return [
    target('preview_leads', 'lastSeenAtMs', cutoffMs(run, MONTH), MONTH, { baseOf: d => d.lastSeenAtMs }),
    // 처리 끝 시각: 답장·종료는 updatedAtMs(숫자)에, 만들 때는 updatedAt(Timestamp)에 남는다 → 가장 늦은 것. 범위는 만든 날.
    target('charter_inquiries', 'createdAt', cutoffDate(run, THIRTY_DAYS), THIRTY_DAYS, {
      baseOf: d => R.latestMs(d.updatedAtMs, d.updatedAt, d.createdAt), hold: d => (R.inquiryClosed(d.status) ? null : 'heldOpen') }),
    // 보증금이 안 들어온 견적 = 여행 마지막 날과 마지막으로 만진 날 가운데 늦은 날 + 1개월. 돈을 받은 견적은 예약과 같은 계약 기록이라 남긴다.
    target('deposit_quotes', 'updatedAtMs', cutoffMs(run, MONTH), MONTH, {
      baseYmd: d => [R.msToKstYmd(d.updatedAtMs), ...(Array.isArray(d.days) ? d.days.map(day => day.date) : [])].filter(R.validYmd).sort().pop() || null,
      hold: heldQuote, remove: doc => deleteQuote(run, doc) }),
    target('chat_sessions', 'lastMessageAt', cutoffDate(run, MONTH), MONTH, {
      baseOf: d => (d.bookingID ? guestTalkBase(run, d) : d.lastMessageAt), remove: (doc, d) => deleteChatSession(run, doc, d) }),
    target('instagram_talks', 'updatedAtMs', cutoffMs(run, THIRTY_DAYS), THIRTY_DAYS, {
      baseOf: d => d.updatedAtMs, remove: doc => deleteInstagramTalk(run, doc) }),
    // 장바구니에서 이미 낸 줄의 표(cart-checkout.js). 손님 정보는 없고 회원 번호도 해시뿐이다. 옛 장바구니로 두 번 내는 것을 막는
    //   기록이라 마지막 주문 뒤 1년까지 둔다(여행 날짜가 지난 줄은 어차피 주문이 안 된다).
    target('cart_checkouts', 'updatedAtMs', cutoffMs(run, ONE_YEAR), ONE_YEAR, { baseOf: d => d.updatedAtMs }),
    // 재시도 대기열: 끝난(done) 것만. 정상 경로는 sweptAt 없이 completedAt·updatedAt 만 남긴다 → 가장 늦은 시각.
    // 사람이 봐야 하는 것(manual-intervention 등)은 done 이 아니라 아예 안 잡힌다.
    ...['pending_email_retries', 'pending_processor_retries', 'pending_ai_planner_retries'].map(name => [name, {
      query: run.db.collection(name).where('status', '==', 'done'), orderField: FieldPath.documentId(), period: MONTH,
      baseOf: d => R.latestMs(d.sweptAt, d.completedAt, d.updatedAt, d.closedAt, d.lastFailureAt) }]),
    // 빠른예약 확인 대기 = 30분짜리. 봇을 쓸 때마다 지우고(telegram-webhook-admin.js), 여기는 봇을 안 쓴 날의 뒷정리.
    target('quick_book_pending', 'createdAt', cutoffDate(run, ONE_DAY), ONE_DAY, { baseOf: d => d.createdAt }),
    // 문서 번호 = 'YYYY-MM-DD'(그 날 메모). month 칸으로 범위를 좁힌다. 협력사 예약 훑기가 실패했거나 시간 몫에 걸려
    // 멈췄으면 다툼 날짜를 다 모르니 다 남긴다.
    target('mood_schedule_notes', 'month', cutoffYmd(run, MONTH).slice(0, 7), MONTH, {
      baseYmd: (d, id) => (R.validYmd(id) ? id : null),
      hold: (d, id) => (run.errors.includes('mood_bookings') || run.stopped.has('mood_bookings') ? 'heldMoodUnknown'
        : run.heldMoodDates.has(id) ? 'heldDispute' : null) }),
    // 불만·분쟁 3년: 처리를 마친(resolved) 것만 지운다. 처리 중인 것은 마칠 때까지 남긴다(운영자 11/22).
    ...['cs_tickets', 'plan_complaints'].map(name => target(name, 'createdAt', cutoffDate(run, THREE_YEARS), THREE_YEARS, {
      baseOf: d => d.createdAt, hold: d => (R.disputeClosed(d.status) ? null : 'heldOpen') })),
    // 운영자 11/21: 분쟁 증거로 보존한 문의 3년은 이번엔 세기만.
    target('external_inbox_cases', 'updatedAtMs', cutoffMs(run, THREE_YEARS), THREE_YEARS, {
      baseOf: d => d.updatedAtMs, countOnly: true, hold: d => (d.status === 'protected' ? null : 'notProtected') }),
    // 비회원 AI 일정 = 여행 끝 + 1개월에 문서 삭제(운영자 11/21). 회원 일정은 탈퇴 때까지.
    // 만든 날 <= 여행 끝이라 만든 날로 범위를 좁힌다.
    ['plans_guest', {
      query: where('plans', 'createdAtMs', cutoffMs(run, MONTH))
        .select('uid', 'createdAtMs', 'paymentSource', 'isFreeCoupon', 'isAdminBypass', 'input.startDate', 'input.durationDays'),
      orderField: 'createdAtMs', period: MONTH, baseYmd: d => R.planTripEndYmd(d.input),
      // 돈을 낸(또는 모르는) 일정 = 결제 분쟁 증거 → 만든 날 + 180일까지 남기고, 그 뒤엔 여행 끝 + 1개월 규칙(= 늦은 날).
      // 만든 날을 모르면 계속 남긴다.
      hold: (d, id) => (d.uid !== null ? 'member' : ctx.complainedPlanIds.has(id) ? 'heldComplaint'
        : R.paidPlan(d) && !R.isDue(R.msToKstYmd(d.createdAtMs), R.PAID_PLAN_MIN, run.nowMs) ? 'heldPaid' : null) }],
    // 입금 확인을 기다리는 수동 결제 신청 = 신청 + 1개월에 문서 삭제(운영자 11/21). 확인된 신청은 위 예약 규칙(결제 칸 5년).
    // 이 신청은 "손님이 송금했다"는 신고다. PayPal 이 이 예약 번호로 돈을 보냈다는 기록(금액 불일치·확정 실패 등으로
    // 자동 확정이 안 된 것)이 있으면 돈 기록이라 남긴다(paypal-webhook.js 가 detail.bookingRef 로 남김).
    ['pending_bookings_unverified', {
      query: run.db.collection('pending_bookings').where('status', '==', 'AWAITING_VERIFICATION'),
      orderField: FieldPath.documentId(), period: MONTH, baseOf: d => d.createdAt,
      holdWhenDue: async (d, id) => ((await run.db.collection('paypal_webhook_log').where('detail.bookingRef', '==', id).limit(1).get()).empty
        ? null : 'heldPaymentSeen') }],
    // 어드민이 지운 일정의 복구용 사본(planSnapshot = 일정 전체) = 지운 날 + 30일(AdminPlans 화면 약속, 운영자 12/3).
    // ponytail: 손 삭제뿐인 작은 표라 날짜 칸만 매일 다 읽는다 — 커지면 deletedAt 범위 쿼리로(날짜 없는 문서는 그땐 못 셈).
    // 처리 안 끝난 신고가 걸린 일정은 남긴다 — 신고 문서엔 일정 내용이 없어 이 사본이 유일한 증거(비회원 일정과 같은 규칙).
    ['admin_delete_audit', { query: run.db.collection('admin_delete_audit').select('deletedAt', 'planId'),
      orderField: FieldPath.documentId(), period: THIRTY_DAYS, baseOf: d => d.deletedAt,
      holdWhenDue: d => (!ctx.complainedPlanIds ? 'heldComplaintUnknown'
        : ctx.complainedPlanIds.has(String(d.planId)) ? 'heldComplaint' : null) }],
    // 운영자 11/22: 손님 말(raw_text)·이메일이 든 분류기 기록 = 만든 날 + 1개월. ts 는 ISO 글자라 ISO 글자로 비교한다.
    target('intent_classifier_logs', 'ts', new Date(cutoffMs(run, MONTH)).toISOString(), MONTH, { baseOf: d => d.ts }),
    // 웹 채팅 답장의 중복 막기 기록. 2026-12-30 전의 것에는 답장의 글이 들어 있다. 대화와 같은 한 달.
    target('admin_webchat_reply_receipts', 'createdAtMs', cutoffMs(run, MONTH), MONTH, { baseOf: d => d.createdAtMs }),
    // 알림 본문에 예약 번호·이메일이 섞일 수 있는 오류 기록 = 1개월(읽는 곳은 길어야 주간 보고).
    target('error_log', 'createdAt', cutoffMs(run, MONTH), MONTH, { baseOf: d => d.createdAt }),
  ];
}

/**
 * 문서 번호에 사람 식별값(uid·IP 해시·이메일 해시·게스트 세션)이 든 속도 제한·중복 막기 표. 개인정보 대상 뒤에
 * 따로 센 상한(RATE_LIMIT_DAILY_CAP)·시간으로 돈다. 대화 표는 문서 꼴에 따라 시각 칸 이름이 둘(updatedAt / lastUpdated)이라 두 번 훑는다.
 */
function lowPriorityTargets(run) {
  const target = (name, collection, field, period) => [name, {
    query: run.db.collection(collection).where(field, '<=', cutoffMs(run, period)), orderField: field, period, baseOf: d => d[field] }];
  return [
    target('chat_rate_limits', 'chat_rate_limits', 'updatedAt', TWO_DAYS),
    target('chat_rate_limits_daily', 'chat_rate_limits', 'lastUpdated', TWO_DAYS),
    // 문서 번호 = IP·회원 해시, 창 1시간(checkIpRateLimit 기본값, 늘린 곳 없음) 또는 1분(대화 새로고침) → 1일.
    ...IP_RATE_LIMIT_COLLECTIONS.map(name => target(name, name, 'lastSeenAtMs', ONE_DAY)),
    target('inquiry_auto_ack_recipients', 'inquiry_auto_ack_recipients', 'reservedAtMs', TWO_DAYS),
  ];
}

/**
 * 처리방침 "속도 제한 기록 1~2일"의 대상 전부 — `checkIpRateLimit(..., collection: …)` 를 부르는 곳과
 * 같은 꼴(count·windowStartedAtMs·lastSeenAtMs)을 쓰는 대화 새로고침 제한(chat-session-auth.js).
 * 새 곳을 만들면 여기에 넣는다(시험이 api/ 의 호출 목록과 대조한다).
 * `claim_notify_rate_limits` 는 무료 신청을 닫아(11/22) 더 안 쓰지만 남은 문서를 지우려고 둔다.
 */
export const IP_RATE_LIMIT_COLLECTIONS = Object.freeze([
  'preview_lead_rate_limits', 'inquiry_rate_limits', 'quick_plan_rate_limits', 'pdf_cutoff_alert_rate_limits',
  'calc_distance_rate_limits', 'community_rate_limits', 'course_ai_rate_limits', 'course_route_rate_limits',
  'course_share_rate_limits', 'manual_payment_rate_limits', 'claim_notify_rate_limits', 'place_search_rate_limits',
  'recalc_transit_rate_limits', 'complaint_rate_limits', 'translate_plan_rate_limits', 'chat_poll_rate_limits',
  'link_places_rate_limits', 'booking_chat_rate_limits',
]);

// ── 구글 시트 예약 장부 `시트1` (운영에서만) ──────────────────────────────────
/** 장부 N열(PayPal 주문 번호)로 예약 문서 찾기. 문서 번호가 주문 번호이거나, orderID 칸이 주문 번호. */
async function findBookingByOrderId(run, orderId) {
  if (!orderId) return null;
  // 손 입력 칸에 '/' 가 들면 문서 경로가 되어 오류가 난다 → 번호 칸으로만 찾는다.
  const direct = orderId.includes('/') ? null : await run.db.collection('bookings').doc(orderId).get();
  if (direct?.exists) return { id: orderId, data: direct.data() || {} };
  const byField = (await run.db.collection('bookings').where('orderID', '==', orderId).limit(1).get()).docs[0];
  return byField ? { id: byField.id, data: byField.data() || {} } : null;
}

async function sweepBookingSheet(run, sheets) {
  const T = 'sheet_bookings';
  let rows;
  try { rows = await sheets.readRetentionSheetRows('bookings'); } catch (error) {
    if (error?.skipped) return run.tally(T, 'skipped');
    throw error;
  }
  const columns = Object.entries(sheets.BOOKING_SHEET_TRIP_COLUMNS);
  const cells = [];
  for (const [index, row] of rows.entries()) {
    if (index === 0) continue; // 머리 줄
    if (run.outOfTime()) { run.stop(T); break; }
    try {
      const filled = columns.filter(([, i]) => R.cellText(row?.[i]) !== '');
      if (!filled.length) { run.tally(T, 'alreadyClean'); continue; }
      // ponytail: 장부엔 끝날이 없다 → 투어날짜 + 14일을 끝날로 봄(예약 문서보다 늦게 지워짐, 일찍은 안 지움).
      const sheetEnd = R.tripEndYmd(R.sheetDateYmd(row?.[5]), []);
      if (sheetEnd && !R.isDue(sheetEnd, MONTH, run.nowMs)) { run.tally(T, 'notYet'); continue; }
      // 손님이 날짜를 바꾸면 예약 문서만 바뀌고 장부는 손으로 고친다(modifyBooking.js) → 장부 날짜는 옛 날짜일 수 있다.
      const booking = await findBookingByOrderId(run, R.cellText(row?.[13]));
      // 장부 날짜가 비면(AI 플래너 결제 = '미정') 예약 문서의 결제일 규칙으로만 본다. 다른 상품은 전처럼 남긴다.
      if (!sheetEnd && !R.plannerPaidYmd(booking?.data)) {
        run.tally(T, 'noDate');
        // 운영 장부는 AI 가 못 읽는다 → 왜 날짜를 못 정했는지 개수로만 나눠 남긴다(값은 안 남김).
        run.tally(T, !R.cellText(row?.[13]) ? 'noDateNoOrderId' : !booking ? 'noDateNoBooking'
          : isAiPlannerProduct(booking.data?.productType) ? 'noDatePlannerNoPaidAt' : 'noDateOtherProduct');
        // 날짜 칸에 글자가 있는데 못 읽음(빈칸·'미정'(booking-processor.js) 말고) = 날짜 꼴 문제.
        if (!['', '미정'].includes(R.cellText(row?.[5]))) run.tally(T, 'noDateCellUnparsed');
        continue;
      }
      if (booking) {
        // 환불·취소 진행 중인 예약은 예약 문서도 남기므로(heldStatus) 장부 줄도 남긴다 — R열 손 메모는 장부에만 있다.
        if (!R.bookingSettled(booking.data.status)) { run.tally(T, 'heldStatus'); continue; }
        const state = R.bookingRetentionState(await bookingEndYmd(run, booking.id, booking.data), booking.data, run.nowMs);
        if (state !== 'due') { run.tally(T, sheetEnd ? 'heldBookingNotDue' : state); continue; }
      }
      if (run.claim(T)) for (const [column] of filled) cells.push({ row: index + 1, column, value: '' });
    } catch (error) { docFailed(run, T, error); }
  }
  await writeUnchangedRows(run, T, sheets, 'bookings', rows, cells);
}

/**
 * 읽은 뒤 쓰기 전에 누가 줄을 정렬·삭제하면 같은 줄 번호가 다른 사람을 가리킨다 →
 * 쓰기 직전 탭을 다시 읽어 한 칸이라도 바뀐 줄은 오늘 건너뛴다(heldRowChanged, 내일 다시 봄).
 * ponytail: 다시 읽기와 쓰기 사이(요청 하나) 틈은 남는다 — 시트 API 에 조건부 쓰기가 없다.
 */
async function writeUnchangedRows(run, T, sheets, tab, rows, cells) {
  if (!cells.length) return;
  const fresh = await sheets.readRetentionSheetRows(tab);
  const same = rowNumber => JSON.stringify(rows[rowNumber - 1]) === JSON.stringify(fresh[rowNumber - 1]);
  const changed = new Set(cells.filter(c => !same(c.row)).map(c => c.row));
  if (changed.size) run.tally(T, 'heldRowChanged', changed.size);
  const safe = cells.filter(c => !changed.has(c.row));
  if (!safe.length) return;
  await sheets.writeRetentionSheetCells(tab, safe);
  run.tally(T, 'applied', new Set(safe.map(c => c.row)).size);
}

// ── 구글 시트 `Leads` 탭 — 줄은 동향용으로 남기고 사람을 알아보는 칸만 비움 ─────────────
async function sweepLeadsSheet(run, sheets) {
  const T = 'sheet_leads';
  let rows;
  try { rows = await sheets.readRetentionSheetRows('leads'); } catch (error) {
    if (error?.skipped) return run.tally(T, 'skipped');
    // 탭이 없으면 비울 줄도 없다 — 오류가 아니라 개수로 남긴다(11/23 운영 장부엔 `시트1` 뿐).
    if (error?.tabMissing) return run.tally(T, 'tabMissing');
    throw error;
  }
  const identifying = Object.entries(sheets.LEADS_IDENTIFYING_COLUMNS);
  const cells = [];
  rows.forEach((row, index) => {
    const stamp = typeof row?.[0] === 'string' ? row[0].trim() : row?.[0];
    const monthOnly = typeof stamp === 'string' && R.MONTH_ONLY.test(stamp);
    // A 가 이미 달(YYYY-MM)이면 그 달 말일을 기준일로 본다(늦게 지우는 쪽).
    const base = monthOnly ? R.monthEndYmd(stamp) : R.sheetDateYmd(stamp);
    if (index === 0 && !base) return; // 머리 줄
    const filled = identifying.filter(([, i]) => R.cellText(row?.[i]) !== '');
    if (!filled.length && monthOnly) return run.tally(T, 'alreadyClean');
    if (!base) return run.tally(T, 'noDate');
    if (!R.isDue(base, MONTH, run.nowMs)) return run.tally(T, 'notYet');
    if (!run.claim(T)) return;
    const rowNumber = index + 1;
    if (!monthOnly) cells.push({ row: rowNumber, column: 'A', value: base.slice(0, 7) });
    for (const [column] of filled) cells.push({ row: rowNumber, column, value: '' });
  });
  await writeUnchangedRows(run, T, sheets, 'leads', rows, cells);
}

async function guarded(run, target, fn) {
  try { await fn(); } catch (error) {
    run.errors.push(target); run.tally(target, 'error');
    // 오류 글은 손님 값이 섞일 수 있어 남기지 않는다 — 이름·코드만.
    console.warn('[privacy-retention] target failed:', target, error?.code || error?.name || 'error');
  }
}

/**
 * 대상마다 남은 시간을 남은 대상 수로 나눈 몫만 준다. 일찍 끝난 대상의 남은 몫은 뒤 대상에게 간다.
 * 앞쪽 큰 대상(예약)이 몫에 걸려 멈추면 retryStopped 가 남은 시간으로 다시 본다.
 */
async function runTargets(run, jobs, until = run.deadline) {
  for (const [index, [target, fn]] of jobs.entries()) {
    const now = run.clock();
    run.targetDeadline = Math.min(until, now + Math.max(0, until - now) / (jobs.length - index));
    run.shares[target] = run.targetDeadline - now;
    await guarded(run, target, fn);
  }
}

/** 앞 대상이 채운 목록을 읽는 대상 — 앞 대상을 다시 보면 이것도 다시 본다(일정 메모 ← 협력사 예약 다툼 날짜). */
const WAITS_FOR = Object.freeze({ mood_schedule_notes: 'mood_bookings' });
/** 한 대상의 훑기 안에서 다른 이름으로 세는 셈 — 그 대상을 다시 보면 이것도 같이 지우고 다시 센다. */
const TALLIES_INTO = Object.freeze({ bookings: ['dispatch_messages'], cart_orders: ['cart_orders_unpaid'] });
/** 셈 이름 → 그 셈을 하는 작업(멈춤·다시 보기는 작업 이름으로). */
const JOB_OF = Object.freeze(Object.fromEntries(Object.entries(TALLIES_INTO).flatMap(([job, names]) => names.map(name => [name, job]))));
/** 다시 볼 때 남기는 셈 = 이미 한 쓰기. 나머지 셈(due 등)은 지우고 처음부터 다시 센다 — 두 번 세지 않게. */
const DONE_KEYS = Object.freeze(['applied', 'childrenDeleted', 'receiptFilesDeleted']);
/** 다시 봐도 또 멈춰 오류 난 문서까지 못 갔으면 첫 번 오류를 되살린다 — 오류를 시간 몫으로 덮지 않게. */
const ERROR_KEYS = Object.freeze(['docError', 'error']);

/**
 * 몫에 걸려 멈춘 대상(+ 그 결과를 읽는 대상)을 남은 시간으로 처음부터 한 번 더 본다.
 * 11/23 운영 첫 셈: 대상 28개에 같은 몫(1.25초)을 주니 예약·협력사 예약이 멈추고 36초가 놀았다 →
 * 일정 메모는 매일 heldMoodUnknown. 다시 보는 것은 매일 도는 작업과 같은 일이라 이미 지운 것은
 * alreadyClean·없음으로 지나간다. 새 몫이 첫 몫보다 길 때만 — 아니면 첫 셈이 더 많이 본 것이라 그대로 둔다.
 */
async function retryStopped(run, jobs, until) {
  if (!(until - run.clock() > 0)) return; // 시간이 이미 다 됐으면 고르지도 않는다 — 음수 몫끼리 견주다 다시 읽지 않게(Astra 33)
  const stopped = new Set(run.stopped);
  let again = jobs.filter(([target]) => stopped.has(target) || stopped.has(WAITS_FOR[target]));
  // 대상마다 따로 고른다(Astra 31: 하나가 조건을 못 넘으면 전부 건너뛰던 것). 기다리는 대상(일정 메모)은 앞 대상과 한 묶음.
  //   멈춘 곳부터 이어 보는 묶음 = 남은 시간이 조금이라도 있으면 다시 본다(앞에서 본 것을 다시 읽지 않으니 늘 나아간다).
  //   처음부터 다시 보는 묶음 = 새 몫이 멈춘 대상의 첫 몫보다 길 때만 — 아니면 첫 셈이 더 많이 본 것이라 그대로 둔다.
  //   뒤에서 큰 몫을 받은 대상(일정 메모)의 몫은 견주지 않는다 — 멈춘 대상의 첫 몫만.
  const lead = target => (stopped.has(WAITS_FOR[target]) ? WAITS_FOR[target] : target);
  const resumable = target => Boolean(run.resume[target]) && !stopped.has(WAITS_FOR[target]);
  //   남은 시간이 모자라면 가장 많이 드는 묶음 하나만 빼고 다시 나눈다 — 한꺼번에 빼면 들어갈 수 있던 묶음까지 빠진다(Astra 32).
  const need = group => {
    const members = again.filter(([target]) => lead(target) === group && stopped.has(target));
    return members.every(([target]) => resumable(target)) ? 0 : Math.max(...members.map(([target]) => run.shares[target] || 0));
  };
  for (;;) {
    if (!again.length) return;
    const share = (until - run.clock()) / again.length;
    const short = [...new Set(again.map(([target]) => lead(target)))].filter(group => !(share > need(group)));
    if (!short.length) break;
    const drop = short.reduce((a, b) => (need(b) > need(a) ? b : a));
    again = again.filter(([target]) => lead(target) !== drop);
  }
  const firstErrors = new Map();
  for (const [target] of again) {
    // 멈춘 곳을 아는 대상은 그 뒤부터 이어 본다 — 앞에서 센 것·오류는 그대로 두고 멈춤 셈만 지운다(Astra 30).
    // 기다리는 대상이 멈췄으면(일정 메모 ← 협력사 예약) 그 목록 없이 센 것이라 처음부터 다시 본다.
    if (resumable(target)) {
      const c = run.counts[target];
      if (c) { delete c.timedOut; if (!Object.keys(c).length) delete run.counts[target]; }
      run.stopped.delete(target);
      continue;
    }
    delete run.resume[target];
    const before = run.counts[target] || {};
    if (run.errors.includes(target)) firstErrors.set(target, before);
    for (const name of [target, ...(TALLIES_INTO[target] || [])]) {
      const old = run.counts[name] || {};
      const kept = Object.fromEntries(DONE_KEYS.filter(key => old[key]).map(key => [key, old[key]]));
      if (Object.keys(kept).length) run.counts[name] = kept; else delete run.counts[name];
    }
    run.stopped.delete(target);
    run.errors = run.errors.filter(name => name !== target);
  }
  await runTargets(run, again, until);
  for (const [target, before] of firstErrors) {
    if (!run.stopped.has(target) || run.errors.includes(target)) continue; // 끝까지 봤으면 이번 결과가 맞다
    run.errors.push(target);
    const c = (run.counts[target] ||= {});
    for (const key of ERROR_KEYS) if (before[key]) c[key] = Math.max(c[key] || 0, before[key]);
  }
}

/** 영수증을 지워도 되는 우리 버킷. 미리보기는 그 DB 프로젝트 버킷만(운영 버킷 이름을 넣지 않는다). 하나도 모르면 빈 목록 = 다 남김. */
function receiptBuckets(env, database) {
  let projectId = '';
  try { projectId = String(database.projectId || '').trim(); } catch { /* 첫 요청 전엔 모를 수 있다 */ }
  if (!projectId) projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  const buckets = new Set(projectId ? [`${projectId}.appspot.com`, `${projectId}.firebasestorage.app`] : []);
  const explicit = String(env.FIREBASE_STORAGE_BUCKET || '').trim();
  if (explicit && env.VERCEL_ENV !== 'preview') buckets.add(explicit);
  return buckets;
}

function adminStorage(env) {
  return {
    async deleteFile(bucket, path) {
      const [{ getStorage }, { getApps }, admin] = await Promise.all([
        import('firebase-admin/storage'), import('firebase-admin/app'), import('../_shared/firebase-admin.js')]);
      const app = env.VERCEL_ENV === 'preview' ? admin.initAdminApp() : getApps()[0];
      if (!app) throw Object.assign(new Error('storage unavailable'), { code: 'STORAGE_UNAVAILABLE' });
      await getStorage(app).bucket(bucket).file(path).delete({ ignoreNotFound: true });
    },
  };
}

export async function privacyRetentionSweepTask({ env = process.env, now = Date.now, clock = Date.now, db = null, sheets = null, storage = null } = {}) {
  try {
    const nowMs = now();
    if (!Number.isSafeInteger(nowMs) || nowMs <= 0) return { ok: false, code: 'RETENTION_CLOCK_INVALID' };
    const mode = retentionMode(env);
    const database = db || (await import('../_shared/firebase-admin.js')).initAdminDb('privacy-retention');
    if (!database) return { ok: false, code: 'RETENTION_DB_UNAVAILABLE' };
    const run = makeRun({ db: database, nowMs, mode, clock });
    run.eraseMemo = dispatchMemoDelete(env);
    // 어제 멈춘 자리. 못 읽으면 처음부터(전과 같음) — 이어 보기가 막혀도 훑기는 돈다.
    try {
      const last = await database.collection('privacy_retention_state').doc('last').get();
      const saved = last.exists ? (last.data() || {}).cursors : null;
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) run.cursors = savedCursors(saved);
    } catch { /* 처음부터 */ }
    const ctx = { complainedPlanIds: null };
    const loadSheets = async () => sheets || import('../_google-sheets.js');
    const usedOrderHold = async (d, id) => {
      const review = d.reviewQuarantined === true ? await database.collection('payment_reviews').doc(id).get() : null;
      if (R.paymentAttemptClosed(d, review?.exists ? review.data() : null)) return null;
      return d.reviewQuarantined === true ? 'heldQuarantined' : 'heldUnfinished';
    };

    const privacyJobs = [
      [DISPATCH_MEMO_TARGET, () => sweepDispatchMemos(run)], // 예약 정리보다 먼저
      ['bookings', () => sweepBookings(run)],
      ['pending_bookings', () => sweepPendingBookings(run)],
      ['used_paypal_orders', () => sweepPaymentCopy(run, 'used_paypal_orders',
        database.collection('used_paypal_orders').where('createdAtMs', '<=', cutoffMs(run, MONTH)), 'createdAtMs', ['intent', 'body'],
        usedOrderHold)],
      ['payment_reviews', () => sweepPaymentCopy(run, 'payment_reviews',
        database.collection('payment_reviews').where('createdAt', '<=', cutoffDate(run, MONTH)), 'createdAt', ['bookingPayload'],
        d => (d.resolvedAt === null || d.resolvedAt === undefined ? 'heldUnresolved' : null))],
      // 주문 사본(결제 근거)은 남기고 플래너 입력과 여행 준비 칸(공연 전용 밴의 호텔·전화·회원 이메일, 2026-12-20)만. 만든 시각 = ISO 글자(createPaypalOrder.js) → 글자로 비교.
      // 결제 시도가 안 끝난 주문(검토·격리 중)은 used_paypal_orders 사본처럼 남긴다.
      // 공연 전용 밴 주문은 낸 것·안 낸 것 모두 공연 날(dateEnd) + 1개월(처리방침 제3조, 대표님 12/21 결정) — 위 공통 길 그대로.
      // ponytail: 결제 안 된 플래너 주문은 예약 문서가 없어 만든 날 + 180일 — 1개월로 줄이려면 잠금 문서 없음 = 미결제로 볼 것.
      ['paypal_order_snapshots', () => sweepPaymentCopy(run, 'paypal_order_snapshots',
        database.collection('paypal_order_snapshots').where('createdAt', '<=', cutoffDate(run, MONTH).toISOString()), 'createdAt', [],
        async (d, id) => {
          const lock = await database.collection('used_paypal_orders').doc(id).get();
          return lock.exists ? usedOrderHold(lock.data() || {}, id) : null;
        }, [PREPAY_INPUT_KEY, 'ownerEmail', ...R.PAYMENT_COPY_TRIP_KEYS])],
      ['cart_orders', () => sweepCartOrders(run)],
      ['mood_bookings', () => sweepMoodBookings(run)],
      ['mood_booking_change_idempotency', () => sweepMoodIdempotency(run)],
      ...['mood_booking_change_events', 'mood_notification_outbox'].map(name => [`${name}_emails`, () => sweepMoodChangeEmails(run, name)]),
      ['pending_free_claims', () => sweepFreeClaims(run, storage || adminStorage(env), receiptBuckets(env, database))],
      ['plan_complaints_open', async () => { ctx.complainedPlanIds = await openComplaintPlanIds(run); }],
      ...wholeDocTargets(run, ctx).map(([target, options]) => [target, async () => {
        // 신고 목록을 못 읽었으면 비회원 일정은 건너뛴다(신고 걸린 일정을 지울 수 있어서).
        if (target === 'plans_guest' && !ctx.complainedPlanIds) return run.tally(target, 'heldComplaintUnknown');
        await sweepWholeDocs(run, target, options);
      }]),
      // 시트는 운영 장부 하나뿐 — 미리보기·개발에서는 읽지도 않는다.
      ...(env.VERCEL_ENV === 'production' ? [
        ['sheet_bookings', async () => sweepBookingSheet(run, await loadSheets())],
        ['sheet_leads', async () => sweepLeadsSheet(run, await loadSheets())],
      ] : []),
    ];
    const privacyUntil = run.deadline - RATE_LIMIT_TIME_MS;
    await runTargets(run, privacyJobs, privacyUntil);
    await retryStopped(run, privacyJobs, privacyUntil);
    // 속도 제한 표는 맨 뒤, 따로 센 하루 상한(RATE_LIMIT_DAILY_CAP)과 남은 시간(최소 10초)으로.
    await runTargets(run, lowPriorityTargets(run).map(([target, options]) => [target, () => sweepRateLimitDocs(run, target, options)]));

    const ok = run.errors.length === 0;
    const timedOut = run.stopped.size > 0;
    const result = {
      ok, code: ok ? (timedOut ? 'RETENTION_PARTIAL' : 'RETENTION_COMPLETED') : 'RETENTION_REVIEW_REQUIRED',
      mode, version: R.RETENTION_VERSION, writes: run.writes, rateLimitWrites: run.rateLimitWrites, timedOut, counts: run.counts,
    };
    await database.collection('privacy_retention_state').doc('last').set({ ...result, checkedAtMs: now(), cursors: run.nextCursors });
    return result;
  } catch { return { ok: false, code: 'RETENTION_UNAVAILABLE' }; }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { verifyCronRequest } = await import('../_shared/cron-auth.js');
  const authorized = await verifyCronRequest(req);
  if (!authorized.ok) return res.status(401).json({ ok: false, code: 'AUTH_REQUIRED' });
  const result = await privacyRetentionSweepTask();
  return res.status(result.ok ? 200 : 503).json(result);
}
