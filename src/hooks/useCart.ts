/**
 * useCart — Guest(localStorage) + Login(Firestore) 통합 장바구니 훅.
 *
 * Guest: localStorage "COCO_CART" (cart-storage 모듈)
 * Login: Firestore users/{uid}/cart 서브컬렉션
 * 로그인 시: localStorage → Firestore 머지 후 클리어 (mergeGuestCart, 멱등).
 *   ⚠️ useWishlist 는 동일 머지를 "주석만" 두고 미구현 → 여기서 실제 구현 + 테스트
 *      (cart-storage.test.ts 가 머지·멱등 회귀 가드).
 *
 * ⚠️ priceKRW 는 표시 전용 (cart-types 참조). 결제(2차 PR)는 booking 키로 backend 재계산.
 */
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from './useAuth';
import { stripUndefined, type CartItem } from '@/lib/cart-types';
import {
  getLocalCart, addToLocalCart, removeFromLocalCart, clearLocalCart, mergeGuestCart, subscribeLocalCart,
} from '@/lib/cart-storage';

export function useCart() {
  const { user } = useAuth();
  const userId = user?.uid;
  const [items, setItems] = useState<CartItem[]>(() => userId ? [] : getLocalCart());
  const [loading, setLoading] = useState(!!userId);
  const [previousUserId, setPreviousUserId] = useState(userId);
  if (previousUserId !== userId) {
    setPreviousUserId(userId);
    if (!userId) {
      setItems(getLocalCart());
      setLoading(false);
    }
  }

  // ── Firestore 실시간 구독 (로그인) / localStorage (게스트) ──
  useEffect(() => {
    if (!userId) return subscribeLocalCart(() => setItems(getLocalCart()));
    const uid = userId;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      try {
        const [{ collection, doc, setDoc, onSnapshot, serverTimestamp }, { db }] = await Promise.all([
          import('firebase/firestore'), import('@/lib/firebase.js'),
        ]);
        if (cancelled) return;
        const colRef = collection(db, 'users', uid, 'cart');

        // 게스트 cart → 로그인 머지 (1회, 멱등). writer = Firestore setDoc 주입.
        // 차터는 booking 맵을 통째 교체(mergeFields) — merge:true 면 지운 짐/터미널이 남는다.
        void mergeGuestCart((item) => {
          const data = { ...stripUndefined(item), serverAddedAt: serverTimestamp() };
          const charter = typeof item.id === 'string' && item.id.startsWith('charter-')
            && !!item.booking && typeof item.booking.productType === 'string';
          return setDoc(
            doc(db, 'users', uid, 'cart', item.id), data,
            charter ? { mergeFields: Object.keys(data) } : { merge: true },
          );
        });

        unsubscribe = onSnapshot(colRef, (snap) => {
          if (cancelled) return;
          const list: CartItem[] = snap.docs.map(d => ({
            id: d.id,
            ...(d.data() as Omit<CartItem, 'id'>),
          }));
          list.sort((a, b) => b.addedAt - a.addedAt);
          setItems(list);
          setLoading(false);
        });
      } catch (err) {
        if (!cancelled) setLoading(false);
        console.warn('[useCart] subscription failed:', err);
      }
    })();
    return () => { cancelled = true; unsubscribe?.(); };
  }, [userId]);

  // ── 담기 ──
  const add = useCallback(async (item: Omit<CartItem, 'addedAt'>) => {
    const full: CartItem = { ...item, addedAt: Date.now() };
    if (userId) {
      try {
        const [{ doc, setDoc, serverTimestamp }, { db }] = await Promise.all([
          import('firebase/firestore'), import('@/lib/firebase.js'),
        ]);
        await setDoc(doc(db, 'users', userId, 'cart', item.id), {
          ...stripUndefined(full),
          serverAddedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('[useCart] add failed:', err);
      }
    } else {
      setItems(addToLocalCart(full));
    }
  }, [userId]);

  // ── 제거 ──
  const remove = useCallback(async (id: string) => {
    if (userId) {
      try {
        const [{ doc, deleteDoc }, { db }] = await Promise.all([
          import('firebase/firestore'), import('@/lib/firebase.js'),
        ]);
        await deleteDoc(doc(db, 'users', userId, 'cart', id));
      }
      catch (err) { console.warn('[useCart] remove failed:', err); }
    } else {
      setItems(removeFromLocalCart(id));
    }
  }, [userId]);

  // ── 비우기 ──
  const clear = useCallback(async () => {
    if (userId) {
      const uid = userId;
      try {
        const [{ doc, deleteDoc }, { db }] = await Promise.all([
          import('firebase/firestore'), import('@/lib/firebase.js'),
        ]);
        await Promise.all(items.map(i => deleteDoc(doc(db, 'users', uid, 'cart', i.id))));
      } catch (err) { console.warn('[useCart] clear failed:', err); }
    } else {
      clearLocalCart();
      setItems([]);
    }
  }, [userId, items]);

  const isInCart = useCallback((id: string) => items.some(i => i.id === id), [items]);

  return { items, loading, add, remove, clear, isInCart, count: items.length };
}
