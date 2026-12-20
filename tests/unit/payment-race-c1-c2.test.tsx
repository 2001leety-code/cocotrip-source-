// @vitest-environment jsdom
/**
 * 2026-12-09 payment-screen races (Fable race review C-1 / C-2), fully offline — same mocks as payment-recovery-ui.
 * C-2: an open PayPal order is dropped when the screen's checkout inputs change before approval, so the customer
 *      can never pay an old order while the screen shows new details.
 * C-1: a restored pointer for another product / flow that turns out final never becomes this screen's success
 *      (no confirmed overlay, no success callback, no cart clear); planner and cart orders keep their pointer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ auth: { currentUser: null as { uid: string } | null }, authFetch: vi.fn(), clear: vi.fn(async () => {}), track: vi.fn(), paid: vi.fn() }));
vi.mock('@/lib/authFetch', () => ({ authFetch: mocks.authFetch }));
vi.mock('@/lib/posthog', () => ({ track: mocks.track }));
vi.mock('@/lib/analytics', () => ({ trackPaidConversion: mocks.paid, trackBeginCheckout: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useCart', () => ({ useCart: () => ({ items: [{ id: 'item-1', displayName: 'Airport pickup', priceUSD: '100', priceKRW: 135000, booking: { dateStart: '2026-12-01', passengers: 2 } }], clear: mocks.clear }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: 'en' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: mocks.auth }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/exchange-rate', () => ({ formatPrice: (n: number) => String(n) }));
vi.mock('@/lib/discountFlags', () => ({ discountV2Enabled: () => false }));
vi.mock('@/lib/charterExtras', () => ({ charterOptionsBody: (o: unknown) => o }));
vi.mock('@/lib/tourSlotBooking', () => ({ tourSlotBody: () => ({}), SLOT_REJECT_LABELS: { en: { SLOT_FULL: 'full', DATE_UNAVAILABLE: 'unavailable' } } }));
vi.mock('@/lib/aiPlannerPrice', () => ({ fillPrice: (s: string) => s }));
vi.mock('@/lib/charterUsd', () => ({ charterCheckoutExpectedUsd: () => undefined, charterUsdFromKrw: () => 100 }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: ({ email }: { email?: string | null }) => `NUDGE ${email || 'without address'}` }));
vi.mock('../../src/components/PayPalQrPanel', async () => {
  const R = await import('react');
  return { PayPalQrPanel: () => R.createElement('div', null, 'QR PANEL') };
});
vi.mock('react-router-dom', async () => {
  const R = await import('react');
  return { Link: ({ children, to }: { children: React.ReactNode; to: string }) => R.createElement('a', { href: to }, children) };
});

import { PayPalBookingButton } from '../../src/components/PayPalBookingButton';
import { CartCheckout } from '../../src/components/CartCheckout';
import { recoveryCopy, recoveryKey } from '../../src/lib/paymentRecovery';

type ButtonsConfig = { createOrder: () => string; onApprove: (data: { orderID: string }) => Promise<void>; onCancel: (data?: unknown) => void; onError: (err: Error) => void };
const buttons: ButtonsConfig[] = [];
function json(url: string, body: unknown) {
  const value = (body || {}) as { ok?: boolean; code?: string };
  const status = value.ok === true ? 200 : value.code === 'PAYMENT_RECOVERY_PENDING' && url.startsWith('/api/capture') ? 202 : 409;
  return { ok: status < 300, status, json: async () => body };
}
function route(table: Record<string, (body: Record<string, unknown>) => unknown>) {
  mocks.authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const body = init && init.body ? JSON.parse(String(init.body)) : {};
    const reply = table[url];
    if (!reply) throw new Error(`OFFLINE: unexpected ${url}`);
    return json(url, await reply(body));
  });
}
const calls = (url: string) => mocks.authFetch.mock.calls.filter((c) => c[0] === url).map((c) => JSON.parse(String((c[1] as RequestInit).body)));
const created = (orderID: string) => ({ ok: true, data: { orderID, usdAmount: '100.00', krwAmount: 135000, totalKRW: 135000, currentRate: 1350, displayKRW: '135,000원', displayUSD: '$100.00 USD' } });
const final = (orderID: string) => ({ ok: true, finalized: true, data: { orderID, amount: '100.00', currency: 'USD', payerName: 'Pay Er', payerEmail: 'payer@example.invalid' } });
const refused = (orderID: string) => ({ ok: false, code: 'PAYMENT_NOT_CAPTURED', orderID, paymentStatus: 'NOT_CAPTURED', finalized: false, error: 'declined' });
const pendingCapture = (orderID: string) => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', finalized: false });
const P = { paypalBookBtn: 'Book now', paypalRetry: 'Retry', paypalCancel: 'Payment cancelled.' };
const INPUT_CHANGED = /booking details changed/i;
const CART_CONFIRM = 'Confirm & pay';
const OTHER_ORDER = /different booking than this page/i;
function pointer(value: Record<string, unknown>, flow: 'single' | 'cart' = 'single') {
  localStorage.setItem(recoveryKey(flow), JSON.stringify({ flow, paymentStatus: 'CAPTURE_UNKNOWN', review: false, updatedAt: 1, ...value }));
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.auth.currentUser = null;
  localStorage.clear();
  buttons.length = 0;
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'offline-client');
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: ButtonsConfig) => { buttons.push(cfg); return { render: () => {}, isEligible: () => true }; }, FUNDING: {} };
});

describe('C-2 — checkout inputs change while the PayPal buttons are open', () => {
  const shuttle = (tripType: 'oneway' | 'roundtrip', extra: Record<string, unknown> = {}) => (
    <PayPalBookingButton productType={`kpop_shuttle_${tripType}`} passengers={2} dateStart="2026-12-20" dateEnd="2026-12-20"
      priceKRW={tripType === 'oneway' ? 135000 : 250000} lang="en" p={P} pickupLocation="Hongdae" memo="artist" {...extra} />
  );

  it('one-way → round-trip drops the open order; the next Book creates a new order for the new product', async () => {
    let n = 0;
    route({ '/api/createPaypalOrder': () => created(`ORD-${++n}`) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    expect(buttons[0].createOrder()).toBe('ORD-1');

    view.rerender(shuttle('roundtrip'));
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    expect(screen.getByText(INPUT_CHANGED)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(2));
    expect(calls('/api/createPaypalOrder').map((b) => b.productType)).toEqual(['kpop_shuttle_oneway', 'kpop_shuttle_roundtrip']);
    expect(buttons[1].createOrder()).toBe('ORD-2');
    expect(screen.queryByText(INPUT_CHANGED)).toBeNull();
  });

  it('a capture-only field (pickup) changing also drops the order — the capture body would carry the old pickup', async () => {
    route({ '/api/createPaypalOrder': () => created('ORD-1') });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    view.rerender(shuttle('oneway', { pickupLocation: 'Gangnam' }));
    expect(await screen.findByText('Book now')).toBeInTheDocument();
  });

  it('a re-render with equal values in new objects keeps the open order (no false reset)', async () => {
    route({ '/api/createPaypalOrder': () => created('ORD-1') });
    const view = render(shuttle('oneway', { airport: { terminal: 'T1' } }));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    view.rerender(shuttle('oneway', { airport: { terminal: 'T1' } }));
    await act(async () => {});
    expect(screen.queryByText('Book now')).toBeNull();
    expect(screen.queryByText(INPUT_CHANGED)).toBeNull();
  });

  it('inputs changing while the create request is in flight → no buttons for the old order', async () => {
    let answer: (v: unknown) => void = () => {};
    route({ '/api/createPaypalOrder': () => new Promise((r) => { answer = r; }) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(calls('/api/createPaypalOrder')).toHaveLength(1));
    view.rerender(shuttle('roundtrip'));
    await act(async () => { answer(created('ORD-1')); });
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    expect(buttons).toHaveLength(0);
  });

  it('an order dropped for changed inputs is never captured even if the SDK still calls onApprove', async () => {
    route({ '/api/createPaypalOrder': () => created('ORD-1') });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    view.rerender(shuttle('roundtrip'));
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); });
    expect(calls('/api/capturePaypalOrder')).toHaveLength(0);
    expect(localStorage.getItem(recoveryKey('single'))).toBeNull();
  });

  it('two windows for the same answers: only the newest order can be charged, the older window never', async () => {
    let n = 0;
    route({ '/api/createPaypalOrder': () => created(`ORD-${++n}`), '/api/capturePaypalOrder': (b) => final(String(b.orderID)) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    // Change an answer and change it back → the second order carries exactly the first order's values.
    view.rerender(shuttle('roundtrip'));
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    view.rerender(shuttle('oneway'));
    fireEvent.click(await screen.findByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(2));
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); });
    expect(calls('/api/capturePaypalOrder')).toHaveLength(0);
    expect(localStorage.getItem(recoveryKey('single'))).toBeNull();
    await act(async () => { await buttons[1].onApprove({ orderID: 'ORD-2' }); });
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); });
    expect(calls('/api/capturePaypalOrder').map((b) => b.orderID)).toEqual(['ORD-2']);
  });

  it('cart: a window left from before a PayPal error is never charged once a new order exists', async () => {
    let n = 0;
    route({ '/api/createCartOrder': () => ({ ok: true, data: { orderID: `CART-${++n}`, usdAmount: '100.00', totalKRW: 135000 } }), '/api/captureCartOrder': (b) => final(String(b.orderID)) });
    render(<CartCheckout onClose={vi.fn()} />);
    const book = () => screen.findByRole('button', { name: CART_CONFIRM });
    fireEvent.click(await book());
    await waitFor(() => expect(buttons).toHaveLength(1));
    act(() => { buttons[0].onError(new Error('popup')); });
    fireEvent.click(await book());
    await waitFor(() => expect(buttons).toHaveLength(2));
    await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
    expect(calls('/api/captureCartOrder')).toHaveLength(0);
    await act(async () => { await buttons[1].onApprove({ orderID: 'CART-2' }); });
    await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
    expect(calls('/api/captureCartOrder').map((b) => b.orderID)).toEqual(['CART-2']);
  });

  it('a late cancel or error of the older window leaves the newer order on screen and payable', async () => {
    let n = 0;
    route({ '/api/createPaypalOrder': () => created(`ORD-${++n}`), '/api/capturePaypalOrder': (b) => final(String(b.orderID)) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    view.rerender(shuttle('roundtrip'));
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    view.rerender(shuttle('oneway'));
    fireEvent.click(await screen.findByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(2));
    act(() => { buttons[0].onCancel(); });
    act(() => { buttons[0].onError(new Error('late popup error')); });
    expect(screen.queryByText('Book now')).toBeNull();
    expect(screen.queryByText(/late popup error/)).toBeNull();
    await act(async () => { await buttons[1].onApprove({ orderID: 'ORD-2' }); });
    expect(calls('/api/capturePaypalOrder').map((b) => b.orderID)).toEqual(['ORD-2']);
  });

  it('a cancelled order, and an older order while the next one is being made, are never charged', async () => {
    let n = 0;
    let answer: (v: unknown) => void = () => {};
    route({ '/api/createPaypalOrder': () => (++n === 2 ? new Promise((r) => { answer = r; }) : created(`ORD-${n}`)), '/api/capturePaypalOrder': (b) => final(String(b.orderID)) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    view.rerender(shuttle('roundtrip'));
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    view.rerender(shuttle('oneway'));
    fireEvent.click(await screen.findByText('Book now'));
    await waitFor(() => expect(calls('/api/createPaypalOrder')).toHaveLength(2));
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); });
    await act(async () => { answer(created('ORD-2')); });
    await waitFor(() => expect(buttons).toHaveLength(2));
    act(() => { buttons[1].onCancel(); });
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    await act(async () => { await buttons[1].onApprove({ orderID: 'ORD-2' }); });
    expect(calls('/api/capturePaypalOrder')).toHaveLength(0);
  });

  it.each([['error first', ['onError', 'onCancel']], ['cancel first', ['onCancel', 'onError']]] as const)('window closed early, PayPal fires both callbacks (%s) → the guest reads the cancel sentence', async (_name, order) => {
    route({ '/api/createPaypalOrder': () => created('ORD-1') });
    render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    for (const name of order) act(() => { buttons[0][name](new Error('Detected popup close')); });
    expect(screen.getByText('Payment cancelled.')).toBeInTheDocument();
    expect(screen.queryByText(/Detected popup close/)).toBeNull();
    expect(screen.getByText('Book now')).toBeInTheDocument();
  });

  it('a late cancel of the older window does not replace why the next order failed', async () => {
    let n = 0;
    route({ '/api/createPaypalOrder': () => (++n === 1 ? created('ORD-1') : { ok: false, code: 'SLOT_FULL', error: 'Slot full' }) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    view.rerender(shuttle('roundtrip'));
    fireEvent.click(await screen.findByText('Book now'));
    expect(await screen.findByText('full')).toBeInTheDocument();
    act(() => { buttons[0].onCancel(); });
    expect(screen.getByText('full')).toBeInTheDocument();
    expect(screen.queryByText('Payment cancelled.')).toBeNull();
  });

  it('a payment notice that appeared in a hidden form is shown once the form is back', async () => {
    route({ '/api/createPaypalOrder': () => created('ORD-1'), '/api/capturePaypalOrder': (b) => pendingCapture(String(b.orderID)) });
    const form = (hidden: boolean) => <div hidden={hidden}>{shuttle('oneway')}</div>;
    const view = render(form(false));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    view.rerender(form(true));
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); });
    expect(document.activeElement).toBe(document.body);
    view.rerender(form(false));
    expect(view.container.contains(document.activeElement)).toBe(true);
  });

  it('cart: window closed early, error then cancel → no technical sentence, the same order is still payable', async () => {
    route({ '/api/createCartOrder': () => ({ ok: true, data: { orderID: 'CART-1', usdAmount: '100.00', totalKRW: 135000 } }), '/api/captureCartOrder': (b) => final(String(b.orderID)) });
    render(<CartCheckout onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: CART_CONFIRM }));
    await waitFor(() => expect(buttons).toHaveLength(1));
    act(() => { buttons[0].onError(new Error('Detected popup close')); });
    act(() => { buttons[0].onCancel(); });
    expect(screen.queryByText(/Detected popup close/)).toBeNull();
    await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
    expect(calls('/api/captureCartOrder').map((b) => b.orderID)).toEqual(['CART-1']);
  });

  it('cart: the other way round, cancel then error → no technical sentence either; an error of a reopened window is shown', async () => {
    route({ '/api/createCartOrder': () => ({ ok: true, data: { orderID: 'CART-1', usdAmount: '100.00', totalKRW: 135000 } }) });
    render(<CartCheckout onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: CART_CONFIRM }));
    await waitFor(() => expect(buttons).toHaveLength(1));
    act(() => { buttons[0].createOrder(); buttons[0].onCancel(); buttons[0].onError(new Error('Detected popup close')); });
    expect(screen.queryByText(/Detected popup close/)).toBeNull();
    act(() => { buttons[0].createOrder(); buttons[0].onError(new Error('card network down')); });
    expect(screen.getByText(/card network down/)).toBeInTheDocument();
  });

  it('the coupon was refused right before the charge, the guest learns it only from a later check → the reason in the guest\'s words', async () => {
    const closed = { ...refused('ORD-1'), error: 'Payment was not completed. You can start a new payment.', evidence: 'order_voided', preCaptureCode: 'COUPON_ALREADY_USED' };
    route({ '/api/createPaypalOrder': () => created('ORD-1'), '/api/capturePaypalOrder': () => closed });
    pointer({ orderID: 'ORD-1', productType: 'kpop_shuttle_oneway' });
    render(shuttle('oneway', { p: { ...P, prepayErrors: { COUPON_NOT_APPLIED: 'Coupon could not be applied.' } } }));
    await act(async () => { fireEvent.click(screen.getByText(recoveryCopy('en').check)); });
    expect(screen.getByText('Coupon could not be applied.')).toBeInTheDocument();
    expect(screen.queryByText(/COUPON_ALREADY_USED/)).toBeNull();
    expect(localStorage.getItem(recoveryKey('single'))).toBeNull();
  });

  it('a window left open by a closed booking screen is never charged (single and cart)', async () => {
    route({
      '/api/createPaypalOrder': () => created('ORD-1'), '/api/capturePaypalOrder': (b) => final(String(b.orderID)),
      '/api/createCartOrder': () => ({ ok: true, data: { orderID: 'CART-1', usdAmount: '100.00', totalKRW: 135000 } }), '/api/captureCartOrder': (b) => final(String(b.orderID)),
    });
    const single = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    single.unmount();
    const cart = render(<CartCheckout onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: CART_CONFIRM }));
    await waitFor(() => expect(buttons).toHaveLength(2));
    cart.unmount();
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); await buttons[1].onApprove({ orderID: 'CART-1' }); });
    expect(calls('/api/capturePaypalOrder')).toHaveLength(0);
    expect(calls('/api/captureCartOrder')).toHaveLength(0);
    expect(localStorage.getItem(recoveryKey('single'))).toBeNull();
    expect(localStorage.getItem(recoveryKey('cart'))).toBeNull();
  });

  it('cart: a late cancel or error of the older window leaves the newer order payable, also after its own cancel', async () => {
    let n = 0;
    route({ '/api/createCartOrder': () => ({ ok: true, data: { orderID: `CART-${++n}`, usdAmount: '100.00', totalKRW: 135000 } }), '/api/captureCartOrder': (b) => final(String(b.orderID)) });
    render(<CartCheckout onClose={vi.fn()} />);
    const book = () => screen.findByRole('button', { name: CART_CONFIRM });
    fireEvent.click(await book());
    await waitFor(() => expect(buttons).toHaveLength(1));
    act(() => { buttons[0].onError(new Error('popup')); });
    fireEvent.click(await book());
    await waitFor(() => expect(buttons).toHaveLength(2));
    act(() => { buttons[0].onCancel(); });
    act(() => { buttons[0].onError(new Error('late popup error')); });
    expect(screen.queryByText(/late popup error/)).toBeNull();
    expect(screen.queryByRole('button', { name: CART_CONFIRM })).toBeNull();
    // Cancel keeps the same buttons on screen for the same order, so pressing PayPal again must still work.
    act(() => { buttons[1].onCancel(); });
    await act(async () => { await buttons[1].onApprove({ orderID: 'CART-2' }); });
    expect(calls('/api/captureCartOrder').map((b) => b.orderID)).toEqual(['CART-2']);
  });

  it('cart: after a refused payment the next order gets its own PayPal buttons', async () => {
    let n = 0;
    route({ '/api/createCartOrder': () => ({ ok: true, data: { orderID: `CART-${++n}`, usdAmount: '100.00', totalKRW: 135000 } }), '/api/captureCartOrder': (b) => (b.orderID === 'CART-1' ? refused('CART-1') : final(String(b.orderID))) });
    render(<CartCheckout onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: CART_CONFIRM }));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
    fireEvent.click(await screen.findByRole('button', { name: CART_CONFIRM }));
    await waitFor(() => expect(buttons).toHaveLength(2));
    await act(async () => { await buttons[1].onApprove({ orderID: 'CART-2' }); });
    expect(calls('/api/captureCartOrder').map((b) => b.orderID)).toEqual(['CART-1', 'CART-2']);
  });

  it('product switched while "Check this order" is running → the answer is judged against the new product', async () => {
    let finish: (v: unknown) => void = () => {};
    pointer({ orderID: 'C-1', productType: 'kpop_shuttle_oneway' });
    route({ '/api/capturePaypalOrder': () => new Promise((r) => { finish = r; }) });
    const view = render(shuttle('oneway'));
    fireEvent.click(await screen.findByText('Check this order'));
    await waitFor(() => expect(calls('/api/capturePaypalOrder')).toHaveLength(1));
    view.rerender(shuttle('roundtrip'));
    await act(async () => { finish(final('C-1')); });
    expect(await screen.findByText(OTHER_ORDER)).toBeInTheDocument();
    expect(screen.queryByText('Booking Confirmed!')).toBeNull();
  });

  it('product switched while the capture is in flight → final shows the neutral notice, never the new product confirmation', async () => {
    let finish: (v: unknown) => void = () => {};
    route({ '/api/createPaypalOrder': () => created('ORD-1'), '/api/capturePaypalOrder': () => new Promise((r) => { finish = r; }) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    let approving: Promise<void> = Promise.resolve();
    await act(async () => { approving = buttons[0].onApprove({ orderID: 'ORD-1' }); });
    view.rerender(shuttle('roundtrip'));
    await act(async () => { finish(final('ORD-1')); await approving; });
    expect(await screen.findByText(OTHER_ORDER)).toBeInTheDocument();
    expect(screen.queryByText('Booking Confirmed!')).toBeNull();
  });

  it('a capture already running is never touched by an input change', async () => {
    let finish: (v: unknown) => void = () => {};
    route({ '/api/createPaypalOrder': () => created('ORD-1'), '/api/capturePaypalOrder': () => new Promise((r) => { finish = r; }) });
    const view = render(shuttle('oneway'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    let approving: Promise<void> = Promise.resolve();
    await act(async () => { approving = buttons[0].onApprove({ orderID: 'ORD-1' }); });
    view.rerender(shuttle('roundtrip'));
    await act(async () => { finish(pendingCapture('ORD-1')); await approving; });
    expect(await screen.findByText('Check this order')).toBeInTheDocument();
    expect(calls('/api/createPaypalOrder')).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(recoveryKey('single')) || 'null')).toMatchObject({ orderID: 'ORD-1' });
  });
});

describe('C-1 — a restored order of another product / flow turns out final', () => {
  it('planner order checked on the charter page: no confirmed overlay, neutral notice, pointer kept for the planner page', async () => {
    pointer({ orderID: 'P-1', productType: 'ai-planner-full' });
    route({ '/api/capturePaypalOrder': () => final('P-1') });
    const onSuccess = vi.fn();
    render(<PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} onPaymentSuccess={onSuccess} />);
    fireEvent.click(await screen.findByText('Check this order'));
    expect(await screen.findByText(OTHER_ORDER)).toBeInTheDocument();
    expect(screen.queryByText('Booking Confirmed!')).toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(recoveryKey('single')) || 'null')).toMatchObject({ orderID: 'P-1', productType: 'ai-planner-full' });
  });

  it('another single booking (tour) checked on the charter page: pointer cleared, neutral notice, no confirmed overlay', async () => {
    pointer({ orderID: 'T-1', productType: 'tour_dmz' });
    route({ '/api/capturePaypalOrder': () => final('T-1') });
    render(<PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} />);
    fireEvent.click(await screen.findByText('Check this order'));
    expect(await screen.findByText(OTHER_ORDER)).toBeInTheDocument();
    expect(screen.queryByText('Booking Confirmed!')).toBeNull();
    expect(localStorage.getItem(recoveryKey('single'))).toBeNull();
    expect(screen.getByText('Book now')).toBeInTheDocument();
  });

  it('the same product still confirms normally (regression guard)', async () => {
    pointer({ orderID: 'C-1', productType: 'charter_seoul_city' });
    route({ '/api/capturePaypalOrder': () => final('C-1') });
    render(<PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} />);
    fireEvent.click(await screen.findByText('Check this order'));
    expect(await screen.findByText('Booking Confirmed!')).toBeInTheDocument();
    expect(screen.queryByText(OTHER_ORDER)).toBeNull();
  });

  it.each([['check', 'another member', { uid: 'member-b' }], ['check', 'nobody', null], ['payment', 'another member', { uid: 'member-b' }]] as const)('%s: the account changes to %s while the answer is on its way → booked, but no name or e-mail of the first member', async (kind, _to, next) => {
    let finish: (v: unknown) => void = () => {};
    mocks.auth.currentUser = { uid: 'member-a' };
    route({ '/api/createPaypalOrder': () => created('C-1'), '/api/capturePaypalOrder': () => new Promise((r) => { finish = r; }) });
    if (kind === 'check') pointer({ orderID: 'C-1', productType: 'charter_seoul_city' });
    render(<PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} />);
    let approving: Promise<void> = Promise.resolve();
    if (kind === 'check') fireEvent.click(await screen.findByText('Check this order'));
    else {
      fireEvent.click(screen.getByText('Book now'));
      await waitFor(() => expect(buttons).toHaveLength(1));
      await act(async () => { approving = buttons[0].onApprove({ orderID: 'C-1' }); });
    }
    await waitFor(() => expect(calls('/api/capturePaypalOrder')).toHaveLength(1));
    mocks.auth.currentUser = next;
    await act(async () => { finish(final('C-1')); await approving; });
    expect(await screen.findByText('Booking Confirmed!')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Pay Er|payer@example\.invalid/);
  });
  it('the same member, and a guest who signs up on the confirmation screen, still see their own name and e-mail', async () => {
    for (const [before, after] of [[{ uid: 'member-a' }, { uid: 'member-a' }], [null, { uid: 'member-new' }]]) {
      cleanup();
      mocks.auth.currentUser = before;
      pointer({ orderID: 'C-1', productType: 'charter_seoul_city' });
      route({ '/api/capturePaypalOrder': () => final('C-1') });
      const button = () => <PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} />;
      const view = render(button());
      fireEvent.click(await screen.findByText('Check this order'));
      expect(await screen.findByText('Booking Confirmed!')).toBeInTheDocument();
      mocks.auth.currentUser = after;
      view.rerender(button());
      expect(screen.getByText('Pay Er')).toBeInTheDocument();
      expect(screen.getByText('payer@example.invalid')).toBeInTheDocument();
    }
  });
  it.each([['a member who signed out meanwhile', { uid: 'member-a' }, 'NUDGE without address'], ['a guest', null, 'NUDGE payer@example.invalid']] as const)('cart: the answer belongs to %s → %s', async (_who, who, shown) => {
    let finish: (v: unknown) => void = () => {};
    mocks.auth.currentUser = who;
    pointer({ orderID: 'CART-1' }, 'cart');
    route({ '/api/captureCartOrder': () => new Promise((r) => { finish = r; }) });
    render(<CartCheckout onClose={() => {}} />);
    fireEvent.click(await screen.findByText('Check this order'));
    await waitFor(() => expect(calls('/api/captureCartOrder')).toHaveLength(1));
    mocks.auth.currentUser = null;
    await act(async () => { finish(final('CART-1')); });
    expect(await screen.findByText('Booking confirmed!')).toBeInTheDocument();
    expect(document.body.textContent).toContain(shown);
  });

  it('a create 409 naming another order stores the server productType with the pointer', async () => {
    route({ '/api/createPaypalOrder': () => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'P-9', flow: 'single', productType: 'ai-planner-full', paymentStatus: 'CAPTURED' }) });
    render(<PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} />);
    fireEvent.click(screen.getByText('Book now'));
    expect(await screen.findByText('Check this order')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(recoveryKey('single')) || 'null')).toMatchObject({ orderID: 'P-9', productType: 'ai-planner-full' });
  });

  it('pending first, final on the second check: the planner pointer is not re-labelled as the charter order (C-3 path)', async () => {
    pointer({ orderID: 'P-1', productType: 'ai-planner-full' });
    const replies = [pendingCapture('P-1'), final('P-1')];
    route({ '/api/capturePaypalOrder': () => replies.shift() });
    render(<PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} />);
    fireEvent.click(await screen.findByText('Check this order'));
    await waitFor(() => expect(calls('/api/capturePaypalOrder')).toHaveLength(1));
    expect(JSON.parse(localStorage.getItem(recoveryKey('single')) || 'null')).toMatchObject({ orderID: 'P-1', flow: 'single', productType: 'ai-planner-full' });
    fireEvent.click(await screen.findByText('Check this order'));
    expect(await screen.findByText(OTHER_ORDER)).toBeInTheDocument();
    expect(screen.queryByText('Booking Confirmed!')).toBeNull();
    expect(JSON.parse(localStorage.getItem(recoveryKey('single')) || 'null')).toMatchObject({ orderID: 'P-1', productType: 'ai-planner-full' });
  });

  it('planner page: create 409 names its own planner order → check → final → plan issuance runs and the pointer clears', async () => {
    route({
      '/api/createPaypalOrder': () => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'P-2', flow: 'single', productType: 'ai-planner-full', paymentStatus: 'CAPTURED' }),
      '/api/capturePaypalOrder': () => final('P-2'),
    });
    const onSuccess = vi.fn();
    render(<PayPalBookingButton productType="ai-planner-full" passengers={1} priceKRW={50000} lang="en" p={P} onPaymentSuccess={onSuccess} />);
    fireEvent.click(screen.getByText('Book now'));
    fireEvent.click(await screen.findByText('Check this order'));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('P-2'));
    expect(localStorage.getItem(recoveryKey('single'))).toBeNull();
    expect(screen.queryByText(OTHER_ORDER)).toBeNull();
  });

  it('cart screen: pending then final for a single order keeps its flow and never clears the cart', async () => {
    const replies = [pendingCapture('S-2'), final('S-2')];
    route({
      '/api/createCartOrder': () => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'S-2', flow: 'single', productType: 'charter_seoul_city', paymentStatus: 'CAPTURE_UNKNOWN' }),
      '/api/capturePaypalOrder': () => replies.shift(),
    });
    render(<CartCheckout onClose={() => {}} />);
    fireEvent.click(screen.getByText('Confirm & pay'));
    fireEvent.click(await screen.findByText('Check this order'));
    await waitFor(() => expect(calls('/api/capturePaypalOrder')).toHaveLength(1));
    expect(localStorage.getItem(recoveryKey('cart'))).toBeNull();
    fireEvent.click(await screen.findByText('Check this order'));
    expect(await screen.findByText(OTHER_ORDER)).toBeInTheDocument();
    expect(calls('/api/captureCartOrder')).toHaveLength(0);
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it('cart screen: a single order named by the create 409 confirms → cart not cleared, no success, neutral notice', async () => {
    route({
      '/api/createCartOrder': () => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'S-1', flow: 'single', productType: 'charter_seoul_city', paymentStatus: 'CAPTURE_UNKNOWN' }),
      '/api/capturePaypalOrder': () => final('S-1'),
    });
    render(<CartCheckout onClose={() => {}} />);
    fireEvent.click(screen.getByText('Confirm & pay'));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(recoveryKey('single')) || 'null')).toMatchObject({ orderID: 'S-1', productType: 'charter_seoul_city' }));
    fireEvent.click(await screen.findByText('Check this order'));
    expect(await screen.findByText(OTHER_ORDER)).toBeInTheDocument();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(screen.queryByText('Booking confirmed!')).toBeNull();
  });
});

/**
 * 2026-12-21 — paid on one screen, the answer never arrived, the guest starts again on the other one (cart ↔ single). The server may
 * have finished the booking and blocks nothing; only the pointer in this browser still says "the guest was not told".
 */
describe('the other screen\'s order is asked about before a new order is made', () => {
  const PAIRS = [['single', 'cart'], ['cart', 'single']] as const;
  type Flow = 'single' | 'cart';
  const capturePath = { single: '/api/capturePaypalOrder', cart: '/api/captureCartOrder' };
  const createPath = { single: '/api/createPaypalOrder', cart: '/api/createCartOrder' };
  const stored = (flow: Flow) => JSON.parse(localStorage.getItem(recoveryKey(flow)) || 'null');
  const open = (flow: Flow) => render(flow === 'cart' ? <CartCheckout onClose={() => {}} />
    : <PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} lang="en" p={P} />);
  const pay = async (flow: Flow) => { await act(async () => { fireEvent.click(screen.getByText(flow === 'cart' ? CART_CONFIRM : 'Book now')); }); };
  const lost = (paidOn: Flow) => pointer({ orderID: 'LOST-1', productType: paidOn === 'single' ? 'charter_seoul_city' : undefined }, paidOn);
  const stuck = { ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'LOST-1', paymentStatus: 'CAPTURED', finalized: false };
  const STILL_CHECKING = /Checking your payment result — Do not pay again/;

  it.each(PAIRS)('paid on the %s screen, the confirmation got lost → the %s screen says so and makes no order; the next click is a new booking', async (paidOn, screenNow) => {
    lost(paidOn);
    route({ [capturePath[paidOn]]: () => final('LOST-1'), [createPath[screenNow]]: () => created('NEW-1') });
    open(screenNow);
    await pay(screenNow);
    expect(screen.getByText(OTHER_ORDER)).toBeInTheDocument();
    expect(calls(capturePath[paidOn])).toEqual([{ orderID: 'LOST-1', reconcile: true }]);
    expect(calls(createPath[screenNow])).toHaveLength(0);
    expect(mocks.clear).not.toHaveBeenCalled();
    await pay(screenNow);
    expect(calls(createPath[screenNow])).toHaveLength(1);
    expect(calls(capturePath[paidOn])).toHaveLength(1);
  });

  it('the cart screen still finishes its own order after the guest was told on the single screen (the cart is emptied)', async () => {
    lost('cart');
    route({ '/api/captureCartOrder': () => final('LOST-1') });
    open('single');
    await pay('single');
    expect(stored('cart')).toMatchObject({ orderID: 'LOST-1', told: true });
    cleanup();
    open('cart');
    await act(async () => { fireEvent.click(screen.getByText('Check this order')); });
    expect(await screen.findByText('Booking confirmed!')).toBeInTheDocument();
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    expect(stored('cart')).toBeNull();
  });

  it.each(PAIRS)('%s order that was never charged → the %s screen goes straight on to the new order', async (paidOn, screenNow) => {
    lost(paidOn);
    route({ [capturePath[paidOn]]: () => refused('LOST-1'), [createPath[screenNow]]: () => created('NEW-1') });
    open(screenNow);
    await pay(screenNow);
    expect(calls(createPath[screenNow])).toHaveLength(1);
    expect(stored(paidOn)).toBeNull();
  });

  it.each([
    ['a follow-up step that can never be repeated', stuck, OTHER_ORDER],
    ['the cart was switched off meanwhile', { ok: false, code: 'CART_DISABLED', error: 'Cart checkout not enabled' }, STILL_CHECKING],
    ['another device started it', { ok: false, code: 'RECOVERY_AUTH_REQUIRED' }, /only be checked from the device/],
    ['under review', { ok: true, bookingStatus: 'PAYMENT_REVIEW', captureID: 'CAP-1' }, OTHER_ORDER],
  ] as const)('a cart order whose check never ends (%s) is told once and does not close the single screen for good', async (_why, answer, sentence) => {
    lost('cart');
    route({ '/api/captureCartOrder': () => answer, '/api/createPaypalOrder': () => created('NEW-1') });
    open('single');
    await pay('single');
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(calls('/api/createPaypalOrder')).toHaveLength(0);
    cleanup();
    open('single'); // also after a reload
    await pay('single');
    expect(calls('/api/createPaypalOrder')).toHaveLength(1);
    expect(stored('cart')).toMatchObject({ orderID: 'LOST-1', flow: 'cart' }); // still there for the cart screen
  });

  it.each(PAIRS)('nobody can say yet (%s order: no network, server down, result unknown) → the %s screen asks again on every click', async (paidOn, screenNow) => {
    lost(paidOn);
    const answers = [
      () => { throw new Error('offline'); },
      () => ({ ok: false, status: 503, json: async () => ({ ok: false, code: 'RECOVERY_CHECK_UNAVAILABLE' }) }),
      () => json(capturePath[paidOn], pendingCapture('LOST-1')),
      () => json(capturePath[paidOn], final('LOST-1')),
    ];
    mocks.authFetch.mockImplementation(async (url: string) => { if (url !== capturePath[paidOn]) throw new Error(`OFFLINE: unexpected ${url}`); return answers.shift()!(); });
    open(screenNow);
    for (let i = 0; i < 3; i += 1) { await pay(screenNow); expect(screen.getByText(STILL_CHECKING)).toBeInTheDocument(); }
    await pay(screenNow);
    expect(screen.getByText(OTHER_ORDER)).toBeInTheDocument();
    expect(calls(createPath[screenNow])).toHaveLength(0);
  });

  it('paying by QR after a failed PayPal start asks about the cart order as well', async () => {
    route({ '/api/captureCartOrder': () => final('LOST-1'), '/api/createPaypalOrder': () => ({ ok: false, error: 'PayPal is down' }) });
    open('single');
    await pay('single');
    lost('cart'); // paid in the cart meanwhile, the answer got lost
    const qr = async () => { await act(async () => { fireEvent.click(screen.getByText('Pay via QR (PayPal direct redirect)')); }); };
    await qr();
    expect(screen.getByText(OTHER_ORDER)).toBeInTheDocument();
    expect(screen.queryByText('QR PANEL')).toBeNull();
    await qr();
    expect(await screen.findByText('QR PANEL')).toBeInTheDocument();
  });

  it('a refund of the other order is told, then the screen is free', async () => {
    lost('cart');
    route({ '/api/captureCartOrder': () => ({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', finalized: true, paymentStatus: 'REFUNDED', orderID: 'LOST-1', refundID: 'R-1', error: 'Refunded in full.' }), '/api/createPaypalOrder': () => created('NEW-1') });
    open('single');
    await pay('single');
    expect(screen.getByText('Refunded in full.')).toBeInTheDocument();
    expect(stored('cart')).toBeNull();
    await pay('single');
    expect(calls('/api/createPaypalOrder')).toHaveLength(1);
  });

  it('the server names a cart order (409), its check confirms it → the single screen is free again, the cart keeps its pointer', async () => {
    const replies = [{ ...stuck, flow: 'cart' }, created('NEW-1')];
    route({ '/api/createPaypalOrder': () => replies.shift(), '/api/captureCartOrder': () => final('LOST-1') });
    open('single');
    await pay('single');
    await act(async () => { fireEvent.click(screen.getByText('Check this order')); });
    expect(screen.getByText(OTHER_ORDER)).toBeInTheDocument();
    expect(screen.queryByText('Check this order')).toBeNull();
    expect(stored('cart')).toMatchObject({ orderID: 'LOST-1', told: true });
    await pay('single');
    expect(calls('/api/createPaypalOrder')).toHaveLength(2);
    expect(buttons).toHaveLength(1);
  });

  it('"told" written by one tab frees the same screen in another tab and opens no panel there', async () => {
    open('single');
    const raw = (extra = {}) => JSON.stringify({ orderID: 'LOST-1', flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', review: false, updatedAt: 1, ...extra });
    const fire = (oldValue: string | null, newValue: string) => act(() => { window.dispatchEvent(new StorageEvent('storage', { key: recoveryKey('cart'), oldValue, newValue })); });
    fire(null, raw());
    expect(screen.getByText('Check this order')).toBeInTheDocument();
    fire(raw(), raw({ told: true }));
    expect(screen.queryByText('Check this order')).toBeNull();
    fire(null, raw({ told: true }));
    expect(screen.queryByText('Check this order')).toBeNull();
  });
});
