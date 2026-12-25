/**
 * 운행하는 날의 도구 (2026-12-25): 미리 알림(전날 저녁 8시, 2시간 전)과 상황 단추(출발, 도착, 태움, 끝).
 * 우리 예약의 배차(driver-offer.js)와 사장님 배차(partner-dispatch.js)가 같이 쓴다. 위치는 묻지도 적지도 않는다 — 기사님이 누른 때만 적는다.
 */
import { dispatchArea } from './dispatch-area.js';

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
 * 길찾기 칸에 미리 적어 둘 말. 기사님이 그 칸을 보고 고친 뒤 누를 때만 지도 앱으로 넘어간다. 확실히 알아본 것만 적고, 모르면 '' 로 비워 둔다.
 *   1) 시, 군, 구(표에 있는 이름) 뒤에 이어진 도로명과 번호 — "서울 중구 퇴계로 77". 그 사이의 읍, 면, 동은 표에 없어 빼고 적는다
 *   2) 호텔 이름 한 낱말(지역은 우리 표의 이름을 붙인다), 또는 역, 공항, 터미널만 적은 글 — "강릉 가짜호텔", "서울역 1번 출구"
 * 지번은 적지 않는다: "정자동 703"이 땅 번호인지 집 호수인지 글만 보고는 알 수 없다.
 */
const PROVINCE = /^(?:경기|강원|충북|충남|전북|전남|경북|경남|충청[남북]|전라[남북]|경상[남북])(?:특별자치)?도?$/;
const METRO_GUN = /^(?:기장|달성|울주|강화|옹진|군위)군$/;
const CITY_GU = /^(?:장안|권선|팔달|영통|수정|중원|분당|만안|동안|상록|단원|덕양|일산동|일산서|처인|기흥|수지|원미|소사|오정|상당|서원|흥덕|청원|동남|서북|완산|덕진|남|북|의창|성산|마산합포|마산회원|진해)구$/;
const TAIL = /(?:특별자치시|특별자치도|특별시|광역시|시|군|도)$/;
/** 표에 있는 시, 군, 도 이름인가 */
function isRegion(word) {
  if (PROVINCE.test(word) || METRO_GUN.test(word)) return true;
  const area = /^[가-힣]{2,8}$/.test(word) ? dispatchArea(word).split(' ').pop() : '';
  return !!area && (word === area || word.replace(TAIL, '') === area);
}
/** 앞의 시에 있는 구인가. "김진구" 같은 이름은 표에 없다 */
function isGu(word, city) {
  if (CITY_GU.test(word)) return true;
  const [, area = ''] = /^[가-힣]{1,5}구$/.test(word) ? dispatchArea(`${city.replace(TAIL, '')} ${word}`).split(' ') : [];
  return area === word || area === word.slice(0, -1);
}
/** 낱말들이 모두 "경기 수원시 팔달구 (읍면동)" 꼴이면 아는 이름만, 아니면 null */
function regionsOf(words) {
  const known = words.filter((word, n) => isRegion(word) || (n > 0 && isRegion(words[n - 1]) && isGu(word, words[n - 1])));
  const rest = words.slice(known.length);
  return known.length && known.every((word, n) => word === words[n]) && rest.length <= 2 && rest.every((word) => /^[가-힣]{1,5}\d?[읍면동리가]$/.test(word)) ? known : null;
}
const STREET = /(?<=[\s,])(?!\S*(?:비밀|번호|비번|암호|현관|출입|도어))(?:\d[·.]\d+)?[가-힣][가-힣\d·.]*(?:(?<!으)로|길)\s?\d+(?:-\d+)?(?:번?길\s?\d+(?:-\d+)?)?(?=[\s,(]|$)(?!\s*(?:호|동|층))/g;
const HOTEL = /(?<=^|[\s,])[가-힣A-Za-z&]{1,15}(?:호텔|리조트)(?=[\s,(]|$)/;
const STOP = /^(?:(\S+) )?((?:[가-힣]{1,8}(?:(?<![구지영])역|\d가역|터미널)|(?:인천|김포|김해|제주|[가-힣]{2})(?:국제)?공항))(?: ?((?:제 ?)?[12] ?(?:여객 ?)?터미널|T[12]|\d{1,2}번 ?출구))?(?: (?:앞|입구|정문|로비|도착장|출발장|\d층|(?:\d층 )?(?:도착장|출발장)))?$/i;
const GUEST = /님|고객|손님/;
export function mapQuery(address) {
  const text = String(address || '').normalize('NFKC').split('\n')[0].replace(/\s+/g, ' ').trim();
  for (const found of text.matchAll(STREET)) {
    const words = /(?:[가-힣]+\d?가?[\s,]+)*$/.exec(text.slice(0, found.index))[0].split(/[\s,]+/).filter(Boolean);
    for (let from = 0; from < words.length; from += 1) {
      const known = regionsOf(words.slice(from));
      if (known) return [...known, found[0]].join(' ').slice(0, 80);
    }
  }
  const stop = STOP.exec(text);
  const near = stop && stop[1] && isRegion(stop[1]) ? stop[1] : ''; // "속초 고속버스터미널"
  if (stop && !GUEST.test(stop[2]) && (!stop[1] || near || /^\d호선$|님$/.test(stop[1]))) return [near, stop[2], stop[3]].filter(Boolean).join(' ');
  const [hotel] = HOTEL.exec(text) || [];
  if (!hotel || GUEST.test(hotel)) return '';
  const area = dispatchArea(text);
  return area && !area.includes('공항') ? `${area} ${hotel}` : hotel;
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
