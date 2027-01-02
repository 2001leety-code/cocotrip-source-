// @vitest-environment jsdom
// 2027-01-02: 장바구니 결제의 세 경우 — 기다리는 사이 계정이 바뀜 · 결제하는 사이 더 담음 · 주문 답만 끊김. 합성 데이터, 원격 호출 없음.
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Who = { uid: string; email: string; getIdToken: () => Promise<string> } | null;
const fake = vi.hoisted(() => ({
  auth: { currentUser: null as unknown },
  listeners: new Set<(u: unknown) => void>(),
  docs: new Map<string, Record<string, unknown>>(),
  watchers: new Set<() => void>(),
}));
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => { fake.listeners.add(cb); cb(fake.auth.currentUser); return () => fake.listeners.delete(cb); } }));
vi.mock('@/lib/firebase-auth', () => ({ auth: fake.auth, signInWithGoogle: vi.fn() }));
vi.mock('@/lib/firebase.js', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: (_d: unknown, ...p: string[]) => p.join('/'), doc: (_d: unknown, ...p: string[]) => p.join('/'), serverTimestamp: () => 'TS',
  setDoc: async (ref: string, data: Record<string, unknown>) => { fake.docs.set(ref, data); fake.watchers.forEach((w) => w()); },
  deleteDoc: async (ref: string) => { fake.docs.delete(ref); fake.watchers.forEach((w) => w()); },
  onSnapshot: (col: string, cb: (s: unknown) => void) => {
    const send = () => cb({ docs: [...fake.docs].filter(([k]) => k.startsWith(`${col}/`)).map(([k, v]) => ({ id: k.slice(col.length + 1), data: () => v })) });
    fake.watchers.add(send); send();
    return () => fake.watchers.delete(send);
  },
}));

import { CartCheckout } from '../../src/components/CartCheckout';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { useCart } from '../../src/hooks/useCart';
import { addToLocalCart, getLocalCart, setLocalCart } from '../../src/lib/cart-storage';
import { cartLineMark } from '../../src/lib/cartOrderTry';
import { readPaymentRecovery } from '../../src/lib/paymentRecovery';
import type { CartItem } from '../../src/lib/cart-types';

const tour = (id: string, addedAt = 1): CartItem => ({ id, displayName: `Synthetic ${id}`, addedAt, priceKRW: 337500, booking: { productType: 'charter_seoul_city', passengers: 2, dateStart: '2030-01-25' } });
const member = (uid: string): Who => ({ uid, email: `${uid}@example.invalid`, getIdToken: async () => `token-${uid}` });
const signIn = (who: Who) => act(async () => { fake.auth.currentUser = who; fake.listeners.forEach((l) => l(who)); });
const flush = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { const view = render(<MemoryRouter><LanguageProvider><CartCheckout onClose={() => {}} /></LanguageProvider></MemoryRouter>); await flush(); return view; };
const pay = () => screen.getByRole('button', { name: 'Confirm & pay' }) as HTMLButtonElement;
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); await flush(); };

type Buttons = { createOrder: () => string; onApprove: (d: { orderID: string }) => Promise<void> };
let buttons: Buttons[];
let orders: number;
let capture: (orderID: string) => unknown;
const posts = (path: string) => vi.mocked(fetch).mock.calls.filter(([u]) => u === path).map(([, i]) => ({ body: JSON.parse(String(i?.body)), token: new Headers(i?.headers).get('Authorization') }));
const created = () => posts('/api/createCartOrder');
const final = (orderID: string) => ({ ok: true, finalized: true, data: { orderID, lineCount: 1 } });
const approve = async (n: number, orderID: string) => { await act(async () => { buttons[n].createOrder(); await buttons[n].onApprove({ orderID }); }); await flush(); };
/** Holds the next create request on the way back: the server made the order, the answer is not here yet. */
function holdNextCreate() {
  const answer = vi.mocked(fetch).getMockImplementation()!;
  const held = { arrive: () => {}, lose: () => {} };
  vi.mocked(fetch).mockImplementationOnce(async (...args) => {
    await new Promise<void>((ok, no) => { held.arrive = ok; held.lose = () => no(new TypeError('Failed to fetch')); });
    return answer(...args);
  });
  return held;
}

beforeEach(() => {
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'synthetic'); vi.stubEnv('VITE_PAYPAL_ENV', 'live');
  localStorage.setItem('cocotrip_lang', 'en');
  buttons = []; orders = 0; capture = final;
  fake.auth.currentUser = null; fake.docs.clear();
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: Buttons) => { buttons.push(cfg); return { render: () => {} }; } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify(url === '/api/createCartOrder'
    ? { ok: true, data: { orderID: `ORDER${++orders}`, usdAmount: '250.00', totalKRW: 337500 } }
    : capture(JSON.parse(String(init?.body)).orderID)), { status: 200, headers: { 'Content-Type': 'application/json' } })));
});
afterEach(() => {
  cleanup(); localStorage.clear(); sessionStorage.clear(); fake.listeners.clear(); fake.watchers.clear(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  delete (window as unknown as { paypal?: unknown }).paypal;
});

describe('the account changes in another tab while the earlier order is still being made', () => {
  it.each([
    ['another member', member('b')],
    ['signed out', null],
  ])('%s: the first person’s trip is never sent as the new account’s order', async (_n, next) => {
    fake.docs.set('users/a/cart/t1', tour('t1') as unknown as Record<string, unknown>);
    fake.docs.set('users/b/cart/t2', tour('t2') as unknown as Record<string, unknown>);
    fake.auth.currentUser = member('a');
    const first = holdNextCreate();
    await open();
    await press(pay());
    cleanup(); await open();
    await press(pay()); // waits for the first one
    expect(created()).toHaveLength(1);
    await signIn(next); await flush();
    await act(async () => { first.arrive(); }); await flush();
    expect(created()).toHaveLength(1);
    expect(buttons).toHaveLength(0);
    expect(screen.getByText(/The signed-in account changed/)).toBeTruthy();
    expect(screen.queryByText('Synthetic t1')).toBeNull();
    if (next) { // after looking at their own cart, the new member can pay it
      await press(pay());
      expect(created()[1]).toMatchObject({ token: 'Bearer token-b', body: { userEmail: 'b@example.invalid', items: [{ id: 't2' }] } });
    }
  });

  it('a guest who signed in meanwhile stops too; the same account goes on', async () => {
    setLocalCart([tour('t1')]);
    for (const [who, sent] of [[member('a'), 1], [null, 2]] as const) {
      vi.mocked(fetch).mockClear(); fake.auth.currentUser = null;
      const first = holdNextCreate();
      await open(); await press(pay()); cleanup(); await open(); await press(pay());
      fake.auth.currentUser = who; // this page has not drawn the change yet
      await act(async () => { first.arrive(); }); await flush();
      expect(created()).toHaveLength(sent);
      cleanup();
    }
  });

  it('a member never sees the previous member’s cart while their own is loading', async () => {
    fake.docs.set('users/a/cart/t1', tour('t1') as unknown as Record<string, unknown>);
    fake.auth.currentUser = member('a');
    const { result } = renderHook(() => useCart());
    await flush();
    expect(result.current.items.map((i) => i.id)).toEqual(['t1']);
    act(() => { fake.auth.currentUser = member('b'); fake.listeners.forEach((l) => l(fake.auth.currentUser)); });
    expect(result.current).toMatchObject({ items: [], loading: true });
  });
});

describe('something is added to the cart while the payment runs', () => {
  it('guest: only the paid line leaves the cart', async () => {
    setLocalCart([tour('t1')]);
    await open(); await press(pay());
    act(() => { addToLocalCart(tour('t2', 2)); });
    await approve(0, 'ORDER1');
    expect(screen.getByText('Booking confirmed!')).toBeTruthy();
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
  });

  it('member: only the paid line leaves the cart, also when the other device added first', async () => {
    fake.docs.set('users/a/cart/t1', tour('t1') as unknown as Record<string, unknown>);
    fake.auth.currentUser = member('a');
    const first = holdNextCreate();
    await open(); await press(pay());
    await act(async () => { fake.docs.set('users/a/cart/t2', tour('t2', 2) as unknown as Record<string, unknown>); fake.watchers.forEach((w) => w()); });
    await act(async () => { first.arrive(); }); await flush(); // the PayPal button is drawn with both lines in the cart
    await approve(0, 'ORDER1');
    expect([...fake.docs.keys()]).toEqual(['users/a/cart/t2']);
  });

  it('the paid lines are remembered over a reload, and under review they leave once', async () => {
    setLocalCart([tour('charter-day-Synthetic typed address'), tour('t3')]);
    capture = () => { throw new TypeError('connection lost'); };
    await open(); await press(pay());
    await approve(0, 'ORDER1');
    expect(readPaymentRecovery('cart')).toMatchObject({ orderID: 'ORDER1', lines: [cartLineMark('charter-day-Synthetic typed address'), cartLineMark('t3')] });
    expect(JSON.stringify(Object.entries(localStorage).filter(([k]) => k.includes('recovery')))).not.toContain('typed address');
    cleanup();
    addToLocalCart(tour('t2', 2));
    capture = (orderID) => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID, flow: 'cart', paymentStatus: 'CAPTURED', bookingStatus: 'PAYMENT_REVIEW', paymentCaptured: true, finalized: false });
    await open();
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
    cleanup(); await open();
    capture = final;
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
    expect(readPaymentRecovery('cart')).toBeNull();
  });

  it('a record without a line list (made before this change) still empties the cart', async () => {
    setLocalCart([tour('t1')]);
    localStorage.setItem('cocotrip:payment-recovery:cart', JSON.stringify({ orderID: 'OLD1', flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', review: false, updatedAt: 1 }));
    await open();
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(getLocalCart()).toEqual([]);
  });
});

describe('the order was made but its answer was lost', () => {
  const keys = (n: number) => { const { tryKey, unansweredTries } = created()[n].body; return { tryKey, unansweredTries }; };
  it('names the unanswered request next time, also after a reload, and stops once an order arrived', async () => {
    setLocalCart([tour('t1')]);
    const first = holdNextCreate();
    await open(); await press(pay());
    expect(keys(0)).toEqual({ tryKey: expect.stringMatching(/^[a-f0-9]{32}$/), unansweredTries: [] });
    await act(async () => { first.lose(); }); await flush();
    cleanup(); await open(); // as after a reload: only the tab's storage is left
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, code: 'SLOT_FULL', error: 'x' }), { status: 409 }));
    await press(pay()); // the first request may still be running on the server: a refusal keeps its name
    await press(pay());
    expect(keys(1).unansweredTries).toEqual([keys(0).tryKey]);
    expect(keys(2).unansweredTries).toEqual([keys(0).tryKey]);
    expect(new Set([0, 1, 2].map((n) => keys(n).tryKey)).size).toBe(3);
    cleanup(); await open();
    await press(pay());
    expect(keys(3).unansweredTries).toEqual([]);
    expect(created()[3].body.replacesOrderID).toBe('ORDER1');
  });

  it('an answer that is not readable counts as lost; a browser without tab storage still remembers on this page', async () => {
    setLocalCart([tour('t1')]);
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage) { throw new Error('blocked'); });
    vi.mocked(fetch).mockResolvedValueOnce(new Response('<html>504</html>', { status: 504 }));
    await open(); await press(pay()); await press(pay());
    set.mockRestore();
    expect(keys(1).unansweredTries).toEqual([keys(0).tryKey]);
  });
});
