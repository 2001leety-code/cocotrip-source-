/**
 * MOOD "일정 붙여넣기" — AI 가 옮겨 적은 글자를 날짜, 시각, 공항으로 읽는 순수 함수 (2026-12-29).
 *
 * 사람마다 다르게 쓴다: "1/5(화)", "6일(수)", "내일", "저녁 7시", "3시반", "0900", "새벽 1시 반".
 * 전에는 "1/5(화)" 처럼 요일만 붙어도 날짜를 못 읽어, 사흘 일정이 오늘 날짜의 예약 하나로 뭉쳤다.
 *
 * 규칙: 읽은 값과 함께 "얼마나 분명한가"를 돌려준다. 분명하지 않으면 값을 지어내지 않고
 * unclear 로 표시해 화면이 사람에게 묻게 한다. 돈(이용 시간, 거리)은 여기서 셈하지 않는다.
 */

const pad = (n) => String(n).padStart(2, '0');
const WEEKDAYS = '일월화수목금토';

function buildIso(y, mo, day) {
  if (!(mo >= 1 && mo <= 12 && day >= 1 && day <= 31)) return null;
  const d = new Date(Date.UTC(y, mo - 1, day));
  // 2/30 이 3/2 로 넘어가면 없는 날짜다.
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== day) return null;
  return `${y}-${pad(mo)}-${pad(day)}`;
}

/** ISO 날짜에 n 일을 더한다 (단일 날짜 변환, 구간 아님). */
export function addIsoDays(iso, n) {
  const at = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(at) ? new Date(at + n * 86400000).toISOString().slice(0, 10) : null;
}

/** 연도 없는 날짜: 올해로 보되 90일 넘게 지났으면 내년. */
function nearYear(mo, day, todayIso) {
  const ty = Number(String(todayIso).slice(0, 4));
  if (!Number.isFinite(ty)) return null;
  const cand = buildIso(ty, mo, day);
  if (!cand) return buildIso(ty + 1, mo, day); // 2/29 처럼 내년에만 있는 날
  return (Date.parse(todayIso) - Date.parse(cand)) / 86400000 > 90 ? buildIso(ty + 1, mo, day) : cand;
}

/** "6일" 처럼 달이 없으면 앞 날짜의 달, 앞 날짜가 없으면 오늘 달. 이미 지난 날이면 다음 달. */
function dayOnly(day, previousIso, todayIso) {
  const base = previousIso || todayIso;
  const y = Number(base.slice(0, 4));
  const mo = Number(base.slice(5, 7));
  const same = buildIso(y, mo, day);
  if (same && same >= base) return { date: same, unclear: previousIso ? '' : 'day-only' };
  // "1/9" 다음에 "8일"이 나오면 2/8 이 아니라 1/8 을 거꾸로 적은 것에 가깝다.
  if (same && same >= todayIso && Number(base.slice(8, 10)) - day < 15) return { date: same, unclear: 'day-only' };
  return { date: mo === 12 ? buildIso(y + 1, 1, day) : buildIso(y, mo + 1, day), unclear: previousIso ? '' : 'day-only' };
}

const NEXT_DATE_WORD = /^(?:그\s*)?(?:익일|다음\s*날|담날|이튿날)$/;

/** 이 날짜가 원문에 적혀 있는가. AI 가 없는 날짜를 만들어 넣으면 그대로 예약되므로 본다. */
export function isDateInText(dateText, iso, text) {
  const tight = (v) => String(v || '').replace(/\s*\n\s*/g, '|').replace(/\s+/g, '');
  const piece = tight(dateText);
  // "1/3" 을 주소의 "513" 이나 "11/30" 안에서 찾지 않게, 숫자가 이어지지 않는 곳만 본다.
  if (piece && new RegExp(`(?:^|\\D)${piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(tight(text))) return true;
  if (!iso) return false;
  const [mo, day] = [Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
  return new RegExp(`(?:^|\\D)(?:0?${mo}\\s*(?:[/.-]|월)\\s*0?${day}|${pad(mo)}${pad(day)})(?!\\d)|(?:^|\\D)0?${day}\\s*일`).test(String(text || ''));
}

const DATE_MARK = new RegExp([
  '(?<full>(?<!\\d)\\d{4}\\s?[-./년]\\s?\\d{1,2}\\s?[-./월]\\s?\\d{1,2}(?!\\d)일?\\.?)',
  '(?<short>(?<![\\d.])2\\d\\.\\s?\\d{1,2}\\.\\s?\\d{1,2}(?![\\d])\\.?)',
  '(?<slash>(?<![\\d/.:])(?<!(?<!/\\s?\\d{1,2})-)\\d{1,2}\\s?/\\s?\\d{1,2}(?![\\d/]))',
  '(?<month>(?<!\\d)\\d{1,2}\\s?월\\s?\\d{1,2}(?!\\d)\\s?일?)',
  '(?<dot>(?<![\\d.-])\\d{1,2}[.-]\\d{1,2}(?![\\d.-]))',
  '(?<day>(?<![\\d/.월-])\\d{1,2}\\s?일)',
  '(?<pair>(?<![\\d-])\\d{4}(?![\\d-]))',
  '(?<next>익일|다음\\s?날|담날|이튿날)',
].join('|'), 'g');
const HEAD_WEEKDAY = /^\s*(?:[([（]\s*[일월화수목금토]\s*(?:요일)?\s*[)\]）]|[일월화수목금토]요일|[월화수목금토](?![가-힣])|[([（]?(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*[)\]）]?)/i;
const HEAD_PART = /^(?:오전|오후|아침|새벽|낮|점심|저녁|밤|야간)(?=\s*(?:$|\d|일정|스케줄|스케쥴|촬영|행사|이동|운행))/;
const PLAN_WORD = /일정|스케줄|스케쥴|촬영|행사|이동|운행|동일|양일|매일|각각|같음/;
const MOVE_WORD = /픽업|드랍|드롭|샌딩|출발|도착/;
const TALK_WORD = /공유|전달|보내|드립|드려|기준|까지|이후|이전|정산|입금/;

// 날짜를 언급한 문장까지 제목이 되지 않도록 앞뒤를 한 줄 단위로 제한한다.
function isDispatchTitle(before, after) {
  if (!before.trim()) return /^\s*(?:_[가-힣a-zA-Z]+|차량\s*요청)\s*$/.test(after) && !TALK_WORD.test(after);
  return !after.trim() && /^\s*[가-힣]{2,4}\s+$/.test(before)
    && !/(?:[은는이가]|부터|예정|변경|취소|오늘|내일|지난)$/.test(before.trim())
    && !/마감|회신|작성|신청|접수/.test(before) && !TALK_WORD.test(before) && !MOVE_WORD.test(before);
}

/**
 * 원문에 적힌 날짜들을 나온 자리와 함께. head: 그 아래가 그날 일정인 날짜.
 * "5-6명", "2-3시간", "9.5km", "1/2 인원", "3일 뒤", "1/10 귀국" 같은 말도 모양은 날짜라서,
 * 줄 머리에 있고 뒤에 요일, 시각, "일정" 같은 말이 오거나 아무것도 없을 때만 제목으로 본다.
 * AI 가 날짜를 빠뜨리거나 하루를 통째로 빠뜨렸는지 견주는 데 쓴다.
 * @returns {Array<{iso: string, index: number, line: number, head: boolean, token: string}>}
 */
export function dateMarks(text, todayIso) {
  const all = String(text || '');
  const out = [];
  let previous = null;
  let line = 0;
  let from = 0;
  for (const body of all.split('\n')) {
    let ranged = false; // 바로 앞 날짜 뒤에 "~", ","가 와서 이 날짜까지 이어지는가
    let clean = true; // 이 줄의 앞쪽에 부호와 다른 날짜밖에 없는가
    let end = 0;
    for (const m of body.matchAll(DATE_MARK)) {
      const kind = Object.keys(m.groups).find((k) => m.groups[k]);
      // "1일차 - 1/8", "Day1 1/8", "금요일 1/8", "촬영 1/8"처럼 제목 말이 앞에 올 수도 있다.
      const lead = body.slice(end, m.index).replace(/^[^\w가-힣]*(?:day\s*\d+|\d+\s*일\s*차|[([（]?[일월화수목금토](?:요일)?[)\]）]?|촬영일?|일정|일자|날짜)(?![가-힣])/i, '');
      clean = clean && !/[\w가-힣]/.test(lead);
      const tail = body.slice(m.index + m[0].length);
      const weekday = HEAD_WEEKDAY.test(tail);
      const rest = tail.replace(HEAD_WEEKDAY, '').replace(/^[^\w가-힣]+/, '');
      const timed = timeTokens(rest).length > 0;
      // 날짜인 것이 분명한 모양("1/9", "1월 9일")은 그 줄에 시각이나 픽업, 도착이 있으면 그날 일정이다.
      const sure = kind === 'full' || kind === 'short' || kind === 'slash' || kind === 'month';
      const starts = !rest || HEAD_PART.test(rest) || /^\d{1,2}\s*(?:시(?!\s*간)|:\s*\d{2})/.test(rest) || weekday;
      const listed = /^[\s,&~∼～–-]+\d/.test(tail) || /^\s*[~∼～–-]\s*$/.test(tail);
      const titled = sure
        ? ranged || starts || listed || ((timed || PLAN_WORD.test(rest) || MOVE_WORD.test(rest)) && !(TALK_WORD.test(rest) && !timed) && !/^(?:층|호|동|인|명|지점|주|개|%)(?![가-힣])|^층/.test(tail.trim()))
        // "0108"만 적힌 줄은 가까운 날짜일 때만 날짜로 본다. "0315"는 비밀번호일 수도 있다.
        : kind === 'pair' ? weekday || (!tail.trim() && (() => { const d = readScheduleDate(m[0], todayIso, previous).date; return Boolean(d) && d >= todayIso && d <= addIsoDays(todayIso, 45); })())
          : kind === 'next' ? !timed && (!rest || HEAD_PART.test(rest) || /^(?:일정|스케줄|스케쥴|촬영)/.test(rest))
            : starts && !/^\s*(?:시|명|층|간|차|번)/.test(tail);
      // "2일 일정"(이틀짜리)과 헷갈리는 먼 날짜는 후보로만 남겨 그 아래 장소의 날짜와 대조한다.
      const dayTitle = kind === 'day' && clean && previous && /^(?:일정|스케줄|스케쥴|촬영|행사)/.test(rest);
      const { date } = readScheduleDate(m[0], todayIso, previous);
      const soon = dayTitle && date && date > previous && date <= addIsoDays(previous, parseInt(m[0], 10) > 5 ? 20 : 7);
      // "2026년 12월 29일 오후 2:15, 매니저 : …"는 카톡을 복사할 때 붙는 보낸 시각이다.
      const stamp = kind === 'full' && /^\s*(?:오전|오후)\s*\d{1,2}:\d{2}\s*,/.test(tail);
      const dispatch = kind === 'month' && m[0].endsWith('일') && isDispatchTitle(body.slice(0, m.index), tail);
      const head = dispatch || (clean && Boolean(titled || soon) && !stamp);
      if (!clean && !sure) continue;
      if (!head && !dayTitle && !sure && kind !== 'pair' && kind !== 'dot') continue;
      if (!date) { clean = false; continue; }
      if (head) previous = date;
      ranged = head && listed;
      out.push({ iso: date, index: from + m.index, line, head, token: m[0].trim() });
      end = m.index + m[0].length;
    }
    line += 1;
    from += body.length + 1;
  }
  return out;
}

/** "1/3~1/5", "1/8(금)~10(일)"처럼 이어진 날짜를 하루씩 펼친다. 두 주가 넘으면 기간이 아닌 것으로 본다. */
export function rangeDates(text, marks) {
  const all = String(text || '');
  return marks.flatMap((mark) => {
    const tail = all.slice(mark.index).replace(mark.token, '').split('\n')[0].replace(HEAD_WEEKDAY, '');
    const m = tail.match(/^\s*(?:[~∼～–-]|부터)\s*((?:(?:\d{4}\s*[./년-]\s*)?\d{1,2}\s*[/월.-]\s*)?\d{1,2})(?!\d|\s*(?::|시|명|인|층|호))/);
    const last = m && readScheduleDate(/^\d+$/.test(m[1]) ? `${m[1]}일` : m[1], mark.iso, mark.iso).date;
    const days = last ? (Date.parse(last) - Date.parse(mark.iso)) / 86400000 : 0;
    return days > 0 && days <= 14 ? Array.from({ length: days + 1 }, (_, i) => addIsoDays(mark.iso, i)) : [];
  });
}

/** "토요일", "모레", "Day 2", "둘째 날", "2일차"처럼 몇 월 며칠인지는 없는 제목. 날짜가 바뀐 것만 안다. */
const DAY_COUNT = /^[^\w가-힣]*(?:(?:첫|둘|셋|넷)째\s*날|마지막\s*날|(?:day|d)\s*[-+]?\s*\d+|\d{1,2}\s*일\s*차)(?![가-힣])/i;
const DAY_WORD = /^[^\w가-힣]*(?:(?:다다음|다음|담|이번)\s*주\s*[일월화수목금토]요일|[일월화수목금토]요일|오늘|내일|모레|글피|익일|다음\s*날|담날|이튿날)(?![가-힣])/;
function isWordHead(line) {
  if (DAY_COUNT.test(line)) return true;
  if (!DAY_WORD.test(line)) return false;
  // "익일 정산", "내일 연락드릴게요"는 제목이 아니다.
  const rest = line.replace(DAY_WORD, '').replace(HEAD_WEEKDAY, '').replace(/^[^\w가-힣]+/, '');
  return !rest || HEAD_PART.test(rest) || /^(?:일정|스케줄|스케쥴|촬영|행사)/.test(rest);
}

/**
 * 이 조각이 어느 날짜 아래에 적혀 있는가. 못 정하면 null. blocked: 그 사이에 "토요일" 같은 제목이 있어 다른 날일 수 있다.
 * nth, count: 똑같은 글이 여러 날에 있을 때("10:00 신라호텔 픽업") 몇 번째 것인지.
 */
export function dateAbove(rawText, text, marks, nth = 0, count = 1) {
  const lines = String(text || '').split(/\n/);
  const piece = squash(rawText);
  const hits = piece ? lines.map((line, i) => (squash(line).includes(piece) ? i : -1)).filter((i) => i >= 0) : [];
  if (!hits.length || hits.length !== count) return null;
  const line = hits[nth];
  const above = marks.filter((mark) => mark.line <= line);
  if (!above.length) return null;
  // "1/3~1/5 매일"처럼 한 줄에 날짜가 여럿이면 첫 날로 두고, 분명하지 않다고 알린다.
  const last = above[above.length - 1].line;
  const together = above.filter((mark) => mark.line === last);
  const mark = together[0];
  const blocked = lines.some((body, i) => i > mark.line && i <= line && isWordHead(body) && (i < line || !timeTokens(body).length));
  return { ...mark, blocked, several: together.length > 1 };
}

/**
 * 날짜 글자 → { date, unclear }.
 * unclear: '' | 'relative'(내일) | 'weekday'(적힌 요일과 다름) | 'day-only'(달이 없음) | 'unreadable'(글은 있는데 못 읽음)
 */
export function readScheduleDate(hint, todayIso, previousIso = null) {
  const raw = String(hint || '').trim()
    // "1/9 토", "1/9토", "1/9 SAT" → "1/9 (토)"
    .replace(/(\d(?:\s*일)?)\s*([월화수목금토])$/, '$1 ($2)')
    .replace(/(\d(?:\s*일)?)\s*[([（]?\s*(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?\s*[)\]）]?$/i, (_, d, w) => `${d} (${WEEKDAYS[['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(w.toLowerCase())]})`);
  if (!raw) return { date: null, unclear: '' };
  const wd = raw.match(/[([（]\s*([일월화수목금토])\s*(?:요일)?\s*[)\]）]|([일월화수목금토])요일/);
  const weekday = wd ? wd[1] || wd[2] : '';
  const s = raw
    .replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3').replace(/^(\d{2})(\d{2})(\d{2})$/, '20$1-$2-$3')
    .replace(/[([（]\s*[일월화수목금토]\s*(?:요일)?\s*[)\]）]|[일월화수목금토]요일/g, ' ')
    .replace(/[[\]【】<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // "1/9 일정", "1/9 저녁 촬영" — 날짜 뒤에 숫자 없는 말만 있으면 날짜만 본다.
    .replace(/^(\d[\d\s./월년-]*\d\s*일?)\s+[^\d~]+$/, '$1');
  const checked = (date, unclear = '') => {
    if (!date) return { date: null, unclear: 'unreadable' };
    const real = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
    return { date, unclear: weekday && weekday !== real ? 'weekday' : unclear };
  };

  let m = s.match(/^(?:(\d{4})|'?(\d{2}))\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})\s*일?\.?$/);
  if (m) return checked(buildIso(m[1] ? Number(m[1]) : 2000 + Number(m[2]), Number(m[3]), Number(m[4])));
  m = s.match(/^(\d{1,2})\s*[/.월-]\s*(\d{1,2})\s*일?\.?$/) || s.match(/^(\d{2})(\d{2})$/);
  if (m) return checked(nearYear(Number(m[1]), Number(m[2]), todayIso));
  m = s.match(/^(\d{1,2})\s*일$/);
  if (m) {
    const only = dayOnly(Number(m[1]), previousIso, todayIso);
    return checked(only.date, only.unclear);
  }
  // "다음 날 새벽 1시" — 앞에 나온 날의 다음 날이다. 앞 날짜가 없으면 날짜는 모르는 것으로 둔다.
  if (NEXT_DATE_WORD.test(s)) return previousIso ? { date: addIsoDays(previousIso, 1), unclear: '' } : { date: null, unclear: '' };
  const day = { 오늘: 0, 금일: 0, 내일: 1, 명일: 1, 모레: 2, 내일모레: 2 }[s.replace(/\s+/g, '')];
  if (day !== undefined) return checked(addIsoDays(todayIso, day), 'relative');
  return { date: null, unclear: 'unreadable' };
}

const PM_WORD = /오후|저녁|(?:^|[^a-z])pm|\d\s*pm|p\.m/i;
const AM_WORD = /오전|아침|(?:^|[^a-z])am|\d\s*am|a\.m/i;
const NIGHT_WORD = /밤|야간/;
const DAWN_WORD = /새벽/;
const NOON_WORD = /낮|점심/;
const PART = '(?:오전|오후|아침|새벽|낮|점심|저녁|밤)';
const NEXT_DAY_WORD = /익일|다음\s*날|담날|이튿날/;
/** 날짜를 옮겨 적은 뒤에는 "다음 날"을 지운다. 남겨 두면 하루가 더 밀린다. */
export const dropNextDayWords = (text) => String(text || '').replace(/(?:그\s*)?(?:익일|다음\s*날|담날|이튿날)/g, ' ');
const HOUR_WORDS = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12 };
const HOUR = '시(?!\\s*간|청|립|민)';
const HALF = '반(?!포|장|찬|납|환|송|월|여|석|지|려|차)';
const SHORT_RANGE = new RegExp(`(${PART})?(\\s*)(?<![\\d:/.-])(\\d{1,2})\\s*[~∼～–-]\\s*(\\d{1,2})\\s*${HOUR}`, 'g');
/** 시각을 읽기 좋게 고른다: "두시 반" → "2시 반", "9~18시" → "9시~18시", "오후 2~6시" → "오후 2시~오후 6시". */
const digitHours = (text) => String(text || '')
  .replace(/(?<![\d:/.-])(0?[1-9]|1[0-2])([ \t]*[~∼～–-][ \t]*\d{1,2}(?::\d{2})?[ \t]*[ap]m)\b/gi, '$1:00$2')
  // 끝에 분만 적은 범위. 줄을 넘거나 뒤의 온전한 시각을 분으로 바꾸지 않는다.
  .replace(/(?<![\d:])(0?[1-9]|1[0-2]):([0-5]\d)[ \t]*[~∼～–-][ \t]*([0-5]\d)[ \t]*([ap]m)(?![a-z\d])/gi,
    (whole, h, a, b, part) => {
      // 시로도 쓸 수 있는 숫자는 분으로 고쳐 쓰지 않는다.
      return Number(b) > 24 && Number(b) > Number(a) ? `${h}:${a}${part}~${h}:${b}${part}` : whole;
    })
  .replace(/(?<!\d)([01]?\d|2[0-3])시[ \t]*[~∼～–-][ \t]*([0-5]?\d)분/g, '$1시~$1시 $2분')
  .replace(/(?<=^|[^가-힣]|오전|오후|아침|새벽|낮|점심|저녁|밤)(열한|열두|다섯|여섯|일곱|여덟|아홉|열|한|두|세|네)\s*시(?!\s*간|적|절|작|각|름)/g, (_, w) => `${HOUR_WORDS[w]}시`)
  .replace(SHORT_RANGE, (whole, part, gap, a, b) => (Number(a) > 24 || Number(b) > 24 ? whole
    : `${part || ''}${gap}${a}시~${part && Number(b) >= Number(a) ? `${part} ` : ''}${b}시`));

/** "9~18시", "오후 9시~새벽 2시", "10시부터 19시" → [처음, 끝]. 범위가 아니면 끝은 ''. */
export function splitTimeRange(hint) {
  const s = digitHours(hint).trim();
  const m = s.match(/^(.*?\d.*?)\s*(?:[~∼～–]|-(?!>)|부터)\s*(.*\d.*|자정|정오)$/);
  if (!m || !readScheduleTime(m[1]) || !readScheduleTime(m[2])) return [s, ''];
  if (hasDayPart(m[2])) return [m[1], m[2]];
  const hour = (t) => Number((t.match(/\d{1,2}/) || [0])[0]);
  // "오후 2시~6시"의 6시도 오후다. 거꾸로 작아지면("오후 9시~2시") 앞뒤를 맞춰 읽을 때 정한다.
  const ampm = m[1].match(/[ap]m$/i);
  const start = ampm && hour(m[1]) === 12 ? 0 : hour(m[1]);
  if (hour(m[2]) < start || hour(m[2]) >= 12) return [m[1], m[2]];
  // "02:00", "0200"은 24시간 표기다.
  if (ampm && /^[1-9]\d?(?:\s*[:시]|$)/.test(m[2]) && !NEXT_DAY_WORD.test(m[2])) return [m[1], m[2] + ampm[0]];
  const part = (m[1].match(new RegExp(PART)) || [''])[0];
  return [m[1], part ? `${part} ${m[2]}` : m[2]];
}

/** 오전, 저녁, 새벽처럼 하루 중 언제인지 알려 주는 말이 있는가. */
export function hasDayPart(text) {
  const s = String(text || '');
  return [PM_WORD, AM_WORD, NIGHT_WORD, DAWN_WORD, NOON_WORD, /정오|자정/].some((re) => re.test(s));
}

/**
 * 적힌 날의 자정을 넘긴 시각이라고 글이 말하는가.
 * "밤 12시", "밤 12:00", "저녁 12:30", "밤 1시", "자정", "24:00", "익일 1시"는 다음 날이다.
 * "새벽"은 아니다: "1/8 새벽 5시 픽업"은 1/8 이다. 저녁 뒤에 이어질 때만 다음 날로 본다(settleDayTimes).
 */
export function saysNextDay(text) {
  const s = digitHours(text);
  if (NEXT_DAY_WORD.test(s) || /자정|(?:^|\D)24\s*(?:시(?!\s*간)|:)/.test(s)) return true;
  return /밤|야간|저녁/.test(s) && !DAWN_WORD.test(s) && Boolean(readScheduleTime(s)) && readScheduleTime(s) < '06:00';
}

const CLOCK = new RegExp(`(\\d{1,2})\\s*(?::|${HOUR})\\s*(\\d{1,2})?\\s*분?\\s*(${HALF})?`);
/** 시각 글자 하나 → "HH:mm". 못 읽으면 ''. 지어내지 않는다. */
export function readScheduleTime(hint) {
  const s = digitHours(hint).trim();
  if (!s) return '';
  if (/정오/.test(s)) return '12:00';
  if (/자정/.test(s)) return '00:00';
  const m = s.match(CLOCK)
    || s.match(/^(\d{2})(\d{2})$/)
    || s.match(/^(?:[ap]\.?m\.?\s*)?(\d{1,2})\s*(?:[ap]\.?m\.?)?$/i);
  if (!m) return '';
  let h = Number(m[1]);
  const min = m[3] ? 30 : Number(m[2] || 0);
  if (h > 24 || min > 59) return '';
  if (h === 24) h = 0;
  else if (h <= 12) {
    if (AM_WORD.test(s) || DAWN_WORD.test(s)) h %= 12;
    else if (NOON_WORD.test(s)) h = h < 6 ? h + 12 : h;
    else if (NIGHT_WORD.test(s)) h = h === 12 ? 0 : h >= 6 ? h + 12 : h;
    else if (/저녁/.test(s) && h === 12) h = 0;
    else if (PM_WORD.test(s) && h < 12) h += 12;
  }
  return `${pad(h)}:${pad(min)}`;
}

const TIME_SOURCE = `(?:(?:오전|오후|아침|새벽|낮|점심|저녁|밤|정오|자정|am|pm)\\s*)?(?:\\d{1,2}\\s*:\\s*\\d{2}|\\d{1,2}\\s*${HOUR}(?:\\s*(?:\\d{1,2}\\s*분|${HALF}))?)(?!\\s*간)(?:\\s*[ap]m)?|정오|자정`;
// 9:00-11am처럼 분을 생략한 시각도 같은 토큰으로 검사한다. 500pm의 끝 두 자리는 제외한다.
const TIME_TOKEN = new RegExp(`${TIME_SOURCE}|(?<![\\d/.:])(?:[01]?\\d|2[0-4])[ \\t]*[ap]m(?![a-z\\d])`, 'gi');

/** 글에 적힌 시각 표현을 나온 순서대로 뽑는다. "3시간"은 시각이 아니다. */
export function timeTokens(text) {
  return (digitHours(text).match(TIME_TOKEN) || []).map((t) => t.trim());
}

export function writtenTimeRange(piece) {
  const source = digitHours(piece);
  const [a, b, more] = source.matchAll(TIME_TOKEN);
  if (!b || more || !/^\s*(?:[~∼～–-]|부터)\s*$/.test(source.slice(a.index + a[0].length, b.index))) return null;
  const range = splitTimeRange(source.slice(a.index, b.index + b[0].length));
  return range[1] ? range : null;
}

// 연결어로 이어 쓴 대기와 번지도 각 이름 곁에서 읽는다. 띄어쓰기와 괄호는 위치만 보존한다.
function splitNamedStops(part, names) {
  if (names.length < 2 || !(/[~∼～–-]|부터/.test(part) || isExactAddress(part))) return [part];
  const letters = [...part.matchAll(/[^\s()]/g)];
  const compact = s => s.replace(/[\s()]/g, '').toLowerCase();
  const text = compact(part), cuts = [0];
  let end = 0;
  for (const name of names.map(compact)) {
    const at = name ? text.indexOf(name, end) : -1;
    if (at < 0) continue;
    if (end) {
      const from = letters[end - 1].index + 1, to = letters[at].index;
      const gap = part.slice(from, to);
      const prefix = [...gap.matchAll(TIME_TOKEN)].find(t => /(?:후|뒤|하고|해서|다음|대기|픽업|도착|출발)\s*$/.test(gap.slice(0, t.index)));
      cuts.push(prefix ? from + prefix.index : to);
    }
    end = at + name.length;
  }
  return cuts.map((start, i) => part.slice(start, cuts[i + 1]));
}

// 괄호 속 명단과 한 범위의 두 시각은 나누지 않는다.
export function routePieces(line, names = []) {
  const pieces = [];
  const parts = digitHours(line).split(/(?:[-=]?>|→|[,，])(?![^()]*\))/);
  for (const part of parts.flatMap(p => splitNamedStops(p, names))) {
    let start = 0, end = 0;
    for (const token of part.matchAll(TIME_TOKEN)) {
      if (end && !/^\s*(?:[~∼～–-]|부터)\s*$/.test(part.slice(end, token.index))) {
        pieces.push(part.slice(start, token.index).trim());
        start = token.index;
      }
      end = token.index + token[0].length;
    }
    pieces.push(part.slice(start).trim());
  }
  return pieces.filter(Boolean);
}

// 그날 다른 정차나 시각이 없는 두 장소의 동선에만 범위를 나눠 준다.
export function pickupRouteRange(line, dayLines, stopCount) {
  if (stopCount !== 2 || dayLines.flatMap(timeTokens).length !== 2) return null;
  const pieces = routePieces(line);
  if (pieces.length !== 2 || !pieces[0].includes('픽업')) return null;
  return writtenTimeRange(pieces[0].split('픽업')[0]);
}

// 시각을 따로 적거나 두 장소에 나눠 붙여도 그날 원문의 범위를 모두 본다.
export function reviewTimeRanges(hint, lines) {
  const start = minutesOfDay(readScheduleTime(hint));
  const result = {};
  for (const line of lines) {
    const source = digitHours(line);
    const times = [...source.matchAll(TIME_TOKEN)];
    for (let i = 1; i < times.length; i++) {
      const a = times[i - 1], b = times[i];
      if (!/^\s*(?:[~∼～–-]|부터)\s*$/.test(source.slice(a.index + a[0].length, b.index))) continue;
      const conflict = [a[0], b[0]].some(t => {
        const hour = Number(t.match(/\d+/)?.[0]);
        return (hasDayPart(t) && (hour > 12 || hour === 0)) || (AM_WORD.test(t) && PM_WORD.test(t));
      });
      if (conflict) result.timeConflict = true;
      if (start === null || hasDayPart(a[0])) continue;
      const from = minutesOfDay(readScheduleTime(a[0]));
      const to = minutesOfDay(readScheduleTime(b[0]));
      if (from === null || from < 60 || from >= 780 || from % NOON !== start % NOON || to === null) continue;
      const am = from % NOON, pm = am + NOON;
      const ambiguous = hasDayPart(b[0]) ? to > pm || to <= EARLY
        : (to > pm || (to > from && to < NOON && !/^0/.test(b[0])));
      if (conflict || ambiguous) {
        result.startChoices = [clock(am), clock(pm)];
        result.timeUnclear = true;
      }
    }
  }
  return result;
}

export const minutesOfDay = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const NEXT_BEFORE = new RegExp(`(?:익일|다음\\s*날|담날|이튿날)(?:에)?\\s*(${TIME_SOURCE}|\\d{4})`, 'gi');
const NEXT_AFTER = new RegExp(`(${TIME_SOURCE})\\s*\\(?\\s*(?:익일|다음\\s*날|담날|이튿날)\\s*(?:\\)|$)`, 'gi');
/**
 * 이 시각에 "다음 날"이라는 말이 붙어 있는가. "(다음 날 귀국)", "18:00 드랍 (다음날 10시 재픽업)"처럼
 * 다른 말이나 다른 시각에 붙은 것은 이 시각과 상관없다.
 */
function nextDayAt(min, rawText) {
  const s = digitHours(rawText);
  return [...s.matchAll(NEXT_BEFORE), ...s.matchAll(NEXT_AFTER)].some((m) => {
    const at = minutesOfDay(readScheduleTime(m[1]));
    return at !== null && at % 720 === min % 720;
  });
}

/** "오전 9시에서 오후 9시로 변경", "(8시에서 변경)" — 바뀌기 전 시각을 지운다. */
const OLD_TIME = /(?:(?:오전|오후|아침|새벽|낮|점심|저녁|밤)\s*)?\d{1,2}\s*(?::\s*\d{2}|시(?:\s*\d{1,2}\s*분|\s*반)?)\s*(?:에서|→|->|=>)\s*(?=[^\n]*(?:변경|바뀌|바꿔|바꿨|수정|조정|미뤄|당겨))/g;
export const dropOldTimes = (text) => digitHours(text).replace(OLD_TIME, ' ');

/** 이 시각이 원문에 적혀 있는가. 날짜("1/9")나 주소의 숫자는 근거가 아니다. */
export function isTimeInText(time, text) {
  const at = minutesOfDay(time);
  if (at === null) return false;
  const s = digitHours(text);
  if (timeTokens(s).some((t) => minutesOfDay(readScheduleTime(t)) % 720 === at % 720)) return true;
  const [h, min] = [Math.floor(at / 60), at % 60];
  const hours = [h, h % 12 || 12, h ? h : 24].map((n) => `0?${n}`).join('|');
  const half = min === 30 ? '(?:\\s*반)' : '';
  return new RegExp(min
    ? `(?:^|\\D)(?:${hours})(?:${pad(min)}(?!\\d)${half ? `|${half}` : ''})`
    // "0900", "9~18시", "9-6시", "10 am", "pm 3"
    : `(?:^|[^\\d/.-])(?:(?:${hours})(?:00(?!\\d)|\\s*[ap]\\.?m|\\s*[~-]\\s*\\d{1,2}\\s*(?:시|:))|[ap]\\.?m\\.?\\s*(?:${hours})(?!\\d))`, 'i').test(s);
}

/** 오전인지 오후인지 글만 보고 하나로 정해지는 표현인가. "21시", "오후 9시", "09:00". */
const isClearTime = (token) => hasDayPart(token) || /^0\d/.test(token) || minutesOfDay(readScheduleTime(token)) >= 780;

/**
 * 원문에서 이 시각을 가리키는 표현을 찾아, 될 수 있는 시각(분)들을 준다. 때가 적혀 있으면 하나뿐이다.
 * context: 제목에 적힌 때("1/8 저녁 일정"). 줄에 오전, 오후가 없으면 이것으로 읽고 사람에게 묻는다.
 * nextDay: 날짜 칸에 "다음 날"이라고 적혀 있다.
 */
function timeChoices(hint, rawText, context, nextDay) {
  const time = readScheduleTime(hint);
  if (!time) return null;
  const at = minutesOfDay(time);
  const exactly = (t) => minutesOfDay(readScheduleTime(t));
  const current = dropOldTimes(rawText);
  const changed = current !== digitHours(rawText);
  const all = timeTokens(current);
  const near = all.filter((t) => exactly(t) % 720 === at % 720);
  // 같은 9시라도 AI 가 고른 쪽과 똑같은 표현이 먼저이고, 그다음이 하나로 정해지는 표현이다.
  // "9시에서 11시로 변경"인데 AI 가 바뀌기 전 것을 주었으면, 남은 시각이 바뀐 것이다.
  // "10:00~22:00"의 10:00 은 22:00 이 아니다. 똑같은 시각이 적혀 있으면 그것이 먼저다.
  const token = near.find((t) => isClearTime(t) && exactly(t) === at) || near.find((t) => exactly(t) === at) || near.find(isClearTime) || near[0]
    || (changed && all.length === 1 ? all[0] : '');
  const wrong = Boolean(token) && exactly(token) !== at && (exactly(token) % 720 !== at % 720 || (hasDayPart(hint) && isClearTime(token)));
  const source = token && (isClearTime(token) || wrong) ? token : hasDayPart(hint) ? String(hint) : token || String(hint);
  const next = Boolean(nextDay) || saysNextDay(source) || nextDayAt(exactly(source), rawText);
  // "9시 10분 전"은 8시 50분일 수도, 9시 10분보다 앞일 수도 있다.
  const before = /\d\s*(?:시|:)\s*\d{1,2}\s*분?\s*전(?![가-힣]*(?:화|철|체))/.test(String(rawText || ''));
  const literal = exactly(source);
  if (hasDayPart(source)) return { literal, choices: [literal], next, conflict: wrong || before };
  // 13시 이후나 "09:00"처럼 앞에 0 을 붙인 시각, 24시는 24시간으로 적은 것이다.
  const fixed = literal >= 720 || literal < 60 || /^0\d/.test(source) || saysNextDay(source);
  if (context && (!fixed || (literal >= 720 && literal < 780))) {
    // "밤 촬영" 아래 "12시", "3시"는 자정 뒤다. "저녁 일정" 아래 "5시"는 17시, "2시"는 새벽이다.
    const small = literal % 720;
    const late = (context === 'night' && small < EARLY) || (context === 'evening' && small < 240);
    if (late) return { literal: small, choices: [small], next: true, conflict: true };
    if (!fixed && !(context === 'am' && small < EARLY)) return { literal, choices: [context === 'am' ? literal : literal + 720], next, conflict: context !== 'am' || wrong || before };
  }
  // "10:00"처럼 쌍점으로 적은 아침 시각은 24시간으로 적은 것으로 본다. "10시"는 어느 쪽인지 모른다.
  const colon = /:/.test(token || String(hint)) && literal >= EARLY;
  return { literal, choices: fixed ? [literal] : [literal, literal + 720], next, conflict: wrong || before, colon };
}

const clock = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const EVENING = 1080;
const EARLY = 360;
const NOON = 720;
const DAY = 1440;
/** 한 예약의 가장 긴 시간(15시간). 이보다 길면 이어진 운행으로 보지 않는다. */
const LONGEST = 900;

/**
 * 하루치 장소들의 시각을 한꺼번에 정한다. "9시, 1시, 5시"처럼 때가 없으면 앞에서 뒤로 이어지는 쪽(09, 13, 17시)을
 * 고르고 unclear 로 표시한다. 어떻게 읽어도 이어지지 않으면(순서가 뒤섞인 글) 적힌 그대로 둔다.
 * 새벽 시각은 낮이나 저녁 뒤에 이어질 때만 다음 날이다. 첫 줄의 "새벽 5시"는 그날 새벽이다.
 * wrapped: 다음 날이라는 말이 글에 없는데 자정을 넘긴 것으로 이어 읽었다. far: 저녁이 아니라 낮에서 넘어갔다.
 * @param {Array<{hint: string, rawText: string, context?: string, nextDay?: boolean}>} items
 * @returns {Array<{time: string, unclear: boolean, nextDay: boolean, wrapped: boolean, far: boolean}>}
 */
export function settleDayTimes(items) {
  const read = items.map((item) => timeChoices(item.hint, item.rawText, item.context, item.nextDay));
  let previous = -1;
  let start = -1;
  let runs = true;
  const far = [];
  const picked = read.map((r, i) => {
    if (!r || !runs) return null;
    let pick = r.next ? r.choices[0] + DAY : r.choices.find((c) => c >= previous);
    if (pick === undefined) {
      const late = (c) => previous >= DAY || (c <= EARLY && (previous >= EVENING || (previous >= NOON && c + DAY - start <= LONGEST)));
      pick = r.choices.filter(late).map((c) => c + DAY).find((c) => c >= previous);
      far[i] = previous < EVENING;
    }
    if (pick === undefined || pick < previous) { runs = false; return null; }
    if (start < 0) start = pick;
    previous = pick;
    return pick;
  });
  const known = read.map((r, i) => ({ r, min: picked[i] })).filter(({ r }) => r);
  // 첫 시각들에 오전, 오후가 없고 통째로 열두 시간 뒤로 옮겨도 뒤 시각과 이어지면 어느 쪽인지 모른다.
  // "7시 픽업, 10시 도착"이나 "10시 픽업, 밤 12시 드랍"(14시간일 수도 2시간일 수도)이 그렇다.
  const fixedAt = known.findIndex(({ r }) => r.choices.length === 1);
  const loose = fixedAt < 0 ? known : known.slice(0, fixedAt);
  // 같은 날에 "18:00", "21시"가 있으면 24시간으로 적은 글이다. 앞의 "10:00"은 오전이다.
  const by24 = items.some((item) => !hasDayPart(item.hint) && minutesOfDay(readScheduleTime(item.hint)) >= 780);
  const limit = fixedAt < 0 ? DAY : known[fixedAt].min - 59;
  const floating = runs && !by24 && !loose.every(({ r }) => r.colon) && loose.length > 0 && loose[loose.length - 1].min + NOON < limit;
  // 하루 내내 때가 없고 첫 시각이 1시에서 5시면 새벽보다 낮일 때가 많다. 낮으로 두고 묻는다.
  const shift = floating && fixedAt < 0 && loose[0].min < EARLY ? NOON : 0;
  return read.map((r, i) => {
    if (!r) return { time: '', unclear: false, nextDay: false, wrapped: false, far: false };
    const min = runs ? picked[i] + shift : r.choices.length === 1 ? r.choices[0] : r.literal;
    const nextDay = runs ? min >= DAY : r.next;
    return {
      time: clock(min),
      unclear: r.conflict || (floating && loose.some((k) => k.r === r)) || (r.choices.length > 1 && (min % DAY !== r.literal || r.literal < EARLY)),
      nextDay,
      wrapped: nextDay && !r.next,
      far: Boolean(far[i]),
    };
  });
}

/** 이 줄 위의 제목에 적힌 때. "1/8 저녁 일정" 아래 "일곱 시"는 저녁 7시일 수 있다. 시각이 적힌 줄은 제목이 아니다. */
export function dayPartAbove(rawText, text, marks = [], day = null, nth = 0) {
  const piece = squash(rawText);
  const lines = String(text || '').split(/\n/);
  const hits = piece ? lines.map((line, i) => (squash(line).includes(piece) ? i : -1)).filter((i) => i >= 0) : [];
  // 같은 줄이 이틀에 다 있으면 그날 아래에 있는 것을 본다. 첫날의 "오전 일정"을 둘째 날에 쓰지 않는다.
  const dayOf = (i) => marks.filter((mark) => mark.line <= i).pop()?.iso || null;
  const mine = hits.filter((i) => day && dayOf(i) === day);
  const at = mine.length ? mine[Math.min(nth, mine.length - 1)] : hits.length ? hits[Math.min(nth, hits.length - 1)] : -1;
  for (let i = at; i >= 0; i--) {
    const dated = marks.some((mark) => mark.line === i);
    if (i < at && timeTokens(lines[i]).length === 0) {
      const m = lines[i].match(/(오전|아침|새벽|오후|저녁|야간|밤)\s*(?:일정|스케줄|스케쥴|촬영|행사|운행|이동|타임)/)
        || (dated && lines[i].match(/(오전|아침|새벽|오후|저녁|야간|밤)\s*$/));
      if (m) return { 오전: 'am', 아침: 'am', 새벽: 'am', 오후: 'pm', 저녁: 'evening' }[m[1]] || 'night';
    }
    // 날짜 줄을 지나면 다른 날의 제목이다.
    if (dated) break;
  }
  return '';
}

const LATIN_AIRPORT = /(?:^|[^a-z0-9])(?:airport|icn|gmp|t[12]|terminal)(?![a-z0-9])/i;

/** 공항인가. 영어 약자는 낱말일 때만 본다("PICNIC" 안의 icn 은 공항이 아니다). */
export function isAirportText(...parts) {
  const hay = parts.filter(Boolean).join(' ').toLowerCase();
  return hay.includes('공항') || LATIN_AIRPORT.test(hay);
}

/** 카톡 줄임말을 검색되는 이름으로. */
export function expandPlaceShorthand(name) {
  return String(name || '').trim()
    .replace(/^인공(?=\s|t[12]|$)/i, '인천공항')
    .replace(/^김공(?=\s|t[12]|$)/i, '김포공항')
    .replace(/^인천\s*(?=t[12]$)/i, '인천공항 ');
}

const BARE_PLACE = /^(?:집|자택|본가|귀가|회사|사무실|샵|헤메샵|미용실|스튜디오|촬영장|세트장|현장|숙소|호텔|식당|카페|병원|행사장|로케이션|장소|근처|점심|저녁|식사)$/;
const PERSON_TITLE = /(?:님|씨|실장|이사|대표|팀장|매니저|감독|작가|배우|모델|스탭|스태프)$/;

/** 이름만 있고 어디인지는 없는 곳. 검색하면 엉뚱한 가게가 나오므로 사람에게 묻는다. */
export function lacksWhere(name, kind) {
  const s = String(name || '').replace(/\s+/g, '').replace(/(?:픽업|드랍|드롭|도착|출발)$/, '');
  if (!s) return true;
  return kind === 'person' || BARE_PLACE.test(s) || PERSON_TITLE.test(s);
}

// 도로명·번지 뒤에 직접 적은 동과 출입문도 주소의 일부다.
export const ADDRESS_DETAIL = /(?:\d+|[A-Z가나다라마바사아자차카타파하])\s*동|(?:제\s*)?(?:\d+|[A-Z])\s*번?\s*(?:출입구|입구|출구|게이트|문)|(?:게이트|gate)\s*(?:\d+|[A-Z])|[정후동서남북쪽옆]문|[동서남북]쪽\s*(?:출입구|입구)/i;

const ADDRESS_NUMBER = /[가-힣0-9·.]+(?:로|길|동|리|가|면|읍)\s*(?:산\s*)?\d+(?:-\d+)?(?!\d|번?길|시|분|:)/;
const ADDRESS_TAIL = new RegExp('^(?:[ ,]*(?:' + ADDRESS_DETAIL.source + '|\\d+\\s*(?:층|호|F)|본관|별관|신관)){0,4}', 'i');

// AI가 같은 줄의 주소를 생략하거나 구·번지를 줄인 경우에도 원문을 먼저 대조한다.
export function writtenAddress(line) {
  const source = line.replace(/로\s+(\d+번?길)/g, '로$1');
  const core = source.match(ADDRESS_NUMBER);
  if (!core) return '';
  const tail = source.slice(core.index + core[0].length);
  const detail = tail.match(ADDRESS_TAIL)[0];
  if (ADDRESS_NUMBER.test(tail.slice(detail.length))) return '';
  const area = source.slice(0, core.index).match(/(?:^|[\s(])((?:(?:[가-힣]{2}|[가-힣]{1,6}[시군구도읍면동])\s+){1,4})$/);
  return (area?.[1] || '') + core[0] + detail;
}

// 같은 도로명·번지라도 양쪽에 적힌 행정구역이 다르면 다른 곳이다.
function addressParts(text) {
  const address = String(text || '').replace(/로\s+(\d+번?길)/g, '로$1');
  const core = address.match(ADDRESS_NUMBER);
  if (!core) return null;
  const parts = { number: core[0].replace(/\s+/g, '') };
  for (const [detail] of address.slice(core.index + core[0].length).matchAll(new RegExp(ADDRESS_DETAIL, 'gi'))) {
    parts[detail.endsWith('동') ? 'building' : 'gate'] = detail.replace(/\s/g, '').toLowerCase();
  }
  for (const token of address.slice(0, core.index).split(/[\s,(]+/)) {
    const area = token.match(/^([가-힣]+?)(?:특별자치|특별|광역)?([시군구도읍면동])$/);
    if (area) {
      if (area[2] === '구' && parts.구) parts.region = parts.구 + '구';
      parts[area[2]] = area[1];
    } else if (/^[가-힣]{2}$/.test(token)) parts.region = token;
  }
  return parts;
}

// 같은 번지로 좌표를 재사용해도 원문에 없는 동·층·건물명 등은 확인한다.
export function addressWriting(address) {
  return address.replace(/^(?:(?:서울|인천|부산|대구|대전|광주|울산|세종|경기|강원|충[남북]|전[남북]|경[남북]|제주|[가-힣]{1,8}[시군구도])\s+)+/, '').replace(/\s/g, '');
}

export function sameAddress(written, saved) {
  const a = addressParts(written), b = addressParts(saved);
  if (!a || !b) return false;
  const region = p => p.region || p.도 || p.시;
  if (region(a) && region(b) && region(a) !== region(b) && !(a.시 && a.시 === b.시)) return false;
  return Object.keys(a).every(key => !b[key] || a[key] === b[key]);
}

/** 건물 번호까지 적힌 주소인가. "강남", "인천 강화군 불은면"은 넓은 곳이다. */
export function isExactAddress(text) {
  return /(?:로|길)\s*\d|(?:동|리|가|면|읍)\s*(?:산\s*)?\d|\d+\s*번지|\d+-\d+/.test(String(text || ''));
}

export const squash = (s) => String(s || '').toLowerCase().replace(/[\s.,·()[\]~\-–→>/]+/g, '');

/** AI 가 준 말이 원문에 있는가 (띄어쓰기와 부호는 무시, 낱말 단위). */
export function isInText(words, text) {
  const hay = squash(text);
  const list = String(words || '').split(/\s+/).map(squash).filter(Boolean);
  return list.length > 0 && list.every((w) => hay.includes(w));
}

const CANCEL_WORD = /취소|캔슬|cancel/i;
/**
 * 원문에 적힌 시각 가운데 어느 장소에도 들어가지 않은 것. AI 가 줄을 빠뜨렸는지 보는 데 쓴다.
 * compact: 이 글은 "0900"처럼 적는다. 그때만 네 자리 숫자도 시각으로 본다.
 */
export function unusedTimes(text, usedTimes, { compact = false } = {}) {
  const used = usedTimes.map(minutesOfDay).filter((n) => n !== null);
  const left = [];
  const current = dropOldTimes(text);
  const four = compact ? (current.match(/(?<![\d-])(?:[01]\d|2[0-3])[0-5][05](?![\d-])/g) || []) : [];
  for (const token of [...timeTokens(current), ...four]) {
    const at = minutesOfDay(readScheduleTime(token));
    // "25:00", "26시"는 새벽 1시, 2시라는 뜻일 때가 많다. 짐작하지 않고 묻는다.
    if (at === null && /^2[5-9]\D/.test(token) && !left.includes(token)) left.push(token);
    // 오전, 오후가 적힌 시각은 그대로 견준다. "오전 9시"와 21:00 은 다른 시각이다.
    const seen = hasDayPart(token) || at > 720 ? used.includes(at) : used.some((n) => n % 720 === at % 720);
    if (at !== null && !seen && !left.includes(token)) left.push(token);
  }
  // 10:00 과 22:00 이 다 적혀 있는데 하나만 쓰였으면, 남은 하나가 빠진 것이다.
  const all = [...timeTokens(current), ...four];
  for (const token of all) {
    const at = minutesOfDay(readScheduleTime(token));
    const twin = all.some((t) => minutesOfDay(readScheduleTime(t)) === (at + 720) % 1440);
    if (twin && !used.includes(at) && !left.includes(token)) left.push(token);
  }
  return left.slice(0, 5);
}

/**
 * 원문과 읽은 결과를 날마다 견준다. 이틀 모두 18시가 있는데 둘째 날 것만 빠지면 전체로 견줘서는 모른다.
 * @param {Array<{day: string|null, times: string[]}>} used 날마다 쓰인 시각
 * @returns {{times: string[], dates: string[]}} 빠진 시각과, 장소가 하나도 없는 날짜(글에 적힌 그대로)
 */
export function findLeftovers(text, marks, used, { extra = [], coveredDates = [], compact = false, lineDays = [] } = {}) {
  const all = String(text || '');
  const days = new Set(used.map((u) => u.day).filter(Boolean));
  const everything = [...used.flatMap((u) => u.times), ...extra];
  const heads = marks.filter((m) => m.head || days.has(m.iso));
  // 날짜로 남긴 네 자리 제목을 이 날의 빠진 시각으로 다시 세지 않는다.
  const section = (i) => all.slice(heads[i].index + (/^\d{4}$/.test(heads[i].token) ? 4 : 0), heads[i + 1]?.index);
  const dates = [];
  heads.forEach((mark, i) => {
    if (days.has(mark.iso) || dates.some((d) => d.iso === mark.iso)) return;
    // 자정을 넘긴 도착이나 항공편으로 이미 들어간 날이라도, 그 날짜 아래에 안 쓴 시각이 있으면 빠진 일정이 있는 것이다.
    if (coveredDates.includes(mark.iso) && !unusedTimes(section(i), everything, { compact }).length) return;
    dates.push(mark);
  });
  const lost = dates.slice(0, 5).map((d) => d.token);
  const repeated = heads.some((m) => lineDays[m.line]?.length > 1);
  if (!days.size || (!repeated && new Set(heads.map((m) => m.iso)).size < 2)) return { times: unusedTimes(all, everything, { compact }), dates: lost };
  const times = unusedTimes(all.slice(0, heads[0].index), everything, { compact });
  heads.forEach((mark, i) => {
    if (!days.has(mark.iso)) return;
    // 반복 일정은 findSignals에서 날짜별로 빠진 줄을 알린다. 여기 넣으면 모든 날에 뜬다.
    if (lineDays[mark.line]?.length > 1) return;
    const mine = used.filter((u) => u.day === mark.iso || !u.day).flatMap((u) => u.times);
    times.push(...unusedTimes(section(i), [...mine, ...extra], { compact }));
  });
  return { times: [...new Set(times)].slice(0, 5), dates: lost };
}

/** 이 조각이 들어 있는 원문 줄. AI 는 "→ 취소됐어요"를 빼고 조각을 주기도 한다. */
export function sourceLineOf(rawText, text) {
  const piece = squash(rawText);
  if (!piece) return '';
  return String(text || '').split(/\n/).find((line) => squash(line).includes(piece)) || '';
}
export const saysCancelled = (text) => CANCEL_WORD.test(String(text || ''));
/** 한 줄에 장소가 여럿일 때, 이 조각이 든 마디에 취소라는 말이 있는가. 마디를 못 가리면 그 줄에 있는지로 본다. */
export function cancelledInLine(rawText, line) {
  if (!saysCancelled(line)) return false;
  const piece = squash(rawText);
  const parts = String(line).split(/[,，/]|→|->|=>/);
  const at = parts.findIndex((one) => piece && squash(one).includes(piece));
  const part = parts[at];
  // "14:00 코엑스 픽업 → 취소시켰어요"
  if (at >= 0 && /^\s*(?:취소|캔슬|cancel)/i.test(parts[at + 1] || '')) return true;
  return part === undefined || saysCancelled(part);
}

/**
 * 같은 곳에 도착했다가 다시 떠나는 두 줄을 한 장소로 묶는다 (도착 11:00, 재출발 16:00).
 * 나눠 두면 경유 5곳 한도를 헛되이 쓰고, 화면에 같은 곳이 두 번 나온다.
 */
export function joinSamePlace(stops) {
  const out = [];
  const bare = (label) => squash(label).replace(/(?:픽업|드랍|드롭|도착|출발|재출발)$/, '');
  for (const stop of stops) {
    const last = out[out.length - 1];
    // 두 번 다 태우는 곳이면 사람이 둘이다(동문 9시, 서문 9시 반). 이름이 다르거나 첫 장소인 때도 나눠 둔다:
    // 첫 장소는 출발 시각 하나만 남아 뒤 시각이 사라진다.
    const first = last && out.filter((s) => s.dayKey === stop.dayKey).length === 1;
    const twoPickups = last && (last.action === 'pickup' || last.picksUp) && stop.action === 'pickup';
    // 취소됐을지 모르는 줄은 따로 둔다. 묶으면 확인할 것이 사라지고 그 시각만 남는다.
    const maybeCancelled = last && (last.cancelWord || stop.cancelWord);
    const same = last && !first && !twoPickups && !maybeCancelled && !stop.people?.length && bare(last.label) === bare(stop.label)
      && last.dayKey === stop.dayKey && last.geocodeOk && stop.geocodeOk
      && last.lat === stop.lat && last.lng === stop.lng && squash(last.address) === squash(stop.address);
    const leave = stop.leaveTime || stop.timeHint;
    // 뒤 시각이 앞 시각보다 이르면 기다린 것이 아니라 순서가 뒤섞인 글이다. 묶지 않는다.
    const [came, left] = [minutesOfDay(last?.timeHint), minutesOfDay(leave)];
    if (!same || (came !== null && left !== null && left + (stop.nextDay ? 1440 : 0) < came + (last.nextDay ? 1440 : 0))) { out.push(stop); continue; }
    out[out.length - 1] = {
      ...last,
      timeHint: last.timeHint || (leave ? '' : stop.timeHint),
      leaveTime: leave && leave !== last.timeHint ? leave : last.leaveTime,
      leaveNextDay: leave && leave !== last.timeHint ? stop.nextDay : last.leaveNextDay,
      timeUnclear: last.timeUnclear || stop.timeUnclear,
      ...(stop.writtenAddress && { writtenAddress: stop.writtenAddress }),
      notInText: last.notInText || stop.notInText,
      overnight: last.overnight || stop.overnight,
      picksUp: stop.action === 'pickup',
      sourceLines: [...new Set([...(last.sourceLines || []), ...(stop.sourceLines || [])])],
    };
  }
  return out;
}
