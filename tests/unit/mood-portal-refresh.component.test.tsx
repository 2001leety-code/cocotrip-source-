// @vitest-environment jsdom
/** 새 MOOD 화면(2026-12-29): 표를 눌러 취소하기, 공항 직행 예약, 한 건 더, 읽기 실패. */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForSheetBack } from '../helpers/waitForSheetBack';

const authFetchMock = vi.fn();
vi.mock('@/lib/authFetch', () => ({ authFetch: (...args: unknown[]) => authFetchMock(...args) }));
const auth = vi.hoisted(() => ({ user: { uid: 's', email: 'staff@mood.test' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: auth.user, loading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('@/lib/appReady', () => ({ signalAppReady: vi.fn() }));
vi.mock('@/components/PwaInstallButton', () => ({ PwaInstallButton: () => null }));
vi.mock('@/components/charter/AddressAutocomplete', () => ({
  AddressAutocomplete: ({ label, onChange }: { label: string; onChange: (v: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ name: `${label}집`, address: `서울 ${label} 1`, lat: 37.5, lng: 127 })}>{label} 고르기</button>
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
const calls = (path: string) => authFetchMock.mock.calls.filter((c) => String(c[0]).includes(path));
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
afterAll(waitForSheetBack);

const openTicket = async () => {
  await waitFor(() => expect(document.querySelector('[data-booking="b1"]')).toBeTruthy());
  fireEvent.click(document.querySelector('[data-booking="b1"]') as HTMLElement);
  return screen.findByRole('dialog', { name: /12월 30일 09:00 예약/ });
};

describe('예약 취소', () => {
  it('짧게 누르면 아무 일도 없고, 1.5초 꾹 눌러야 한 번만 취소된다', async () => {
    render(<MoodPortal />);
    await openTicket();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const hold = button(/꾹 누르면 예약이 취소돼요/);
    fireEvent.pointerDown(hold); act(() => { vi.advanceTimersByTime(1000); }); fireEvent.pointerUp(hold);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(calls('/api/mood-cancel')).toHaveLength(0);
    fireEvent.pointerDown(hold);
    await act(async () => { await vi.advanceTimersByTimeAsync(1700); });
    vi.useRealTimers();
    expect(calls('/api/mood-cancel')).toHaveLength(1);
    expect(await screen.findByText('취소 완료. 120,000원 환불, 잔액 1,120,000원')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('1,120,000원', { selector: '.sr-only' })).toBeInTheDocument();
  });

  it('길게 누르기 어려우면 두 번 묻고, 서버가 안 된다고 하면 금액은 그대로다', async () => {
    const real = authFetchMock.getMockImplementation() as (u: string, i?: RequestInit) => Promise<unknown>;
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => (String(url).includes('/api/mood-cancel') ? response({ ok: false, error: 'BOOKING_ALREADY_STARTED' }, 409) : real(url, init)));
    render(<MoodPortal />);
    const sheet = await openTicket();
    fireEvent.click(button('길게 누르기 어려워요'));
    expect(calls('/api/mood-cancel')).toHaveLength(0);
    fireEvent.click(button('진짜 취소하기'));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('이미 시작한 예약은');
    expect(screen.getByText('1,000,000원', { selector: '.sr-only' })).toBeInTheDocument();
    expect(screen.queryByText('취소', { selector: '.mp-stamp' })).toBeNull();
  });
});

describe('답을 기다리는 사이 로그인 계정이 바뀌면', () => {
  it('앞 사람의 취소 결과가 뒷사람 화면에 뜨지 않는다', async () => {
    const real = authFetchMock.getMockImplementation() as (u: string, i?: RequestInit) => Promise<unknown>;
    let answer: (v: unknown) => void = () => {};
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => (String(url).includes('/api/mood-cancel') ? new Promise((done) => { answer = done; }) : real(url, init)));
    const view = render(<MoodPortal />);
    await openTicket();
    fireEvent.click(button('길게 누르기 어려워요')); fireEvent.click(button('진짜 취소하기'));
    await waitFor(() => expect(calls('/api/mood-cancel')).toHaveLength(1));
    auth.user = { uid: 'z', email: 'other@mood.test' };
    view.rerender(<MoodPortal />);
    await waitFor(() => expect(calls('/api/mood-data')).toHaveLength(2));
    await act(async () => { answer(response({ ok: true, refundKRW: 120_000, balanceKRW: 1_120_000 })); });
    expect(screen.queryByText(/취소 완료/)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls('/api/mood-data')).toHaveLength(2);
  });
});

describe('네 걸음 예약', () => {
  const start = async (service: RegExp) => {
    fireEvent.click(await screen.findByRole('button', { name: '예약하기' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeTruthy());
    fireEvent.click(button(service));
  };

  it('공항 직행은 주소를 적어도 예약할 수 있다 (전에는 단추가 끝까지 잠겨 있었다)', async () => {
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    await start(/^공항 인천/);
    fireEvent.click(button(/^김포공항/));
    fireEvent.click(button(/공항으로 보내기/));
    fireEvent.click(button('다음')); fireEvent.click(button('다음'));
    fireEvent.click(button('출발지 고르기'));
    expect(button('출발지·도착지를 모두 입력해 주세요')).toBeDisabled();
    fireEvent.click(button('도착지 고르기'));
    fireEvent.click(button('다음'));
    await waitFor(() => expect(button('80,000원 예약하기')).toBeEnabled());
    fireEvent.click(button('80,000원 예약하기'));
    await screen.findByText('예약 완료. 80,000원 차감, 잔액 920,000원');
    const body = JSON.parse(String(calls('/api/mood-book')[0][1].body));
    expect(body).toMatchObject({ serviceType: 'airport', airportCode: 'GMP', airportDirection: 'sending', origin: '서울 출발지 1', destination: '서울 도착지 1', expectedAmountKRW: 80_000 });
    expect(calls('/api/mood-route')).toHaveLength(0);
  });

  it('빠르게 두 번 눌러도 한 번만 예약되고, 한 건 더는 새 열쇠를 쓴다', async () => {
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    await start(/^차와 기사님/);
    fireEvent.click(button('다음')); fireEvent.click(button('다음')); fireEvent.click(button('주소 없이 다음'));
    fireEvent.change(screen.getByLabelText('탑승 인플루언서'), { target: { value: '하루' } });
    const go = button('90,000원 예약하기');
    fireEvent.click(go); fireEvent.click(go);
    await screen.findByText(/예약 완료. 90,000원 차감/);
    expect(calls('/api/mood-book')).toHaveLength(1);

    fireEvent.click(button('같은 내용으로 한 건 더'));
    expect(calls('/api/mood-book')).toHaveLength(1);
    fireEvent.click(button('다음')); fireEvent.click(button('주소 없이 다음'));
    expect(screen.getByLabelText('탑승 인플루언서')).toHaveValue('하루');
    fireEvent.click(button('90,000원 예약하기'));
    await waitFor(() => expect(calls('/api/mood-book')).toHaveLength(2));
    const keys = calls('/api/mood-book').map((c) => JSON.parse(String(c[1].body)).idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('예약이 끝난 뒤 새로 열면 빈 종이로 시작한다', async () => {
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    await start(/^매니저/);
    fireEvent.click(button('다음')); fireEvent.click(button('다음')); fireEvent.click(button('주소 없이 다음'));
    fireEvent.click(button('120,000원 예약하기'));
    await screen.findByText(/예약 완료\./);
    fireEvent.click(button('예약하기'));
    expect(await screen.findByRole('button', { name: '무엇을 부를지 골라 주세요' })).toBeDisabled();
  });
});

it('인터넷이 끊기면 영어 대신 쉬운 안내와 다시 읽기 단추를 보인다', async () => {
  let down = true;
  const real = authFetchMock.getMockImplementation() as (u: string, i?: RequestInit) => Promise<unknown>;
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => { if (down && String(url).includes('/api/mood-data')) throw new TypeError('Failed to fetch'); return real(url, init); });
  render(<MoodPortal />);
  expect(await screen.findByText('인터넷을 확인해 주세요')).toBeInTheDocument();
  expect(screen.getByText('인터넷이 끊겼어요. 연결된 뒤 다시 눌러 주세요.')).toBeInTheDocument();
  expect(document.body.textContent).not.toContain('Failed to fetch');
  down = false;
  fireEvent.click(button('다시 읽기'));
  expect(await screen.findByText('1,000,000원', { selector: '.sr-only' })).toBeInTheDocument();
});

describe('연달아 누르기', () => {
  // 느린 시험 컴퓨터에서 누르는 사이가 벌어져도 쉬는 동안에 들게 넉넉히 잡는다 (0.3초로는 GitHub 에서 한 번 어긋났다).
  const REST = 1500;
  const pause = (ms: number) => act(async () => { await new Promise((done) => { setTimeout(done, ms); }); });
  const toWhere = async () => {
    fireEvent.click(await screen.findByRole('button', { name: '예약하기' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeTruthy());
    fireEvent.click(button(/^차와 기사님/));
    fireEvent.click(button('다음')); fireEvent.click(button('다음'));
  };

  it('"주소 없이 다음"을 빠르게 여러 번 눌러도 확인 화면을 보기 전에는 예약되지 않는다', async () => {
    TAP_REST.money = REST;
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    await toWhere();
    fireEvent.click(button('주소 없이 다음'));
    for (const gap of [0, 100, 150, 150]) { await pause(gap); fireEvent.click(button('90,000원 예약하기')); }
    expect(calls('/api/mood-book')).toHaveLength(0);
    await pause(REST + 50);
    fireEvent.click(button('90,000원 예약하기'));
    await waitFor(() => expect(calls('/api/mood-book')).toHaveLength(1));
  });

  it('확인 걸음에서 닫았다가 "차 부르기"를 두 번 눌러 열어도 예약되지 않는다', async () => {
    TAP_REST.money = REST;
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    await toWhere();
    fireEvent.click(button('주소 없이 다음')); fireEvent.click(button('닫기'));
    fireEvent.click(await screen.findByRole('button', { name: '차 부르기' }));
    fireEvent.click(await screen.findByRole('button', { name: '90,000원 예약하기' }));
    await pause(50);
    expect(calls('/api/mood-book')).toHaveLength(0);
  });

  it('서버가 금액이 바뀌었다고 답한 직후의 누름은 새 금액으로 예약하지 않는다', async () => {
    const real = authFetchMock.getMockImplementation() as (u: string, i?: RequestInit) => Promise<unknown>;
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => (String(url).includes('/api/mood-book') ? response({ ok: false, error: 'TOO_LATE' }, 409) : real(url, init)));
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    await toWhere();
    fireEvent.click(button('주소 없이 다음'));
    TAP_REST.money = REST;
    fireEvent.click(button('90,000원 예약하기'));
    await screen.findByRole('alert');
    fireEvent.click(button('90,000원 예약하기'));
    await pause(50);
    expect(calls('/api/mood-book')).toHaveLength(1);
  });

  it('"길게 누르기 어려워요"를 두 번 눌러도 취소되지 않는다', async () => {
    TAP_REST.money = REST;
    render(<MoodPortal />);
    await openTicket();
    fireEvent.click(button('길게 누르기 어려워요'));
    fireEvent.click(button('진짜 취소하기'));
    expect(calls('/api/mood-cancel')).toHaveLength(0);
    await pause(REST + 50);
    fireEvent.click(button('진짜 취소하기'));
    await waitFor(() => expect(calls('/api/mood-cancel')).toHaveLength(1));
  });
});

describe('출발 시각 단추', () => {
  it('적힌 시각에서 꼭 30분만 옮기고, 날이 바뀌는 쪽은 꺼진다', async () => {
    render(<MoodPortal />);
    await waitFor(() => expect(button('예약하기')).toBeEnabled());
    fireEvent.click(button('예약하기'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '차 부르기' })).toBeTruthy());
    fireEvent.click(button(/^차와 기사님/)); fireEvent.click(button('다음'));
    const time = screen.getByLabelText('시작 시각') as HTMLInputElement;
    fireEvent.change(time, { target: { value: '14:20' } });
    fireEvent.click(button('30분 뒤로')); expect(time.value).toBe('14:50');
    fireEvent.click(button('30분 앞으로')); expect(time.value).toBe('14:20');
    expect(screen.queryByText(/이미 지난 시각이에요/)).toBeNull();
    fireEvent.change(time, { target: { value: '08:30' } });
    expect(screen.getByText(/이미 지난 시각이에요/)).toBeInTheDocument(); expect(button('다음')).toBeEnabled();
    fireEvent.change(time, { target: { value: '23:45' } });
    expect(button('30분 뒤로')).toBeDisabled(); expect(time.value).toBe('23:45');
    fireEvent.change(time, { target: { value: '00:10' } });
    expect(button('30분 앞으로')).toBeDisabled();
  });
});
