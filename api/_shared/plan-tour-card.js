/**
 * AI 일정 → 값을 말해도 되는 당일 투어 카드. 일정 화면(배너·추천·비교·문의)과 문의 서버가 같이 읽는 단 한 곳 (2026-12-24).
 *
 * 글(장소 이름·주소·도시 이름)은 보지 않는다 — 글자 규칙은 고칠 때마다 다른 곳에서 틀린 값을 냈다. 그날 들르는 곳의 좌표만 본다:
 *  - 떠나는 곳이 출발 구역(서울 / 부산) 안이고, 들르는 곳이 모두 출발 구역이나 카드 하나의 구역 안이면 그 카드 값.
 *  - 좌표 없는 곳, 구역 밖, 두 카드의 구역이 섞인 날은 null = 개별 견적. 값은 못 보여도 문의는 그대로 보낸다.
 *  - 공항은 자기 자리(반지름 2km)만 출발 구역으로 친다. 인천·김포의 다른 곳은 구역 밖이다.
 * 구역 = [위도, 경도, 반지름 km]. 카드에 적힌 곳들을 감싸는 원이다. 서로 다른 카드의 원과 서울은 겹치지 않는다(시험이 잠금).
 */
import { inSeoul } from './seoul-area.js';

const AIRPORTS = [[37.459, 126.442, 2], [37.5587, 126.7945, 1.5]]; // 인천(1·2터미널), 김포
/** 부산 안의 원들 — 통계청 2018 경계와 견주어 이웃 도시 땅이 들어가지 않게 그렸다. 김해공항은 부산 강서구라 그 안이다. */
const BUSAN = [[35.12, 129.04, 11], [35.16, 129.16, 10], [35.235, 129.085, 5.5], [35.245, 129.215, 7], [35.1795, 128.945, 3.5], [35.315, 129.25, 3.5]];

const GYEONGJU = [[35.82, 129.27, 12]];
const JEONJU = [[35.82, 127.14, 6]];

/** 출발 구역마다: 시내 카드와, 그곳에서 떠나는 카드의 구역. */
export const TOUR_AREAS = {
  seoul: {
    city: 'seoul-city',
    cards: {
      'seoul-suburb': [[37.765, 127.445, 11], [37.8183, 127.7142, 1], [37.285, 127.014, 3.5]], // 가평·남이섬, 강촌레일파크, 수원화성
      dmz: [[37.84, 126.715, 10]], // 임진각·도라전망대·오두산·파주 아울렛
      'danyang-day': [[37.005, 128.4, 10]],
      'chuncheon-day': [[37.8813, 127.7298, 6], [37.945, 127.815, 3]], // 시내, 소양강댐
      'sokcho-day': [[38.17, 128.56, 10]], // 속초·설악산·낙산사
      'gangneung-day': [[37.815, 128.88, 14], [37.691, 129.034, 4]], // 시내·경포·주문진, 정동진
      'yongpyong-day': [[37.665, 128.7, 8], [37.731, 128.589, 4]], // 용평·알펜시아·대관령 목장, 월정사
      'high1-day': [[37.207, 128.838, 5]],
      'vivaldi-day': [[37.6453, 127.682, 4]],
      'gyeongju-day': GYEONGJU,
      'jeonju-day': JEONJU,
    },
  },
  busan: { city: 'busan-day', cards: { 'gyeongju-jeonju': [...GYEONGJU, ...JEONJU] } },
};

function within(point, circles) {
  return circles.some(([lat, lng, km]) => {
    const north = (point.lat - lat) * 111.2;
    const east = (point.lng - lng) * 111.2 * Math.cos((lat * Math.PI) / 180);
    return north * north + east * east <= km * km;
  });
}

const START = {
  seoul: (point) => inSeoul(point) || within(point, AIRPORTS),
  busan: (point) => within(point, BUSAN),
};
const located = (point) => !!point && Number.isFinite(point.lat) && Number.isFinite(point.lng);

/** 그날의 출발 구역. 숙소가 목록에 없는 일정은 경로 계산이 적어 둔 숙소 좌표가, 없으면 첫 곳이 떠나는 곳이다. 'seoul' | 'busan' | null */
export function planDayStart(day) {
  const hotel = day && day.lodging_to_first;
  const anchor = hotel ? { lat: hotel.anchor_lat, lng: hotel.anchor_lng } : null;
  const from = located(anchor) ? anchor : day && Array.isArray(day.stops) ? day.stops[0] : null;
  if (!located(from)) return null;
  return START.seoul(from) ? 'seoul' : START.busan(from) ? 'busan' : null;
}

/**
 * @param {{ stops?: Array<{ lat?: number|null, lng?: number|null }>, lodging_to_first?: { anchor_lat?: number, anchor_lng?: number }|null }|undefined} day
 * @returns {string|null} 카드 키. null = 개별 견적
 */
export function planDayTourCard(day) {
  const start = planDayStart(day);
  const stops = day && Array.isArray(day.stops) ? day.stops : [];
  if (!start || !stops.length || !stops.every(located)) return null;
  const { city, cards } = TOUR_AREAS[start];
  const away = stops.filter((stop) => !START[start](stop));
  if (!away.length) return city;
  return Object.keys(cards).find((key) => away.every((stop) => within(stop, cards[key]))) || null;
}

/**
 * 일정 전체의 참고 카드 = 카드가 확실한 날 가운데, 가장 먼저 나온 날과 같은 구역에서 떠나는 가장 비싼 하루.
 * 화면은 어느 날의 어느 투어 값인지 같이 적는다 — 다른 날까지 그 값이라는 뜻이 아니다.
 * @param {Array<object>|undefined} days
 * @param {Record<string, { priceKRW: number }>} tours daily_tour_prices
 * @returns {{ key: string, day: number }|null}
 */
export function planTourCard(days, tours) {
  const seen = (Array.isArray(days) ? days : [])
    .map((day, i) => ({ key: planDayTourCard(day), start: planDayStart(day), day: Number(day && day.day) || i + 1 }))
    .filter((day) => day.key && tours[day.key]);
  const best = seen.filter((day) => day.start === seen[0].start).sort((a, b) => tours[b.key].priceKRW - tours[a.key].priceKRW)[0];
  return best ? { key: best.key, day: best.day } : null;
}
