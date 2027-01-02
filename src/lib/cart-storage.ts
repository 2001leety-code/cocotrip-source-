/**
 * cart-storage — 장바구니 localStorage 영속 + 게스트→로그인 머지 (순수 모듈).
 *
 * useCart 훅에서 분리 → renderHook 없이 단위 테스트 가능 (cart-storage.test.ts).
 * 머지는 writer 콜백을 주입받아 Firestore 의존성 없이 검증 (useWishlist 가 주석만
 * 두고 미구현한 부분 = 여기서 실제 구현 + 테스트).
 */
import type { CartItem, CartItemBooking } from './cart-types';

export const CART_LS_KEY = 'COCO_CART';
const CART_CHANGED_EVENT = 'cocotrip:cart-changed';
/** 이 브라우저에서 결제된 줄의 표(cartPaid.ts 가 적는다). */
export const CART_PAID_KEY = 'cocotrip:cart-paid';

/** 줄의 표. 표가 생기기 전에 담은 줄은 담은 시각으로 갈음한다. */
export const cartLineKey = (item: CartItem) => item.key || String(item.addedAt);

export function readCartPaid(): string[] {
  try { return ([] as string[]).concat(JSON.parse(localStorage.getItem(CART_PAID_KEY) || '[]')); } catch { return []; }
}
/** 이미 결제된 줄은 장바구니에 있어도 없는 것으로 본다 — 지우기가 실패했거나 결제하는 사이 로그인해 옮겨 간 줄. */
export function withoutPaid(items: CartItem[]): CartItem[] {
  const paid = readCartPaid();
  return items.filter((item) => !paid.includes(cartLineKey(item)));
}

/** Same-tab writers and other tabs must refresh every mounted guest cart hook. */
export function subscribeLocalCart(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea && event.storageArea !== localStorage) return;
    if (event.key === CART_LS_KEY || event.key === CART_PAID_KEY || event.key === null) onChange();
  };
  window.addEventListener(CART_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CART_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function getLocalCart(): CartItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_LS_KEY) || '[]');
    return Array.isArray(raw) ? withoutPaid(raw) : [];
  } catch { return []; }
}

export function setLocalCart(items: CartItem[]) {
  localStorage.setItem(CART_LS_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}

export function clearLocalCart() {
  try {
    localStorage.removeItem(CART_LS_KEY);
    window.dispatchEvent(new Event(CART_CHANGED_EVENT));
  } catch { /* noop */ }
}

/**
 * 같은 차터 cart id 인데 탑승 세부(픽업 장소 · T1/T2 · 짐 개수, 지움 포함)만 바뀌었는지.
 * id 는 요금/경로/시각만 담아 이 값들이 바뀌어도 같다 → 무시하지 말고 교체해야 한다.
 */
export function charterRideDetailsChanged(
  prev: Pick<CartItem, 'id' | 'booking'>,
  next: Pick<CartItem, 'id' | 'booking'>,
): boolean {
  if (prev.id !== next.id || !next.id.startsWith('charter-')) return false;
  const a: Partial<CartItemBooking> = prev.booking || {};
  const b: Partial<CartItemBooking> = next.booking || {};
  if (a.productType !== b.productType) return false;
  const la = (a.airport && a.airport.luggage) || {};
  const lb = (b.airport && b.airport.luggage) || {};
  return a.pickupLocation !== b.pickupLocation
    || a.stopCount !== b.stopCount // 들르는 곳 수가 없던 옛 줄은 다시 담으면 새 줄로 바뀐다 — 안 바뀌면 결제가 계속 거절된다
    || (a.airport && a.airport.terminal) !== (b.airport && b.airport.terminal)
    // 다시 조회했거나 손님이 직접 고른 값 — 같은 터미널이어도 옛 기한이나 "조회가 채웠다"는 표시가 남지 않게
    || a.flightLookup?.expiresAt !== b.flightLookup?.expiresAt
    || a.flightLookup?.terminal !== b.flightLookup?.terminal
    || a.flightLookup?.arrival !== b.flightLookup?.arrival
    || la.small !== lb.small || la.medium !== lb.medium || la.large !== lb.large;
}

/** 게스트 담기 — 중복 id 무시, 단 차터 탑승 세부가 바뀌면 그 줄을 제자리 교체. @returns 갱신된 목록 */
export function addToLocalCart(item: CartItem): CartItem[] {
  const list = getLocalCart();
  const idx = list.findIndex(i => i.id === item.id);
  if (idx === -1) {
    list.unshift(item);
    setLocalCart(list);
  } else if (charterRideDetailsChanged(list[idx], item)) {
    list[idx] = item;
    setLocalCart(list);
  }
  return getLocalCart();
}

/** 게스트 제거. @returns 갱신된 목록 */
export function removeFromLocalCart(id: string): CartItem[] {
  const list = getLocalCart().filter(i => i.id !== id);
  setLocalCart(list);
  return list;
}

/**
 * 게스트 cart → 로그인 머지. writer(item) 로 각 항목 영속화(Firestore setDoc 주입).
 * 성공 후 localStorage 클리어 → 재호출 시 빈 목록 = 멱등 (재머지 없음).
 * 개별 writer 실패는 무시하고 나머지 진행 (best-effort), 끝에 항상 클리어.
 * @returns 머지 시도한 항목 수
 */
export async function mergeGuestCart(writer: (item: CartItem) => Promise<void>): Promise<number> {
  const localItems = getLocalCart();
  if (localItems.length === 0) return 0;
  for (const item of localItems) {
    try { await writer(item); }
    catch (err) { console.warn('[cart-storage] merge writer failed:', err); }
  }
  clearLocalCart();
  return localItems.length;
}
