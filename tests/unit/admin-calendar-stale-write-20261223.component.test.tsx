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
    const shown = Object.entries(state.server).filter(([path]) => path.startsWith(`${q.name}/`))
      .map(([path, data]) => ({ id: path.split('/')[1], data: () => ({ ...data }) as Data }));
    const send = (offline: boolean) => ok({ empty: shown.length === 0, forEach: (fn: (d: unknown) => void) => shown.forEach(fn), metadata: { fromCache: offline } });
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
