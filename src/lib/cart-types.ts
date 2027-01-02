/**
 * 장바구니(cart) 타입 + 플래그 — 멀티상품 "한번에 결제" FOUNDATION.
 *
 * 설계 (2026-06-06 cart-architecture-design 에이전시, 11에이전트 적대검증):
 * 최종 목표 = sum-one-order(총액 1주문 → 예약 N건). 1차 PR = 저장/UI/플래그만,
 * 결제 경로 0줄 수정 (cart 인프라 greenfield). 플래그 OFF 기본 = 현행 100% 무영향.
 *
 * ⚠️ priceKRW/priceUSD 는 표시 전용 — 결제 금액 아님.
 *    결제(2차 PR)는 booking 식별 키로 backend 가 _pricing_spec.json 에서 재계산 (P311).
 *    client 가 priceKRW 를 위조해도 청구액 영향 0 (resolveLineItemKrw).
 */

import { isFeatureFlagOn } from './featureFlag';

/**
 * 결제 식별 + fulfillment 페이로드 — createCartOrder(PR2c)가 productType+가격키로 backend
 * 재계산, captureCartOrder(PR2d)가 fulfillment 필드를 booking-processor 로 fan-out.
 * ⚠️ 표시가(CartItem.priceKRW)는 불신, 이 식별자만 신뢰 (P311 변조 차단).
 *
 * productType = 실제 결제 productType (예약 dialog 의 getTourProductType 결과:
 *   charter_seoul_city · airport_* · charter_transfer · charter_multiday · tour_hourly ·
 *   combo_* · kpop_shuttle_* 등). 'tour' 같은 표시 카테고리가 아니라 backend 가 가격을
 *   해석하는 실제 키. AI 플래너(ai_planner_full)는 cart 제외(isAiPlannerProduct 가드).
 */
export interface CartItemBooking {
  productType: string;
  passengers?: number;
  durationDays?: number;
  dateStart?: string;
  dateEnd?: string;
  /** 여러 날 차터: 들르는 곳 수. 장바구니에는 없을 때(0)만 담긴다 — 서버가 수 없는 옛 줄을 가려낸다(multiday-stops.js). */
  stopCount?: number;
  // 차터 transfer/multiday (distance_matrix 키)
  originKey?: string;
  destKey?: string;
  vehicle?: string;
  tripType?: string;
  /** 담을 때의 투어 카드 판(TOUR_CARD_SET). 없으면 값이 바뀌기 전에 담은 줄 — 서버가 다시 담게 한다. */
  tourCards?: number;
  // 투어 슬롯
  tourId?: string;
  tourSlotId?: string;
  bookingDate?: string;
  slotCapacity?: number;
  // fulfillment (booking-processor 전달)
  pickupLocation?: string;
  /** 고객이 고른 차량 픽업 시각 "HH:mm"(KST). 없거나 틀리면 키 없음. */
  pickupTime?: string;
  vehicleType?: string;
  memo?: string;
  /** 오두산이 쉬는 날 다른 길에 동의했을 때 그 길의 id (api/_shared/closed-days.js courseSwap). */
  courseSwap?: string;
  // 🔴 2026-07-18 차터 옵션 청구 — backend resolve-line-item(charter-extras)이 spec 재계산 가산 키.
  options?: { licensedGuide?: boolean; airportPicket?: boolean; childSeat?: boolean; night?: boolean };
  /** 2026-12-16 공항(airport_·ICN)만 — 고른 짐 개수(0 포함)와 T1/T2. 가격 키 아님. cartAirportDetails 로만 만든다. */
  airport?: { terminal?: 'T1' | 'T2'; luggage?: { small?: number; medium?: number; large?: number } };
  /** 항공편 조회가 채운 값과 그 기한(ms) — 결제할 때 다시 본다(cartFlightLookup.ts). arrival = 메모에 적힌 조각 그대로. 화면에서만 쓰고 서버로 보내지 않는다. */
  flightLookup?: { expiresAt: number; terminal?: 'T1' | 'T2'; arrival?: string };
}

export interface CartItem {
  /** cart line 고유 id (상품 id 또는 productType+식별키 합성) */
  id: string;
  /** 결제 식별 (SSOT 재계산 입력 — 2차 PR). 표시가 불신, 이 키만 신뢰. */
  booking: CartItemBooking;
  /** UI 표시명 (사용자 언어) */
  displayName: string;
  thumbnailUrl?: string;
  /** ⚠️ 표시 전용. 결제 금액 아님 (booking 키로 backend 재계산). */
  priceKRW?: number;
  /** ⚠️ 표시 전용. */
  priceUSD?: number;
  /** 추가 시각 (ms) */
  addedAt: number;
  /** 담을 때마다 새로 붙는 뜻 없는 표(2027-01-02). 서버는 이 표로 한 줄을 한 번만 청구하고, 결제 뒤에는 이 표의 줄만 뺀다. */
  key?: string;
}

export interface Cart {
  items: CartItem[];
}

/**
 * 프론트 장바구니 플래그. OFF 기본 — 켜야 담기 버튼/패널 노출.
 * 백 FEATURE_CART 와 쌍 (2차 PR 결제 경로). VITE_FEATURE_CART='true' 시 활성.
 */
export function isCartEnabled(): boolean {
  // trim+lowercase (isFeatureFlagOn) — Vercel env 값에 앞 공백/탭 섞여도 안 깨지게 (2026-06-11 " true" 사고).
  return isFeatureFlagOn(import.meta.env.VITE_FEATURE_CART);
}

/**
 * Firestore 저장 전 undefined 필드 재귀 제거 (null 은 보존 — Firestore 허용).
 * 🔴 Firestore setDoc 은 undefined 값을 거부(throw) — cart booking 의 미적용 키(nullish 폴백으로 undefined 가 된 값,
 *    예: airport_transfer 는 tripType/originKey 미사용)가 섞이면 담기 전체가 조용히 실패(2026-06-11 사고).
 *    serverTimestamp 등 FieldValue 는 호출부에서 strip 후 별도 부착.
 *
 * 구현은 `@/lib/firestore-safe` 로 옮겼다 — 장바구니 전용이 아니라 Firestore 쓰기 공통 문제라서.
 * (어드민 투어 저장도 같은 함정을 밟고 있었다.) 기존 import 경로 호환을 위해 재수출한다.
 */
export { stripUndefined } from './firestore-safe';

/** AI 플래너 상품 여부 — cart 담기 제외 가드 (위 주석 사유). */
export function isAiPlannerProduct(productType: string): boolean {
  return String(productType || '').replace(/-/g, '_') === 'ai_planner_full';
}
