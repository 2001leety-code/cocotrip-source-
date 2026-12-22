// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compareReservations, normalizeInquiry, normalizeReservation, sortWorkItems,
} from '../../api/_shared/adminAiOpsAggregate.js';
import { adminErrorText } from '@/lib/adminErrorText';

void React;

type Row = [string, Record<string, unknown>];
const state = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string; getIdToken: () => Promise<string> },
  rows: {} as Record<string, unknown>,
  signIn: null as unknown as () => Promise<void>,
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
    query: (c: unknown) => c, where: () => null, orderBy: () => null, doc: () => ({}),
    onSnapshot: (q: { name: string }, ok: (s: unknown) => void, fail: (e: Error) => void) => {
      const rows = source(q);
      if (rows === 'fail') fail(new Error('Missing or insufficient permissions.'));
      else ok(snap((rows || []) as Row[]));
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

function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
const owner = { uid: 'owner', email: '', getIdToken: async () => 'fake' };

beforeEach(() => {
  vi.stubEnv('VITE_ADMIN_EMAIL', 'owner@example.test');
  state.user = { ...owner, email: 'owner@example.test' };
  state.rows = {};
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

describe('결제 화면', () => {
  const payments = () => render(<MemoryRouter><AdminPayments /></MemoryRouter>);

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
