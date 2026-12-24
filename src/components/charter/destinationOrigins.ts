// 3단계(목적지) 카드가 어느 출발지에서 보이는지 정하는 표 — React 없는 순수 파일.
// 결제 서버는 상품 키로만 값을 정하고 출발지를 안 본다. 그래서 이 표와 Step3Destination 의 "어긋난 선택 지우기"가
// 서울 손님이 부산 투어를, 김포 손님이 인천 픽업 상품을 잘못 사는 것을 막는 유일한 막이다.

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
const SEOUL_ORIGINS = ['ICN', 'GMP', 'SEL_METRO'];
const BUSAN_ORIGINS = ['PUS', 'BUS_METRO'];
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
  'gyeongju-jeonju': BUSAN_ORIGINS, // 서울 출발 경주·전주는 gyeongju-day, jeonju-day (2026-12-24)
  'busan-day': BUSAN_ORIGINS,
};

export type Circle = readonly [lat: number, lng: number, km: number];
export function kmFrom(at: { lat: number; lng: number }, [lat, lng]: Circle): number {
  return Math.hypot((at.lat - lat) * 111.2, (at.lng - lng) * 111.2 * Math.cos((lat * Math.PI) / 180));
}
/** 주소로 넣은 출발지: 이 원 안이면 그 도시 카드로 고른 출발지와 같게 본다. */
const TYPED_ORIGIN_SIDE: ReadonlyArray<readonly [origin: string, area: Circle]> = [
  ['SEL_METRO', [37.5665, 126.978, 70]],
  ['BUS_METRO', [35.16, 129.06, 30]], // 김해공항·김해·양산까지, 울산은 아니다
];
/**
 * 당일 투어에서 이 손님이 서울 쪽인지 부산 쪽인지 정하는 유일한 함수(2026-12-24).
 * 보이는 카드, 주소로 적은 곳의 카드, 결제할 상품이 모두 이것을 쓴다 — 따로 정하면 부산 호텔에서 서울 출발 경주 카드를 살 수 있다.
 * 두 원 밖의 주소는 'CUSTOM' 그대로다(권역 모름).
 */
export function dayTourOrigin(state: { origin?: string; originLat?: number; originLng?: number }): string | undefined {
  const { origin, originLat: lat, originLng: lng } = state;
  if (origin !== 'CUSTOM' || typeof lat !== 'number' || typeof lng !== 'number') return origin;
  return TYPED_ORIGIN_SIDE.find(([, area]) => kmFrom({ lat, lng }, area) <= area[2])?.[0] ?? origin;
}

// 출발지를 모르거나(비어 있음) 주소로 넣은 곳이 서울 쪽도 부산 쪽도 아니면(CUSTOM) 권역을 알 수 없어 전부 보인다.
// 그 밖의 공항(제주·대구 등)은 표의 어느 권역에도 없어서 전부 숨는다.
export function dayTourVisibleForOrigin(tourKey: string, origin: string | undefined): boolean {
  const allowed = DAY_TOUR_ORIGINS[tourKey];
  if (!allowed) return true;
  if (!origin || origin === 'CUSTOM') return true;
  return allowed.includes(origin);
}

/** 링크나 저장본에 든 당일 투어 카드가 2026-12-24 에 나뉘어 그 출발지에서 더 안 팔리는가: 강원, 스키, 서울 출발 경주·전주. */
export function dayTourSplit(tourKey: string | undefined, origin: string | undefined): boolean {
  return tourKey === 'gangwon' || tourKey === 'ski-resort' || (tourKey === 'gyeongju-jeonju' && !dayTourVisibleForOrigin(tourKey, origin));
}
