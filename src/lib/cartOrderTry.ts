/**
 * cartOrderTry — 답을 못 받은 장바구니 주문 요청의 표 (2027-01-02).
 *
 * 서버는 주문을 만들었는데 답만 끊기면 화면은 주문 번호를 모른다. 그 주문이 잡은 투어 자리 때문에 손님이 자기 자리에 막혀
 * 최대 10분 매진 안내를 받았다. 그래서 요청마다 아무 뜻 없는 표를 하나 보내고, 답을 못 받은 표는 다음 요청에 함께 보낸다.
 * 서버는 그 표로 잡은 자리만 먼저 돌려놓는다. 번호가 손님에게 온 적이 없는 주문이라 청구될 수 없다.
 * 새로고침해도 남게 이 탭의 sessionStorage 에 둔다. 손님 정보는 없다.
 */
const KEY = 'cocotrip:cart-order-unanswered';
const MAX = 5;
let inPage: string[] = []; // sessionStorage 가 막힌 브라우저

function read(): string[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) || '[]');
    if (Array.isArray(raw) && raw.length) return raw.filter((v) => typeof v === 'string');
  } catch { /* 아래 */ }
  return inPage;
}
function write(keys: string[]) {
  inPage = keys;
  try {
    if (keys.length) sessionStorage.setItem(KEY, JSON.stringify(keys));
    else sessionStorage.removeItem(KEY);
  } catch { /* inPage 가 대신한다 */ }
}

/** 보내기 직전에 부른다 — 답이 오기 전에 화면이 사라져도 표가 남는다. */
export function startCartOrderTry(): { key: string; unanswered: string[] } {
  const unanswered = read();
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  write([...unanswered, key].slice(-MAX));
  return { key, unanswered };
}

/** 서버 답을 읽었다. 주문이 만들어졌으면 앞의 표도 다 정리됐고, 거절이면 이 표만 지운다(앞 주문은 아직 만드는 중일 수 있다). */
export function cartOrderAnswered(key: string, made: boolean) {
  write(made ? [] : read().filter((k) => k !== key));
}

/**
 * 결제 기록에 적는 줄 표시. id 에는 손님이 적은 목적지가 들어갈 수 있어 그대로 적지 않는다.
 * 같은 줄인지 견주는 데만 쓴다.
 */
export function cartLineMark(id: string): string {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < id.length; i += 1) {
    const c = id.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 13;
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
