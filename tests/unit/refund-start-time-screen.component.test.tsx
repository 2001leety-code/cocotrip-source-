// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 예약 관리 화면을 진짜 API 두 개(booking-manage · cancelBooking)에 이어 눌러 본다 (2026-12-23).
 * 저녁 6시 투어: 32시간 전 = 취소·날짜 변경 단추가 있고 취소하면 전액 환불 · 24시간이 지나면 단추 없이 안내만.
 * 가짜 Firestore·가짜 환불 — 실제 PayPal·메일 없음.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../src/i18n/locales/en.json';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

void React;
let db: ReturnType<typeof createFakeFirestore>;
const refundSpy = vi.hoisted(() => vi.fn<(args: any) => Promise<any>>());
const handlers: Record<string, any> = {};
/** 화면이 보내는 fetch 를 그대로 진짜 핸들러에 넘긴다. */
const fetchToHandlers = async (path: any, init: any) => {
  const out = { status: 0, body: '' };
  const res = { writeHead(c: number) { out.status = c; }, end(b?: string) { out.body = b || ''; } };
  await handlers[path]({ method: init.method, url: path, headers: { host: 'unit.test' }, body: init.body }, res);
  return new Response(out.body, { status: out.status });
};

vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en, changeLanguage: vi.fn() }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('@/sections/Header', () => ({ Header: () => <div /> }));
vi.mock('@/sections/Footer', () => ({ Footer: () => <div /> }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: false, status: 401, error: 'x' }) }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: refundSpy }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));

const BookingManagePage = (await import('../../src/pages/BookingManagePage')).default;
handlers['/api/booking-manage'] = (await import('../../api/booking-manage.js')).default;
handlers['/api/cancelBooking'] = (await import('../../api/cancelBooking.js')).default;
const { createBookingManageToken } = await import('../../api/_shared/booking-manage-token.js');

const copy = en.bookingManage;
const ID = 'ORD-6PM';
const TOUR_DATE = '2027-01-15';
// 이미 있는 예약 꼴 그대로: 얼린 시작 시각 없음, 처리기가 남긴 픽업 시각만.
const BOOKING = {
  status: 'CONFIRMED', captureID: 'CAP-1', orderID: ID, bookingRef: 'CT-6PM', productType: 'charter_seoul_city', tourDate: TOUR_DATE, tourTime: '', pickupTime: '18:00',
  amountUSD: '100.00', amountKRW: 135000, currency: 'USD', paxCount: 2, memo: '', pickupLocation: 'Lobby', vehicleType: 'staria', paypalEnvironment: 'live',
  userEmail: '', uid: null, payerEmail: 'guest@example.com', language: 'en',
};
const saved = { V: process.env.VERCEL_ENV, P: process.env.PAYPAL_ENV, S: process.env.BOOKING_MANAGE_SIGNING_SECRET };

function open(now: string, over: Record<string, unknown> = {}) {
  vi.setSystemTime(new Date(`${now}+09:00`));
  db = createFakeFirestore({ [`bookings/${ID}`]: { ...BOOKING, ...over } });
  const { token } = createBookingManageToken({ orderID: ID, version: 0, paypalEnvironment: 'live', deployment: 'production', tourDate: TOUR_DATE });
  window.history.replaceState(null, '', `/booking/manage#t=${token}`);
  render(<MemoryRouter initialEntries={['/booking/manage']}><BookingManagePage /></MemoryRouter>);
}

beforeEach(() => {
  process.env.VERCEL_ENV = 'production';
  delete process.env.PAYPAL_ENV;
  process.env.BOOKING_MANAGE_SIGNING_SECRET = 's'.repeat(48);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubGlobal('fetch', vi.fn(fetchToHandlers));
  refundSpy.mockReset();
  refundSpy.mockResolvedValue({ ok: true, final: true, httpStatus: 201, refund: { id: 'RF-1', status: 'COMPLETED', amount: { value: '100.00', currency_code: 'USD' } } });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [k, v] of [['VERCEL_ENV', saved.V], ['PAYPAL_ENV', saved.P], ['BOOKING_MANAGE_SIGNING_SECRET', saved.S]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

describe('/booking/manage — a 6 PM tour', () => {
  it('32 hours before: cancel and change-date buttons are there, and cancelling refunds in full', async () => {
    open('2027-01-14T10:00:00');
    expect(await screen.findByText(`${TOUR_DATE} 18:00 KST`)).toBeTruthy();
    expect(screen.getByRole('button', { name: en.bookingDateChange.bdcButton })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: copy.bmCancelCta }));
    expect(await screen.findByText(copy.bmConfirmBody.replace('{percent}', '100'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: copy.bmConfirmCta }));
    expect(await screen.findByText(copy.bmResultCanceled)).toBeTruthy();
    expect(refundSpy).toHaveBeenCalledTimes(1);
    expect(refundSpy.mock.calls[0][0]).toMatchObject({ captureID: 'CAP-1', refundUSD: null });
    expect(db.__get(`bookings/${ID}`)).toMatchObject({ status: 'CANCELED', refundPercent: 100 });
  });

  it('night tour: cancel and change-date are both there', async () => {
    open('2027-01-14T10:00:00', { productType: 'tour_seoul_night', pickupTime: '' });
    expect(await screen.findByRole('button', { name: copy.bmCancelCta })).toBeTruthy();
    expect(screen.getByRole('button', { name: en.bookingDateChange.bdcButton })).toBeTruthy();
    expect(screen.queryByText(en.bookingDateChange.bdcErrNoSeatRecord)).toBeNull();
  });

  it('airport pickup (no seat record): cancel stays, the date button is replaced by the contact line', async () => {
    open('2027-01-14T10:00:00', { productType: 'airport_seoul_central' });
    expect(await screen.findByText(en.bookingDateChange.bdcErrNoSeatRecord)).toBeTruthy();
    expect(screen.getByRole('button', { name: copy.bmCancelCta })).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.bookingDateChange.bdcButton })).toBeNull();
  });

  it('left open past the deadline: the buttons and the 100% promise go away by themselves, also in the open dialog', async () => {
    open('2027-01-14T17:59:00');
    fireEvent.click(await screen.findByRole('button', { name: copy.bmCancelCta }));
    expect(await screen.findByText(copy.bmConfirmBody.replace('{percent}', '100'))).toBeTruthy();
    vi.setSystemTime(new Date('2027-01-14T18:00:01+09:00'));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(screen.queryByText(copy.bmConfirmBody.replace('{percent}', '100'))).toBeNull();
    expect((screen.getByRole('button', { name: copy.bmConfirmCta }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(copy.bmNoRefund).length).toBeGreaterThan(0);
    expect(refundSpy).not.toHaveBeenCalled();
  });

  it('clicked after the deadline before the screen noticed: the server refuses, nothing is refunded, the latest status is loaded', async () => {
    open('2027-01-14T17:59:00');
    fireEvent.click(await screen.findByRole('button', { name: copy.bmCancelCta }));
    const confirm = await screen.findByRole('button', { name: copy.bmConfirmCta });
    vi.setSystemTime(new Date('2027-01-14T18:00:01+09:00'));
    fireEvent.click(confirm);
    expect(await screen.findByText(copy.bmCancelConflict)).toBeTruthy();
    expect(refundSpy).not.toHaveBeenCalled();
    expect(db.__get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED' });
  });

  it('exactly 24 hours before: still open on the screen and at the server, one millisecond later it is not', async () => {
    open('2027-01-14T18:00:00');
    fireEvent.click(await screen.findByRole('button', { name: copy.bmCancelCta }));
    const confirm = await screen.findByRole('button', { name: copy.bmConfirmCta });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    expect(await screen.findByText(copy.bmResultCanceled)).toBeTruthy();
    expect(refundSpy).toHaveBeenCalledTimes(1);
  });

  it('the date-change dialog left open past the deadline: the save button closes and says why', async () => {
    open('2027-01-14T17:59:00');
    fireEvent.click(await screen.findByRole('button', { name: en.bookingDateChange.bdcButton }));
    const input = await screen.findByLabelText(en.bookingDateChange.bdcNew);
    fireEvent.change(input, { target: { value: '2027-02-20' } });
    const save = within(screen.getByRole('dialog')).getByRole('button', { name: en.bookingDateChange.bdcSubmit }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    vi.setSystemTime(new Date('2027-01-14T18:00:01+09:00'));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(save.disabled).toBe(true);
    expect(screen.getByText(en.bookingDateChange.bdcErrWindowClosed)).toBeTruthy();
  });

  it('23 hours 59 minutes before: no buttons, the no-refund line instead', async () => {
    open('2027-01-14T18:01:00');
    expect(await screen.findByText(copy.bmNoRefund)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.bmCancelCta })).toBeNull();
    expect(screen.queryByRole('button', { name: en.bookingDateChange.bdcButton })).toBeNull();
    expect(refundSpy).not.toHaveBeenCalled();
  });
});
