// CharterWizard — 공용 타입 정의
// Phase B 위저드가 참조하는 6단계 상태 + 견적 결과

export type OriginCode =
  | 'ICN' | 'GMP' | 'PUS' | 'CJU' | 'TAE'
  | 'CJJ' | 'MWX' | 'KWJ' | 'RSU' | 'USN'
  | 'SEL_METRO' | 'BUS_METRO' | 'CUSTOM';

// 'transfer' = 도시간 1회 이동(편도/왕복, 숙박 없음). 2026-06-02 추가 — multi_day(여러 날 동행)와 별개.
export type ServiceMode = 'airport_transfer' | 'day_tour' | 'multi_day' | 'transfer';

// 차종 4종 (2026-06-30): staria=프리미엄 비즈니스(캡틴시트), staria_9=9인승, sprinter=중형단체, bus=대형단체.
//   staria/staria_9 = 즉시결제 가능, sprinter = 가이드 선택(2026-12-07), bus = 협의.
//   'vip'(의전) 은 신규 선택지에서 제거 — 과거 예약 라벨 표시는 vehicleLabel 딕셔너리로만 보존.
export type VehicleType = 'staria' | 'staria_9' | 'sprinter' | 'bus';

export type DestinationKind = 'package' | 'matrix' | 'custom';

// multi_day 숙소 위치 — 운영 안내용 (가격 분기는 추후)
export type LodgingLocation = 'seoul' | 'local' | 'daily_return' | 'custom';

// FEATURE_CHARTER_WAYPOINTS: 경유지 1곳 = 좌표 + 표시 라벨. AddressAutocomplete 로 확정한 것만.
// 있으면 useQuoteCalculator/resolveProductType 가 /api/charter-route-km 로 실제 도로 경로 km 를 받아
// 견적하고, 결제 body 에 routeCoords 로 실려 서버가 동일 좌표로 재조회(P311). 최대 5 (TMAP passList 제한).
export interface WaypointStop {
  lat: number;
  lng: number;
  name?: string;      // 표시용 장소명
  address?: string;   // 표시용 주소
}

export interface WizardState {
  origin?: OriginCode;
  originCustom?: string;        // origin = 'CUSTOM' 일 때 자유 입력
  // PR-H: AddressAutocomplete 가 채우는 출발/도착 좌표 + 메타.
  // 자동완성으로 확정한 경우만 채워지며, 두 좌표 모두 보유 시 useQuoteCalculator 가
  // Geocoding 우회하고 Haversine × 1.3 직접 산출.
  originLat?: number;
  originLng?: number;
  originAddress?: string;       // road address (확정 시)
  originName?: string;          // business name (확정 시)
  originCategory?: string;      // 카테고리 (호텔/식당/관광 등)
  service?: ServiceMode;
  // transfer(도시간 1회 이동) 전용 — 편도/왕복. 미설정 시 'oneway' (2026-06-02).
  tripType?: 'oneway' | 'roundtrip';
  destinationKey?: string;      // 매트릭스 키(예: 'SEL_METRO'), 패키지 id(예: 'dmz'), 또는 'CUSTOM'
  destinationCustom?: string;
  destinationCustomMatched?: string;  // KR→EN 정규화 결과 (있으면 매트릭스 lookup 가능)
  destLat?: number;
  destLng?: number;
  destAddress?: string;
  destName?: string;
  destCategory?: string;
  destAirport?: string;         // 공항 카드로 골랐으면 그 카드(airportPlaces.ts). 주소로 친 공항에는 없다 → 출발지를 바꿔도 지우지 않는다.
  paxCount?: number;             // = adultCount + childCount (자동 계산, 백엔드 호환용 유지)
  adultCount?: number;
  childCount?: number;
  vehicle?: VehicleType;
  startDate?: string;            // YYYY-MM-DD
  endDate?: string;              // 1박 이상일 때만
  startTime?: string;            // HH:mm (Step5 — legacy, 옵션·야간 자동계산 입력)
  // PR-R (2026-05-08): 픽업 시각. 예약 마감 정책 (24h/48h) 검증 기준.
  // Step3 에서 30분 단위 select 로 입력. 비어 있으면 createPaypalOrder 가 09:00 으로 fallback.
  pickupTime?: string;           // HH:mm — 픽업 시각 (KST). 마감 검증 기준.
  // 고객 정보 (Step 5에서 수집)
  customerName?: string;
  // 2026-10-18 P2: Step5 BookingInfoForm 영문 성·이름 원본 (Step6 → Step5 재마운트 시 입력칸 복원용).
  //   undefined = 미저장(레거시 draft) / '' = 사용자가 명시적으로 지움. customerName 을 split 하지 않는다.
  customerLastName?: string;
  customerFirstName?: string;
  customerPhone?: string;
  customerMessenger?: string;  // WhatsApp / LINE / 카카오 ID (선택, non-blocking)
  // MEDIUM fix (2026-06-29): BookingInfoForm 이 email/meetingPlace 를 필수(*)로 수집하는데
  //   차터 handleFieldsChange 가 매핑 안 해 silent drop 됐음(게스트 확인메일·미팅장소 누락).
  //   운영 정보로 보존 (결제 자체는 userEmail=auth 유지, 이건 운영자 연락/확인용 보강).
  customerEmail?: string;
  meetingPlace?: string;
  flightArrivalTime?: string;    // HH:mm — 손님이 적은(또는 조회로 채워진) 비행기 도착 시각. 공항 픽업 전용, 운영 정보.
  flightArrivalFor?: string;     // 위 시각을 적을 때의 편명. 편명이 다른 비행기로 바뀌면 시각은 남기고 다시 확인하라고 알린다(arrivalNeedsCheck).
  flightArrivalTyped?: boolean;  // 위 시각을 손님이 적었는가. false = 조회가 채운 시각 → 편명·날짜가 바뀌면 조회 결과와 함께 비운다.
  flightLookupExpiresAt?: number; // 조회가 채운 시각·터미널을 언제까지 믿는가(ms). 0 = 지나서 비웠다 → 다시 확인하라고 알린다. 저장본·예약에는 넣지 않는다 (flightLookup.ts)
  // multi_day 전용 — 숙소 위치 (운영 정보)
  lodgingLocation?: LodgingLocation;
  lodgingCustom?: string;        // lodgingLocation = 'custom' 일 때
  // FEATURE_CHARTER_WAYPOINTS (경유지 경로기반 가격) — transfer/multi_day 전용. 좌표 확정된 경유지만.
  //   origin+dest 좌표까지 있어야 경로 km 계산됨(없으면 무시 → 기존 matrix). 플래그 OFF=미노출/무영향.
  waypoints?: WaypointStop[];
  options: {
    licensedGuide?: boolean;     // 면허 가이드 (300k/일) — staria·sprinter 공통 선택 옵션
    airportPicket?: boolean;
    childSeat?: boolean;
    night?: boolean;             // 야간 할증 시각의 픽업
  };
  // 공항 픽업(airport_transfer) 전용 필수 필드
  airport?: {
    terminal?: 'T1' | 'T2';          // ICN 선택 시 필수
    flightNumber?: string;            // 편명 (예: KE085, OZ213)
    terminalLookedUp?: boolean;       // 터미널을 조회가 골랐다. 손님이 직접 골랐으면 없다 → 조회가 바꾸거나 지우지 못한다 (flightLookup.ts)
    luggage?: {
      small?: number;                 // 기내 반입 (캐리어 S 또는 배낭)
      medium?: number;                // 24인치
      large?: number;                 // 28인치+
    };
    // 편명 자동조회 결과 (data.go.kr 인천공항 API → /api/flight-status)
    arrival?: {
      scheduledTime?: string;         // 예정 도착 "05:00"
      estimatedTime?: string;         // 변경(지연) "04:35"
      gate?: string;
      origin?: string;                // 출발지 공항 (예: TAIPEI)
      status?: string;                // Arrived / Delayed 등
      terminal?: 'T1' | 'T2' | '';    // 조회한 터미널. 모르면 ''
      lookedUp?: boolean;             // 조회 성공 여부
    };
  };
  notes?: string;
}

export interface QuoteAddon {
  key: string;
  label: string;
  amountKRW: number;
}

export interface QuoteBreakdown {
  mode: ServiceMode;
  source: 'package' | 'matrix' | 'metro' | 'formula';
  vehicle: VehicleType;
  vehicleChargeKRW: number;
  addons: QuoteAddon[];
  subtotalKRW: number;            // 선결제 대상 (vehicle + addons + 할증 - 할인)
  surchargeKRW: number;           // 야간/성수기 합
  surchargePercent: number;
  multiDayDiscountKRW: number;    // 1박 이상 multi-day 시 -10%
  multiDayDiscountPercent: number;
  // VAT (현재는 표기만, 가산 X)
  vatExcluded: boolean;
  vatPercent: number;
  // 별도 고지 (선결제 아님)
  estimatedMealsKRW: number;
  estimatedAttractionsKRW: number;
  showMeals: boolean;
  showAttractions: boolean;
  includes: string[];
  excludes: string[];
  // 디버그/투명성
  distanceKm?: number;
  durationHours?: number;
  warnings: string[];
  // destinationCustom 미매칭 시 별도견적 안내
  needsCustomQuote: boolean;
  /** 값은 알려 주지만 바로 결제하지 않고 문의로 잇는다 (표에 없는 곳을 실제 도로 거리로 잰 값). */
  askToBook?: boolean;
  // PR-F 영수증 표기 (선택). source = 'formula' 일 때 채워지고, 'package'/'matrix' 일 때는
  // 단일 패키지 행으로 표시 (이 필드 비어 있음 또는 0).
  receipt?: {
    baseFeeKRW?: number;     // 차량 기본료 (Staria 50k / Sprinter 100k)
    distanceFeeKRW?: number; // km × perKmRate (단가 표기 X — km 만 노출)
    tollFeeKRW?: number;     // 톨비 추정 (≈)
    isPackage?: boolean;     // package/matrix priceKRW 단일 행 — 영수증에 단일 패키지로 노출
    isDayMinimum?: boolean;  // 거리 값이 하루 투어의 가장 낮은 값보다 싸서 올린 값 (dayTourFloorKrw)
  };
}

export const INITIAL_WIZARD_STATE: WizardState = {
  paxCount: 2,
  adultCount: 2,
  childCount: 0,
  vehicle: 'staria_9',
  pickupTime: '09:00',  // PR-R: 마감 검증 기본값. Step3 select 로 사용자 변경 가능.
  options: {},
};
