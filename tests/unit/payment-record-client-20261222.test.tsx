// @vitest-environment jsdom
/**
 * 2026-12-22 payment record — browser side (KNOWN-RISKS §14). Fully offline: authFetch, PayPal SDK and analytics are mocked.
 *   - pointer rules: only a charge start replaces another order; "unknown" never lowers "paid"/"under review"; a refused check
 *     only adds its mark and keeps the start time; a full storage keeps the pointer in page memory.
 *   - the "already paid" question: shown instead of the pay button, no PayPal window / QR, dropped when the inputs change,
 *     "Book one more" resends the server's ack once.
 *   - a refused check (403): the check stays usable; "book again" shows only after 10 minutes, never for a paid / reviewed order.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, cleanup, renderHook } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ authFetch: vi.fn(), track: vi.fn(), paid: vi.fn() }));
vi.mock('@/lib/authFetch', () => ({ authFetch: mocks.authFetch }));
vi.mock('@/lib/posthog', () => ({ track: mocks.track }));
vi.mock('@/lib/analytics', () => ({ trackPaidConversion: mocks.paid, trackBeginCheckout: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: 'en' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { currentUser: null } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/exchange-rate', () => ({ formatPrice: (n: number) => String(n) }));
vi.mock('@/lib/discountFlags', () => ({ discountV2Enabled: () => false }));
vi.mock('@/lib/charterExtras', () => ({ charterOptionsBody: (o: unknown) => o }));
vi.mock('@/lib/tourSlotBooking', () => ({ tourSlotBody: () => ({}), SLOT_REJECT_LABELS: { en: { SLOT_FULL: 'full', DATE_UNAVAILABLE: 'unavailable' } } }));
vi.mock('@/lib/aiPlannerPrice', () => ({ fillPrice: (s: string) => s }));
vi.mock('@/lib/charterUsd', () => ({ charterCheckoutExpectedUsd: () => undefined, charterUsdFromKrw: () => 100 }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));
vi.mock('../../src/components/PayPalQrPanel', async () => {
  const R = await import('react');
  return { PayPalQrPanel: () => R.createElement('div', null, 'QR PANEL') };
});
vi.mock('react-router-dom', async () => {
  const R = await import('react');
  return { Link: ({ children, to }: { children: React.ReactNode; to: string }) => R.createElement('a', { href: to }, children) };
});

import { PayPalBookingButton } from '../../src/components/PayPalBookingButton';
import {
  recoveryKey, recoveryCopy, nextPointer, canOfferNewBooking, usePaymentRecovery, readPaymentRecovery, removePaymentRecovery,
  NEW_BOOKING_AFTER_MS, type PaymentRecovery,
} from '../../src/lib/paymentRecovery';

type ButtonsConfig = { onApprove: (data: { orderID: string }) => Promise<void> };
const buttons: ButtonsConfig[] = [];
const rc = recoveryCopy('en');
const createOk = { ok: true, data: { orderID: 'ORD-NEW', usdAmount: '100.00', krwAmount: 135000, currentRate: 1350, displayKRW: '135,000원', displayUSD: '$100.00 USD' } };
const askedPaid = (extra: Record<string, unknown> = {}) => ({ ok: false, code: 'ALREADY_PAID_SAME', ack: 'a'.repeat(64), dates: ['2027-03-01'], refundPending: false, error: 'already paid', ...extra });
const creates: Record<string, unknown>[] = [];
function route(create: (body: Record<string, unknown>) => unknown, capture: (body: Record<string, unknown>) => unknown = () => ({})) {
  mocks.authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const body = init && init.body ? JSON.parse(String(init.body)) : {};
    const reply = url === '/api/createPaypalOrder' ? (creates.push(body), create(body)) : capture(body);
    const value = (reply || {}) as { ok?: boolean };
    return { ok: value.ok === true, status: value.ok === true ? 200 : 409, json: async () => reply };
  });
}
const pointer = (extra: Partial<PaymentRecovery> = {}): PaymentRecovery => ({ orderID: 'ORD-A', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, productType: 'airport_seoul_central', updatedAt: 1000, startedAt: 1000, ...extra });
const Button = ({ passengers = 2 }: { passengers?: number }) => (
  <PayPalBookingButton productType="airport_seoul_central" passengers={passengers} priceKRW={135000} lang="en" p={{ paypalBookBtn: 'Book now', paypalRetry: 'Retry' }} />
);

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  removePaymentRecovery('single', 'ORD-A'); removePaymentRecovery('single', 'ORD-B'); // page-memory pointers of earlier tests
  buttons.length = 0;
  creates.length = 0;
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'offline-client');
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: ButtonsConfig) => { buttons.push(cfg); return { render: () => {}, isEligible: () => true }; }, FUNDING: {} };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('pointer rules (nextPointer)', () => {
  const answer = { orderID: 'ORD-A', flow: 'single' as const, paymentStatus: 'CAPTURE_UNKNOWN' as const, review: false, productType: 'airport_seoul_central' };
  it('way 4: a late answer of an old order never replaces a newer order; only a charge start does', () => {
    const newer = pointer({ orderID: 'ORD-B' });
    expect(nextPointer(newer, answer, false, 5000)).toBeNull();
    expect(nextPointer(newer, { ...answer, paymentStatus: 'CAPTURED' }, false, 5000)).toBeNull();
    expect(nextPointer(newer, answer, true, 5000)).toMatchObject({ orderID: 'ORD-A', startedAt: 5000, updatedAt: 5000 });
  });
  it('an empty place takes any answer (the AI planner re-creates its pointer after a failed issuance)', () => {
    expect(nextPointer(null, { ...answer, productType: 'ai_planner_full' }, false, 7000)).toMatchObject({ orderID: 'ORD-A', productType: 'ai_planner_full', startedAt: 7000 });
  });
  it('"unknown" never lowers the same order\'s "paid" or "under review"', () => {
    expect(nextPointer(pointer({ paymentStatus: 'CAPTURED' }), answer, false, 5000)).toMatchObject({ paymentStatus: 'CAPTURED' });
    expect(nextPointer(pointer({ review: true, paymentStatus: 'NOT_CAPTURED' }), answer, false, 5000)).toMatchObject({ review: true, paymentStatus: 'NOT_CAPTURED' });
    expect(nextPointer(pointer(), { ...answer, paymentStatus: 'CAPTURED' }, false, 5000)).toMatchObject({ paymentStatus: 'CAPTURED' });
  });
  it('a refused check only adds its mark; the start time stays; the same order keeps the flow and product of the screen that started it', () => {
    const next = nextPointer(pointer({ paymentStatus: 'CAPTURED', productType: 'charter_dmz' }), { ...answer, authRequired: true }, false, 9000)!;
    expect(next).toMatchObject({ authRequired: true, startedAt: 1000, updatedAt: 9000, paymentStatus: 'CAPTURED', productType: 'charter_dmz' });
  });
});

describe('"book again" after a refused check (canOfferNewBooking)', () => {
  const refused = pointer({ authRequired: true, startedAt: 1000 });
  const at = (ms: number) => 1000 + ms;
  it('needs all four: refused, not paid / reviewed, no charge running, 10 minutes since the charge started', () => {
    expect(canOfferNewBooking(refused, false, at(NEW_BOOKING_AFTER_MS))).toBe(true);
    expect(canOfferNewBooking(refused, false, at(NEW_BOOKING_AFTER_MS - 1))).toBe(false);
    expect(canOfferNewBooking({ ...refused, authRequired: false }, false, at(NEW_BOOKING_AFTER_MS))).toBe(false);
    expect(canOfferNewBooking({ ...refused, paymentStatus: 'CAPTURED' }, false, at(NEW_BOOKING_AFTER_MS))).toBe(false);
    expect(canOfferNewBooking({ ...refused, review: true }, false, at(NEW_BOOKING_AFTER_MS))).toBe(false);
    expect(canOfferNewBooking(refused, true, at(NEW_BOOKING_AFTER_MS))).toBe(false);
    expect(canOfferNewBooking(null, false, at(NEW_BOOKING_AFTER_MS))).toBe(false);
    // saved before this change (no start time): not offered until a check stamps one
    expect(canOfferNewBooking({ ...refused, startedAt: undefined }, false, at(10 * NEW_BOOKING_AFTER_MS))).toBe(false);
    // never the AI planner's or a cart order's pointer: it is their only hold against a second payment
    expect(canOfferNewBooking({ ...refused, productType: 'ai_planner_full' }, false, at(NEW_BOOKING_AFTER_MS))).toBe(false);
    expect(canOfferNewBooking({ ...refused, productType: 'ai-planner-full' }, false, at(NEW_BOOKING_AFTER_MS))).toBe(false);
    expect(canOfferNewBooking({ ...refused, flow: 'cart' }, false, at(NEW_BOOKING_AFTER_MS))).toBe(false);
  });
});

describe('usePaymentRecovery — storage', () => {
  it('way 4 across tabs: another tab started a newer charge → this tab\'s late answer for the old order writes nothing', () => {
    const { result } = renderHook(() => usePaymentRecovery('single'));
    act(() => { result.current.remember({ orderID: 'ORD-A', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false }, { start: true }); });
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-B', startedAt: Date.now() })));
    act(() => { result.current.remember({ orderID: 'ORD-A', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false }); });
    expect(JSON.parse(localStorage.getItem(recoveryKey('single'))!).orderID).toBe('ORD-B');
    expect(result.current.recovery).toMatchObject({ orderID: 'ORD-B' }); // the screen shows the order that holds the place
  });
  it('way 2: storage full → the pointer stays in page memory, so a booking window opened again still shows the check panel', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const first = renderHook(() => usePaymentRecovery('single'));
    let written = true;
    act(() => { written = first.result.current.remember({ orderID: 'ORD-A', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false }, { start: true }); });
    expect(written).toBe(false);
    first.unmount();
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-A' });
    const again = renderHook(() => usePaymentRecovery('single'));
    expect(again.result.current.recovery).toMatchObject({ orderID: 'ORD-A' });
    act(() => { again.result.current.clearRecovery('ORD-A'); });
    expect(readPaymentRecovery('single')).toBeNull();
  });
});

describe('PayPalBookingButton — "already paid" question', () => {
  it('shows the question instead of the pay button: no PayPal window, no QR; "Book one more" resends the ack once and opens PayPal', async () => {
    route((body) => (body.paidSameAck ? createOk : askedPaid()));
    render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    expect(await screen.findByText(rc.paidSame)).toBeInTheDocument();
    expect(screen.getByText(/2027-03-01/)).toBeInTheDocument();
    expect(screen.getByText(rc.viewBookings).closest('a')).toHaveAttribute('href', '/my-plans?tab=bookings');
    expect(screen.queryByText('Book now')).toBeNull();
    expect(screen.queryByText(/Pay via QR/)).toBeNull();
    expect(buttons).toHaveLength(0);
    expect(creates[0]).toMatchObject({ askPaidSame: true });
    expect(creates[0]).not.toHaveProperty('paidSameAck');
    fireEvent.click(screen.getByText(rc.bookAgain));
    await waitFor(() => expect(buttons).toHaveLength(1));
    expect(creates).toHaveLength(2);
    expect(creates[1]).toMatchObject({ askPaidSame: true, paidSameAck: 'a'.repeat(64) });
    expect(screen.queryByText(rc.paidSame)).toBeNull();
  });
  it('a refund still being checked is said; changed inputs drop the question (the next click asks the server again)', async () => {
    route(() => askedPaid({ refundPending: true, dates: [] }));
    const view = render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    expect(await screen.findByText(rc.paidRefund)).toBeInTheDocument();
    expect(screen.queryByText(/Service date/)).toBeNull();
    view.rerender(<Button passengers={3} />);
    await waitFor(() => expect(screen.queryByText(rc.paidSame)).toBeNull());
    expect(screen.getByText('Book now')).toBeInTheDocument();
  });
});

describe('PayPalBookingButton — refused check (403) on a restored order', () => {
  const restore = (extra: Partial<PaymentRecovery>) => localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ authRequired: true, ...extra })));
  it('the check stays usable and says how; "book again" only after 10 minutes since the charge started', async () => {
    restore({ startedAt: Date.now() - 5 * 60 * 1000 });
    render(<Button />);
    expect(await screen.findByText(rc.authSignIn)).toBeInTheDocument();
    expect(screen.getByText(rc.authPaypal)).toBeInTheDocument();
    expect(screen.getByText(rc.check).closest('button')).not.toBeDisabled();
    expect(screen.queryByText(rc.newBooking)).toBeNull();
  });
  it('after 10 minutes the guest may drop the order themselves → the pay button returns, nothing else is touched', async () => {
    restore({ startedAt: Date.now() - NEW_BOOKING_AFTER_MS - 1000 });
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.newBooking));
    expect(await screen.findByText('Book now')).toBeInTheDocument();
    expect(localStorage.getItem(recoveryKey('single'))).toBeNull();
    expect(mocks.authFetch).not.toHaveBeenCalled();
  });
  it('never for another product\'s order shown on this screen (it is dropped only on its own screen)', async () => {
    restore({ startedAt: 1, productType: 'charter_dmz' });
    render(<Button />);
    expect(await screen.findByText(rc.authSignIn)).toBeInTheDocument();
    expect(screen.queryByText(rc.newBooking)).toBeNull();
  });
  it('never for an order known as paid or under review', async () => {
    restore({ startedAt: 1, paymentStatus: 'CAPTURED' });
    render(<Button />);
    expect(await screen.findByText(rc.authSignIn)).toBeInTheDocument();
    expect(screen.queryByText(rc.newBooking)).toBeNull();
  });
  it('a refused re-check keeps the start time, so the 10-minute wait is not restarted', async () => {
    const started = Date.now() - NEW_BOOKING_AFTER_MS - 1000;
    restore({ startedAt: started });
    route(() => createOk, () => ({ ok: false, code: 'RECOVERY_AUTH_REQUIRED' }));
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(rc.newBooking)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(recoveryKey('single'))!).startedAt).toBe(started);
  });
});
