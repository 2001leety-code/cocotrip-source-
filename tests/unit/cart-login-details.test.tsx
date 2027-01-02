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
  runTransaction: async (_db: unknown, run: (tx: unknown) => Promise<void>) => {
    const writes: [string, Doc][] = [];
    await run({ get: async (ref: string) => ({ exists: () => fs.store.has(ref), data: () => fs.store.get(ref) }), set: (ref: string, data: Doc) => { writes.push([ref, data]); } });
    for (const [ref, data] of writes) await fs.setDoc(ref, data, undefined);
  },
}));
vi.mock('@/lib/firebase.js', () => ({ db: {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

import { useCart } from '@/hooks/useCart';

async function loginWithGuest(item: Doc) {
  localStorage.setItem('COCO_CART', JSON.stringify([item]));
  const { unmount } = renderHook(() => useCart());
  await waitFor(() => expect(JSON.parse(localStorage.getItem('COCO_CART') || '[]')).toEqual([]));
  unmount();
}

describe('useCart login merge — charter booking replacement', () => {
  beforeEach(() => { fs.store.clear(); fs.calls.length = 0; localStorage.clear(); });

  it('clears stale luggage 2+5 / T2, keeps new T1 + time, no extra item', async () => {
    const ref = 'users/u1/cart/charter-air-1';
    fs.store.set(ref, {
      id: 'charter-air-1', displayName: 'old', addedAt: 0,
      booking: { productType: 'airport_pickup', pickupTime: '08:00', airport: { terminal: 'T2', luggage: { small: 2, medium: 5 } } },
    });
    await loginWithGuest({
      id: 'charter-air-1', displayName: 'Airport', addedAt: 1,
      booking: { productType: 'airport_pickup', pickupTime: '09:30', airport: { terminal: 'T1' } },
    });
    expect(fs.store.size).toBe(1);
    expect(fs.store.get(ref)).toEqual({
      id: 'charter-air-1', displayName: 'Airport', addedAt: 1, serverAddedAt: 'TS',
      booking: { productType: 'airport_pickup', pickupTime: '09:30', airport: { terminal: 'T1' } },
    });
  });

  // 2027-01-02: 두 번 담은 것을 섞으면 어느 쪽도 아닌 예약이 된다 — 나중에 담은 것 하나만 남는다.
  it('a tour is replaced whole by the one added later, and kept whole when the member’s own is the later one', async () => {
    const ref = 'users/u1/cart/tour-1';
    fs.store.set(ref, { id: 'tour-1', addedAt: 1, booking: { productType: 'tour_hourly', memo: 'old' } });
    const guest = { id: 'tour-1', displayName: 'Tour', addedAt: 2, booking: { productType: 'tour_hourly', tourId: 't' } };
    await loginWithGuest(guest);
    expect(fs.store.get(ref)).toEqual({ ...guest, serverAddedAt: 'TS' });
    const later = { id: 'tour-1', addedAt: 3, booking: { productType: 'tour_hourly', memo: 'from the phone' } };
    fs.store.set(ref, later);
    await loginWithGuest(guest);
    expect(fs.store.get(ref)).toEqual(later);
  });

});
