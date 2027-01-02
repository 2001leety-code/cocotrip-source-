// 서울에서 공항으로 가는 카드 — 주소 검색에서 공항을 고른 것과 똑같은 자리를 넣는다(순수 파일).
// 2027-01-02: 서울 호텔에서 공항으로 가는 손님에게 강릉·속초·부산 카드만 나오고 공항이 없어, 주소 칸에 직접 쳐야 했다.
// 값은 여기 없다. 카드를 누르면 주소로 고른 것과 같은 함수(Step3Destination pickPlace)를 거쳐 같은 길로 값이 나온다.
//   거리표(distance_matrix)에 넣지 않는 까닭: 넣으면 공항에서 오는 값이나 표의 값으로 바뀐다.
// 이름·주소·좌표 = 사이트 주소 검색(/api/place-search)이 2027-01-02 에 돌려준 첫 결과. 인천은 두 터미널이 차로 15분쯤 떨어져 따로 둔다.
import { inSeoul } from '../../../api/_shared/seoul-area.js';
import type { AddressResult } from './AddressAutocomplete';
import type { WizardState } from './types';

type Lang = 'ko' | 'en' | 'ja' | 'zh';
type Words = Record<Lang, string>;
interface AirportPlace { key: string; name: Words; address: Words; lat: number; lng: number }

export const AIRPORT_PLACES: readonly AirportPlace[] = [
  {
    key: 'ICN_T1', lat: 37.4493294, lng: 126.4508231,
    name: { ko: '인천국제공항 제1여객터미널', en: 'Incheon International Airport Terminal 1', ja: '仁川国際空港 第1旅客ターミナル', zh: '仁川国际机场 第1航站楼' },
    address: { ko: '인천광역시 영종구 공항로 271', en: '271 Gonghang-ro, Yeongjong-gu, Incheon', ja: '仁川広域市 永宗区 空港路 271', zh: '仁川广域市 永宗区 机场路 271' },
  },
  {
    key: 'ICN_T2', lat: 37.4689736, lng: 126.4333888,
    name: { ko: '인천국제공항 제2여객터미널', en: 'Incheon International Airport Terminal 2', ja: '仁川国際空港 第2旅客ターミナル', zh: '仁川国际机场 第2航站楼' },
    address: { ko: '인천광역시 영종구 제2터미널대로 446', en: '446 Jeil Terminal-daero, Yeongjong-gu, Incheon', ja: '仁川広域市 永宗区 第2ターミナル大路 446', zh: '仁川广域市 永宗区 第2航站楼大路 446' },
  },
  {
    key: 'GMP', lat: 37.5668999, lng: 126.8012509,
    name: { ko: '김포국제공항', en: 'Gimpo International Airport', ja: '金浦国際空港', zh: '金浦国际机场' },
    address: { ko: '서울특별시 강서구 하늘길 38', en: '38 Haneul-gil, Gangseo-gu, Seoul', ja: 'ソウル特別市 江西区 ハヌルキル 38', zh: '首尔特别市 江西区 天空路 38' },
  },
];

/** 이 여정에 공항 카드를 보일까 — 공항 이동이고, 서울 시내 카드나 서울 안의 주소에서 떠날 때. 공항에서 떠나는 목록은 그대로다. */
export function airportCardsShown(state: Pick<WizardState, 'service' | 'origin' | 'originLat' | 'originLng'>): boolean {
  if (state.service !== 'airport_transfer') return false;
  return state.origin === 'SEL_METRO'
    || (state.origin === 'CUSTOM' && typeof state.originLat === 'number' && typeof state.originLng === 'number' && inSeoul({ lat: state.originLat, lng: state.originLng }));
}

/** 카드의 공항을 주소 검색 결과와 같은 꼴로. */
export function airportAddress(key: string, language: Lang): AddressResult | null {
  const place = AIRPORT_PLACES.find((p) => p.key === key);
  return place ? {
    name: place.name[language], address: place.address[language], lat: place.lat, lng: place.lng, category: 'Airport',
    originalName: place.name.ko, originalAddress: place.address.ko,
  } : null;
}

/** 고른 목적지를 모두 비운다. */
export const NO_DESTINATION = {
  destinationKey: undefined, destinationCustom: undefined, destinationCustomMatched: undefined, destAirport: undefined,
  destLat: undefined, destLng: undefined, destAddress: undefined, destName: undefined, destCategory: undefined,
} as const satisfies Partial<WizardState>;

/** 카드로 고른 공항인데 출발지나 서비스를 바꿔 그 카드가 없어졌으면 목적지를 비운다. 손님이 주소로 친 공항은 그대로 둔다. */
export function dropStaleAirport(state: WizardState): WizardState {
  return state.destAirport && !airportCardsShown(state) ? { ...state, ...NO_DESTINATION } : state;
}
