// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compareReservations, normalizeCsTicket, normalizeInquiry, normalizeReservation, sortWorkItems,
} from '../../api/_shared/adminAiOpsAggregate.js';
import { adminErrorText } from '@/lib/adminErrorText';

void React;

type Row = [string, Record<string, unknown>];
const state = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string; getIdToken: () => Promise<string> },
  rows: {} as Record<string, unknown>,
  signIn: null as unknown as () => Promise<void>,
  offline: false,
  resend: [] as (() => void)[],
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
  const source = (q: { name: string }) => state.rows[q.name];
  return {
    collection: (_db: unknown, name: string) => ({ name }),
    query: (c: unknown) => c, where: () => null, orderBy: () => null, limit: () => null, doc: () => ({}),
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
    updateDoc: vi.fn(), deleteDoc: vi.fn(), addDoc: vi.fn(), setDoc: vi.fn(), serverTimestamp: () => null,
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
    expect(trip('a', '2026-12-24', 1).deepLink).toBe('/admin/calendar?date=2026-12-24');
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
    // 로그인 화면은 관리 주소를 열었을 때 따로 받는다(AdminDoor.tsx).
    fireEvent.click(await screen.findByRole('button', { name: /구글로/ }));
    expect(screen.queryByText('x')).toBeNull();
    await waitFor(() => expect(state.signIn).toHaveBeenCalled());
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/ai-center?period=today');
  });

  it('운영자가 아닌 계정에는 안내만 보이고 안의 화면은 그리지 않는다', async () => {
    state.user = { email: 'someone@example.com' } as typeof state.user;
    render(<MemoryRouter initialEntries={['/admin/ai-center']}><AdminRoute><p>x</p></AdminRoute></MemoryRouter>);
    expect(await screen.findByText('관리자 권한이 필요합니다')).toBeInTheDocument();
    expect(screen.getByText('someone@example.com')).toBeInTheDocument();
    expect(screen.queryByText('x')).toBeNull();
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

describe('캘린더 상태 바꾸기', () => {
  it('확정에서 바로 취소로 갈 수 있고, 운행종료만으로 정산·정보 삭제를 말하지 않는다', () => {
    const row = (id: string, status: string): Row => [id, { tourDate: '2027-02-03', bookerName: id, productType: '가짜 투어', status }];
    state.rows.bookings = [row('A', 'CONFIRMED'), row('B', 'completed')];
    const confirm = vi.fn<(message: string) => boolean>(() => false);
    vi.stubGlobal('confirm', confirm);
    render(<MemoryRouter initialEntries={['/admin/calendar?date=2027-02-03']}><AdminCalendar /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '취소로 바꾸기' }));
    expect(confirm.mock.calls[0][0]).toContain('[확정]에서 [취소]');
    expect(confirm.mock.calls[0][0]).toContain('환불과 손님 안내는');
    expect(screen.getByRole('button', { name: '확정으로 되돌리기' })).toBeInTheDocument();
    expect(screen.queryByText(/파기됨|정산 완료/)).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('예약 읽기에 실패하면 막아 둔 일정이 있어도 날짜 창에서 실패를 말한다', () => {
    state.rows.bookings = 'fail';
    state.rows.calendar_blocks = [['X', { date: '2027-02-03', reason: '차량 정비' }]];
    render(<MemoryRouter initialEntries={['/admin/calendar?date=2027-02-03']}><AdminCalendar /></MemoryRouter>);
    expect(screen.getByText('예약 건수 확인 실패')).toBeInTheDocument();
    expect(screen.getByText('아래 말고 다른 일정이 더 있을 수 있습니다.')).toBeInTheDocument();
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
