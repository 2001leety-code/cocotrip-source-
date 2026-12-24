// @vitest-environment jsdom
/**
 * Bookings in cream (package C2, 2026-12-20): /booking/manage with its cancel dialog, the date change
 * dialog and the bookings tab. Only the clothes differ between the two looks, so the flows the older
 * tests leave open run here with the switch on and off, with made-up server answers; the sheet itself is
 * checked for every night token and night colour the components write.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../src/i18n/locales/en.json';

void React;

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
type ManageOptions = { manageToken: string; body?: Record<string, unknown> };
const s = vi.hoisted(() => ({
  on: true,
  manageFetch: vi.fn<(path: string, options: ManageOptions) => Promise<Reply>>(),
  authFetch: vi.fn<(path: string, init?: { body: string }) => Promise<Reply>>(),
}));

vi.mock('../../src/lib/homeV3Flag', () => ({ get HOME_V3() { return s.on; } }));
vi.mock('../../src/lib/manageFetch', () => ({ manageFetch: (path: string, options: ManageOptions) => s.manageFetch(path, options) }));
vi.mock('../../src/lib/authFetch', () => ({ authFetch: (path: string, init?: { body: string }) => s.authFetch(path, init), authDownload: vi.fn() }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'made-up', email: 'traveler@example.com' }, loading: false }) }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en, changeLanguage: vi.fn() }) }));
vi.mock('../../src/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('../../src/sections/Header', () => ({ Header: () => <header data-testid="header" /> }));
vi.mock('../../src/sections/Footer', () => ({ Footer: () => <footer /> }));

const BookingManagePage = (await import('../../src/pages/BookingManagePage')).default;
const { MyBookingsTab } = await import('../../src/components/MyBookingsTab');
const { getWizardI18n } = await import('../../src/components/charter/wizard-i18n');
const { kstDatePlusDays } = await import('../../src/lib/bookingDateChange');

const copy = en.bookingManage;
const dates = en.bookingDateChange;
const words = getWizardI18n('en');
const reply = (status: number, body: unknown): Reply => ({ ok: status < 400, status, json: async () => body });
const LOOKUP = '/api/booking-manage';
const CANCEL = '/api/cancelBooking';
const guestCalls = (path: string) => s.manageFetch.mock.calls.filter(([p]) => p === path);

const GUEST = {
  bookingID: 'ORD-1', bookingRef: 'CT-77', label: 'Gyeongbok Tour', productType: 'tour_gyeongbok', tourDate: '2099-12-31', tourTime: '10:00',
  displayPickupTime: '09:30', paxCount: 2, pickupLocation: 'Sample Hotel', vehicleType: 'van', amountUSD: '100.00', currency: 'USD',
  status: 'CONFIRMED', canRefund: true, canModify: true, refundPercent: 100, requiresReconciliation: true, maskedEmail: 'tr***@example.com',
};
const found = (over = {}) => reply(200, { ok: true, data: { ...GUEST, ...over } });
async function openPage() {
  window.history.replaceState(null, '', '/booking/manage#t=TOKEN-1');
  const view = render(<MemoryRouter initialEntries={['/booking/manage']}><BookingManagePage /></MemoryRouter>);
  await waitFor(() => expect(screen.queryByText(copy.bmLoading)).toBeNull());
  return view.container;
}
async function openCancel() {
  fireEvent.click(screen.getByRole('button', { name: copy.bmCancelCta }));
  return screen.findByRole('alertdialog');
}

const MEMBER = {
  id: 'B1', bookingRef: 'CT-B1', status: 'CONFIRMED', productType: 'tour_gyeongbok', tourDate: kstDatePlusDays(30), displayPickupTime: '09:30',
  pickupLocation: 'ICN', dropoffLocation: 'Sample Hotel', paxCount: 2, vehicleType: 'staria', amountKRW: 135000, amountUSD: '100.00',
  createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: true, canModify: true, refundPercent: 100, hoursUntilTour: 720,
  requiresReconciliation: true, airport: { terminal: 'T1', flightNumber: 'XX123', luggage: { large: 2 } },
};
const BOOKINGS = [
  MEMBER,
  { ...MEMBER, id: 'B2', bookingRef: 'CT-B2', hoursUntilTour: 5, canRefund: false, canModify: false, airport: undefined },
  { ...MEMBER, id: 'B3', bookingRef: 'CT-B3', status: 'COMPLETED', hoursUntilTour: -90, canRefund: false, canModify: false },
  { ...MEMBER, id: 'B4', bookingRef: 'CT-B4', status: 'CANCELED', refundedAmount: 135000, canRefund: false, canModify: false },
  { ...MEMBER, id: 'B5', bookingRef: 'CT-B5', productType: 'ai-planner-3d', tourDate: '', hoursUntilTour: null, planId: 'p1', canRefund: false, canModify: false },
];
async function openTab(bookings: unknown[]) {
  s.authFetch.mockImplementation(async (path) => (path.startsWith('/api/my-bookings') ? reply(200, { ok: true, data: { bookings } }) : reply(200, { ok: true })));
  const view = render(<MemoryRouter><MyBookingsTab userEmail="traveler@example.com" tier="Gold" language="en" /></MemoryRouter>);
  await waitFor(() => expect(view.container.querySelector('.customer-bookings-loading')).toBeNull());
  return view.container;
}
const cardOf = (box: HTMLElement, ref: string) => [...box.querySelectorAll<HTMLElement>('.customer-booking-card')].find((card) => card.textContent!.includes(ref))!;

beforeEach(() => {
  s.on = true;
  s.manageFetch.mockReset();
  s.authFetch.mockReset();
});
afterEach(cleanup);

describe.each([['on', true], ['off', false]] as const)('the flows, switch %s', (_, on) => {
  beforeEach(() => { s.on = on; });

  it('shows every fact of the booking with one h1 and takes the token out of the address', async () => {
    s.manageFetch.mockResolvedValueOnce(found());
    const box = await openPage();
    expect(box.querySelectorAll('h1')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(copy.bmTitle);
    const facts = [...box.querySelectorAll('dl > div')].map((row) => [...row.children].map((cell) => cell.textContent));
    expect(facts).toEqual([
      [copy.bmBookingRef, 'CT-77'], [copy.bmTour, 'Gyeongbok Tour'], [copy.bmDate, '2099-12-31 09:30 KST'], [copy.bmPax, '2'],
      [copy.bmPickup, 'Sample Hotel'], [copy.bmVehicle, 'van'], [copy.bmAmount, 'USD 100.00'], [copy.bmStatus, copy.bmStatusConfirmed],
      [copy.bmEmail, 'tr***@example.com'],
    ]);
    expect(screen.getByText(en.mypage.estimateBadge)).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  it('says so when the booking can no longer be canceled online', async () => {
    s.manageFetch.mockResolvedValueOnce(found({ canRefund: false, canModify: false, refundPercent: 0 }));
    const box = await openPage();
    expect(screen.getByText(copy.bmNoRefund)).toBeInTheDocument();
    expect(box.querySelectorAll('main button')).toHaveLength(0);
  });

  it('cancel: states the rate and the terms, cuts the reason at 500, sends once and stays open until the answer', async () => {
    let answer: (value: Reply) => void = () => {};
    s.manageFetch.mockResolvedValueOnce(found()).mockResolvedValueOnce(found()).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await openPage();
    const dialog = await openCancel();
    expect(dialog).toHaveTextContent(copy.bmConfirmBody.replace('{percent}', '100'));
    expect(dialog).toHaveTextContent(copy.bmPolicy);
    const reason = within(dialog).getByLabelText(copy.bmReasonLabel);
    expect(reason).toHaveAttribute('maxlength', '500');
    fireEvent.change(reason, { target: { value: 'x'.repeat(600) } });
    const send = within(dialog).getByRole('button', { name: copy.bmConfirmCta });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(guestCalls(CANCEL)).toEqual([[CANCEL, { manageToken: 'TOKEN-1', body: { bookingID: 'ORD-1', tourDate: '2099-12-31', reason: 'x'.repeat(500) } }]]);
    fireEvent.keyDown(reason, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: copy.bmBack })).toBeDisabled();
    answer(reply(200, { ok: true }));
    expect(await screen.findByText(copy.bmResultCanceled)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(guestCalls(LOOKUP)).toHaveLength(2); // 첫 조회 + 확인 창을 열 때의 최신 확인
  });

  it('cancel without a connection: "check again" asks for the booking only', async () => {
    s.manageFetch.mockResolvedValueOnce(found()).mockResolvedValueOnce(found()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(found());
    await openPage();
    fireEvent.click(within(await openCancel()).getByRole('button', { name: copy.bmConfirmCta }));
    fireEvent.click(await screen.findByRole('button', { name: copy.bmRetryLookup }));
    expect(await screen.findByText('CT-77')).toBeInTheDocument();
    expect(guestCalls(CANCEL)).toHaveLength(1);
    expect(guestCalls(LOOKUP)).toHaveLength(3);
  });

  it('tab: a member cancels only through the question, once, with the reason and the tier', async () => {
    const box = await openTab([MEMBER]);
    const sent = () => s.authFetch.mock.calls.filter(([path]) => path === CANCEL);
    const ask = () => {
      fireEvent.click(within(cardOf(box, 'CT-B1')).getByRole('button', { name: words.mbCancelBtn }));
      return box.querySelector<HTMLElement>('.customer-booking-cancel-modal')!;
    };
    fireEvent.click(within(ask()).getByRole('button', { name: words.mbCancelModalKeep }));
    expect(box.querySelector('.customer-booking-cancel-modal')).toBeNull();
    expect(sent()).toHaveLength(0);

    const question = ask();
    expect(question).toHaveTextContent('100%');
    expect(question).toHaveTextContent('135,000');
    fireEvent.change(question.querySelector('textarea')!, { target: { value: ' plans changed ' } });
    fireEvent.click(within(question).getByRole('button', { name: words.mbCancelModalConfirm }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(JSON.parse(sent()[0][1]!.body)).toEqual({ bookingID: 'B1', tourDate: MEMBER.tourDate, reason: 'plans changed', tier: 'Gold' });
  });

  it('only dialogs of a cream page carry the cream class', async () => {
    s.manageFetch.mockResolvedValueOnce(found());
    await openPage();
    const question = await openCancel();
    expect(question.classList.contains('ec-cream')).toBe(on);
    expect(question.classList.contains('booking-cancel-dialog')).toBe(on);
    fireEvent.click(within(question).getByRole('button', { name: copy.bmBack }));
    fireEvent.click(await screen.findByRole('button', { name: dates.bdcButton }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.classList.contains('ec-cream')).toBe(on);
    expect(dialog.classList.contains('bg-[#0f1628]')).toBe(true);
  });
});

describe('what the switch changes in the markup', () => {
  it('/booking/manage: the band and the card names; off keeps the sections of today', async () => {
    s.manageFetch.mockResolvedValue(found());
    const cream = await openPage();
    expect(cream.querySelector('.page-head')).not.toBeNull();
    expect(cream.querySelector('.page-head .booking-manage-card')).toBeNull();
    expect(cream.querySelectorAll('.booking-manage-actions > button')).toHaveLength(2);
    cleanup();

    s.on = false;
    const night = await openPage();
    expect(night.querySelector('[class*="booking-manage"], .page-head, .ph-title')).toBeNull();
    expect([...night.querySelectorAll('main > section')].map((el) => el.className)).toEqual(['border-b border-ec-line', 'border-b border-ec-line bg-ec-sunken']);
    const card = night.querySelector('[aria-live="polite"]')!;
    expect(card.className).toBe('max-w-2xl rounded-ec-md border border-ec-line-2 bg-ec-raised p-5 md:p-7 focus:outline-none');
    expect([...card.children].map((el) => el.tagName)).toEqual(['DL', 'P', 'BUTTON', 'BUTTON', 'P']);
    expect([...card.querySelectorAll('dl > div')].every((el) => el.className === 'contents')).toBe(true);
  });

  it('the bookings tab and all its windows: nothing at all', async () => {
    const shots: string[][] = [];
    for (const on of [true, false]) {
      s.on = on;
      const box = await openTab(BOOKINGS);
      const shot = [box.innerHTML];
      const look = (open: () => void, close: () => void) => { open(); shot.push(box.innerHTML); close(); };
      const inCard = (ref: string, name: string | undefined) => () => { fireEvent.click(within(cardOf(box, ref)).getByRole('button', { name })); };
      const shade = () => { fireEvent.click(box.querySelector('.customer-bookings-root > .fixed')!); };
      for (const { bookingRef } of BOOKINGS) look(() => { fireEvent.click(cardOf(box, bookingRef)); }, shade);
      look(inCard('CT-B1', words.mbModifyBtn), shade);
      look(inCard('CT-B1', words.mbCancelBtn), shade);
      look(inCard('CT-B3', words.mbReviewBtn), shade);
      expect(new Set(shot).size).toBe(shot.length); // each window really opened
      shots.push(shot);
      cleanup();
      for (const answer of [{ ok: true, data: { bookings: [] } }, { ok: false, error: 'Failed to load bookings' }]) {
        s.authFetch.mockResolvedValue(reply(200, answer));
        const view = render(<MemoryRouter><MyBookingsTab userEmail="traveler@example.com" language="en" /></MemoryRouter>);
        shot.push(view.container.innerHTML);
        await waitFor(() => expect(view.container.querySelector('.customer-bookings-loading')).toBeNull());
        shot.push(view.container.innerHTML);
        cleanup();
      }
    }
    expect(shots[0]).toEqual(shots[1]);
  });
});

describe('cream-booking-manage.css', () => {
  const read = (file: string) => readFileSync(file, 'utf-8');
  const plain = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
  const sheet = plain(read('src/styles/cream-booking-manage.css'));

  it('hands back every token customer-night.css sets on the tab by name', () => {
    const night = plain(read('src/styles/customer-night.css')).split('}').find((rule) => /\.customer-bookings-root,[\s\S]*--ec-surface-page:/.test(rule)) || '';
    const tokens = [...night.matchAll(/(--[\w-]+):/g)].map((m) => m[1]);
    expect(tokens.length).toBeGreaterThan(30);
    const back = sheet.split('}').find((rule) => rule.includes('--ec-night-serif: inherit;')) || '';
    for (const token of tokens) expect(back, token).toContain(`${token}: inherit;`);
  });

  it('knows every text colour written for the dark ground', () => {
    // A new one would stay pale on white: add it to "Families" in the sheet, then here.
    const known = ['white', 'emerald', 'amber', 'red', 'yellow', '[#B668FC]', '[#C4956A]'];
    const used = new Set<string>();
    for (const name of ['MyBookingsTab', 'BookingDateChangeModal', 'BookingStatusTimeline', 'ReviewSubmitModal']) {
      for (const m of read(`src/components/${name}.tsx`).matchAll(/(?<![\w:-])text-(white|black|\[#[0-9a-f]{6}\]|[a-z]+(?=-\d{2,3}\b))/gi)) used.add(m[1]);
    }
    expect([...used].sort()).toEqual([...known].sort());
    for (const name of known) expect(sheet).toContain(`text-${name}`);
  });

  it('uses !important only against inline styles', () => {
    for (const [, selector] of sheet.replace(/@media[^{]+\{/g, '').matchAll(/([^{}]+)\{[^{}]*!important[^{}]*\}/g)) {
      expect(selector).toMatch(/\[style|:disabled|cursor-not-allowed/);
    }
  });
});
