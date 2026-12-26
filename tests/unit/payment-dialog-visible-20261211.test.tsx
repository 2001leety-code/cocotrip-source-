// @vitest-environment jsdom
/**
 * 2026-12-11 payment results the customer must see at once (operator: "결제되면 창이 맨 위에 가 있어야지").
 * The tour booking dialog is a transformed, scrolling Radix dialog: a `fixed` overlay inside it sticks to the
 * dialog's scroll top, so "Booking Confirmed!" and the "do not pay again" screen rendered above the customer's view.
 * Now both are their own Radix dialogs on <body> with the title focused (nested correctly inside the tour dialog:
 * Escape closes only the result, the tour dialog stays), and the yellow "checking your payment" panel scrolls into
 * view, takes focus and is a status region when it newly appears — at the approve moment, before the capture answers —
 * but not on a reload's first paint. Fully offline — same mocks as payment-race-c1-c2.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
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
import { Dialog, DialogContent, DialogTitle } from '../../src/components/ui/dialog';
import { recoveryKey } from '../../src/lib/paymentRecovery';

type ButtonsConfig = { createOrder: () => string; onApprove: (data: { orderID: string }) => Promise<void> };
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
const created = (orderID: string) => ({ ok: true, data: { orderID, usdAmount: '100.00', krwAmount: 135000, currentRate: 1350, displayKRW: '135,000원', displayUSD: '$100.00 USD' } });
const final = (orderID: string) => ({ ok: true, finalized: true, data: { orderID, amount: '100.00', currency: 'USD', payerName: 'Pay Er', payerEmail: 'payer@example.invalid' } });
const review = (orderID: string) => ({ ok: true, finalized: false, retryable: false, paymentCaptured: true, paymentStatus: 'CAPTURED', bookingStatus: 'PAYMENT_REVIEW', orderID, captureID: 'CAP-1' });
const pending = (orderID: string) => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', finalized: false });
const P = { paypalBookBtn: 'Book now', paypalRetry: 'Retry' };
const PRODUCT = 'airport_seoul_central';
const DO_NOT_PAY_AGAIN = /do not pay again/i;
const scrollIntoView = vi.fn();
const outerOpenChange = vi.fn();

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  buttons.length = 0;
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'offline-client');
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: ButtonsConfig) => { buttons.push(cfg); return { render: () => {}, isEligible: () => true }; }, FUNDING: {} };
  // jsdom has no scrollIntoView; the component must not depend on it existing (other suites don't stub it).
  (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scrollIntoView;
});

/** The tour booking dialog's own parts (ui/dialog = transformed Radix modal) with the same scroll classes. */
function InTourDialog({ children }: { children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={outerOpenChange}>
      <DialogContent data-testid="tour-dialog" aria-describedby={undefined} className="cocotrip-mobile-booking-dialog max-w-md mx-auto max-h-[85vh] overflow-y-auto">
        <DialogTitle>Book This Tour</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
const button = () => <PayPalBookingButton productType={PRODUCT} passengers={2} priceKRW={135000} lang="en" p={P} />;

async function openButtons(capture: () => unknown, outer = true) {
  route({ '/api/createPaypalOrder': () => created('ORD-1'), '/api/capturePaypalOrder': capture });
  const view = render(outer ? <InTourDialog>{button()}</InTourDialog> : button());
  fireEvent.click(screen.getByText('Book now'));
  await waitFor(() => expect(buttons).toHaveLength(1));
  return view;
}
async function approve(capture: () => unknown, outer = true) {
  const view = await openButtons(capture, outer);
  await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); });
  return view;
}
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const outsideTourDialog = (el: HTMLElement) => !screen.getByTestId('tour-dialog').contains(el);

describe('Booking Confirmed! — its own dialog on <body>, never stuck at the top of the scrolled tour dialog', () => {
  it('is a dialog outside the transformed tour dialog, the title takes focus, keyboard focus can reach its buttons, Done closes it', async () => {
    await approve(() => final('ORD-1'));
    const dialog = await screen.findByRole('dialog', { name: 'Booking Confirmed!' });
    expect(outsideTourDialog(dialog)).toBe(true);
    const title = within(dialog).getByRole('heading', { name: 'Booking Confirmed!' });
    await waitFor(() => expect(document.activeElement).toBe(title));
    const done = within(dialog).getByRole('button', { name: 'Done' });
    act(() => { done.focus(); });
    expect(document.activeElement).toBe(done);
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Booking Confirmed!' })).toBeNull());
    expect(outerOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('tour-dialog').closest('[aria-hidden="true"]')).toBeNull();
  });

  it('Escape works like Done and leaves the tour dialog open; a tap on the dimmed backdrop does not close it', async () => {
    await approve(() => final('ORD-1'));
    const dialog = await screen.findByRole('dialog', { name: 'Booking Confirmed!' });
    await tick();
    fireEvent.pointerDown(dialog.parentElement as HTMLElement);
    await tick();
    expect(screen.getByRole('dialog', { name: 'Booking Confirmed!' })).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Booking Confirmed!' })).toBeNull());
    expect(outerOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('tour-dialog')).toBeInTheDocument();
  });

  it('page level (no outer dialog): on <body> too, and after Done the page is clickable again with nothing left aria-hidden', async () => {
    const { container } = await approve(() => final('ORD-1'), false);
    const dialog = await screen.findByRole('dialog', { name: 'Booking Confirmed!' });
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.style.pointerEvents).toBe('none');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await tick();
    expect(document.body.style.pointerEvents).toBe('');
    expect(container.closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByText('Book now')).toBeInTheDocument();
  });
});

describe('Payment received — "do not pay again" is in view at once', () => {
  it('is a dialog outside the tour dialog with the warning inside and the title focused; Done leads to the checking panel', async () => {
    await approve(() => review('ORD-1'));
    const dialog = await screen.findByRole('dialog', { name: 'Payment received' });
    expect(outsideTourDialog(dialog)).toBe(true);
    expect(within(dialog).getByText(DO_NOT_PAY_AGAIN)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('heading', { name: 'Payment received' })));
    scrollIntoView.mockClear();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Payment received; our team is verifying it');
    expect(status).toHaveTextContent(DO_NOT_PAY_AGAIN);
    await tick();
    expect(document.activeElement).toBe(screen.getByText('Payment received; our team is verifying it'));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('one Escape closes only the review dialog: the tour dialog stays, the checking panel shows with its title focused', async () => {
    await approve(() => review('ORD-1'));
    await screen.findByRole('dialog', { name: 'Payment received' });
    await tick();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(await screen.findByRole('status')).toHaveTextContent('Payment received; our team is verifying it');
    expect(screen.queryByRole('dialog', { name: 'Payment received' })).toBeNull();
    expect(outerOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('tour-dialog').closest('[aria-hidden="true"]')).toBeNull();
    await tick();
    expect(document.activeElement).toBe(screen.getByText('Payment received; our team is verifying it'));
  });
});

describe('Checking your payment result — the yellow panel', () => {
  it('appears at the approve moment (capture still running): scrolls into view once, takes focus, status region; the pending answer does not move it again', async () => {
    let answer: (v: unknown) => void = () => {};
    await openButtons(() => new Promise((r) => { answer = r; }));
    let approved: Promise<void> = Promise.resolve();
    act(() => { approved = buttons[0].onApprove({ orderID: 'ORD-1' }); });
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Checking your payment result');
    expect(status).toHaveTextContent(DO_NOT_PAY_AGAIN);
    expect(document.activeElement).toBe(screen.getByText('Checking your payment result'));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    await act(async () => { answer(pending('ORD-1')); await approved; });
    expect(screen.getByRole('status')).toHaveTextContent('Checking your payment result');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByText('Checking your payment result'));
  });

  it('regression guard — restored on first paint (reload): a status region, but the page and the focus do not move', async () => {
    localStorage.setItem(recoveryKey('single'), JSON.stringify({ orderID: 'ORD-9', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, productType: PRODUCT, updatedAt: 1 }));
    route({});
    render(button());
    expect(await screen.findByRole('status')).toHaveTextContent('Checking your payment result');
    await tick();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('last step of "Next Steps" (2026-12-27: the night tour said a driver waits at the pickup, but guests come to the meeting point)', () => {
  const stepsFor = async (productType: string) => {
    route({ '/api/createPaypalOrder': () => created('ORD-1'), '/api/capturePaypalOrder': () => final('ORD-1') });
    render(<PayPalBookingButton productType={productType} passengers={2} priceKRW={135000} lang="en" p={P} />);
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-1' }); });
    return (await screen.findByRole('dialog', { name: 'Booking Confirmed!' })).textContent || '';
  };

  it('Seoul night tour: where and when to meet, no pickup', async () => {
    const text = await stepsFor('tour_seoul_night');
    expect(text).toContain('We meet at 6 PM at the small park beside Myeongdong Station Exit 3.');
    expect(text).not.toContain('waiting at the pickup location');
  });

  it('other products keep the pickup sentence', async () => {
    expect(await stepsFor(PRODUCT)).toContain('Your driver will be waiting at the pickup location');
  });
});
