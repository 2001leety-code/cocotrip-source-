// 차터 손님이 5단계에 적은 것 → 예약 메모 조각 (순수 함수).
//
// 2026-12-23: 바로 결제의 예약에는 선택 항목·요청 글·보호자 동의만 남고, 필수로 받은 전화번호와 만나는 곳(호텔),
//   메신저·항공편·짐·여러 날 일정의 마지막 날은 서버가 저장하지 않는 itineraryData 에만 실려 운영자·기사·시트
//   어디에도 닿지 않았다. 메모는 알림·기사 배차 글·시트·관리자 화면이 모두 읽는 한 칸이라 여기에 남긴다.
//   장바구니(charterCartItem.ts)도 같은 조각을 쓴다. 가격 키가 아니다.
import { forBooking } from './flightLookup';
import type { WizardState } from './types';
import { arrivalNeedsCheck } from '@/lib/sameFlight';
import { cartPickupText } from '../../../api/_shared/cart-ride-details.js';

/** 손님 글을 메모 한 조각에 담는다 — 조각을 나누는 ' | ' 와 줄바꿈이 새 조각을 만들지 못하게. */
function piece(v: unknown, max = 200): string {
  if (typeof v !== 'string') return '';
  return Array.from(v.replace(/[\s|<>]+/g, ' ').trim()).slice(0, max).join('').trim();
}

/**
 * 5단계 주소 칸의 뜻: 공항에서 타는 공항 픽업이면 내려 줄 곳(호텔), 그 밖에는 태우러 갈 곳.
 * 화면 이름표와 메모가 같이 쓴다 — 손님이 읽은 뜻과 기사가 읽는 뜻이 갈리지 않게.
 */
export function charterAddressIsDropoff(state: WizardState): boolean {
  return state.service === 'airport_transfer' && /^[A-Z]{3}$/.test(state.origin || '');
}

export function charterAddressMemo(state: WizardState): string {
  // 픽업 칸과 같은 정리(링크·숨은 글자·200자).
  // 지도 링크만 붙였으면 정리한 뒤 남는 글이 없다 → 필수 칸이 빈 채 지나가지 않게 그렇다고 적는다.
  const place = piece(cartPickupText(state.meetingPlace)) || (piece(state.meetingPlace) ? '(no usable address, ask the guest)' : '');
  if (!place) return '';
  return `${charterAddressIsDropoff(state) ? 'Drop-off address' : 'Pickup address'}: ${place}`;
}

export function charterMessengerMemo(state: WizardState): string {
  const id = piece(state.customerMessenger);
  return id ? `Messenger: ${id}` : '';
}

/**
 * 손님이 적은 비행기 도착 시각(HH:mm). 픽업 시각과 헷갈리지 않는 이름으로 남긴다.
 * 시각을 적은 뒤 편명을 바꾸고 확인하지 않았으면 그렇다고 같이 적는다 — 운영자·기사가 옛 비행기의 시각을 믿지 않게(기사 글 목록 OFFER_PARTS 와 같은 글).
 */
export function charterArrivalMemo(draft: WizardState): string {
  const state = forBooking(draft);
  if (state.service !== 'airport_transfer' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(state.flightArrivalTime || '')) return '';
  return `Flight arrives: ${state.flightArrivalTime}${arrivalNeedsCheck(state) ? ' (entered before the flight number changed)' : ''}`;
}

const LODGING: Record<string, string> = { seoul: 'Seoul', local: 'at the destination', daily_return: 'back to Seoul every day' };

/** 손님이 적은 편명 그대로(두 편을 적으면 둘 다). 아래 공항 칸의 12자 제한과 상관없이 공항 픽업이면 늘 남긴다. */
export function charterFlightMemo(state: WizardState): string {
  if (state.service !== 'airport_transfer') return '';
  const flight = piece(state.airport && state.airport.flightNumber); // 입력 칸과 같은 200자
  return flight ? `Flight: ${flight}` : '';
}

/** 여러 날 일정만: 마지막 날과 숙소 위치. */
export function charterMultiDayMemo(state: WizardState): string[] {
  if (state.service !== 'multi_day') return [];
  const lodging = state.lodgingLocation ? LODGING[state.lodgingLocation] || piece(state.lodgingCustom) : '';
  return [state.endDate ? `Last day: ${state.endDate}` : '', lodging ? `Stay: ${lodging}` : ''].filter(Boolean);
}

/** 바로 결제의 공항 칸(터미널·편명·짐). 공항 픽업이 아니면 앞서 고르다 남은 값을 보내지 않는다. */
export function charterAirportDetails(state: WizardState) {
  if (state.service !== 'airport_transfer' || !state.airport) return undefined;
  const { terminal, flightNumber, luggage } = state.airport;
  // 칸 길이를 넘으면 자르지 않고 뺀다 — 잘린 편명은 다른 비행기로 읽힌다. 적은 그대로는 메모에 남는다.
  const typed = piece(flightNumber);
  const flight = typed.length <= 12 ? typed : '';
  const out = {
    ...(state.origin === 'ICN' && terminal ? { terminal } : {}),
    ...(flight ? { flightNumber: flight } : {}),
    ...(luggage ? { luggage } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/**
 * 바로 결제 예약 메모에 남길 손님 정보. 연락처를 맨 앞에 — 관리자 상세 화면은 메모를 300자에서 자른다.
 * 터미널·편명·짐도 적는다: 기사 배차 글은 예약의 공항 칸을 읽지 않고 메모만 읽는다.
 */
export function charterGuestMemo(state: WizardState): string {
  const phone = piece(state.customerPhone, 40);
  const air = charterAirportDetails(state);
  const bags = air && air.luggage ? air.luggage : {};
  const luggage = ([['S', bags.small], ['M', bags.medium], ['L', bags.large]] as const)
    .filter(([, n]) => typeof n === 'number' && n > 0).map(([size, n]) => `${size}${n}`).join(' ');
  return [
    phone ? `Phone: ${phone}` : '',
    charterMessengerMemo(state),
    charterAddressMemo(state),
    ...charterMultiDayMemo(state),
    air && air.terminal ? `Terminal: ${air.terminal}` : '',
    charterFlightMemo(state),
    charterArrivalMemo(state),
    luggage ? `Luggage: ${luggage}` : '',
  ].filter(Boolean).join(' | ');
}
