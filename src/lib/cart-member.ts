/**
 * cart-member — 로그인한 회원의 장바구니(Firestore users/{uid}/cart). useCart 가 로그인했을 때만 불러온다(첫 화면 묶음에 넣지 않는다).
 */
import { collection, deleteDoc, doc, onSnapshot, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase.js';
import { cartLineKey, mergeGuestCart, subscribeLocalCart, withoutPaid } from './cart-storage';
import { stripUndefined, type CartItem } from './cart-types';

const itemRef = (uid: string, id: string) => doc(db, 'users', uid, 'cart', id);

export const saveMemberItem = (uid: string, item: CartItem) => setDoc(itemRef(uid, item.id), { ...stripUndefined(item), serverAddedAt: serverTimestamp() });
export const deleteMemberItem = (uid: string, id: string) => deleteDoc(itemRef(uid, id));

/** 결제된 줄만 지운다. 그 사이 같은 상품을 새로 담았으면 남긴다. 오프라인이면 실패하고(나중에 몰래 지워지지 않는다) 다음에 열 때 다시 한다. */
const deletePaidItem = (uid: string, paid: CartItem) => runTransaction(db, async (tx) => {
  const now = await tx.get(itemRef(uid, paid.id));
  if (now.exists() && cartLineKey(now.data() as CartItem) === cartLineKey(paid)) tx.delete(now.ref);
});

/** 게스트 장바구니를 옮겨 담고, 회원 장바구니가 바뀔 때마다 알린다. @returns 그만 보기 */
export function subscribeMemberCart(uid: string, onItems: (items: CartItem[]) => void): () => void {
  // 게스트 cart → 로그인 머지 (1회, 멱등). writer = Firestore setDoc 주입.
  // 차터는 booking 맵을 통째 교체(mergeFields) — merge:true 면 지운 짐/터미널이 남는다.
  void mergeGuestCart((item) => {
    const data = { ...stripUndefined(item), serverAddedAt: serverTimestamp() };
    const charter = typeof item.id === 'string' && item.id.startsWith('charter-')
      && !!item.booking && typeof item.booking.productType === 'string';
    return setDoc(itemRef(uid, item.id), data, charter ? { mergeFields: Object.keys(data) } : { merge: true });
  });

  let all: CartItem[] | null = null;
  const tried = new Set<string>();
  // 결제된 줄은 가리고 지운다. 지우기가 거절돼도 되풀이하지 않게 한 번씩만(다음에 열 때 다시 한다).
  const show = () => {
    if (!all) return;
    const left = withoutPaid(all);
    for (const item of all) {
      if (left.includes(item) || tried.has(cartLineKey(item))) continue;
      tried.add(cartLineKey(item));
      deletePaidItem(uid, item).catch((err) => console.warn('[cart-member] paid item not removed:', err));
    }
    onItems(left);
  };
  const stopPaid = subscribeLocalCart(show); // 결제된 줄이 적히면 바로 가린다
  const stopCart = onSnapshot(collection(db, 'users', uid, 'cart'), (snap) => {
    all = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CartItem, 'id'>) }));
    all.sort((a, b) => b.addedAt - a.addedAt);
    show();
  });
  return () => { stopPaid(); stopCart(); };
}
