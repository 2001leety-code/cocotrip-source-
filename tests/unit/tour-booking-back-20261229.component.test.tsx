// @vitest-environment jsdom
// 가상 폰 확인(2026-12-29)에서 나온 것: 투어 예약창에서 폰의 뒤로를 누르면 투어 목록까지 나갔다.
//   뒤로 한 번 = 한 단계(결제 결과 창 → 연락처 → 달력 → 첫 단계 → 투어 화면). 적은 글은 남고, 지운 글은 지워진 채로 간다.
//   이름·이메일·타는 곳이 비면 무엇이 비었는지 알리고 결제 단추를 열지 않는다.
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { TOURS } from '../../src/data/tours';

void React;
const pay = vi.hoisted(() => { vi.stubEnv('VITE_FEATURE_TOUR_BOOKING_MINIMAL', 'true'); return ({ shown: null as 'busy' | (() => void) | null, tell: null as ((next: unknown) => void) | null, props: {} as Record<string, unknown> }); }); // 지금 사이트와 같은 설정
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false, error: null }) }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null, loading: false }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: () => undefined }));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null } }));
vi.mock('@/lib/analytics', () => ({ trackDateSelect: vi.fn(), trackTourBookingStart: vi.fn(), trackTourStep: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/lib/dayBlocks', async (original) => ({ ...(await original<typeof import('@/lib/dayBlocks')>()), useBlockedDays: () => new Set() }));
vi.mock('@/lib/tour-availability-store', () => ({ fetchMonthAvailability: async () => new Map() }));
vi.mock('@/components/PayPalBookingButton', () => ({
  PayPalBookingButton: (props: Record<string, unknown>) => { pay.props = props; pay.tell = props.onWindowChange as (next: unknown) => void; return <button type="button">결제</button>; },
}));
const { TourBookingDialog } = await import('../../src/components/tours/TourBookingDialog');

const later = (ms = 40) => act(() => new Promise<void>((done) => { setTimeout(done, ms); }));
const back = async (n = 1) => { window.history.go(-n); await later(); };
const depth = () => (window.history.state as { bookingDepth?: number } | null)?.bookingDepth || 0;
const press = async (name: string | RegExp) => { fireEvent.click(screen.getByRole('button', { name })); await later(); };
const type = (placeholder: string, value: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
const read = (placeholder: string) => (screen.getByPlaceholderText(placeholder) as HTMLInputElement).value;
const HOTEL = 'e.g. L7 Myeongdong by Lotte (137 Toegye-ro)';
const NOTES = 'e.g. child seat needed, Korean-speaking driver, specific pickup time…';
const visits: string[] = [];

function TourPage({ id }: { id: string }) {
  visits.push(useLocation().key);
  return <><p>투어 화면</p><TourBookingDialog tour={TOURS.find((t) => t.id === id)!} language="en" trigger={<button type="button">Open booking</button>} /></>;
}
async function start(id = 'tour-seoul-city') {
  window.history.pushState(null, '', '/tours');
  window.history.pushState(null, '', '/tours/one');
  const view = render(
    <BrowserRouter><LanguageProvider scope="customer">
      <Link to="/other">다른 화면으로</Link>
      <Routes>
        <Route path="/tours/one" element={<TourPage id={id} />} />
        <Route path="/tours" element={<p>투어 목록</p>} />
        <Route path="/other" element={<p>다른 화면</p>} />
      </Routes>
    </LanguageProvider></BrowserRouter>,
  );
  await later();
  return view;
}
async function pickDate() {
  await press(/Select date/);
  const day = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot="calendar"] button[data-day]')).filter((b) => !b.disabled).at(-1)!;
  fireEvent.click(day);
  await later();
}
const toStep2 = async () => { await press('Open booking'); await pickDate(); await press('Continue to payment'); };
const fill = () => {
  type('HONG', 'KIM'); type('GILDONG', 'MINA'); type('you@email.com', 'mina@example.com');
  fireEvent.change(document.querySelector('input[inputmode="tel"]')!, { target: { value: '1012345678' } });
  type(HOTEL, 'L7 Myeongdong'); type('Messenger ID or number', 'mina-id'); type(NOTES, 'child seat');
};
const missing = () => screen.queryByTestId('tour-step2-missing')?.textContent || '';

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 }))); visits.length = 0; pay.props = {}; pay.tell = null; vi.setSystemTime(new Date('2030-01-10T03:00:00Z')); });
afterEach(async () => { cleanup(); await later(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('투어 예약창에서 폰의 뒤로', () => {
  it('연락처 → 첫 단계 → 투어 화면 → 투어 목록 순서로 한 단계씩 물러난다', async () => {
    await start();
    await toStep2();
    expect(depth()).toBe(2);
    await back();
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeTruthy();
    await back();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('투어 화면')).toBeTruthy();
    expect(new Set(visits).size, '투어 화면이 다시 열리지 않았다').toBe(1);
    await back();
    expect(screen.getByText('투어 목록')).toBeTruthy();
  });

  it('달력이 떠 있으면 달력만 닫는다', async () => {
    await start();
    await press('Open booking');
    await press(/Select date/);
    expect(document.querySelector('[data-slot="calendar"]')).not.toBeNull();
    await back();
    expect(document.querySelector('[data-slot="calendar"]')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(depth()).toBe(1);
  });

  it('화면의 단추로 닫으면 남은 칸도 치워, 뒤로 한 번에 투어 목록으로 간다', async () => {
    await start();
    await toStep2();
    await press('Back');
    expect(depth()).toBe(1);
    await press('Close');
    expect(depth()).toBe(0);
    await back();
    expect(screen.getByText('투어 목록')).toBeTruthy();
  });

  it('결제 결과 창은 그 창만 닫고, 돈을 처리하는 동안에는 연락처 단계를 지킨다', async () => {
    await start();
    await toStep2();
    fill();
    fireEvent.click(screen.getByLabelText('I agree to all items below'));
    await later();
    act(() => pay.tell!('busy'));
    await back();
    await back();
    expect(screen.getByRole('button', { name: '결제' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled, '화면의 뒤로 단추도 같다').toBe(true);
    expect(depth()).toBe(2);
    const close = vi.fn(() => pay.tell!(null));
    act(() => pay.tell!(close));
    await later();
    expect(depth()).toBe(3);
    await back();
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '결제' })).toBeTruthy();
    expect(depth()).toBe(2);
  });

  it('창을 연 채 다른 화면에 다녀오거나 새로고침해도 남은 칸이 없다', async () => {
    const view = await start();
    await press('Open booking');
    fireEvent.click(screen.getByText('다른 화면으로'));
    await later();
    expect(screen.getByText('다른 화면')).toBeTruthy();
    await back();
    expect(screen.getByText('투어 화면')).toBeTruthy();
    await later(100); // 돌아온 화면이 남은 칸을 치운다
    expect(depth()).toBe(0);
    await press('Open booking');
    view.unmount();
    expect(depth()).toBe(1);
    render(<BrowserRouter><LanguageProvider scope="customer"><TourPage id="tour-seoul-city" /></LanguageProvider></BrowserRouter>);
    await later();
    expect(depth()).toBe(0);
  });

  it('앞으로 단추로는 닫은 창이 다시 열리지 않는다', async () => {
    await start();
    await press('Open booking');
    await back();
    window.history.forward();
    await later(80);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(depth()).toBe(0);
  });
});

describe('적은 글', () => {
  it('뒤로 갔다 오거나 창을 닫았다 열어도 모두 남는다', async () => {
    await start();
    await toStep2();
    fill();
    await back(); await back();
    await press('Open booking');
    await press('Continue to payment');
    expect([read('HONG'), read('GILDONG'), read('you@email.com'), read(HOTEL), read('Messenger ID or number'), read(NOTES)])
      .toEqual(['KIM', 'MINA', 'mina@example.com', 'L7 Myeongdong', 'mina-id', 'child seat']);
    expect((document.querySelector('input[inputmode="tel"]') as HTMLInputElement).value.replace(/\D/g, '')).toContain('1012345678');
  });

  it('지운 글은 예약에 실리지 않는다', async () => {
    await start();
    await toStep2();
    fill();
    type(NOTES, ''); type('Messenger ID or number', '');
    fireEvent.click(screen.getByLabelText('I agree to all items below'));
    await later();
    expect(pay.props.memo).not.toMatch(/child seat|mina-id/);
    type(HOTEL, '');
    await later();
    expect(missing()).toMatch(/Pickup|pickup/);
  });
});

describe('빈칸 안내', () => {
  it('* 표가 붙은 이름·이메일·타는 곳이 비면 이름을 적어 알리고 결제 단추를 열지 않는다', async () => {
    await start();
    await toStep2();
    fill();
    fireEvent.click(screen.getByLabelText('I agree to all items below'));
    await later();
    expect(screen.getByRole('button', { name: '결제' })).toBeTruthy();
    for (const [box, bad, good, said] of [['HONG', '', 'KIM', /name/i], ['you@email.com', '', 'mina@example.com', /email/i], ['you@email.com', 'mina@', 'mina@example.com', /please check it/], [HOTEL, ' ', 'L7', /pickup/i]] as const) {
      type(box, bad);
      await later();
      expect(missing(), box).toMatch(said);
      expect(screen.queryByRole('button', { name: '결제' })).toBeNull();
      type(box, good);
      await later();
      expect(missing()).toBe('');
    }
  });

  it('모이는 곳이 정해진 나이트투어는 타는 곳을 비워도 된다', async () => {
    await start('tour-seoul-night');
    await toStep2();
    fill();
    type(HOTEL, '');
    fireEvent.click(screen.getByLabelText('I agree to all items below'));
    await later();
    expect(screen.getByRole('button', { name: '결제' })).toBeTruthy();
  });
});
