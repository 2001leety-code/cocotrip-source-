// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compareReservations, normalizeCsTicket, normalizeInquiry, normalizeReservation, sortWorkItems,
} from '../../api/_shared/adminAiOpsAggregate.js';
import { dispatchStamp } from '../../api/_shared/booking-state.js';
import { adminErrorText } from '@/lib/adminErrorText';

void React;

type Row = [string, Record<string, unknown>];
const state = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string; getIdToken: () => Promise<string> },
  rows: {} as Record<string, unknown>,
  signIn: null as unknown as () => Promise<void>,
  offline: false,
  resend: [] as (() => void)[],
  latest: {} as Record<string, unknown>,
  saved: vi.fn(),
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user, loading: false, error: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: () => state.signIn() }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko', t: {}, changeLanguage: vi.fn() }) }));
vi.mock('@/components/admin/RuntimeFlagsPanel', () => ({ RuntimeFlagsPanel: () => null }));
vi.mock('@/components/admin/PromoBannerPanel', () => ({ PromoBannerPanel: () => null }));
vi.mock('@/components/admin/InquiryResponsePanel', () => ({ default: () => null }));
vi.mock('firebase/firestore', () => {
  const snap = (rows: Row[]) => {
    const docs = rows.map(([id, data]) => ({ id, data: () => data }));
    return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
  };
  // 조건을 걸어 읽으면 표시해 둔다. 문의는 조건 없이 모두 읽어야 한다.
  const source = (q: { name: string; filtered?: boolean }) => (q.name === 'cs_tickets' && q.filtered ? 'fail' : state.rows[q.name]);
  return {
    collection: (_db: unknown, name: string) => ({ name }),
    query: (c: object, ...parts: unknown[]) => ({ ...c, filtered: parts.length > 0 }), where: () => 'where', orderBy: () => null, limit: () => null, doc: (_db: unknown, name: string, id: string) => ({ name, id }),
    onSnapshot: (q: { name: string }, ...rest: unknown[]) => {
      const [ok, fail] = rest.filter((arg) => typeof arg === 'function') as [(s: unknown) => void, (e: Error) => void];
      const send = () => {
        const rows = source(q);
        if (rows === 'fail') fail(new Error('Missing or insufficient permissions.'));
        else ok({ ...snap((rows || []) as Row[]), metadata: { fromCache: state.offline } });
      };
      state.resend.push(send);
      send();
      return () => undefined;
    },
    getDocs: async (q: { name: string }) => snap((source(q) === 'fail' ? [] : source(q) || []) as Row[]),
    getDocFromServer: async (ref: { name: string; id: string }) => {
      const found = ((state.rows[ref.name] || []) as Row[]).find(([id]) => id === ref.id);
      const data = found && (state.latest || found[1]);
      return { exists: () => Boolean(data), data: () => data };
    },
    // 저장하는 순간의 예약을 다시 읽는다. state.latest 가 있으면 그사이 바뀐 것이다.
    runTransaction: async (_db: unknown, work: (tx: unknown) => Promise<void>) => work({
      get: async (ref: { name: string; id: string }) => {
        const found = (state.rows[ref.name] as Row[]).find(([id]) => id === ref.id);
        return { exists: () => Boolean(found), data: () => ({ ...(found || [])[1], ...state.latest }) };
      },
      update: state.saved,
    }),
    deleteDoc: vi.fn(), deleteField: () => 'DELETED', addDoc: vi.fn(), setDoc: vi.fn(), serverTimestamp: () => null,
  };
});

import { AdminRoute } from '@/components/AdminRoute';
import AdminCalendar from '@/pages/AdminCalendar';
import AdminClaims from '@/pages/AdminClaims';
import AdminPayments from '@/pages/AdminPayments';
import ReviewManagement from '@/components/admin/ReviewManagement';

function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
const owner = { uid: 'owner', email: '', getIdToken: async () => 'fake' };

beforeEach(() => {
  vi.stubEnv('VITE_ADMIN_EMAIL', 'owner@example.test');
  state.user = { ...owner, email: 'owner@example.test' };
  state.rows = {};
  state.offline = false;
  state.resend = [];
  state.latest = {};
  state.saved.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('운영센터 순서', () => {
  const NOW = Date.parse('2026-12-23T14:00:00+09:00');
  const trip = (id: string, tourDate: string, createdHoursAgo: number) => normalizeReservation('bookings', id, {
    status: 'CONFIRMED', productType: 'seoul-tour', tourDate, createdAt: NOW - createdHoursAgo * 3600_000,
  }, NOW);

  it('한낮에도 오늘 예약이 내일·지난 예약보다 앞에 온다', () => {
    const list = [trip('past', '2026-12-20', 1), trip('later', '2026-12-26', 1), trip('tomorrow', '2026-12-24', 1), trip('today', '2026-12-23', 1)];
    expect(list.sort((a, b) => compareReservations(a, b, NOW)).map((r) => r.sourceRecordId)).toEqual(['today', 'tomorrow', 'later', 'past']);
  });

  it('같은 긴급도면 오늘 떠나는 예약을 더 오래 기다린 다른 일보다 먼저 보인다', () => {
    const item = (id: string, type: string, eventDate: string, ageHours: number, priority = 'P0') => ({
      workItemId: id, type, eventDate, ageHours, priority, createdAtMs: 0,
    });
    const sorted = sortWorkItems([
      item('payment', 'payment_review', '', 90), item('tomorrow', 'reservation', '2026-12-24', 50),
      item('today', 'reservation', '2026-12-23', 2), item('p1', 'reservation', '2026-12-23', 99, 'P1'),
    ], NOW);
    expect(sorted.map((i) => i.workItemId)).toEqual(['today', 'tomorrow', 'payment', 'p1']);
  });

  it('예약은 그 날짜로, 문의는 그 문의로 바로 가는 주소를 준다', () => {
    expect(trip('a', '2026-12-24', 1).deepLink).toBe('/admin/calendar?date=2026-12-24&booking=a');
    expect(trip('b', '', 1).deepLink).toBe('/admin/calendar');
    expect(normalizeInquiry('charter_inquiries', 'INQ/1', {}, NOW).deepLink).toBe('/admin/claims?tab=inquiries&focus=INQ%2F1');
    expect(normalizeInquiry('pending_free_claims', 'C1', {}, NOW).deepLink).toBe('/admin/claims?tab=claims&focus=C1');
  });
});

describe('예약 손님 문의 긴급도', () => {
  it('등록한 긴급도를 쓰고, 끝난 문의는 급한 일로 세지 않는다', () => {
    const NOW = Date.parse('2026-12-23T14:00:00+09:00');
    const p = (raw: Record<string, unknown>) => normalizeCsTicket('T', { createdAt: NOW, status: 'open', ...raw }, NOW).priority;
    expect([p({ priority: 'critical' }), p({ priority: 'high' }), p({ priority: 'low' }), p({})]).toEqual(['P0', 'P1', 'P2', 'P2']);
    expect(p({ createdAt: NOW - 30 * 3600_000 })).toBe('P1');
    expect(p({ priority: 'critical', status: 'resolved' })).toBe('P2');
  });
});

describe('관리 화면 오류 문구', () => {
  it('영어 원문을 할 일로 바꾸고 모르는 원인은 숨기지 않는다', () => {
    expect(adminErrorText('Firestore unavailable')).toContain('잠시 뒤');
    expect(adminErrorText(new Error('Missing or insufficient permissions.'))).toContain('다시 로그인');
    expect(adminErrorText('이미 처리된 건입니다')).toBe('이미 처리된 건입니다');
    expect(adminErrorText('E_ODD')).toContain('E_ODD');
    expect(adminErrorText('unknown', '기본')).toBe('기본');
  });
});

describe('로그인 뒤 화면', () => {
  it('앱이 연 운영센터 주소에 그대로 남는다', async () => {
    state.user = null;
    state.signIn = vi.fn(async () => undefined);
    render(<MemoryRouter initialEntries={['/admin/ai-center?period=today']}><AdminRoute><p>x</p></AdminRoute><Where /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /구글로/ }));
    await waitFor(() => expect(state.signIn).toHaveBeenCalled());
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/ai-center?period=today');
  });
});

describe('예약 캘린더', () => {
  const calendar = (path = '/admin/calendar') => render(<MemoryRouter initialEntries={[path]}><AdminCalendar /></MemoryRouter>);

  it('한국 새벽에 어제가 아니라 오늘을 오늘로 표시한다', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-22T17:30:00Z')); // 한국 12월 23일 02:30
    calendar();
    expect(screen.getByText('23')).toHaveAttribute('aria-current', 'date');
    expect(screen.getByText('22')).not.toHaveAttribute('aria-current');
  });

  it('날짜가 담긴 주소는 그 달과 그날 일정을 바로 편다', () => {
    state.rows.bookings = [['B1', { tourDate: '2027-02-03', bookerName: 'FAKE GUEST', productType: '가짜 투어', status: 'CONFIRMED' }]];
    calendar('/admin/calendar?date=2027-02-03');
    expect(screen.getByText('2027년 2월')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2027-02-03 일정' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '운행종료로 바꾸기' })).toBeInTheDocument();
  });

  it.each(['bookings', 'calendar_blocks'])('%s 읽기 실패를 빈 달력으로 넘기지 않는다', (name) => {
    state.rows[name] = 'fail';
    calendar();
    expect(screen.getByRole('alert')).toHaveTextContent('일정이 없다는 뜻이 아닙니다');
  });
});

describe('캘린더에서 예약 찾기와 알려 주기', () => {
  const row = (id: string, extra: Record<string, unknown>): Row => [id, { tourDate: '2027-02-03', bookerName: id, productType: 'airport_incheon', status: 'CONFIRMED', ...extra }];
  const open = (search = '') => render(<MemoryRouter initialEntries={[`/admin/calendar?date=2027-02-03${search}`]}><AdminCalendar /></MemoryRouter>);
  const card = (name: RegExp) => screen.getByText(name).closest('div[class*="rounded-xl"]') as HTMLElement;

  it('할 일에서 누른 예약에 표시를 하고, 시각과 예약번호를 적는다', () => {
    state.rows.bookings = [row('A', { pickupTime: '09:30' }), row('B', {})];
    open('&booking=B');
    expect(card(/^B \(/)).toHaveAttribute('aria-current', 'true');
    expect(card(/^A \(/)).not.toHaveAttribute('aria-current');
    expect(within(card(/^A \(/)).getByText('09:30 픽업 · 예약번호 A')).toBeInTheDocument();
  });

  it('손님이 날짜를 바꾼 예약은 기사가 옛 내용을 안다고 말한다', () => {
    state.rows.drivers = [['1', { name: '가기사', active: true }]];
    state.rows.bookings = [row('MOVED', { driver: '가기사', driverChatId: 1, dispatchStatus: 'accepted', dispatchedAt: '2026-12-01T00:00:00Z', acceptedAt: '2026-12-01T00:01:00Z', modifications: [{ at: '2026-12-02T00:00:00Z', changes: { tourDate: { from: '2027-02-01', to: '2027-02-03' } } }] })];
    open();
    expect(screen.getByText(/바뀐 내용은 기사에게 가지 않았습니다/)).toHaveTextContent('[배차 수정]');
    expect(screen.getByText('가기사 (바뀐 내용을 모름)')).toBeInTheDocument();
  });

  it('이미 일부를 돌려준 예약은 버튼이 없는 화면으로 보내지 않고 어디서 할지 말한다', () => {
    state.rows.bookings = [row('PART', { status: 'PARTIALLY_REFUNDED', amountUSD: 100, refundedUSDTotal: 40, adminStatus: 'cancelled' })];
    open();
    expect(screen.getByText(/남은 돈을 페이팔에서 직접 돌려줘야 합니다/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '모든 예약에서 취소·환불하기' })).not.toBeInTheDocument();
  });

  it('환불이 실패한 뒤 새 완료 알림이 왔으면 기록이 없다고 하지 않는다', () => {
    state.rows.bookings = [row('AGAIN', { status: 'PARTIALLY_REFUNDED', amountUSD: 100, refundedUSDTotal: 40, refundEvents: { R2: {} }, refundID: 'R1', refundStatus: 'FAILED', refundFailedAt: '2026-12-01T00:00:00Z', refundedAt: '2026-12-02T00:00:00Z' })];
    open();
    expect(screen.getByText(/실패한 뒤에 환불이 끝났다는 알림이 왔습니다/)).toBeInTheDocument();
    expect(screen.queryByText(/기록이 없습니다/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '여행은 그대로' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^배차/ })).not.toBeInTheDocument(); // 어느 환불이 끝났는지 모르는 동안은 보내지 않는다
  });

  it('환불이 입금 목록에만 적힌 예약은 확정으로 보여 주지 않는다', () => {
    state.rows.bookings = [row('HALF', { status: 'CONFIRMED', captureID: 'C', amountKRW: 100000 })];
    state.rows.pending_bookings = [row('P', { status: 'REFUNDED', paypalTransactionId: 'HALF', refundedKRW: 100000 })];
    open();
    expect(screen.queryByRole('button', { name: /^배차/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '운행종료로 바꾸기' })).not.toBeInTheDocument();
    state.rows.pending_bookings = [];
  });

  it('새 기사에게 보내지 못한 채 취소됐으면 앞서 맡은 기사 이름을 대고, 되돌리면 기사를 비운다', async () => {
    vi.stubGlobal('confirm', () => true);
    state.rows.bookings = [row('SWAP', { status: 'CANCELED', driver: '나기사', driverChatId: 2, dispatchStatus: 'send_failed', earlierDriver: { name: '가기사', date: '2027-02-03' } })];
    const view = open();
    expect(screen.getByText(/취소된 예약을 가기사 기사가 맡고 있었습니다/)).toBeInTheDocument();
    view.unmount();
    state.rows.bookings = [row('BACK', { createdBy: 'admin', status: 'confirmed', adminStatus: 'cancelled', driver: '가기사', driverChatId: 1, dispatchStatus: 'accepted', driverCancelToldAt: '2026-12-01T00:00:00Z' })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '취소 표시 되돌리기' }));
    await waitFor(() => expect(state.saved).toHaveBeenCalled());
    // 취소를 알린 기사의 옛 수락이 살아나지 않게 기사를 비운다
    expect(Object.keys(state.saved.mock.lastCall![1])).toEqual(expect.arrayContaining(['driver', 'driverChatId', 'dispatchStatus', 'acceptedAt', 'driverCancelToldAt']));
    vi.unstubAllGlobals();
  });

  it('취소를 들은 기사가 있던 예약에 [여행은 그대로] 라고 답하면 그 기사를 비운다', async () => {
    vi.stubGlobal('confirm', () => true);
    state.rows.bookings = [row('TOLD', { status: 'REFUND_FAILED', refundStatus: 'FAILED', amountKRW: 100000, driver: '가기사', driverChatId: 1, dispatchStatus: 'accepted', driverCancelToldAt: '2026-12-01T00:00:00Z' })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '여행은 그대로' }));
    await waitFor(() => expect(state.saved).toHaveBeenCalled());
    expect(Object.keys(state.saved.mock.lastCall![1])).toEqual(expect.arrayContaining(['tripCheck', 'driver', 'driverChatId', 'acceptedAt', 'driverAssigned', 'driverCancelToldAt']));
    vi.unstubAllGlobals();
  });

  it('기사를 바꾸면 앞 기사에게 직접 알리라고 말한다', async () => {
    state.rows.drivers = [['1', { name: '가기사', active: true }], ['2', { name: '나기사', active: true }]];
    state.rows.bookings = [row('A', { driver: '가기사', driverChatId: 1, dispatchStatus: 'accepted', dispatchedAt: '2026-12-01T00:00:00Z', acceptedAt: '2026-12-01T00:01:00Z' })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '배차 수정' }));
    const select = await screen.findByRole('combobox');
    expect(screen.queryByText(/앞서 맡은/)).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: '2' } });
    expect(screen.getByText(/앞서 맡은 가기사 기사에게는/)).toBeInTheDocument();
  });

  it('취소된 예약을 맡았던 기사에게 알렸다고 적을 수 있다', async () => {
    vi.stubGlobal('confirm', () => true);
    state.rows.bookings = [row('GONE', { status: 'CANCELED', driver: '가기사', driverChatId: 1, dispatchStatus: 'accepted' })];
    open();
    expect(screen.getByText(/취소된 예약을 가기사 기사가 맡고 있었습니다/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '기사에게 알렸음' }));
    await waitFor(() => expect(state.saved).toHaveBeenCalled());
    expect(Object.keys(state.saved.mock.calls[0][1])).toEqual(['driverCancelToldAt', 'updatedAt']);
    vi.unstubAllGlobals();
  });

  it('떠나지 않은 여행을 운행종료로 바꾸기 전에 말해 준다', () => {
    const confirm = vi.fn<(message: string) => boolean>(() => false);
    vi.stubGlobal('confirm', confirm);
    state.rows.bookings = [row('A', {})];
    open();
    fireEvent.click(screen.getByRole('button', { name: '운행종료로 바꾸기' }));
    expect(confirm.mock.calls[0][0]).toContain('아직 떠나지 않은 여행입니다');
    vi.unstubAllGlobals();
  });
});
describe('캘린더 상태 바꾸기', () => {
  it('확정에서 바로 취소로 갈 수 있고, 운행종료만으로 정산·정보 삭제를 말하지 않는다', () => {
    const row = (id: string, status: string): Row => [id, { tourDate: '2027-02-03', bookerName: id, productType: '가짜 투어', status }];
    state.rows.bookings = [row('A', 'CONFIRMED'), ['B', { ...row('B', 'CONFIRMED')[1], adminStatus: 'completed' }]];
    const confirm = vi.fn<(message: string) => boolean>(() => false);
    vi.stubGlobal('confirm', confirm);
    render(<MemoryRouter initialEntries={['/admin/calendar?date=2027-02-03']}><AdminCalendar /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '취소로 바꾸기' }));
    expect(confirm.mock.calls[0][0]).toContain('[확정]에서 [취소]');
    expect(confirm.mock.calls[0][0]).toContain('예약이 실제로 취소되지는 않습니다');
    expect(confirm.mock.calls[0][0]).toContain('환불과 손님 안내는');
    expect(screen.getByRole('button', { name: '확정으로 되돌리기' })).toBeInTheDocument();
    expect(screen.queryByText(/파기됨|정산 완료/)).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('예약 읽기에 실패하면 막아 둔 일정이 있어도 날짜 창에서 실패를 말한다', () => {
    state.rows.bookings = 'fail';
    state.rows.calendar_blocks = [['X', { date: '2027-02-03', reason: '차량 정비' }]];
    render(<MemoryRouter initialEntries={['/admin/calendar?date=2027-02-03']}><AdminCalendar /></MemoryRouter>);
    expect(screen.getByText('일정 건수 확인 실패')).toBeInTheDocument();
    expect(screen.getByText('아래 말고 다른 일정이 더 있을 수 있습니다.')).toBeInTheDocument();
  });
});

describe('캘린더 연결과 취소', () => {
  const open = () => render(<MemoryRouter initialEntries={['/admin/calendar?date=2027-02-03']}><AdminCalendar /></MemoryRouter>);
  const row = (id: string, extra: Record<string, unknown>): Row => [id, { tourDate: '2027-02-03', bookerName: id, productType: '가짜 투어', ...extra }];
  const resend = () => act(() => state.resend.forEach((send) => send()));

  it('연결이 끊기면 날짜 창 안에서 말하고, 0건이라 하지 않으며, 바꾸기와 지우기를 잠근다', () => {
    vi.useFakeTimers();
    state.rows.bookings = [row('A', { status: 'CONFIRMED' })];
    open();
    expect(screen.getByText('총 1건')).toBeInTheDocument();
    state.offline = true;
    resend();
    act(() => { vi.advanceTimersByTime(3100); });
    expect(screen.queryByText(/^총 \d+건$/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/서버와 연결이 끊겼습니다/)).toHaveLength(2); // 달력 위와 날짜 창 안
    for (const name of ['취소로 바꾸기', '일정 삭제', '배차 입력']) expect(screen.getByRole('button', { name })).toBeDisabled();
    state.offline = false;
    resend();
    expect(screen.getByRole('button', { name: '일정 삭제' })).toBeEnabled();
  });

  it('막아 둔 날짜만 확인되지 않아도 일정이 없다고 하지 않는다', () => {
    state.rows.calendar_blocks = 'fail';
    open();
    expect(screen.queryByText('이 날짜에 일정이 없습니다.')).not.toBeInTheDocument();
    expect(screen.queryByText('총 0건')).not.toBeInTheDocument();
  });

  it('결제 예약은 달력에서만 취소면 확인 필요로, 실제 취소·환불은 옛 표시와 상관없이 취소로 보인다', () => {
    state.rows.bookings = [row('PAID', { status: 'CONFIRMED', adminStatus: 'cancelled' }), row('BACK', { status: 'REFUNDED', adminStatus: 'confirmed' })];
    open();
    expect(screen.getByText('취소 처리 확인 필요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '모든 예약에서 취소·환불하기' })).toHaveAttribute('href', '/admin/all-bookings');
    expect(screen.getAllByRole('button', { name: /되돌리기|바꾸기/ })).toHaveLength(1); // 환불된 예약에는 되살리는 버튼이 없다
    expect(screen.queryByRole('button', { name: '배차 입력' })).not.toBeInTheDocument(); // 취소 표시를 되돌린 뒤에만
  });

  it('달력에서만 취소한 결제 예약은 다가오는 일정에 확인 필요로 남고, 실제 취소는 빠진다', () => {
    state.rows.bookings = [row('PAID', { status: 'CONFIRMED', adminStatus: 'cancelled' }), row('BACK', { status: 'CANCELED' })];
    open();
    const agenda = screen.getByRole('region', { name: /일정$/ });
    expect(within(agenda).getByText(/취소 처리 확인 필요 · PAID/)).toBeInTheDocument();
    expect(within(agenda).queryByText(/BACK/)).not.toBeInTheDocument();
  });

  it('취소 표시를 되돌리면 확정으로 써 넣지 않고 표시를 지워 원래 상태로 간다', async () => {
    const confirm = vi.fn<(message: string) => boolean>(() => true);
    vi.stubGlobal('confirm', confirm);
    state.rows.bookings = [row('UNPAID', { status: 'PENDING', adminStatus: 'cancelled' })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '취소 표시 되돌리기' }));
    expect(confirm.mock.calls[0][0]).toContain('[대기]로 바꿀까요');
    await waitFor(() => expect(state.saved.mock.lastCall?.[1]).toMatchObject({ adminStatus: 'DELETED', completedMarkedAt: 'DELETED' }));
    vi.unstubAllGlobals();
  });

  it('환불 확인창을 열어 둔 사이 새 환불 실패가 들어오면 처리 완료로 적지 않는다', async () => {
    vi.stubGlobal('confirm', vi.fn(() => { state.latest = { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundFailedAt: { toMillis: () => 5 } }; return true; }));
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    state.rows.bookings = [row('DUE', { status: 'CANCELED', canceledAt: { toMillis: () => 1 }, refundStatus: 'PENDING' })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '환불 끝난 것 확인함' }));
    await waitFor(() => expect(alert.mock.calls[0]?.[0]).toContain('확인하는 사이 예약이 바뀌었습니다'));
    expect(state.saved).not.toHaveBeenCalled();

    vi.stubGlobal('confirm', vi.fn(() => { state.latest = {}; return true; })); // 그대로면 적는다
    fireEvent.click(screen.getByRole('button', { name: '환불 끝난 것 확인함' }));
    await waitFor(() => expect(state.saved.mock.lastCall?.[1]).toMatchObject({ refundCheck: 'done' }));
    vi.unstubAllGlobals();
  });

  it('배차 창을 연 뒤 예약 메모나 날짜가 바뀌면 보내지 못하게 하고, 다시 열면 바뀐 내용과 함께 보낸다', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ ok: true, partial: true }) }; }));
    state.rows.drivers = [['1', { name: '가기사', vehicle: '스타리아' }]];
    state.rows.bookings = [row('A', { status: 'CONFIRMED', driverChatId: 1 })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '배차 수정' }));
    const save = () => screen.getByRole('button', { name: '배차 요청 보내기' });
    await waitFor(() => expect(save()).toBeEnabled());
    const changed = row('A', { status: 'CONFIRMED', driverChatId: 1, memo: '객실 1203' });
    state.rows.bookings = [changed];
    resend();
    expect(save()).toBeDisabled();
    expect(screen.getByText(/예약 내용이 바뀌었습니다/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '배차 창 닫기' }));
    cleanup();
    open();
    fireEvent.click(screen.getByRole('button', { name: '배차 수정' }));
    await waitFor(() => expect(save()).toBeEnabled());
    expect(screen.getByText(/기사에게 함께 갑니다: 객실 1203/)).toBeInTheDocument();
    await act(async () => { fireEvent.submit(save().closest('form') as HTMLFormElement); });
    expect(bodies).toEqual([{ orderID: 'A', action: 'dispatch', driverChatId: '1', seen: dispatchStamp(changed[1]) }]);
    vi.unstubAllGlobals();
  });

  it('실패한 일부 환불은 여행을 그대로 두고, 돌려줬는지 돌려주지 않을지를 따로 묻는다', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    state.rows.bookings = [row('PART', { status: 'REFUND_FAILED', refundStatus: 'FAILED', amountKRW: 150000, refundedKRW: 30000 })];
    open();
    expect(screen.getByRole('button', { name: '배차 입력' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '돌려주지 않기로 함' }));
    await waitFor(() => expect(state.saved.mock.lastCall?.[1]).toMatchObject({ refundCheck: 'none', refundCheckedFor: expect.stringContaining('30000') }));
    expect(screen.getByRole('button', { name: '다시 돌려준 것 확인함' })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('입금 전 예약은 달력 표시가 확정이어도 대기로 보이고 배차할 수 없다', () => {
    state.rows.bookings = [row('UNPAID', { status: 'PENDING', adminStatus: 'confirmed' })];
    open();
    expect(screen.getByText(/입금이 확인되지 않은 예약입니다/)).toBeInTheDocument();
    for (const name of ['확정으로 바꾸기', '배차 입력']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('배차 창을 열어 둔 사이 예약이 취소되면 보내지 못한다', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    state.rows.drivers = [['1', { name: '가기사', vehicle: '스타리아' }]];
    state.rows.bookings = [row('A', { status: 'CONFIRMED', driverChatId: 1 })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '배차 수정' }));
    const save = screen.getByRole('button', { name: '배차 요청 보내기' });
    await waitFor(() => expect(save).toBeEnabled());
    state.rows.bookings = [row('A', { status: 'CANCELED', driverChatId: 1 })];
    resend();
    expect(save).toBeDisabled();
    expect(screen.getByText(/창을 열어 둔 사이 예약이 취소되거나 바뀌었습니다/)).toBeInTheDocument();
    fireEvent.submit(save.closest('form') as HTMLFormElement);
    expect(request).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('달력에서만 취소한 결제 예약은 점, 칸, 범례에서 취소와 다르게 보인다', () => {
    state.rows.bookings = [row('PAID', { status: 'CONFIRMED', adminStatus: 'cancelled' }), row('BACK', { status: 'CANCELED' })];
    open();
    const marks = (id: string) => screen.getAllByTitle(new RegExp(`\\(${id}\\)$`)).map((mark) => mark.className).join(' ');
    expect(marks('PAID')).toMatch(/bg-orange/);
    expect(marks('PAID')).not.toMatch(/line-through|rose|red/);
    expect(marks('BACK')).toMatch(/line-through/);
    expect(screen.getByText('확인 필요')).toBeInTheDocument();
  });

  it('이름 없이 등록 번호만 있는 기사도 미배정이라 하지 않고, 쉬는 기사의 이름도 보인다', async () => {
    state.rows.drivers = [['7', { name: '다기사', active: false }]];
    state.rows.bookings = [row('REST', { status: 'CONFIRMED', driverChatId: 7 }), row('GONE', { status: 'CONFIRMED', driverChatId: 99 })];
    open();
    expect(await screen.findAllByText(/다기사/)).toHaveLength(2); // 날짜 창과 다가오는 일정
    expect(screen.getAllByText(/기사 번호 99/)).toHaveLength(2);
    expect(screen.queryByText(/기사 미배정/)).not.toBeInTheDocument();
  });

  it('배차를 못 보냈거나 거절했으면 기사 이름 옆에 적는다', () => {
    state.rows.bookings = [row('LOST', { status: 'CONFIRMED', driver: '가기사', dispatchStatus: 'send_failed' }), row('NO', { status: 'CONFIRMED', driver: '나기사', dispatchStatus: 'rejected' })];
    open();
    expect(screen.getAllByText(/가기사 \(보내지 못함\)/)).toHaveLength(2);
    expect(screen.getAllByText(/나기사 \(거절함\)/)).toHaveLength(2);
  });

  it('이름이 같은 기사 가운데 두 번째를 고르면 그 사람의 번호로 저장한다', async () => {
    state.rows.drivers = [['1', { name: '가기사', vehicle: '스타리아' }], ['2', { name: '가기사', vehicle: '카니발' }]];
    open();
    fireEvent.click(screen.getByRole('button', { name: '예약' }));
    const select = await screen.findByRole('combobox', { name: '담당 기사' });
    await waitFor(() => expect(within(select).getByRole('option', { name: '가기사 · 카니발 · 번호 2' })).toBeInTheDocument());
    fireEvent.change(select, { target: { value: '2' } });
    expect(select).toHaveValue('2');
    await act(async () => { fireEvent.submit(select.closest('form') as HTMLFormElement); });
    const { setDoc } = await import('firebase/firestore');
    expect(vi.mocked(setDoc).mock.lastCall?.[1]).toMatchObject({ driver: '가기사', driverChatId: 2, vehicleType: '카니발' });
  });

  it('늦게 온 배차 결과가 그사이 연 다른 예약의 창에 뜨거나 그 창을 닫지 않는다', async () => {
    const answers: ((body: Record<string, unknown>) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answers.push((body) => resolve({ ok: true, status: 200, json: async () => body })); })));
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    state.user = { uid: 'u', email: 'owner@example.test', getIdToken: async () => 't' };
    state.rows.drivers = [['1', { name: '가기사', vehicle: '스타리아' }]];
    state.rows.bookings = [row('A', { status: 'CONFIRMED', driverChatId: 1 }), row('B', { status: 'CONFIRMED', driverChatId: 1 })];
    open();
    const send = async (index: number) => {
      fireEvent.click(screen.getAllByRole('button', { name: '배차 수정' })[index]);
      await waitFor(() => expect(screen.getByRole('button', { name: '배차 요청 보내기' })).toBeEnabled());
      await act(async () => { fireEvent.submit(screen.getByRole('button', { name: '배차 요청 보내기' }).closest('form') as HTMLFormElement); });
    };
    const day = () => fireEvent.click(within(screen.getByRole('region', { name: /일정$/ })).getAllByRole('button')[0]);
    const shut = () => fireEvent.click(screen.getByRole('button', { name: '배차 창 닫기' }));

    await send(0);
    expect(answers).toHaveLength(1);
    shut(); // A 를 보내는 중에 닫고 B 를 연다
    day();
    for (const button of screen.getAllByRole('button', { name: '보내는 중' })) expect(button).toBeDisabled(); // 보내는 중인 A 는 다시 열 수 없다
    fireEvent.click(screen.getByRole('button', { name: '배차 수정' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '배차 요청 보내기' })).toBeEnabled()); // A 가 보내는 중이어도 B 는 보낼 수 있다
    vi.useFakeTimers();
    await act(async () => { answers[0]({ ok: true, data: {} }); });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByText(/배차 요청을 보냈습니다/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '배차 요청 보내기' })).toBeInTheDocument();
    vi.useRealTimers();

    await act(async () => { fireEvent.submit(screen.getByRole('button', { name: '배차 요청 보내기' }).closest('form') as HTMLFormElement); });
    shut();
    await act(async () => { answers[1]({ ok: true, partial: true }); });
    expect(alert.mock.calls[0][0]).toMatch(/\(B\) 배차\n.*보내지 못했습니다/); // 닫힌 뒤의 실패는 어느 예약인지 밝혀 알린다
    vi.unstubAllGlobals();
  });

  it('운행 기록은 기사에게 보내는 창과 따로 있고, 고친 칸만 보낸다', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }));
    state.user = { uid: 'u', email: 'owner@example.test', getIdToken: async () => 't' };
    state.rows.drivers = [['1', { name: '가기사', vehicle: '스타리아' }]];
    state.rows.bookings = [['OLD', { tourDate: '2026-01-05', status: 'CONFIRMED', bookerName: 'OLD', productType: '가짜 투어', driver: '가기사', driverChatId: 1, dispatchStatus: 'accepted', dispatchedDriverId: 1, dispatchMemo: '옛 메모', extraCost: 5000 }]];
    render(<MemoryRouter initialEntries={['/admin/calendar?date=2026-01-05']}><AdminCalendar /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: /배차 (입력|수정)/ })).not.toBeInTheDocument(); // 끝난 운행
    fireEvent.click(screen.getByRole('button', { name: /운행 기록/ }));
    fireEvent.change(await screen.findByLabelText('실제 종료 시간'), { target: { value: '2026-01-05T19:20' } });
    await act(async () => { fireEvent.submit(screen.getByRole('button', { name: '기록 저장' }).closest('form') as HTMLFormElement); });
    expect(bodies).toEqual([{ orderID: 'OLD', action: 'record', actualEndAt: '2026-01-05T19:20' }]);
    vi.unstubAllGlobals();
  });

  it('배차 메모를 비우면 빈 메모를, 안 건드리면 아무것도 보내지 않는다', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ ok: true, partial: true }) }; }));
    state.user = { uid: 'u', email: 'owner@example.test', getIdToken: async () => 't' };
    state.rows.drivers = [['1', { name: '가기사', vehicle: '스타리아' }]];
    state.rows.bookings = [row('A', { status: 'CONFIRMED', driverChatId: 1, dispatchMemo: '옛 메모' })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '배차 수정' }));
    const save = screen.getByRole('button', { name: '배차 요청 보내기' });
    await waitFor(() => expect(save).toBeEnabled());
    await act(async () => { fireEvent.submit(save.closest('form') as HTMLFormElement); });
    fireEvent.change(screen.getByLabelText('배차 메모'), { target: { value: '' } });
    await act(async () => { fireEvent.submit(save.closest('form') as HTMLFormElement); });
    expect(bodies.map((body) => body.dispatchMemo)).toEqual([undefined, '']);
    vi.unstubAllGlobals();
  });

  it('못 보낸 뒤 메모를 지우고 다른 기사에게 보내면 저장된 메모까지 지운다', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ ok: true, partial: true }) }; }));
    state.user = { uid: 'u', email: 'owner@example.test', getIdToken: async () => 't' };
    state.rows.drivers = [['1', { name: '가기사' }], ['2', { name: '나기사' }]];
    state.rows.bookings = [row('A', { status: 'CONFIRMED', driverChatId: 1 })];
    open();
    fireEvent.click(screen.getByRole('button', { name: '배차 수정' }));
    const save = screen.getByRole('button', { name: '배차 요청 보내기' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.change(screen.getByLabelText('배차 메모'), { target: { value: '객실 1203' } });
    await act(async () => { fireEvent.submit(save.closest('form') as HTMLFormElement); });
    fireEvent.change(screen.getByLabelText('배차 메모'), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2' } });
    await act(async () => { fireEvent.submit(save.closest('form') as HTMLFormElement); });
    expect(bodies.map((body) => [body.driverChatId, body.dispatchMemo])).toEqual([['1', '객실 1203'], ['2', '']]);
    vi.unstubAllGlobals();
  });

  it('화면을 켜 둔 채 10분이 지나면 수락 대기가 응답 없음으로 바뀐다', () => {
    vi.useFakeTimers();
    const sentAt = Date.now() - 9.5 * 60_000;
    state.rows.bookings = [row('A', { status: 'CONFIRMED', driver: '가기사', dispatchStatus: 'sent', dispatchedAt: { toMillis: () => sentAt } })];
    open();
    expect(screen.getAllByText(/가기사 \(수락 대기\)/)).toHaveLength(2);
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(screen.getAllByText(/가기사 \(응답 없음\)/)).toHaveLength(2);
    vi.useRealTimers();
  });

  it('운영센터도 같은 기준으로 본다', () => {
    const NOW = Date.parse('2026-12-23T14:00:00+09:00');
    const at = (raw: Record<string, unknown>) => normalizeReservation('bookings', 'B', { tourDate: '2026-12-25', ...raw }, NOW);
    expect(at({ status: 'CONFIRMED', adminStatus: 'cancelled' })).toMatchObject({ nextAction: '취소 처리 확인', actionRequired: true });
    expect(at({ status: 'confirmed', adminStatus: 'cancelled', createdBy: 'admin' })).toMatchObject({ reservationStatus: 'canceled', actionRequired: false });
    expect(at({ status: 'CANCELED', adminStatus: 'confirmed' }).actionRequired).toBe(false);
  });
});

describe('예약 손님 문의 목록', () => {
  const ticket = (id: string, status?: string): Row => [id, { bookingId: id, issue: `${id} 문의`, priority: 'medium', status }];
  const resend = () => act(() => state.resend.forEach((send) => send()));
  const openCount = () => screen.getByText('끝나지 않은 문의').previousElementSibling;

  it('해결된 것만 빼고 모두 미해결로 센다 (빈 값, 대문자, 새 상태)', () => {
    state.rows.cs_tickets = [ticket('P', 'PENDING'), ticket('OLD'), ticket('BLANK', ''), ticket('NEWKIND', 'waiting_refund'), ticket('WORK', 'In Progress'), ticket('DONE', ' Resolved ')];
    render(<ReviewManagement />);
    expect(openCount()).toHaveTextContent('5');
    expect(screen.getAllByRole('button', { name: /처리 시작/ })).toHaveLength(4);
    expect(screen.getAllByRole('button', { name: /해결 완료/ })).toHaveLength(1);
    const now = Date.parse('2026-12-23T14:00:00+09:00');
    expect(['PENDING', undefined, '', 'waiting_refund', 'resolved'].map((status) => normalizeCsTicket('T', { status, createdAt: now }, now).actionRequired)).toEqual([true, true, true, true, false]);
  });

  it('끝낸 문의는 목록이 다시 끊겨도 처리 중으로 돌아오지 않는다', () => {
    state.rows.cs_tickets = [ticket('T', 'in_progress'), ticket('U', 'open')];
    render(<ReviewManagement />);
    state.rows.cs_tickets = [ticket('T', 'resolved'), ticket('U', 'open')];
    resend();
    state.rows.cs_tickets = 'fail';
    resend();
    expect(screen.queryByRole('button', { name: /해결 완료/ })).not.toBeInTheDocument();
    expect(openCount()).toHaveTextContent('확인 실패');
    expect(screen.getByRole('button', { name: /처리 시작/ })).toBeDisabled();
  });

  it('서버 확인 전에는 상태를 바꾸지 못하고 개수를 말하지 않는다', () => {
    state.rows.cs_tickets = [ticket('U', 'open')];
    render(<ReviewManagement />);
    expect(screen.getByRole('button', { name: /처리 시작/ })).toBeEnabled();
    state.offline = true;
    resend();
    expect(screen.getByRole('button', { name: /처리 시작/ })).toBeDisabled();
    expect(openCount()).toHaveTextContent('확인 중');
  });

  it('읽기 실패를 0건으로 보이지 않는다', () => {
    state.rows.cs_tickets = 'fail';
    render(<ReviewManagement />);
    expect(screen.getByText('끝나지 않은 문의').previousElementSibling).toHaveTextContent('확인 실패');
    expect(screen.getByRole('alert')).toHaveTextContent('문의가 없다는 뜻이 아닙니다');
    expect(screen.queryByText('적어 둔 문의가 없습니다')).not.toBeInTheDocument();
  });
});

describe('결제 화면', () => {
  const payments = () => render(<MemoryRouter><AdminPayments /></MemoryRouter>);
  const booking = (id: string, extra: Record<string, unknown>): Row => [id, {
    bookingRef: id, paymentMethod: 'paypal-qr', priceKRW: 1000, productType: 'x', customerEmail: 'x@example.invalid', passengers: 1, ...extra,
  }];

  it('연결이 끊기거나 읽기에 실패하면 옛 목록의 입금 확인을 잠그고, 다시 이어지면 푼다', () => {
    state.rows.pending_bookings = [booking('WAIT', { status: 'AWAITING_VERIFICATION' })];
    payments();
    const paid = () => screen.getByRole('button', { name: '입금 확인' });
    expect(paid()).toBeEnabled();
    state.offline = true;
    act(() => state.resend.forEach((send) => send()));
    expect(paid()).toBeDisabled();
    state.offline = false;
    act(() => state.resend.forEach((send) => send()));
    expect(paid()).toBeEnabled();
    state.rows.pending_bookings = 'fail';
    act(() => state.resend.forEach((send) => send()));
    expect(paid()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('예전에 받은 내용입니다');
  });

  it('연결 전에는 빈 목록을 0건이라고 하지 않는다', () => {
    state.offline = true;
    payments();
    expect(screen.queryByText('입금 확인 대기 중인 예약이 없습니다')).not.toBeInTheDocument();
    expect(screen.getByText('확인 중')).toBeInTheDocument();
    expect(screen.getByText('건수를 확인하는 중입니다')).toBeInTheDocument();
    expect(screen.queryByText(/0건/)).not.toBeInTheDocument();
  });

  it('돈을 받은 예약에만 실결제라고 적고, 주소에 담긴 상태로 연다', () => {
    state.rows.pending_bookings = [
      booking('WAIT', { status: 'AWAITING_VERIFICATION' }), booking('PAID', { status: 'CONFIRMED' }),
      booking('FREE', { status: 'CONFIRMED', priceKRW: 0 }), booking('BACK', { status: 'REFUNDED' }),
    ];
    render(<MemoryRouter initialEntries={['/admin/payments?status=REFUNDED']}><AdminPayments /></MemoryRouter>);
    expect(screen.getByText('BACK')).toBeInTheDocument();
    expect(screen.queryByText('PAID')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^전체/ }));
    expect(screen.getAllByText('실결제')).toHaveLength(2);
  });

  it('읽기 실패를 대기 0건으로 보이지 않고 다시 불러올 수 있다', () => {
    state.rows.pending_bookings = 'fail';
    payments();
    expect(screen.getByRole('alert')).toHaveTextContent('기다리는 입금이 없다는 뜻이 아닙니다');
    expect(screen.getByText('건수를 확인하지 못했습니다')).toBeInTheDocument();
    expect(screen.queryByText('입금 확인 대기 중인 예약이 없습니다')).not.toBeInTheDocument();
    state.rows.pending_bookings = [];
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 불러오기' }));
    expect(screen.getByText('입금 확인 대기 중인 예약이 없습니다')).toBeInTheDocument();
  });

  it('실제 예약이 입금 전이면 결제완료나 실결제라고 하지 않고 환불 버튼도 주지 않는다', () => {
    state.rows.pending_bookings = [booking('NOPAY', { status: 'CONFIRMED', paypalTransactionId: 'PAY3' })];
    state.rows.bookings = [['PAY3', { status: 'PENDING' }]];
    render(<MemoryRouter initialEntries={['/admin/payments?status=all']}><AdminPayments /></MemoryRouter>);
    const card = within(screen.getByText('NOPAY').closest('article') as HTMLElement);
    expect(card.getByText('입금 전 · 확인 필요')).toBeInTheDocument();
    expect(card.queryByText('실결제')).not.toBeInTheDocument();
    expect(card.queryByRole('button', { name: '환불하기' })).not.toBeInTheDocument();
  });

  it('이어진 실제 예약의 취소와 환불 상태를 읽고, 끝난 예약에 환불 버튼을 주지 않는다', () => {
    state.rows.pending_bookings = [
      booking('GONE', { status: 'CONFIRMED', paypalTransactionId: 'PAY1' }), booking('OK', { status: 'CONFIRMED', paypalTransactionId: 'PAY2' }),
      booking('UNSURE', { status: 'REFUNDED', priceUSD: '150.00', refundedUSDTotal: 149.99 }), booking('ASKED', { status: 'REFUNDED', refundStatus: 'PENDING', refundedKRW: 1000 }),
    ];
    state.rows.bookings = [['PAY1', { status: 'CANCELED', canceledAt: { toMillis: () => 1 }, refundStatus: 'COMPLETED' }], ['PAY2', { status: 'CONFIRMED' }]];
    render(<MemoryRouter initialEntries={['/admin/payments?status=all']}><AdminPayments /></MemoryRouter>);
    const card = (ref: string) => within(screen.getByText(ref).closest('article') as HTMLElement);
    expect(card('GONE').getByText('취소')).toBeInTheDocument();
    expect(card('GONE').queryByRole('button', { name: '환불하기' })).not.toBeInTheDocument();
    expect(card('OK').getByRole('button', { name: '환불하기' })).toBeEnabled();
    for (const ref of ['UNSURE', 'ASKED']) {
      expect(card(ref).getByText('환불·취소 확인 필요')).toBeInTheDocument();
      expect(card(ref).queryByText(/환불완료/)).not.toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: /^결제완료/ })).toHaveTextContent('1');
  });

  it('숨긴 테스트 예약은 탭 숫자에도 넣지 않는다', () => {
    const row = (id: string, paymentMethod: string): Row => [id, {
      bookingRef: id, paymentMethod, status: 'AWAITING_VERIFICATION', priceKRW: 1000, productType: 'x', customerEmail: 'x@example.invalid', passengers: 1,
    }];
    state.rows.pending_bookings = [row('REAL', 'paypal-qr'), row('TEST', 'admin-bypass')];
    payments();
    expect(screen.getByRole('button', { name: /입금 확인 대기/ })).toHaveTextContent('1');
    expect(screen.queryByText('TEST')).not.toBeInTheDocument();
  });

  it('환불 확인창은 PayPal에서 실제로 돈이 나간다고 말하고, 취소하면 아무것도 보내지 않는다', () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    state.rows.pending_bookings = [['PAID', {
      bookingRef: 'PAID', paymentMethod: 'paypal', status: 'CONFIRMED', priceKRW: 280000, productType: 'x', customerEmail: 'x@example.invalid', passengers: 1,
    }]];
    const confirm = vi.fn<(message: string) => boolean>(() => false);
    vi.stubGlobal('prompt', vi.fn((...args: string[]) => args[1]));
    vi.stubGlobal('confirm', confirm);
    payments();
    fireEvent.click(screen.getByRole('button', { name: /^결제완료/ }));
    fireEvent.click(screen.getByRole('button', { name: '환불하기' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toContain('PayPal에서 돈이 실제로 돌아갑니다');
    expect(confirm.mock.calls[0][0]).toContain('PayPal에서 따로 환불하지 마세요');
    expect(request).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('결제 버튼을 누르기 직전', () => {
  afterEach(() => { state.latest = null; vi.unstubAllGlobals(); });
  const press = async (latest: Row[1] | null) => {
    const request = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    vi.stubGlobal('fetch', request); vi.stubGlobal('confirm', () => true); vi.stubGlobal('prompt', (...args: string[]) => args[1]);
    const alert = vi.fn<(message: string) => void>(); vi.stubGlobal('alert', alert);
    const waiting = { bookingRef: 'W', paymentMethod: 'paypal-qr', status: 'AWAITING_VERIFICATION', priceKRW: 1000, productType: 'x', customerEmail: 'x@example.invalid', passengers: 1 };
    state.rows.pending_bookings = [['W', waiting]];
    state.latest = latest ? { ...waiting, ...latest } : null;
    render(<MemoryRouter><AdminPayments /></MemoryRouter>);
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '취소' }).pop() as HTMLElement); });
    return { request, alert };
  };
  it('확인창을 띄운 사이 입금이 확인됐으면 취소를 보내지 않는다', async () => {
    const { request, alert } = await press({ status: 'CONFIRMED' });
    expect(alert.mock.calls[0][0]).toContain('그사이 예약이 바뀌어 보내지 않았습니다');
    expect(request).not.toHaveBeenCalled();
  });
  it('입금 확인 전인 줄에 실제 예약이 이미 있으면 보내지 않는다', async () => {
    state.rows.bookings = [['W', { status: 'CONFIRMED', captureID: 'C' }]];
    state.latest = null;
    const { request, alert } = await press(null);
    expect(alert.mock.calls[0][0]).toContain('실제 예약이 이미 있어');
    expect(request).not.toHaveBeenCalled();
  });
  it('그대로면 보낸다', async () => {
    const { request, alert } = await press(null);
    expect(alert).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
  });
});

describe('신청·문의 화면', () => {
  it('할 일에서 누른 문의가 필터와 상관없이 맨 위에 열린다', () => {
    const row = (id: string, status: string): Row => [id, { email: `${id}@example.invalid`, status, vehicle: 'bus' }];
    state.rows.charter_inquiries = [row('first', 'NEW'), row('target', 'responded')];
    render(<MemoryRouter initialEntries={['/admin/claims?tab=inquiries&focus=target']}><AdminClaims /><Where /></MemoryRouter>);
    const shown = screen.getAllByText(/@example\.invalid/).map((n) => n.textContent);
    expect(shown).toEqual(['target@example.invalid', 'first@example.invalid']);
    expect(screen.getByText('방금 누른 문의')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /무료 신청/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/claims?tab=claims');
  });
});
