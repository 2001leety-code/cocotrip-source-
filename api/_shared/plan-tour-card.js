/**
 * AI 일정 → 값을 말해도 되는 당일 투어 카드. 일정 화면(배너·추천·비교)과 문의 서버가 같이 읽는 단 한 곳 (2026-12-24).
 *
 * 왜: 가게 이름 속 도시 이름("춘천닭갈비 명동점")만 보고 먼 투어 값을 말했다(Astra). 글자 규칙을 늘리는 대신
 *  - 주소가 있으면 주소의 시·군만 보고, 주소가 없으면 이름이 관광지·도시 이름과 똑같을 때만 먼 카드로 본다.
 *  - 먼 곳 같은데 확실하지 않거나, 카드가 없는 곳이 섞이거나, 먼 카드가 둘이면 값을 말하지 않는다(null = 개별 견적).
 */
import { addressPlaces, cityOf, dayTourCardFor, hasPlace, squash } from './day-tour-cards.js';

/** @typedef {Record<string, { keywords?: string[], priceKRW: number }>} Tours daily_tour_prices */

const NEAR = { seoul: ['seoul-city', 'seoul-suburb', 'dmz'], busan: ['busan-day'] };
const isNear = (key) => NEAR.seoul.includes(key) || NEAR.busan.includes(key);
const words = (tours, key) => ((tours[key] && tours[key].keywords) || []).map((word) => word.toLowerCase());
const priciest = (keys, tours) => keys.filter(Boolean).sort((x, y) => tours[y].priceKRW - tours[x].priceKRW)[0] || null;

/** 'seoul' | 'busan' | 'other'(카드가 출발하지 않는 도시) | null(안 적힘) */
function homeOf(city) {
  const text = squash(city);
  if (!text) return null;
  const seoul = /서울|seoul|ソウル|首尔|首爾/.test(text);
  const busan = /부산|busan|釜山/.test(text);
  return seoul === busan ? 'other' : seoul ? 'seoul' : 'busan';
}

/** 한 곳 → { near } | { far } | { vague: 비슷한 카드('' = 카드 없는 곳) } | {} */
function readStop(stop, home, tours) {
  const names = [stop.name, stop.display_name, stop['name_en'], stop['name_ko']].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
  const text = names.join(' ');
  const near = priciest(NEAR[home].filter((key) => words(tours, key).some((word) => text.includes(word))), tours);
  const places = addressPlaces(stop.address);
  if (places.length) {
    if (hasPlace(places, ['인천', '김포시', 'incheon', 'gimpo'])) return {}; // 공항 — 어느 투어인지 알려 주지 않는다
    if (near === 'dmz' && hasPlace(places, ['파주시', '연천군', 'paju', 'yeoncheon'])) return { near };
    const card = dayTourCardFor({
      origin: home === 'seoul' ? 'SEL_METRO' : 'BUS_METRO', name: text, address: stop.address,
      city: near === 'seoul-suburb' ? 'GAPYEONG' : cityOf(places), // 남이섬 주소는 춘천시다
    });
    return !card ? { vague: '' } : isNear(card) ? { near: card } : { far: card };
  }
  const own = (key) => (home === 'seoul' ? key : key === 'gyeongju-day' || key === 'jeonju-day' ? 'gyeongju-jeonju' : '');
  const far = Object.keys(tours).filter((key) => !isNear(key));
  const exact = far.find((key) => words(tours, key).some((word) => names.some((name) => squash(name) === squash(word))));
  if (exact) return own(exact) ? { far: own(exact) } : { vague: '' };
  const like = far.find((key) => words(tours, key).some((word) => text.includes(word)));
  return like ? { vague: own(like) } : { near };
}

/** 하루 → { key, vague }. vague = 먼 곳이 섞였는데 확실하지 않은 날. */
function readDay(stops, home, tours) {
  if (home === 'other') return { key: null, vague: false };
  const list = (Array.isArray(stops) ? stops : []).filter((stop) => stop && typeof stop === 'object');
  if (!home) {
    // 도시를 모르는 옛 일정은 서울이나 부산 한쪽 시내로만 읽힐 때만 답한다.
    const both = ['seoul', 'busan'].map((name) => readDay(list, name, tours).key).filter(Boolean);
    return both.length === 1 && isNear(both[0]) ? { key: both[0], vague: false } : { key: null, vague: both.length > 0 };
  }
  const seen = list.map((stop) => readStop(stop, home, tours));
  const far = [...new Set(seen.map((stop) => stop.far).filter(Boolean))];
  if (far.length > 1 || seen.some((stop) => stop.vague !== undefined && (!stop.vague || stop.vague !== far[0]))) return { key: null, vague: true };
  return { key: far[0] || priciest(seen.map((stop) => stop.near), tours), vague: false };
}

/**
 * @param {Array<object>|undefined} stops
 * @param {string|null|undefined} city 그날의 도시(없으면 일정의 첫 도시)
 * @param {Tours} tours
 * @returns {string|null}
 */
export function planDayTourCard(stops, city, tours) {
  return readDay(stops, homeOf(city), tours).key;
}

/**
 * 일정 전체의 참고 카드 = 첫 도시에서 보내는 날들 가운데 가장 비싼 카드. 그 가운데 하루라도 애매하면 null.
 * @param {Array<object>|undefined} days
 * @param {string|null|undefined} primaryCity
 * @param {Tours} tours
 * @returns {string|null}
 */
export function planTourCard(days, primaryCity, tours) {
  const home = homeOf(primaryCity);
  const seen = (Array.isArray(days) ? days : [])
    .filter((day) => day && (!home || !day.city || homeOf(day.city) === home))
    .map((day) => readDay(day.stops, home || homeOf(day.city), tours));
  return seen.some((day) => day.vague) ? null : priciest(seen.map((day) => day.key), tours);
}
