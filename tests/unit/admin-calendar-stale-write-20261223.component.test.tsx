// @vitest-environment jsdom
/**
 * 연결이 끊긴 캘린더는 옛 상태를 계속 보여 준다. 그때 누른 삭제가 다른 곳에서 되살린 예약을 지우면 안 된다.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Data = Record<string, unknown>;
const state = vi.hoisted(() => ({
  server: {} as Record<string, Record<string, unknown> | undefined>,
  send: null as null | ((offline: boolean) => void),
  writes: [] as [string, string, unknown?][],
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { getIdToken: async () => 'fake' }, loading: false }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ name }),
  query: (c: unknown) => c, where: () => null, addDoc: vi.fn(), setDoc: async (path: string, data: unknown) => { state.writes.push(['set', path, data]); }, serverTimestamp: () => 'now',
  doc: (_db: unknown, name: string, id: string) => `${name}/${id}`,
  getDocs: async () => ({ forEach: () => undefined }),
  onSnapshot: (q: { name: string }, _options: unknown, ok: (snap: unknown) => void) => {
    const shownNow = () => Object.entries(state.server).filter(([path]) => path.startsWith(`${q.name}/`))
      .map(([path, data]) => ({ id: path.split('/')[1], data: () => ({ ...data }) as Data }));
    const send = (offline: boolean) => { const shown = shownNow(); ok({ empty: shown.length === 0, forEach: (fn: (d: unknown) => void) => shown.forEach(fn), metadata: { fromCache: offline } }); };
    if (q.name === 'bookings') state.send = send;
    send(false);
    return () => undefined;
  },
  updateDoc: async (path: string, data: unknown) => { state.writes.push(['update', path, data]); },
  deleteDoc: async (path: string) => { state.writes.push(['delete', path]); },
  runTransaction: async (_db: unknown, work: (tx: unknown) => Promise<void>) => work({
    get: async (path: string) => ({ exists: () => Boolean(state.server[path]), data: () => state.server[path] }),
    update: (path: string, data: unknown) => { state.writes.push(['update', path, data]); },
    delete: (path: string) => { state.writes.push(['delete', path]); },
  }),
}));

import AdminCalendar from '@/pages/AdminCalendar';

void React;
const booking = (more: Data): Data => ({ tourDate: '2027-02-03', bookerName: '가짜 손님', productType: '가짜 투어', status: 'CONFIRMED', ...more });
const alerts: string[] = [];
const open = () => render(<MemoryRouter initialEntries={['/admin/calendar?date=2027-02-03']}><AdminCalendar /></MemoryRouter>);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  state.server = {}; state.writes = []; alerts.length = 0;
  vi.stubGlobal('confirm', () => true);
  vi.stubGlobal('alert', (text: string) => { alerts.push(text); });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('캘린더에서 바꾸고 지우기', () => {
  it('그 사이 되살린 예약은 옛 화면에서 지워지지 않는다', async () => {
    state.server['bookings/A'] = booking({ adminStatus: 'cancelled' });
    open();
    state.server['bookings/A'] = booking({ adminStatus: 'pending' });
    press('일정 삭제');
    await waitFor(() => expect(alerts).toHaveLength(1));
    expect(alerts[0]).toContain('다른 곳에서 바뀐');
    expect(state.writes).toEqual([]);
  });

  it('그 사이 바뀐 예약의 상태를 옛 화면에서 덮지 않는다', async () => {
    state.server['bookings/A'] = booking({ adminStatus: 'confirmed' });
    open();
    state.server['bookings/A'] = booking({ adminStatus: 'cancelled' });
    press('운행종료로 바꾸기');
    await waitFor(() => expect(alerts).toHaveLength(1));
    expect(state.writes).toEqual([]);
  });

  it('그 사이 기사가 정해진 예약도 옛 화면에서 지워지지 않는다', async () => {
    state.server['bookings/A'] = booking({ adminStatus: 'pending' });
    open();
    state.server['bookings/A'] = booking({ adminStatus: 'pending', driverName: '가짜 기사', driverChatId: 7 });
    press('일정 삭제');
    await waitFor(() => expect(alerts).toHaveLength(1));
    expect(state.writes).toEqual([]);
  });

  it('그 사이 같은 기사에게 다시 보낸 예약도 옛 화면에서 지워지지 않는다', async () => {
    const at = (min: number) => ({ seconds: 1_800_000_000 + min * 60, nanoseconds: 0 });
    const sent = (min: number) => booking({ driver: '가짜 기사', driverName: '가짜 기사', driverChatId: 7, dispatchedTo: { chatId: 7, name: '가짜 기사' }, dispatchedAt: at(min) });
    state.server['bookings/A'] = sent(0);
    open();
    state.server['bookings/A'] = sent(30);
    press('일정 삭제');
    await waitFor(() => expect(alerts).toHaveLength(1));
    expect(state.writes).toEqual([]);
  });

  it('연결이 끊긴 동안은 버튼이 잠기고 이유를 말한다', () => {
    state.server['bookings/A'] = booking({ adminStatus: 'cancelled' });
    open();
    act(() => state.send!(true));
    expect(screen.getByRole('button', { name: '일정 삭제' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '대기로 바꾸기' })).toBeDisabled();
    expect(screen.getByText('서버와 연결을 확인하는 동안은 바꾸거나 지울 수 없습니다.')).toBeInTheDocument();
    act(() => state.send!(false));
    expect(screen.getByRole('button', { name: '일정 삭제' })).toBeEnabled();
  });

  it('그대로인 예약과 막아 둔 날짜는 지금처럼 바뀌고 지워진다', async () => {
    state.server['bookings/A'] = booking({ driverName: '가짜 기사', rawCapturePayload: { a: 1 } });
    state.server['calendar_blocks/B'] = { date: '2027-02-03', reason: '차량 정비' };
    open();
    press('취소로 바꾸기');
    await waitFor(() => expect(state.writes).toEqual([['update', 'bookings/A', { adminStatus: 'cancelled', updatedAt: 'now' }]]));
    const [first, second] = screen.getAllByRole('button', { name: '일정 삭제' });
    fireEvent.click(first); fireEvent.click(second);
    await waitFor(() => expect(state.writes.filter(([kind]) => kind === 'delete').map(([, path]) => path).sort()).toEqual(['bookings/A', 'calendar_blocks/B']));
    expect(alerts).toEqual([]);
  });

  it('직접 넣은 예약의 시간, 내리는 곳, 전화번호를 적은 만큼만 남긴다(기사님 링크가 읽는다)', async () => {
    const add = async (more: Record<string, string>) => {
      open();
      press('예약 추가');
      const form = (await screen.findByLabelText('내리는 곳')).closest('form')!;
      const [tour, name] = form.querySelectorAll('input[type=text]');
      fireEvent.change(tour, { target: { value: '가짜 투어' } }); fireEvent.change(name, { target: { value: '가짜 손님' } });
      for (const [label, value] of Object.entries(more)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
      const before = state.writes.length;
      fireEvent.submit(form);
      await waitFor(() => expect(state.writes.length).toBe(before + 1));
      cleanup();
      return state.writes[before][2] as Data;
    };
    expect(await add({ '내리는 곳': 'Gangneung', '픽업 시간': '08:30', '손님 전화번호': '+1 202 555 0100' }))
      .toMatchObject({ dropoffLocation: 'Gangneung', pickupTime: '08:30', customerPhone: '+1 202 555 0100' });
    expect(Object.keys(await add({}))).not.toEqual(expect.arrayContaining(['pickupTime']));
  });

  it('직접 넣는 예약에 금액을 적으면 그대로 남고, 안 적으면 0 이 아니라 모르는 것으로 남는다', async () => {
    const add = async (received: string, balance: string, currency = 'USD') => {
      open();
      press('예약 추가');
      const form = (await screen.findByLabelText('내리는 곳')).closest('form')!;
      const [tour, name] = form.querySelectorAll('input[type=text]');
      fireEvent.change(tour, { target: { value: '가짜 투어' } }); fireEvent.change(name, { target: { value: '가짜 손님' } });
      fireEvent.change(screen.getByLabelText('먼저 받은 돈의 종류'), { target: { value: currency } });
      fireEvent.change(screen.getByLabelText('먼저 받은 돈 (선택)'), { target: { value: received } });
      fireEvent.change(screen.getByLabelText('만나는 날 받을 잔금 (원, 선택)'), { target: { value: balance } });
      const before = state.writes.length;
      fireEvent.submit(form);
      await waitFor(() => expect(state.writes.length + alerts.length).toBe(before + 1));
      cleanup();
      return state.writes[before] && state.writes[before][2] as Data;
    };
    expect(await add('40.50', '270,000')).toMatchObject({ createdBy: 'admin', amountUSD: 40.5, balanceDueKRW: 270000, paidCurrency: 'USD' });
    expect(await add('', '')).toMatchObject({ amountUSD: null });
    state.writes = [];
    expect(await add('135000', '', 'KRW')).toMatchObject({ amountUSD: 100, amountKRW: 135000, paidCurrency: 'KRW', balanceDueKRW: 0 });
    state.writes = [];
    expect(await add('', '270000')).toBeUndefined();
    expect(alerts).toEqual([expect.stringContaining('먼저 받은 돈도')]);
  });

  it('금액 없이 넣은 예약은 금액 모름으로 보이고, 카드에서 적으면 금액 칸만 바뀐다', async () => {
    state.server['bookings/A'] = booking({ createdBy: 'admin', amountUSD: 0, adminStatus: 'confirmed' });
    open();
    expect(screen.getByText('금액 모름')).toBeInTheDocument();
    press('금액 적기');
    press('금액 저장');
    await waitFor(() => expect(state.writes).toEqual([['update', 'bookings/A', expect.objectContaining({ amountUSD: null })]]));
    fireEvent.click(await screen.findByRole('button', { name: '금액 적기' }));
    fireEvent.change(screen.getByLabelText('먼저 받은 돈 (선택)'), { target: { value: '삼십' } });
    press('금액 저장');
    expect(screen.getByRole('alert')).toHaveTextContent('숫자로만');
    fireEvent.change(screen.getByLabelText('먼저 받은 돈 (선택)'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('만나는 날 받을 잔금 (원, 선택)'), { target: { value: '150000' } });
    fireEvent.change(screen.getByLabelText('잔금은 지금'), { target: { value: 'cash' } });
    expect(screen.getByLabelText('잔금 받은 날')).toHaveValue(new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10) < '2027-02-03' ? new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10) : '2027-02-03'); // 아직 안 온 투어면 오늘
    expect(screen.getByText(/5일 안에 끊어야/)).toBeInTheDocument();
    press('금액 저장');
    await waitFor(() => expect(state.writes).toHaveLength(2));
    const saved = state.writes[1][2] as Data;
    expect(saved).toMatchObject({ amountUSD: 30, balanceDueKRW: 150000, balancePaidKRW: 150000, balancePaidMethod: 'cash', updatedAt: 'now' });
    expect(Object.keys(saved)).not.toEqual(expect.arrayContaining(['status']));
    expect(alerts).toEqual([]);
  });

  it('그 사이 금액이 바뀐 예약은 옛 화면에서 덮지 않는다', async () => {
    const before = booking({ createdBy: 'admin', amountUSD: 30, balanceDueKRW: 150000, adminStatus: 'confirmed' });
    state.server['bookings/A'] = before;
    open();
    expect(screen.getByText('만나는 날 받을 잔금 150,000원')).toBeInTheDocument();
    press('금액 고치기');
    state.server['bookings/A'] = { ...before, balanceDueKRW: 160000 };
    press('금액 저장');
    await waitFor(() => expect(alerts).toHaveLength(1));
    expect(state.writes).toEqual([]);
    expect(screen.getByLabelText('먼저 받은 돈 (선택)')).toHaveValue('30'); // 적은 것은 지우지 않는다
  });

  it('금액 창을 열어 둔 사이 다른 기기에서 잔금 받음을 저장하면, 알리고 저장을 막는다. 다시 열면 그 기록 위에서 고친다', async () => {
    const before = booking({ createdBy: 'admin', amountUSD: 30, balanceDueKRW: 150000, balancePaidKRW: 0, adminStatus: 'confirmed' });
    state.server['bookings/A'] = before;
    open();
    press('금액 고치기');
    fireEvent.change(screen.getByLabelText('먼저 받은 돈 (선택)'), { target: { value: '35' } });
    state.server['bookings/A'] = { ...before, balancePaidKRW: 150000, balancePaidMethod: 'cash', balancePaidAtMs: 1_790_000_000_000, cashReceiptDone: false };
    act(() => state.send!(false)); // 화면은 저절로 새 값을 받는다
    expect(screen.getByRole('alert')).toHaveTextContent('다른 곳에서 금액이 바뀌었어요');
    expect(screen.getByRole('alert')).toHaveTextContent('현장에서 받은 잔금 150,000원');
    expect(screen.getByRole('button', { name: '금액 저장' })).toBeDisabled();
    fireEvent.submit(screen.getByLabelText('먼저 받은 돈 (선택)').closest('form')!);
    expect(screen.getByLabelText('먼저 받은 돈 (선택)')).toHaveValue('35');
    expect(state.writes).toEqual([]);
    press('지금 값으로 다시 열기');
    expect(screen.getByLabelText('먼저 받은 돈 (선택)')).toHaveValue('30');
    expect(screen.getByLabelText('잔금은 지금')).toHaveValue('cash');
    fireEvent.click(screen.getByLabelText('잔금 현금영수증 끊었어요'));
    press('금액 저장');
    await waitFor(() => expect(state.writes).toHaveLength(1));
    expect(state.writes[0][2]).toMatchObject({ amountUSD: 30, balancePaidKRW: 150000, balancePaidMethod: 'cash', balancePaidAtMs: 1_790_000_000_000, cashReceiptDone: true });
    expect(alerts).toEqual([]);
  });

  it('영수증을 체크한 뒤 잔금을 올리면 체크가 지워지고 왜인지 말한다', async () => {
    state.server['bookings/A'] = booking({ createdBy: 'admin', amountUSD: 30, balanceDueKRW: 270000, balancePaidKRW: 270000, balancePaidMethod: 'cash', balancePaidAtMs: 1_790_000_000_000, cashReceiptDone: true, adminStatus: 'confirmed' });
    open();
    press('금액 고치기');
    expect(screen.getByLabelText('잔금 현금영수증 끊었어요')).toBeChecked();
    fireEvent.change(screen.getByLabelText('만나는 날 받을 잔금 (원, 선택)'), { target: { value: '400000' } });
    expect(screen.getByLabelText('잔금 현금영수증 끊었어요')).not.toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('체크를 지웠어요');
    press('금액 저장');
    await waitFor(() => expect(state.writes).toHaveLength(1));
    expect(state.writes[0][2]).toMatchObject({ balancePaidKRW: 400000, cashReceiptDone: false, balancePaidAtMs: 1_790_000_000_000 });
  });

  it('폰 자판이 올라오면 알림과 저장 단추가 자판 위로 올라간다', () => {
    const view = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
    vi.stubGlobal('visualViewport', view);
    state.server['bookings/A'] = booking({ createdBy: 'admin', amountUSD: 30, balanceDueKRW: 0, adminStatus: 'confirmed' });
    open();
    press('금액 고치기');
    const bar = screen.getByRole('button', { name: '금액 저장' }).parentElement!.parentElement!;
    expect(bar).toHaveStyle({ bottom: '0px' });
    act(() => { view.height = window.innerHeight - 300; view.dispatchEvent(new Event('resize')); });
    expect(bar).toHaveStyle({ bottom: '300px' });
    act(() => { view.height = window.innerHeight; view.dispatchEvent(new Event('resize')); });
    expect(bar).toHaveStyle({ bottom: '0px' });
  });

  it('금액 창을 열어 둔 사이 기사만 바뀌었으면 금액은 저장된다', async () => {
    const before = booking({ createdBy: 'admin', amountUSD: 30, balanceDueKRW: 0, adminStatus: 'confirmed' });
    state.server['bookings/A'] = before;
    open();
    press('금액 고치기');
    state.server['bookings/A'] = { ...before, driverName: '가짜 기사', driverChatId: 7 };
    act(() => state.send!(false));
    fireEvent.change(screen.getByLabelText('먼저 받은 돈 (선택)'), { target: { value: '35' } });
    press('금액 저장');
    await waitFor(() => expect(state.writes).toEqual([['update', 'bookings/A', expect.objectContaining({ amountUSD: 35 })]]));
    expect(alerts).toEqual([]);
  });

  it('사이트 예약, 견적 예약, 취소한 예약에는 금액 고치기가 없다', () => {
    state.server['bookings/A'] = booking({ amountUSD: 120 });
    state.server['bookings/B'] = booking({ createdBy: 'admin', quoteId: 'Q-가짜', amountUSD: 30, balanceDueKRW: 150000 });
    state.server['bookings/C'] = booking({ createdBy: 'admin', amountUSD: 30, balanceDueKRW: 0, adminStatus: 'cancelled' });
    open();
    expect(screen.queryByRole('button', { name: /금액 (적기|고치기)/ })).toBeNull();
    expect(screen.getByText('금액은 견적과 보증금 화면에서 고쳐요.')).toBeInTheDocument();
    expect(screen.getByText('받은 돈 $120.00')).toBeInTheDocument();
  });

  it('손님 이메일을 적으면 어디서 온 예약인지 꼭 고르게 하고, 메일만 보내는 칸(guestEmail)에 둔다. 안 적으면 칸도 없다', async () => {
    const add = async (email: string) => {
      open();
      press('예약 추가');
      const form = (await screen.findByLabelText('내리는 곳')).closest('form')!;
      const [tour, name] = form.querySelectorAll('input[type=text]');
      fireEvent.change(tour, { target: { value: '가짜 투어' } }); fireEvent.change(name, { target: { value: '가짜 손님' } });
      expect(screen.queryByLabelText('어디서 온 예약')).toBeNull();
      if (email) {
        fireEvent.change(screen.getByLabelText('손님 이메일 (선택)'), { target: { value: email } });
        expect(screen.getByLabelText('어디서 온 예약')).toBeRequired();
        expect(screen.getByLabelText('어디서 온 예약')).toHaveValue('');
        fireEvent.change(screen.getByLabelText('어디서 온 예약'), { target: { value: 'klook' } });
      }
      const before = state.writes.length;
      fireEvent.submit(form);
      await waitFor(() => expect(state.writes.length).toBe(before + 1));
      cleanup();
      return state.writes[before][2] as Data;
    };
    expect(await add('Guest@Example.com')).toMatchObject({ guestEmail: 'guest@example.com', salesChannel: 'klook', userEmail: '' });
    const plain = await add('');
    expect(Object.keys(plain)).toEqual(['bookingRef', 'orderID', 'createdBy', 'tourDate', 'payerName', 'userEmail', 'paxCount', 'productType', 'status', 'adminStatus', 'pickupLocation', 'vehicleType', 'driver', 'memo', 'tourDuration', 'extraCharge', 'requireCarSeat', 'requirePicket', 'amountUSD', 'createdAt']);
  });

  it('같은 날 같은 손님의 예약 둘은 시간과 장소로 가려지고, 지울 때도 그것을 묻는다. 전화번호는 끝자리만 보인다', async () => {
    const twin = (pickupTime: string) => booking({ createdBy: 'admin', pickupLocation: '가짜호텔', dropoffLocation: 'Gangneung', customerPhone: '+1 202 555 0100', pickupTime });
    state.server['bookings/A'] = twin('08:30');
    state.server['bookings/B'] = twin('18:30');
    const asked: string[] = [];
    vi.stubGlobal('confirm', (text: string) => { asked.push(text); return true; });
    open();
    expect(screen.getByText('08:30')).toBeInTheDocument();
    expect(screen.getByText('18:30')).toBeInTheDocument();
    expect(screen.getAllByText('가짜호텔 → Gangneung')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('555');
    fireEvent.click(screen.getAllByRole('button', { name: '일정 삭제' })[1]);
    await waitFor(() => expect(state.writes).toHaveLength(1));
    const evening = asked[0].includes('18:30');
    expect(asked[0]).toContain(`픽업 시간: ${evening ? '18:30' : '08:30'}\n타는 곳: 가짜호텔\n내리는 곳: Gangneung\n전화번호: 끝자리 0100`);
    expect(asked[0]).not.toContain('555');
    expect(state.writes[0]).toEqual(['delete', evening ? 'bookings/B' : 'bookings/A']);
  });

  it.each([['pickupTime', '18:30'], ['dropoffLocation', 'Sokcho'], ['customerPhone', '+1 202 555 0199']])('그 사이 %s 칸이 바뀐 예약도 옛 화면에서 지워지지 않는다', async (key, value) => {
    const before = booking({ pickupTime: '08:30', dropoffLocation: 'Gangneung', customerPhone: '+1 202 555 0100' });
    state.server['bookings/A'] = before;
    open();
    state.server['bookings/A'] = { ...before, [key]: value };
    press('일정 삭제');
    await waitFor(() => expect(alerts).toHaveLength(1));
    expect(state.writes).toEqual([]);
  });
});
