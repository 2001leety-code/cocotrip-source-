// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-explicit-any -- fetch 응답 모킹 스캐폴딩. */
/** 환불 결과를 확인하는 중(202)이면 실패로 보이지 않고, 손님 언어로 안내하고, 다시 취소할 수 없게 최신 상태를 보인다 (2026-12-25). */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import en from '../../src/i18n/locales/en.json';

void React;
const authFetchMock = vi.hoisted(() => vi.fn<(path: string, init?: any) => Promise<any>>());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'm@example.com' }, loading: false }) }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }));
vi.mock('../../src/lib/authFetch', () => ({ authFetch: (path: string, init?: any) => authFetchMock(path, init), authDownload: vi.fn() }));

const { MyBookingsTab } = await import('../../src/components/MyBookingsTab');
const { getWizardI18n } = await import('../../src/components/charter/wizard-i18n');
const i18n = getWizardI18n('en');
afterEach(cleanup);

it('202 → 안내 한 줄, 목록은 "Processing", 취소 단추는 사라진다', async () => {
  let status = 'CONFIRMED';
  authFetchMock.mockImplementation(async (path: string) => {
    if (path.startsWith('/api/my-bookings')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { bookings: [{
        id: 'B1', bookingRef: 'CT-B1', status, productType: 'tour_gyeongbok', tourDate: '2099-12-31', pickupLocation: '', dropoffLocation: '', paxCount: 2, vehicleType: 'van',
        amountKRW: 135000, amountUSD: '100.00', createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: status === 'CONFIRMED', canModify: false, refundPercent: 100, hoursUntilTour: 7200,
      }] } }) };
    }
    status = 'REFUND_UNKNOWN';
    return { ok: true, status: 202, json: async () => ({ ok: false, code: 'REFUND_PENDING_VERIFICATION', error: '환불 처리를 확인 중입니다.' }) };
  });
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
  const cancelButton = await waitFor(() => {
    const found = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes(i18n.mbCancelBtn));
    expect(found).toBeTruthy();
    return found!;
  });
  fireEvent.click(cancelButton);
  fireEvent.click(await screen.findByText(i18n.mbCancelModalConfirm));
  await screen.findByText(en.bookingManage.bmStatusProcessing);
  expect(toast).toHaveBeenCalledWith(en.bookingManage.bmResultPending);
  expect(toast.error).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('REFUND_UNKNOWN');
  expect(Array.from(document.querySelectorAll('button')).some((b) => (b.textContent || '').includes(i18n.mbCancelBtn))).toBe(false);
});

it.each([
  ['PayPal 이 처리 중이면 "환불됨 ₩…" 이 아니라 처리 중이라고 한다', { status: 'CANCELED', refundPending: true }, en.bookingManage.bmRefundProcessing, '₩135,000 '],
  ['얼마인지 아직 말하지 않는 환불(직접 송금 전)도 처리 중이라고 한다', { status: 'CANCELED', refundPending: true, refundedAmount: 0 }, en.bookingManage.bmRefundProcessing, '₩0'],
  ['환불이 실패했으면 "Processing" 이 아니라 늦어진다고 한다', { status: 'REFUND_FAILED' }, en.bookingManage.bmRefundDelayedNote, en.bookingManage.bmStatusProcessing],
  ['일부 환불이 아직 처리 중이면 "일부 환불됨"이라고 하지 않는다', { status: 'REFUNDED', refundPending: true, refundedAmount: 54000 }, en.bookingManage.bmStatusProcessing, en.bookingManage.bmStatusPartlyRefunded],
  ['관리자가 일부만 환불했으면 영어 코드가 아니라 "일부 환불됨"', { status: 'REFUNDED', refundPartial: true, refundedAmount: 54000 }, en.bookingManage.bmStatusPartlyRefunded, 'REFUNDED'],
  ['자리가 없어 멈춘 예약은 아직 "확정"이 아니다', { status: 'CONFIRMED', seatPending: true }, en.bookingManage.bmStatusProcessing, i18n.statusConfirmed],
  ['일부 환불이 처리 중이면(PARTIALLY_REFUNDED) 아직 "일부 환불됨"이 아니다', { status: 'PARTIALLY_REFUNDED', refundPending: true, refundedAmount: 54000 }, en.bookingManage.bmStatusProcessing, en.bookingManage.bmStatusPartlyRefunded],
  ['덜 돌아간 취소 예약은 "취소됨"이 아니라 "일부 환불됨"', { status: 'CANCELED', refundPartial: true, refundedAmount: 54000 }, en.bookingManage.bmStatusPartlyRefunded, i18n.statusCanceled],
  ['전액 환불된 예약은 취소됨으로 보인다', { status: 'REFUNDED', refundedAmount: 0 }, i18n.statusCanceled, 'REFUNDED'],
])('%s', async (_name, state, shown, hidden) => {
  authFetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { bookings: [{
    id: 'B2', bookingRef: 'CT-B2', productType: 'tour_gyeongbok', tourDate: '2099-12-31', pickupLocation: '', dropoffLocation: '', paxCount: 2, vehicleType: 'van',
    amountKRW: 135000, amountUSD: '100.00', createdAt: null, canceledAt: null, refundedAmount: 135000, canRefund: false, canModify: false, refundPercent: 100, hoursUntilTour: 7200, ...state,
  }] } }) }));
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
  expect(await screen.findByText(shown)).toBeTruthy();
  expect((document.body.textContent || '').includes(`${i18n.mbRefundedAmount} ₩54,000`)).toBe('refundPartial' in state);
  expect(document.body.textContent).not.toContain(`${i18n.mbRefundedAmount} ₩135,000`);
  expect(document.body.textContent).not.toContain(hidden);
});

it.each([
  ['보통 예약', { status: 'CONFIRMED' }, true, 'steps'],
  ['전액 환불', { status: 'REFUNDED', closed: true }, false, 'canceled'],
  ['환불을 확인하는 중', { status: 'REFUND_UNKNOWN', closed: true }, false, ''],
  ['환불됐다고 적혔지만 PayPal 에서 끝난 것을 아직 못 봄', { status: 'REFUNDED', refundPending: true, closed: true }, false, ''],
  ['환불이 실패함', { status: 'REFUND_FAILED', closed: true }, false, ''],
  ['일부만 환불해 운행하는 예약', { status: 'REFUNDED', refundPartial: true, closed: false }, true, 'steps'],
  ['덜 돌아간 환불(운행 안 함)은 취소라고 하지 않는다', { status: 'REFUNDED', refundPartial: true, closed: true }, false, ''],
])('한 건을 눌러 연 창 — %s', async (_name, state, voucher, timeline) => {
  authFetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { bookings: [{
    id: 'B3', bookingRef: 'CT-B3', productType: 'tour_gyeongbok', tourDate: '2099-12-31', pickupLocation: '', dropoffLocation: '', paxCount: 2, vehicleType: 'van',
    amountKRW: 135000, amountUSD: '100.00', createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: false, canModify: false, refundPercent: 100, hoursUntilTour: 7200, ...state,
  }] } }) }));
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
  fireEvent.click(await screen.findByText('$100.00'));
  const modal = await waitFor(() => { const found = document.querySelector('.customer-booking-detail-modal'); expect(found).toBeTruthy(); return found!; });
  expect(Array.from(modal.querySelectorAll('button')).some((b) => (b.textContent || '').includes(i18n.mbDetailDownloadVoucher || 'Download Voucher'))).toBe(voucher);
  expect([!!modal.querySelector('.customer-booking-timeline'), !!modal.querySelector('.customer-booking-timeline-canceled')]).toEqual([timeline === 'steps', timeline === 'canceled']);
  expect((modal.textContent || '').includes(en.bookingManage.bmRefundDelayedNote)).toBe(state.status === 'REFUND_FAILED');
});

it.each([
  ['받은 달러가 예약 금액과 다르면 받은 금액', { paidUSD: 99.6 }, '$99.60 (about ₩135,000)'],
  ['옛 응답이면 예약 금액', {}, '$100.00 (about ₩135,000)'],
])('취소 창의 돌아올 금액: %s', async (_name, extra, shown) => {
  authFetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { bookings: [{
    id: 'B3', bookingRef: 'CT-B3', status: 'CONFIRMED', productType: 'tour_gyeongbok', tourDate: '2099-12-31', pickupLocation: '', dropoffLocation: '', paxCount: 2, vehicleType: 'van',
    amountKRW: 135000, amountUSD: '100.00', createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: true, canModify: false, refundPercent: 100, hoursUntilTour: 7200, ...extra,
  }] } }) }));
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
  await screen.findAllByText(/CT-B3|100\.00/);
  fireEvent.click(Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes(i18n.mbCancelBtn))!);
  await screen.findByText(i18n.mbCancelModalConfirm);
  expect(document.body.textContent).toContain(shown);
});

// 2026-12-29: 서버가 보기 토큰을 주면(스위치 켜짐) PDF 받기 대신 보기 전용 화면을 새 탭으로 연다.
it.each([['a.b+c', true], [undefined, false]])('보기 토큰 %s → 예약 보기 단추 %s', async (viewToken, link) => {
  authFetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { bookings: [{
    id: 'B4', bookingRef: 'CT-B4', productType: 'tour_gyeongbok', tourDate: '2099-12-31', pickupLocation: '', dropoffLocation: '', paxCount: 2, vehicleType: 'van', status: 'CONFIRMED',
    amountKRW: 135000, amountUSD: '100.00', createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: false, canModify: false, refundPercent: 100, hoursUntilTour: 7200, viewToken,
  }] } }) }));
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
  fireEvent.click(await screen.findByText('$100.00'));
  const a = screen.queryByRole('link', { name: 'View my booking' });
  expect(a?.getAttribute('href')).toBe(link ? '/booking/view#t=a.b%2Bc' : undefined);
  expect(screen.queryAllByRole('button').some((b) => (b.textContent || '').includes(i18n.mbDetailDownloadVoucher || 'Download Voucher'))).toBe(!link);
});
