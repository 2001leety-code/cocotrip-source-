// 3단계(목적지) 카드가 어느 출발지에서 보이는지 정하는 표 — React 없는 순수 파일.
// 결제 서버는 상품 키로만 값을 정하고 출발지를 안 본다. 그래서 이 표와 Step3Destination 의 "어긋난 선택 지우기"가
// 서울 손님이 부산 투어를, 김포 손님이 인천 픽업 상품을 잘못 사는 것을 막는 유일한 막이다.
import { BUSAN_ORIGINS, SEOUL_ORIGINS, tourOriginRegion } from '../../../api/_shared/day-tour-cards.js';

// 가격표(AIRPORT_TRANSFER_PRICES)에는 있지만 인천 출발 목록에서는 건너뛰는 다른 공항 픽업 상품 4개
// (영어 이름 "(PUS/GMP/CJU pickup)"). 인천→부산 직행은 `busan` 이 따로 있다. 다른 공항 출발은 거리표에서 목록을 만든다.
// 이 표 = 그 상품이 어느 공항 것인지. 표에 없는 가격표 키는 전부 인천(ICN) 상품이다.
export const AIRPORT_PRODUCT_ORIGIN: Readonly<Record<string, string>> = {
  'busan-metro': 'PUS',
  'gimpo-seoul-central': 'GMP',
  'gimpo-seoul-gangnam': 'GMP',
  'jeju-metro': 'CJU',
};
export const ICN_HIDDEN_AIRPORT_KEYS: readonly string[] = Object.keys(AIRPORT_PRODUCT_ORIGIN);

// 당일 투어(묶음 상품)마다 어느 출발지에서 보일지 — 운영자 답 2026-12-09. 값이 출발지와 상관없이 같아서
// 화면에서 막는다. 가격 파일이 아니라 여기에 둔 까닭: 서버가 안 쓴다.
// 표에 없는 새 투어 키는 전부에 보인다(조용히 사라지지 않게).
export const DAY_TOUR_ORIGINS: Record<string, readonly string[]> = {
  'seoul-city': SEOUL_ORIGINS,
  'seoul-suburb': SEOUL_ORIGINS,
  'dmz': SEOUL_ORIGINS,
  'danyang-day': SEOUL_ORIGINS,
  'chuncheon-day': SEOUL_ORIGINS,
  'sokcho-day': SEOUL_ORIGINS,
  'gangneung-day': SEOUL_ORIGINS,
  'yongpyong-day': SEOUL_ORIGINS,
  'high1-day': SEOUL_ORIGINS,
  'vivaldi-day': SEOUL_ORIGINS,
  'gyeongju-day': SEOUL_ORIGINS,
  'jeonju-day': SEOUL_ORIGINS,
  // 경주·전주 묶음은 부산 출발만. 서울 출발은 위의 두 카드(2026-12-24 에 나눔).
  'gyeongju-jeonju': BUSAN_ORIGINS,
  'busan-day': BUSAN_ORIGINS,
};

// 주소로 직접 넣은 출발지(CUSTOM)는 주소의 시·도가 서울권·부산이면 그 권역 카드만 보인다 — 해운대 호텔 손님이
// 서울 출발 경주 카드를 사지 않게(2026-12-24). 주소로도 권역을 모르면 값이 있는 카드는 안 보인다(개별 견적). 출발지가 비어 있으면 전부 보인다.
// 그 밖의 공항(제주·대구 등)은 표의 어느 권역에도 없어서 전부 숨는다.
export function dayTourVisibleForOrigin(tourKey: string, origin: string | undefined, originAddress?: string): boolean {
  const allowed = DAY_TOUR_ORIGINS[tourKey];
  if (!allowed || !origin) return true;
  if (origin === 'CUSTOM') {
    const region = tourOriginRegion(origin, originAddress);
    return !!region && allowed.includes(region === 'seoul' ? 'SEL_METRO' : 'BUS_METRO');
  }
  return allowed.includes(origin);
}
