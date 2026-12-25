/**
 * 운행하는 날의 도구 (2026-12-25): 미리 알림(전날 저녁 8시, 2시간 전)과 상황 단추(출발, 도착, 태움, 끝).
 * 우리 예약의 배차(driver-offer.js)와 사장님 배차(partner-dispatch.js)가 같이 쓴다. 위치는 묻지도 적지도 않는다 — 기사님이 누른 때만 적는다.
 */
const HOUR = 3_600_000;
const DAY_MS = 24 * HOUR;
/** 다음에 볼 때를 이보다 멀리 두지 않는다 — 그 사이 예약 날짜가 바뀌었을 수 있다. */
const LOOK_AGAIN_MS = HOUR;

/** 누르는 차례. 건너뛸 수는 있어도 거꾸로 갈 수는 없다. */
export const RIDE_STEPS = ['go', 'here', 'aboard', 'done'];
const STEP_NEWS = { go: '출발했어요', here: '타는 곳에 도착했어요', aboard: '손님을 태웠어요', done: '운행을 끝냈어요' };

/** 첫날의 시각. 시간을 모르면(공연 뒤 귀가 포함) null */
export const rideStartMs = ({ date, time, afterShow }) => (date && !afterShow && /^\d{2}:\d{2}$/.test(time) ? Date.parse(`${date}T${time}:00+09:00`) : null);
const dayStartMs = (date) => Date.parse(`${date}T00:00:00+09:00`);

/** 상황 단추를 누를 수 있는 때: 시작 6시간 전부터 마지막 날 끝까지. 시간을 모르면 그날 0시부터. */
export function stepsOpen(summary, nowMs) {
  if (!summary.date) return false;
  const start = rideStartMs(summary);
  return nowMs >= (start === null ? dayStartMs(summary.date) : start - 6 * HOUR) && nowMs < dayStartMs(summary.lastDay || summary.date) + DAY_MS;
}

/** 누른 단추를 적은 새 기록. 이미 눌렀거나 앞 차례면 null */
export function takeStep(steps, step, nowMs) {
  const at = RIDE_STEPS.indexOf(step);
  if (at < 0 || RIDE_STEPS.slice(at).some((later) => (steps || {})[later])) return null;
  return { ...(steps || {}), [step]: nowMs };
}
export const stepNews = (step) => STEP_NEWS[step];

/**
 * 지금 보낼 미리 알림과 다음에 볼 때.
 * @param {{ summary: object, acceptedAtMs: number, sent?: string[], nowMs: number }} args   sent = 이미 보낸 것(날짜와 시간이 바뀌면 다시 보낸다)
 * @returns {{ due: '' | 'eve' | 'soon', key: string, nextAtMs: number | null }}   nextAtMs null = 더 볼 것이 없다
 */
export function rideReminder({ summary, acceptedAtMs, sent = [], nowMs }) {
  if (!summary.date) return { due: '', key: '', nextAtMs: null };
  const start = rideStartMs(summary);
  const eveAt = dayStartMs(summary.date) - 4 * HOUR;
  const windows = [
    { what: 'eve', from: eveAt, to: eveAt + 3 * HOUR },
    ...(start === null ? [] : [{ what: 'soon', from: start - 2 * HOUR, to: start - HOUR / 2 }]),
  ].map((one) => ({ ...one, key: `${one.what}:${summary.date} ${summary.time}` }));
  // 수락할 때 이미 시작된 창은 방금 보고 수락한 것이라 다시 알리지 않는다
  const left = windows.filter((one) => one.from > acceptedAtMs && one.to > nowMs && !sent.includes(one.key));
  const now = left.find((one) => one.from <= nowMs);
  const next = left.find((one) => one !== now);
  // 날짜가 앞당겨질 수 있어 운행이 끝날 때까지는 가끔 다시 본다
  const over = nowMs >= dayStartMs(summary.date) + DAY_MS;
  return { due: now ? now.what : '', key: now ? now.key : '', nextAtMs: over ? null : Math.min(next ? next.from : Infinity, nowMs + LOOK_AGAIN_MS) };
}

/**
 * 지도에 넘길 주소. 집 호수와 공동현관 번호는 지도 회사로 보내지 않는다. 지울 것을 고르지 않고, 넘겨도 되는 것만 고른다.
 *   1) 도로명이나 지번이 있으면 그것과 바로 앞의 시, 구, 동만.
 *   2) 없으면 맨 앞에서 숫자나 출입 정보가 처음 나오기 전까지(호텔이나 역 이름). 숫자는 "2번 출구", "제2터미널", "종로3가"처럼 곳 이름에 붙는 것만.
 * 남는 것이 없으면 '' 이고 화면은 길찾기를 보이지 않는다. 주소는 기사님 화면에 그대로 있다.
 */
const PLACE = '(?:(?:[가-힣]{1,8}(?:특별자치시|특별자치도|특별시|광역시|시|도|군|구|읍|면|동|리)|서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)[\\s,]+)';
const ROAD = '(?<![가-힣\\d·.])(?:\\d[·.]\\d+)?[가-힣][가-힣\\d·.]*(?:(?<!으|바|위|뒤|옆|서|따|아래|쪽)로|길)\\s?\\d+(?:-\\d+)?(?:번?길\\s?\\d+(?:-\\d+)?)?';
const LOT = '(?:(?<![가-힣\\d])[가-힣]{2,}[동리]|[가-힣]+\\d가|(?<=[가-힣][시군구]\\s)(?![가나다라마바사]동)[가-힣]동)\\s?\\d+(?:-\\d+)?(?:번지)?';
const STREET = new RegExp(`${PLACE}*(?:${ROAD}|${LOT})(?=[\\s,]|$)`);
const NAMED = /^(?:[^\d,#*]|제?\s?\d\s?(?:여객\s?)?터미널|(?<!\d)\d{1,2}(?:번\s?출구|호선)|(?<=[가-힣])\d가(?=역|[\s,]|$))*/;
const ENTRY = /\s*(?:[A-Za-z가나다라마바사]동(?![가-힣])|지하(?!철|상가)|공동|현관|출입|도어|비밀번호|비번|암호|열쇠|\b(?:room|rm|apt|apartment|unit|suite|floor|door|code|password|pin|key)\b).*$/i;
export function mapQuery(address) {
  const text = String(address || '').normalize('NFKC').split('\n')[0].replace(/[([{][^)\]}]*[)\]}]?/g, ' ').replace(/\s+/g, ' ').trim();
  const street = STREET.exec(text);
  if (street) return street[0].slice(0, 80);
  // 숫자가 붙은 낱말은 앞의 글자까지 버린다("B302"의 B, "제3"의 제)
  const named = NAMED.exec(text)[0]; const cut = named.length < text.length && /\d/.test(text[named.length]) ? named.replace(/\S+$/, '') : named;
  return cut.replace(ENTRY, '').replace(/[\s,]+$/, '').slice(0, 80);
}

const clock = (time) => { const [h, m] = time.split(':').map(Number); return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`; };
/** 잠금 화면에 뜨는 글. 지역까지만 적는다. 새벽 운행의 2시간 전은 아직 전날이라 "오늘"이라고 하지 않는다. */
export function reminderText(due, { date, time, afterShow, from, to }, nowMs) {
  const when = afterShow ? '공연이 끝난 뒤' : /^\d{2}:\d{2}$/.test(time) ? clock(time) : '';
  return {
    title: due === 'eve' ? '내일 운행이 있어요' : '2시간 안에 운행이에요',
    body: [[nowMs < dayStartMs(date) ? `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일` : '오늘', when].filter(Boolean).join(' '), from && to ? `${from}에서 ${to}까지` : from || to].filter(Boolean).join('\n'),
  };
}
