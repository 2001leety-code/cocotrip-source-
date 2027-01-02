// @vitest-environment jsdom
/**
 * 들르는 곳이 쉬는 날 알리기 (2027-01-02). 경복궁이 쉬는 화요일에 서울 투어가 아무 말 없이 골라졌다.
 * 막지 않는다: 알리고, "그래도 이날 갈게요"를 눌러야 다음으로 간다.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

type Form = { title: string; onAgreeAllChange: (v: boolean) => void; onFieldsChange?: (v: Record<string, string>) => void };
const sent = vi.hoisted(() => ({ memo: [] as string[], form: null as unknown }));
vi.mock('@/lib/firebase', () => ({ auth: { currentUser: null }, db: {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: () => {} }));
vi.mock('@/lib/tour-availability-store', () => ({ fetchMonthAvailability: async () => new Map() }));
vi.mock('@/lib/analytics', () => ({ trackDateSelect: () => {}, trackTourBookingStart: () => {}, trackTourStep: () => {} }));
vi.mock('@/components/PayPalBookingButton', () => ({ PayPalBookingButton: ({ memo }: { memo: string }) => { sent.memo.push(memo); return <span>PAY</span>; } }));
vi.mock('@/components/CartButton', () => ({ CartAddButton: () => <span>CART</span> }));
vi.mock('@/components/booking/BookingInfoForm', () => ({ BookingInfoForm: (props: { title: string }) => { sent.form = props; return <p data-testid="step2">{props.title}</p>; } }));

import { TourBookingDialog } from '../../src/components/tours/TourBookingDialog';
import { ClosedStopCard } from '../../src/components/tours/ClosedStopCard';
import { TOURS, getTourProductType } from '../../src/data/tours';
import { TOUR_CLOSED_STOPS, closedTourStop } from '../../api/_shared/tour-closed-stop.js';
import { PLACE_FACTS } from '../../api/_shared/place-facts.js';
import { addDays, closedReason } from '../../api/_shared/place-hours.js';
import { courseSwap, isClosedDay } from '../../api/_shared/closed-days.js';
import { resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import { loadPricingSpec } from '../../api/_shared/pricing.js';
import { rideNotes } from '../../api/_shared/driver-ride-notes.js';

const tourOf = (id: string) => TOURS.find((t) => t.id === id)!;
// 날짜 약속(inclusive): 2027-01-01 이 1일째, 2027-12-31 까지 365일.
const DAYS = Array.from({ length: 365 }, (_, i) => addDays('2027-01-01', i));

describe('어느 날 묻나', () => {
  it.each([
    ['tour-seoul-city', ['2027-01-19', '2027-02-10'], ['2027-01-20', '2027-02-09']], // 2/9 = 설 연휴 화요일이라 열고, 다음 날 쉰다
    ['tour-busan-day', ['2027-01-05', '2027-01-19', '2027-02-02'], ['2027-01-12', '2027-01-26']],
    ['tour-danyang', ['2027-01-19'], ['2027-02-09', '2027-01-20']],
  ])('%s', (id, ask, quiet) => {
    for (const day of ask) expect(closedTourStop(id, day), day).not.toBeNull();
    for (const day of quiet) expect(closedTourStop(id, day), day).toBeNull();
  });

  it('2027년 내내 플래너(closedReason)와 같은 답이다 — 규칙은 하나다', () => {
    for (const [id, stop] of Object.entries(TOUR_CLOSED_STOPS)) {
      const facts = PLACE_FACTS as Record<string, { ruleFor?: string[] }>;
      const name = facts[stop.fact].ruleFor?.[0] || stop.fact;
      const days = DAYS.filter((day) => closedTourStop(id, day));
      expect(days).toEqual(DAYS.filter((day) => closedReason(name, day) === 'closed'));
      expect(days.length).toBeGreaterThan(20);
    }
  });

  it('다른 투어와 틀린 날짜에는 묻지 않는다. DMZ 와 마장호수는 전의 규칙 그대로다', () => {
    for (const tour of TOURS) if (!(tour.id in TOUR_CLOSED_STOPS)) expect(DAYS.some((day) => closedTourStop(tour.id, day)), tour.id).toBe(false);
    for (const bad of [undefined, null, '', '2027-1-19', '2027-13-45', 'x']) expect(closedTourStop('tour-seoul-city', bad)).toBeNull();
    for (const id of [undefined, null, '', 'charter_seoul_city', 'constructor']) expect(closedTourStop(id, '2027-01-19')).toBeNull();
    expect(courseSwap('charter_dmz', '2027-01-04')).not.toBeNull();
  });

  it('판매는 막지 않는다: 같은 상품 코드의 그날은 서버도 연다', () => {
    for (const id of Object.keys(TOUR_CLOSED_STOPS)) {
      const product = getTourProductType(id)!;
      for (const day of DAYS.filter((d) => closedTourStop(id, d))) expect(isClosedDay(product, day), `${product} ${day}`).toBe(false);
    }
  });

  it('이름은 일정에 적힌 이름과 같다', () => {
    for (const [id, stop] of Object.entries(TOUR_CLOSED_STOPS)) for (const lang of ['ko', 'en', 'ja', 'zh'] as const) expect(JSON.stringify(tourOf(id)), `${id} ${lang}`).toContain(stop.name[lang]);
  });
});

describe('예약창', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T12:00:00+09:00') });
    localStorage.clear(); sent.memo = [];
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network disabled in unit test'))));
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  const remember = (id: string, date: string, step = 1) => localStorage.setItem(`cocotrip:wizard:tour:${id}`, JSON.stringify({
    ts: Date.now(), step, values: { pax: 2, date, driverLang: 'en', selectedAddons: [], step, phone: '1012345678', pickupAddress: 'Hotel', messenger: 'WhatsApp: a', memoText: 'x', selectedSlotId: null, hanbokCount: 0 },
  }));
  const open = (id: string, language: 'en' | 'ko' | 'ja' | 'zh' = 'en') => {
    render(<MemoryRouter><TourBookingDialog tour={tourOf(id)} language={language} trigger={<button type="button">Open booking</button>} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Open booking' }));
    return screen.getByRole('dialog');
  };
  const next = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Continue to payment' }) as HTMLButtonElement;
  const pickDay = async (dialog: HTMLElement, current: RegExp, month: number, n: number) => {
    fireEvent.click(within(dialog).getByRole('button', { name: current }));
    const day = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot="calendar"] button[data-day]'))
      .find((b) => { const d = new Date(b.dataset.day || ''); return d.getFullYear() === 2027 && d.getMonth() === month - 1 && d.getDate() === n; })!;
    expect(day.disabled).toBe(false); // 쉬는 날도 고를 수는 있다
    fireEvent.click(day);
    await waitFor(() => expect(document.querySelector('[data-slot="calendar"]')).toBeNull());
  };

  it('쉬는 날을 고르면 바로 알리고, 대답해야 다음으로 간다. 날짜를 바꾸면 다시 묻는다', async () => {
    remember('tour-seoul-city', '2027-01-20');
    const dialog = open('tour-seoul-city');
    expect(within(dialog).queryByTestId('tour-closed-stop')).toBeNull();
    expect(next(dialog).disabled).toBe(false);

    await pickDay(dialog, /2027-01-20/, 1, 19);
    expect(within(dialog).getByTestId('tour-closed-stop').textContent).toContain('Gyeongbokgung Palace is closed on Tue, Jan 19');
    expect(next(dialog).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go on this day anyway' }));
    expect(next(dialog).disabled).toBe(false);

    await pickDay(dialog, /2027-01-19/, 1, 26);
    expect(within(dialog).getByTestId('tour-closed-stop').textContent).toContain('Jan 26');
    expect(next(dialog).disabled).toBe(true);
    await pickDay(dialog, /2027-01-26/, 1, 19);
    expect(next(dialog).disabled).toBe(true); // 돌아와도 다시 묻는다

    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose another day' }));
    expect(within(dialog).queryByTestId('tour-closed-stop')).toBeNull();
    expect(dialog.textContent).not.toContain('2027-01-19');
    expect(next(dialog).disabled).toBe(true);
  });

  it('기억한 2단계라도 대답이 없으면 결제와 장바구니를 보이지 않는다', () => {
    remember('tour-busan-day', '2027-02-02', 2);
    const dialog = open('tour-busan-day');
    expect(within(dialog).getByTestId('tour-closed-stop').textContent).toContain('Jagalchi Market');
    expect(within(dialog).queryByTestId('step2')).toBeNull();
    expect(dialog.textContent).not.toMatch(/PAY|CART/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go on this day anyway' }));
    fireEvent.click(next(dialog));
    expect(within(dialog).getByTestId('step2')).toBeTruthy();
  });

  it.each([['2027-01-19', true], ['2027-01-20', false]])('%s: 손님이 알고 고른 사실이 결제에 싣는 메모에 남는다 (%s)', (date, asked) => {
    remember('tour-seoul-city', date);
    const dialog = open('tour-seoul-city');
    if (asked) fireEvent.click(within(dialog).getByRole('button', { name: 'Go on this day anyway' }));
    fireEvent.click(next(dialog));
    const form = sent.form as Form;
    act(() => { form.onAgreeAllChange(true); form.onFieldsChange!({ meetingPlace: 'Hotel', notes: 'x', messenger: 'WhatsApp', messengerId: 'a', lastName: 'Test', firstName: 'Mina', email: 'guest@example.com' }); });
    expect(dialog.textContent).toContain('PAY');
    const line = 'Course on 2027-01-19: Gyeongbokgung Palace is closed, guest chose this day anyway';
    expect(sent.memo.at(-1)!.split(' | ').includes(line)).toBe(asked);
  });

  it('쉬지 않는 날과 다른 투어는 전과 같다. DMZ 는 전처럼 다른 길을 묻는다', () => {
    remember('tour-danyang', '2027-02-09', 2);
    expect(within(open('tour-danyang')).getByTestId('step2')).toBeTruthy();
    cleanup();
    remember('tour-dmz', '2027-01-04', 2);
    const dmz = open('tour-dmz');
    expect(within(dmz).getByTestId('tour-course-swap')).toBeTruthy();
    expect(within(dmz).queryByTestId('tour-closed-stop')).toBeNull();
  });
});

describe('글과 메모', () => {
  afterEach(cleanup);
  it('네 언어: 쉬는 곳과 날짜를 말하고, 대신 갈 곳을 지어내지 않는다', () => {
    const show = (id: string, language: string) => {
      const { container } = render(<ClosedStopCard place={TOUR_CLOSED_STOPS[id as 'tour-danyang'].name} date="2027-01-19" language={language} agreed={false} labelId="x" onYes={() => {}} onNo={() => {}} />);
      const text = container.textContent!; cleanup(); return text;
    };
    expect(show('tour-seoul-city', 'ko')).toContain('1월 19일 (화)에는 경복궁이 쉬어서');
    expect(show('tour-danyang', 'ko')).toContain('만천하스카이워크가 쉬어서');
    expect(show('tour-seoul-city', 'ja')).toMatch(/1月19日.*景福宮が休み/);
    expect(show('tour-busan-day', 'zh')).toMatch(/1月19日.*札嘎其市场不开放/);
    expect(show('tour-busan-day', 'fr')).toContain('Jagalchi Market is closed on Tue, Jan 19');
  });

  it('메모 조각은 아는 꼴이라 기사님 글에 "손님 요청이 있다"로 잘못 나가지 않고, 값은 그대로다', () => {
    const stop = closedTourStop('tour-seoul-city', '2027-01-19')!;
    const memo = `Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Course on 2027-01-19: ${stop.memo}`;
    expect(stop.memo).not.toContain('|');
    expect(rideNotes({ memo, productType: 'charter_seoul_city' }, { hotel: '', hidden: [] }).join()).not.toContain('요청');
    expect(resolveLineItemKrw(loadPricingSpec(), { productType: 'charter_seoul_city', passengers: 2, vehicle: 'staria_9', options: {}, pickupTime: '09:00' })).toBe(350_000);
  });
});
