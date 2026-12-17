// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-explicit-any -- fetch 응답 모킹 스캐폴딩. */
/**
 * 공항 픽업 예약 — 손님에게 보여야 할 계약 (2026-12-16).
 * 잠그는 것: 날짜 · 예약표시 · 시간(00:05)이 회원 카드 / 회원 상세 / 비회원 조회에 함께 보이고, 장소는 상세·비회원에 보인다.
 * 서버 응답(my-bookings · booking-manage)의 displayPickupTime 을 실제 시각 읽기(bookingPickupTime)로 만들어 모의한다.
 * 옛 비회원 응답(displayPickupTime 없음)은 tourTime 으로 보이고, 새 응답의 '' 는 남은 tourTime 을 되살리지 않는다.
 * 가상 예약 · authFetch/manageFetch 모킹 · 외부 fetch 는 stub 실패 — 실제 계정·네트워크 없음.
 */
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import en from '../../src/i18n/locales/en.json';
import { loadLocale } from '../../src/i18n';
import { bookingPickupTime } from '../../api/_shared/pickup-time.js';

void React;

const authFetchMock = vi.hoisted(() => vi.fn<(path: string, init?: unknown) => Promise<unknown>>());
const manageFetchMock = vi.hoisted(() => vi.fn<(path: string, opts: any) => Promise<any>>());
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'm@example.com' }, loading: false }) }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }));
vi.mock('../../src/lib/authFetch', () => ({
  authFetch: (path: string, init?: unknown) => authFetchMock(path, init),
  authDownload: vi.fn(),
}));
vi.mock('@/lib/manageFetch', () => ({ manageFetch: (path: string, opts: any) => manageFetchMock(path, opts) }));
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: 'en', t: en, changeLanguage: vi.fn() }),
}));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('@/sections/Header', () => ({ Header: () => <div data-testid="header" /> }));
vi.mock('@/sections/Footer', () => ({ Footer: () => <div data-testid="footer" /> }));

const { MyBookingsTab } = await import('../../src/components/MyBookingsTab');
const BookingManagePage = (await import('../../src/pages/BookingManagePage')).default;

const DATE = '2099-01-01';
const PLACE = 'Sample Terminal';
const REF = 'DEMO-PICKUP';
const TIME = '00:05';
const STALE = '09:30';
// 날짜 표기는 화면 포맷에 따라 달라질 수 있어 ISO 또는 흔한 영문 표기를 모두 인정한다.
const DATE_SHOWN = /2099-01-01|Jan(uary)?\.? 1,? 2099|1 Jan(uary)? 2099|0?1\/0?1\/2099/;

// 가상 원본 문서 (서버 DB 문서 모양 · 합성값). 공항 픽업 = 운행 있는 예약.
const DOC = { productType: 'airport_transfer', tourDate: DATE, pickupLocation: PLACE, bookingRef: REF, pickupTime: TIME };

// 서버 투영과 같은 읽기(운행 있는 예약): bookingPickupTime(b) || ''.
const display = (source: Record<string, any>) => bookingPickupTime(source) || '';

// 회원 응답: my-bookings 투영 모양 (tourTime 없음, displayPickupTime 있음).
function memberBooking(source: Record<string, any>) {
  return {
    id: 'B1', bookingRef: source.bookingRef, status: 'CONFIRMED', productType: source.productType, tourDate: source.tourDate,
    displayPickupTime: display(source),
    pickupLocation: source.pickupLocation, dropoffLocation: '', paxCount: 2, vehicleType: 'van', amountKRW: 135000,
    amountUSD: '100.00', createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: false, canModify: false,
    refundPercent: 0, hoursUntilTour: 720,
  };
}

// 비회원 응답: booking-manage 투영 모양. legacy = displayPickupTime 이 없던 옛 응답.
function guestData(source: Record<string, any>, legacy = false) {
  const data: Record<string, any> = {
    bookingID: 'ORD-1', bookingRef: source.bookingRef, label: 'Airport Transfer', productType: source.productType,
    tourDate: source.tourDate, tourTime: source.tourTime || '', paxCount: 2, pickupLocation: source.pickupLocation,
    vehicleType: 'van', amountUSD: '100.00', currency: 'USD', status: 'CONFIRMED', canRefund: false, refundPercent: 0,
    maskedEmail: 'gu…＠example.com',
  };
  if (!legacy) data.displayPickupTime = display(source);
  return data;
}

async function renderMemberCard(source: Record<string, any> = DOC) {
  authFetchMock.mockImplementation(async (path: string) => {
    if (path.startsWith('/api/my-bookings')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { bookings: [memberBooking(source)] } }) };
    }
    throw new Error(`unexpected ${path}`);
  });
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
  await waitFor(() => expect(document.querySelector('.customer-booking-card')).toBeTruthy());
  return document.querySelector('.customer-booking-card') as HTMLElement;
}

async function renderMemberDetail(source: Record<string, any> = DOC) {
  fireEvent.click(await renderMemberCard(source));
  return screen.findByRole('dialog');
}

async function renderGuestPage(source: Record<string, any>, legacy = false) {
  manageFetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: guestData(source, legacy) }) });
  window.history.replaceState(null, '', '/booking/manage#t=TOKEN-1');
  render(<MemoryRouter initialEntries={['/booking/manage']}><BookingManagePage /></MemoryRouter>);
  await waitFor(() => expect(document.body.textContent || '').toContain(PLACE));
  return document.body;
}

// 같은 화면(root) 안에 예약표시 · (장소) · "날짜 시간 KST" 한 줄이 있는지 본다. kst=false = 옛 비회원 응답(접미사 없음).
function expectCustomerSees(root: HTMLElement, time: string, withPlace = true, kst = true) {
  const text = root.textContent || '';
  expect(text).toContain(REF);
  if (withPlace) expect(text).toContain(PLACE);
  expect(text, `date row must read ${DATE} ${time}${kst ? ' KST' : ''}`).toContain(kst ? `${DATE} ${time} KST` : `${DATE} ${time}`);
  if (!kst) expect(text).not.toContain(`${time} KST`);
}

beforeAll(async () => { await loadLocale('en'); });
beforeEach(() => {
  cleanup();
  authFetchMock.mockReset();
  manageFetchMock.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('external fetch blocked'); }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('airport pickup — customer-visible date/place/ref/time', () => {
  it('① member card shows date, ref and 00:05 together', async () => {
    expectCustomerSees(await renderMemberCard(), TIME, false);
  });

  it('② member detail dialog shows date, place, ref and 00:05 together', async () => {
    expectCustomerSees(await renderMemberDetail(), TIME);
  });

  it('③ guest lookup (source has no tourTime) shows date, place, ref and 00:05 together', async () => {
    expectCustomerSees(await renderGuestPage({ ...DOC, tourTime: undefined }), TIME);
  });

  it('④ old guest payload without displayPickupTime keeps showing tourTime', async () => {
    expectCustomerSees(await renderGuestPage({ ...DOC, tourTime: TIME }, true), TIME, true, false);
  });

  it('⑤ conflicting times — pickupTime wins over tourTime on all three screens', async () => {
    const src = { ...DOC, tourTime: STALE };
    const card = await renderMemberCard(src);
    expectCustomerSees(card, TIME, false);
    expect(card.textContent).not.toContain(STALE);
    cleanup();
    const dialog = await renderMemberDetail(src);
    expectCustomerSees(dialog, TIME);
    expect(dialog.textContent).not.toContain(STALE);
    cleanup();
    const page = await renderGuestPage(src);
    expectCustomerSees(page, TIME);
    expect(page.textContent).not.toContain(STALE);
  });

  it('⑥ explicit blank pickupTime does not revive stale tourTime', async () => {
    const src = { ...DOC, pickupTime: '', tourTime: STALE };
    expect(display(src)).toBe('');
    const dialog = await renderMemberDetail(src);
    expect(dialog.textContent).toMatch(DATE_SHOWN);
    expect(dialog.textContent).not.toContain(STALE);
    expect(dialog.textContent).not.toContain(`${DATE} KST`);
    cleanup();
    const page = await renderGuestPage(src);
    expect(page.textContent).toMatch(DATE_SHOWN);
    expect(page.textContent).not.toContain(STALE);
    expect(page.textContent).not.toContain(`${DATE} KST`);
  });

  it('⑦ midnight shows as 00:00; invalid pickupTime shows no time', async () => {
    const card = await renderMemberCard({ ...DOC, pickupTime: '0:00' });
    expectCustomerSees(card, '00:00', false);
    cleanup();
    const page = await renderGuestPage({ ...DOC, pickupTime: '24:00', tourTime: STALE });
    expect(page.textContent).toMatch(DATE_SHOWN);
    expect(page.textContent).not.toContain('24:00');
    expect(page.textContent).not.toContain(STALE);
  });
});
