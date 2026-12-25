/**
 * 날짜 지킴이 — 사이트에서 조용히 끝나거나 낡는 것을 아침 요약에 미리 적는다 (2026-12-25). 읽기 전용, AI 0.
 *
 * 언제 말하나 (어디까지 말했는지 저장하지 않는다. 날짜만 보고 정한다):
 *  - 30·14·7일 전 하루씩, 3일 전부터 당일까지는 매일. 아침 요약이 하루 빠져도 다음 단계나 다음 날에 다시 나온다.
 *  - 지났는데 아직 표에 있으면 월요일마다. 고칠 것이 없는 날짜(once: 세금 날, 저절로 판매가 끝나는 투어)는 지난 뒤 첫 월요일 한 번만.
 *  - 세금 날은 7일 전부터만. 한 번에 5줄까지. 넘으면 "외 N건".
 *
 * 날짜는 되도록 실제 표에서 센다. 글로만 적힌 날짜만 아래 WRITTEN_DATES 에 손으로 적는다.
 * 문장을 고치면 `proof` 가 사라져 시험이 실패한다 → 그때 줄도 지우거나 새 날짜로 바꾼다.
 * 손으로 적은 날짜가 60일 넘게 지나면 월요일 글이 "정리해요"라고 말한다. 시험을 날짜로 깨뜨리지는 않는다:
 * 상관없는 급한 수정(결제 등)의 합치기가 어느 날 갑자기 막히면 더 나쁘다.
 */
import { HOLIDAYS_THROUGH } from './closed-days.js';
import { loadConcerts } from './concert-list.js';
import { FOOD_MAP_SAMPLES } from './food-map-samples.js';
import { FOOD_MAP_STALE_DAYS } from './food-map.js';
import { PLACE_FACTS } from './place-facts.js';
import { loadPricingSpec, productDisplayLabel } from './pricing.js';
import { SERVICE_REGISTRY } from './serviceRegistry.js';

const DAY_MS = 86_400_000;
const EARLY_MARKS = [30, 14, 7];
const DAILY_FROM = 3;
const MAX_LINES = 5;
const FACT_STALE_DAYS = 90;
const CONCERT_GAP_DAYS = 30;
const WRITTEN_STALE_DAYS = 60;

/** 글로만 적힌 날짜. before = 그날까지 하는 말, after = 지난 뒤 하는 말, file·proof = 그 글이 있는 곳(시험이 맞춰 본다). */
export const WRITTEN_DATES = Object.freeze([
  {
    date: '2026-12-31', before: '한국민속촌 외국인 할인 요금 안내가 끝나요.', after: '한국민속촌 외국인 할인 요금 안내가 끝났어요.',
    todo: '2027년 요금을 확인해서 안내를 고쳐요.', file: 'api/_shared/place-facts.js', proof: '외국인 : 2026년까지',
  },
  {
    date: '2027-01-20', before: 'DMZ 투어 안내에 적힌 곤돌라 점검이 끝나요.', after: 'DMZ 투어 안내에 지난 곤돌라 점검일(1월 18~20일)이 남아 있어요.',
    todo: '안내에서 그 날짜를 지워요.', file: 'api/_shared/closed-days.js', proof: '곤돌라 점검일(2027년 1월 18~20일)',
  },
  {
    date: '2027-03-01', before: '겨울 여는 시간만 적어 둔 관광지(경복궁 등)가 틀리게 돼요.', after: '겨울 여는 시간만 적어 둔 관광지(경복궁 등)가 아직 있어요.',
    todo: '봄 시간을 확인해서 고쳐요.', file: 'api/_shared/place-facts.js', proof: '11~2월 09:00~17:00, 마지막 입장 16:00',
  },
  {
    date: '2027-03-15', before: '반포 분수가 해마다 시작하는 때예요.', after: '반포 분수가 벌써 시작했을 때예요.',
    todo: '2027년 날짜가 나왔는지 확인해서 야경 투어 안내에 맞춰요.', file: 'api/_shared/place-facts.js', proof: '2027년은 아직 발표 전',
  },
  {
    date: '2027-03-31', before: 'N서울타워 전망대 공사가 끝나는 날이에요.', after: 'N서울타워 전망대 공사가 끝났을 때예요.',
    todo: '다시 여는지 확인하고 "공사 중" 안내를 되돌려요.', file: 'src/data/tours.ts', proof: 'N서울타워 전망대는 2027년 1월부터 3월까지 공사로 쉽니다',
  },
  {
    date: '2027-05-01', before: '잠수교 공사가 5~8월 사이에 시작돼요.', after: '잠수교 공사 기간(5~8월)이에요.',
    todo: '걸어서 건널 수 있는지 확인하고 야경 투어 길을 정해요.', file: 'api/_shared/place-facts.js', proof: '잠수교는 2027년 5~8월 중 포장공사',
  },
  {
    date: '2027-07-24', before: '여름 축제 안내의 워터밤 날짜가 2026년 것이에요.', after: '여름 축제 안내의 워터밤 날짜가 아직 2026년 것이에요.',
    todo: '2027년 날짜로 고치거나 빼요.', file: 'src/data/seasonalSpots.ts', proof: '워터밤 서울 2026',
  },
]);

/** 세금 일로 챙길 날. 무슨 세금인지는 저장소에 근거가 없어 적지 않는다(법 날짜를 지어내지 않는다). */
export const TAX_DATES = Object.freeze(['2027-01-10', '2027-01-11', '2027-01-25', '2027-02-01', '2027-03-31']);

const at = (iso) => Date.parse(`${iso}T00:00:00Z`);
// 끝나는 날은 그날을 포함한다(end inclusive): 당일은 0일 남음, 지난 날은 그다음 날부터.
const daysBetween = (from, to) => Math.round((at(to) - at(from)) / DAY_MS);
const addDays = (iso, days) => new Date(at(iso) + days * DAY_MS).toISOString().slice(0, 10);
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(at(v));
const dayText = (iso) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
const isMonday = (iso) => new Date(at(iso)).getUTCDay() === 1;

/** 이 날짜를 오늘 말하나. */
export function speaksToday(due, today, once = false) {
  const left = daysBetween(today, due);
  if (left >= 0) return left <= DAILY_FROM || EARLY_MARKS.includes(left);
  return isMonday(today) && (!once || left >= -7);
}

function whenText(due, today) {
  const left = daysBetween(today, due);
  if (left === 0) return `오늘(${dayText(due)})`;
  return left > 0 ? `${dayText(due)}(${left}일 뒤)` : `${dayText(due)} 지남`;
}

/** 공연이 30일 넘게 비는 곳과 목록의 마지막 공연. */
function concertItems(concerts, today) {
  const days = [...new Set(concerts.flatMap((c) => (Array.isArray(c?.dates) ? c.dates.filter(isDay) : [])))].sort();
  if (!days.length) return [];
  const items = [];
  days.slice(1).forEach((next, i) => {
    const last = days[i];
    if (next <= today || daysBetween(last, next) <= CONCERT_GAP_DAYS) return;
    const text = `이 뒤로 ${dayText(next)}까지 K-pop 공연이 없어요.`;
    items.push({ date: last, before: text, after: text, todo: '그 사이 공연을 찾아 목록에 넣어요.' });
  });
  items.push({ date: days.at(-1), before: 'K-pop 공연 목록이 끝나요.', after: 'K-pop 공연 목록이 비었어요.', todo: '새 공연을 넣어요.' });
  return items;
}

/** 끝나는 날이 있는 것 전부. 표에서 세는 것 + 손으로 적은 것. */
function datedItems(today, { holidaysThrough, spec, foodSamples, concerts, services, written }) {
  const items = [{
    date: holidaysThrough, before: 'DMZ 투어 달력에 넣어 둔 공휴일이 끝나요.', after: '공휴일이 없어 DMZ 투어 예약이 모두 막혔어요.',
    todo: '새해 공휴일을 넣어야 그 뒤 날짜를 예약받아요.',
  }];
  for (const course of Object.values((spec && spec.course_tour_prices) || {})) {
    if (!isDay(course?.last_date)) continue;
    const name = productDisplayLabel(course.product_type);
    items.push({ date: course.last_date, once: true, before: `${name}를 파는 마지막 날이에요.`, after: `${name} 판매가 저절로 끝났어요.`, todo: '더 팔려면 마지막 날을 바꿔요.' });
  }
  const hidden = new Map();
  for (const { checkedAt } of foodSamples) {
    if (!isDay(checkedAt)) continue;
    const day = addDays(checkedAt, FOOD_MAP_STALE_DAYS);
    hidden.set(day, (hidden.get(day) || 0) + 1);
  }
  for (const [date, count] of hidden) {
    items.push({ date, before: `맛집 지도 맛보기 ${count}곳이 숨겨져요.`, after: `맛집 지도 맛보기 ${count}곳이 숨겨져 있어요.`, todo: '값과 시간을 다시 확인하면 계속 보여요.' });
  }
  for (const s of services) {
    const rotation = s.kind === 'rotation';
    const base = rotation ? s.lastRotated : s.expiryDate;
    if (!isDay(base)) continue;
    const guess = s.estimated ? ' (날짜는 짐작이에요)' : '';
    items.push({
      date: rotation ? addDays(base, s.rotationDays) : base,
      before: rotation ? `${s.label} 바꿀 날이에요.` : `${s.label} 기간이 끝나요${guess}.`,
      after: rotation ? `${s.label} 바꿀 날이 지났어요.` : `${s.label} 기간이 끝난 것으로 적혀 있어요${guess}.`,
      todo: rotation ? '새것으로 바꾸고 바꾼 날을 적어요.' : '진짜 끝나는 날을 보고 연장해요.',
    });
  }
  // 매달 1일에는 K-pop 공연 점검(kpop-calendar-check)이 따로 말한다 → 같은 날 두 번 말하지 않는다.
  if (!today.endsWith('-01')) items.push(...concertItems(concerts, today));
  items.push(...written.filter((w) => daysBetween(w.date, today) <= WRITTEN_STALE_DAYS));
  return items;
}

/**
 * 오늘 말할 줄(글자만, 태그 없음). 순수 함수 — 표를 모두 밖에서 받는다.
 * 차례: 다가오는 것(가까운 순) → 한 달에 한 번 말하는 것 → 지난 것(오래된 순) → 묶음 줄.
 * @param {string} today YYYY-MM-DD (한국 날짜)
 * @returns {string[]}
 */
export function dateWatchLines(today, tables) {
  const { services = [], placeFacts = {}, written = [], taxDates = [] } = tables;
  const items = datedItems(today, tables).filter((x) => speaksToday(x.date, today, x.once));
  const taxes = taxDates.filter((d) => daysBetween(today, d) <= 7 && speaksToday(d, today, true)); // 자주 오는 날이라 7일 전부터만
  if (taxes.length) {
    // 날짜마다 한 줄씩 쓰면 다섯 줄을 다 차지한다 → 한 줄로 묶고 가장 가까운 날 자리에 놓는다.
    const date = taxes.find((d) => d >= today) || taxes.at(-1);
    items.push({ date, line: `세금 날짜 확인: ${taxes.map((d) => whenText(d, today)).join(', ')}. 홈택스에서 신고하고 낼 것이 있는지 봐요.` });
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  const say = (x) => x.line || `${whenText(x.date, today)}: ${x.date >= today ? x.before : x.after} ${x.todo}`;
  const lines = items.filter((x) => x.date >= today).map(say);

  if (today.endsWith('-01')) {
    const unknown = (kind, field) => services.filter((s) => s.kind === kind && !isDay(s[field])).map((s) => s.label);
    const keys = unknown('rotation', 'lastRotated');
    const ends = unknown('expiry', 'expiryDate');
    if (keys.length) lines.push(`바꾼 날을 모르는 열쇠 ${keys.length}개(${keys.join(', ')})가 있어요. 바꾼 날을 알면 다음 바꿀 날을 미리 알려 드려요.`);
    if (ends.length) lines.push(`끝나는 날을 모르는 서비스 ${ends.length}개(${ends.join(', ')})가 있어요.`);
  }

  lines.push(...items.filter((x) => x.date < today).map(say));

  if (isMonday(today)) {
    const old = Object.entries(placeFacts).filter(([, f]) => isDay(f?.checkedOn) && daysBetween(f.checkedOn, today) > FACT_STALE_DAYS).map(([name]) => name);
    if (old.length) {
      lines.push(`확인한 지 ${FACT_STALE_DAYS}일 넘은 관광지 ${old.length}곳(${old.slice(0, 3).join(', ')}${old.length > 3 ? ' 등' : ''})이 있어요. 입장료와 쉬는 날을 다시 확인해요.`);
    }
    const leftover = [...written.map((w) => w.date), ...taxDates].filter((d) => daysBetween(d, today) > WRITTEN_STALE_DAYS).length;
    if (leftover) lines.push(`알림용으로 적어 둔 날짜 ${leftover}개가 두 달 넘게 지났어요. 지우거나 새 날짜로 바꿔 달라고 Claude에게 말해 주세요.`);
  }
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `외 ${lines.length - MAX_LINES}건`] : lines;
}

/** 새벽 손님 정보 정리(privacy-retention-sweep)의 마지막 결과. 잘 끝났으면 null. */
export function privacySweepLine(last, nowMs) {
  const checkedAt = Number(last && last.checkedAtMs);
  if (!Number.isFinite(checkedAt) || checkedAt <= 0) return '🔒 손님 정보 정리가 돌았다는 기록이 없어요. Claude에게 확인해 달라고 말해 주세요.';
  if (nowMs - checkedAt > 48 * 3_600_000) return '🔒 손님 정보 정리가 이틀 넘게 돌지 않았어요. Claude에게 확인해 달라고 말해 주세요.';
  // 정리는 새벽 4시 41분, 아침 요약은 8시 30분. 하룻밤이라도 빠졌으면 마지막 기록이 하루보다 오래됐다.
  if (nowMs - checkedAt > 24 * 3_600_000) return '🔒 어젯밤 손님 정보 정리가 돌지 않았어요. 내일도 이 글이 보이면 Claude에게 확인해 달라고 말해 주세요.';
  if (last.ok !== true) return '🔒 지난번 손님 정보 정리에서 오류가 났어요. Claude에게 확인해 달라고 말해 주세요.';
  if (last.timedOut) return '🔒 지난번 손님 정보 정리가 다 끝나지 않았어요. 남은 것은 다음 새벽에 이어서 해요.';
  return null;
}

/** 시험과 아침 요약이 함께 쓰는 진짜 표. */
export const realTables = () => ({
  holidaysThrough: HOLIDAYS_THROUGH, spec: loadPricingSpec(), foodSamples: FOOD_MAP_SAMPLES, concerts: loadConcerts() || [],
  placeFacts: PLACE_FACTS, services: SERVICE_REGISTRY, written: WRITTEN_DATES, taxDates: TAX_DATES,
});

/**
 * 아침 요약에 붙일 줄과 못 불러온 것. 절대 던지지 않는다 — 이 칸이 깨져도 아침 요약은 나가야 한다.
 * @returns {Promise<{lines: string[], privacy: string|null, failed: string[]}>}
 */
export async function collectDateWatch(db, today, nowMs) {
  const out = { lines: [], privacy: null, failed: [] };
  try {
    const tables = realTables();
    if (!tables.spec) out.failed.push('투어 마지막 날');
    if (!tables.concerts.length) out.failed.push('K-pop 공연 목록');
    out.lines = dateWatchLines(today, tables);
  } catch (err) {
    console.error('[date-watch] 날짜 확인 실패:', err && err.message);
    out.failed.push('곧 끝나는 날짜');
  }
  try {
    const snap = await db.collection('privacy_retention_state').doc('last').get();
    out.privacy = privacySweepLine(snap.exists ? snap.data() : null, nowMs);
  } catch (err) {
    console.error('[date-watch] 손님 정보 정리 결과 조회 실패:', err && err.message);
    out.failed.push('손님 정보 정리 결과');
  }
  return out;
}
