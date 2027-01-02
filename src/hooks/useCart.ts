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
import type { CartItem } from '@/lib/cart-types';
import {
  getLocalCart, addToLocalCart, removeFromLocalCart, subscribeLocalCart,
} from '@/lib/cart-storage';

/** 회원 장바구니는 로그인했을 때만 불러온다. */
const memberCart = () => import('@/lib/cart-member');

export function useCart() {
  const { user } = useAuth();
  const userId = user?.uid;
  const [items, setItems] = useState<CartItem[]>(() => userId ? [] : getLocalCart());
  const [loading, setLoading] = useState(!!userId);
  const [previousUserId, setPreviousUserId] = useState(userId);
  if (previousUserId !== userId) {
    setPreviousUserId(userId);
    if (!userId || previousUserId) { // 다른 회원으로 바로 바뀌면 새 회원의 장바구니가 올 때까지 비워 둔다(앞 사람 것이 보이지 않게)
      setItems(userId ? [] : getLocalCart());
      setLoading(!!userId);
    }
  }

  // ── Firestore 실시간 구독 (로그인) / localStorage (게스트) ──
  useEffect(() => {
    if (!userId) return subscribeLocalCart(() => setItems(getLocalCart()));
    let cancelled = false;
    let stop: (() => void) | undefined;
    memberCart().then(({ subscribeMemberCart }) => {
      if (!cancelled) stop = subscribeMemberCart(userId, (list) => { setItems(list); setLoading(false); });
    }).catch((err) => {
      if (!cancelled) setLoading(false);
      console.warn('[useCart] subscription failed:', err);
    });
    return () => { cancelled = true; stop?.(); };
  }, [userId]);

  // ── 담기 ──
  const add = useCallback(async (item: Omit<CartItem, 'addedAt'>) => {
    const addedAt = Date.now();
    const full: CartItem = { ...item, addedAt, key: `${addedAt}-${Math.random().toString(36).slice(2)}` };
    if (userId) {
      try {
        await (await memberCart()).saveMemberItem(userId, full);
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
        await (await memberCart()).deleteMemberItem(userId, id);
      }
      catch (err) { console.warn('[useCart] remove failed:', err); }
    } else {
      setItems(removeFromLocalCart(id));
    }
  }, [userId]);

  // ── 비우기 ──
  const clear = useCallback(async () => {
    await Promise.all((userId ? items : getLocalCart()).map(i => remove(i.id)));
  }, [userId, items, remove]);

  const isInCart = useCallback((id: string) => items.some(i => i.id === id), [items]);

  return { items, loading, add, remove, clear, isInCart, count: items.length };
}
