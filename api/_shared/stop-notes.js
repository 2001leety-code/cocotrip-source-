/**
 * 배차 글에 붙는 "가는 곳마다 알아 둘 것" (2026-12-23).
 *
 * 한 예약이 들르는 곳을 찾아 우리 표(stop-notes-data.js)의 글자를 붙인다. 표의 글자만 나간다: 손님이 쓴 글이나 예약마다의 메모는 안내에 들어가지 않는다.
 * - 찾는 법: 투어 이름, 상품 코드, 그리고 손님이 고른 장소 이름이 표의 이름과 **똑같을 때만**. 적은 글(요청, 메모)에서 짐작하지 않는다.
 * - 손님이 고른 곳의 안내는 수락한 기사에게만 간다. 수락 전 글에는 투어로 정해진 곳만 나온다.
 * - 덤이다. 배차 때 새로 읽는 것이 없어 배차를 막거나 늦추지 않는다. 모르는 곳이면 아무것도 안 붙는다.
 * - 정한 동작(2026-12-23): 쉬는 요일은 글로만 보인다. 가는 날짜와 견주지 않고, 쉬는 날이어도 배차를 막거나 되묻지 않는다.
 * 읽는 곳: dispatch-helpers.js(배차 글), telegram-webhook-driver.js(수락 뒤).
 */
import { STOP_NOTES } from './stop-notes-data.js';
import { productCode } from './booking-details.js';

/** 수락 뒤 글에 적는 칸 [열쇠, 머리]. 이 순서로 보인다. */
const NOTE_FIELDS = Object.freeze([['parking', '주차'], ['vanWhy', '큰 차'], ['dropoff', '내려 줄 곳'], ['closed', '쉬는 날·시간'], ['works', '공사'], ['limits', '그 밖에']]);

/**
 * 투어가 들르는 곳. 이름은 사이트 투어의 영어 제목 = 예약 메모의 'Tour: …'.
 * 사이트 일정(src/data/tours.ts)이 바뀌었는데 여기가 그대로면 시험(stop-notes-20261223)이 막는다.
 */
export const TOUR_STOPS = Object.freeze({
  'Seoul City Full-Day Tour': ['gyeongbokgung', 'bukchon', 'insadong', 'myeongdong', 'n-seoul-tower', 'gwangjang-market', 'banpo-hangang'],
  'Seoul Night Tour': ['palgakjeong', 'banpo-hangang', 'haebangchon'],
  'Danyang Nature Day Tour': ['dodamsambong', 'danyang-jando', 'mancheonha', 'gosu-cave'],
  'Incheon & Ganghwa Island Tour': ['jeondeungsa', 'gwangseongbo', 'dongmak-beach'],
  'DMZ & Paju Day Tour': ['imjingak', 'peace-gondola', 'odusan-observatory', 'paju-outlet'],
  'Nami Island & Chuncheon Tour': ['nami-island', 'petite-france', 'chuncheon-dakgalbi'],
  'Gyeongju History Day Tour': ['bulguksa', 'seokguram', 'daereungwon', 'wolji'],
  'Busan City Day Tour': ['gamcheon', 'jagalchi', 'yongdusan', 'gwangalli', 'haeundae'],
  'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)': ['gyeongbokgung', 'bukchon', 'insadong', 'hahoe', 'bulguksa', 'seokguram', 'gamcheon', 'jagalchi', 'gwangalli'],
});

/** 상품 코드만으로 가는 곳이 정해지는 것. 나머지 전세는 손님이 정하므로 코드로 짐작하지 않는다. */
const PRODUCT_STOPS = Object.freeze({
  tour_seoul_night: TOUR_STOPS['Seoul Night Tour'],
  charter_dmz: TOUR_STOPS['DMZ & Paju Day Tour'],
  combo_airport_dmz: TOUR_STOPS['DMZ & Paju Day Tour'],
});

const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);

const same = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s/g, '');
/** 장소 이름이 표의 이름과 똑같은 곳. 띄어쓰기와 대소문자만 봐준다. "경복궁역"이나 "남산"(N서울타워가 아니다)은 다른 이름이다. 두 곳이 맞으면 짐작하지 않는다. */
function stopNamed(place) {
  const wanted = same(place);
  if (!wanted) return '';
  const found = Object.entries(STOP_NOTES).filter(([, note]) => [note.name, ...note.aliases, ...(note.area || [])].some((name) => same(name) === wanted));
  return found.length === 1 ? found[0][0] : '';
}

/** 예약 처리기가 앞에 붙이는 공항 줄(✈ …)은 뺀다. 자동 배차와 수동 배차가 같은 글을 보게. */
const memoParts = (memo) => String(memo || '').split(' | ').map((part) => part.trim()).filter((part, i) => !(i === 0 && part.startsWith('✈ ')));
const partValue = (parts, name) => { const p = parts.find((x) => x.startsWith(`${name}: `)); return p ? p.slice(name.length + 2).trim() : ''; };

/** 가는 곳이 적힌 메모. 손님이 내 예약에서 까닭을 적어 고치면 메모가 통째로 바뀐다(modifyBooking). 그때만 수정 이력에 남은 처음 메모를 본다. 둘을 섞지 않는다. */
function routeParts(booking) {
  const first = (Array.isArray(booking.modifications) ? booking.modifications : [])
    .map((m) => m && m.changes && m.changes.memo && m.changes.memo.from).find((from) => typeof from === 'string' && from.trim());
  return [booking.memo, first].map(memoParts).find((parts) => ['Tour', 'Stops', 'Charter'].some((name) => partValue(parts, name))) || [];
}

/** 투어나 상품으로 정해진 곳. 수락 전 글은 기사 모두가 보므로 여기 것만 쓴다: 손님이 고른 도착지와 경유지는 안 들어간다. @returns {object[]} STOP_NOTES 의 값 */
export function tourStops(booking) {
  if (!booking) return [];
  const ids = own(TOUR_STOPS, partValue(routeParts(booking).slice(0, 1), 'Tour')) || own(PRODUCT_STOPS, productCode(booking)) || [];
  return ids.map((id) => STOP_NOTES[id]);
}

/** 이 예약이 들르는 곳 모두(수락한 기사에게만). 투어 일정이 먼저, 그다음 손님이 고른 경유지·도착지·내리는 곳. 타는 곳은 보지 않는다. @returns {object[]} STOP_NOTES 의 값 */
export function bookingStops(booking) {
  if (!booking) return [];
  const parts = routeParts(booking);
  const picked = [...partValue(parts, 'Stops').split(', '), partValue(parts, 'Charter').split(' → ')[1], booking.dropoffLocation];
  return [...new Set([...tourStops(booking), ...picked.map((place) => own(STOP_NOTES, stopNamed(place)))])].filter(Boolean);
}

/** 수락 전: 큰 차를 대기 어렵거나 공사 중인 곳만 한 줄씩. @returns {string[]} */
export function stopBriefLines(stops) {
  return stops.map((note) => {
    const says = [note.van === 'no' || note.van === 'tight' ? note.vanWhy : '', note.works].filter(Boolean);
    return says.length ? `• ${note.name}: ${says.join(' / ')}` : '';
  }).filter(Boolean);
}

/** 수락 뒤: 곳마다 아는 것을 모두. @returns {string[]} 곳마다 한 덩어리 */
export function stopFullBlocks(stops) {
  return stops.map((note, i) => {
    const lines = [`${i + 1}. ${note.name}`];
    for (const [key, head] of NOTE_FIELDS) {
      const says = note[key] || (key === 'vanWhy' && note.van === 'unknown' ? '댈 수 있는지 확인 못 했어요. 스프린터는 먼저 알아봐 주세요' : '');
      if (says) lines.push(`${head}: ${says}`);
    }
    return lines.join('\n');
  });
}
