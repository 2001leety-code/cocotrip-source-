// @vitest-environment jsdom
/** 가상 폰 확인에서 나온 것(2026-12-28): 다른 길에 "네"를 누른 뒤 예약 창을 새로 열면 동의만 사라지고 결제·장바구니 단추가 나왔다. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/firebase', () => ({ auth: { currentUser: null }, db: {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: () => {} }));
vi.mock('@/lib/tour-availability-store', () => ({ fetchMonthAvailability: async () => new Map() }));
vi.mock('@/lib/analytics', () => ({ trackDateSelect: () => {}, trackTourBookingStart: () => {}, trackTourStep: () => {} }));
vi.mock('@/components/PayPalBookingButton', () => ({ PayPalBookingButton: () => <span>PAY</span> }));
vi.mock('@/components/CartButton', () => ({ CartAddButton: () => <span>CART</span> }));
vi.mock('@/components/booking/BookingInfoForm', () => ({ BookingInfoForm: ({ title }: { title: string }) => <p data-testid="step2">{title}</p> }));

import { TourBookingDialog } from '../../src/components/tours/TourBookingDialog';
import { TOURS } from '../../src/data/tours';
import { courseSwap } from '../../api/_shared/closed-days.js';

const DMZ = TOURS.find((t) => t.id === 'tour-dmz')!;
const KEY = `cocotrip:wizard:tour:${DMZ.id}`;
const swap = courseSwap('charter_dmz', '2027-01-04')!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T12:00:00+09:00') });
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network disabled in unit test'))));
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const remember = (date: string) => localStorage.setItem(KEY, JSON.stringify({
  ts: Date.now(), step: 2,
  values: { pax: 2, date, driverLang: 'en', selectedAddons: [], step: 2, phone: '1012345678', pickupAddress: 'Hotel', messenger: 'WhatsApp: a', memoText: 'x', selectedSlotId: null, hanbokCount: 0 },
}));
function open(language: 'en' | 'ko' | 'ja' | 'zh' = 'en') {
  render(<MemoryRouter><TourBookingDialog tour={DMZ} language={language} trigger={<button type="button">Open booking</button>} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Open booking' }));
  return screen.getByRole('dialog');
}
const calendar = () => document.querySelector('[data-slot="calendar"]');
const openCalendar = (dialog: HTMLElement, value: RegExp) => fireEvent.click(within(dialog).getByRole('button', { name: value }));

it('기억한 날짜가 길을 묻는 날이면 동의 없이 2단계를 열지 않고 다시 묻는다. "네"를 누르면 이어지고 이름에 길이 붙는다', async () => {
  remember('2027-01-04');
  const dialog = open();
  expect(within(dialog).getByTestId('tour-course-swap').textContent).toContain(swap.ask.en);
  expect(within(dialog).queryByTestId('step2')).toBeNull();
  expect(dialog.textContent).not.toMatch(/PAY|CART/);
  const next = within(dialog).getByRole('button', { name: 'Continue to payment' }) as HTMLButtonElement;
  expect(next.disabled).toBe(true);

  fireEvent.click(within(dialog).getByRole('button', { name: swap.yes.en }));
  expect(next.disabled).toBe(false);
  fireEvent.click(next);
  expect(within(dialog).getByTestId('step2').textContent).toContain(swap.label.en);
});

it('길을 묻지 않는 날은 전처럼 2단계로 돌아온다', () => {
  remember('2027-01-12');
  const dialog = open();
  expect(within(dialog).getByTestId('step2').textContent).toBe(DMZ.title.en);
});

it('날짜를 고르면 달력이 닫혀 물음이 보이고, 고른 날을 다시 눌러도 날짜와 동의가 그대로다', async () => {
  remember('2027-01-12');
  const dialog = open();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
  openCalendar(dialog, /2027-01-12/);
  const day = (n: number) => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot="calendar"] button[data-day]'))
    .find((b) => { const d = new Date(b.dataset.day || ''); return d.getFullYear() === 2027 && d.getMonth() === 0 && d.getDate() === n; })!;
  fireEvent.click(day(4));
  await waitFor(() => expect(calendar()).toBeNull());
  fireEvent.click(within(dialog).getByRole('button', { name: swap.yes.en }));

  openCalendar(dialog, /2027-01-04/);
  fireEvent.click(day(4));
  await waitFor(() => expect(calendar()).toBeNull());
  expect((within(dialog).getByRole('button', { name: 'Continue to payment' }) as HTMLButtonElement).disabled).toBe(false);
});

it.each([['en', 'January 2027', 'Su'], ['ko', '2027년 1월', '일'], ['ja', '2027年1月', '日'], ['zh', '2027年1月', '日']] as const)('달력이 손님 언어로, 기억한 날짜의 달부터 열린다: %s', (language, month, sunday) => {
  remember('2027-01-04');
  const dialog = open(language);
  openCalendar(dialog, /2027-01-04/);
  const text = calendar()!.textContent!.replace(/\s+/g, language === 'en' ? ' ' : '');
  expect(text).toContain(month.replace(/\s+/g, language === 'en' ? ' ' : ''));
  expect(text).toContain(sunday);
  if (language !== 'en') expect(text).not.toMatch(/January|\bSu/);
});
