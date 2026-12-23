// 플랜에 저장된 도착 시각을 읽는 단 한 곳 (2026-12-23).
// 저장한 화면에 따라 칸 이름(arrival_time / arrivalTime)과 모양("23:50", "9:05", "2027-01-21T23:50", "11:50 PM")이 달라,
// 같은 밤 도착인데 어느 화면은 밤 요금이고 어느 화면은 낮 요금이었다.

const ZONED = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i;
const SEOUL_MS = 9 * 3_600_000;

/** 시간대가 붙은 시각은 한국 날짜와 시각("YYYY-MM-DDTHH:MM")으로, 나머지는 적힌 그대로. */
function inSeoul(value: unknown): string {
  const text = String(value || '').trim();
  const zoned = ZONED.test(text) ? Date.parse(text.replace(' ', 'T')) : NaN;
  return Number.isNaN(zoned) ? text : new Date(zoned + SEOUL_MS).toISOString().slice(0, 16);
}

/** 'HH:MM'(24시간, 두 자리)로 맞춘다. 시각이 아니면 빈 글자. 시간대가 붙은 시각("…T14:50:00Z")은 한국 시각으로 바꾼다. */
export function toHHMM(value: unknown): string {
  const text = inSeoul(value);
  const m = /^(?:\d{4}-\d{2}-\d{2}[T ])?(\d{1,2}):(\d{2})(?!\d)[^apAP]*(?:([ap])\.?m\.?)?/i.exec(text);
  if (!m) return '';
  let hour = Number(m[1]);
  if (m[3]) {
    if (hour < 1 || hour > 12) return '';
    hour = (hour % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  }
  return hour <= 23 && Number(m[2]) <= 59 ? `${String(hour).padStart(2, '0')}:${m[2]}` : '';
}

/** 플랜 입력의 도착 시각. 없거나 못 읽으면 빈 글자. */
export function planArrivalTime(input: Record<string, unknown> | null | undefined): string {
  return toHHMM(input?.arrival_time) || toHHMM(input?.arrivalTime);
}

/** 도착 시각에 날짜가 함께 적혔으면 그 한국 날짜, 아니면 여행 첫날(startDate inclusive: 1박2일·2박3일 모두 첫날이 도착일). 자정을 넘겨도 픽업 날짜와 시각이 한 쌍이다. */
export function planArrivalDate(input: Record<string, unknown> | null | undefined, startDate = ''): string {
  const text = inSeoul(toHHMM(input?.arrival_time) ? input?.arrival_time : input?.arrivalTime);
  return toHHMM(text) && /^\d{4}-\d{2}-\d{2}[T ]/.test(text) ? text.slice(0, 10) : startDate;
}

/** 플랜의 전체 인원. pax 는 아이까지 센 합계다 — 없을 때만 어른 + 아이. 못 읽으면 2명. */
export function planPax(input: Record<string, unknown> | null | undefined): number {
  const count = (value: unknown) => { const n = Math.floor(Number(value)); return n > 0 ? n : 0; };
  return count(input?.pax) || (count(input?.adults) && count(input?.adults) + count(input?.children)) || 2;
}
