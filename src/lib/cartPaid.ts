/**
 * cartPaid — 결제된 줄과 끝난 주문의 표시, 그리고 이 브라우저의 표 (2027-01-02). 결제 화면(CartCheckout)만 불러온다.
 *
 * 결제된 줄은 지우기만 하면 다시 나타날 수 있다: 지우기가 실패하거나, 답을 기다리는 사이 로그인해 회원 장바구니로 옮겨 간다.
 * 그래서 "이 줄은 결제됐다"를 이 브라우저에 적어 두고, 장바구니(cart-storage.ts · useCart.ts)는 적힌 줄을 가리고 지운다.
 * 적는 것은 담을 때 붙인 뜻 없는 표와 주문 번호뿐이다.
 */
import { CART_PAID_KEY, getLocalCart, readCartPaid, setLocalCart } from './cart-storage';

const MAX = 200;
const orderMark = (orderID: string) => `order:${orderID}`;

/** 이 줄들은 결제됐다. orderID 를 주면 그 주문이 확정으로 끝났다는 것도 적는다(늦게 온 "처리 중" 답을 믿지 않게). */
export function markCartPaid(lines: string[], orderID?: string) {
  const marks = [...lines, ...(orderID ? [orderMark(orderID)] : [])];
  try {
    localStorage.setItem(CART_PAID_KEY, JSON.stringify([...readCartPaid().filter((m) => !marks.includes(m)), ...marks].slice(-MAX)));
  } catch { /* 저장이 막힌 브라우저: 회원 것은 서버가 지우고, 남은 줄은 서버가 다시 청구하지 않는다 */ }
  try { setLocalCart(getLocalCart()); } catch { /* 위와 같다 */ }
}

export const isCartOrderSettled = (orderID: string) => readCartPaid().includes(orderMark(orderID));

const BROWSER_KEY = 'cocotrip:cart-browser';
let inPage = '';
/** 이 브라우저의 표. 새 주문을 만들 때 서버가 이 브라우저의 앞 주문을 찾아 닫게 한다(api/_shared/cart-checkout.js). 손님 정보는 없다. */
export function cartBrowserKey(): string {
  try { inPage = localStorage.getItem(BROWSER_KEY) || inPage; } catch { /* 아래 */ }
  inPage ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(BROWSER_KEY, inPage); } catch { /* 이 화면이 살아 있는 동안은 inPage */ }
  return inPage;
}
