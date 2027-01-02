// charterCartItem — 차터 위저드 state + resolveProductType 결과 → 장바구니 항목(CartItemBooking).
//
// 2026-06-11: 결제화면(PaymentPanel) PayPal 버튼 옆 "장바구니 담기" 진입점. TourBookingDialog 패턴 차용.
// 🔴 P311: booking 필드는 backend resolve-line-item.js(resolveLineItemKrw)가 읽는 키와 1:1 매핑 —
//    표시가(priceKRW)는 무시되고 이 키로 SSOT 재계산. 잘못 매핑하면 표시가≠청구가 → parity 단위테스트로 가드.
//    백엔드 분기: charter_transfer=originKey/destKey/tripType/vehicle · charter_multiday=+durationDays ·
//    tour_hourly=originKey/destKey/vehicle · airport_*/charter_*(day)/kpop/combo=productType/passengers/durationDays.
import { isAiPlannerProduct, type CartItemBooking } from '@/lib/cart-types';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import type { ResolvedPayment } from './resolveProductType';
import { dayTourCardKey } from './dayTourCard';
import type { WizardState } from './types';
import { hasStops } from '@/lib/charterRouteKm';
import { guardianMemoLine, type GuardianConsent } from '@/lib/guardianConsent';
import { TOUR_CARD_SET } from '../../../api/_shared/day-tour-cards.js';
import { hhmm } from '../../../api/_shared/pickup-time.js';
import { charterAddOnMemo } from '@/lib/charterExtras';
import { cartAirportDetails, cartPickupText } from '../../../api/_shared/cart-ride-details.js';
import { charterAddressMemo, charterArrivalMemo, charterFlightMemo, charterMessengerMemo, charterMultiDayMemo } from './charterGuestMemo';

export interface CharterCartItem {
  id: string;
  booking: CartItemBooking;
  displayName: string;
  priceKRW: number;
  priceUSD: number;
}

/**
 * 위저드의 픽업 장소. 아는 출발지는 코드 그대로(낡은 직접 입력 무시), 직접 입력(CUSTOM)은 정리한 주소 → 주소 칸 → 이름 순.
 * 장바구니·바로 결제·와츠앱 글이 같이 쓴다(2026-12-19: 바로 결제가 주소 대신 'CUSTOM' 을 보내던 것을 막음).
 */
export function charterPickupPlace(state: WizardState): string {
  return state.origin && state.origin !== 'CUSTOM'
    ? state.origin
    : cartPickupText(state.originCustom) || cartPickupText(state.originAddress) || cartPickupText(state.originName);
}

/**
 * 바로 결제의 하차 장소. 손님이 고른 주소가 먼저다 — 주소를 고르면 가격용 지역 코드(destinationKey)도 같이 채워지므로
 * 코드를 먼저 쓰면 예약·메일·배차에 "강릉"만 남는다. 보여 주는 칸이고 가격은 resolved.destKey 로 따로 간다.
 */
export function charterDropoffPlace(state: WizardState): string {
  return cartPickupText(state.destinationCustom) || cartPickupText(state.destinationKey);
}

/**
 * 차터 결제 가능 항목 → 장바구니 항목. 부적합이면 null(담기 버튼 미노출).
 * 제외: 비결제(payable=false) / 견적문의(charter_custom_estimate, backend SSOT 미해석=INVALID_LINE) / AI플래너(정책).
 */
export function buildCharterCartItem(state: WizardState, resolved: ResolvedPayment, opts: { hasRoute?: boolean; guardian?: GuardianConsent | null; lookupExpiresAt?: number } = {}): CharterCartItem | null {
  if (!resolved.payable || !resolved.productType || resolved.priceKRW == null || resolved.priceKRW <= 0) return null;
  if (resolved.productType === 'charter_custom_estimate') return null; // backend 미해석 → cart 전체거부 회피
  if (isAiPlannerProduct(resolved.productType)) return null;            // 방어적(차터엔 미발생)
  // 🔴 2026-07-18: 경유지 경로 견적(routeKm 기반)은 cart 금지 — cart 재계산 경로(resolve-line-item)는
  //   routeCoords 미지원이라 matrix 직선가로 회귀 → 표시≠청구. 단건 PayPal 결제(routeCoords 전달)만 허용.
  if (opts.hasRoute === true) return null;

  const vehicle = state.vehicle || 'staria';
  const durationDays = resolved.durationDays
    || (state.service === 'multi_day' && state.endDate && state.startDate
      ? Math.max(1, Math.round((new Date(state.endDate).getTime() - new Date(state.startDate).getTime()) / 86_400_000) + 1)
      : 1);
  // 2026-12-17: id 에는 출발지 코드만(코드 없으면 빈 값) — 직접 입력 주소 원문은 id 에 넣지 않음.
  const origin = state.origin || '';
  // 주소로 적은 먼 곳도 카드 키로 적는다 — 카드로 담고 주소로 또 담아 같은 투어를 두 번 내지 않게.
  const dest = dayTourCardKey(state) || state.destinationKey || state.destinationCustom || '';
  //   id·originKey·destKey 는 그대로(주소를 키에 넣지 않음).
  const place = charterPickupPlace(state);
  const routeLabel = place && dest ? `${place} → ${dest}` : (place || dest || resolved.productType);
  // 2026-12-17: 공항 상품만 짐(모든 공항), 터미널은 ICN 만. 다른 서비스에 남은 짐·터미널·항공편은 버림.
  const isAirport = resolved.productType.startsWith('airport_');
  const airport = cartAirportDetails(resolved.productType, place, state.airport);

  // 기한이 있는 조회값만 표시한다 — 손님이 적거나 고른 값은 표시하지 않아 기한이 지나도 그대로 남는다(cartFlightLookup.ts).
  const arrivalMemo = charterArrivalMemo(state);
  const lookedUpTerminal = state.airport?.terminalLookedUp ? airport?.terminal : undefined;
  const lookedUpArrival = state.flightArrivalTyped === false ? arrivalMemo : '';
  const flightLookup = isAirport && opts.lookupExpiresAt && !state.airport?.arrival && (lookedUpTerminal || lookedUpArrival)
    ? { expiresAt: opts.lookupExpiresAt, ...(lookedUpTerminal ? { terminal: lookedUpTerminal } : {}), ...(lookedUpArrival ? { arrival: lookedUpArrival } : {}) }
    : undefined;

  // 2026-06-11: 검수 화면 일관성(운영자) — 투어처럼 풍부한 memo(경로·차종·항공편·연락처·메모)로
  //   번호 리스트 표시. 구조적 booking 필드와 일부 중복은 투어 포맷과 동일. memo 는 가격 키 아님(P311 무관).
  const memo = [
    `Charter: ${routeLabel}`,
    resolved.passengers ? `${resolved.passengers} pax` : '',
    `Vehicle: ${vehicle}`,
    state.startDate ? `Date: ${state.startDate}` : '',
    ...charterMultiDayMemo(state),
    airport?.terminal ? `Terminal: ${airport.terminal}` : '',
    charterAddOnMemo(state.options),
    isAirport ? charterFlightMemo(state) : '',
    arrivalMemo,
    state.customerName ? `Name: ${state.customerName}` : '',
    state.customerPhone ? `Phone: ${state.customerPhone}` : '',
    charterMessengerMemo(state),
    charterAddressMemo(state),
    state.notes ? `Notes: ${state.notes}` : '',
    // 2026-11-22 처리방침: 만 14세 미만 동반·보호자 동의(여부·시각·문구 판). 가격 키 아님.
    guardianMemoLine(opts.guardian),
  ].filter(Boolean).join(' | ');

  // 2026-12-16: 고객이 고른 픽업 시각만(유효할 때). 비거나 틀리면 키 없음 — 임의 09:00·현재 시각·memo 대체 금지.
  const pickupTime = hhmm(state.pickupTime);

  // ⚠️ backend resolveLineItemKrw 가 읽는 키만 신뢰됨 (priceKRW 는 표시 전용 = 재계산 시 무시).
  const booking: CartItemBooking = {
    productType: resolved.productType,
    passengers: resolved.passengers,
    durationDays,
    dateStart: state.startDate || undefined,
    dateEnd: state.endDate || state.startDate || undefined,
    originKey: resolved.originKey || undefined,
    destKey: resolved.destKey || undefined,
    vehicle,
    tripType: resolved.tripType,
    ...(resolved.productType === 'charter_multiday' ? { stopCount: hasStops(state) ? (state.waypoints || []).length : 0 } : {}),
    tourCards: TOUR_CARD_SET,
    pickupLocation: place,
    ...(pickupTime ? { pickupTime } : {}),
    ...(airport ? { airport } : {}),
    ...(flightLookup ? { flightLookup } : {}),
    vehicleType: vehicle,
    memo,
    // 🔴 2026-07-18 옵션 청구 fix — backend resolve-line-item(charter-extras)이 spec 으로 재계산 가산.
    options: {
      licensedGuide: state.options?.licensedGuide === true,
      airportPicket: state.options?.airportPicket === true,
      childSeat: state.options?.childSeat === true,
      night: state.options?.night === true,
    },
  };

  // 같은 조건 중복 담기 방지 합성 키 (TourBookingDialog `${tour.id}-${date}-${pax}` 패턴 따름).
  // vehicle/tripType/durationDays 포함: 같은 경로·날짜·인원이라도 차종·편도왕복·박수가 다르면 별개 항목.
  // 2026-07-18: 옵션이 가격에 반영되면서 옵션 조합도 키에 포함 — 옵션만 다른 재담기가 조용히
  // 무시되지 않도록 (g=가이드 p=픽켓 s=카시트 n=야간).
  // 2026-12-16: 유효 시각이 있으면 n 은 시각으로(낡은 options.night 무시) — 같은 시각이 id 둘로 갈리지 않게. 가격·options 불변.
  // 2026-12-27: 밤 할증 시각이 21:00 으로 바뀌어도 id 의 n 은 옛 시각으로 센다. 시각이 id 끝에 있어 구별은 그대로이고,
  //   바꾸기 전에 담아 둔 같은 여정을 다시 담아도 두 줄이 되지 않는다. 값과는 상관없다.
  const o = booking.options || {};
  const night = pickupTime ? pickupTime >= '18:00' || pickupTime < '06:00' : o.night;
  const optSig = `g${o.licensedGuide ? 1 : 0}p${o.airportPicket ? 1 : 0}s${o.childSeat ? 1 : 0}n${night ? 1 : 0}`;
  const id = `charter-${resolved.productType}-${origin}-${dest}-${state.startDate || ''}-${state.paxCount || ''}-${vehicle || ''}-${resolved.tripType || ''}-${durationDays || ''}-${optSig}${pickupTime ? `-${pickupTime.replace(':', '')}` : ''}`;
  const displayName = state.startDate ? `${routeLabel} (${state.startDate})` : routeLabel;

  return { id, booking, displayName, priceKRW: resolved.priceKRW, priceUSD: charterUsdFromKrw(resolved.priceKRW) };
}
