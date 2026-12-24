// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../src/i18n/locales/en.json';

const auth = vi.hoisted(() => ({ user: null as null | { uid: string; email: string }, loading: false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: auth.user, loading: auth.loading }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en }) }));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,test') } }));
import { PayPalQrPanel } from '../../src/components/PayPalQrPanel';

const fetchMock = vi.fn();
const props = { productType: 'ai-planner-full', passengers: 1, priceKRW: 13000, priceUSD: 9.90 };
const ok = { ok: true, json: async () => ({ ok: true }) };
beforeEach(() => {
  auth.user = null;
  auth.loading = false;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_PAYPAL_ME_USERNAME', 'offline-test');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('blocks missing planner input with a refresh hint before exposing any payment link', () => {
  render(<PayPalQrPanel {...props} />);
  expect(screen.getByText(en.planner.prepayErrors.PREPAY_INPUT_MISSING)).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('ignores an old successful check after input changes and shows the latest refusal', async () => {
  const replies: Array<(value: typeof ok) => void> = [];
  fetchMock.mockImplementation(() => new Promise(resolve => replies.push(resolve)));
  const view = render(<PayPalQrPanel {...props} plannerInput={{ city: 'seoul' }} />);
  view.rerender(<PayPalQrPanel {...props} plannerInput={{ city: 'busan' }} />);
  expect(replies).toHaveLength(2);
  await act(async () => { replies[0](ok); });
  expect(screen.queryByRole('link')).toBeNull();
  await act(async () => { replies[1]({ ok: false, json: async () => ({ ok: false, code: 'DIETARY_COVERAGE_UNAVAILABLE' }) } as typeof ok); });
  expect(screen.getByText(en.planner.prepayErrors.DIETARY_COVERAGE_UNAVAILABLE)).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
});

it('retains the report path after QR exposure and accepts the same reference on remount', async () => {
  fetchMock.mockResolvedValue(ok);
  const shown = vi.fn();
  const view = render(<PayPalQrPanel {...props} plannerInput={{ city: 'seoul' }} onQrShown={shown} />);
  await screen.findByRole('link');
  await waitFor(() => expect(shown).toHaveBeenCalled());
  const bookingRef = shown.mock.calls[0][0];
  view.rerender(<PayPalQrPanel {...props} plannerInput={undefined} />);
  expect(screen.getByRole('link')).toBeVisible();
  expect(screen.getByText('Report payment complete')).toBeVisible();
  view.unmount();
  render(<PayPalQrPanel {...props} bookingRef={bookingRef} qrShown />);
  expect(screen.getByText(bookingRef)).toBeVisible();
  expect(screen.getByRole('link')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('the account found when the page finishes signing in is not a change: the typed e-mail and reference stay', () => {
  auth.loading = true;
  const panel = () => <PayPalQrPanel {...props} customerEmail="typed@example.invalid" bookingRef="CT-20261223-112" qrShown />;
  const view = render(panel());
  auth.user = { uid: 'A', email: 'a@example.invalid' }; auth.loading = false; view.rerender(panel());
  expect(screen.getByDisplayValue('typed@example.invalid')).toBeVisible();
  expect(screen.getByText('CT-20261223-112')).toBeVisible();
});

it('another account, or a guest who signs in: the first person\'s reference and contacts are gone', () => {
  const panel = () => <PayPalQrPanel {...props} bookingRef="CT-20261223-111" qrShown />;
  auth.user = { uid: 'A', email: 'a@example.invalid' };
  const view = render(panel());
  fireEvent.change(screen.getByPlaceholderText('+1 555 0123'), { target: { value: '+1 555 7777' } });
  auth.user = { uid: 'B', email: 'b@example.invalid' }; view.rerender(panel());
  expect(screen.queryByText('CT-20261223-111')).toBeNull();
  expect(screen.queryByDisplayValue('a@example.invalid')).toBeNull();
  expect(screen.queryByDisplayValue('+1 555 7777')).toBeNull();
  expect(screen.getByDisplayValue('b@example.invalid')).toBeVisible();
  view.unmount();
  auth.user = null;
  const guest = render(panel());
  fireEvent.change(screen.getByPlaceholderText('+1 555 0123'), { target: { value: '+1 555 7777' } });
  auth.user = { uid: 'B', email: 'b@example.invalid' }; guest.rerender(panel());
  expect(screen.queryByText('CT-20261223-111')).toBeNull();
  expect(screen.queryByDisplayValue('+1 555 7777')).toBeNull();
});

it('a pause hides only the QR and the link: the reference and the report form stay (money may already be sent)', async () => {
  fetchMock.mockResolvedValue(ok);
  const view = render(<PayPalQrPanel {...props} bookingRef="CT-20261223-111" qrShown />);
  expect(await screen.findByAltText('PayPal QR')).toBeVisible();
  view.rerender(<PayPalQrPanel {...props} bookingRef="CT-20261223-111" qrShown pausedMessage="Please wait" />);
  expect(screen.getByText('Please wait')).toBeVisible();
  expect(screen.queryByAltText('PayPal QR')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText('CT-20261223-111')).toBeVisible();
  expect(screen.getByText('Report payment complete')).toBeVisible();
  view.rerender(<PayPalQrPanel {...props} bookingRef="CT-20261223-111" qrShown />);
  expect(screen.getByRole('link')).toBeVisible();
});

it('leaves charter QR available without a planner preflight', async () => {
  render(<PayPalQrPanel {...props} productType="charter_dmz" />);
  expect(screen.getByRole('link')).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('does not reuse a charter render as AI preflight approval when the product changes', async () => {
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({ ok: false, code: 'DIETARY_COVERAGE_UNAVAILABLE' }) });
  const shown = vi.fn();
  const view = render(<PayPalQrPanel {...props} productType="charter_dmz" onQrShown={shown} />);
  view.rerender(<PayPalQrPanel {...props} plannerInput={{ city: 'seoul' }} onQrShown={shown} />);
  expect(screen.queryByRole('link')).toBeNull();
  await screen.findByText(en.planner.prepayErrors.DIETARY_COVERAGE_UNAVAILABLE);
  expect(shown).not.toHaveBeenCalled();
});

// 2026-12-23: the night tour asks the server about the date before any transfer link is made (the PayPal window may never have loaded).
it.each([
  ['BOOKING_CLOSED', 'Booking for that date is closed. Please choose a later date or message us.'],
  ['SHARED_TOUR_NOT_ENOUGH', /only for a party of 3 or more/],
  [null, /We can't check how many guests have booked that date right now/],
])('night tour, server answer %s: no QR and no link, only the reason', async (code, text) => {
  fetchMock.mockImplementation(async () => { if (!code) throw new Error('offline'); return { ok: false, json: async () => ({ ok: false, code }) }; });
  render(<PayPalQrPanel {...props} productType="tour_seoul_night" passengers={2} dateStart="2027-01-10" dateEnd="2027-01-10" />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(await screen.findByText(text)).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ checkOnly: true, productType: 'tour_seoul_night', dateStart: '2027-01-10', passengers: 2, language: 'en' });
});

it('night tour on an open date shows the transfer link; other tours still need no check', async () => {
  fetchMock.mockResolvedValue(ok);
  render(<PayPalQrPanel {...props} productType="tour_seoul_night" dateStart="2027-01-20" />);
  expect(await screen.findByRole('link')).toBeVisible();
  cleanup();
  fetchMock.mockReset();
  render(<PayPalQrPanel {...props} productType="charter_seoul_city" dateStart="2027-01-20" />);
  expect(screen.getByRole('link')).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

// Astra 2026-12-23: a QR that was opened once must not come back after booking for that date has closed.
const night = { ...props, productType: 'tour_seoul_night', passengers: 3, dateStart: '2027-01-10', dateEnd: '2027-01-10' };
const refuse = (code?: string) => ({ ok: false, json: async () => ({ ok: false, code }) });

it('night tour: opening the QR again after the cut-off asks the server again, hides QR, link and amount, and keeps the report', async () => {
  fetchMock.mockResolvedValueOnce(ok);
  const shown = vi.fn();
  const first = render(<PayPalQrPanel {...night} onQrShown={shown} />);
  await screen.findByRole('link');
  await waitFor(() => expect(shown).toHaveBeenCalledTimes(1));
  const bookingRef = shown.mock.calls[0][0];
  first.unmount();

  fetchMock.mockResolvedValueOnce(refuse('BOOKING_CLOSED'));
  render(<PayPalQrPanel {...night} bookingRef={bookingRef} qrShown customerEmail="g@example.com" />);
  expect(screen.queryByRole('link')).toBeNull(); // not even while the answer is on its way
  expect(await screen.findByText(/Booking for that date is closed/)).toBeVisible();
  expect(screen.getByText(/Please don't send a new payment/)).toBeVisible();
  expect([screen.queryByRole('link'), screen.queryByRole('img'), screen.queryByText(/9\.90/)]).toEqual([null, null, null]);
  expect(screen.getByText(bookingRef)).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(2);

  fetchMock.mockResolvedValueOnce(ok);
  await act(async () => { screen.getByRole('button', { name: 'Report payment complete' }).click(); });
  const sent = JSON.parse(fetchMock.mock.calls[2][1].body);
  expect([sent.checkOnly, sent.bookingRef, sent.paypalMeUrl]).toEqual([undefined, bookingRef, 'https://paypal.me/offline-test/9.90USD']);
});

it('night tour: opening again on a date that is still open shows the link again', async () => {
  fetchMock.mockResolvedValue(ok);
  render(<PayPalQrPanel {...night} bookingRef="CT-20270110-123" qrShown />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(await screen.findByRole('link')).toBeVisible();
});

it('night tour: opening again while the check fails shows no link and never says that nothing was charged', async () => {
  fetchMock.mockRejectedValue(new Error('offline'));
  render(<PayPalQrPanel {...night} bookingRef="CT-20270110-123" qrShown />);
  expect(await screen.findByText(/We can't check right now whether this date can still be booked/)).toBeVisible();
  expect([screen.queryByRole('link'), screen.queryByText(/Nothing has been charged/)]).toEqual([null, null]);
  expect(screen.getByText('Report payment complete')).toBeVisible();
});

it('night tour: a QR left open is taken away once the date closes; a failed check in between keeps it', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2027-01-10T09:58:00+09:00'));
    fetchMock.mockResolvedValueOnce(ok);
    render(<PayPalQrPanel {...night} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole('link')).toBeVisible();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByRole('link')).toBeVisible();
    fetchMock.mockResolvedValueOnce(refuse('BOOKING_CLOSED'));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/Please don't send a new payment/)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});
