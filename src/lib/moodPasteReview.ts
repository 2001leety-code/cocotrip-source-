/**
 * MOOD "일정 붙여넣기" — 하루치 동선에서 시작 시각, 이용 시간, 서비스 추천을 읽고,
 * 사람이 확인해야 할 것을 모은다 (2026-12-29). 화면 없이 시험할 수 있는 순수 함수만 둔다.
 *
 * 돈과 바로 이어진다(시급 × 시간, 날짜, 거리). 그래서 글에 없거나 분명하지 않은 것은 조용히 채우지 않고
 * 확인할 것으로 돌려준다. 실제 청구는 언제나 서버가 다시 셈하고, 서비스는 운영자가 확정한다.
 */
export interface PasteStop {
  label: string;
  address?: string;
  action?: string;
  geocodeOk?: boolean;
  searchGuessed?: boolean;
  matchedFromPlacebook?: boolean;
  vague?: boolean;
  needsWhere?: boolean;
  notInText?: boolean;
  cancelWord?: boolean;
  date?: string | null;
  dayKey?: string | null;
  timeHint?: string;
  timeUnclear?: boolean;
  nextDay?: boolean;
  leaveTime?: string;
  leaveNextDay?: boolean;
  isAirport?: boolean;
  airportCode?: 'ICN' | 'GMP' | null;
  isDirector?: boolean;
}

export interface PasteDay {
  key: string;
  date: string | null;
  text: string;
  unclear: '' | 'relative' | 'weekday' | 'day-only' | 'unreadable';
}

export interface PasteTiming {
  startTime: string | null;
  durationHours: number | null;
  /** 왜 못 읽었나, 또는 무엇을 확인해야 하나. */
  issue: '' | 'none' | 'start' | 'end' | 'order' | 'midnight' | 'too-long';
  /** issue 가 'too-long' 이거나 'end' 일 때 글로 보면 몇 시간인지. */
  spanHours: number | null;
}

export type PasteCheckCode =
  | 'date-missing' | 'date-relative' | 'date-weekday' | 'date-day-only' | 'date-unreadable'
  | 'time-guess' | 'time-none' | 'time-start' | 'time-end' | 'time-order' | 'time-midnight' | 'time-long'
  | 'place-vague' | 'place-search' | 'place-not-in-text' | 'place-cancel' | 'leftover' | 'cancelled'
  | 'airport-long' | 'airport-other' | 'already-booked';

export interface PasteCheck { code: PasteCheckCode; text: string }

function toMinutes(hhmm: string | undefined | null): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '').trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "13:00" → "오후 1:00". 오전 오후를 잘못 읽은 것이 한눈에 보이게 말로 적는다. */
export function sayTime(hhmm: string): string {
  const min = toMinutes(hhmm);
  if (min === null) return '';
  const h = Math.floor(min / 60);
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(min % 60).padStart(2, '0')}`;
}

/** "2027-01-05" → "1월 5일(화)". */
export function sayDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${Number(m[2])}월 ${Number(m[3])}일(${'일월화수목금토'[day]})`;
}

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

/**
 * 하루치 장소 → 시작 시각과 이용 시간.
 * 이용 시간은 첫 장소와 마지막 장소의 시각이 모두 있을 때만 정한다(올림, 3~15시간).
 */
export function readPasteTiming(stops: PasteStop[], limits: { minHours: number; maxHours: number }): PasteTiming {
  const each = stops.map(minutesOf);
  const all = each.flat();
  if (!all.length) return { startTime: null, durationHours: null, issue: 'none', spanHours: null };
  const clock = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const startTime = each[0]?.length ? clock(each[0][0]) : null;
  if (!startTime) return { startTime: null, durationHours: null, issue: 'start', spanHours: null };
  const drops = all.filter((min, i) => i > 0 && min < all[i - 1]).length;
  if (drops) {
    // 밤에 시작해 새벽으로 내려간 것 하나뿐이면 자정을 넘긴 일정일 수 있다. 아니면 순서가 뒤섞인 글이다.
    const at = all.findIndex((min, i) => i > 0 && min < all[i - 1]);
    const midnight = drops === 1 && all[at - 1] >= 18 * 60 && all.slice(at).every((min) => min < 6 * 60);
    return { startTime, durationHours: null, issue: midnight ? 'midnight' : 'order', spanHours: null };
  }
  if (stops.length < 2 || !each[each.length - 1].length) {
    return { startTime, durationHours: null, issue: 'end', spanHours: all.length > 1 ? Math.ceil((all[all.length - 1] - all[0]) / 60) : null };
  }
  const spanHours = Math.ceil((all[all.length - 1] - all[0]) / 60);
  return {
    startTime,
    durationHours: Math.min(limits.maxHours, Math.max(limits.minHours, spanHours)),
    issue: spanHours > limits.maxHours ? 'too-long' : '',
    spanHours,
  };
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
  service: 'airport' | 'vehicle' | 'manager';
  touched: { date?: boolean; startTime?: boolean; duration?: boolean };
  leftoverTimes?: string[];
  cancelled?: string[];
  /** 이 글의 이 날짜를 방금 예약했는가. */
  alreadyBooked?: boolean;
}): PasteCheck[] {
  const { stops, day, date, startTime, durationHours, timing, service, touched } = args;
  const out: PasteCheck[] = [];
  const add = (code: PasteCheckCode, text: string) => { out.push({ code, text }); };
  const hourly = service !== 'airport';

  if (args.alreadyBooked) add('already-booked', '이 날짜는 이미 예약했어요. 또 누르면 한 건이 더 잡히고 금액도 또 빠져요.');
  if (!touched.date) {
    if (!day) add('date-missing', `날짜가 글에 없어요. 지금은 ${sayDate(date)}로 되어 있어요.`);
    else if (day.unclear === 'unreadable') add('date-unreadable', `"${day.text}"${day.text.endsWith('일차') ? '가' : '이(가)'} 며칠인지 몰라요. 지금은 ${sayDate(date)}로 되어 있어요.`);
    else if (day.unclear === 'relative') add('date-relative', `"${day.text}"${/[일]$/.test(day.text) ? '을' : '를'} ${sayDate(day.date || date)}로 봤어요.`);
    else if (day.unclear === 'weekday') add('date-weekday', `글에는 "${day.text}"인데 ${sayDate(day.date || date)}예요. 날짜와 요일 중 하나가 달라요.`);
    else if (day.unclear === 'day-only') add('date-day-only', `"${day.text}"에 달이 없어서 ${sayDate(day.date || date)}로 봤어요.`);
  }

  const guessed = stops.filter((s) => s.timeUnclear && s.timeHint);
  if (guessed.length) {
    add('time-guess', `글에 오전, 오후가 없어서 이렇게 봤어요: ${guessed.slice(0, 4).map((s) => `${s.label} ${sayTime(s.timeHint || '')}`).join(', ')}.`);
  }
  if (timing.issue === 'order') add('time-order', '글의 시각이 뒤죽박죽이에요. 가는 순서가 맞는지 봐 주세요.');
  if (!touched.startTime && (timing.issue === 'none' || timing.issue === 'start')) {
    add('time-start', `출발 시각이 글에 없어요. 지금은 ${sayTime(startTime)}로 되어 있어요.`);
  }
  if (hourly && !touched.duration) {
    if (timing.issue === 'midnight') add('time-midnight', `자정을 넘기는 일정 같아요. 이용 시간은 지금 ${durationHours}시간이에요.`);
    else if (timing.issue === 'too-long') add('time-long', `글로는 ${timing.spanHours}시간인데 한 예약은 ${durationHours}시간까지예요. 나눠서 예약해 주세요.`);
    else if (timing.durationHours === null) add('time-end', `끝나는 시각을 글에서 못 읽었어요. 이용 시간은 지금 ${durationHours}시간이에요.`);
  }

  const vague = stops.filter((s) => s.geocodeOk && s.vague);
  if (vague.length) add('place-vague', `${josa(names(vague), '은', '는')} 넓은 곳이에요. 정확한 주소로 바꿔야 거리 요금이 맞아요.`);
  const searched = stops.filter((s) => s.geocodeOk && s.searchGuessed);
  if (searched.length) add('place-search', `${josa(names(searched), '은', '는')} 이름으로 찾은 곳이에요. 주소가 맞는지 봐 주세요.`);
  const strange = stops.filter((s) => s.notInText);
  if (strange.length) add('place-not-in-text', `${josa(names(strange), '은', '는')} 글에 그대로 적힌 말이 아니에요. 맞는지 봐 주세요.`);
  const maybeCancelled = stops.filter((s) => s.cancelWord);
  if (maybeCancelled.length) add('place-cancel', `${names(maybeCancelled)} 줄에 "취소"라는 말이 있어요. 안 가면 빼 주세요.`);
  if (args.cancelled?.length) add('cancelled', `취소라고 적힌 ${josa(args.cancelled.slice(0, 3).join(', '), '은', '는')} 뺐어요.`);
  if (args.leftoverTimes?.length) add('leftover', `글에 있는 시각 ${args.leftoverTimes.join(', ')}가 동선에 없어요. 빠진 곳이 있는지 봐 주세요.`);

  if (!hourly && timing.spanHours !== null && timing.spanHours > 4) {
    add('airport-long', `공항 정액인데 글로는 ${timing.spanHours}시간 일정이에요. 공항 예약이 맞는지 봐 주세요.`);
  }
  if (stops.some((s) => s.isAirport && /공항/.test(s.label) && !/인천|김포/.test(s.label) && /제주|김해|부산|대구|청주|광주|여수|양양|울산/.test(s.label))) {
    add('airport-other', '인천, 김포가 아닌 공항이에요. 공항 정액은 두 곳만 있어요.');
  }
  return out;
}
