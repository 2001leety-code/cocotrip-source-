// @vitest-environment jsdom
/** 새 MOOD 화면에서 폰의 뒤로 단추 (2026-12-29 가상 폰): 연달아 눌러도 한 걸음씩만 돌아간다. */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authFetchMock = vi.fn();
vi.mock('@/lib/authFetch', () => ({ authFetch: (...args: unknown[]) => authFetchMock(...args) }));
const auth = vi.hoisted(() => ({ user: { uid: 's', email: 'staff@mood.test' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: auth.user, loading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('@/lib/appReady', () => ({ signalAppReady: vi.fn() }));
vi.mock('@/components/PwaInstallButton', () => ({ PwaInstallButton: () => null }));
vi.mock('@/components/charter/AddressAutocomplete', () => ({
  AddressAutocomplete: ({ id, label, onChange }: { id: string; label: string; onChange: (v: unknown) => void }) => (
    <button type="button" id={id} onClick={() => onChange({ name: `${label}집`, address: `서울 ${label} 1`, lat: 37.5, lng: 127 })}>{label} 고르기</button>
  ),
}));

import MoodPortal from '../../src/pages/MoodPortal';
import '../../src/components/mood/MoodBookingFlow';
import '../../src/components/mood/MoodBookingSheet';
import { TAP_REST } from '../../src/components/mood/moodCalm';

// 연달아 누름을 막는 짧은 쉼은 아래 '연달아 누르기'에서 켜고 본다. 나머지는 곧바로 이어 누른다.
beforeEach(() => { TAP_REST.step = 0; TAP_REST.money = 0; });

const booking = { id: 'b1', date: '2026-12-30', startTime: '09:00', durationHours: 4, serviceType: 'vehicle', amountKRW: 120_000, status: 'confirmed', createdByEmail: 'a', createdAt: 1, breakdown: { origin: '강남역', destination: '잠실', baseKRW: 120_000 } };
let list: unknown[] = [];
let balance = 0;
const response = (json: unknown, status = 200) => ({ ok: status < 300, status, json: async () => json });
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-29T09:00:00+09:00'));
  // 움직임을 줄인 기기로 시험한다. 기다림 없이 끝 모습만 본다.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: /reduce/.test(query), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  list = [booking]; balance = 1_000_000;
  auth.user = { uid: 's', email: 'staff@mood.test' };
  authFetchMock.mockReset();
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const target = String(url);
    if (target.includes('/api/mood-data')) return response({ ok: true, data: { clientId: 'm', client: { name: 'MOOD', balanceKRW: balance }, bookings: list, isAdmin: false, canApproveSettlement: false, bookingAvailability: { schemaVersion: 1, revision: 1, rules: [], exceptions: [] } } });
    if (target.includes('/api/mood-notes')) return response({ ok: true, notes: {} });
    if (target.includes('/api/mood-cancel')) { list = []; balance += 120_000; return response({ ok: true, refundKRW: 120_000, balanceKRW: balance }); }
    if (target.includes('/api/mood-book')) { const body = JSON.parse(String(init?.body)); balance -= body.expectedAmountKRW; list = [...list, { ...booking, id: `n${list.length}`, date: body.date, serviceType: body.serviceType, amountKRW: body.expectedAmountKRW }]; return response({ ok: true, data: { bookingId: `n${list.length - 1}`, amountKRW: body.expectedAmountKRW, balanceKRW: balance } }); }
    return response({}, 404);
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
// 마지막 시험의 창이 닫히며 칸을 치우는 타이머까지 끝낸다. 남으면 시험 화면이 사라진 뒤에 돌아 'window is not defined' 로 전체가 가끔 떨어진다.
afterAll(() => new Promise((done) => { setTimeout(done, 40); }));

const openTicket = async () => {
  await waitFor(() => expect(document.querySelector('[data-booking="b1"]')).toBeTruthy());
  fireEvent.click(document.querySelector('[data-booking="b1"]') as HTMLElement);
  return screen.findByRole('dialog', { name: /12월 30일 09:00 예약/ });
};

describe('폰의 뒤로 단추', () => {
  const level = () => Number((window.history.state as { sheetBack?: number } | null)?.sheetBack) || 0;
  const wait = () => act(async () => { await new Promise((done) => { setTimeout(done, 40); }); });
  const back = async () => { window.history.back(); await wait(); };
  beforeEach(wait); // 앞 시험이 치우던 칸이 다 치워진 뒤에 시작한다.
  // 크롬은 화면을 만지지 않은 사이에 새로 둔 칸을 뒤로 단추로 건너뛴다. 그래서 뒤로를 누르는 동안에는 칸을 하나도 새로 두면 안 된다.
  it('확인 걸음에서 만지지 않고 연달아 눌러도 한 걸음씩 돌아가고, 칸을 새로 두지 않는다', async () => {
    window.history.pushState(null, '', '/mood');
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    fireEvent.click(button('예약하기'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeTruthy());
    fireEvent.click(button(/^차와 기사님/));
    for (const next of ['다음', '다음', '주소 없이 다음']) { fireEvent.click(button(next)); await wait(); }
    await waitFor(() => expect(level()).toBe(4));
    const push = vi.spyOn(window.history, 'pushState');
    await back(); expect(screen.getByText('어디로 갈까요?')).toBeInTheDocument();
    await back(); expect(screen.getByText('언제 갈까요?')).toBeInTheDocument();
    await back(); expect(screen.getByText('무엇이 필요하세요?')).toBeInTheDocument();
    await back();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeNull());
    await wait();
    expect(push).not.toHaveBeenCalled();
    await waitFor(() => expect(level()).toBe(0));
    expect(window.location.pathname).toBe('/mood');
    push.mockRestore();
  });

  it('위 길에서 첫 걸음으로 돌아가거나 닫으면 남은 칸을 한 번에 치운다', async () => {
    window.history.pushState(null, '', '/mood');
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    fireEvent.click(button('예약하기'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeTruthy());
    fireEvent.click(button(/^차와 기사님/));
    for (const next of ['다음', '다음', '주소 없이 다음']) { fireEvent.click(button(next)); await wait(); }
    fireEvent.click(button(/^무엇을 고치기/)); await wait();
    await waitFor(() => expect(level()).toBe(1));
    expect(screen.getByText('무엇이 필요하세요?')).toBeInTheDocument();
    fireEvent.click(button('닫기'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeNull());
    await wait();
    await waitFor(() => expect(level()).toBe(0));
  });

  it('예약 창 위에 영수증을 띄우고 연달아 두 번 눌러도 현황에 남는다', async () => {
    window.history.pushState(null, '', '/mood');
    render(<MoodPortal />);
    await openTicket(); await wait();
    fireEvent.click(button(/영수증/)); await wait();
    await waitFor(() => expect(level()).toBe(2));
    const push = vi.spyOn(window.history, 'pushState');
    await back(); expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await wait();
    expect(push).not.toHaveBeenCalled();
    await waitFor(() => expect(level()).toBe(0));
    push.mockRestore();
  });

  it('이미 열린 "타는 곳" 줄을 눌러도 적는 칸으로 간다', async () => {
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    fireEvent.click(button('예약하기'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeTruthy());
    fireEvent.click(button(/^차와 기사님/));
    for (const next of ['다음', '다음']) { fireEvent.click(button(next)); await wait(); }
    fireEvent.click(button(/^타는 곳/));
    expect(document.activeElement?.id).toBe('mood-origin');
  });

  it('예약을 보내다 인터넷이 끊기면 현황을 먼저 확인하라고 한다', async () => {
    const real = authFetchMock.getMockImplementation() as (u: string, i?: RequestInit) => Promise<unknown>;
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => { if (String(url).includes('/api/mood-book')) throw new TypeError('Failed to fetch'); return real(url, init); });
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    fireEvent.click(button('예약하기'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeTruthy());
    fireEvent.click(button(/^차와 기사님/));
    for (const next of ['다음', '다음', '주소 없이 다음', '90,000원 예약하기']) { fireEvent.click(button(next)); await wait(); }
    expect(await screen.findByRole('alert')).toHaveTextContent('현황에 예약이 있는지 먼저 확인해 주세요');
  });
});
