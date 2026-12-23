// @vitest-environment jsdom
/**
 * 같은 예약을 다섯 곳(운영센터, 배차 알림, 배차 시간표, 캘린더, 정산)과 매출 집계, 아침 요약에 그대로 넣어 같은 말을 하는지 본다.
 * 화면마다 따로 판단하던 때에는 한 곳을 고치면 다른 곳에서 같은 문제가 다시 나왔다.
 * 새 상태나 새 화면을 넣을 때는 이 표에 줄이나 칸을 더한다.
 */
import React from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { BOOKING_WORK, bookingState, refundAnswerFields } from '../../api/_shared/booking-state.js';

void React;

type Raw = Record<string, unknown>;
const state = vi.hoisted(() => ({ booking: {} as Record<string, unknown>, drivers: [] as [string, Record<string, unknown>][] }));
const docsOf = (name: string): [string, Raw][] => (name === 'bookings' ? [['BOOKING', state.booking]] : name === 'drivers' ? state.drivers : []);
const snapOf = (rows: [string, Raw][]) => {
  const docs = rows.map(([id, data]) => ({ id, data: () => data }));
  return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false }, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
};

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false, error: null }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  // 날짜 조건은 Firestore 처럼 건다. 어떤 날짜를 읽는지도 화면마다 달랐던 것 가운데 하나다.
  type Filter = [string, string, unknown];
  const matches = (data: Raw, filters: Filter[]) => filters.every(([field, op, value]) => field === '__name__'
    || (op === 'in' ? (value as unknown[]).includes(data[field]) : op === '>=' ? String(data[field]) >= String(value) : op === '<=' ? String(data[field]) <= String(value) : String(data[field]) < String(value)));
  const read = (q: { name: string; filters?: Filter[] }) => snapOf(docsOf(q.name).filter(([, data]) => matches(data, q.filters || [])));
  return {
    collection: (_db: unknown, name: string) => ({ name }), where: (...filter: Filter) => filter,
    query: (c: { name: string }, ...filters: Filter[]) => ({ ...c, filters }),
    onSnapshot: (q: { name: string }, _options: unknown, ok: (s: unknown) => void) => { ok(read(q)); return () => undefined; },
    getDocs: async (q: { name: string }) => read(q),
    doc: () => ({}), addDoc: vi.fn(), setDoc: vi.fn(), runTransaction: vi.fn(), deleteDoc: vi.fn(), deleteField: vi.fn(), serverTimestamp: vi.fn(),
  };
});
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: vi.fn(), notifyOperatorLong: vi.fn() }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => {
      const filters: [string, string, string][] = [];
      const q = {
        where: (...filter: [string, string, string]) => { filters.push(filter); return q; },
        get: async () => snapOf(docsOf(name).filter(([, data]) => filters.every(([field, op, value]) => {
          const have = String(data[field]);
          return op === '==' ? have === value : op === '>=' ? have >= value : have <= value;
        }))),
      };
      return q;
    },
  }),
}));

const { aggregateAdminSales } = await import('../../api/_shared/adminSalesAggregate.js');
const { buildTodayTrips } = await import('../../api/_crons/morning-briefing.js');
const { normalizeReservation, summarizeOps } = await import('../../api/_shared/adminAiOpsAggregate.js');
const { default: reminder } = await import('../../api/_crons/dispatch-reminder.js');
const { default: DispatchTimeline } = await import('@/components/admin/DispatchTimeline');
const { default: ProfitSettlement } = await import('@/components/admin/ProfitSettlement');
const { default: AdminCalendar } = await import('@/pages/AdminCalendar');

const NOON = '2026-12-23T12:00:00+09:00';
const at = (text: string) => ({ toMillis: () => Date.parse(text) });
const CONFIRMED = { status: 'CONFIRMED', tourDate: '2026-12-23', productType: 'charter_day', pickupTime: '14:00', bookerName: '홍시험', paxCount: 2, amountUSD: 100, amountKRW: 150000 };
const LATE = { productType: 'airport_incheon', pickupTime: '15:00', dispatchedAt: at('2026-12-23T17:40:00+09:00') };
const SENT = { driver: '가기사', driverChatId: 1, dispatchStatus: 'sent' };

type Work = '' | keyof typeof BOOKING_WORK;
const PART_FAILED = { ...CONFIRMED, ...SENT, dispatchStatus: 'accepted', status: 'REFUND_FAILED', refundStatus: 'FAILED', refundedKRW: 30000, refundFailedAt: at('2026-12-21T00:00:00Z') };
const PART_DONE = { ...CONFIRMED, ...SENT, dispatchStatus: 'accepted', status: 'PARTIALLY_REFUNDED', refundStatus: 'PENDING', refundID: 'A', refundedUSDTotal: 20, refundedKRWTotal: 30000, refundEvents: { X: {} } };
interface Case { name: string; raw: Raw; now?: string; work: Work; sale: boolean; revenue?: string; drivers?: [string, Raw][] }
const DRIVERS: [string, Raw][] = [['1', { name: '가기사', vehicle: '스타리아' }], ['2', { name: '나기사', vehicle: '카니발' }]];

const CASES: Case[] = [
  // 상태를 읽는 법
  { name: '확정인데 기사가 없음', raw: CONFIRMED, work: 'no_driver', sale: true },
  { name: '소문자 confirmed (직접 넣은 예약)', raw: { ...CONFIRMED, status: 'confirmed', createdBy: 'admin' }, work: 'no_driver', sale: true },
  { name: '상태가 비었지만 결제 번호가 있음', raw: { ...CONFIRMED, status: undefined, captureID: 'CAP' }, work: 'no_driver', sale: true },
  { name: '직접 적은 상품 이름', raw: { ...CONFIRMED, status: 'confirmed', createdBy: 'admin', productType: 'DMZ 프라이빗 투어' }, work: 'no_driver', sale: true },
  { name: '차가 없는 상품 (AI 플래너)', raw: { ...CONFIRMED, productType: 'ai_planner_3d' }, work: '', sale: true },
  { name: '입금 전', raw: { ...CONFIRMED, status: 'PENDING', adminStatus: 'confirmed' }, work: '', sale: false },
  { name: '상태도 결제 기록도 없음', raw: { ...CONFIRMED, status: undefined, adminStatus: 'confirmed' }, work: '', sale: false },
  { name: '입금 대기인데 확정 시각이 남음', raw: { ...CONFIRMED, status: undefined, paymentStatus: 'awaiting_verification', confirmedAt: at('2026-12-01T00:00:00Z') }, work: 'payment_check', sale: false },
  { name: '환불 기록과 확정 시각이 함께 남음', raw: { ...CONFIRMED, status: undefined, refundStatus: 'PENDING', confirmedAt: at('2026-12-01T00:00:00Z') }, work: 'refund_check', sale: false },
  { name: '환불 결과를 모름', raw: { ...CONFIRMED, status: 'REFUND_UNKNOWN' }, work: 'refund_check', sale: true },
  { name: '달력에서만 취소', raw: { ...CONFIRMED, adminStatus: 'cancelled' }, work: 'cancel_check', sale: true },
  { name: '실제로 취소됨', raw: { ...CONFIRMED, status: 'CANCELED', adminStatus: 'confirmed' }, work: '', sale: false },
  { name: '일부만 환불하고 여행은 그대로', raw: { ...CONFIRMED, status: 'PARTIALLY_REFUNDED', captureID: 'CAP', refundedUSDTotal: 20, refundedKRWTotal: 30000 }, work: 'no_driver', sale: true, revenue: '120,000원' },
  { name: '취소하면서 일부만 돌려줌', raw: { ...CONFIRMED, status: 'PARTIALLY_REFUNDED', captureID: 'CAP', canceledAt: at('2026-12-20T00:00:00Z'), refundedUSDTotal: 50 }, work: '', sale: false },
  { name: '결제 화면의 [환불하기]로 일부만 돌려줌 (상태는 REFUNDED 로 적힌다)', raw: { ...CONFIRMED, status: 'REFUNDED', captureID: 'CAP', refundedKRW: 30000, refundStatus: 'COMPLETED', refundID: 'R' }, work: 'no_driver', sale: true, revenue: '120,000원' },
  { name: '[환불하기]로 일부만 돌려주고 달력에서 취소', raw: { ...CONFIRMED, status: 'REFUNDED', captureID: 'CAP', refundedKRW: 30000, adminStatus: 'cancelled' }, work: 'cancel_check', sale: true, revenue: '120,000원' },
  { name: '[환불하기]로 모두 돌려줌', raw: { ...CONFIRMED, status: 'REFUNDED', captureID: 'CAP', refundedKRW: 150000 }, work: '', sale: false },
  { name: '취소는 끝났는데 환불이 실패함', raw: { ...CONFIRMED, status: 'CANCELED', canceledAt: at('2026-12-20T00:00:00Z'), refundStatus: 'FAILED' }, work: 'refund_check', sale: false },
  { name: '취소는 끝났는데 환불이 진행 중', raw: { ...CONFIRMED, status: 'CANCELED', canceledAt: at('2026-12-20T00:00:00Z'), refundStatus: 'PENDING' }, work: 'refund_check', sale: false },
  { name: '취소 뒤 환불이 실패함 (웹훅이 적는 꼴)', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'accepted', status: 'REFUND_FAILED', refundStatus: 'FAILED', canceledAt: at('2026-12-20T00:00:00Z'), refundFailedAt: at('2026-12-21T00:00:00Z'), driverCancelToldAt: at('2026-12-20T01:00:00Z') }, work: 'refund_check', sale: false },
  { name: '취소하고 환불도 끝남', raw: { ...CONFIRMED, status: 'CANCELED', canceledAt: at('2026-12-20T00:00:00Z'), refundStatus: 'COMPLETED' }, work: '', sale: false },
  { name: '15만 원 중 14만 7천 원을 돌려주고 여행은 그대로', raw: { ...CONFIRMED, status: 'REFUNDED', captureID: 'CAP', refundedKRW: 147000 }, work: 'no_driver', sale: true, revenue: '3,000원' },
  { name: '일부 환불이라고 적혔지만 합계는 전액', raw: { ...CONFIRMED, status: 'PARTIALLY_REFUNDED', captureID: 'CAP', refundedUSDTotal: 100, refundedKRWTotal: 143000 }, work: '', sale: false },
  { name: '전액인지 일부인지 알 수 없는 환불', raw: { ...CONFIRMED, status: 'REFUNDED', captureID: 'CAP', refundedUSDTotal: 99.5, refundedKRWTotal: 149250 }, work: 'refund_check', sale: false },
  { name: '취소 기록 없이 전액 환불이 실패함 (요청 금액이 남음)', raw: { ...CONFIRMED, status: 'REFUND_FAILED', refundStatus: 'FAILED', refundedKRW: 150000, refundFailedAt: at('2026-12-21T00:00:00Z') }, work: 'refund_check', sale: true },
  { name: '금액이 애매한 환불 뒤에 환불이 실패함', raw: { ...CONFIRMED, status: 'REFUND_FAILED', refundStatus: 'FAILED', refundedUSDTotal: 99.5, refundedKRWTotal: 149250, refundFailedAt: at('2026-12-21T00:00:00Z') }, work: 'refund_check', sale: true, revenue: '750원' },
  { name: '전액 환불을 요청만 하고 아직 끝나지 않음', raw: { ...CONFIRMED, status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R', refundedKRW: 150000 }, work: 'refund_check', sale: false },
  { name: '일부 환불을 요청만 하고 아직 끝나지 않음', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'accepted', status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R', refundedKRW: 30000 }, work: 'refund_check', sale: true },
  { name: '앞 환불을 확인한 뒤 다음 환불이 진행 중', raw: { ...PART_DONE, ...refundAnswerFields(PART_DONE, { money: 'done' }), refundID: 'B' }, work: 'refund_check', sale: true, revenue: '120,000원' },
  { name: '일부 환불이 실패한 뒤 [여행은 그대로]', raw: { ...PART_FAILED, ...refundAnswerFields(PART_FAILED, { trip: 'on' }) }, work: 'refund_check', sale: true },
  { name: '일부 환불이 실패한 뒤 다시 돌려준 것을 확인함', raw: { ...PART_FAILED, ...refundAnswerFields(PART_FAILED, { money: 'done' }) }, work: '', sale: true, revenue: '120,000원' },
  { name: '직접 넣은 예약을 달력에서 취소', raw: { ...CONFIRMED, status: 'confirmed', createdBy: 'admin', adminStatus: 'cancelled' }, work: '', sale: false },
  // 배차가 어디까지 갔는지
  { name: '기사가 수락함', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'accepted', dispatchedDriverId: 1 }, work: '', sale: true },
  { name: '보낸 지 5분', raw: { ...CONFIRMED, ...SENT, dispatchedAt: at('2026-12-23T11:55:00+09:00') }, work: '', sale: true },
  { name: '보낸 지 11분, 답이 없음', raw: { ...CONFIRMED, ...SENT, dispatchedAt: at('2026-12-23T11:49:00+09:00') }, work: 'no_answer', sale: true },
  { name: '못 보냄', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'send_failed' }, work: 'send_failed', sale: true },
  { name: '기사가 거절함', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected' }, work: 'rejected', sale: true },
  { name: '옛 기록: 기사를 바꿔 다시 보냈는데 앞 기사의 수락이 남음', raw: { ...CONFIRMED, driver: '나기사', driverChatId: 2, dispatchedBy: 'admin', dispatchStatus: 'accepted', dispatchedDriverId: 1, acceptedAt: at('2026-12-22T09:00:00+09:00'), dispatchedAt: at('2026-12-22T10:00:00+09:00') }, work: 'no_answer', sale: true },
  { name: '같은 기사에게 다시 보냈는데 앞의 수락이 남음', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'accepted', dispatchedDriverId: 1, acceptedAt: at('2026-12-22T09:00:00+09:00'), dispatchedAt: at('2026-12-22T10:00:00+09:00') }, work: 'no_answer', sale: true },
  { name: '수락하고 30초 뒤 같은 기사에게 다시 보냄', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'accepted', dispatchedDriverId: 1, acceptedAt: at('2026-12-23T09:00:00+09:00'), dispatchedAt: at('2026-12-23T09:00:30+09:00') }, work: 'no_answer', sale: true },
  // 끝난 운행과 자정
  { name: '마지막 날을 모르는 밤 여행의 자정 직후, 달력에서만 취소', raw: { ...CONFIRMED, captureID: 'CAP', productType: 'charter_multiday', pickupTime: '18:00', tourDuration: 9, adminStatus: 'cancelled' }, now: '2026-12-24T01:00:00+09:00', work: 'cancel_check', sale: true },
  { name: '마지막 날을 모르는 밤 여행의 자정 직후, 기사가 없음', raw: { ...CONFIRMED, captureID: 'CAP', productType: 'charter_multiday', pickupTime: '18:00', tourDuration: 9 }, now: '2026-12-24T01:00:00+09:00', work: 'no_driver', sale: true },
  { name: '마지막 날을 모르는 여행의 셋째 날, 달력에서만 취소', raw: { ...CONFIRMED, ...SENT, captureID: 'CAP', productType: 'charter_multiday', dispatchStatus: 'accepted', dispatchedDriverId: 1, adminStatus: 'cancelled' }, now: '2026-12-25T10:00:00+09:00', work: 'cancel_check', sale: true },
  { name: '픽업 시각이 없는 어제 공항 예약, 오늘 새벽에 기사가 없음', raw: { ...CONFIRMED, productType: 'airport_incheon', pickupTime: undefined }, now: '2026-12-24T02:00:00+09:00', work: 'no_driver', sale: true },
  { name: '끝나기 5분 전에 새로 보낸 배차에 답이 없음', raw: { ...CONFIRMED, ...SENT, productType: 'airport_incheon', pickupTime: '09:00', dispatchedAt: at('2026-12-23T10:55:00+09:00') }, now: '2026-12-23T11:10:00+09:00', work: 'no_answer', sale: true },
  { name: '사흘 차터의 둘째 날', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected', productType: 'charter_multiday', tourEndDate: '2026-12-25' }, now: '2026-12-24T07:00:00+09:00', work: 'rejected', sale: true },
  { name: '홈페이지에서 결제한 여러 날 차터의 첫날 (마지막 날이 예약에 없다)', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected', captureID: 'CAP', productType: 'charter_multiday' }, work: 'rejected', sale: true },
  { name: '마지막 날을 모르는 여행의 첫날 저녁, 기사가 정해지지 않음', raw: { ...CONFIRMED, captureID: 'CAP', productType: 'charter_custom_estimate', pickupTime: '08:00' }, now: '2026-12-23T18:00:00+09:00', work: 'end_check', sale: true },
  { name: '마지막 날을 모르는 여행의 둘째 날, 기사가 정해지지 않음', raw: { ...CONFIRMED, captureID: 'CAP', productType: 'charter_custom_estimate' }, now: '2026-12-24T07:00:00+09:00', work: 'end_check', sale: true },
  { name: '마지막 날을 모르는 여행의 둘째 날, 기사가 수락함', raw: { ...CONFIRMED, ...SENT, captureID: 'CAP', productType: 'charter_multiday', dispatchStatus: 'accepted', dispatchedDriverId: 1 }, now: '2026-12-24T07:00:00+09:00', work: '', sale: true },
  { name: '마지막 날을 모르는 여행을 운행종료로 바꿈', raw: { ...CONFIRMED, captureID: 'CAP', productType: 'charter_multiday', adminStatus: 'completed' }, now: '2026-12-24T07:00:00+09:00', work: '', sale: true },
  // 어림한 끝(17시)이 지난 뒤 17시 40분에 새 기사를 부름
  { name: '끝날 때가 지난 뒤 새로 보낸 배차를 거절함', raw: { ...CONFIRMED, ...SENT, ...LATE, dispatchStatus: 'rejected' }, now: '2026-12-23T18:00:00+09:00', work: 'rejected', sale: true },
  { name: '끝날 때가 지난 뒤 새로 보낸 배차에 답이 없음', raw: { ...CONFIRMED, ...SENT, ...LATE }, now: '2026-12-23T18:00:00+09:00', work: 'no_answer', sale: true },
  { name: '끝날 때가 지난 뒤 새로 보낸 배차, 그 운행도 끝난 뒤', raw: { ...CONFIRMED, ...SENT, ...LATE }, now: '2026-12-23T20:00:00+09:00', work: '', sale: true },
  { name: '일찍 끝난 시각을 적음, 거절 기록이 남음', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected', pickupTime: '08:00', actualEndAt: at('2026-12-23T11:00:00+09:00') }, work: '', sale: true },
  { name: '운행종료로 바꿈, 거절 기록이 남음', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected', adminStatus: 'completed' }, work: '', sale: true },
  { name: '오늘 운행이 끝난 저녁', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected', pickupTime: '08:00' }, now: '2026-12-23T18:00:00+09:00', work: '', sale: true },
  { name: '23시 30분 운행, 자정이 지난 새벽', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected', productType: 'airport_incheon', pickupTime: '23:30' }, now: '2026-12-24T00:20:00+09:00', work: 'rejected', sale: true },
  { name: '23시 30분 운행, 끝난 뒤', raw: { ...CONFIRMED, ...SENT, dispatchStatus: 'rejected', productType: 'airport_incheon', pickupTime: '23:30' }, now: '2026-12-24T01:40:00+09:00', work: '', sale: true },
];

const res = () => { const out = { body: {} as { found?: { work: string }[]; message?: string } }; return { out, status() { return this; }, json(body: never) { out.body = body; return this; }, end() { return this; } }; };
const renderAt = (node: React.ReactElement, path = '/') => render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>);

vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(NOON) });
afterEach(cleanup);
afterAll(() => { vi.useRealTimers(); });

describe('같은 예약은 다섯 곳에서 같게 읽힌다', () => {
  it.each(CASES)('$name → $work', async ({ raw, now = NOON, work, sale, revenue = '150,000원', drivers = DRIVERS }) => {
    vi.setSystemTime(Date.parse(now));
    state.booking = raw;
    state.drivers = drivers;
    const isDispatch = Boolean(work) && (work === 'end_check' || !work.endsWith('_check'));
    const note = work ? BOOKING_WORK[work].note : '';

    // 판정
    expect(bookingState(raw)).toMatchObject({ work, dispatchWork: isDispatch ? work : '' });

    // 1. 운영센터
    const item = normalizeReservation('bookings', 'BOOKING', raw);
    expect([item.actionRequired, item.actionRequired ? item.nextAction : '']).toEqual([Boolean(work), work ? BOOKING_WORK[work].action : '']);
    if (!work) expect(['unknown', 'rejected', 'failed', 'no_answer']).not.toContain(bookingState(raw).ended ? item.dispatchStatus : '');

    // 2. 아침저녁 배차 알림
    const answer = res();
    await reminder({ method: 'GET', query: { dryRun: '1' }, headers: {} } as never, answer as never);
    expect((answer.out.body.found || []).map((one) => one.work)).toEqual(isDispatch ? [work] : []);
    if (isDispatch) expect(answer.out.body.message).toContain(note);
    const leftEarlier = (isDispatch || work === 'cancel_check') && now.slice(0, 10) > String(raw.tourDate);
    if (isDispatch) expect(/오늘 출발/.test(answer.out.body.message || '')).toBe(!leftEarlier && work !== 'end_check');
    if (leftEarlier && isDispatch) expect(answer.out.body.message).toMatch(/여행 중 \(이미 출발\)[\s\S]*12\/23 출발/);

    // 3. 배차 시간표
    const timeline = renderAt(<DispatchTimeline />);
    await waitFor(() => expect(timeline.container.querySelector('.animate-spin')).toBeNull());
    await screen.findByText('가기사');
    const box = screen.queryByRole('region', { name: '따로 확인할 예약' });
    if (work) expect(within(box as HTMLElement).getByText(new RegExp(note))).toBeInTheDocument();
    else for (const { note: other } of Object.values(BOOKING_WORK)) expect(box?.textContent || '').not.toContain(other);
    const bar = screen.queryByRole('button', { pressed: false });
    if (bar && isDispatch) expect(bar.className).not.toContain('bg-emerald'); // 초록은 배차가 끝난 예약뿐이다
    cleanup();

    // 4. 예약 캘린더
    if (leftEarlier) { // 먼저 떠난 여행의 문제도 오늘 칸에서 보인다
      renderAt(<AdminCalendar />, `/admin/calendar?date=${now.slice(0, 10)}`);
      expect(await screen.findByText('총 1건')).toBeInTheDocument();
      expect(screen.getByText('12월 23일에 떠난 여행')).toBeInTheDocument();
      cleanup();
    }
    renderAt(<AdminCalendar />, '/admin/calendar?date=2026-12-23');
    const contact = (await screen.findByText('총 1건')).closest('.fixed') as HTMLElement;
    const text = contact.textContent || '';
    if (work === 'no_driver' || work === 'end_check') expect(text).toContain('기사 미배정');
    else if (isDispatch) await waitFor(() => expect(contact.textContent).toMatch(/\((보내지 못함|거절함|응답 없음)\)/));
    else if (work) expect(text).toContain(note);
    else expect(text).not.toMatch(/확인 필요|보내지 못함|거절함|응답 없음|기사 미배정/);
    expect(Boolean(within(contact).queryByRole('button', { name: /^배차 (입력|수정)$/ }))).toBe(bookingState(raw).canDispatch);
    cleanup();

    // 5. 정산과 회계 엑셀
    const settlement = renderAt(<ProfitSettlement />);
    await waitFor(() => expect(screen.getByText('총 매출').nextElementSibling).toHaveTextContent(sale ? revenue : /^0원$/));
    expect(settlement.container.querySelectorAll('tbody tr')).toHaveLength(sale ? 1 : 0);

    // 6. 매출 화면과 운영센터의 오늘 건수, 아침 요약
    const sales = aggregateAdminSales([{ id: 'PAY', ...raw, _createdAtMs: Date.parse(now) }], { now: new Date(Date.parse(now) + 9 * 3600_000), days: 7 });
    expect(sales.kpi.today.count).toBe(sale ? 1 : 0);
    const live = bookingState(raw).status !== 'cancelled' || bookingState(raw).check === 'calendar';
    const { summary } = summarizeOps({ reservations: [item], inboxItems: [], paymentReviews: [], decisions: [], automation: [], sourceFailures: [] });
    expect(summary.todayReservations).toBe(live && (now.slice(0, 10) === raw.tourDate || (Boolean(work) && !bookingState(raw).ended)) ? 1 : 0);
    if (!live) expect(['canceled', 'refunded']).toContain(item.reservationStatus);
    if (work === 'refund_check') expect(item.paymentStatus).toBe('refund_check');
    expect(buildTodayTrips([{ id: 'PAY', ...raw }] as never)).toHaveLength(live && bookingState(raw).needsCar ? 1 : 0);
  });

  it('마지막 날을 모르는 여행도 떠나기 전에는 떠나는 날에만 보인다', async () => {
    vi.setSystemTime(Date.parse(NOON));
    state.booking = { ...CONFIRMED, captureID: 'CAP', productType: 'charter_custom_estimate', tourDate: '2026-12-24' };
    state.drivers = DRIVERS;
    for (const [date, count] of [['2026-12-24', '총 1건'], ['2026-12-25', '총 0건']]) {
      renderAt(<AdminCalendar />, `/admin/calendar?date=${date}`);
      expect(await screen.findByText(count)).toBeInTheDocument();
      cleanup();
    }
  });
});
