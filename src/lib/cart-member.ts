/**
 * cart-member — 로그인한 회원의 장바구니(Firestore users/{uid}/cart). useCart 가 로그인했을 때만 불러온다(첫 화면 묶음에 넣지 않는다).
 */
import { collection, deleteDoc, doc, onSnapshot, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase.js';
import { cartLineKey, mergeGuestCart, subscribeLocalCart, withoutPaid } from './cart-storage';
import { stripUndefined, type CartItem } from './cart-types';
import { readPaymentRecovery } from './paymentRecovery';

const itemRef = (uid: string, id: string) => doc(db, 'users', uid, 'cart', id);

export const saveMemberItem = (uid: string, item: CartItem) => setDoc(itemRef(uid, item.id), { ...stripUndefined(item), serverAddedAt: serverTimestamp() });
export const deleteMemberItem = (uid: string, id: string) => deleteDoc(itemRef(uid, id));

/** 결제된 줄만 지운다. 그 사이 같은 상품을 새로 담았으면 남긴다. 오프라인이면 실패하고(나중에 몰래 지워지지 않는다) 다음에 열 때 다시 한다. */
const deletePaidItem = (uid: string, paid: CartItem) => runTransaction(db, async (tx) => {
  const now = await tx.get(itemRef(uid, paid.id));
  if (now.exists() && cartLineKey(now.data() as CartItem) === cartLineKey(paid)) tx.delete(now.ref);
});

/** 로그인 전에 담은 줄을 옮긴다. 같은 상품이 이미 있으면 나중에 담은 것만 남긴다(통째로 바꾼다 — 지운 짐이나 터미널이 섞이지 않게). */
const moveGuestItem = (uid: string, item: CartItem) => runTransaction(db, async (tx) => {
  const now = await tx.get(itemRef(uid, item.id));
  if (now.exists() && (now.data() as CartItem).addedAt >= item.addedAt) return;
  tx.set(itemRef(uid, item.id), { ...stripUndefined(item), serverAddedAt: serverTimestamp() });
});

/** 게스트 장바구니를 옮겨 담고, 회원 장바구니가 바뀔 때마다 알린다. @returns 그만 보기 */
export function subscribeMemberCart(uid: string, onItems: (items: CartItem[]) => void): () => void {
  // 결과를 모르는 결제의 줄은 옮기지 않는다: 옮기면 새로 담은 줄처럼 보여 한 번 더 낼 수 있다. 그 결제가 끝나면 아래 알림에서 다시 본다.
  const move = () => void mergeGuestCart((item) => moveGuestItem(uid, item), readPaymentRecovery('cart')?.lines);
  move();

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
  const stopPaid = subscribeLocalCart(() => { show(); move(); }); // 결제된 줄이 적히면 바로 가린다
  const stopCart = onSnapshot(collection(db, 'users', uid, 'cart'), (snap) => {
    all = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CartItem, 'id'>) }));
    all.sort((a, b) => b.addedAt - a.addedAt);
    show();
  });
  return () => { stopPaid(); stopCart(); };
}
