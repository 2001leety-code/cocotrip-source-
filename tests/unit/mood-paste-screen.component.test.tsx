// @vitest-environment jsdom
/**
 * MOOD "일정 붙여넣기" 화면 — 돈이 어긋나던 자리와, 현황에 다녀오면 적은 것이 사라지던 것 (2026-12-29).
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const authFetchMock = vi.fn();
vi.mock('@/lib/authFetch', () => ({ authFetch: (...a: unknown[]) => authFetchMock(...a) }));
vi.mock('@/components/MoodRouteMap', () => ({ MoodRouteMap: () => <div /> }));

import { MoodAiBooking, type MoodPasteDraft } from '../../src/components/mood/MoodAiBooking';
import type { MoodBooking } from '../../src/components/mood/moodPortalData';
import { TAP_REST } from '../../src/components/mood/moodCalm';
import { openMoodBookingAvailabilityFixture } from '../helpers/mood-booking-availability';
import { missingEndpoints } from '../../api/_shared/mood-schedule-shapes.js';
import { pasteCandidates } from '../../src/components/mood/moodPasteCandidates';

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

// 창을 닫은 뒤 뒤로 가기 칸을 치우는 일(sheetBack)이 잠깐 뒤에 돈다. 그 전에 시험이 끝나면 없는 화면을 만져 오류로 남는다.
afterAll(async () => { await new Promise((resolve) => { setTimeout(resolve, 1_200); }); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-29T09:00:00+09:00'));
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
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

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

describe('붙여넣은 일정으로 기존 예약 바꾸기', () => {
  const [origin, via, destination] = TWO_DAYS.stops;
  const existing: MoodBooking = {
    id: 'first', date: origin.date, startTime: '08:30', status: 'confirmed',
    durationHours: 9, amountKRW: 360000, serviceType: 'manager', createdAt: 0, createdByEmail: '',
    breakdown: { origin: origin.address, waypoints: [via.address], destination: destination.address },
  };
  const second = { ...existing, id: 'second', clientId: 'mood', startTime: '14:00' };
  const view = (bookings: MoodBooking[], truncated = false, keep = keeper(), onBooked = vi.fn()) => (
    <MoodAiBooking clientId="mood" bookingAvailability={OPEN} onBooked={onBooked} keeper={keep}
      bookings={bookings} truncated={truncated} balanceKRW={1000000} isAdmin />
  );
  const button = (name: string) => screen.getByRole('button', { name });
  const change = () => button('이 예약을 바꾸기');
  const separate = () => button('따로 한 건 더');
  const review = () => button('예약 내용 확인');
  const changes = () => authFetchMock.mock.calls.filter(([url]) => url === '/api/mood-change').map(([, init]) => JSON.parse(init.body));
  const apply = () => {
    fireEvent.click(button('이 일정 화면에 적용'));
    fireEvent.change(screen.getByLabelText(/변경 이유/), { target: { value: '출발 시각 조정' } });
  };

  it.each(['닫기', '전체 일정 붙여넣기'])('다시 읽는 중 %s로 닫으면 늦은 미리보기가 저장을 막지 않는다', async (close) => {
    render(view([existing]));
    await paste();
    fireEvent.click(change());
    apply();
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(button('전체 일정 붙여넣기'));
    fireEvent.change(dialog.getByLabelText('카카오톡 전체 일정'), { target: { value: '물결관에서 레몬샵까지 가요' } });
    let finish!: () => void;
    authFetchMock.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ ok: true, json: async () => TWO_DAYS });
    }));
    fireEvent.click(button('미리보기 만들기'));
    expect(button('일정 읽는 중…')).toBeDisabled();
    const panel = document.getElementById('mood-schedule-paste-panel')!;
    fireEvent.click((close === '닫기' ? within(panel) : dialog).getByRole('button', { name: close }));
    await act(async () => { finish(); });
    expect(dialog.queryByLabelText('카카오톡 전체 일정')).toBeNull();
    expect(button('금액 변동 없이 변경 저장')).toBeEnabled();
    expect(changes()).toHaveLength(0);
  });

  it('확인할 것은 하루에 한 번 함께 누르고 다음 날에 다시 확인한다', async () => {
    parsed = { ...TWO_DAYS, stops: TWO_DAYS.stops.map(s => ({
      ...s, roundTrip: true, unconfirmedPeople: ['솔별'], noDropWord: true,
    })) };
    show();
    await paste();
    expect(asks()).toContain("마지막에 내려 주는 곳이 '다'");
    expect(asks().match(/솔별/g)).toHaveLength(1);
    expect(asks()).not.toContain('마지막 장소');
    expect(button('위의 확인할 것부터 봐 주세요')).toBeDisabled();
    fireEvent.click(button('모두 확인했어요'));
    expect(review()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    expect(asks()).toContain("마지막에 내려 주는 곳이 '라'");
    expect(button('위의 확인할 것부터 봐 주세요')).toBeDisabled();
    fireEvent.click(button('모두 확인했어요'));
    expect(review()).toBeEnabled();
  });

  it('선택 전에는 잠기고, 따로 잡을 때만 마지막 확인 뒤 한 번 예약한다', async () => {
    render(view([existing]));
    await paste();
    expect(review()).toBeDisabled();
    expect(separate()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/달라진 것/)).toHaveTextContent('출발 시각');
    fireEvent.click(separate());
    fireEvent.click(review());
    expect(books()).toHaveLength(0);
    fireEvent.click(button('글과 같아요, 예약'));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0].date).toBe(origin.date);
    expect(changes()).toHaveLength(0);
  });

  it.each([true, false])('다음 날에는 서버가 번호를 준 예약만 제외한다 (번호 있음 %s)', async (hasId) => {
    if (hasId) bookReply = async () => ({ status: 200, json: async () => ({
      ok: true, data: { bookingId: existing.id, amountKRW: 360000, balanceKRW: 1 },
    }) });
    const nextDate = TWO_DAYS.dates[1];
    parsed = {
      ...TWO_DAYS, serviceGuess: 'manager', hasAirport: false,
      stops: [origin, via, destination,
        { ...origin, order: 4, date: nextDate, dayKey: nextDate },
        { ...via, order: 5, date: nextDate, dayKey: nextDate },
        at(6, '라', nextDate, '18:00')],
    };
    const { rerender, unmount } = render(view([]));
    await paste();
    fireEvent.click(review());
    fireEvent.click(button('글과 같아요, 예약'));
    await screen.findByRole('button', { name: /다음 날짜로/ });
    expect(books()[0].date).toBe(origin.date);
    rerender(view([{ ...existing, startTime: origin.timeHint }]));
    fireEvent.click(button('다음 날짜로: 1월 6일(수)'));
    if (hasId) {
      expect(screen.queryByRole('button', { name: '이 예약을 바꾸기' })).toBeNull();
      expect(review()).toBeEnabled();
      const waiting = { status: 'awaiting_mood' } as MoodBooking['bookingChangeApproval'];
      rerender(view([{ ...existing, startTime: origin.timeHint, bookingChangeApproval: waiting }]));
      expect(change()).toBeDisabled();
      for (const update of [{ date: nextDate }, { revision: 1 }]) {
        rerender(view([{ ...existing, startTime: origin.timeHint, ...update }]));
        expect(change()).toBeEnabled();
      }
      rerender(view([existing, second]));
      expect(screen.getByText(/오후 2:00 ·/)).toBeTruthy();
    }
    expect(change()).toBeEnabled();
    expect(review()).toBeDisabled();
    unmount();

    render(view([existing]));
    await paste();
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    expect(change()).toBeEnabled();
    expect(review()).toBeDisabled();
  });

  it('마지막 확인 중 새 예약이 들어오면 닫고, 목록 복원·날짜 왕복·같은 글 재분석 때도 다시 묻는다', async () => {
    const { rerender } = render(view([existing]));
    await paste();
    fireEvent.click(separate());
    fireEvent.click(review());
    expect(button('글과 같아요, 예약')).toBeEnabled();
    rerender(view([existing, second]));
    expect(screen.queryByText('글과 같아요, 예약')).toBeNull();
    expect(review()).toBeDisabled();
    rerender(view([existing]));
    expect(review()).toBeDisabled();
    fireEvent.click(separate());
    const date = screen.getByLabelText('날짜');
    fireEvent.change(date, { target: { value: '2027-01-06' } });
    expect(review()).toBeDisabled();
    fireEvent.change(date, { target: { value: origin.date } });
    expect(review()).toBeDisabled();
    fireEvent.click(separate());
    fireEvent.click(button('일정 분석'));
    await screen.findByRole('button', { name: '일정 분석' });
    expect(review()).toBeDisabled();
    expect(books()).toHaveLength(0);
  });

  it('두 후보 중 고른 예약에만 미리보기를 적용한다. 실패해도 남고 저장되면 다음 날을 연다', async () => {
    const refresh = vi.fn();
    const keep = keeper();
    render(view([existing, second], true, keep, refresh));
    await paste();
    expect(screen.getByText(/오래된 예약은 못 봤어요/)).toBeTruthy();
    const choices = screen.getAllByRole('button', { name: '이 예약을 바꾸기' });
    expect(choices).toHaveLength(2);
    fireEvent.click(choices[1]);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('적용 전 미리보기')).toBeTruthy();
    expect(dialog.getByText(/서울 가로 1/, { selector: 'pre' })).toHaveTextContent('12:00');
    expect(dialog.getByLabelText('시작 시각')).toHaveValue('14:00');
    fireEvent.change(dialog.getByLabelText('예약 메모'), { target: { value: '주차 확인' } });
    fireEvent.change(dialog.getByLabelText(/변경 이유/), { target: { value: '출발 시각 조정' } });
    expect(button('미리본 일정을 먼저 적용해 주세요')).toBeDisabled();
    expect(dialog.queryByText('전체 일정 붙여넣기')).toBeNull();
    expect(changes()).toHaveLength(0);
    apply();
    expect(dialog.getByLabelText('시작 시각')).toHaveValue('09:00');
    authFetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false }) });
    fireEvent.click(button('금액 변동 없이 변경 저장'));
    await screen.findByRole('button', { name: '금액 변동 없이 변경 저장' });
    expect(keep.load()?.bookedDays).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
    authFetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, data: { bookingId: second.id } }) });
    fireEvent.click(button('금액 변동 없이 변경 저장'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(changes()[1]).toMatchObject({ action: 'confirm', bookingId: second.id, booking: { date: origin.date, startTime: '09:00' } });
    expect(keep.load()).toMatchObject({ activeDay: TWO_DAYS.dates[1], bookedDays: [origin.date] });
    expect(keep.load()?.handledBookings).toEqual([{ id: second.id, date: origin.date, revision: 1 }]);
    expect(authFetchMock.mock.calls.filter(([url]) => url === '/api/mood-parse-schedule')).toHaveLength(1);
    expect(books()).toHaveLength(0);
  });

  it('동선이 달라지면 서버 미리보기만으로 끝내지 않고 같은 견적으로 MOOD 확인을 요청한다', async () => {
    const keep = keeper();
    render(view([{ ...existing, breakdown: { ...existing.breakdown, destination: '별빛' } }], false, keep));
    await paste();
    expect(screen.getByText(/달라진 것/)).toHaveTextContent('마지막 장소');
    fireEvent.click(change());
    apply();
    const quoteId = 'b'.repeat(64);
    authFetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, data: {
      quoteId, currency: 'KRW', expectedRevision: 0, expiresAt: Date.now() + 15 * 60000,
      oldAmountKRW: 360000, amountKRW: 370000, adjustmentKRW: 10000, balanceKRW: 990000, breakdown: {},
    } }) });
    fireEvent.click(button('변경 내용과 금액 미리보기'));
    const propose = await screen.findByRole('button', { name: /MOOD 확인 요청/ });
    expect(keep.load()?.bookedDays).toEqual([]);
    expect(changes()[0]).toMatchObject({ action: 'preview', booking: { destination: destination.address } });
    authFetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, data: { bookingId: existing.id, status: 'awaiting_mood' } }) });
    fireEvent.click(propose);
    await screen.findByText(/MOOD 승인 대기 중/);
    expect(changes()[1]).toMatchObject({ action: 'propose', quoteId });
    expect(keep.load()).toMatchObject({ activeDay: TWO_DAYS.dates[1], bookedDates: [], bookedDays: [] });
    expect(keep.load()?.handledBookings).toEqual([]);
    expect(screen.getByRole('button', { name: /01\/05/ })).toHaveTextContent('변경 요청함');
    await paste();
    await waitFor(() => expect(change()).toBeDisabled());
    expect(books()).toHaveLength(0);
  });

  it('변경 요청 직후 목록이 새 객체여도 같은 번호는 날짜와 동선을 보기 전에 잠근다', () => {
    const find = (booking: MoodBooking) => pasteCandidates([booking], 'mood', '2027-01-09', ['여울관', '물빛관'], Date.now(), [existing]);
    expect(find({ ...existing })).toMatchObject([{ locked: 'MOOD 변경 승인을 기다리고 있어요.' }]);
    expect(find({ ...existing, id: 'other' })).toEqual([]);
    expect(find({ ...existing, revision: 1 })).toEqual([]);
  });

  it('여덟 곳을 일곱 곳으로 잘라 변경하지 않는다', async () => {
    parsed = { ...TWO_DAYS, days: TWO_DAYS.days.slice(0, 1), stops: Array.from({ length: 8 }, (_, i) => at(i + 1, '하늘샵', origin.date, '11:00')) };
    render(view([existing]));
    await paste();
    expect(change()).toBeDisabled();
    expect(screen.getByText(/8곳이라 변경 창에 옮길 수 없어요/)).toBeTruthy();
    expect(books()).toHaveLength(0);
    expect(changes()).toHaveLength(0);
  });

  it('닫으면 그날의 수정과 미완료 상태가 남고 사람과 메모가 옮겨지지 않음을 알린다', async () => {
    parsed = { ...TWO_DAYS, source: ['10:30 하늘샵'], stops: [{ ...origin, people: ['이사님'], action: 'pickup' }, ...TWO_DAYS.stops.slice(1)] };
    const keep = keeper();
    render(view([existing], false, keep));
    await paste();
    fireEvent.change(screen.getByLabelText('예약 메모'), { target: { value: '주차 확인' } });
    fireEvent.click(change());
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/사람은 옮겨지지/)).toHaveTextContent('이사님');
    expect(dialog.getByText(/메모는 옮겨지지/)).toHaveTextContent('주차 확인');
    expect(dialog.getByText(/동선에 없는 줄/)).toHaveTextContent('10:30 하늘샵');
    fireEvent.click(dialog.getByRole('button', { name: '닫기' }));
    expect(keep.load()).toMatchObject({ activeDay: origin.date, bookedDays: [] });
    expect(screen.getByLabelText('예약 메모')).toHaveValue('주차 확인');
    expect(review()).toBeDisabled();
    expect(books()).toHaveLength(0);
    expect(changes()).toHaveLength(0);
  });

  it('승인 대기 중인 제안 날짜나 제안 동선이 맞으면 이유를 보이고 잠근다', async () => {
    const pending = (date: string, end: string) => ({
      ...existing, date: '2027-01-09', breakdown: {},
      bookingChangeApproval: { status: 'awaiting_mood', proposedBooking: {
        date, startTime: '10:00', origin: origin.address, destination: end, waypoints: [],
      } } as MoodBooking['bookingChangeApproval'],
    });
    const { rerender } = render(view([pending(origin.date, '푸른관')]));
    await paste();
    expect(change()).toBeDisabled();
    expect(screen.getByText(/변경 요청 ·/)).toHaveTextContent('푸른관');
    rerender(view([pending('2027-01-10', via.address)]));
    expect(change()).toBeDisabled();
    expect(screen.getByText(/MOOD 변경 승인을/)).toBeTruthy();
    expect(review()).toBeDisabled();
  });

  it('다른 회사·시작한 예약·취소는 빼고, 변경 승인 대기 중에는 이유를 알리고 잠근다', async () => {
    const pending = { status: 'awaiting_mood' } as MoodBooking['bookingChangeApproval'];
    render(view([
      { ...existing, clientId: 'other' }, { ...existing, status: 'cancelled' },
      { ...existing, date: '2026-12-29', startTime: '09:00' },
      { ...second, bookingChangeApproval: pending },
    ]));
    await paste();
    expect(change()).toBeDisabled();
    expect(screen.getByText(/변경 승인을 기다리고/)).toBeTruthy();
    expect(review()).toBeDisabled();
  });

  it('날짜가 없으면 30일 안에 빈칸을 뺀 서로 다른 주소가 둘 이상 겹쳐야 한다. 오늘로 바꾸지 않는다', async () => {
    parsed = { ok: true, dates: [], missing: ['date'], stops: [origin, via, destination].map((s) => ({ ...s, date: null, dayKey: null })) };
    render(view([
      { ...existing, breakdown: { origin: origin.address, destination: origin.address } },
      { ...existing, id: 'far', date: '2027-01-29' },
      { ...second, breakdown: { origin: via.address.replace(/ /g, ''), destination: destination.address } },
    ]));
    await paste();
    fireEvent.click(change());
    expect(within(screen.getByRole('dialog')).getByText(/기존 예약대로/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toHaveTextContent('2027년 1월 5일');
    expect(books()).toHaveLength(0);
  });

  it('답이 끊긴 날 따로 한 건 더를 눌러도 같은 번호로 보내고 추가 차감으로 표시하지 않는다', async () => {
    const { rerender } = render(view([]));
    await paste();
    bookReply = async () => { throw new TypeError('offline'); };
    fireEvent.click(review());
    fireEvent.click(button('글과 같아요, 예약'));
    await waitFor(() => expect(asks()).toContain('답을 못 받았어요'));
    rerender(view([existing]));
    fireEvent.click(button('모두 확인했어요'));
    fireEvent.click(separate());
    expect(screen.getByText(/같은 요청 번호로/)).toBeTruthy();
    bookReply = async () => ({ status: 200, json: async () => ({ ok: true, data: { bookingId: existing.id } }) });
    fireEvent.click(review());
    fireEvent.click(button('글과 같아요, 예약'));
    await screen.findByText(/추가 예약이나 차감은 없어요/);
    expect(books()[1].idempotencyKey).toBe(books()[0].idempotencyKey);
  });

  it('답을 못 받았으면 현황 확인을 먼저 묻고 나서 후보를 보여 준다', async () => {
    const { rerender } = render(view([]));
    await paste();
    bookReply = async () => { throw new TypeError('offline'); };
    fireEvent.click(review());
    fireEvent.click(button('글과 같아요, 예약'));
    await waitFor(() => expect(asks()).toContain('답을 못 받았어요'));
    rerender(view([existing]));
    expect(screen.queryByText('이 예약을 바꾸기')).toBeNull();
    expect(screen.queryByText('따로 한 건 더')).toBeNull();
    fireEvent.click(button('모두 확인했어요'));
    expect(change()).toBeEnabled();
    expect(review()).toBeDisabled();
    expect(books()).toHaveLength(1);
  });
});

describe('배차 글을 모양으로 읽은 뒤', () => {
  const date = '2027-01-08';
  const trip = {
    ok: true, readBy: 'shape', serviceGuess: 'vehicle', dates: [date], missing: [], memos: ['당일 변동될 수 있음'],
    stops: [
      at(1, '하늘샵', date, '10:30', { action: 'pickup', people: ['하나', '이사님'] }),
      at(2, '새봄플라자', date, '11:00', { action: 'arrive', leaveTime: '14:00' }),
      at(3, '별빛', date, '', { action: 'dropoff', people: ['하나'] }),
      at(4, '은행나무', date, '', { action: 'dropoff' }),
    ],
  };
  const note = () => screen.getByLabelText('예약 메모') as HTMLTextAreaElement;
  const routes = () => authFetchMock.mock.calls.filter(([url]) => url.includes('mood-route'));
  const confirm = () => fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
  const analyzeAgain = async () => {
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    await screen.findByRole('button', { name: '일정 분석' });
  };

  it('괄호 안 승객을 확인하기 전에는 예약으로 넘어가지 않는다', async () => {
    parsed = { ...trip, stops: [
      at(1, '모란관', date, '09:00', { action: 'pickup', people: ['마루섬'], unconfirmedPeople: ['마루섬'] }),
      at(2, '한울관', date, '13:00', { action: 'dropoff', people: ['다래'], unconfirmedPeople: ['다래'] }),
    ] };
    show();
    await paste();
    expect(asks()).toContain("'마루섬'을 타는 사람 이름으로 읽었어요");
    expect(asks()).toContain("'다래'를 내리는 사람 이름으로 읽었어요");
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
    confirm();
    expect(screen.getByRole('button', { name: '예약 내용 확인' })).toBeEnabled();
  });

  it('하늘샵청담에 쓴 주소록 이름과 주소를 확인하기 전에는 예약으로 넘어갈 수 없다', async () => {
    parsed = { ...trip, stops: [
      at(1, '은행나무 서문', date, '11:30', { action: 'pickup' }),
      at(2, '하늘샵청담', date, '12:00', {
        address: '서울 강남구 가온로78길 14', searchGuessed: true, guessedPlaceName: '하늘샵',
      }),
      at(3, '새봄카페', date, '13:40', { leaveTime: '14:00' }),
      at(4, '은행나무 서문', date, '15:00', { action: 'dropoff' }),
    ] };
    show();
    await paste();
    expect(asks()).toContain('‘하늘샵청담’에 주소록의 ‘하늘샵’ 주소(서울 강남구 가온로78길 14)를 썼어요. 맞나요?');
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
    expect(books()).toHaveLength(0);
    confirm();
    expect(screen.getByRole('button', { name: '예약 내용 확인' })).toBeEnabled();
  });

  it('승객 없는 장소도 주소에 없는 문은 예약 메모에 한 줄로 보낸다', async () => {
    parsed = { ...trip, stops: [trip.stops[0], { ...trip.stops[1], label: '구름관 서문' }] };
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()[0].note.split('\n')).toContain('구름관 서문'));
  });

  it('같은 날짜라도 글을 바꾸면 앞서 직접 적은 메모를 지운다', async () => {
    parsed = { ...trip, stops: trip.stops.slice(0, 2) };
    show();
    await paste('구름관 출발');
    fireEvent.change(note(), { target: { value: '노을관 뒷문' } });
    await paste('모래관 출발');
    await waitFor(() => expect(note().value).not.toContain('노을관'));
  });

  it('AI가 시각 있는 픽업 한 곳을 읽으면 그 뒤에 하차지만 넣는다', async () => {
    const stops = [at(1, '노을관', date, '14:00', { action: 'pickup' })];
    const missing = missingEndpoints(stops, true);
    expect(missing).toEqual(['destination']);
    parsed = { ...trip, readBy: 'ai', stops, missing };
    const { keep } = show();
    await paste('1/8 오후 2시 노을관에서 픽업 부탁드려요');
    fireEvent.click(screen.getByRole('button', { name: /빠진 장소 추가/ }));
    expect(keep.load()?.stops.map(s => s.label)).toEqual(['노을관', '새 장소']);
    expect(screen.getByLabelText('시작 시각')).toHaveValue('14:00');
  });

  it('AI가 도착지만 읽으면 타는 곳을 묻고 맨 앞에 추가한다', async () => {
    parsed = { ...trip, readBy: 'ai', missing: ['origin', 'start'], stops: [trip.stops[1]] };
    const { keep } = show();
    await paste('1/8 새봄플라자 도착 부탁드려요');
    expect(asks()).toContain('타는 곳이 글에 없어요');
    fireEvent.click(screen.getByRole('button', { name: /빠진 장소 추가/ }));
    expect(keep.load()?.stops.map(s => s.label)).toEqual(['새 장소', '새봄플라자']);
    expect(asks()).not.toContain('타는 곳이 글에 없어요');
  });

  it('글에 없는 날짜와 하차를 묻고 새 장소로 이어진다', async () => {
    parsed = { ...trip, dates: [], missing: ['date', 'destination'], stops: [trip.stops[0]] };
    show();
    await paste();
    expect(asks()).toContain('날짜가 글에 없어요');
    expect(asks()).toContain('내리는 곳이 글에 없어요');
    fireEvent.click(screen.getByRole('button', { name: /새 장소/ }));
    expect(screen.getByText('새 장소')).toBeTruthy();
    expect(asks()).not.toContain('내리는 곳이 글에 없어요');
  });

  it('하차 구간만 더 재고 제안한 시간은 매번 확인한다. 부탁과 승하차를 나눠 보여 준다', async () => {
    parsed = trip;
    show();
    await paste();
    expect(note().value).toBe('10:30 하늘샵: 하나, 이사님 태움\n별빛: 하나 내림');
    await waitFor(() => expect(asks()).toContain('14:30쯤 끝나요'), { timeout: 3000 });
    expect(routes()).toHaveLength(2);
    const query = new URLSearchParams(routes()[1][0].split('?')[1]);
    expect(Object.fromEntries(query)).toEqual({
      origin: trip.stops[1].address, waypoints: trip.stops[2].address, destination: trip.stops[3].address,
    });
    expect(asks()).toContain('약 30분');
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
    confirm();
    fireEvent.click(screen.getByRole('button', { name: '시간 증가' }));
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
    confirm();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    expect(screen.getByText('하나, 이사님 태움')).toBeTruthy();
    expect(screen.getByText('하나 내림')).toBeTruthy();
    expect(screen.getByLabelText('말로 적은 부탁')).toHaveTextContent('당일 변동될 수 있음');
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()[0]).toMatchObject({ durationHours: 5, note: '10:30 하늘샵: 하나, 이사님 태움\n별빛: 하나 내림' }));
  });

  it('끝 시각을 올림해 이용 시간을 늘리되, 재분석해도 직접 적은 긴 시간과 메모를 지킨다', async () => {
    parsed = { ...trip, stops: trip.stops.map((s, i) => i === 1 ? { ...s, leaveTime: '14:10' } : s) };
    show();
    await paste();
    await waitFor(() => expect(hours()).toBe('5'), { timeout: 3000 });
    confirm();
    fireEvent.change(screen.getByLabelText('이용 시간'), { target: { value: '8' } });
    fireEvent.change(note(), { target: { value: '하나 010-0000-0000' } });
    expect(note().value.trim()).toBe('하나');
    await analyzeAgain();
    await waitFor(() => expect(asks()).toContain('14:40쯤 끝나요'), { timeout: 3000 });
    expect(hours()).toBe('8');
    expect(note().value.trim()).toBe('하나');
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
  });

  it('500자 안에서 고치거나 비운 메모는 재분석해도 그대로다', async () => {
    parsed = { ...trip, stops: trip.stops.slice(0, 2) };
    show();
    await paste();
    fireEvent.change(note(), { target: { value: '가'.repeat(501) } });
    expect(note().value).toHaveLength(500);
    fireEvent.change(note(), { target: { value: '' } });
    await analyzeAgain();
    expect(note().value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0].note).toBeUndefined();
  });

  it('첫 장소의 시작 시각을 옮겨도 행사 종료까지 필요한 시간을 묻는다', async () => {
    parsed = { ...trip, stops: [{ ...trip.stops[0], leaveTime: '14:00' }, trip.stops[2]] };
    show();
    await paste();
    authFetchMock.mockRejectedValue(new TypeError('offline'));
    fireEvent.change(screen.getByLabelText('이용 시간'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '08:00' } });
    await waitFor(() => expect(asks()).toContain('6시간이 필요한데 이용 시간은 5시간'), { timeout: 3000 });
  });

  it('직접 정한 시간보다 늦게 재출발하고 하차 길을 못 재면 다시 묻는다', async () => {
    parsed = trip;
    show();
    await paste();
    await waitFor(() => expect(asks()).toContain('14:30쯤 끝나요'), { timeout: 3000 });
    fireEvent.change(screen.getByLabelText('이용 시간'), { target: { value: '5' } });
    confirm();
    authFetchMock.mockRejectedValue(new TypeError('offline'));
    fireEvent.change(screen.getByLabelText('새봄플라자 재출발(픽업) 시각'), { target: { value: '17:00' } });
    await waitFor(() => expect(asks()).toContain('7시간이 필요한데 이용 시간은 5시간'), { timeout: 3000 });
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
  });

  it('하차 길을 못 재면 이용 시간이 같아도 시작을 옮길 때 다시 확인한다', async () => {
    parsed = { ...trip, stops: [
      at(1, '호두정원', date, '09:00', { action: 'pickup' }),
      at(2, '연꽃전당', date, '10:00', { action: 'arrive', leaveTime: '13:00' }),
      at(3, '호두정원', date, '', { action: 'dropoff' }),
    ] };
    const usual = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.includes('mood-route') && routes().length === 2) throw new TypeError('offline');
      return usual(url);
    });
    show();
    await paste();
    await waitFor(() => expect(asks()).toContain('끝나는 시각을 글에서 못 읽었어요'), { timeout: 3000 });
    expect(hours()).toBe('4');
    confirm();
    expect(screen.getByRole('button', { name: '예약 내용 확인' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '09:30' } });
    expect(hours()).toBe('4');
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
  });

  it('비운 시작 시각은 임시 저장을 다시 열어도 입력하기 전까지 비어 있다', async () => {
    parsed = { ...trip, stops: [at(1, '별담관', date, '09:00'), at(2, '산들관', date, '13:00')] };
    const { keep, unmount } = show();
    await paste();
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '' } });
    unmount();
    show(keep);
    expect(screen.getByLabelText('시작 시각')).toHaveValue('');
    expect(asks()).toContain('시작 시각을 입력해 주세요');
    expect(screen.getByRole('button', { name: '모두 확인했어요' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '09:30' } });
    expect(asks()).not.toContain('시작 시각을 입력해 주세요');
  });

  it('하차 경로 조회 실패 때 전체 경로의 시간은 쓰지 않고 끝 시각을 묻는다', async () => {
    parsed = trip;
    const usual = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.includes('mood-route') && routes().length === 2) throw new TypeError('offline');
      return usual(url);
    });
    show();
    await paste();
    await waitFor(() => expect(routes()).toHaveLength(2), { timeout: 3000 });
    expect(asks()).toContain('끝나는 시각을 글에서 못 읽었어요');
    expect(asks()).not.toContain('쯤 끝나요');
    expect(screen.getByText(/20km 반영/)).toBeTruthy();
    expect(books()).toHaveLength(0);
  });
});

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
    expect(screen.getByRole('button', { name: '예약 내용 확인' })).toBeEnabled();
    fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: '2027-01-02' } });
    expect(screen.queryByRole('group', { name: '예약 전에 확인할 것' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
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
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());
    first.unmount();

    bookReply = async () => ({ status: 200, json: async () => ({ ok: true, data: { amountKRW: 1, balanceKRW: 1 } }) });
    show(first.keep);
    expect((screen.getByLabelText('예약할 전체 일정') as HTMLTextAreaElement).value).toBe('1/5(화) 지어낸 일정');
    expect(screen.getByText(/동선 2개 \(01\/05\)/)).toBeTruthy();
    expect(hours()).toBe('8');
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    // 됐는지 모르므로 현황을 먼저 보라고 묻는다.
    expect(asks()).toContain('1월 5일(화) 오전 9:00, 8시간 예약은 보냈는데 답을 못 받았어요');
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()).toHaveLength(2));
    expect(books()[1]).toEqual(books()[0]);
  });

  it('첫날을 예약하면 다음 날짜로 이어지고, 다 끝나면 적은 것을 지운다', async () => {
    const { keep } = show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    const next = await screen.findByRole('button', { name: '다음 날짜로: 1월 6일(수)' });
    // 현황에 다녀온 뒤 같은 날짜를 또 누르려 하면 이미 예약했다고 알려 준다.
    const back = show(keep);
    expect(within(back.container).getByRole('group', { name: '예약 전에 확인할 것' }).textContent).toContain('이미 예약했어요');
    back.unmount();
    fireEvent.click(next);
    expect(screen.getByRole('button', { name: /01\/05 \(3곳\).*예약함/ })).toBeTruthy();
    expect(keep.load()?.bookedDays).toEqual(['2027-01-05']);
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()).toHaveLength(2));
    expect(books().map((b) => [b.date, b.serviceType, b.airportCode])).toEqual([['2027-01-05', 'manager', undefined], ['2027-01-06', 'airport', 'GMP']]);
    await screen.findByRole('button', { name: /현황 보기/ });
    expect(screen.queryByRole('button', { name: /다음 날짜로/ })).toBeNull();
    // 적은 것은 지우고, 어느 날짜를 예약했는지만 남긴다.
    expect(keep.load()).toMatchObject({ text: '', result: null, stops: [], bookedDates: ['2027-01-05', '2027-01-06'] });
  });

  it('다른 지점을 찾으려고 적기만 해서는 예약 주소가 바뀌지 않는다', async () => {
    show();
    await paste();
    fireEvent.change(screen.getAllByPlaceholderText(/다른 지점으로 바꾸려면/)[0], { target: { value: '강남' } });
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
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
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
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
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());

    bookReply = ok;
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    // 바로 옆 날이라 답을 못 받은 예약이 있다고 한 번 알린다.
    expect(asks()).toContain('1월 5일(화) 오전 9:00, 9시간 예약은 보냈는데 답을 못 받았어요');
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    fireEvent.click(await screen.findByRole('button', { name: '다음 날짜로: 1월 5일(화)' }));
    expect(asks()).toContain('답을 못 받았어요');
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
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
    expect(screen.getByRole('button', { name: '예약 내용 확인' })).toBeEnabled();
  });

  it('같은 날짜를 다시 분석해도 이미 예약했다고 알리고, 확인한 뒤에는 정말 한 건 더 간다', async () => {
    parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [TWO_DAYS.days[0]], dates: ['2027-01-05'], stops: TWO_DAYS.stops.slice(0, 3) };
    const { keep } = show();
    await paste();
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    fireEvent.click(await screen.findByRole('button', { name: '같은 내용으로 한 건 더' }));
    expect(asks()).toBe(''); // 한 건 더라고 스스로 눌렀다
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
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
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0]).toMatchObject({ startTime: '12:00', durationHours: 6 });
  });

  it('밤 12시 출발은 적힌 날의 다음 날 0시로 잡고 날짜를 묻는다', async () => {
    parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [TWO_DAYS.days[0]], dates: ['2027-01-05'],
      stops: [at(1, '가', '2027-01-05', '00:00', { nextDay: true }), at(2, '나', '2027-01-05', '03:00', { nextDay: true })] };
    show();
    await paste();
    expect(asks()).toContain('1월 5일(화)에서 1월 6일(수)로 넘어가는 밤, 오전 0:00 출발로 봤어요');
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()).toHaveLength(1));
    expect(books()[0]).toMatchObject({ date: '2027-01-06', startTime: '00:00', durationHours: 3 });
  });

  const oneDay = (stops: unknown[]) => { parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [TWO_DAYS.days[0]], dates: ['2027-01-05'], stops }; };
  const book = async (count: number) => {
    if (asks()) fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => expect(books()).toHaveLength(count));
    return books()[count - 1];
  };

  it('도착 시각을 손으로 적으면 이용 시간도 따라 늘어난다. 9시간 일을 3시간 값으로 보내지 않는다', async () => {
    oneDay([at(1, '가', '2027-01-05', '09:00'), at(2, '나', '2027-01-05', '')]);
    show();
    await paste();
    expect(hours()).toBe('3');
    expect(asks()).toContain('끝나는 시각을 글에서 못 읽었어요');
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '18:00' } });
    expect(hours()).toBe('9');
    expect(asks()).toBe('');
    expect(await book(1)).toMatchObject({ startTime: '09:00', durationHours: 9 });
  });

  it('밤에 떠나 새벽에 내리는 시각을 손으로 적어도 자정을 넘겨 센다', async () => {
    oneDay([at(1, '가', '2027-01-05', '22:00'), at(2, '나', '2027-01-05', '')]);
    show();
    await paste();
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '03:00' } });
    expect(hours()).toBe('5');
    expect(await book(1)).toMatchObject({ date: '2027-01-05', startTime: '22:00', durationHours: 5 });
  });

  it('출발 시각을 고치면 이용 시간도 바뀐다', async () => {
    show();
    await paste();
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '10:00' } });
    expect(hours()).toBe('8');
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '07:00' } });
    expect(hours()).toBe('11');
    expect(await book(1)).toMatchObject({ startTime: '07:00', durationHours: 11 });
  });

  it('마지막 곳이 픽업으로 읽혔어도 도착 시각을 적으면 그 시각까지 센다', async () => {
    oneDay([at(1, '가', '2027-01-05', '09:00'), at(2, '나', '2027-01-05', '12:00', { action: 'pickup' })]);
    show();
    await paste();
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '18:00' } });
    expect(hours()).toBe('9');
    expect(asks()).toBe('');
  });

  it('가운데 장소에서 기다리는 시간을 눌러도 앞뒤가 맞고, 끝나는 시각을 넘기면 묻는다', async () => {
    show();
    await paste();
    fireEvent.click(screen.getAllByRole('button', { name: '2시간 대기' })[0]);
    expect([hours(), asks()]).toEqual(['9', '']);
    fireEvent.change(screen.getByLabelText('나 재출발(픽업) 시각'), { target: { value: '19:00' } });
    expect(asks()).toContain('뒤죽박죽');
    expect(hours()).toBe('9'); // 묻는 동안 3시간으로 줄지 않는다
  });

  it('이용 시간을 스스로 줄인 뒤에 도착 시각을 늦추면, 시간은 그대로 두고 짧다고 묻는다', async () => {
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    expect([hours(), asks()]).toEqual(['8', '']);
    fireEvent.change(screen.getByLabelText('다 도착 시각'), { target: { value: '20:00' } });
    expect(hours()).toBe('8');
    expect(asks()).toContain('장소의 시각으로는 11시간인데 이용 시간은 8시간이에요');
  });

  it('첫날 시간을 줄여 예약했는데 답이 깨져도, 둘째 날을 예약하고 돌아오면 같은 번호로 간다', async () => {
    const ok = bookReply;
    bookReply = async () => ({ status: 200, json: async () => { throw new SyntaxError('cut'); } });
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    const first = await book(1);
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());
    bookReply = ok;
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    await book(2);
    fireEvent.click(await screen.findByRole('button', { name: '다음 날짜로: 1월 5일(화)' }));
    expect(hours()).toBe('8');
    expect(asks()).toContain('답을 못 받았어요');
    const again = await book(3);
    expect(again).toEqual(first);
  });

  it('장소를 빼면 비용 나눔이 다음 장소로 밀리지 않는다', async () => {
    show();
    await paste();
    const shares = () => screen.getAllByRole('spinbutton').map((e) => (e as HTMLInputElement)).filter((e) => e.getAttribute('aria-label') !== '이용 시간');
    const before = shares().length;
    fireEvent.change(shares()[1], { target: { value: '30' } });
    expect(shares().map((e) => e.value).filter((v) => v === '30')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '나 빼기' }));
    expect(shares().length).toBeLessThan(before);
    expect(shares().map((e) => e.value)).not.toContain('30');
  });

  it('분석을 기다리다 현황으로 나가면, 늦게 온 답이 새 화면의 글을 덮지 않는다', async () => {
    let answer: (v: unknown) => void = () => {};
    const usual = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation((url: string, ...rest: unknown[]) => (url.includes('mood-parse-schedule') ? new Promise((done) => { answer = done; }) : usual(url, ...rest)));
    const first = show();
    fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: '1/5 앞 일정' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    first.unmount();
    show(first.keep);
    fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: '1/6 새 일정' } });
    answer({ status: 200, json: async () => TWO_DAYS });
    await new Promise((done) => { setTimeout(done, 20); });
    expect((screen.getByLabelText('예약할 전체 일정') as HTMLTextAreaElement).value).toBe('1/6 새 일정');
    expect(screen.queryByText(/동선 \d+개/)).toBeNull();
    expect(first.keep.load()?.result || null).toBeNull();
  });

  it('예약하고 현황에 다녀와 같은 글을 다시 붙여넣어도 이미 예약했다고 알린다', async () => {
    oneDay(TWO_DAYS.stops.slice(0, 3));
    const first = show();
    await paste('1/5 일정');
    await book(1);
    await screen.findByRole('button', { name: /현황 보기/ });
    first.unmount();
    show(first.keep);
    expect((screen.getByLabelText('예약할 전체 일정') as HTMLTextAreaElement).value).toBe('');
    await paste('1/5 일정');
    expect(asks()).toContain('이미 예약했어요');
  });

  it('답을 못 받은 예약은 다른 날을 예약하고 나갔다 와도 같은 번호로 간다', async () => {
    const ok = bookReply;
    const day = (iso: string) => { parsed = { ...TWO_DAYS, serviceGuess: 'manager', dates: [iso], days: [{ key: iso, date: iso, text: iso, unclear: '' }], stops: TWO_DAYS.stops.slice(0, 3).map((s) => ({ ...s, date: iso, dayKey: iso })) }; };
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    day('2027-01-05');
    const first = show();
    await paste('1/5 일정');
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    const lost = await book(1);
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());
    bookReply = ok;
    day('2027-01-06');
    fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: '1/6 일정' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    await waitFor(() => expect(asks()).toContain('1월 5일(화)'));
    await book(2);
    await screen.findByRole('button', { name: /현황 보기/ });
    first.unmount();
    day('2027-01-05');
    show(first.keep);
    await paste('1/5 일정');
    expect(asks()).toContain('답을 못 받았어요');
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    expect((await book(3)).idempotencyKey).toBe(lost.idempotencyKey);
  });

  it('끝나는 시각이 따로 있는 마지막 곳은 도착을 고쳐도 끝나는 시각이 남고, 보인다', async () => {
    oneDay([at(1, '가', '2027-01-05', '10:00'), at(2, '나', '2027-01-05', '12:00', { leaveTime: '18:00' })]);
    show();
    await paste();
    expect(hours()).toBe('8');
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '12:30' } });
    expect([hours(), (screen.getByLabelText('나 끝나는 시각') as HTMLInputElement).value]).toEqual(['8', '18:00']);
    fireEvent.change(screen.getByLabelText('나 끝나는 시각'), { target: { value: '20:00' } });
    expect(hours()).toBe('10');
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '21:00' } });
    expect(hours()).toBe('11');
  });

  it('순서를 바꿔 첫 장소가 달라지면 출발 시각도 그 장소 것이 된다', async () => {
    oneDay([at(1, '가', '2027-01-05', ''), at(2, '나', '2027-01-05', '12:00'), at(3, '다', '2027-01-05', '16:00')]);
    show();
    await paste();
    expect(asks()).toContain('출발 시각이 글에 없어요');
    fireEvent.click(screen.getAllByRole('button', { name: /위로/ })[1]);
    expect(await book(1)).toMatchObject({ startTime: '12:00', durationHours: 4 });
  });

  it('밤 출발을 새벽 1시로 미루면 날짜도 다음 날로 넘어가고 묻는다', async () => {
    oneDay([at(1, '가', '2027-01-05', '22:00'), at(2, '나', '2027-01-05', '03:00', { nextDay: true })]);
    show();
    await paste();
    expect(hours()).toBe('5');
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '01:00' } });
    expect(asks()).toContain('1월 5일(화)에서 1월 6일(수)로 넘어가는 밤');
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '05:00' } });
    expect(await book(1)).toMatchObject({ date: '2027-01-06', startTime: '01:00', durationHours: 4 });
  });

  it('저녁에 떠나 아침에 닿는 시각을 손으로 적으면 다음 날로 세고 묻는다', async () => {
    oneDay([at(1, '가', '2027-01-05', '20:00'), at(2, '나', '2027-01-05', '')]);
    show();
    await paste();
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '06:30' } });
    expect(hours()).toBe('11');
    expect(asks()).toContain('다음 날 오전 6:30');
  });

  it('원문의 어느 날이 통째로 빠지면 알린다', async () => {
    parsed = { ...TWO_DAYS, leftoverDates: ['1/9'] };
    show();
    await paste();
    expect(asks()).toContain('글에 있는 날짜 1/9의 일정이 동선에 없어요');
  });

  it('마지막 촬영의 끝나는 시각을 새벽으로 고치면 자정을 넘겨 센다', async () => {
    oneDay([at(1, '가', '2027-01-05', '18:00'), at(2, '나', '2027-01-05', '20:00', { leaveTime: '23:00' })]);
    show();
    await paste();
    expect(hours()).toBe('5');
    fireEvent.change(screen.getByLabelText('나 끝나는 시각'), { target: { value: '01:00' } });
    expect([hours(), (screen.getByLabelText('나 끝나는 시각') as HTMLInputElement).value]).toEqual(['7', '01:00']);
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '21:00' } });
    expect(hours()).toBe('7');
  });

  it('시간을 줄여 보낸 예약의 답이 끊긴 뒤 같은 글을 다시 분석해도, 고친 시간과 번호가 그대로다', async () => {
    const ok = bookReply;
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    await waitFor(() => expect(screen.getByText(/20km 반영/)).toBeTruthy(), { timeout: 3000 });
    const first = await book(1);
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());
    bookReply = ok;
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    expect(screen.getByText(/고친 내용을 그대로 두었어요/)).toBeTruthy();
    expect(hours()).toBe('8');
    expect(await book(2)).toEqual(first);
  });

  it('다른 글을 분석하면 앞 글의 "예약함"이 따라오지 않는다', async () => {
    oneDay([at(1, '가', '2027-01-05', '00:00', { nextDay: true }), at(2, '나', '2027-01-05', '03:00', { nextDay: true })]);
    show();
    await paste('1/5 밤 12:00');
    expect(await book(1)).toMatchObject({ date: '2027-01-06' });
    await screen.findByRole('button', { name: /현황 보기/ });
    parsed = { ...TWO_DAYS, days: [{ key: '2027-01-04', date: '2027-01-04', text: '1/4', unclear: '' }, TWO_DAYS.days[0]], dates: ['2027-01-04', '2027-01-05'],
      stops: [at(1, '가', '2027-01-04', '09:00'), at(2, '나', '2027-01-04', '12:00'), at(3, '가', '2027-01-05', '09:00'), at(4, '나', '2027-01-05', '12:00')] };
    fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: '1/4, 1/5 낮 일정' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    await screen.findByRole('button', { name: /01\/04/ });
    expect(screen.queryByRole('button', { name: /예약함/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: '예약 내용 확인' })).toBeEnabled());
    await book(2);
    expect(await screen.findByRole('button', { name: '다음 날짜로: 1월 5일(화)' })).toBeTruthy();
  });

  it('끝을 모르는 일정에서 가운데 시각을 늦추면 이용 시간도 거기까지 늘고, 다시 묻는다', async () => {
    oneDay([at(1, '가', '2027-01-05', '09:00'), at(2, '나', '2027-01-05', '12:00'), at(3, '다', '2027-01-05', '')]);
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
    fireEvent.change(screen.getByLabelText('나 도착 시각'), { target: { value: '17:00' } });
    expect(hours()).toBe('8');
    expect(screen.getByRole('button', { name: '위의 확인할 것부터 봐 주세요' })).toBeDisabled();
  });

  it('예약하는 동안에는 다른 글을 분석할 수 없다', async () => {
    let done: (v: unknown) => void = () => {};
    bookReply = () => new Promise((ok) => { done = ok; });
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    expect(screen.getByRole('button', { name: '일정 분석' })).toBeDisabled();
    done({ status: 200, json: async () => ({ ok: true, data: { amountKRW: 1, balanceKRW: 1 } }) });
    await screen.findByRole('button', { name: '다음 날짜로: 1월 6일(수)' });
  });

  it('답을 못 받은 뒤 출발을 밤 12시 너머로 미뤄도 알림이 사라지지 않는다', async () => {
    oneDay([at(1, '가', '2027-01-05', '22:00'), at(2, '나', '2027-01-05', '03:00', { nextDay: true })]);
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    show();
    await paste();
    await book(1);
    await waitFor(() => expect(asks()).toContain('답을 못 받았어요'));
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '00:30' } });
    expect(asks()).toContain('1월 5일(화) 오후 10:00, 5시간 예약은 보냈는데 답을 못 받았어요');
  });

  it('"한 건 더"는 그 날짜에만 통한다', async () => {
    show();
    await paste();
    await book(1);
    fireEvent.click(await screen.findByRole('button', { name: '다음 날짜로: 1월 6일(수)' }));
    await book(2);
    fireEvent.click(await screen.findByRole('button', { name: '같은 내용으로 한 건 더' }));
    expect(asks()).toBe('');
    fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: '2027-01-05' } });
    expect(asks()).toContain('1월 5일(화)은 이미 예약했어요');
  });

  it('서버가 찾은 말(취소, 여러 날, 적힌 시간)을 그대로 보여 주고 묻는다', async () => {
    parsed = { ...TWO_DAYS, serviceGuess: 'manager', days: [TWO_DAYS.days[0]], dates: ['2027-01-05'], stops: [at(1, '가', '2027-01-05', '10:00'), at(2, '나', '2027-01-05', '11:00')],
      signals: [{ kind: 'hours', text: '총 8시간 이용', day: '2027-01-05', hours: 8 }, { kind: 'days', text: '1/5~7 매일', day: null }] };
    show();
    await paste();
    expect(asks()).toContain('글에는 "총 8시간 이용"인데 이용 시간은 3시간이에요');
    expect(asks()).toContain('"1/5~7 매일": 여러 날 이야기 같아요');
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: '시간 증가' }));
    expect(asks()).not.toContain('8시간 이용');
  });

  it('지난 날짜로 읽었으면 묻는다', async () => {
    parsed = { ...TWO_DAYS, days: [{ key: '2026-12-08', date: '2026-12-08', text: '12/8', unclear: '' }], dates: ['2026-12-08'], stops: TWO_DAYS.stops.slice(0, 3).map((s) => ({ ...s, date: '2026-12-08', dayKey: '2026-12-08' })) };
    show();
    await paste();
    expect(asks()).toContain('이미 지난 날이에요');
  });

  it('마지막 확인에 출발 시각, 시간, 들르는 곳, 값과 붙여넣은 글이 나란히 보이고, 거기서 눌러야만 예약된다', async () => {
    parsed = {
      ...TWO_DAYS, serviceGuess: 'manager', source: ['1/5', '09:00 가 픽업', '12:00 나', '15:00 마 픽업', '18:00 다 드랍', '1/6', '08:00 김포공항 픽업', '라'],
      days: [{ ...TWO_DAYS.days[0], lines: [0, 1, 2, 3, 4] }, { ...TWO_DAYS.days[1], lines: [5, 6, 7] }],
      stops: TWO_DAYS.stops.map((s, i) => ({ ...s, sourceLines: [[1], [2], [4], [6], [7]][i] })),
    };
    show();
    await paste();
    expect(screen.getByRole('button', { name: /01\/05/ }).textContent).toContain('01/05 (3곳) 오전 9:00 출발, 9시간');
    expect(screen.getByRole('button', { name: /01\/06/ }).textContent).toContain('김포공항 → 라');
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    const sheet = within(screen.getByRole('dialog', { name: '예약 전 마지막 확인' }));
    expect(sheet.getByRole('heading', { name: '오전 9:00 출발' })).toBeTruthy();
    expect(sheet.getByText('9시간, 오후 6:00까지')).toBeTruthy();
    expect(within(sheet.getByRole('region', { name: '이렇게 예약돼요' })).getAllByRole('listitem').map((li) => li.querySelector('strong')?.textContent)).toEqual(['가', '나', '다']);
    const source = within(sheet.getByRole('region', { name: '붙여넣은 글' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(source).toEqual(['1/5', '09:00 가 픽업1', '12:00 나2', '15:00 마 픽업예약에 없음', '18:00 다 드랍3']);
    expect(sheet.getByText('이번에는 1월 5일(화)만 예약돼요.')).toBeTruthy();
    expect(books()).toHaveLength(0);
    fireEvent.click(sheet.getByRole('button', { name: '고치러 가기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(books()).toHaveLength(0);
    // 앞 단추를 두 번 누른 손가락으로는 예약되지 않는다.
    TAP_REST.money = 1000;
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    expect(books()).toHaveLength(0);
  });

  it('거절된 9시간 번호보다 답을 못 받은 8시간 번호가 먼저다', async () => {
    show();
    await paste();
    bookReply = async () => ({ status: 400, json: async () => ({ ok: false, error: 'REJECTED' }) });
    const rejected = await book(1);
    await screen.findByRole('button', { name: '예약 내용 확인' });
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    const lost = await book(2);
    await screen.findByText(/현황에 예약이 있는지/);
    expect(lost.idempotencyKey).not.toBe(rejected.idempotencyKey);
    await paste('다른 일정');
    await screen.findByRole('button', { name: '일정 분석' });
    await paste();
    await screen.findByRole('button', { name: '일정 분석' });
    const retry = await book(3);
    expect(retry.durationHours).toBe(9);
    expect(retry.idempotencyKey).toBe(lost.idempotencyKey);
  });

  it('앞 번호가 이미 쓰였다면 날짜 단추와 다른 날의 확인 창에 예약함이 남는다', async () => {
    show();
    await paste();
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    await book(1);
    await screen.findByText(/현황에 예약이 있는지/);
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    bookReply = async () => ({ status: 409, json: async () => ({ ok: false, error: 'IDEMPOTENCY_CONFLICT' }) });
    await book(2);
    await screen.findByText(/이번 것은 예약되지 않았어요/);
    expect(screen.getByRole('button', { name: /01\/05.*예약함/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    expect(within(screen.getByRole('dialog')).getByText(/1월 5일.*예약함/)).toBeTruthy();
  });

  it('다른 글에서 앞 번호가 쓰였다고 해도 새 글에는 예약함을 붙이지 않는다', async () => {
    show();
    await paste();
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    await book(1);
    await screen.findByText(/현황에 예약이 있는지/);
    await paste('같은 날 다른 운행');
    await screen.findByRole('button', { name: '일정 분석' });
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    bookReply = async () => ({ status: 409, json: async () => ({ ok: false, error: 'IDEMPOTENCY_CONFLICT' }) });
    await book(2);
    await screen.findByText(/이번 것은 예약되지 않았어요/);
    expect(asks()).toContain('이미 예약했어요');
    expect(screen.queryByRole('button', { name: /예약함/ })).toBeNull();
  });

  it('다시 분석하는 동안에는 마지막 확인을 열 수 없고 결과가 와도 닫혀 있다', async () => {
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    let finish = () => {};
    parsed = new Promise((resolve) => { finish = () => resolve(TWO_DAYS); });
    const analyze = screen.getByRole('button', { name: '일정 분석' });
    const confirm = screen.getByRole('button', { name: '예약 내용 확인' });
    fireEvent.click(confirm);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(analyze);
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(screen.queryByRole('dialog')).toBeNull();
    finish();
    await screen.findByRole('button', { name: '일정 분석' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(books()).toHaveLength(0);
  });

  it('밤 12시를 글에 적힌 날로 고쳐 예약하면 다시 분석한 다음 날은 예약 전이다', async () => {
    const later = '2027-01-08';
    parsed = { ...TWO_DAYS, days: [TWO_DAYS.days[0], { key: later, date: later, text: '1/8', unclear: '' }],
      stops: [at(1, '가', '2027-01-05', '00:00', { nextDay: true }), at(2, '나', '2027-01-05', '03:00', { nextDay: true }),
        at(3, '다', later, '09:00'), at(4, '라', later, '18:00')] };
    show();
    await paste();
    fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: '2027-01-05' } });
    expect((await book(1)).date).toBe('2027-01-05');
    await screen.findByRole('button', { name: /01\/05.*예약함/ });
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    await screen.findByRole('button', { name: '일정 분석' });
    expect(asks()).not.toContain('이미 예약했어요');
    expect(screen.queryByRole('button', { name: /예약함/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /01\/08/ }));
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    expect(within(screen.getByRole('dialog')).getByText(/1월 6일.*아직 예약 전/)).toBeTruthy();
  });

  it('매일 일정에서 다른 날에만 들어간 픽업은 확인 중인 날에 예약에 없음으로 보인다', async () => {
    parsed = { ...TWO_DAYS, source: ['1/5~1/6 매일', '09:00 가 픽업', '10:00 나 픽업', '14:00 다 드랍'],
      days: TWO_DAYS.days.map((d) => ({ ...d, lines: [0, 1, 2, 3] })),
      stops: TWO_DAYS.dates.flatMap((d, i) => [at(1 + i * 3, '가', d, '09:00', { sourceLines: [1] }),
        ...(i ? [at(5, '나', d, '10:00', { sourceLines: [2] })] : []), at(3 + i * 3, '다', d, '14:00', { sourceLines: [3] })]) };
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    const lines = within(screen.getByRole('region', { name: '붙여넣은 글' })).getAllByRole('listitem');
    expect(lines[2].textContent).toContain('예약에 없음');
  });

  it('시간을 줄여 보낸 답이 끊기고, 다른 글을 예약한 뒤 처음 글을 다시 예약해도 같은 번호로 간다', async () => {
    const ok = bookReply;
    const day = (iso: string) => { parsed = { ...TWO_DAYS, serviceGuess: 'manager', dates: [iso], days: [{ key: iso, date: iso, text: iso, unclear: '' }], stops: TWO_DAYS.stops.slice(0, 3).map((s) => ({ ...s, date: iso, dayKey: iso })) }; };
    bookReply = async () => { throw new TypeError('Failed to fetch'); };
    day('2027-01-05');
    const first = show();
    await paste('1/5 일정');
    fireEvent.click(screen.getByRole('button', { name: '시간 감소' }));
    const lost = await book(1);
    expect(lost.durationHours).toBe(8);
    await waitFor(() => expect(screen.getByText(/현황에 예약이 있는지/)).toBeTruthy());
    bookReply = ok;
    day('2027-01-06');
    fireEvent.change(screen.getByLabelText('예약할 전체 일정'), { target: { value: '1/6 일정' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    await waitFor(() => expect(asks()).toContain('1월 5일(화)'));
    expect((await book(2)).idempotencyKey).not.toBe(lost.idempotencyKey);
    await screen.findByRole('button', { name: /현황 보기/ });
    first.unmount();
    day('2027-01-05');
    show(first.keep);
    await paste('1/5 일정');
    // 앞 예약이 실제로 잡혀 있었다면 서버는 내용이 다르다고 막는다.
    bookReply = async () => ({ status: 409, json: async () => ({ ok: false, error: 'IDEMPOTENCY_CONFLICT' }) });
    const again = await book(3);
    expect(again.durationHours).toBe(9);
    expect(again.idempotencyKey).toBe(lost.idempotencyKey);
    await waitFor(() => expect(screen.getByText('앞서 보낸 1월 5일(화) 오전 9:00, 8시간 예약이 이미 잡혀 있어요. 이번 것은 예약되지 않았어요. 현황에서 고쳐 주세요.')).toBeTruthy());
    expect(asks()).toContain('이미 예약했어요');
    // 그래도 정말 한 건 더 넣겠다면 새 번호로 간다.
    bookReply = ok;
    expect((await book(4)).idempotencyKey).not.toBe(lost.idempotencyKey);
  });

  it('6일 동선을 7일로 고쳐 예약한 뒤 같은 글을 다시 분석하면, 6일에 "예약함"이 남지 않는다', async () => {
    show();
    await paste();
    fireEvent.click(screen.getByRole('button', { name: /01\/06/ }));
    fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: '2027-01-07' } });
    expect((await book(1)).date).toBe('2027-01-07');
    await screen.findByRole('button', { name: /01\/06.*예약함/ });
    fireEvent.click(screen.getByRole('button', { name: '일정 분석' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /01\/06.*예약함/ })).toBeNull());
    await book(2);
    await screen.findByRole('button', { name: '다음 날짜로: 1월 6일(수)' });
  });

  it('마지막 촬영의 끝나는 시각을 지웠다가 다시 적을 수 있다', async () => {
    oneDay([at(1, '가', '2027-01-05', '18:00'), at(2, '나', '2027-01-05', '20:00', { leaveTime: '23:00' })]);
    show();
    await paste();
    expect(hours()).toBe('5');
    fireEvent.change(screen.getByLabelText('나 끝나는 시각'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('나 끝나는 시각'), { target: { value: '22:00' } });
    expect(hours()).toBe('4');
  });

  it('AI 답이 잘렸으면 확인을 받는다', async () => {
    parsed = { ...TWO_DAYS, truncated: true };
    show();
    await paste();
    expect(asks()).toContain('뒤쪽 일정이 빠졌을 수 있어요');
  });
});
