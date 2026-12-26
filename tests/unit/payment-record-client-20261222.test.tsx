// @vitest-environment jsdom
/**
 * 2026-12-22 payment record — browser side (KNOWN-RISKS §14). Fully offline: authFetch, PayPal SDK and analytics are mocked.
 *   - pointer rules: only a charge start replaces another order; "unknown" never lowers "paid"/"under review"; a refused check
 *     only adds its mark and keeps the start time; a full storage keeps the pointer in page memory.
 *   - the "already paid" question: shown instead of the pay button, no PayPal window / QR, dropped when the inputs change,
 *     "Book one more" resends the server's ack once.
 *   - a refused check (403): the check stays usable; there is no "book again" button (Astra 2026-12-22 #4·#5); only the last 4
 *     characters of the order number show (#3).
 *   - Astra #2: a paid-same answer that arrives after the member switched is never shown. #6: an old pointer without a product
 *     keeps none. #7: a pointer that failed to store is not hidden by an older stored one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, cleanup, renderHook } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ authFetch: vi.fn(), track: vi.fn(), paid: vi.fn(), user: null as null | { uid: string }, auth: { currentUser: null as null | { uid: string } } }));
vi.mock('@/lib/authFetch', () => ({ authFetch: mocks.authFetch }));
vi.mock('@/lib/posthog', () => ({ track: mocks.track }));
vi.mock('@/lib/analytics', () => ({ trackPaidConversion: mocks.paid, trackBeginCheckout: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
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
vi.mock('@/components/GuestSignupNudge', async () => {
  const R = await import('react');
  return { GuestSignupNudge: ({ onGoogleLogin }: { onGoogleLogin: () => void }) => R.createElement('button', { onClick: onGoogleLogin }, 'SIGN UP HERE') };
});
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
  recoveryKey, recoveryCopy, nextPointer, usePaymentRecovery, readPaymentRecovery, removePaymentRecovery, writePaymentRecovery,
  shownOrderID, classifyCaptureResponse, type PaymentRecovery,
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
const answerOf = (productType: string) => ({ orderID: 'ORD-A', flow: 'single' as const, paymentStatus: 'CAPTURE_UNKNOWN' as const, review: false, productType });
const pointer = (extra: Partial<PaymentRecovery> = {}): PaymentRecovery => ({ orderID: 'ORD-A', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, productType: 'airport_seoul_central', updatedAt: 1000, startedAt: 1000, ...extra });
const Button = ({ passengers = 2 }: { passengers?: number }) => (
  <PayPalBookingButton productType="airport_seoul_central" passengers={passengers} priceKRW={135000} lang="en" p={{ paypalBookBtn: 'Book now', paypalRetry: 'Retry' }} />
);

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.user = null; mocks.auth.currentUser = null;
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
    // 2026-12-25: "unknown" never lowers "paid" — unless the server says PayPal no longer has that money.
    const paid = { ...answer, paymentStatus: 'CAPTURED' as const, updatedAt: 1, startedAt: 1 };
    expect(nextPointer(paid, { ...answer, paymentStatus: 'CAPTURE_UNKNOWN' }, false, 5000)).toMatchObject({ paymentStatus: 'CAPTURED' });
    const moved = nextPointer(paid, { ...answer, paymentStatus: 'CAPTURE_UNKNOWN', moneyMoved: true }, false, 5000);
    expect(moved).toMatchObject({ paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(moved).not.toHaveProperty('moneyMoved');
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

describe('Astra #6: an old pointer without a product', () => {
  it('keeps no product after any answer of the same order — this screen\'s product is never written onto it', () => {
    const legacy = pointer({ productType: undefined });
    const refused = nextPointer(legacy, { ...answerOf('airport_seoul_central'), authRequired: true }, false, 9000)!;
    expect(refused.productType).toBeUndefined();
    expect(refused).not.toHaveProperty('productType');
    expect(nextPointer(legacy, answerOf('airport_seoul_central'), false, 9000)!.productType).toBeUndefined();
  });
});

describe('Astra #3 / re-review #1: the order number on the check panel', () => {
  it('always shows only its last 4 characters — a restored record may be another guest\'s', () => {
    expect(shownOrderID(pointer({ orderID: '8AV21645MN645605N', authRequired: true }))).toBe('****605N');
    expect(shownOrderID(pointer({ orderID: '8AV21645MN645605N' }))).toBe('****605N');
  });
  it('re-review #1: an "unknown" answer never lifts a refusal; a server answer that says so (authRequired:false) or a new charge does', () => {
    const refused = pointer({ authRequired: true });
    expect(nextPointer(refused, answerOf('airport_seoul_central'), false, 9000)).toMatchObject({ authRequired: true });
    expect(nextPointer(refused, { ...answerOf('airport_seoul_central'), authRequired: false }, false, 9000)).not.toHaveProperty('authRequired');
    expect(nextPointer(refused, answerOf('airport_seoul_central'), true, 9000)).not.toHaveProperty('authRequired');
  });
});

describe('removed: "book again" after a refused check', () => {
  it('the copy and the helpers for it are gone in every language (Astra #4·#5: no new order while the old one may still be charged)', async () => {
    const lib = await import('../../src/lib/paymentRecovery');
    expect(lib).not.toHaveProperty('canOfferNewBooking');
    expect(lib).not.toHaveProperty('NEW_BOOKING_AFTER_MS');
    for (const lang of ['ko', 'en', 'ja', 'zh']) expect(recoveryCopy(lang)).not.toHaveProperty('newBooking');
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
  it('Astra #7: an older stored order never hides a newer one that failed to store; a later write of another tab still wins', () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-A', updatedAt: 1000, startedAt: 1000 })));
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(writePaymentRecovery(pointer({ orderID: 'ORD-B', updatedAt: 2000, startedAt: 2000 }))).toBe(false);
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-B' });
    setItem.mockRestore();
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-C', updatedAt: 3000, startedAt: 3000 })));
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-C' });
    removePaymentRecovery('single', 'ORD-B');
  });
  it('re-review #3: another tab\'s late answer of an OLDER order never pushes a newer charge kept only in memory out of view', () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-A', updatedAt: 1000, startedAt: 1000 })));
    const { result } = renderHook(() => usePaymentRecovery('single'));
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    act(() => { result.current.remember({ orderID: 'ORD-B', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false }, { start: true }); });
    setItem.mockRestore();
    // the other tab: A's late "paid" answer fits and is written after B started
    const late = JSON.stringify(pointer({ orderID: 'ORD-A', paymentStatus: 'CAPTURED', updatedAt: Date.now() + 60_000, startedAt: 1000 }));
    const old = localStorage.getItem(recoveryKey('single'));
    localStorage.setItem(recoveryKey('single'), late);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: recoveryKey('single'), oldValue: old, newValue: late })); });
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-B' });
    expect(result.current.recovery).toMatchObject({ orderID: 'ORD-B' });
    removePaymentRecovery('single', 'ORD-B');
  });
  it('re-review #4: a tab clearing its order at the moment another tab writes a new one never deletes the new one', () => {
    writePaymentRecovery(pointer({ orderID: 'ORD-A', updatedAt: 1000, startedAt: 1000 }));
    const seenA = localStorage.getItem(recoveryKey('single'));
    // the other tab writes B between this tab's read and its delete
    writePaymentRecovery(pointer({ orderID: 'ORD-B', updatedAt: 2000, startedAt: 2000 }));
    const real = Storage.prototype.getItem;
    let raced = false;
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (!raced && key === recoveryKey('single')) { raced = true; return seenA; }
      return real.call(this, key);
    });
    removePaymentRecovery('single', 'ORD-A');
    getItem.mockRestore();
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-B' });
  });
  it('Astra #7 in the hook: a charge whose pointer failed to store is still the one this page holds', () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-A', updatedAt: 1, startedAt: 1 })));
    const { result } = renderHook(() => usePaymentRecovery('single'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    act(() => { result.current.remember({ orderID: 'ORD-B', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false }, { start: true }); });
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-B' });
    // the late answer of B is B's own, not "another order's late answer"
    act(() => { result.current.remember({ orderID: 'ORD-B', flow: 'single', paymentStatus: 'CAPTURED', review: false }); });
    expect(result.current.recovery).toMatchObject({ orderID: 'ORD-B', paymentStatus: 'CAPTURED' });
    removePaymentRecovery('single', 'ORD-B');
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
  it('Astra #2: an answer for member A that arrives after the switch to member B is never shown, not even for one render', async () => {
    mocks.user = { uid: 'A' }; mocks.auth.currentUser = { uid: 'A' };
    let answer: (value: unknown) => void = () => {};
    mocks.authFetch.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Button />);
    const seen: string[] = [];
    // Added nodes keep their text after React removes them again, so even one rendered frame is caught.
    const observer = new MutationObserver((records) => {
      for (const record of records) record.addedNodes.forEach((node) => { if ((node.textContent || '').includes('2027-03-01')) seen.push('date'); });
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    await act(async () => { answer({ ok: false, status: 409, json: async () => askedPaid() }); });
    observer.disconnect();
    expect(seen).toHaveLength(0);
    expect(screen.queryByText(rc.paidSame)).toBeNull();
  });
  it('re-review #2: a switch A → B → A while the request runs drops the answer (it may carry B\'s date)', async () => {
    mocks.user = { uid: 'A' }; mocks.auth.currentUser = { uid: 'A' };
    let answer: (value: unknown) => void = () => {};
    mocks.authFetch.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const view = render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Button />);
    mocks.user = { uid: 'A' }; mocks.auth.currentUser = { uid: 'A' };
    view.rerender(<Button />);
    await act(async () => { answer({ ok: false, status: 409, json: async () => askedPaid() }); });
    expect(screen.queryByText(rc.paidSame)).toBeNull();
    expect(document.body.textContent).not.toContain('2027-03-01');
  });
});

describe('PayPalBookingButton — refused check (403) on a restored order', () => {
  const restore = (extra: Partial<PaymentRecovery>) => localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ authRequired: true, ...extra })));
  it('the check stays usable and says how; no "book again" button, even long after the charge started (Astra #4·#5)', async () => {
    restore({ startedAt: 1 });
    render(<Button />);
    expect(await screen.findByText(rc.authSignIn)).toBeInTheDocument();
    expect(screen.getByText(rc.authPaypal)).toBeInTheDocument();
    expect(screen.getByText(rc.check).closest('button')).not.toBeDisabled();
    expect(screen.queryByText(/Book again/)).toBeNull();
    expect(screen.queryByText('Book now')).toBeNull();
  });
  it('Astra #3: only the last 4 characters of the order number show', async () => {
    restore({ orderID: '8AV21645MN645605N' });
    render(<Button />);
    expect(await screen.findByText('****605N')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('8AV21645MN645605N');
  });
  it('re-review #1: a restored record that was never refused also shows only the last 4 characters', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: '8AV21645MN645605N' })));
    render(<Button />);
    expect(await screen.findByText('****605N')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('8AV21645MN645605N');
  });
  it('re-review #1: a re-check that loses its connection keeps the refusal and the hidden number', async () => {
    restore({ orderID: '8AV21645MN645605N' });
    mocks.authFetch.mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(rc.check).closest('button')).not.toBeDisabled());
    expect(screen.getByText(rc.authSignIn)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('8AV21645MN645605N');
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: '8AV21645MN645605N', authRequired: true });
  });
  it('re-review #6: a record without its product is kept when the server says it is an AI plan, or does not say', async () => {
    for (const product of ['ai_planner_full', undefined]) {
      cleanup(); localStorage.clear();
      localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-P', productType: undefined })));
      route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-P', ...(product ? { productType: product } : {}) } }));
      render(<Button />);
      fireEvent.click(await screen.findByText(rc.check));
      expect(await screen.findByText(rc.otherOrder)).toBeInTheDocument();
      expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-P' });
    }
  });
  it('re-review #6: with the server naming another ordinary product it is that screen\'s order and is cleared; this product → own success', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-P', productType: undefined })));
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-P', productType: 'charter_dmz' } }));
    const view = render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    expect(await screen.findByText(rc.otherOrder)).toBeInTheDocument();
    expect(readPaymentRecovery('single')).toBeNull();
    view.unmount();
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-Q', productType: undefined })));
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-Q', productType: 'airport_seoul_central' } }));
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    await waitFor(() => expect(readPaymentRecovery('single')).toBeNull());
    expect(screen.queryByText(rc.otherOrder)).toBeNull();
  });
  it('a refused re-check keeps the pointer and the panel (nothing is dropped)', async () => {
    restore({ startedAt: 1 });
    route(() => createOk, () => ({ ok: false, code: 'RECOVERY_AUTH_REQUIRED' }));
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(rc.authSignIn)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(recoveryKey('single'))!)).toMatchObject({ orderID: 'ORD-A', authRequired: true, startedAt: 1 });
  });
});

/*
 * 2026-12-22 Astra 3rd review (12b8fb8). Each test below fails on 12b8fb8.
 */
describe('Astra 3rd review #5: an old record without a start time', () => {
  it('a late answer of the same order keeps its start at the record\'s last answer, never "now"', () => {
    const legacy = { ...pointer(), updatedAt: 1000 } as PaymentRecovery;
    delete legacy.startedAt;
    expect(nextPointer(legacy, answerOf('airport_seoul_central'), false, 9000)).toMatchObject({ startedAt: 1000, updatedAt: 9000 });
  });
  it('so it cannot push a newer charge that is kept only in memory out of view', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(writePaymentRecovery(pointer({ orderID: 'ORD-B', updatedAt: 5000, startedAt: 5000 }))).toBe(false);
    setItem.mockRestore();
    const legacy = { ...pointer({ orderID: 'ORD-A' }), updatedAt: 1000 } as PaymentRecovery;
    delete legacy.startedAt;
    // the other tab: the old order's late answer, written where it is the only record it can see
    writePaymentRecovery(nextPointer(legacy, answerOf('airport_seoul_central'), false, 9000)!);
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-B' });
  });
});

describe('Astra 3rd review #6: an order that cannot get its own key', () => {
  const failOwnKey = (orderID: string) => {
    const real = Storage.prototype.setItem;
    return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === `${recoveryKey('single')}:${orderID}`) throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, key, value);
    });
  };
  it('is not put in the shared place (another tab clearing its own order there could take it), and stays in this page\'s memory', () => {
    writePaymentRecovery(pointer({ orderID: 'ORD-A', updatedAt: 1000, startedAt: 1000 }));
    const spy = failOwnKey('ORD-B');
    expect(writePaymentRecovery(pointer({ orderID: 'ORD-B', updatedAt: 2000, startedAt: 2000 }))).toBe(false);
    spy.mockRestore();
    expect(JSON.parse(localStorage.getItem(recoveryKey('single'))!).orderID).toBe('ORD-A');
    removePaymentRecovery('single', 'ORD-A'); // the other tab finishes A
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-B' });
  });
  it('memory keeps one place per order: a second order that cannot be stored never pushes the first one out', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    writePaymentRecovery(pointer({ orderID: 'ORD-A', updatedAt: 1000, startedAt: 1000 }));
    writePaymentRecovery(pointer({ orderID: 'ORD-B', updatedAt: 2000, startedAt: 2000 }));
    spy.mockRestore();
    removePaymentRecovery('single', 'ORD-B'); // B was answered for good
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-A' });
  });
});

describe('Astra 3rd review #7: the product the server names wins over a wrong one in the record', () => {
  it('a record of an AI plan saved with an airport product is kept, corrected, and not shown as this airport booking', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-P', productType: 'airport_seoul_central' })));
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-P', amount: '100.00', productType: 'ai_planner_full' } }));
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    expect(await screen.findByText(rc.otherOrder)).toBeInTheDocument();
    expect(screen.queryByText('Booking Confirmed!')).toBeNull();
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-P', productType: 'ai_planner_full' });
  });
  it('a record with a wrong ordinary product is kept as well (something else on it may be wrong too)', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-P', productType: 'airport_seoul_central' })));
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-P', productType: 'charter_dmz' } }));
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    expect(await screen.findByText(rc.otherOrder)).toBeInTheDocument();
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-P', productType: 'charter_dmz' });
  });
});

describe('Astra 3rd review #2·#3: result screens of an order that came back from the record', () => {
  const DatedButton = () => (
    <PayPalBookingButton productType="airport_seoul_central" passengers={2} priceKRW={135000} dateStart="2027-03-05" lang="en" p={{ paypalBookBtn: 'Book now', paypalRetry: 'Retry' }} />
  );
  it('confirmed: the number is masked, and neither the amount nor the date typed in the form now is shown', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-R' })));
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-R', amount: '100.00', productType: 'airport_seoul_central' } }));
    render(<DatedButton />);
    fireEvent.click(await screen.findByText(rc.check));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('****RD-R');
    expect(dialog.textContent).not.toContain('ORD-R');
    expect(dialog.textContent).not.toContain('$100.00');
    expect(dialog.textContent).not.toContain('2027-03-05');
  });
  it('under review: the number is masked', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-R' })));
    route(() => createOk, () => ({ ok: false, bookingStatus: 'PAYMENT_REVIEW', paymentCaptured: true, captureID: 'CAP-R', orderID: 'ORD-R' }));
    render(<DatedButton />);
    fireEvent.click(await screen.findByText(rc.check));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('****RD-R');
    expect(dialog.textContent).not.toContain('ORD-R');
  });
  it('an order made on this page shows its number, amount and date; a switch to another member hides them (re-review #2)', async () => {
    mocks.user = { uid: 'A' }; mocks.auth.currentUser = { uid: 'A' };
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-NEW', amount: '100.00', productType: 'airport_seoul_central' } }));
    const view = render(<DatedButton />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-NEW' }));
    const dialog = () => screen.getByRole('dialog').textContent || '';
    expect(dialog()).toContain('ORD-NEW');
    expect(dialog()).toContain('$100.00 USD');
    expect(dialog()).toContain('2027-03-05');
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<DatedButton />);
    expect(dialog()).toContain('****-NEW');
    expect(dialog()).not.toContain('ORD-NEW');
    expect(dialog()).not.toContain('$100.00');
    expect(dialog()).not.toContain('2027-03-05');
  });
});

describe('Astra 3rd review #4: earlier payments could not be checked (503)', () => {
  it('offers only "try again" and contact — never the QR transfer, a second way to pay', async () => {
    mocks.authFetch.mockImplementation(async () => ({ ok: false, status: 503, json: async () => ({ ok: false, code: 'RECOVERY_CHECK_UNAVAILABLE', error: 'Could not verify earlier payments right now — please retry' }) }));
    render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    expect(await screen.findByText(rc.checkUnavailable)).toBeInTheDocument();
    expect(screen.queryByText(/Pay via QR/)).toBeNull();
    expect(screen.getByText(rc.contact).closest('a')).toHaveAttribute('href', 'https://wa.me/821087140611');
    expect(screen.getByText('Retry')).toBeInTheDocument();
  });
  it('any other order error offers the WhatsApp contact (no QR transfer for dated bookings, 2026-12-24)', async () => {
    mocks.authFetch.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({ ok: false, code: 'INTERNAL_ERROR', error: 'Order creation failed' }) }));
    render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    expect(await screen.findByText('Payment not opening? Contact us on WhatsApp')).toBeInTheDocument();
    expect(screen.queryByText(/Pay via QR/)).toBeNull();
  });
});

/*
 * 2026-12-22 Astra final review (c25073c). Each test below fails on c25073c.
 */
describe('Astra final review #1: an order that came back from a record is looked up only', () => {
  it('the check of a restored order asks the server to look it up only', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-R' })));
    const checks: Record<string, unknown>[] = [];
    route(() => createOk, (body) => { checks.push(body); return { ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-R', paymentStatus: 'CAPTURE_UNKNOWN' }; });
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    await waitFor(() => expect(checks).toHaveLength(1));
    expect(checks[0]).toEqual({ orderID: 'ORD-R', reconcile: true, lookupOnly: true });
  });
  it('the check of an order made on this page by the same visitor may still finish its charge', async () => {
    const checks: Record<string, unknown>[] = [];
    route(() => createOk, (body) => { checks.push(body); return { ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-NEW', paymentStatus: 'CAPTURE_UNKNOWN' }; });
    render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-NEW' }));
    fireEvent.click(await screen.findByText(rc.check));
    await waitFor(() => expect(checks).toHaveLength(2));
    expect(checks[1]).toEqual({ orderID: 'ORD-NEW', reconcile: true });
  });
});

describe('Astra final review #2: "try again" after the earlier-payment check failed', () => {
  it('keeps the QR transfer hidden until an order could be made', async () => {
    let answers = 0;
    mocks.authFetch.mockImplementation(async () => {
      answers += 1;
      return answers === 1
        ? { ok: false, status: 503, json: async () => ({ ok: false, code: 'RECOVERY_CHECK_UNAVAILABLE', error: 'x' }) }
        : { ok: false, status: 500, json: async () => ({ ok: false, code: 'INTERNAL_ERROR', error: 'Order creation failed' }) };
    });
    render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    fireEvent.click(await screen.findByText('Retry'));
    fireEvent.click(await screen.findByText('Book now'));
    expect(await screen.findByText('Order creation failed')).toBeInTheDocument();
    expect(screen.queryByText(/Pay via QR/)).toBeNull();
  });
});

describe('Astra final review #3: the answer is judged against the order it is about', () => {
  it('another tab starts a charge while an AI plan\'s answer is on its way: no confirmation of this booking, the plan\'s record stays', async () => {
    localStorage.setItem(`${recoveryKey('single')}:ORD-P`, JSON.stringify(pointer({ orderID: 'ORD-P', productType: 'ai_planner_full', startedAt: 1000 })));
    let answer: (value: unknown) => void = () => {};
    mocks.authFetch.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    render(<Button />);
    fireEvent.click(await screen.findByText(rc.check));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
    const newer = JSON.stringify(pointer({ orderID: 'ORD-B', startedAt: Date.now(), updatedAt: Date.now() }));
    localStorage.setItem(recoveryKey('single'), newer);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: recoveryKey('single'), oldValue: null, newValue: newer })); });
    await act(async () => { answer({ ok: true, status: 200, json: async () => ({ ok: true, finalized: true, data: { orderID: 'ORD-P', productType: 'ai_planner_full' } }) }); });
    expect(screen.queryByText('Booking Confirmed!')).toBeNull();
    expect(localStorage.getItem(`${recoveryKey('single')}:ORD-P`)).not.toBeNull();
  });
});

describe('Astra final review #4: a new visitor signs in on the open window', () => {
  it('the order of the guest before shows a masked number and no date, and is looked up only', async () => {
    const checks: Record<string, unknown>[] = [];
    route(() => createOk, (body) => { checks.push(body); return checks.length === 1
      ? { ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-NEW', paymentStatus: 'CAPTURE_UNKNOWN' }
      : { ok: true, finalized: true, data: { orderID: 'ORD-NEW', amount: '100.00', productType: 'airport_seoul_central' } }; });
    const Dated = () => <PayPalBookingButton productType="airport_seoul_central" passengers={2} priceKRW={135000} dateStart="2027-03-05" lang="en" p={{ paypalBookBtn: 'Book now', paypalRetry: 'Retry' }} />;
    const view = render(<Dated />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-NEW' }));
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Dated />);
    fireEvent.click(await screen.findByText(rc.check));
    const dialog = await screen.findByRole('dialog');
    expect(checks[1]).toMatchObject({ lookupOnly: true });
    expect(dialog.textContent).toContain('****-NEW');
    expect(dialog.textContent).not.toContain('ORD-NEW');
    expect(dialog.textContent).not.toContain('2027-03-05');
  });
});

describe('Astra final review #5: a guest order\'s refund told to a later visitor', () => {
  it('without refund details still ends the order on the screen', () => {
    expect(classifyCaptureResponse({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', finalized: true, closed: true, orderID: 'ORD-A', error: 'This order is closed.' }, 'ORD-A'))
      .toMatchObject({ kind: 'refunded', refundID: '' });
  });
});

describe('Astra final review #7·#8: records', () => {
  it('#7 an older page\'s record kept only in the shared place gets its own key before a new order takes that place', () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify(pointer({ orderID: 'ORD-A', productType: 'ai_planner_full' })));
    writePaymentRecovery(pointer({ orderID: 'ORD-B', updatedAt: 2000, startedAt: 2000 }));
    removePaymentRecovery('single', 'ORD-B');
    expect(readPaymentRecovery('single')).toMatchObject({ orderID: 'ORD-A', productType: 'ai_planner_full' });
  });
  it('#8 a settled order\'s own record is deleted even while the screen shows another order', () => {
    const { result } = renderHook(() => usePaymentRecovery('single'));
    act(() => { result.current.remember({ orderID: 'ORD-A', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false }, { start: true }); });
    act(() => { result.current.remember({ orderID: 'ORD-B', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false }, { start: true }); });
    expect(result.current.recovery).toMatchObject({ orderID: 'ORD-B' });
    act(() => { result.current.clearRecovery('ORD-A'); });
    expect(localStorage.getItem(`${recoveryKey('single')}:ORD-A`)).toBeNull();
    expect(result.current.recovery).toMatchObject({ orderID: 'ORD-B' });
  });
});

/*
 * 2026-12-22 Astra extra review (36fd979) #1. Fails on 36fd979.
 */
describe('Astra extra review #1: a guest\'s result and someone who signs in on the window', () => {
  const guestPays = async () => {
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-NEW', amount: '100.00', productType: 'airport_seoul_central', payerName: 'Pay Er', payerEmail: 'payer@example.invalid' } }));
    const view = render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-NEW' }));
    expect(screen.getByRole('dialog').textContent).toContain('payer@example.invalid');
    return view;
  };
  it('someone signs in from elsewhere on the page: the name, e-mail, number and amount go', async () => {
    const view = await guestPays();
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Button />);
    const text = screen.getByRole('dialog').textContent || '';
    expect(text).not.toMatch(/Pay Er|payer@example\.invalid|ORD-NEW|\$100\.00/);
  });
  // 2026-12-23: the free AI plan that comes with a charter belongs to that payment, so its note follows the same rule.
  it('charter: the free-plan note goes when the account changes and does not come back after a sign-out', async () => {
    const Charter = () => <PayPalBookingButton productType="charter_dmz" passengers={2} priceKRW={135000} lang="en" p={{ paypalBookBtn: 'Book now', paypalRetry: 'Retry' }} />;
    route(() => createOk, () => ({ ok: true, finalized: true, data: { orderID: 'ORD-NEW', amount: '100.00', productType: 'charter_dmz', payerName: 'Pay Er', payerEmail: 'payer@example.invalid' } }));
    const view = render(<Charter />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-NEW' }));
    expect(screen.getByTestId('charter-plan-perk-done')).toBeTruthy();
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Charter />);
    expect(screen.queryByTestId('charter-plan-perk-done')).toBeNull();
    mocks.user = null; mocks.auth.currentUser = null;
    view.rerender(<Charter />);
    expect(screen.queryByTestId('charter-plan-perk-done')).toBeNull();
  });
  // Astra check of 6ac3833 #1: the sign-up button used to lift the hiding without proving the new account is the guest's.
  it('the guest signs up from this confirmation screen: the details go, and do not come back for the next person or a sign-out', async () => {
    const view = await guestPays();
    fireEvent.click(screen.getByText('SIGN UP HERE'));
    mocks.user = { uid: 'NEW' }; mocks.auth.currentUser = { uid: 'NEW' };
    view.rerender(<Button />);
    expect(screen.getByRole('dialog').textContent).not.toMatch(/Pay Er|payer@example\.invalid|ORD-NEW|\$100\.00/);
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Button />);
    expect(screen.getByRole('dialog').textContent).not.toMatch(/Pay Er|payer@example\.invalid|ORD-NEW|\$100\.00/);
    mocks.user = null; mocks.auth.currentUser = null;
    view.rerender(<Button />);
    expect(screen.getByRole('dialog').textContent).not.toMatch(/Pay Er|payer@example\.invalid|ORD-NEW|\$100\.00/);
  });
  // Astra check of 6ac3833 #2: the next person signs in, then out — the guest's details used to show again.
  it('someone signs in and then out again: the guest\'s details stay gone', async () => {
    const view = await guestPays();
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Button />);
    mocks.user = null; mocks.auth.currentUser = null;
    view.rerender(<Button />);
    const text = screen.getByRole('dialog').textContent || '';
    expect(text).not.toMatch(/Pay Er|payer@example\.invalid|ORD-NEW|\$100\.00/);
    expect(text).toContain('Booking Confirmed!');
  });
  it('nobody else signs in: the guest keeps the whole result', async () => {
    const view = await guestPays();
    view.rerender(<Button />);
    const text = screen.getByRole('dialog').textContent || '';
    expect(text).toContain('payer@example.invalid'); expect(text).toContain('ORD-NEW'); expect(text).toContain('$100.00');
  });
  // Astra check of 6ac3833 #3: the "our team is checking" screen showed the guest's full order number to anyone signed in.
  it('the staff-check screen: the full number only for the guest, and not again after someone signs in and out', async () => {
    route(() => createOk, () => ({ ok: true, finalized: false, bookingStatus: 'PAYMENT_REVIEW', paymentCaptured: true, paymentStatus: 'CAPTURED', orderID: 'ORD-NEW', captureID: 'CAP-1' }));
    const view = render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-NEW' }));
    expect(screen.getByRole('dialog').textContent).toContain('ORD-NEW');
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Button />);
    expect(screen.getByRole('dialog').textContent).not.toContain('ORD-NEW');
    mocks.user = null; mocks.auth.currentUser = null;
    view.rerender(<Button />);
    expect(screen.getByRole('dialog').textContent).not.toContain('ORD-NEW');
  });
  it('someone signed in before the answer came: the guest\'s name and e-mail are not shown to them', async () => {
    let answer: (value: unknown) => void = () => {};
    mocks.authFetch.mockImplementation(async (url: string) => url === '/api/createPaypalOrder'
      ? { ok: true, status: 200, json: async () => createOk }
      : new Promise((resolve) => { answer = resolve; }));
    const view = render(<Button />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    mocks.user = { uid: 'B' }; mocks.auth.currentUser = { uid: 'B' };
    view.rerender(<Button />);
    const done = act(() => buttons[0].onApprove({ orderID: 'ORD-NEW' }));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(2));
    answer({ ok: true, status: 200, json: async () => ({ ok: true, finalized: true, data: { orderID: 'ORD-NEW', amount: '100.00', productType: 'airport_seoul_central', payerName: 'Pay Er', payerEmail: 'payer@example.invalid' } }) });
    await done;
    expect(screen.getByRole('dialog').textContent).not.toMatch(/Pay Er|payer@example\.invalid/);
  });
});

describe('2026-12-22 screen check: the "already paid" heading is readable on the phone sheet', () => {
  it('gets the same dark amber as the recovery box in the tour window', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/index.css', 'utf8');
    const rule = css.slice(css.indexOf('.cocotrip-mobile-booking-dialog .customer-paypal-recovery [class*="text-amber-"]'));
    const head = rule.slice(0, rule.indexOf('{'));
    expect(head).toContain('.cocotrip-mobile-booking-dialog .customer-paypal-paid-same [class*="text-amber-"]');
    expect(rule.slice(rule.indexOf('{'), rule.indexOf('}'))).toContain('--ecp-amber-700');
  });
});
