/**
 * 배차 글에 붙는 "가는 곳마다 알아 둘 것" (2026-12-23).
 *
 * 한 예약이 들르는 곳을 찾아 우리 표(stop-notes-data.js)의 글자를 붙인다. 표의 글자만 나간다: 손님이 쓴 글이나 예약마다의 메모는 안내에 들어가지 않는다.
 * - 찾는 법: 투어 이름, 상품 코드, 그리고 손님이 고른 장소 이름이 표의 이름과 **똑같을 때만**. 적은 글(요청, 메모)에서 짐작하지 않는다.
 * - 손님이 고른 곳의 안내는 수락한 기사에게만 간다. 수락 전 글에는 투어로 정해진 곳만 나온다.
 * - 덤이다. 배차 때 새로 읽는 것이 없어 배차를 막거나 늦추지 않는다. 모르는 곳이면 아무것도 안 붙는다.
 * - 정한 동작(2026-12-23): 쉬는 요일은 글로만 보인다. 가는 날짜와 견주지 않고, 쉬는 날이어도 배차를 막거나 되묻지 않는다.
 * 읽는 곳: dispatch-helpers.js(배차 글), telegram-webhook-driver.js(수락 뒤), driver-offer.js(기사님 링크 화면, 수락 뒤).
 */
import { seoulCitySchedule } from './seoul-city-schedule.js';
import { STOP_NOTES } from './stop-notes-data.js';
import { productCode } from './booking-details.js';
import { bookedSwap, tripDayCheck } from './closed-days.js';
import { STOP_REGION_UNKNOWN } from './dispatch-area.js';

/** 수락 뒤 글에 적는 칸 [열쇠, 머리]. 이 순서로 보인다. */
const NOTE_FIELDS = Object.freeze([['check', '먼저 확인'], ['parking', '주차'], ['vanWhy', '큰 차'], ['dropoff', '내려 줄 곳'], ['closed', '쉬는 날·시간'], ['works', '공사'], ['limits', '그 밖에']]);

/**
 * 투어가 들르는 곳. 이름은 사이트 투어의 영어 제목 = 예약 메모의 'Tour: …'.
 * 사이트 일정(src/data/tours.ts)이 바뀌었는데 여기가 그대로면 시험(stop-notes-20261223)이 막는다.
 */
export const TOUR_STOPS = Object.freeze({
  'Seoul City Full-Day Tour': ['gyeongbokgung', 'bukchon', 'insadong', 'myeongdong', 'n-seoul-tower', 'gwangjang-market'],
  'Seoul Night Tour': ['banpo-hangang', 'itaewon-night'],
  'Danyang Nature Day Tour': ['dodamsambong', 'danyang-jando', 'mancheonha', 'gosu-cave'],
  'Incheon & Ganghwa Island Tour': ['jeondeungsa', 'gwangseongbo', 'dongmak-beach'],
  'DMZ & Paju Day Tour': ['imjingak', 'peace-gondola', 'odusan-observatory', 'paju-outlet'],
  'Nami Island & Chuncheon Tour': ['nami-island', 'petite-france', 'chuncheon-dakgalbi'],
  'Gyeongju History Day Tour': ['bulguksa', 'seokguram', 'daereungwon', 'wolji'],
  'Busan City Day Tour': ['gamcheon', 'jagalchi', 'yongdusan', 'gwangalli', 'haeundae'],
  'Seoraksan & Sokcho Day Tour': ['seoraksan', 'sokcho-market', 'naksansa'],
  'Gyeongju Day Tour from Busan': ['bulguksa', 'hwangridan', 'daereungwon', 'cheomseongdae', 'woljeonggyo', 'wolji'],
  'Suwon Hwaseong & Korean Folk Village Tour': ['korean-folk-village', 'suwon-hwaseong', 'starfield-suwon'],
  'Winter Snow Park & Starlight Garden Tour': ['snowy-land', 'morning-calm'],
  'Majang Lake Bridge & North Korea View Tour': ['majang-lake', 'odusan-observatory', 'paju-outlet'],
  // 이제 안 판다. 그 전에 받은 예약을 위해 둔다.
  'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)': ['gyeongbokgung', 'bukchon', 'insadong', 'hahoe', 'bulguksa', 'seokguram', 'gamcheon', 'jagalchi', 'gwangalli'],
});

/** 상품 코드만으로 가는 곳이 정해지는 것. 나머지 전세는 손님이 정하므로 코드로 짐작하지 않는다. */
const PRODUCT_STOPS = Object.freeze({
  tour_seoul_night: TOUR_STOPS['Seoul Night Tour'],
  charter_dmz: TOUR_STOPS['DMZ & Paju Day Tour'],
  combo_airport_dmz: TOUR_STOPS['DMZ & Paju Day Tour'],
});

/** 들르는 곳이 쉬는 날에 받아 둔 예약. 길은 운영자가 손님께 여쭤 정한다(아침 요약 '길 확인할 예약'). */
const SHUT_THAT_DAY = '이날은 쉬는 날이에요. 어느 길로 갈지 운영자에게 먼저 물어봐 주세요';

const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);

const same = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s/g, '');
/**
 * 장소 이름이 표의 이름과 똑같은 곳. 띄어쓰기와 대소문자만 봐준다. "경복궁역"이나 "남산"(N서울타워가 아니다)은 다른 이름이다. 두 곳이 맞으면 짐작하지 않는다.
 * 경유지에는 "명동 [춘천]"처럼 주소에서 읽은 지역이 붙는다(charterStopsMemo). 지역이 다르면 다른 곳이다. 지역을 모르면 동네 이름(area)으로는 찾지 않는다.
 */
function stopNamed(place) {
  const [, name, region] = /^(.*?)(?: \[([^[\]]+)\])?$/.exec(String(place || '').trim()) || [];
  const wanted = same(name);
  if (!wanted) return '';
  const unknown = region === STOP_REGION_UNKNOWN;
  const found = Object.entries(STOP_NOTES).filter(([, note]) => {
    if (region && !unknown && !note.city.split('·').some((city) => region.includes(city))) return false;
    const area = note.area || [];
    return unknown ? !area.includes(note.name) && [note.name, ...note.aliases].some((n) => same(n) === wanted)
      : [note.name, ...note.aliases, ...area].some((n) => same(n) === wanted);
  });
  return found.length === 1 ? found[0][0] : '';
}

/** 예약 처리기가 앞에 붙이는 공항 줄(✈ …)은 뺀다. 자동 배차와 수동 배차가 같은 글을 보게. */
const memoParts = (memo) => String(memo || '').split(' | ').map((part) => part.trim()).filter((part, i) => !(i === 0 && part.startsWith('✈ ')));
const partValue = (parts, name) => { const p = parts.find((x) => x.startsWith(`${name}: `)); return p ? p.slice(name.length + 2).trim() : ''; };

/** 처음 예약 때 우리 화면이 만든 메모. 내 예약에서 고친 글은 손님 글이라 보지 않는다(modifyBooking 의 수정 이력에 처음 것이 있다). */
function firstMemo(booking) {
  const from = (Array.isArray(booking.modifications) ? booking.modifications : []).map((m) => m && m.changes && m.changes.memo && m.changes.memo.from).find((memo) => typeof memo === 'string');
  return memoParts(from === undefined ? booking.memo : from);
}
/** 손님이 요청 글에 " | Stops: …"라고 적어도 경유지로 읽지 않는다: 첫 조각이 투어나 장바구니 차터면 그 조각만, 바로 결제 차터면 요청 글(Notes) 앞의 Stops 만 본다. */
function pickedStops(booking) {
  const parts = firstMemo(booking);
  if (!parts.length || parts[0].startsWith('Tour: ')) return [];
  if (parts[0].startsWith('Charter: ')) return [partValue(parts.slice(0, 1), 'Charter').split(' → ')[1]];
  const typed = parts.findIndex((part) => /^(Notes|Change request): /.test(part));
  return partValue(typed < 0 ? parts : parts.slice(0, typed), 'Stops').split(', ');
}

/** 투어나 상품으로 정해진 곳. 수락 전 글은 기사 모두가 보므로 여기 것만 쓴다: 손님이 고른 도착지와 경유지는 안 들어간다. @returns {object[]} STOP_NOTES 의 값 */
export function tourStops(booking) {
  if (!booking) return [];
  const trip = { productType: productCode(booking), tourDate: booking.tourDate, courseSwapAgreed: booking.courseSwapAgreed };
  const swap = bookedSwap(trip); // 오두산이 쉬는 날, 손님이 다른 길에 동의한 DMZ 투어
  const seoul = seoulCitySchedule(booking);
  const title = seoul ? 'Seoul City Full-Day Tour' : partValue(firstMemo(booking).slice(0, 1), 'Tour');
  const route = (swap && swap.stopIds) || own(TOUR_STOPS, title) || own(PRODUCT_STOPS, productCode(booking)) || [];
  const ids = seoul?.banpo ? [...route, 'banpo-hangang'] : route;
  const shut = tripDayCheck(trip)?.closedStops || []; // 동의 기록이 없으면 길을 바꾸지 않고, 쉬는 곳이라는 것만 알린다
  return ids.map((id) => (shut.includes(id) ? { ...STOP_NOTES[id], check: SHUT_THAT_DAY } : STOP_NOTES[id]));
}

/** 이 예약이 들르는 곳 모두(수락한 기사에게만). 투어 일정이 먼저, 그다음 손님이 고른 경유지·도착지·내리는 곳. 타는 곳은 보지 않는다. @returns {object[]} STOP_NOTES 의 값 */
export function bookingStops(booking) {
  if (!booking) return [];
  const picked = [...pickedStops(booking), booking.dropoffLocation];
  return [...new Set([...tourStops(booking), ...picked.map((place) => own(STOP_NOTES, stopNamed(place)))])].filter(Boolean);
}

/** 수락 전: 큰 차를 대기 어렵거나 공사 중인 곳만 한 줄씩. @returns {string[]} */
export function stopBriefLines(stops) {
  return stops.map((note) => {
    const says = [note.check, note.van === 'no' || note.van === 'tight' ? note.vanWhy : '', note.works].filter(Boolean);
    return says.length ? `• ${note.name}: ${says.join(' / ')}` : '';
  }).filter(Boolean);
}

/** 안내 맨 앞에 적는 말. 텔레그램 글과 기사님 링크 화면이 같이 쓴다. */
export const STOP_NOTES_CHECKED = '2026년 12월에 알아본 내용이에요. 가시기 전에 한 번 더 확인해 주세요.';

/** 수락 뒤: 곳마다 아는 것을 모두. warn = 접힌 채로도 보일 한마디. @returns {{ name: string, warn: string, lines: [string, string][] }[]} */
export function stopCards(stops) {
  return stops.map((note) => ({
    name: note.name,
    warn: note.check ? '길 확인' : note.van === 'no' || note.van === 'tight' ? '큰 차 주의' : note.works ? '공사' : '',
    lines: NOTE_FIELDS.map(([key, head]) => [head, note[key] || (key === 'vanWhy' && note.van === 'unknown' ? '댈 수 있는지 확인 못 했어요. 스프린터는 먼저 알아봐 주세요' : '')]).filter(([, says]) => says),
  }));
}

/** 텔레그램 글로. @returns {string[]} 곳마다 한 덩어리 */
export const stopFullBlocks = (stops) => stopCards(stops).map(({ name, lines }, i) => [`${i + 1}. ${name}`, ...lines.map(([head, says]) => `${head}: ${says}`)].join('\n'));
