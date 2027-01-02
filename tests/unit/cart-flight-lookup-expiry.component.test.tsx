// @vitest-environment jsdom
// 2027-01-02: 장바구니에 담긴 항공편 조회값은 기한이 지나면 결제로 나가지 않는다. 손님이 넣은 값과 이미 시작한 결제는 그대로다.
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a: unknown, cb: (v: null) => void) => { cb(null); return vi.fn(); } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), doc: vi.fn(), setDoc: vi.fn(), deleteDoc: vi.fn(), onSnapshot: vi.fn(), serverTimestamp: vi.fn() }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null } }));

import { CartCheckout } from '../../src/components/CartCheckout';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { addToLocalCart, getLocalCart, setLocalCart } from '../../src/lib/cart-storage';
import { payableCartItem } from '../../src/lib/cartFlightLookup';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';
import type { CartItem } from '../../src/lib/cart-types';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const MIN = 60_000;

function trip(over: Partial<WizardState> = {}, lookupExpiresAt: number | undefined = T0 + 2 * MIN): CartItem {
  const state = {
    ...INITIAL_WIZARD_STATE, service: 'airport_transfer', origin: 'ICN', destinationKey: 'seoul-central', paxCount: 2, vehicle: 'staria_9',
    startDate: '2030-01-22', pickupTime: '15:30', customerName: 'TEST CART', customerPhone: '+1 2025550149', meetingPlace: 'Synthetic hotel',
    airport: { flightNumber: 'ZZ901', terminal: 'T2', terminalLookedUp: true, luggage: { small: 0, medium: 1, large: 0 } },
    flightArrivalTime: '14:05', flightArrivalFor: 'ZZ901', flightArrivalTyped: false, notes: 'Terminal: T2 | Flight arrives: 14:05', ...over,
  } as WizardState;
  return { ...buildCharterCartItem(state, resolveProductType(state), { lookupExpiresAt })!, addedAt: 1 };
}

type Buttons = { onClick: (d: unknown, a: { reject: () => unknown }) => unknown; createOrder: () => string; onApprove: (d: { orderID: string }) => Promise<void>; onCancel: () => void; onError: (e: unknown) => void };
let buttons: Buttons[];
let orders: number;
const sent = () => vi.mocked(fetch).mock.calls.filter(([u]) => u === '/api/createCartOrder').map(([, i]) => JSON.parse(String(i?.body)).items as CartItem[]);
const replaced = () => vi.mocked(fetch).mock.calls.filter(([u]) => u === '/api/createCartOrder').map(([, i]) => JSON.parse(String(i?.body)).replacesOrderID);
const captures = () => vi.mocked(fetch).mock.calls.filter(([u]) => u === '/api/captureCartOrder').length;
const pay = () => screen.getByRole('button', { name: 'Confirm & pay' }) as HTMLButtonElement;
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const open = (...items: CartItem[]) => { setLocalCart(items); render(<LanguageProvider><CartCheckout onClose={() => {}} /></LanguageProvider>); };

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'synthetic'); vi.stubEnv('VITE_PAYPAL_ENV', 'live');
  localStorage.setItem('cocotrip_lang', 'en');
  buttons = []; orders = 0;
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: Buttons) => { buttons.push(cfg); return { render: () => {} }; } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url === '/api/createCartOrder'
    ? { ok: true, data: { orderID: `ORDER${++orders}`, usdAmount: '97.00', totalKRW: 131000 } }
    : { ok: false, code: 'SYNTHETIC' }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
});
afterEach(() => {
  cleanup(); localStorage.clear(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers();
  delete (window as unknown as { paypal?: unknown }).paypal;
});

describe('what the cart marks as looked up', () => {
  it('marks only what the lookup filled, and only on an airport pickup', () => {
    expect(trip().booking.flightLookup).toEqual({ expiresAt: T0 + 2 * MIN, terminal: 'T2', arrival: 'Flight arrives: 14:05' });
    expect(trip({ flightArrivalTyped: true }).booking.flightLookup).toEqual({ expiresAt: T0 + 2 * MIN, terminal: 'T2' });
    const own = { flightNumber: 'ZZ901', terminal: 'T2' } as WizardState['airport'];
    expect(trip({ airport: own }).booking.flightLookup).toEqual({ expiresAt: T0 + 2 * MIN, arrival: 'Flight arrives: 14:05' });
    expect(trip({ airport: own, flightArrivalTyped: true }).booking).not.toHaveProperty('flightLookup');
    expect(trip({}, 0).booking).not.toHaveProperty('flightLookup');
  });

  it('removes only the looked-up pieces and leaves the guest request alone', () => {
    const item = trip();
    const late = payableCartItem(item, T0 + 2 * MIN);
    expect(late.booking.airport).toEqual({ luggage: { small: 0, medium: 1, large: 0 }, terminal: undefined });
    expect(late.booking.memo).toBe(item.booking.memo!.replace(' | Terminal: T2', '').replace(' | Flight arrives: 14:05', ''));
    expect(late.booking.memo).toContain('Flight: ZZ901');
    expect(late.booking.memo).toContain('Notes: Terminal: T2 | Flight arrives: 14:05');
    expect(payableCartItem(item, T0 + 2 * MIN - 1)).toBe(item);
  });

  it('replaces the line when the same trip is added again after a new lookup', () => {
    addToLocalCart(trip());
    addToLocalCart(trip({}, T0 + 9 * MIN));
    expect(getLocalCart()).toHaveLength(1);
    expect(getLocalCart()[0].booking.flightLookup?.expiresAt).toBe(T0 + 9 * MIN);
  });

  it('a terminal the guest checked and picked by hand loses the looked-up mark, also when it is the same one', () => {
    addToLocalCart(trip());
    addToLocalCart(trip({ airport: { flightNumber: 'ZZ901', terminal: 'T2', luggage: { small: 0, medium: 1, large: 0 } } }));
    expect(getLocalCart()).toHaveLength(1);
    expect(payableCartItem(getLocalCart()[0], T0 + 2 * MIN).booking.airport?.terminal).toBe('T2');
  });
});

describe('paying a cart with looked-up flight details', () => {
  it('sends fresh details as they are, without the screen-only mark', async () => {
    open(trip());
    await press(pay());
    expect(sent()[0][0].booking.airport?.terminal).toBe('T2');
    expect(sent()[0][0].booking.memo).toContain('Flight arrives: 14:05');
    expect(sent()[0][0].booking).not.toHaveProperty('flightLookup');
  });

  it('clears expired details on screen and waits for a terminal picked by hand', async () => {
    open(trip());
    await pass(2 * MIN);
    expect(screen.getByTestId('cart-lookup-expired')).toBeTruthy();
    expect(pay().disabled).toBe(true);
    await press(screen.getByRole('button', { name: 'T1' }));
    await press(pay());
    const { booking } = sent()[0][0];
    expect(booking.airport?.terminal).toBe('T1');
    expect(booking.memo).toContain('| Terminal: T1 |');
    expect(booking.memo!.split('Notes:')[0]).not.toContain('Flight arrives');
  });

  it('a phone that slept past the expiry does not pay on the first press', async () => {
    open(trip({ airport: { flightNumber: 'ZZ901', terminal: 'T2' } }));
    vi.setSystemTime(T0 + 3 * MIN); // the timer has not run
    await press(pay());
    expect(sent()).toHaveLength(0);
    expect(screen.getByTestId('cart-lookup-expired')).toBeTruthy();
    await press(pay());
    expect(sent()[0][0].booking.airport?.terminal).toBe('T2'); // chosen by the guest: kept
    expect(sent()[0][0].booking.memo!.split('Notes:')[0]).not.toContain('Flight arrives');
  });

  it('pays old lines without a mark and other products as before', async () => {
    const old = trip(); delete old.booking.flightLookup;
    const tour: CartItem = { id: 'tour', displayName: 'Synthetic tour', addedAt: 1, priceKRW: 337500, booking: { productType: 'charter_seoul_city', passengers: 2, dateStart: '2030-01-25', memo: 'Terminal: T2' } };
    open(old, tour);
    await pass(60 * MIN);
    expect(screen.queryByTestId('cart-lookup-expired')).toBeNull();
    await press(pay());
    expect(sent()[0].map((i) => i.booking)).toEqual([old.booking, tour.booking]);
  });

  it('expired between the order and PayPal: no window, and that order can never be charged', async () => {
    open(trip());
    await press(pay());
    const first = buttons[0];
    await pass(3 * MIN);
    const reject = vi.fn();
    await act(async () => { first.onClick({}, { reject }); });
    expect(reject).toHaveBeenCalledTimes(1);
    expect(pay().disabled).toBe(true);
    await act(async () => { await first.onApprove({ orderID: 'ORDER1' }); });
    expect(captures()).toBe(0);
    await press(screen.getByRole('button', { name: 'T2' }));
    await press(pay());
    expect(buttons).toHaveLength(2);
    // the server is told which order was dropped, so the tour seats it held do not block this guest
    expect(replaced().slice(-1)).toEqual(['ORDER1']);
    await act(async () => { await first.onApprove({ orderID: 'ORDER1' }); }); // a late answer of the dropped order
    expect(captures()).toBe(0);
    expect(buttons[1].createOrder()).toBe('ORDER2');
    buttons[1].onClick({}, { reject });
    expect(reject).toHaveBeenCalledTimes(1);
  });

  it('names the earlier order also after a PayPal error and after the cart was closed', async () => {
    open(trip());
    await press(pay());
    await act(async () => { buttons[0].createOrder(); buttons[0].onError(new Error('synthetic')); });
    await pass(3 * MIN);
    await press(screen.getByRole('button', { name: 'T2' }));
    await press(pay());
    expect(replaced().slice(-1)).toEqual(['ORDER1']);
    cleanup();
    open(trip({}, Date.now() + 2 * MIN));
    await press(pay());
    expect(replaced().slice(-1)).toEqual(['ORDER2']);
    expect(captures()).toBe(0);
  });

  it('names an order that arrived after the cart was closed, and opens no payment for it', async () => {
    const answer = vi.mocked(fetch).getMockImplementation()!;
    let arrive = () => {};
    vi.mocked(fetch).mockImplementationOnce(async (...args) => { await new Promise<void>((r) => { arrive = r; }); return answer(...args); });
    open(trip());
    await press(pay());
    cleanup();
    await act(async () => { arrive(); });
    expect(buttons).toHaveLength(0);
    open(trip());
    await press(pay());
    expect(replaced().slice(-1)).toEqual(['ORDER1']);
  });

  it.each([['in time', 1, 'ORDER1'], ['after the details expired', 3, undefined]])('a cart reopened and paid while the first order is still being made waits for it: %s', async (_n, minutes, named) => {
    const answer = vi.mocked(fetch).getMockImplementation()!;
    let arrive = () => {};
    vi.mocked(fetch).mockImplementationOnce(async (...args) => { await new Promise<void>((r) => { arrive = r; }); return answer(...args); });
    open(trip());
    await press(pay());
    cleanup();
    open(trip());
    await press(pay());
    expect(sent()).toHaveLength(1);
    vi.setSystemTime(T0 + minutes * MIN);
    await act(async () => { arrive(); });
    if (named) {
      expect(replaced().slice(1)).toEqual([named]);
      expect(buttons).toHaveLength(1);
      expect(buttons[0].createOrder()).toBe('ORDER2');
    } else {
      expect(sent()).toHaveLength(1);
      expect(pay().disabled).toBe(true);
      await press(screen.getByRole('button', { name: 'T1' }));
      await press(pay());
      expect(replaced().slice(1)).toEqual(['ORDER1']);
      expect(sent()[1][0].booking.airport?.terminal).toBe('T1');
    }
  });

  it('does not name an order whose payment was started', async () => {
    open(trip());
    await press(pay());
    await act(async () => { buttons[0].createOrder(); await buttons[0].onApprove({ orderID: 'ORDER1' }); });
    cleanup(); localStorage.clear(); localStorage.setItem('cocotrip_lang', 'en'); sessionStorage.clear();
    open(trip({}, Date.now() + 2 * MIN));
    await press(pay());
    expect(replaced().slice(-1)).not.toEqual(['ORDER1']);
  });

  it('a window closed by the guest, pressed again after the expiry, goes back to the review', async () => {
    open(trip());
    await press(pay());
    const reject = vi.fn();
    buttons[0].onClick({}, { reject }); buttons[0].createOrder();
    await act(async () => { buttons[0].onCancel(); });
    await pass(3 * MIN);
    await act(async () => { buttons[0].onClick({}, { reject }); });
    expect(reject).toHaveBeenCalledTimes(1);
    expect(pay().disabled).toBe(true);
    expect(captures()).toBe(0);
  });

  it('leaves a payment alone once its PayPal window is open', async () => {
    open(trip());
    await press(pay());
    const reject = vi.fn();
    buttons[0].onClick({}, { reject }); buttons[0].createOrder();
    await pass(3 * MIN);
    buttons[0].onClick({}, { reject });
    expect(reject).not.toHaveBeenCalled();
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORDER1' }); });
    expect(captures()).toBeGreaterThan(0); // the synthetic error answer is checked once more, as before
  });
});
