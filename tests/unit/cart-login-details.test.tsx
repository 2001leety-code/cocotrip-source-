// @vitest-environment jsdom
/**
 * 로그인 머지 — 같은 id 차터의 지운 짐/바뀐 터미널이 Firestore 에 남지 않는지 (합성 데이터, 원격 호출 없음).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

type Doc = Record<string, unknown>;
type Opts = { merge?: boolean; mergeFields?: string[] } | undefined;

const fs = vi.hoisted(() => {
  const store = new Map<string, Doc>();
  const isObj = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
  const deepMerge = (a: Doc, b: Doc): Doc => {
    const out: Doc = { ...a };
    for (const [k, v] of Object.entries(b)) {
      const prev = out[k];
      out[k] = isObj(prev) && isObj(v) ? deepMerge(prev, v) : v;
    }
    return out;
  };
  const calls: Opts[] = [];
  const setDoc = async (ref: string, data: Doc, opts: Opts) => {
    calls.push(opts);
    const prev = store.get(ref) || {};
    if (opts && opts.mergeFields) {
      const next: Doc = { ...prev };
      for (const f of opts.mergeFields) next[f] = data[f];
      store.set(ref, next);
    } else if (opts && opts.merge) {
      store.set(ref, deepMerge(prev, data));
    } else {
      store.set(ref, data);
    }
  };
  return { store, calls, setDoc };
});

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...p: string[]) => p.join('/'),
  collection: (_db: unknown, ...p: string[]) => p.join('/'),
  serverTimestamp: () => 'TS',
  onSnapshot: () => () => {},
  deleteDoc: async () => {},
  setDoc: fs.setDoc,
}));
vi.mock('@/lib/firebase.js', () => ({ db: {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

import { useCart } from '@/hooks/useCart';

async function loginWithGuest(item: Doc) {
  localStorage.setItem('COCO_CART', JSON.stringify([item]));
  const { unmount } = renderHook(() => useCart());
  await waitFor(() => expect(localStorage.getItem('COCO_CART')).toBeNull());
  unmount();
}

describe('useCart login merge — charter booking replacement', () => {
  beforeEach(() => { fs.store.clear(); fs.calls.length = 0; localStorage.clear(); });

  it('clears stale luggage 2+5 / T2, keeps new T1 + time + unrelated fields, no extra item', async () => {
    const ref = 'users/u1/cart/charter-air-1';
    fs.store.set(ref, {
      id: 'charter-air-1', displayName: 'old', note: 'keep-me',
      booking: { productType: 'airport_pickup', pickupTime: '08:00', airport: { terminal: 'T2', luggage: { small: 2, medium: 5 } } },
    });
    await loginWithGuest({
      id: 'charter-air-1', displayName: 'Airport', addedAt: 1,
      booking: { productType: 'airport_pickup', pickupTime: '09:30', airport: { terminal: 'T1' } },
    });
    expect(fs.store.size).toBe(1);
    expect(fs.store.get(ref)).toEqual({
      id: 'charter-air-1', displayName: 'Airport', addedAt: 1, note: 'keep-me', serverAddedAt: 'TS',
      booking: { productType: 'airport_pickup', pickupTime: '09:30', airport: { terminal: 'T1' } },
    });
  });

  it('non-charter keeps merge:true as before', async () => {
    const ref = 'users/u1/cart/tour-1';
    fs.store.set(ref, { id: 'tour-1', booking: { productType: 'tour_hourly', memo: 'old' } });
    await loginWithGuest({ id: 'tour-1', displayName: 'Tour', addedAt: 2, booking: { productType: 'tour_hourly', tourId: 't' } });
    expect(fs.calls).toEqual([{ merge: true }]);
    expect(fs.store.size).toBe(1);
    expect(fs.store.get(ref)).toMatchObject({ booking: { productType: 'tour_hourly', memo: 'old', tourId: 't' } });
  });
});
