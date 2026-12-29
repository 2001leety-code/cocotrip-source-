/**
 * AI 플랜을 볼 수 있는 기한과 고칠 수 있는 기한 (2026-12-29 운영자 결정).
 *
 *  - 고치기(다시 만들기 포함): 여행 마지막 날까지.
 *  - 보기: 여행이 끝난 날부터 한 달까지. 예) 1월 10일에 끝나면 2월 10일까지 보이고 2월 11일 0시(한국)에 닫힌다.
 *  - 기한은 사는 순간 플랜 문서에 적는다. 적힌 기한이 없는 플랜(먼저 산 손님, 날짜를 모르는 플랜)은 닫히지 않는다.
 *  - 닫혀도 문서는 지우지 않는다. 운영자 화면과 분쟁 기록에는 그대로 남는다.
 *
 * 순수 모듈 (I/O 없음). 서버와 화면이 같은 계산을 쓴다. firestore.rules 의 planOpen 도 viewClosesAtMs 를 본다.
 */
import { validYmd, kstYmd, addDays, deletableFrom } from './kst-period.js';

/** 화면이 결제 전에 기한을 보여 줬다는 표시. 이 값이 오지 않은 구매(옛 탭, 옛 앱)에는 기한을 적지 않는다. */
export const PLAN_ACCESS_NOTICE_VERSION = 1;
export const PLAN_CLOSED = 'PLAN_CLOSED';
export const PLAN_EDIT_CLOSED = 'PLAN_EDIT_CLOSED';
export const PLAN_ACCESS_FIELDS = ['editUntilYmd', 'viewUntilYmd', 'editClosesAtMs', 'viewClosesAtMs'];

const MAX_TRIP_DAYS = 60;

/** 한국 날짜의 0시(ms). */
const kstMidnightMs = ymd => Date.parse(`${ymd}T00:00:00+09:00`);

/**
 * 여행 첫날과 일수 → 기한. 첫날(inclusive)이나 일수를 모르면 null(= 기한 없음, 닫지 않음).
 * 산 날이 여행 마지막 날보다 늦으면 산 날부터 센다.
 * @param {{startDate?: unknown, durationDays?: unknown, purchasedAtMs?: number}} trip
 * @returns {{editUntilYmd: string, viewUntilYmd: string, editClosesAtMs: number, viewClosesAtMs: number} | null}
 */
export function planPeriod({ startDate, durationDays, purchasedAtMs } = {}) {
  const days = Number(durationDays);
  if (!validYmd(startDate) || !Number.isInteger(days) || days < 1 || days > MAX_TRIP_DAYS) return null;
  const tripEnd = addDays(startDate, days - 1);
  const bought = kstYmd(purchasedAtMs);
  const base = bought && bought > tripEnd ? bought : tripEnd;
  const viewClosedYmd = deletableFrom(base, { months: 1 });
  return {
    editUntilYmd: base,
    viewUntilYmd: addDays(viewClosedYmd, -1),
    editClosesAtMs: kstMidnightMs(addDays(base, 1)),
    viewClosesAtMs: kstMidnightMs(viewClosedYmd),
  };
}

const isMs = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** 보는 기한이 지났나. 기한이 적히지 않은 플랜은 언제나 false. */
export function isPlanClosed(plan, nowMs) {
  return Boolean(plan) && isMs(plan.viewClosesAtMs) && nowMs >= plan.viewClosesAtMs;
}

/** 고치는 기한이 지났나. 기한이 적히지 않은 플랜은 언제나 false. */
export function isPlanEditClosed(plan, nowMs) {
  return isPlanClosed(plan, nowMs) || (Boolean(plan) && isMs(plan.editClosesAtMs) && nowMs >= plan.editClosesAtMs);
}

/** 플랜 문서에서 기한 칸만 꺼낸다. 하나라도 이상하면 null. */
export function readPlanPeriod(plan) {
  if (!plan || !validYmd(plan.viewUntilYmd) || !validYmd(plan.editUntilYmd)
    || !isMs(plan.viewClosesAtMs) || !isMs(plan.editClosesAtMs)) return null;
  return {
    editUntilYmd: plan.editUntilYmd, viewUntilYmd: plan.viewUntilYmd,
    editClosesAtMs: plan.editClosesAtMs, viewClosesAtMs: plan.viewClosesAtMs,
  };
}

/**
 * 새로 저장하는 플랜에 적을 기한.
 *  - 새로 산 플랜: 결제 전에 기한을 본 구매만.
 *  - 다시 만든 플랜: 원본에 기한이 있을 때만. 바뀐 여행 날짜로 다시 계산한다.
 */
export function periodForNewPlan({ body, original = null, startDate, durationDays, nowMs }) {
  const applies = body && body.revisionOf
    ? Boolean(readPlanPeriod(original))
    : Boolean(body) && body.planAccessNotice === PLAN_ACCESS_NOTICE_VERSION;
  return applies ? planPeriod({ startDate, durationDays, purchasedAtMs: nowMs }) : null;
}

/** 원본의 기한과 새 기한 중 늦은 쪽. 늘어날 것이 없으면 null. 기한이 없는 원본에는 기한을 만들지 않는다. */
export function extendedPeriod(original, next) {
  const now = readPlanPeriod(original);
  if (!now || !next) return null;
  const view = next.viewClosesAtMs > now.viewClosesAtMs ? next : now;
  const edit = next.editClosesAtMs > now.editClosesAtMs ? next : now;
  if (view === now && edit === now) return null;
  return {
    editUntilYmd: edit.editUntilYmd, viewUntilYmd: view.viewUntilYmd,
    editClosesAtMs: edit.editClosesAtMs, viewClosesAtMs: view.viewClosesAtMs,
  };
}
