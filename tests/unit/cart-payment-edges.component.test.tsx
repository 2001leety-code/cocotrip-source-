// @vitest-environment jsdom
// 2027-01-02: 장바구니 결제 — 계정이 바뀜 · 결제하는 사이 더 담거나 로그인함 · 지우기 실패 · 늦게 온 답 · 이미 낸 줄. 합성 데이터, 원격 호출 없음.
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
  deletes: [] as string[],
  denied: false,
}));
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => { fake.listeners.add(cb); cb(fake.auth.currentUser); return () => fake.listeners.delete(cb); } }));
vi.mock('@/lib/firebase-auth', () => ({ auth: fake.auth, signInWithGoogle: vi.fn() }));
vi.mock('@/lib/firebase.js', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: (_d: unknown, ...p: string[]) => p.join('/'), doc: (_d: unknown, ...p: string[]) => p.join('/'), serverTimestamp: () => 'TS',
  setDoc: async (ref: string, data: Record<string, unknown>) => { fake.docs.set(ref, data); fake.watchers.forEach((w) => w()); },
  deleteDoc: async (ref: string) => { fake.deletes.push(ref); if (fake.denied) throw new Error('permission-denied'); fake.docs.delete(ref); fake.watchers.forEach((w) => w()); },
  runTransaction: async (_d: unknown, run: (tx: unknown) => Promise<void>) => run({
    get: async (ref: string) => ({ ref, exists: () => fake.docs.has(ref), data: () => fake.docs.get(ref) }),
    set: (ref: string, data: Record<string, unknown>) => { if (fake.denied) throw new Error('permission-denied'); fake.docs.set(ref, data); fake.watchers.forEach((w) => w()); },
    delete: (ref: string) => { fake.deletes.push(ref); if (fake.denied) throw new Error('permission-denied'); fake.docs.delete(ref); fake.watchers.forEach((w) => w()); },
  }),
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
import { markCartPaid } from '../../src/lib/cartPaid';
import { CartPanel } from '../../src/components/CartButton';
import { readPaymentRecovery } from '../../src/lib/paymentRecovery';
import type { CartItem } from '../../src/lib/cart-types';

const tour = (id: string, addedAt = 1): CartItem => ({ id, displayName: `Synthetic ${id}`, addedAt, priceKRW: 337500, booking: { productType: 'charter_seoul_city', passengers: 2, dateStart: '2030-01-25' }, key: `${addedAt}-${id.slice(0, 20).replace(/\W/g, '')}` });
const inCart = (uid: string, ...items: CartItem[]) => items.forEach((i) => fake.docs.set(`users/${uid}/cart/${i.id}`, i as unknown as Record<string, unknown>));
const cartOf = (uid: string) => [...fake.docs].filter(([k]) => k.startsWith(`users/${uid}/cart/`)).map(([, v]) => v.key);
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
/** The server names the lines of the order it was paid for. */
const linesOf = (orderID: string) => created()[Number(orderID.slice(5)) - 1]?.body.items.map((i: CartItem) => i.key) || [];
const final = (orderID: string) => ({ ok: true, finalized: true, data: { orderID, lineCount: 1 }, lines: linesOf(orderID) });
const approve = async (n: number, orderID: string) => { await act(async () => { buttons[n].createOrder(); await buttons[n].onApprove({ orderID }); }); await flush(); };
/** Holds the next create request on the way back: the server made the order, the answer is not here yet. */
function holdNext() {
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
  fake.auth.currentUser = null; fake.docs.clear(); fake.deletes = []; fake.denied = false;
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: Buttons) => { buttons.push(cfg); return { render: () => {} }; } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify(url === '/api/createCartOrder'
    ? { ok: true, data: { orderID: `ORDER${++orders}`, usdAmount: '250.00', totalKRW: 337500 } }
    : capture(JSON.parse(String(init?.body)).orderID)), { status: 200, headers: { 'Content-Type': 'application/json' } })));
});
afterEach(() => {
  cleanup(); localStorage.clear(); sessionStorage.clear(); fake.listeners.clear(); fake.watchers.clear(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  delete (window as unknown as { paypal?: unknown }).paypal;
});

describe('the account changes in another tab after the order was sent', () => {
  const CHANGED = /The signed-in account changed/;
  it.each([
    ['another member', member('b')],
    ['signed out', null],
  ])('%s, PayPal button on screen: the first person’s trip leaves the screen and can no longer be charged', async (_n, next) => {
    inCart('a', tour('t1')); inCart('b', tour('t2'));
    fake.auth.currentUser = member('a');
    await open(); await press(pay());
    expect(screen.getByText('Synthetic t1')).toBeTruthy();
    await signIn(next); await flush();
    expect(screen.queryByText('Synthetic t1')).toBeNull();
    expect(screen.getByText(CHANGED)).toBeTruthy();
    await approve(0, 'ORDER1'); // the PayPal window was still open
    expect(posts('/api/captureCartOrder')).toHaveLength(0);
    if (next) { // after looking at their own cart, the new member can pay it
      await press(pay());
      expect(created()[1]).toMatchObject({ token: 'Bearer token-b', body: { userEmail: 'b@example.invalid', items: [{ id: 't2' }] } });
    }
  });

  it.each([['another member', member('b')], ['signed out', null]])('%s, while the order is being made: no payment opens for it', async (_n, next) => {
    inCart('a', tour('t1'));
    fake.auth.currentUser = member('a');
    const first = holdNext();
    await open(); await press(pay());
    await signIn(next); await flush();
    await act(async () => { first.arrive(); }); await flush();
    expect(buttons).toHaveLength(0);
    expect(screen.queryByText('Synthetic t1')).toBeNull();
    expect(screen.getByText(CHANGED)).toBeTruthy();
  });

  it('the screen has not drawn the change yet: neither an order nor a charge goes out', async () => {
    setLocalCart([tour('t1')]);
    await open();
    fake.auth.currentUser = member('a');
    await press(pay());
    expect(created()).toHaveLength(0);
    fake.auth.currentUser = null;
    await press(pay());
    fake.auth.currentUser = member('a');
    await approve(0, 'ORDER1');
    expect(posts('/api/captureCartOrder')).toHaveLength(0);
    expect(screen.getByText(CHANGED)).toBeTruthy();
  });

  it('in the cart panel the notice is still there after the new member’s cart was loaded', async () => {
    vi.stubEnv('VITE_FEATURE_CART', 'true');
    inCart('a', tour('t1')); inCart('b', tour('t2'));
    fake.auth.currentUser = member('a');
    render(<MemoryRouter><LanguageProvider><CartPanel /></LanguageProvider></MemoryRouter>); await flush();
    await press(screen.getByRole('button', { name: /cart/i }));
    await press(screen.getByRole('button', { name: /checkout/i }));
    await act(async () => { await import('../../src/components/CartCheckout'); }); await flush();
    await press(pay());
    await signIn(member('b')); await flush();
    expect(screen.getByText(CHANGED)).toBeTruthy();
    expect(screen.queryByText('Synthetic t1')).toBeNull();
    expect(screen.getByText('Synthetic t2')).toBeTruthy();
  });

  it('a result on screen is not turned into "nothing was charged"', async () => {
    inCart('a', tour('t1'));
    fake.auth.currentUser = member('a');
    capture = (orderID) => ({ ok: false, code: 'ORDER_CLOSED', closed: true, closedAs: 'refunding', orderID });
    await open(); await press(pay()); await approve(0, 'ORDER1');
    expect(screen.getByText(/refund is being processed/)).toBeTruthy();
    await signIn(null); await flush();
    expect(screen.queryByText(CHANGED)).toBeNull();
  });

  it('a member never sees the previous member’s cart while their own is loading', async () => {
    inCart('a', tour('t1'));
    fake.auth.currentUser = member('a');
    const { result } = renderHook(() => useCart());
    await flush();
    expect(result.current.items.map((i) => i.id)).toEqual(['t1']);
    act(() => { fake.auth.currentUser = member('b'); fake.listeners.forEach((l) => l(fake.auth.currentUser)); });
    expect(result.current).toMatchObject({ items: [], loading: true });
  });
});

/** 한국어 화면은 관리자에게만 보인다(lib/languageAccess.ts). */
const speak = (lang: string) => { localStorage.setItem('cocotrip_lang', lang); if (lang === 'ko') localStorage.setItem('cocotrip_admin_confirmed', '1'); };

describe('what leaves the cart after a payment', () => {
  const ride = (terminal: 'T1' | 'T2', addedAt: number): CartItem => ({ ...tour('charter-air', addedAt), booking: { productType: 'airport_seoul_central', passengers: 2, dateStart: '2030-01-25', airport: { terminal } } });

  it('guest: only the paid line; what was added meanwhile stays', async () => {
    setLocalCart([tour('t1')]);
    await open(); await press(pay());
    act(() => { addToLocalCart(tour('t2', 2)); });
    await approve(0, 'ORDER1');
    expect(screen.getByText('Booking confirmed!')).toBeTruthy();
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
  });

  it('the same trip added again with another terminal while paying stays: guest and member', async () => {
    setLocalCart([ride('T1', 1)]);
    await open(); await press(pay());
    const asked = holdNext();
    void buttons[0].onApprove({ orderID: 'ORDER1' }); await flush();
    act(() => { addToLocalCart(ride('T2', 2)); });
    await act(async () => { asked.arrive(); }); await flush();
    expect(getLocalCart().map((i) => i.booking.airport?.terminal)).toEqual(['T2']);
    cleanup(); localStorage.removeItem('COCO_CART');

    inCart('a', ride('T1', 3));
    fake.auth.currentUser = member('a');
    await open(); await press(pay());
    const again = holdNext();
    void buttons[1].onApprove({ orderID: 'ORDER2' }); await flush();
    await act(async () => { inCart('a', ride('T2', 4)); fake.watchers.forEach((w) => w()); });
    await act(async () => { again.arrive(); }); await flush();
    expect(cartOf('a')).toEqual([ride('T2', 4).key]);
  });

  it.each([['changed', () => { addToLocalCart(ride('T2', 2)); }], ['removed', () => { setLocalCart([]); }]])('the trip was %s in another tab before the PayPal approval (and may be paid there): the old order is not charged', async (_n, change) => {
    setLocalCart([ride('T1', 1)]);
    await open(); await press(pay());
    act(() => { change(); });
    await approve(0, 'ORDER1');
    expect(posts('/api/captureCartOrder')).toHaveLength(0);
    expect(screen.getByText(/Your cart changed after this order was made/)).toBeTruthy();
  });

  it('every add gives the line a new key', async () => {
    const { result } = renderHook(() => useCart());
    const keys: unknown[] = [];
    for (let i = 0; i < 2; i += 1) {
      await act(async () => { await result.current.add({ id: 't1', displayName: 'x', booking: { productType: 'charter_seoul_city' } }); });
      keys.push(result.current.items[0].key);
      await act(async () => { await result.current.remove('t1'); });
    }
    expect(keys[0]).toMatch(/^\d{13}-[a-z0-9]+$/);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('a guest signs in while the payment is being confirmed: the paid trip does not stay in the member’s cart', async () => {
    setLocalCart([tour('t1'), tour('t2', 2)]);
    inCart('a', tour('t3', 3));
    await open(); await press(pay());
    act(() => { setLocalCart([...getLocalCart(), tour('t4', 4)]); });
    let answer = () => {};
    const reply = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(async (...args) => { await new Promise<void>((r) => { answer = r; }); return reply(...args); });
    await act(async () => { buttons[0].createOrder(); void buttons[0].onApprove({ orderID: 'ORDER1' }); });
    await signIn(member('a')); await flush();
    expect(cartOf('a').sort()).toEqual([tour('t3', 3).key, tour('t4', 4).key]); // the trips being paid stay here until that is settled
    expect(getLocalCart().map((i) => i.id)).toEqual(['t1', 't2']);
    await act(async () => { answer(); }); await flush();
    expect(cartOf('a').sort()).toEqual([tour('t3', 3).key, tour('t4', 4).key]);
    expect(getLocalCart()).toEqual([]);
    expect(screen.getByText('Booking confirmed!')).toBeTruthy(); // the new screen learns it from the old one's answer
  });

  it('… and when that payment did not go through, they move into the member’s cart', async () => {
    setLocalCart([tour('t1')]);
    capture = () => { throw new TypeError('connection lost'); };
    await open(); await press(pay()); await approve(0, 'ORDER1');
    await signIn(member('a')); await flush();
    expect(cartOf('a')).toEqual([]);
    capture = (orderID) => ({ ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID, error: 'synthetic' });
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(screen.getByText(/Payment was not completed\. You can pay again/)).toBeTruthy();
    expect(cartOf('a')).toEqual([tour('t1').key]);
    expect(getLocalCart()).toEqual([]);
  });

  // review 4, #6
  it('signing in: the same trip already in the member’s cart keeps whichever was added later; what could not be saved stays in the browser', async () => {
    setLocalCart([ride('T1', 5), tour('t1', 9)]);
    inCart('a', ride('T2', 7), tour('t1', 2));
    fake.auth.currentUser = member('a');
    renderHook(() => useCart()); await flush();
    expect(cartOf('a').sort()).toEqual([tour('t1', 9).key, ride('T2', 7).key].sort());
    expect(getLocalCart()).toEqual([]);
    cleanup();
    setLocalCart([tour('t5', 10)]); fake.denied = true;
    renderHook(() => useCart()); await flush();
    expect(getLocalCart().map((i) => i.id)).toEqual(['t5']);
  });

  it('removing a paid line fails: it is hidden at once, not retried in a loop, and removed the next time', async () => {
    inCart('a', tour('t1'), tour('t2', 2));
    fake.auth.currentUser = member('a');
    fake.denied = true;
    const { result } = renderHook(() => useCart()); await flush();
    act(() => markCartPaid([tour('t1').key!])); await flush();
    act(() => { fake.watchers.forEach((w) => w()); }); await flush();
    expect(result.current.items.map((i) => i.id)).toEqual(['t2']);
    expect(result.current.count).toBe(1);
    expect(fake.deletes).toEqual(['users/a/cart/t1']);
    cleanup(); fake.denied = false;
    renderHook(() => useCart()); await flush();
    expect(cartOf('a')).toEqual([tour('t2', 2).key]);
  });

  it('added again on another device just before the paid line is removed: the new one stays', async () => {
    inCart('a', tour('t1'));
    fake.auth.currentUser = member('a');
    renderHook(() => useCart()); await flush();
    inCart('a', tour('t1', 9)); // not seen by this page yet
    act(() => markCartPaid([tour('t1').key!])); await flush();
    expect(cartOf('a')).toEqual([tour('t1', 9).key]);
  });

  it('the paid lines are remembered over a reload, and under review they leave once', async () => {
    setLocalCart([tour('charter-day-Synthetic typed address'), tour('t3')]);
    capture = () => { throw new TypeError('connection lost'); };
    await open(); await press(pay());
    await approve(0, 'ORDER1');
    expect(readPaymentRecovery('cart')).toMatchObject({ orderID: 'ORDER1', lines: [tour('charter-day-Synthetic typed address').key, tour('t3').key] });
    expect(JSON.stringify(Object.entries(localStorage).filter(([k]) => k.includes('recovery')))).not.toContain('typed address');
    cleanup();
    addToLocalCart(tour('t2', 2));
    capture = (orderID) => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID, flow: 'cart', paymentStatus: 'CAPTURED', bookingStatus: 'PAYMENT_REVIEW', paymentCaptured: true, finalized: false, lines: linesOf(orderID) });
    await open();
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
    cleanup(); await open();
    capture = final;
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
    expect(readPaymentRecovery('cart')).toBeNull();
  });

  it('an order known only from the server: its own lines leave, told by the server', async () => {
    setLocalCart([tour('t1'), tour('t2', 2)]);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'OTHER', flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', lines: [tour('t1').key] }), { status: 409 }));
    capture = (orderID) => ({ ...final(orderID), lines: [tour('t1').key] });
    await open(); await press(pay());
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
  });

  // review 4, #5
  it('the answer names no lines: nothing leaves the cart, also not what was added meanwhile', async () => {
    setLocalCart([tour('t1')]);
    localStorage.setItem('cocotrip:payment-recovery:cart', JSON.stringify({ orderID: 'OLD1', flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', review: false, updatedAt: 1 }));
    await open();
    act(() => { addToLocalCart(tour('t2', 2)); });
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(screen.getByText('Booking confirmed!')).toBeTruthy();
    expect(getLocalCart().map((i) => i.id).sort()).toEqual(['t1', 't2']);
  });

  // review 4, #7
  it.each([['en', 'We could not complete your payment'], ['ko', '결제를 완료하지 못했습니다'], ['ja', 'お支払いを完了できませんでした'], ['zh', '未能完成付款']])('%s: PayPal says it did not get the money: the screen says so and the cart stays', async (lang, title) => {
    speak(lang);
    setLocalCart([tour('t1')]);
    capture = (orderID) => ({ ok: true, finalized: false, retryable: false, orderID, bookingStatus: 'PAYMENT_REVIEW', paymentStatus: 'NOT_CAPTURED', paymentCaptured: false });
    const view = await open(); await press(view.container.querySelector('button')!); await approve(0, 'ORDER1');
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryByText(/Payment received|결제가 접수되었습니다|お支払いを受け付けました|已收到您的付款/)).toBeNull();
    expect(getLocalCart().map((i) => i.id)).toEqual(['t1']);
  });

  it('a late "still processing" answer after the order was confirmed does not bring it back', async () => {
    setLocalCart([tour('t1')]);
    capture = () => { throw new TypeError('connection lost'); };
    await open(); await press(pay()); await approve(0, 'ORDER1');
    let late = () => {};
    vi.mocked(fetch).mockImplementationOnce(async () => { await new Promise<void>((r) => { late = r; }); return new Response(JSON.stringify({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'ORDER1', flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', finalized: false })); });
    await press(screen.getByRole('button', { name: 'Check this order' })); // this tab asks first and waits
    act(() => { markCartPaid([tour('t1').key!], 'ORDER1'); localStorage.removeItem('cocotrip:payment-recovery:cart'); localStorage.removeItem('cocotrip:payment-recovery:cart:ORDER1'); }); // another tab got the confirmation
    addToLocalCart(tour('t2', 2));
    await act(async () => { late(); }); await flush();
    expect(readPaymentRecovery('cart')).toBeNull();
    cleanup(); await open();
    expect(screen.queryByRole('button', { name: 'Check this order' })).toBeNull();
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
    expect(pay().disabled).toBe(false);
  });
});

describe('a trip that another tab or device already paid', () => {
  it.each([['en', /already paid, so we removed them/], ['ja', /すでにお支払い済み/], ['zh', /部分预订已付款/]])('%s: no order; it leaves the cart and the rest can be paid', async (lang, text) => {
    speak(lang);
    setLocalCart([tour('t1'), tour('t2', 2)]);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, code: 'LINE_ALREADY_PAID', error: 'x', paidLines: [tour('t1').key] }), { status: 409 }));
    const view = await open();
    const confirm = () => view.container.querySelector('button')!;
    await press(confirm());
    expect(screen.getByText(text)).toBeTruthy();
    expect(getLocalCart().map((i) => i.id)).toEqual(['t2']);
    await press(confirm());
    expect(created()[1].body.items.map((i: CartItem) => i.id)).toEqual(['t2']);
  });

  it('paid in the other tab while this PayPal window was open: not sent at all, and it says so', async () => {
    setLocalCart([tour('t1'), tour('t2', 2)]);
    await open(); await press(pay());
    act(() => markCartPaid([tour('t1').key!], 'OTHER'));
    await approve(0, 'ORDER1');
    expect(posts('/api/captureCartOrder')).toHaveLength(0);
    expect(screen.getByText(/already paid, so we removed them/)).toBeTruthy();
    expect(screen.getByText('Synthetic t2')).toBeTruthy();
  });

  it.each([['en', /A newer order was made in another window or device/], ['ko', /새로 주문해서 이 주문은 멈췄어요/], ['ja', /新しくご注文されたため/], ['zh', /重新下了订单/]])('%s: a newer order of the same guest closed this one: nothing is charged, the cart stays, and it says why', async (lang, text) => {
    speak(lang);
    setLocalCart([tour('t1')]);
    capture = (orderID) => ({ ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID, preCaptureCode: 'ORDER_REPLACED', error: 'synthetic' });
    const view = await open(); await press(view.container.querySelector('button')!); await approve(0, 'ORDER1');
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('synthetic')).toBeNull();
    expect(getLocalCart()).toHaveLength(1);
    expect(readPaymentRecovery('cart')).toBeNull();
  });

  it('the second tab does not keep a bare total: as soon as the other tab paid, it says so and offers the way back', async () => {
    setLocalCart([tour('t1'), tour('t2', 2)]);
    render(<MemoryRouter><LanguageProvider><CartCheckout onClose={() => {}} onBack={() => {}} /></LanguageProvider></MemoryRouter>); await flush();
    await press(pay());
    act(() => markCartPaid([tour('t1').key!], 'OTHER')); await flush();
    expect(screen.getByText(/already paid, so we removed them/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit cart/ })).toBeTruthy();
    expect(pay().disabled).toBe(false);
  });

  it('this tab waits for a result that another tab gets first: it shows the confirmation by itself', async () => {
    setLocalCart([tour('t1')]);
    capture = () => { throw new TypeError('connection lost'); };
    await open(); await press(pay()); await approve(0, 'ORDER1');
    act(() => markCartPaid([tour('t1').key!], 'ORDER1')); await flush();
    expect(screen.getByText('Booking confirmed!')).toBeTruthy();
    expect(readPaymentRecovery('cart')).toBeNull();
  });

  const refuse = (json: object, status = 409) => vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: 'synthetic', ...json }), { status }));

  it.each([['en', /booked by time slot/], ['ko', /시간을 골라 예약하는 투어라/], ['ja', /時間帯を選んで予約/], ['zh', /需要选择时段预订/]])('%s: a tour with time slots that is still in an old cart: the trip is named and no order is made', async (lang, text) => {
    speak(lang);
    setLocalCart([tour('t1'), tour('t2', 2)]);
    refuse({ code: 'BOOK_DIRECTLY', itemIndex: 1 });
    const view = await open(); await press(view.container.querySelector('button')!);
    expect(screen.getByText(text).textContent).toMatch(/^Synthetic t2/);
  });

  it.each([['en', /The connection dropped/], ['ko', /연결이 끊겨/], ['ja', /接続が切れた/], ['zh', /连接中断/]])('%s: the connection drops while ordering: no browser error in English', async (lang, text) => {
    speak(lang);
    setLocalCart([tour('t1')]);
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const view = await open(); await press(view.container.querySelector('button')!);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('Failed to fetch')).toBeNull();
  });

  it('the sign-in could not be checked: it says so, not that they may have paid', async () => {
    setLocalCart([tour('t1')]);
    refuse({ code: 'SIGN_IN_CHECK_FAILED' }, 503);
    await open(); await press(pay());
    expect(screen.getByText(/could not check your sign-in right now\. Nothing was charged/)).toBeTruthy();
  });

  it('an order of another device that this visitor cannot prove (signed out since) does not hold up this browser for good', async () => {
    inCart('a', tour('t1')); fake.auth.currentUser = member('a');
    refuse({ code: 'PAYMENT_RECOVERY_PENDING', orderID: 'PC1', flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', lines: [tour('t1').key] });
    await open(); await press(pay());
    expect(readPaymentRecovery('cart')).toMatchObject({ orderID: 'PC1', elsewhere: true });
    await signIn(null); await flush();
    capture = () => ({ ok: false, code: 'RECOVERY_AUTH_REQUIRED', error: 'synthetic' });
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(readPaymentRecovery('cart')).toBeNull();
    setLocalCart([tour('t2')]); await flush();
    expect(pay()).toBeTruthy();
  });

  it('an order this browser started and cannot prove right now stays, and can be checked again after signing in', async () => {
    inCart('a', tour('t1')); fake.auth.currentUser = member('a');
    capture = () => { throw new TypeError('connection lost'); };
    await open(); await press(pay()); await approve(0, 'ORDER1');
    capture = () => ({ ok: false, code: 'RECOVERY_AUTH_REQUIRED', error: 'synthetic' });
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(readPaymentRecovery('cart')).toMatchObject({ orderID: 'ORDER1', authRequired: true });
    const again = screen.getByRole('button', { name: 'Check this order' }) as HTMLButtonElement;
    expect(again.disabled).toBe(false);
    capture = (orderID) => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID, flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', finalized: false });
    await press(again);
    expect(readPaymentRecovery('cart')?.authRequired).toBeFalsy();
  });

  it('somebody else’s finished order on a shared browser is not announced as this member’s booking', async () => {
    inCart('b', tour('t2')); fake.auth.currentUser = member('b');
    localStorage.setItem('cocotrip:payment-recovery:cart', JSON.stringify({ orderID: 'A1', flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', review: false, updatedAt: 1, lines: [tour('t1').key] }));
    capture = (orderID) => ({ ok: true, finalized: true, otherMember: true, data: { orderID, lineCount: 1 }, lines: [tour('t1').key] });
    await open();
    await press(screen.getByRole('button', { name: 'Check this order' }));
    expect(screen.queryByText('Booking confirmed!')).toBeNull();
    expect(screen.getByText(/different booking than this page/)).toBeTruthy();
    expect(screen.getByText('Synthetic t2')).toBeTruthy();
  });

  it('earlier payments cannot be checked right now: it says not to pay another way', async () => {
    setLocalCart([tour('t1')]);
    refuse({ code: 'RECOVERY_CHECK_UNAVAILABLE' }, 503);
    await open(); await press(pay());
    expect(screen.getByText(/We could not check your earlier payments right now/)).toBeTruthy();
  });

  it('the same kind was already booked directly: it asks once for each kind and orders with the answers', async () => {
    const van = { ...tour('van', 2), booking: { ...tour('van', 2).booking, productType: 'charter_suwon' } };
    setLocalCart([tour('t1'), van]);
    await open();
    refuse({ code: 'ALREADY_PAID_SAME', productType: 'charter_seoul_city', ack: 'A1', dates: ['2030-01-20'], refundPending: false });
    await press(pay());
    const box = screen.getByTestId('cart-paid-same');
    expect(box.textContent).toMatch(/already paid for the same kind/);
    expect(box.textContent).toContain('Synthetic t1'); expect(box.textContent).not.toContain('Synthetic van');
    expect(box.textContent).toContain('2030-01-20');
    expect(screen.queryByRole('button', { name: 'Confirm & pay' })).toBeNull();
    refuse({ code: 'ALREADY_PAID_SAME', productType: 'charter_suwon', ack: 'A2', dates: [], refundPending: true });
    await press(screen.getByRole('button', { name: 'Book one more' }));
    expect(screen.getByTestId('cart-paid-same').textContent).toContain('Synthetic van');
    expect(buttons).toHaveLength(0);
    await press(screen.getByRole('button', { name: 'Book one more' }));
    expect(created()[2].body).toMatchObject({ askPaidSame: true, paidSameAcks: { charter_seoul_city: 'A1', charter_suwon: 'A2' } });
    expect(buttons).toHaveLength(1);
  });

  it('every order names the line and this browser, also where nothing can be stored', async () => {
    setLocalCart([tour('t1')]);
    await open(); await press(pay()); cleanup();
    await open(); await press(pay()); cleanup();
    const names = () => created().map((c) => [c.body.browserKey, c.body.items[0].key]);
    expect(names()[0]).toEqual([expect.stringMatching(/^[a-f0-9]{32}$/), tour('t1').key]);
    expect(names()[1]).toEqual(names()[0]);
    localStorage.removeItem('cocotrip:cart-browser');
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage) { throw new Error('blocked'); });
    await open(); await press(pay()); cleanup(); await open(); await press(pay());
    set.mockRestore();
    expect(names()[3]).toEqual(names()[2]);
  });
});
