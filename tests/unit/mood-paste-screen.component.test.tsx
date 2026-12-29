// @vitest-environment jsdom
/**
 * MOOD "일정 붙여넣기" 화면 — 돈이 어긋나던 자리와, 현황에 다녀오면 적은 것이 사라지던 것 (2026-12-29).
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const authFetchMock = vi.fn();
vi.mock('@/lib/authFetch', () => ({ authFetch: (...a: unknown[]) => authFetchMock(...a) }));
vi.mock('@/components/MoodRouteMap', () => ({ MoodRouteMap: () => <div /> }));

import { MoodAiBooking, type MoodPasteDraft } from '../../src/components/mood/MoodAiBooking';
import { TAP_REST } from '../../src/components/mood/moodCalm';
import { openMoodBookingAvailabilityFixture } from '../helpers/mood-booking-availability';

const OPEN = openMoodBookingAvailabilityFixture();
const at = (order: number, label: string, dayKey: string, timeHint: string, extra = {}) => ({
  order, label, address: `서울 ${label}로 ${order}`, lat: 37 + order / 100, lng: 127, action: 'via', matchedFromPlacebook: true, geocodeOk: true,
  date: dayKey, dayKey, timeHint, isAirport: false, ...extra,
});
const TWO_DAYS = {
  ok: true, serviceGuess: 'airport', hasAirport: true, airportCodeGuess: 'GMP', airportDirectionGuess: 'pickup', flights: [], leftoverTimes: [], cancelled: [],
  dates: ['2027-01-05', '2027-01-06'],
  days: [{ key: '2027-01-05', date: '2027-01-05', text: '1/5(화)', unclear: '' }, { key: '2027-01-06', date: '2027-01-06', text: '1/6(수)', unclear: '' }],
  stops: [
    at(1, '가', '2027-01-05', '09:00'), at(2, '나', '2027-01-05', '12:00'), at(3, '다', '2027-01-05', '18:00'),
    at(4, '김포공항', '2027-01-06', '08:00', { action: 'pickup', isAirport: true, airportCode: 'GMP' }), at(5, '라', '2027-01-06', ''),
  ],
};
let parsed: unknown = TWO_DAYS;
let bookReply: () => Promise<unknown>;

beforeEach(() => {
  TAP_REST.step = 0; TAP_REST.money = 0;
  parsed = TWO_DAYS;
  bookReply = async () => ({ status: 200, json: async () => ({ ok: true, data: { amountKRW: 360000, balanceKRW: 1 } }) });
  authFetchMock.mockReset();
  authFetchMock.mockImplementation(async (url: string) => {
    if (url.includes('mood-parse-schedule')) return { status: 200, json: async () => parsed };
    if (url.includes('mood-book')) return bookReply();
    return { status: 200, json: async () => ({ ok: true, data: { km: 20, durationMin: 30, tollKRW: 0, path: [[127, 37]], points: [] } }) };
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function keeper() {
  let draft: MoodPasteDraft | null = null;
  return { load: () => draft, save: (next: MoodPasteDraft | null) => { draft = next; } };
}
const show = (keep = keeper(), clientId = 'mood') => {
  const onViewStatus = vi.fn();
  return { keep, onViewStatus, ...render(<MoodAiBooking clientId={clientId} bookingAvailability={OPEN} onBooked={() => {}} onViewStatus={onViewStatus} keeper={keep} />) };
};
const paste = async (text = '지어낸 일정') => {
  fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
  await waitFor(() => expect(screen.getByText(/동선 \d+개/)).toBeTruthy());
};
const books = () => authFetchMock.mock.calls.filter((c) => String(c[0]).includes('mood-book')).map((c) => JSON.parse(c[1].body));
const asks = () => screen.queryByRole('group', { name: '예약 전에 확인할 것' })?.textContent || '';
const hours = () => (screen.getByRole('spinbutton', { name: '이용 시간' }) as HTMLInputElement).value;

describe('MOOD 일정 붙여넣기 화면', () => {
  it('날마다 서비스 추천과 이용 시간이 그날 것이다. 앞 날의 9시간이 남지 않는다', async () => {
    show();
    await paste();
    expect(screen.getByText(/매니저 9시간/)).toBeTruthy(); // 둘째 날이 공항이어도 첫날은 시간제
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    expect(screen.getByText(/김포공항 \(정액\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^차량/ }));
    expect(hours()).toBe('3');
    expect(screen.getByRole('group', { name: '예약 전에 확인할 것' }).textContent).toContain('끝나는 시각을 글에서 못 읽었어요');
    fireEvent.click(screen.getByRole('button', { name: '시간 증가' }));
    expect(screen.queryByRole('group', { name: '예약 전에 확인할 것' })).toBeNull(); // 사람이 정하면 다시 묻지 않는다
  });

  it('확인할 것이 있으면 확인을 눌러야 예약되고, 내용이 바뀌면 다시 묻는다', async () => {
    parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [{ key: '2026-12-30', date: '2026-12-30', text: '내일', unclear: 'relative' }], dates: ['2026-12-30'],
      stops: TWO_DAYS.stops.slice(0, 3).map((s) => ({ ...s, date: '2026-12-30', dayKey: '2026-12-30' })) };
    show();
    await paste();
    expect(screen.getByRole('group', { name: '예약 전에 확인할 것' }).textContent).toContain('"내일"을 12월 30일(수)로 봤어요.');
    const blocked = screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' });
    expect(blocked).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    expect(screen.getByRole('button', { name: '이대로 예약' })).toBeEnabled();
    fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: '2027-01-02' } });
    expect(screen.queryByRole('group', { name: '예약 전에 확인할 것' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0].date).toBe('2027-01-02');
  });

  it('현황에 다녀와도 적은 것과 고친 것이 남고, 다른 회사에서는 보이지 않는다', async () => {
    const first = show();
    await paste('1/5(화) 지어낸 일정');
    fireEvent.click(screen.getByRole('button', { name: '나 빼기' }));
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    first.unmount();

    const other = show(first.keep, 'another');
    expect((screen.getByLabelText('예약할 전체 일정') as HTMLTextAreaElement).value).toBe('');
    other.unmount();
  });

  it('현황에 다녀오면 이어서 예약할 수 있고, 끊긴 뒤 다시 눌러도 같은 예약 번호로 간다', async () => {
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    const first = show();
    await paste('1/5(화) 지어낸 일정');
    fireEvent.click(screen.getByRole('button', { name: '나 빼기' }));
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());
    first.unmount();

    bookReply = async () => ({ status: 200, json: async () => ({ ok: true, data: { amountKRW: 1, balanceKRW: 1 } }) });
    show(first.keep);
    expect((screen.getByLabelText('예약할 전체 일정') as HTMLTextAreaElement).value).toBe('1/5(화) 지어낸 일정');
    expect(screen.getByText(/동선 2개 \(01\/05\)/)).toBeTruthy();
    expect(hours()).toBe('8');
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    // 됐는지 모르므로 현황을 먼저 보라고 묻는다.
    expect(asks()).toContain('1월 5일(화) 예약은 보냈는데 답을 못 받았어요');
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(2));
    expect(books()[1]).toEqual(books()[0]);
  });

  it('첫날을 예약하면 다음 날짜로 이어지고, 다 끝나면 적은 것을 지운다', async () => {
    const { keep } = show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    const next = await screen.findByRole('button', { name: '다음 날짜로: 1월 6일(수)' });
    // 현황에 다녀온 뒤 같은 날짜를 또 누르려 하면 이미 예약했다고 알려 준다.
    const back = show(keep);
    expect(within(back.container).getByRole('group', { name: '예약 전에 확인할 것' }).textContent).toContain('이미 예약했어요');
    back.unmount();
    fireEvent.click(next);
    expect(screen.getByRole('button', { name: /01\/05 \(3곳\) 예약함/ })).toBeTruthy();
    expect(keep.load()?.bookedDays).toEqual(['2027-01-05']);
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(2));
    expect(books().map((b) => [b.date, b.serviceType, b.airportCode])).toEqual([['2027-01-05', 'manager', undefined], ['2027-01-06', 'airport', 'GMP']]);
    await screen.findByRole('button', { name: /현황 보기/ });
    expect(screen.queryByRole('button', { name: /다음 날짜로/ })).toBeNull();
    expect(keep.load()).toBeNull();
  });

  it('다른 지점을 찾으려고 적기만 해서는 예약 주소가 바뀌지 않는다', async () => {
    show();
    await paste();
    fireEvent.change(screen.getAllByPlaceholderText(/다른 지점으로 바꾸려면/)[0], { target: { value: '강남' } });
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0].origin).toBe('서울 가로 1');
  });

  it('시각이 뒤섞인 글은 단추 하나로 시각 순서가 되고 시간도 다시 잰다', async () => {
    parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [TWO_DAYS.days[0]], dates: ['2027-01-05'], stops: [TWO_DAYS.stops[2], TWO_DAYS.stops[0], TWO_DAYS.stops[1]].map((s, i) => ({ ...s, order: i + 1 })) };
    show();
    await paste();
    fireEvent.click(within(screen.getByRole('group', { name: '예약 전에 확인할 것' })).getByRole('button', { name: '시각 순서로 바꾸기' }));
    expect(screen.queryByRole('group', { name: '예약 전에 확인할 것' })).toBeNull();
    expect(hours()).toBe('9');
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect([books()[0].origin, ...books()[0].waypoints, books()[0].destination]).toEqual(['서울 가로 1', '서울 나로 2', '서울 다로 3']);
    expect(books()[0]).toMatchObject({ startTime: '09:00', durationHours: 9 });
  });

  it('첫날 답이 끊긴 뒤 둘째 날을 예약하고 돌아와도, 첫날은 같은 번호로 가서 두 번 잡히지 않는다', async () => {
    const ok = bookReply;
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    show();
    await paste();
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());

    bookReply = ok;
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    fireEvent.click(await screen.findByRole('button', { name: '다음 날짜로: 1월 5일(화)' }));
    expect(asks()).toContain('답을 못 받았어요');
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(3));
    const [first, second, again] = books();
    expect(again.date).toBe(first.date);
    expect(again.idempotencyKey).toBe(first.idempotencyKey);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
    await waitFor(() => expect(asks()).toBe(''));
  });

  it('글을 고친 뒤에는 다시 분석해야 예약된다. 현황에 다녀와도 앞 동선으로 예약되지 않는다', async () => {
    const first = show();
    await paste('1/5 앞 일정');
    fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: '1/6 새 일정' } });
    expect(screen.getByRole('button', { name: '글이 바뀌었어요. 다시 분석해 주세요' })).toBeDisabled();
    first.unmount();
    show(first.keep);
    expect(screen.getByRole('button', { name: '글이 바뀌었어요. 다시 분석해 주세요' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: '1/5 앞 일정' } });
    expect(screen.getByRole('button', { name: '이대로 예약' })).toBeEnabled();
  });

  it('같은 날짜를 다시 분석해도 이미 예약했다고 알리고, 확인한 뒤에는 정말 한 건 더 간다', async () => {
    parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [TWO_DAYS.days[0]], dates: ['2027-01-05'], stops: TWO_DAYS.stops.slice(0, 3) };
    const { keep } = show();
    await paste();
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    fireEvent.click(await screen.findByRole('button', { name: '같은 내용으로 한 건 더' }));
    expect(asks()).toBe(''); // 한 건 더라고 스스로 눌렀다
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(2));
    await screen.findByRole('button', { name: /현황 보기/ });
    expect(books()[1].idempotencyKey).not.toBe(books()[0].idempotencyKey);
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    await waitFor(() => expect(asks()).toContain('이미 예약했어요'));
    expect(keep.load()?.bookedDates).toEqual(['2027-01-05']);
  });

  it('첫 장소를 빼면 출발 시각과 이용 시간도 남은 장소 것이 된다', async () => {
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '가 빼기' }));
    expect(hours()).toBe('6');
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0]).toMatchObject({ startTime: '12:00', durationHours: 6 });
  });

  it('밤 12시 출발은 적힌 날의 다음 날 0시로 잡고 날짜를 묻는다', async () => {
    parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [TWO_DAYS.days[0]], dates: ['2027-01-05'],
      stops: [at(1, '가', '2027-01-05', '00:00', { nextDay: true }), at(2, '나', '2027-01-05', '03:00', { nextDay: true })] };
    show();
    await paste();
    expect(asks()).toContain('1월 6일(수) 오전 12:00로 봤어요');
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '이대로 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0]).toMatchObject({ date: '2027-01-06', startTime: '00:00', durationHours: 3 });
  });

  it('AI 답이 잘렸으면 확인을 받는다', async () => {
    parsed = { ...TWO_DAYS, truncated: true };
    show();
    await paste();
    expect(asks()).toContain('뒤쪽 일정이 빠졌을 수 있어요');
  });
});
