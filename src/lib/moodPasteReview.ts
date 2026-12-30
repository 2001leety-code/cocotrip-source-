/**
 * MOOD "일정 붙여넣기" — 하루치 동선에서 시작 시각, 이용 시간, 서비스 추천을 읽고,
 * 사람이 확인해야 할 것을 모은다 (2026-12-29). 화면 없이 시험할 수 있는 순수 함수만 둔다.
 *
 * 돈과 바로 이어진다(시급 × 시간, 날짜, 거리). 그래서 글에 없거나 분명하지 않은 것은 조용히 채우지 않고
 * 확인할 것으로 돌려준다. 실제 청구는 언제나 서버가 다시 셈하고, 서비스는 운영자가 확정한다.
 */
import { withoutPhones } from '../../api/_shared/mood-schedule-phone.js';

export interface PasteStop {
  label: string;
  people?: string[];
  unconfirmedPeople?: string[];
  address?: string;
  writtenAddress?: string;
  roundTrip?: boolean;
  noDropWord?: boolean;
  action?: string;
  geocodeOk?: boolean;
  searchGuessed?: boolean;
  guessedPlaceName?: string;
  matchedFromPlacebook?: boolean;
  vague?: boolean;
  needsWhere?: boolean;
  ambiguousAddress?: boolean;
  notInText?: boolean;
  cancelWord?: boolean;
  date?: string | null;
  dayKey?: string | null;
  timeHint?: string;
  timeUnclear?: boolean;
  startChoices?: string[];
  timeConflict?: boolean;
  nextDay?: boolean;
  leaveTime?: string;
  leaveNextDay?: boolean;
  /** 'joined' 앞날 밤 운행에 이은 곳, 'maybe' 이어진 것 같지만 나눠 둔 곳, 'wrapped' 말 없이 자정을 넘긴 시각. */
  overnight?: '' | 'joined' | 'maybe' | 'wrapped' | 'goes-on';
  /** 날이 바뀌는 자리에서 날짜가 빠져 앞 줄의 날로 둔 곳. */
  dayGuess?: boolean;
  isAirport?: boolean;
  airportCode?: 'ICN' | 'GMP' | null;
  isDirector?: boolean;
}

export interface PasteDay {
  key: string;
  date: string | null;
  text: string;
  unclear: '' | 'relative' | 'weekday' | 'day-only' | 'unreadable' | 'not-in-text';
  /** 원문에서 이 날에 속한 줄 번호들. 날짜를 못 읽었으면 비어 있다. */
  lines?: number[];
  missing?: PasteMissing[];
}

export interface PasteTiming {
  startTime: string | null;
  durationHours: number | null;
  /** 왜 못 읽었나, 또는 무엇을 확인해야 하나. */
  issue: '' | 'none' | 'start' | 'end' | 'order' | 'midnight' | 'too-long' | 'ambiguous';
  /** "1/8 밤 12시 출발"처럼 첫 시각이 적힌 날의 자정 뒤인가. 그러면 예약 날짜는 다음 날이다. */
  startsNextDay?: boolean;
  /** issue 가 'too-long' 이거나 'end' 일 때 글로 보면 몇 시간인지. */
  spanHours: number | null;
}

export type PasteCheckCode =
  | 'date-missing' | 'date-not-in-text' | 'date-midnight' | 'date-relative' | 'date-weekday' | 'date-day-only' | 'date-unreadable'
  | 'time-guess' | 'time-none' | 'time-start' | 'time-end' | 'time-order' | 'time-midnight' | 'time-long'
  | 'place-vague' | 'place-search' | 'place-not-in-text' | 'place-cancel' | 'leftover' | 'cancelled'
  | 'overnight-joined' | 'overnight-maybe' | 'overnight-wrapped' | 'day-guess' | 'time-short' | 'leftover-date' | 'first-dropoff' | 'written-hours' | 'date-past' | 'overnight-goes-on' | `signal-${Exclude<PasteSignal['kind'], 'hours'>}` | 'truncated'
  | 'airport-long' | 'airport-other' | 'already-booked' | 'answer-lost'
  | 'missing-origin' | 'missing-destination' | 'time-estimate' | 'person-guess' | 'time-conflict'
  | 'round-trip' | 'last-stop' | 'address-difference';

export type PasteMissing = 'origin' | 'destination' | 'date' | 'start';

export function peopleLine(stop: PasteStop): string {
  if (!stop.people?.length) return '';
  return `${stop.people.join(', ')} ${stop.action === 'dropoff' ? '내림' : '태움'}`;
}

export function cleanPasteNote(text: string): string {
  return withoutPhones(text).slice(0, 500);
}

/** 원문에 있는데 읽은 결과에 드러나지 않은 말. 서버(mood-schedule-signals.js)가 찾는다. */
export interface PasteSignal {
  kind: 'lost-line' | 'cancel' | 'change' | 'eve' | 'days' | 'hours' | 'weekday' | 'open';
  text: string;
  day: string | null;
  hours?: number;
}
const SIGNAL_SAYS: Record<Exclude<PasteSignal['kind'], 'hours'>, string> = {
  'lost-line': '이 줄이 동선에 없어요. 빠진 곳이면 넣어 주세요.',
  cancel: '취소라는 말이 있어요. 가는 일정이 맞는지 봐 주세요.',
  change: '바뀌었다는 말이 있어요. 바뀐 내용대로 되어 있는지 봐 주세요.',
  eve: '하루 전 이야기가 있어요. 날짜가 맞는지 봐 주세요.',
  days: '여러 날 이야기 같아요. 지금은 하루만 예약돼요.',
  open: '시작하는 시각 같아요. 언제 끝나는지 보고 이용 시간을 맞춰 주세요.',
  weekday: '날짜와 요일이 서로 달라요. 며칠이 맞는지 봐 주세요.',
};

export interface PasteCheck { code: PasteCheckCode; text: string }

function toMinutes(hhmm: string | undefined | null): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '').trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "13:00" → "오후 1:00", "00:30" → "오전 0:30". 오전 오후를 잘못 읽은 것이 한눈에 보이게 말로 적는다. */
export function sayTime(hhmm: string): string {
  const min = toMinutes(hhmm);
  if (min === null) return '';
  const h = Math.floor(min / 60);
  return `${h < 12 ? '오전' : '오후'} ${h ? h % 12 || 12 : 0}:${String(min % 60).padStart(2, '0')}`;
}

/** "2027-01-05" → "1월 5일(화)". */
export function sayDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${Number(m[2])}월 ${Number(m[3])}일(${'일월화수목금토'[day]})`;
}

/** ISO 날짜의 다음 날. */
export function nextIsoDate(iso: string): string {
  const at = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(at) ? new Date(at + 86400000).toISOString().slice(0, 10) : iso;
}

const dayBefore = (iso: string) => {
  const at = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(at) ? new Date(at - 86400000).toISOString().slice(0, 10) : iso;
};

/** 이 날에 드는 장소. 날짜가 없는 장소는 어느 날에나 넣는다(빠뜨리지 않게). */
export function stopsOfDay<T extends PasteStop>(stops: T[], key: string | null): T[] {
  return key ? stops.filter((s) => { const k = s.dayKey || s.date || null; return !k || k === key; }) : stops;
}

/** 장소마다 [도착, 재출발] 시각을 자정 넘김까지 더한 분으로. */
function minutesOf(stop: PasteStop): number[] {
  const at = toMinutes(stop.timeHint);
  const leave = toMinutes(stop.leaveTime);
  return [
    ...(at === null ? [] : [at + (stop.nextDay ? 1440 : 0)]),
    ...(leave === null ? [] : [leave + (stop.leaveNextDay ? 1440 : 0)]),
  ];
}

/** 한 예약의 가장 긴 시간. 이보다 길면 이어진 운행으로 보지 않는다. */
const LONGEST = 15 * 60;

/** 행사장을 떠나는 시각이 있고 그 뒤가 모두 시각 없는 하차일 때만 길을 잰다. */
export function dropoffLeg(stops: PasteStop[]) {
  let at = stops.length - 1;
  while (at >= 0 && !stops[at].timeHint && !stops[at].leaveTime) at--;
  const event = stops[at];
  if (!event?.leaveTime || at === stops.length - 1 || !stops.slice(at + 1).every((s) => s.action === 'dropoff')) return null;
  const addresses = stops.slice(at).map((s) => (s.address || s.label).trim());
  if (addresses.some((a) => !a)) return null;
  const params = new URLSearchParams({ origin: addresses[0], destination: addresses[addresses.length - 1] });
  if (addresses.length > 2) params.set('waypoints', addresses.slice(1, -1).join('|'));
  return { query: params.toString(), leave: event.leaveTime, nextDay: event.leaveNextDay };
}

export function estimateDropoff(leg: NonNullable<ReturnType<typeof dropoffLeg>>, timing: PasteTiming, minutes: number) {
  const at = toMinutes(leg.leave);
  const start = toMinutes(timing.startTime);
  if (at === null || start === null || !Number.isSafeInteger(minutes) || minutes <= 0 || minutes > 1440) return null;
  const end = at + (leg.nextDay ? 1440 : 0) + minutes - (timing.startsNextDay ? 1440 : 0);
  if (end <= start) return null;
  const time = `${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  return { leave: leg.leave, minutes, end: (end >= 1440 ? '다음 날 ' : '') + time, hours: Math.ceil((end - start) / 60) };
}

/** 출발만 바꾼다. 첫 장소의 행사 종료도 그다음 시각으로 남겨 자정 넘김을 따진다. */
function stopMinutes(stops: PasteStop[], startTime?: string | null) {
  const each = stops.map(minutesOf);
  if (!startTime || !each.length) return each;
  const at = toMinutes(startTime) || 0;
  const written = toMinutes(stops[0].timeHint) === null ? undefined : each[0].shift();
  const next = each.flat()[0];
  const wasNight = written !== undefined && written >= 18 * 60;
  const tooFar = next !== undefined && next >= 1440 && next - at > LONGEST && at + 1440 <= next;
  const tomorrow = (written !== undefined && written >= 1440 && at < 12 * 60) || (at < 6 * 60 && wasNight) || tooFar;
  each[0].unshift(tomorrow ? at + 1440 : at);
  return each;
}

/**
 * 하루치 장소 → 시작 시각과 이용 시간.
 * 이용 시간은 첫 장소와 마지막 장소의 시각이 모두 있을 때만 정한다(올림, 3~15시간).
 */
export function readPasteTiming(
  stops: PasteStop[],
  limits: { minHours: number; maxHours: number },
  /** 사람이 고친 출발 시각. 있으면 글의 첫 시각 대신 이것부터 센다. */
  startOverride?: string | null,
): PasteTiming {
  if (!startOverride && stops[0]?.startChoices?.length) {
    return { startTime: null, durationHours: null, issue: 'ambiguous', spanHours: null };
  }
  const each = stopMinutes(stops, startOverride);
  const all = each.flat();
  if (!all.length) return { startTime: null, durationHours: null, issue: 'none', spanHours: null };
  const clock = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const startTime = each[0]?.length ? clock(each[0][0]) : null;
  if (!startTime) return { startTime: null, durationHours: null, issue: 'start', spanHours: null };
  const startsNextDay = each[0][0] >= 1440;
  const drops = all.filter((min, i) => i > 0 && min < all[i - 1]).length;
  if (drops) {
    // 밤에 시작해 새벽으로 내려간 것 하나뿐이면 자정을 넘긴 일정일 수 있다. 아니면 순서가 뒤섞인 글이다.
    const at = all.findIndex((min, i) => i > 0 && min < all[i - 1]);
    const midnight = drops === 1 && all[at - 1] >= 18 * 60 && all.slice(at).every((min) => min < 6 * 60);
    return { startTime, startsNextDay, durationHours: null, issue: midnight ? 'midnight' : 'order', spanHours: null };
  }
  if (stops.length < 2 || !each[each.length - 1].length) {
    return { startTime, startsNextDay, durationHours: null, issue: 'end', spanHours: all.length > 1 ? Math.ceil((all[all.length - 1] - all[0]) / 60) : null };
  }
  const spanHours = Math.ceil((all[all.length - 1] - all[0]) / 60);
  return {
    startTime,
    startsNextDay,
    durationHours: Math.min(limits.maxHours, Math.max(limits.minHours, spanHours)),
    issue: spanHours > limits.maxHours ? 'too-long' : '',
    spanHours,
  };
}

/**
 * 사람이 한 장소의 도착, 재출발 시각을 고쳤을 때. 저녁 뒤에 새벽 시각을 적으면 다음 날로 본다.
 * AI 가 처음 읽은 시각이 남으면 정렬할 때 되돌아가고, 이용 시간도 옛 시각으로 남는다.
 */
export function editStopTimes<T extends PasteStop>(stops: T[], index: number, came: string, left: string, start?: string): T[] {
  const before = stopMinutes(stops, start).slice(0, index).flat();
  const previous = before.length ? before[before.length - 1] : -1;
  const from = before.length ? before[0] : -1;
  const wraps = (time: string, after: number) => {
    const min = toMinutes(time);
    return min !== null && min < after && (after >= 1440 ? min + 1440 >= after : after >= 12 * 60 && min + 1440 - (from < 0 ? after : from) <= LONGEST);
  };
  const first = came || left;
  const nextDay = wraps(first, previous);
  const firstAt = (toMinutes(first) || 0) + (nextDay ? 1440 : 0);
  // 저녁에서 새벽으로 넘어간 것은 뻔하지만, 낮에서 넘어갔거나 아침까지 가면 잘못 적은 것일 수도 있어 묻는다.
  const doubtful = nextDay && previous < 1440 && (previous < 18 * 60 || firstAt >= 1440 + 6 * 60);
  return stops.map((stop, i) => (i !== index ? stop : {
    ...stop, timeHint: first, leaveTime: came ? left : '', timeUnclear: false, nextDay, leaveNextDay: Boolean(came && left) && (nextDay || wraps(left, firstAt)),
    overnight: doubtful ? 'wrapped' as const : '' as const,
  }));
}

/** 시각 순서로 다시 놓는다. 시각이 없는 장소는 글에서 바로 앞에 있던 장소를 따라간다. */
export function sortStopsByTime<T extends PasteStop>(stops: T[]): T[] {
  let last = -1;
  return stops
    .map((stop, index) => {
      const min = minutesOf(stop)[0];
      if (min !== undefined) last = min;
      return { stop, index, at: last };
    })
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .map((row) => row.stop);
}

export interface PasteServiceGuess {
  service: 'airport' | 'vehicle' | 'manager';
  airportCode: 'ICN' | 'GMP' | null;
  airportDirection: 'pickup' | 'sending' | null;
}

/**
 * 하루치 서비스 추천(운영자가 확정). 여러 날이면 날마다 다르다 —
 * 첫날이 공항이라고 둘째 날 촬영까지 공항 정액으로 잡히거나, 인천 픽업이 김포 요금이 되면 안 된다.
 */
export function guessDayService(stops: PasteStop[]): PasteServiceGuess {
  const at = stops.findIndex((s) => s.isAirport);
  if (at < 0) return { service: stops.some((s) => s.isDirector) ? 'vehicle' : 'manager', airportCode: null, airportDirection: null };
  const { action } = stops[at];
  const airports = stops.filter((s) => s.isAirport);
  return {
    service: 'airport',
    airportCode: airports.some((s) => s.airportCode === 'GMP') ? 'GMP' : 'ICN',
    airportDirection: action === 'dropoff' ? 'sending' : action === 'pickup' ? 'pickup' : at >= stops.length / 2 ? 'sending' : 'pickup',
  };
}

const names = (stops: PasteStop[]) => {
  const list = [...new Set(stops.map((s) => s.label))];
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} 외 ${list.length - 3}곳` : list.join(', ');
};
/** 받침에 맞춰 은/는, 을/를. 한글이 아니면 "은(는)". */
const josa = (word: string, withFinal: string, without: string) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return `${word}${withFinal}(${without})`;
  return `${word}${code % 28 ? withFinal : without}`;
};

/** 예약 전에 사람이 봐야 할 것. 비어 있으면 글이 분명했다는 뜻이다. */
export function reviewPaste(args: {
  stops: PasteStop[];
  day: PasteDay | null;
  /** 지금 화면에 적힌 값 — 글에서 못 읽었을 때 무엇으로 되어 있는지 함께 알린다. */
  date: string;
  startTime: string;
  durationHours: number;
  timing: PasteTiming;
  missing?: PasteMissing[];
  dropoff?: ReturnType<typeof estimateDropoff>;
  service: 'airport' | 'vehicle' | 'manager';
  /** duration: 사람이 이용 시간을 고쳤을 때 글로 본 시간. 그 뒤에 글의 시각이 달라지면 다시 묻는다. */
  touched: { date?: boolean; startTime?: boolean; duration?: boolean; durationFor?: number | null };
  leftoverTimes?: string[];
  leftoverDates?: string[];
  signals?: PasteSignal[];
  cancelled?: string[];
  /** 오늘(YYYY-MM-DD). 지난 날짜로 읽었으면 묻는다. */
  today?: string;
  /** AI 답이 중간에 잘렸는가. */
  truncated?: boolean;
  /** 이 날짜를 방금 예약했는가. */
  alreadyBooked?: boolean;
  /** 예약하다 답을 못 받은 날짜. 됐는지 안 됐는지 모른다. */
  answerLost?: string;
  /** 그때 보낸 내용("오전 9:00, 8시간"). */
  lostNote?: string;
}): PasteCheck[] {
  const { stops, day, date, startTime, durationHours, timing, service, touched } = args;
  const out: PasteCheck[] = [];
  const add = (code: PasteCheckCode, text: string) => {
    if (!out.some(check => check.text === text)) out.push({ code, text });
  };
  const hourly = service !== 'airport';
  const missing = args.missing || day?.missing || [];
  const last = stops[stops.length - 1];
  if (missing.includes('origin')) add('missing-origin', '타는 곳이 글에 없어요. 맨 앞에 넣어 주세요.');
  if (missing.includes('destination')) add('missing-destination', '내리는 곳이 글에 없어요. 아래에서 넣어 주세요.');
  else if (last && stops.some(stop => stop.roundTrip)) add('round-trip', `왕복이라고 적혀 있어요. 마지막에 내려 주는 곳이 '${last.label}'이 맞나요?`);
  else if (last?.noDropWord) add('last-stop', `마지막 장소 '${last.label}'에서 내리는 것이 맞나요?`);

  if (args.alreadyBooked) add('already-booked', `${sayDate(date)}은 이미 예약했어요. 또 누르면 한 건이 더 잡히고 금액도 또 빠져요.`);
  if (args.answerLost) add('answer-lost', `${sayDate(args.answerLost)}${args.lostNote ? ` ${args.lostNote}` : ''} 예약은 보냈는데 답을 못 받았어요. 현황에 이미 있는지 먼저 봐 주세요.`);
  if (args.today && date < args.today) add('date-past', `${sayDate(date)}은 이미 지난 날이에요. 날짜가 맞는지 봐 주세요.`);
  if (args.truncated) add('truncated', '글이 길어서 뒤쪽 일정이 빠졌을 수 있어요. 글과 장소 수를 견줘 봐 주세요.');
  // 날짜를 손으로 정했어도, 밤 12시를 넘긴 출발은 어느 밤인지 한 번 더 본다.
  if ((!touched.date && timing.startsNextDay) || startTime.startsWith('00:')) {
    // "1월 9일 밤 12시"는 사람마다 뜻이 다르다. 어느 밤인지 두 날짜로 말한다.
    const night = startTime < '06:00' ? `${sayDate(dayBefore(date))}에서 ${sayDate(date)}로 넘어가는 밤,` : sayDate(date);
    add('date-midnight', `${night} ${sayTime(startTime)} 출발로 봤어요. 날짜가 맞는지 봐 주세요.`);
  }
  if (!touched.date) {
    if (!day || missing.includes('date')) add('date-missing', `날짜가 글에 없어요. 지금은 ${sayDate(date)}로 되어 있어요.`);
    else if (day.unclear === 'unreadable') add('date-unreadable', `"${day.text}"${day.text.endsWith('일차') ? '가' : '이(가)'} 며칠인지 몰라요. 지금은 ${sayDate(date)}로 되어 있어요.`);
    else if (day.unclear === 'relative') add('date-relative', `"${day.text}"${/[일]$/.test(day.text) ? '을' : '를'} ${sayDate(day.date || date)}로 봤어요.`);
    else if (day.unclear === 'weekday') add('date-weekday', `글에는 "${day.text}"인데 ${sayDate(day.date || date)}예요. 날짜와 요일 중 하나가 달라요.`);
    else if (day.unclear === 'not-in-text') add('date-not-in-text', `${sayDate(day.date || date)}라는 날짜를 글에서 못 찾았어요. 맞는지 봐 주세요.`);
    else if (day.unclear === 'day-only') add('date-day-only', `"${day.text}"에 달이 없어서 ${sayDate(day.date || date)}로 봤어요.`);
  }

  const guessed = stops.filter((s, i) => s.timeUnclear && s.timeHint && (i !== 0 || !s.startChoices));
  if (timing.issue === 'ambiguous') add('time-guess', '시작 시각이 오전인지 오후인지 골라 주세요.');
  else if (guessed.length) {
    add('time-guess', `글의 시각이 분명하지 않아서 이렇게 봤어요: ${guessed.slice(0, 4).map((s) => `${s.label} ${sayTime(s.timeHint || '')}`).join(', ')}.`);
  }
  if (stops.some(s => s.timeConflict)) add('time-conflict', '오전·오후 표시와 숫자가 맞지 않아요. 시작과 끝 시각을 확인해 주세요.');
  if (timing.issue === 'order') add('time-order', '글의 시각이 뒤죽박죽이에요. 가는 순서가 맞는지 봐 주세요.');
  if (!startTime && timing.issue !== 'ambiguous') add('time-start', '시작 시각을 입력해 주세요.');
  else if (startTime && !touched.startTime && (missing.includes('start') || timing.issue === 'none' || timing.issue === 'start')) {
    add('time-start', `출발 시각이 글에 없어요. 지금은 ${sayTime(startTime)}로 되어 있어요.`);
  }
  if (hourly && args.dropoff) {
    const { leave, minutes, end, hours } = args.dropoff;
    const short = hours > durationHours ? ` 약 ${hours}시간이 걸려요. 이용 시간을 봐 주세요.` : '';
    add('time-estimate', `행사 종료 ${leave}, 내려 주는 길 약 ${minutes}분. ${end}쯤 끝나요. 이용 시간은 ${durationHours}시간이에요.${short}`);
  } else if (hourly && touched.duration && timing.issue === 'end' && timing.spanHours !== null && timing.spanHours > durationHours) {
    add('time-short', `마지막으로 적힌 시각까지만 해도 ${timing.spanHours}시간이 필요한데 이용 시간은 ${durationHours}시간이에요.`);
  } else if (hourly && !touched.duration && timing.issue !== 'ambiguous') {
    if (timing.issue === 'midnight') add('time-midnight', `자정을 넘기는 일정 같아요. 이용 시간은 지금 ${durationHours}시간이에요.`);
    else if (timing.issue === 'too-long') add('time-long', `글로는 ${timing.spanHours}시간인데 한 예약은 ${durationHours}시간까지예요. 나눠서 예약해 주세요.`);
    else if (timing.durationHours === null) add('time-end', `끝나는 시각을 글에서 못 읽었어요. 이용 시간은 지금 ${durationHours}시간이에요.`);
    else if (durationHours >= 12 && durationHours === timing.durationHours) add('time-long', `이용 시간이 ${durationHours}시간으로 읽혔어요. 맞나요?`);
  }
  // 이용 시간이 적힌 시각보다 짧으면 요금이 모자란다. 사람이 이 일정을 보고 스스로 줄인 것이면 다시 묻지 않는다.
  if (hourly && timing.durationHours !== null && durationHours < timing.durationHours && !(touched.duration && touched.durationFor === timing.durationHours)) {
    add('time-short', `장소의 시각으로는 ${timing.durationHours}시간인데 이용 시간은 ${durationHours}시간이에요.`);
  }

  const askedPeople = new Set<string>();
  for (const stop of stops) {
    if (stop.ambiguousAddress && !stop.geocodeOk) add('address-difference', `'${stop.label}'에 갈 때 어느 주소를 쓸까요? 검색해서 선택해 주세요.`);
    if (stop.writtenAddress && stop.address) {
      add('address-difference', `글에는 '${stop.writtenAddress}', 주소록에는 '${stop.address}'로 적혀 있어요. 주소록 주소로 갈까요?`);
    }
    for (const name of stop.unconfirmedPeople || []) {
      if (askedPeople.has(name)) continue;
      askedPeople.add(name);
      const action = stop.action === 'dropoff' ? '내리는' : '타는';
      const who = josa("'" + name, "'을", "'를");
      add('person-guess', `${who} ${action} 사람 이름으로 읽었어요. 지점이나 동네 이름이면 장소를 고쳐 주세요.`);
    }
  }
  const vague = stops.filter((s) => s.geocodeOk && s.vague);
  if (vague.length) add('place-vague', `${josa(names(vague), '은', '는')} 넓은 곳이에요. 정확한 주소로 바꿔야 거리 요금이 맞아요.`);
  const searched = stops.filter((s) => s.geocodeOk && s.searchGuessed);
  if (searched.length) {
    const questions = searched.filter(s => s.guessedPlaceName)
      .map(s => `‘${s.label}’에 주소록의 ‘${s.guessedPlaceName}’ 주소(${s.address})를 썼어요. 맞나요?`);
    const others = searched.filter(s => !s.guessedPlaceName);
    if (others.length) questions.push(`${josa(names(others), '은', '는')} 이름으로 찾은 곳이에요. 주소가 맞는지 봐 주세요.`);
    add('place-search', questions.join(' '));
  }
  const strange = stops.filter((s) => s.notInText);
  if (strange.length) add('place-not-in-text', `${josa(names(strange), '은', '는')} 글에 그대로 적힌 말이 아니에요. 맞는지 봐 주세요.`);
  const maybeCancelled = stops.filter((s) => s.cancelWord);
  if (maybeCancelled.length) add('place-cancel', `${josa(names(maybeCancelled), '은', '는')} 취소된 곳일 수 있어요. 안 가면 빼 주세요.`);
  if (args.cancelled?.length) add('cancelled', `취소라고 적힌 ${josa(args.cancelled.slice(0, 3).join(', '), '은', '는')} 뺐어요.`);
  if (args.leftoverTimes?.length) add('leftover', `글에 있는 시각 ${args.leftoverTimes.join(', ')}가 동선에 없어요. 빠진 곳이 있는지 봐 주세요.`);

  if (args.leftoverDates?.length) add('leftover-date', `글에 있는 날짜 ${args.leftoverDates.join(', ')}의 일정이 동선에 없어요. 빠진 날이 있는지 봐 주세요.`);
  const signals = (args.signals || []).filter((s) => !s.day || !day?.date || s.day === day.date || s.kind === 'cancel' || s.kind === 'days');
  for (const kind of Object.keys(SIGNAL_SAYS) as Array<keyof typeof SIGNAL_SAYS>) {
    const found = signals.filter((s) => s.kind === kind).slice(0, 2);
    if (kind === 'weekday' && day?.unclear === 'weekday') continue;
    if (kind === 'open' && (!hourly || touched.duration)) continue;
    if (found.length) add(`signal-${kind}`, `${found.map((s) => `"${s.text}"`).join(', ')}: ${SIGNAL_SAYS[kind]}`);
  }
  const written = signals.filter((s) => s.kind === 'hours' && (s.hours || 0) > durationHours)[0];
  if (hourly && !touched.duration && written) add('written-hours', `글에는 "${written.text}"인데 이용 시간은 ${durationHours}시간이에요.`);
  if (stops.length > 1 && stops[0].action === 'dropoff') add('first-dropoff', `${josa(stops[0].label, '은', '는')} 내려 주는 곳인데 맨 앞에 있어요. 가는 순서가 맞는지 봐 주세요.`);

  const joined = stops.filter((s) => s.overnight === 'joined');
  if (joined.length) add('overnight-joined', `${josa(names(joined), '은', '는')} 다음 날 새벽이지만 이 운행에 이어 넣었어요. 따로 가는 일정이면 나눠 주세요.`);
  const wrapped = stops.filter((s) => s.overnight === 'wrapped' && s.nextDay);
  if (wrapped.length) add('overnight-wrapped', `${josa(names(wrapped), '은', '는')} 다음 날 ${sayTime(wrapped[0].timeHint || '')}에 가는 것으로 봤어요. 맞는지 봐 주세요.`);
  const dayless = stops.filter((s) => s.dayGuess);
  if (dayless.length) add('day-guess', `${josa(names(dayless), '은', '는')} 며칠 일정인지 글에서 분명하지 않아요. 지금은 ${sayDate(date)} 일정에 들어 있어요. 맞는지 봐 주세요.`);
  // 이미 이 날에 이어 붙여 물었으면 두 번 묻지 않는다.
  const goesOn = stops.some((s) => s.overnight === 'joined') ? [] : stops.filter((s) => s.overnight === 'goes-on');
  if (goesOn.length) add('overnight-goes-on', `${josa(names(goesOn), '은', '는')} 다음 날 새벽까지 이어지는 것 같아요. 이용 시간이 거기까지인지 봐 주세요.`);
  const maybe = stops.filter((s) => s.overnight === 'maybe');
  if (maybe.length) add('overnight-maybe', `${josa(names(maybe), '은', '는')} 전날 밤 일정에서 이어진 곳 같아요. 이어진 거면 전날 날짜로 적고 다시 분석해 주세요.`);

  if (!hourly && timing.spanHours !== null && timing.spanHours > 4) {
    add('airport-long', `공항 정액인데 글로는 ${timing.spanHours}시간 일정이에요. 공항 예약이 맞는지 봐 주세요.`);
  }
  if (stops.some((s) => s.isAirport && /공항/.test(s.label) && !/인천|김포/.test(s.label) && /제주|김해|부산|대구|청주|광주|여수|양양|울산/.test(s.label))) {
    add('airport-other', '인천, 김포가 아닌 공항이에요. 공항 정액은 두 곳만 있어요.');
  }
  return out;
}
