// 장바구니에 담긴 항공편 조회값의 기한 (순수 함수).
//
// 담긴 사본은 담은 때의 값 그대로라, 나중에 결제하면 바뀌기 전 터미널·도착 시각이 기사에게 간다(2027-01-02 시험 결제에서 확인).
// 담을 때 조회가 채운 값만 booking.flightLookup 에 표시해 두고, 결제할 때마다 여기서 기한을 본다.
// 표시가 없는 줄(옛 장바구니, 손님이 직접 넣은 값, 공항 픽업이 아닌 상품)은 그대로 돌려준다.
import type { CartItem } from './cart-types';

/** 이 줄의 조회값 기한이 지났는가. */
export function cartLookupExpired(item: CartItem, now: number): boolean {
  const lookup = item.booking && item.booking.flightLookup;
  return !!lookup && lookup.expiresAt <= now;
}

/** 다음에 지날 기한. 없으면 Infinity. */
export function nextCartLookupExpiry(items: CartItem[], now: number): number {
  return Math.min(Infinity, ...items.flatMap((i) => (i.booking?.flightLookup && !cartLookupExpired(i, now) ? [i.booking.flightLookup.expiresAt] : [])));
}

/** 기한이 지나 터미널을 손님이 직접 골라야 하는 줄인가. */
export function cartTerminalToPick(item: CartItem, now: number): boolean {
  return cartLookupExpired(item, now) && !!item.booking.flightLookup?.terminal;
}

/**
 * 결제할 줄. 기한이 지났으면 조회가 채운 터미널·도착 시각만 뺀다(공항 칸과 기사가 읽는 메모 모두).
 * @param picked 기한이 지난 뒤 손님이 직접 고른 터미널
 */
export function payableCartItem(item: CartItem, now: number, picked?: 'T1' | 'T2'): CartItem {
  if (!cartLookupExpired(item, now)) return item;
  const { flightLookup, ...booking } = item.booking;
  const parts = (booking.memo || '').split(' | ');
  // 우리가 적은 조각은 손님 요청 글보다 앞에 있다 → 처음 나온 것 하나만 바꾼다.
  const swap = (from: string, to?: string) => {
    const at = parts.indexOf(from);
    if (at >= 0) parts.splice(at, 1, ...(to ? [to] : []));
  };
  if (flightLookup?.terminal) {
    swap(`Terminal: ${flightLookup.terminal}`, picked && `Terminal: ${picked}`);
    booking.airport = { ...booking.airport, terminal: picked };
  }
  if (flightLookup?.arrival) swap(flightLookup.arrival);
  return { ...item, booking: { ...booking, memo: parts.join(' | ') } };
}
