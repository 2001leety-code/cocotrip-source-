// @vitest-environment jsdom
/**
 * Concert Private Van section (/charter#concert-van) with the real payment button, offline.
 * Locks what costs a guest money or a ride: the exact order body, the shown price = expectedUSD, nothing left over from
 * another show, closed days, hotels outside Seoul, and a sentence to act on for every refusal of the order API.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { loadLocale, type Language } from '../../src/i18n';
import { CONCERTS, HOTEL_ADDRESS, HOTEL_NAME, PHONE, RETURN, ROUND, SPEC, tablePrice, usdOf } from './helpers/concert-van-fixture';
import { checkConcertVanOrder } from '../../api/_shared/concert-van.js';
import { getCutoffHours } from '../../api/_shared/booking-cutoff.js';
import { concertVanBoarding } from '../../src/data/concertVan';

const fake = vi.hoisted(() => ({ language: 'en', t: {} as Record<string, unknown>, concerts: [] as unknown[], authFetch: vi.fn(), coupons: [] as unknown[], user: null as { uid: string } | null }));
vi.mock('@/data/kpopConcerts', () => ({ getUpcomingConcerts: () => fake.concerts }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: fake.language, t: fake.t }) }));
vi.mock('@/lib/authFetch', () => ({ authFetch: fake.authFetch }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackPaidConversion: vi.fn(), trackBeginCheckout: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: fake.coupons }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: fake.user }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { get currentUser() { return fake.user; } } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/connectEmail', () => ({ blockCouponForMissingEmail: () => false }));
vi.mock('@/lib/discountFlags', () => ({ discountV2Enabled: () => true }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));
vi.mock('../../src/components/PayPalQrPanel', () => ({ PayPalQrPanel: () => <div>QR PANEL</div> }));
// The real search box has its own tests; here a hotel is one tap. Korean original kept apart from what the guest reads, as the real one does.
vi.mock('@/components/charter/AddressAutocomplete', () => ({
  AddressAutocomplete: ({ value, onChange, label }: { value?: { name: string }; onChange: (v: unknown) => void; label: string }) => (
    <div>
      <span>{label}</span>
      {value ? <p>{value.name}</p> : null}
      <button type="button" onClick={() => onChange({ name: 'Guest Name Hotel', address: 'Guest address', lat: 0, lng: 0, originalName: HOTEL_NAME, originalAddress: HOTEL_ADDRESS })}>pick Seoul</button>
      <button type="button" onClick={() => onChange({ name: 'Busan Hotel', address: 'Busan', lat: 0, lng: 0, originalName: '가상 호텔', originalAddress: '부산광역시 해운대구 가상로 2' })}>pick Busan</button>
    </div>
  ),
}));

import { ConcertVanSection } from '../../src/components/ConcertVanSection';

type Copy = { [key: string]: string } & { errors: Record<string, string> };
let c: Copy;
let buttons: Array<{ createOrder: () => string; onApprove: (d: { orderID: string }) => Promise<void>; onCancel: () => void; onError: (e: unknown) => void }>;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const pay = async () => (await screen.findByText(String((fake.t.planner as Record<string, string>).paypalBookBtn), {}, { timeout: 15_000 })).closest('button') as HTMLButtonElement;
const row = (artist: string) => screen.getByText(artist, { selector: '.cv-row-name' }).closest('button') as HTMLButtonElement;
const days = () => [...document.querySelectorAll<HTMLButtonElement>('.cv-days button')];
const bodies = () => fake.authFetch.mock.calls.filter(([url]) => url === '/api/createPaypalOrder').map(([, init]) => JSON.parse(String((init as RequestInit).body)));
const answer = (status: number, json: unknown) => fake.authFetch.mockImplementation(async () => ({ ok: status < 300, status, json: async () => json }));
const created = { ok: true, data: { orderID: 'ORD-1', usdAmount: '1.00', krwAmount: 1, currentRate: 1350, displayKRW: '', displayUSD: '' } };

const page = (userEmail = '') => <MemoryRouter initialEntries={['/charter']}><ConcertVanSection userEmail={userEmail} /></MemoryRouter>;
/** The facts of an order as [name, value] rows, the way the notice and the confirmation show them. */
const factsIn = (box: Element | null) => [...(box?.querySelectorAll('div') || [])].filter((row) => row.children.length === 2).map((row) => [...row.children].map((cell) => cell.textContent).join(': '));
async function show(language: Language = 'en', userEmail = '') {
  fake.language = language;
  fake.t = await loadLocale(language) as unknown as Record<string, unknown>;
  c = fake.t.concertVan as Copy;
  return render(page(userEmail));
}
function typePhone(value = PHONE) {
  const input = screen.getByLabelText(c.phone);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}
/** Fixture One (Seoul): first day, ride, hotel, phone and for the round trip a pickup time. */
async function complete(ride: typeof RETURN | typeof ROUND, artist = 'Fixture One', day = 0, pickup = '16:00') {
  fireEvent.click(row(artist));
  if (days().length > 1) fireEvent.click(days()[day]);
  fireEvent.click(button(new RegExp(`^${ride === ROUND ? c.roundtrip : c.return}`)));
  fireEvent.click(button('pick Seoul'));
  if (ride === ROUND) fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: pickup } });
  typePhone();
  return pay();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T13:00:00Z') }); // 22:00 on 30 December in Korea
  vi.clearAllMocks();
  localStorage.clear();
  fake.concerts = CONCERTS;
  fake.coupons = [];
  fake.user = null;
  buttons = [];
  answer(200, created);
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'offline-client');
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: (typeof buttons)[number]) => { buttons.push(cfg); return { render: () => {}, isEligible: () => true }; }, FUNDING: {} };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllEnvs(); });

vi.setConfig({ testTimeout: 30_000 }); // the payment button loads on demand; a busy PC is slow at that

describe('order body', () => {
  it('return: exactly the agreed fields, the shown dollars as expectedUSD, and the server accepts it', async () => {
    await show();
    const book = await complete(RETURN);
    expect(book).toBeEnabled();
    const dollars = usdOf(tablePrice('seoul', RETURN));
    expect(document.querySelector('.cv-total strong')?.textContent).toBe(`$${dollars} USD`);
    fireEvent.click(book);
    await waitFor(() => expect(bodies()).toHaveLength(1));
    const body = bodies()[0];
    expect(body).toEqual({
      productType: RETURN, passengers: 2, expectedUSD: dollars, language: 'en', askPaidSame: true, // 2026-12-22: this screen can show the "already paid" question
      concertVan: { concertId: 'fx-seoul', showDate: '2027-01-02', showTime: '18:00', venueKey: 'kspo-dome', hotelName: HOTEL_NAME, hotelAddress: HOTEL_ADDRESS, phone: PHONE },
    });
    expect(checkConcertVanOrder({ spec: SPEC, concerts: CONCERTS, body, now: new Date() }).ok).toBe(true);
  });

  it('round trip: the same with the pickup time; people change neither the price nor the won', async () => {
    await show();
    const book = await complete(ROUND);
    const total = document.querySelector('.cv-total strong')?.textContent;
    for (let n = 2; n < 7; n += 1) fireEvent.click(button(c.more));
    expect(button(c.more)).toBeDisabled();
    expect(document.querySelector('.cv-total strong')?.textContent).toBe(total);
    fireEvent.click(book);
    await waitFor(() => expect(bodies()).toHaveLength(1));
    const body = bodies()[0];
    expect(body).toEqual({
      productType: ROUND, passengers: 7, expectedUSD: usdOf(tablePrice('seoul', ROUND)), language: 'en', askPaidSame: true,
      concertVan: { concertId: 'fx-seoul', showDate: '2027-01-02', showTime: '18:00', venueKey: 'kspo-dome', hotelName: HOTEL_NAME, hotelAddress: HOTEL_ADDRESS, phone: PHONE, pickupTime: '16:00' },
    });
    expect(checkConcertVanOrder({ spec: SPEC, concerts: CONCERTS, body, now: new Date() }).ok).toBe(true);
  });

  it('every pickup time on offer is one the server accepts', async () => {
    await show();
    await complete(ROUND);
    const times = [...screen.getByLabelText(c.pickup).querySelectorAll('option')].map((o) => o.value).filter(Boolean);
    expect(times.length).toBeGreaterThan(5);
    for (const pickupTime of times) {
      const body = { productType: ROUND, passengers: 2, expectedUSD: 1, concertVan: { concertId: 'fx-seoul', showDate: '2027-01-02', showTime: '18:00', venueKey: 'kspo-dome', hotelName: HOTEL_NAME, hotelAddress: HOTEL_ADDRESS, phone: PHONE, pickupTime } };
      expect(checkConcertVanOrder({ spec: SPEC, concerts: CONCERTS, body, now: new Date() }).ok, pickupTime).toBe(true);
    }
  });
});

describe('another member on the same device', () => {
  it('signing out or in as someone else empties the hotel and phone; a guest who signs in keeps them (Astra full review)', async () => {
    const view = await show('en', 'a@example.test');
    fireEvent.click(row('Fixture One'));
    if (days().length > 1) fireEvent.click(days()[0]);
    fireEvent.click(button(new RegExp(`^${c.return}`)));
    fireEvent.click(button('pick Seoul'));
    typePhone();
    expect(screen.getByText('Guest Name Hotel')).toBeTruthy();
    view.rerender(page('b@example.test'));
    expect(screen.queryByText('Guest Name Hotel')).toBeNull();
    expect((screen.getByLabelText(c.phone) as HTMLInputElement).value).toBe('');
    fireEvent.click(button('pick Seoul'));
    typePhone();
    view.rerender(page(''));
    expect(screen.queryByText('Guest Name Hotel')).toBeNull();
    expect((screen.getByLabelText(c.phone) as HTMLInputElement).value).toBe('');
    fireEvent.click(button('pick Seoul'));
    typePhone();
    view.rerender(page('c@example.test')); // a guest signing in is the same person
    expect(screen.getByText('Guest Name Hotel')).toBeTruthy();
    expect((screen.getByLabelText(c.phone) as HTMLInputElement).value).not.toBe('');
  });
});

describe('the button waits for every answer', () => {
  it('says what is missing and sends nothing until it is there', async () => {
    await show();
    fireEvent.click(row('Fixture One'));
    fireEvent.click(button(new RegExp(`^${c.roundtrip}`)));
    const book = await pay();
    expect(book).toBeDisabled();
    for (const name of [c.day, c.hotel, c.pickup, c.phone]) expect(document.querySelector('.cv-missing')?.textContent).toContain(name);
    fireEvent.click(book);
    expect(bodies()).toHaveLength(0);
  });

  it('a hotel outside Seoul or a number without its country code is explained and cannot be paid', async () => {
    await show();
    const book = await complete(RETURN);
    expect(book).toBeEnabled();
    fireEvent.click(button('pick Busan'));
    const alert = screen.getByText((_, el) => el?.className === 'cv-alert' && !!el.textContent?.startsWith(c.errors.INVALID_HOTEL));
    expect(within(alert).getByRole('link').getAttribute('href')).toContain('wa.me');
    expect(book).toBeDisabled();
    fireEvent.click(button('pick Seoul'));
    expect(book).toBeEnabled();
    typePhone('555 0100');
    expect(screen.getByText(c.errors.INVALID_PHONE)).toBeTruthy();
    expect(book).toBeDisabled();
  });
});

describe('closed days', () => {
  it('the last show of the chosen month closes on the open page: back to all months, never an empty list', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-30T11:59:00Z') }); // 31 December 21:00 is 24 hours and a minute away
    await show();
    fireEvent.click(button('Dec 2026'));
    expect(document.querySelectorAll('.cv-row')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(3 * 60_000); });
    expect(screen.queryByRole('button', { name: 'Dec 2026' })).toBeNull();
    expect(button(c.allMonths)).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('.cv-row').length).toBeGreaterThan(1);
  });

  it('a day less than 24 hours away says so and cannot be chosen; the one left is chosen already', async () => {
    await show();
    fireEvent.click(row('Fixture Five')); // 31 December 21:00 is 23 hours away, 1 January 09:00 is 35
    const [closed, open] = days();
    expect(closed).toBeDisabled();
    expect(closed.textContent).toContain(c.closed);
    expect(open).toHaveAttribute('aria-pressed', 'true');
  });

  it('a round trip whose pickups are all closed is off while the return is still on sale', async () => {
    vi.setSystemTime(new Date('2027-01-01T08:00:00Z')); // 17:00 the day before an 18:00 show; the last pickup (16:30) is past
    await show();
    fireEvent.click(row('Fixture One'));
    fireEvent.click(days()[0]);
    expect(button(new RegExp(`^${c.roundtrip}`))).toBeDisabled();
    expect(screen.getByText(c.roundtripClosed)).toBeTruthy();
    expect(button(new RegExp(`^${c.return}`))).toBeEnabled();
  });

  it('concerts switched off, without a start time or at an unknown venue cannot be opened; no concert at all leads to WhatsApp', async () => {
    const view = await show();
    fireEvent.click(button(c.showAll.replace('{n}', String(CONCERTS.length))));
    for (const artist of ['Fixture Six', 'Fixture Seven', 'Fixture Eight']) expect(row(artist)).toBeDisabled();
    view.unmount();
    fake.concerts = [];
    await show();
    expect(screen.getByText(c.empty)).toBeTruthy();
    expect(screen.getByRole('link', { name: c.whatsapp }).getAttribute('href')).toContain('wa.me');
  });
});

describe('choosing another show', () => {
  it('leaves no old day, pickup time, price or refusal behind', async () => {
    await show();
    const book = await complete(ROUND);
    answer(409, { ok: false, code: 'AMOUNT_MISMATCH' });
    fireEvent.click(book);
    expect(await screen.findByText(c.errors.AMOUNT_MISMATCH)).toBeTruthy();

    fireEvent.click(button(c.change));
    fireEvent.click(row('Fixture Two')); // one day only, another price zone
    expect(screen.queryByText(c.errors.AMOUNT_MISMATCH)).toBeNull();
    expect(days()).toHaveLength(1);
    expect((screen.getByLabelText(c.pickup) as HTMLSelectElement).value).toBe('');
    expect(await pay()).toBeDisabled();
    expect(document.querySelector('.cv-total strong')?.textContent).toBe(`$${usdOf(tablePrice('goyang', ROUND))} USD`);

    fireEvent.click(button(c.change));
    fireEvent.click(row('Fixture One'));
    expect(days().some((d) => d.getAttribute('aria-pressed') === 'true')).toBe(false);
  });

  it('another day clears the pickup time', async () => {
    await show();
    const book = await complete(ROUND);
    expect(book).toBeEnabled();
    fireEvent.click(days()[1]);
    expect((screen.getByLabelText(c.pickup) as HTMLSelectElement).value).toBe('');
    expect(book).toBeDisabled();
  });

  it('a coupon too small to change the dollars: the same won in the total and on the button, no struck-through price in the total', async () => {
    fake.coupons = [{ id: 'cp', code: 'FIXTURE', type: 'percent', value: 5, expiresAt: '2099-01-01', productScope: 'all' }];
    await show();
    const book = await complete(RETURN);
    const full = tablePrice('seoul', RETURN);
    fake.authFetch.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { valid: true, discountedPrice: full - 100, savedAmount: 100, discountRate: 0.001, couponDocId: 'doc', userId: 'u' } }) }));
    fireEvent.click(button(/coupon/i));
    fireEvent.click(await screen.findByText(/5%/, { selector: 'span' }));
    const won = `₩${(full - 100).toLocaleString('ko-KR')}`;
    await waitFor(() => expect(book.textContent).toContain(won));
    const total = document.querySelector('.cv-total') as HTMLElement;
    expect(total.textContent).toContain(won);
    expect(total.querySelector('s')).toBeNull();
  });

  it('a coupon worked out for the old price is dropped with it', async () => {
    fake.coupons = [{ id: 'cp', code: 'FIXTURE', type: 'percent', value: 5, expiresAt: '2099-01-01', productScope: 'all' }];
    await show();
    const book = await complete(RETURN);
    const full = tablePrice('seoul', RETURN);
    fake.authFetch.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => (url === '/api/applyPromoCode'
      ? { ok: true, data: { valid: true, discountedPrice: full * 0.95, savedAmount: full * 0.05, discountRate: 0.05, couponDocId: 'doc', userId: 'u' } } : created) }));
    fireEvent.click(button(/coupon/i));
    fireEvent.click(await screen.findByText(/5%/, { selector: 'span' }));
    await waitFor(() => expect(book.textContent).toContain(`$${usdOf(full * 0.95)} USD`));
    const total = document.querySelector('.cv-total') as HTMLElement;
    expect(total.querySelector('strong')?.textContent, 'the total is what PayPal takes').toBe(`$${usdOf(full * 0.95)} USD`);
    expect(total.querySelector('s')?.textContent).toBe(`$${usdOf(full)} USD`);
    expect(total.textContent).toContain(`₩${(full * 0.95).toLocaleString('ko-KR')}`);
    fireEvent.click(button(new RegExp(`^${c.roundtrip}`)));
    fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: '16:00' } });
    const next = await pay();
    expect(next.textContent).toContain(`$${usdOf(tablePrice('seoul', ROUND))} USD`);
    expect(total.querySelector('s')).toBeNull();
    expect(total.querySelector('strong')?.textContent).toBe(`$${usdOf(tablePrice('seoul', ROUND))} USD`);
    fireEvent.click(next);
    await waitFor(() => expect(bodies()).toHaveLength(1));
    expect(bodies()[0].expectedUSD).toBe(usdOf(tablePrice('seoul', ROUND)));
    expect(Object.keys(bodies()[0])).not.toContain('couponDocId');
    expect(Object.keys(bodies()[0])).not.toContain('promoCode');
  });
});

describe('refusals of the order API', () => {
  const codes = [...new Set([...readFileSync('api/_shared/concert-van.js', 'utf8').matchAll(/refuse\('([A-Z_]+)'/g)].map((m) => m[1]))].concat('AMOUNT_MISMATCH');

  it('every code the product rules can answer is in the list', () => {
    expect(codes.length).toBeGreaterThanOrEqual(10);
  });

  it.each(codes)('%s: its own sentence, a WhatsApp way out, no QR payment and no chat window', async (code) => {
    await show();
    const chat = vi.fn();
    window.addEventListener('cocotrip:open-chat', chat);
    const book = await complete(RETURN);
    answer(400, { ok: false, code, error: 'SERVER TEXT' });
    fireEvent.click(book);
    expect(c.errors[code], code).toBeTruthy();
    const alert = (await screen.findByText(c.errors[code])).parentElement as HTMLElement;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(within(alert).getByRole('link').getAttribute('href')).toContain('wa.me');
    expect(screen.queryByText(/SERVER TEXT|QR/)).toBeNull();
    expect(chat).not.toHaveBeenCalled();
    window.removeEventListener('cocotrip:open-chat', chat);
  });

  it('a coupon the server does not take: the coupon is named, not "try again in a minute"', async () => {
    await show();
    const book = await complete(RETURN);
    answer(409, { ok: false, code: 'COUPON_NOT_APPLIED', error: 'SERVER TEXT' });
    fireEvent.click(book);
    expect(await screen.findByText((fake.t.planner as { prepayErrors: Record<string, string> }).prepayErrors.COUPON_NOT_APPLIED)).toBeTruthy();
  });

  it('an unknown answer gets the general sentence, not the server text', async () => {
    await show();
    const book = await complete(RETURN);
    answer(500, { ok: false, code: 'constructor', error: 'SERVER TEXT' });
    fireEvent.click(book);
    expect(await screen.findByText(c.errors.OTHER)).toBeTruthy();
  });

  it('approved in time but confirmed after closing: the guest reads in their language that nothing was charged; another ride clears it', async () => {
    await show('ja');
    fireEvent.click(await complete(RETURN));
    await waitFor(() => expect(buttons.length).toBeGreaterThan(0));
    answer(409, { ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: 'ORD-1', error: 'SERVER TEXT', preCaptureCode: 'BOOKING_CLOSED' });
    await act(() => buttons[buttons.length - 1].onApprove({ orderID: 'ORD-1' }));
    expect(await screen.findByText(c.errors.BOOKING_CLOSED)).toBeTruthy();
    expect(c.errors.BOOKING_CLOSED).toContain('お支払いは行われていません');
    expect(screen.getByText(c.errors.BOOKING_CLOSED).parentElement?.getAttribute('role'), 'read out').toBe('alert');
    expect(screen.queryByText(/SERVER TEXT|QR/)).toBeNull();
    fireEvent.click(button(new RegExp(`^${c.roundtrip}`)));
    expect(screen.queryByText(c.errors.BOOKING_CLOSED)).toBeNull();
  });
});

describe('while a payment is being confirmed', () => {
  const final = (orderID = 'ORD-1') => ({ ok: true, finalized: true, data: { orderID, amount: '163.00', payerName: 'P', payerEmail: 'p@example.invalid' } });

  it('the last pickup may close meanwhile: the form stays, cannot be changed, and the confirmation shows the day that was paid', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2027-01-01T07:29:00Z') }); // 16:29 in Korea, one minute before the last pickup (16:30) closes
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '16:30'));
    await waitFor(() => expect(buttons.length).toBeGreaterThan(0));
    let reply: (json: unknown) => void = () => {};
    fake.authFetch.mockImplementation(() => new Promise((done) => { reply = (json) => done({ ok: true, status: 200, json: async () => json }); }));
    let captured: Promise<void> = Promise.resolve();
    act(() => { captured = buttons[buttons.length - 1].onApprove({ orderID: 'ORD-1' }); });
    expect(document.querySelector('.cv-form')?.hasAttribute('inert')).toBe(true);
    expect(button(c.change).closest('[inert]'), 'the way to another show is locked too').toBeTruthy();
    act(() => { vi.advanceTimersByTime(10 * 60_000); });
    expect((screen.getByLabelText(c.pickup) as HTMLSelectElement).value).toBe('16:30');
    await act(async () => { reply(final()); await captured; });
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('2027-01-02');
    expect(dialog.textContent).toContain('ORD-1');
    expect(document.querySelector('.cv-form')?.hasAttribute('inert')).toBe(false);
  });

  it('an open order keeps no show open: every one closes on time, and the order of a closed one can no longer be charged', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2027-01-01T07:59:00Z') }); // 16:59 in Korea: Fixture Two (2 January 17:00) has one minute left
    await show();
    fireEvent.click(await complete(RETURN, 'Fixture Four'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    fireEvent.click(button(c.change));
    expect(row('Fixture Two')).toBeEnabled();
    act(() => { vi.advanceTimersByTime(3 * 60_000); });
    expect(row('Fixture Two')).toBeDisabled();
    act(() => { vi.advanceTimersByTime(5 * 60 * 60_000); }); // 22:02: Fixture Four itself (21:00) is past its line
    expect(document.querySelector('.cv-browse'), 'the form is back with what became of the order').toBeNull();
    expect(document.querySelector('.cv-book')?.hasAttribute('hidden')).toBe(false);
    expect(screen.getByText(/You have not been charged/)).toBeVisible();
    expect(days()[0]).toBeDisabled();
    fake.authFetch.mockClear();
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    expect(fake.authFetch).not.toHaveBeenCalled();
    fireEvent.click(button(c.change));
    expect(row('Fixture Four')).toBeDisabled();
  });

  it('a payment without an answer stops no clock: what closed is closed, and the payment can still be checked', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-30T11:59:00Z') }); // Fixture Five, 31 December 21:00: one minute left
    await show();
    fireEvent.click(await complete(RETURN, 'Fixture One'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    fake.authFetch.mockResolvedValue({ ok: false, status: 202, json: async () => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' }) });
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    act(() => { vi.advanceTimersByTime(3 * 60_000); });
    fireEvent.click(button(c.change));
    fireEvent.click(row('Fixture Five'));
    const [closed, open] = days();
    expect(closed).toBeDisabled();
    expect(open).toBeEnabled();
    act(() => { vi.advanceTimersByTime(2 * 24 * 60 * 60_000); }); // 1 January 21:02: Fixture One (2 January 18:00) and Fixture Five are closed too
    expect(open).toBeDisabled();
    answer(200, final());
    fireEvent.click(button('Check this order'));
    expect(factsIn(await screen.findByRole('dialog'))).toContain('Concert: Fixture One — Fixture One Tour');
  });

  it('the guest is back at the list when the payment is approved: the form with the payment message returns', async () => {
    await show();
    fireEvent.click(await complete(RETURN));
    await waitFor(() => expect(buttons).toHaveLength(1));
    fireEvent.click(button(c.change));
    expect(document.querySelector('.cv-book')?.hasAttribute('hidden')).toBe(true);
    let reply: () => void = () => {};
    fake.authFetch.mockImplementation(() => new Promise((done) => { reply = () => done({ ok: false, status: 202, json: async () => ({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' }) }); }));
    act(() => { void buttons[0].onApprove({ orderID: 'ORD-1' }); });
    expect(document.querySelector('.cv-browse')).toBeNull();
    await act(async () => { reply(); });
    expect(document.querySelector('.cv-browse')).toBeNull();
    expect(document.querySelector('.cv-book')?.hasAttribute('hidden')).toBe(false);
    expect(button('Check this order')).toBeEnabled();
  });

  it('nothing can be changed, and the order cannot be checked twice, while it is being made, charged or checked', async () => {
    const locked = () => document.querySelector('.cv-form')?.hasAttribute('inert');
    const waiting: Array<(json: unknown) => void> = [];
    fake.authFetch.mockImplementation(() => new Promise((done) => { waiting.push((json) => done({ ok: true, status: 200, json: async () => json })); }));
    const next = async (json: unknown) => { await waitFor(() => expect(waiting).toHaveLength(1)); await act(async () => { waiting.shift()!(json); }); };
    await show();
    fireEvent.click(await complete(RETURN));
    expect(locked(), 'being made').toBe(true);
    await next(created);
    await waitFor(() => expect(buttons).toHaveLength(1));
    expect(locked(), 'PayPal window open: another choice drops the order').toBe(false);
    act(() => { void buttons[0].onApprove({ orderID: 'ORD-1' }); });
    expect(locked(), 'being charged').toBe(true);
    expect(button('Check this order')).toBeDisabled();
    await next({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(locked()).toBe(false);
    fireEvent.click(button('Check this order'));
    expect(locked(), 'being checked').toBe(true);
    await next({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(locked()).toBe(false);
  });

  it('a pickup that has just closed leaves the list at once, the reason stays until the guest chooses another one', async () => {
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '14:30'));
    await waitFor(() => expect(buttons.length).toBeGreaterThan(0));
    vi.setSystemTime(new Date('2027-01-01T05:31:00Z')); // 14:31 in Korea, the day before
    let reply: () => void = () => {}; // like a real network: the answer comes after the page has shown that it is waiting
    fake.authFetch.mockImplementation(() => new Promise((done) => { reply = () => done({ ok: false, status: 409, json: async () => ({ ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: 'ORD-1', error: 'SERVER TEXT', preCaptureCode: 'BOOKING_CLOSED' }) }); }));
    let captured: Promise<void> = Promise.resolve();
    act(() => { captured = buttons[buttons.length - 1].onApprove({ orderID: 'ORD-1' }); });
    expect(document.querySelector('.cv-form')?.hasAttribute('inert')).toBe(true);
    await act(async () => { reply(); await captured; });
    const pickups = screen.getByLabelText(c.pickup) as HTMLSelectElement;
    await waitFor(() => expect([...pickups.options].map((o) => o.value)).toEqual(['', '15:00', '15:30', '16:00', '16:30']));
    expect(pickups.value).toBe('');
    expect(screen.getByText(c.errors.BOOKING_CLOSED)).toBeTruthy();
    expect(await pay()).toBeDisabled();
    expect(screen.queryByText(/details changed/), 'one reason, not two').toBeNull();
    fireEvent.change(pickups, { target: { value: '15:30' } });
    expect(screen.queryByText(c.errors.BOOKING_CLOSED)).toBeNull();
    expect(await pay()).toBeEnabled();
  });

  it('an unfinished payment names its own concert, also when the form shows another one by then', async () => {
    await show();
    const facts = ['Concert: Fixture One — Fixture One Tour', 'Show starts: 2027-01-02 18:00 (Korea time)', 'Venue: KSPO DOME', `${c.ride}: ${c.roundtrip}`, `${c.pickup}: 14:30 KST`];
    const notice = () => factsIn(document.querySelector('.customer-paypal-recovery'));
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '14:30'));
    await waitFor(() => expect(buttons.length).toBeGreaterThan(0));
    answer(202, { ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' });
    await act(() => buttons[buttons.length - 1].onApprove({ orderID: 'ORD-1' }));
    fireEvent.click(button(c.change));
    fireEvent.click(row('Fixture Two'));
    fireEvent.click(button(new RegExp(`^${c.roundtrip}`)));
    expect(notice()).toEqual(expect.arrayContaining(facts));
    // The answer of the server names no concert: the confirmation shows what was ordered, not what the form shows now.
    answer(200, final());
    fireEvent.click(button('Check this order'));
    const dialog = await screen.findByRole('dialog');
    expect(factsIn(dialog)).toEqual(expect.arrayContaining(facts));
    expect(dialog.textContent).not.toContain('Fixture Two');
  });

  it('someone else at this browser: the warning stays, the concert of the one before does not', async () => {
    fake.user = { uid: 'one' };
    const first = await show('en', 'one@example.invalid');
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '14:30'));
    await waitFor(() => expect(buttons.length).toBeGreaterThan(0));
    answer(202, { ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' });
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }]), 'what outlives the page names the order, not the concert').toMatch(/^(?!.*(Fixture|KSPO|14:30)).*ORD-1/);
    first.unmount(); // signing out leaves the page (Header.tsx)
    for (const user of [null, { uid: 'two' }]) {
      cleanup();
      fake.user = user;
      await show();
      fireEvent.click(row('Fixture Two'));
      fireEvent.click(button(new RegExp(`^${c.roundtrip}`)));
      await screen.findByRole('button', { name: 'Check this order' }, { timeout: 15_000 });
      expect(document.querySelector('.customer-paypal-recovery')!.textContent).not.toMatch(/Fixture|KSPO|14:30/);
    }
    answer(200, final());
    fireEvent.click(button('Check this order'));
    const dialog = await screen.findByRole('dialog');
    // 2026-12-22 Astra 3rd review #2: an order that came back from the record shows only the end of its number.
    expect(dialog.textContent).toContain('****RD-1');
    expect(dialog.textContent).not.toContain('ORD-1');
    expect(dialog.textContent).not.toMatch(/Fixture|Guest Name Hotel|KSPO|14:30/);
  });

  it('the confirmation is open when the account changes: name, concert and pickup go', async () => {
    fake.user = { uid: 'one' };
    const first = await show('en', 'one@example.invalid');
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '14:30'));
    await waitFor(() => expect(buttons.length).toBeGreaterThan(0));
    answer(200, final());
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    const dialog = () => screen.getByRole('dialog').textContent;
    expect(dialog()).toMatch(/Fixture One Tour.*14:30 KST.*Guest Name Hotel/);
    fake.user = { uid: 'two' };
    first.rerender(page('two@example.invalid'));
    // 2026-12-22 Astra 3rd review #2 and re-review #2: the full number is for the member who asked only.
    expect(dialog()).toContain('****RD-1');
    expect(dialog()).not.toContain('ORD-1');
    expect(dialog()).not.toMatch(/Fixture One|Guest Name Hotel|14:30|p@example/);
  });

  it('a refusal at that moment goes away as soon as another pickup time is chosen', async () => {
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '14:30'));
    await waitFor(() => expect(buttons.length).toBeGreaterThan(0));
    answer(409, { ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: 'ORD-1', error: 'SERVER TEXT', preCaptureCode: 'BOOKING_CLOSED' });
    await act(() => buttons[buttons.length - 1].onApprove({ orderID: 'ORD-1' }));
    expect(await screen.findByText(c.errors.BOOKING_CLOSED)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: '15:30' } });
    expect(screen.queryByText(c.errors.BOOKING_CLOSED)).toBeNull();
  });
});

describe('an order that is no longer the open one', () => {
  const PICKUP_STEP = 'Your driver will be waiting at the pickup location';
  const final = (orderID: string) => ({ ok: true, finalized: true, data: { orderID, amount: '163.00' } });
  const captures = () => fake.authFetch.mock.calls.filter(([url]) => url === '/api/capturePaypalOrder');
  const reply = (createdID: string, capture: unknown) => fake.authFetch.mockImplementation(async (url: string) => ({
    ok: true, status: 200, json: async () => (url === '/api/createPaypalOrder' ? { ...created, data: { ...created.data, orderID: createdID } } : capture),
  }));

  it('two windows for the same answers: the older one is never charged, before or after the newer one', async () => {
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '16:00'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: '15:30' } });
    fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: '16:00' } });
    reply('ORD-2', final('ORD-2'));
    fireEvent.click(await pay());
    await waitFor(() => expect(buttons).toHaveLength(2));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    expect(captures()).toHaveLength(0);
    await act(() => buttons[1].onApprove({ orderID: 'ORD-2' }));
    expect(captures()).toHaveLength(1);
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    expect(captures()).toHaveLength(1);
  });

  it.each(['onCancel', 'onError'] as const)('%s of an older window leaves the newer order alone; its own window can no longer charge', async (end) => {
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '16:00'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: '15:30' } });
    reply('ORD-2', final('ORD-2'));
    fireEvent.click(await pay());
    await waitFor(() => expect(buttons).toHaveLength(2));
    const label = String((fake.t.planner as Record<string, string>).paypalBookBtn);
    act(() => buttons[0][end](new Error('LATE')));
    expect(screen.queryByText(label), 'the newer PayPal window is still there').toBeNull();
    expect(screen.queryByText('LATE')).toBeNull();
    act(() => buttons[1][end](new Error('OWN')));
    expect(screen.getByText(label)).toBeTruthy();
    await act(() => buttons[1].onApprove({ orderID: 'ORD-2' }));
    expect(captures()).toHaveLength(0);
  });

  it.each([['onError', 'onCancel'], ['onCancel', 'onError']] as const)('the window closed early fires %s and %s: the guest reads the cancel sentence, not the technical one', async (first, second) => {
    await show();
    fireEvent.click(await complete(RETURN));
    await waitFor(() => expect(buttons).toHaveLength(1));
    act(() => { for (const end of [first, second]) buttons[0][end](new Error('Detected popup close')); });
    expect(screen.getByText(String((fake.t.planner as Record<string, string>).paypalCancel))).toBeTruthy();
    expect(screen.queryByText('Detected popup close')).toBeNull();
  });

  it('a day without a round trip chosen while a round trip order is open: the order is dropped, the form goes on working', async () => {
    vi.setSystemTime(new Date('2027-01-01T08:00:00Z')); // 17:00 in Korea: tomorrow's pickups are closed, tomorrow's return ride is not
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 1, '14:30'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    fireEvent.click(days()[0]);
    expect(screen.getByText(c.roundtripClosed)).toBeTruthy();
    expect(await pay(), 'the button is there, switched off').toBeDisabled();
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    expect(captures()).toHaveLength(0);
    expect(document.querySelector('[inert]')).toBeNull();
    fireEvent.click(button(new RegExp(`^${c.return}`)));
    expect(await pay()).toBeEnabled();
  });

  it('checked again after a reload: confirmed with the order number and the hotel pickup step, no concert of the form taken for the booked one', async () => {
    localStorage.setItem('cocotrip:payment-recovery:single', JSON.stringify({ orderID: 'ORD-9', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, productType: ROUND, updatedAt: 1 }));
    await show();
    fireEvent.click(row('Fixture One'));
    fireEvent.click(button(new RegExp(`^${c.roundtrip}`)));
    reply('', final('ORD-9'));
    fireEvent.click(await screen.findByRole('button', { name: 'Check this order' }, { timeout: 15_000 }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent, 'a restored order shows the end of its number only').toContain('****RD-9');
    expect(dialog.textContent, 'the hotel pickup step').toContain(PICKUP_STEP);
    expect(dialog.textContent).not.toMatch(/Fixture|KSPO|2027/);
  });

  it('a return ride is never told to wait for the driver at a pickup point', async () => {
    await show();
    fireEvent.click(await complete(RETURN));
    await waitFor(() => expect(buttons).toHaveLength(1));
    reply('', final('ORD-1'));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('2027-01-02');
    expect(dialog.textContent).not.toContain(PICKUP_STEP);
  });

  it('the pickup time changed while an order is being checked: the refusal still names that order', async () => {
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '14:30'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    answer(202, { ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' });
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    let refuse: () => void = () => {};
    fake.authFetch.mockImplementation(() => new Promise((done) => { refuse = () => done({ ok: false, status: 409, json: async () => ({ ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: 'ORD-1', error: 'SERVER TEXT', preCaptureCode: 'BOOKING_CLOSED' }) }); }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check this order' }));
    fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: '15:30' } });
    await act(async () => { refuse(); });
    expect(await screen.findByText(`PayPal ORD-1: ${c.errors.BOOKING_CLOSED}`)).toBeTruthy();
  });

  it('an earlier order refused after the form was changed is named by its number, not taken for the new pickup time', async () => {
    await show();
    fireEvent.click(await complete(ROUND, 'Fixture One', 0, '14:30'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    answer(202, { ok: false, code: 'PAYMENT_RECOVERY_PENDING', finalized: false, orderID: 'ORD-1', paymentStatus: 'CAPTURE_UNKNOWN' });
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    fireEvent.change(screen.getByLabelText(c.pickup), { target: { value: '15:30' } });
    answer(409, { ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: 'ORD-1', error: 'SERVER TEXT', preCaptureCode: 'BOOKING_CLOSED' });
    fireEvent.click(await screen.findByRole('button', { name: 'Check this order' }));
    const alert = (await screen.findByText(`PayPal ORD-1: ${c.errors.BOOKING_CLOSED}`)).parentElement as HTMLElement;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(screen.queryByText(/SERVER TEXT/)).toBeNull();
  });

  it('a failed confirmation that turns out to be a refusal says so instead of the general error', async () => {
    await show();
    fireEvent.click(await complete(RETURN));
    await waitFor(() => expect(buttons).toHaveLength(1));
    fake.authFetch.mockImplementation(async (_url: string, init: RequestInit) => ({ ok: false, status: 500, json: async () => (JSON.parse(String(init.body)).reconcile
      ? { ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: 'ORD-1', error: 'SERVER TEXT', preCaptureCode: 'BOOKING_CLOSED' } : { ok: false, code: 'X', error: 'GENERAL' }) }));
    await act(() => buttons[0].onApprove({ orderID: 'ORD-1' }));
    expect(await screen.findByText(c.errors.BOOKING_CLOSED)).toBeTruthy();
    expect(screen.queryByText(/GENERAL|SERVER TEXT/)).toBeNull();
  });
});

describe('a coupon that is still being worked out', () => {
  const full = tablePrice('seoul', RETURN);
  const discount = { ok: true, data: { valid: true, discountedPrice: full * 0.95, savedAmount: full * 0.05, discountRate: 0.05, couponDocId: 'doc', userId: 'u' } };
  let coupon: () => void;
  let order: () => void;
  beforeEach(() => {
    fake.coupons = [{ id: 'cp', code: 'FIXTURE', type: 'percent', value: 5, expiresAt: '2099-01-01', productScope: 'all' }];
    fake.authFetch.mockImplementation((url: string) => (url === '/api/applyPromoCode'
      ? new Promise((done) => { coupon = () => done({ ok: true, status: 200, json: async () => discount }); })
      : url === '/api/capturePaypalOrder' ? new Promise(() => {}) : new Promise((done) => { order = () => done({ ok: true, status: 200, json: async () => created }); })));
  });
  const choose = async () => { fireEvent.click(button(/coupon/i)); fireEvent.click(await screen.findByText(/5%/, { selector: 'span' })); };

  it('nothing can be booked at the old price meanwhile', async () => {
    await show();
    const book = await complete(RETURN);
    await choose();
    expect(book).toBeDisabled();
    await act(async () => { coupon(); });
    expect(book).toBeEnabled();
    expect(document.querySelector('.cv-total strong')?.textContent).toBe(`$${usdOf(full * 0.95)} USD`);
  });

  it('a coupon cannot be picked while the order is being made at the full price', async () => {
    await show();
    const book = await complete(RETURN);
    fireEvent.click(button(/coupon/i));
    const card = await screen.findByText(/5%/, { selector: 'span' });
    fireEvent.click(book);
    expect(card.closest('[inert]')).toBeTruthy();
    fireEvent.click(card);
    await waitFor(() => expect(bodies()).toHaveLength(1));
    await act(async () => { order(); });
    await waitFor(() => expect(buttons).toHaveLength(1));
    expect(fake.authFetch.mock.calls.filter(([url]) => url === '/api/applyPromoCode')).toHaveLength(0);
    expect(document.querySelector('.cv-total strong')?.textContent).toBe(`$${usdOf(full)} USD`);
  });
});

describe('words', () => {
  it.each(['en', 'ja', 'zh', 'ko'] as const)('%s: the three rules stand under the form, with the real 24 hours and the boarding sentence of the mail', async (language) => {
    await show(language);
    fireEvent.click(row('Fixture One'));
    const list = [...document.querySelectorAll('.cv-rules li')].map((li) => li.textContent);
    expect(list).toEqual([c.cutoff, c.cancelled, concertVanBoarding(language)]);
    for (const code of [RETURN, ROUND]) expect(c.cutoff).toContain(String(getCutoffHours(code)));
    expect(list[2]).toContain('60');
    expect(document.body.textContent).not.toMatch(/shuttle|シャトル|班车|接驳|셔틀/i);
    expect(Object.keys(c.errors).sort()).toEqual(Object.keys((await loadLocale('en') as unknown as { concertVan: Copy }).concertVan.errors).sort());
  });
});
