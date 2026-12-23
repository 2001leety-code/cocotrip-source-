// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-explicit-any -- fetch 응답 모킹 스캐폴딩. */
/**
 * 마이페이지 예약 — 날짜 변경 저장 뒤 초점 복귀 (2026-10-23, 후속 ②b Astra r3).
 * 저장하면 목록이 로딩 화면으로 바뀌었다 돌아온다(카드 언마운트) → 모달 언마운트 시점의 복귀는 대상이 없다.
 * 잠그는 것: 재조회가 끝난 뒤 그 예약 카드의 "수정" 버튼에 초점 · 카드 버튼이 없으면 목록 컨테이너로 폴백.
 * + 예약 상세(2026-12-14, PR #1585): 서울 나이트투어는 "픽업: <손님 호텔>" 대신 집합 장소(api MEETING_POINT 문구).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import en from '../../src/i18n/locales/en.json';
import { MEETING_POINT } from '../../api/_shared/booking-details.js';

void React;

const authFetchMock = vi.hoisted(() => vi.fn<(path: string, init?: any) => Promise<any>>());
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'm@example.com' }, loading: false }) }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }));
vi.mock('../../src/lib/authFetch', () => ({
  authFetch: (path: string, init?: any) => authFetchMock(path, init),
  authDownload: vi.fn(),
}));

const { MyBookingsTab } = await import('../../src/components/MyBookingsTab');
const { getWizardI18n } = await import('../../src/components/charter/wizard-i18n');
const { kstDatePlusDays } = await import('../../src/lib/bookingDateChange');
const { withDeadline } = await import('../../src/lib/bookingDeadline');

const dc = en.bookingDateChange;
const i18n = getWizardI18n('en');
const CURRENT = kstDatePlusDays(30);
const NEW = kstDatePlusDays(40);

function booking(over: Record<string, any> = {}) {
  return {
    id: 'B1', bookingRef: 'CT-B1', status: 'CONFIRMED', productType: 'tour_gyeongbok', tourDate: CURRENT,
    pickupLocation: '', dropoffLocation: '', paxCount: 2, vehicleType: 'van', amountKRW: 135000, amountUSD: '100.00',
    createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: false, canModify: true, refundPercent: 0,
    hoursUntilTour: 720, ...over,
  };
}
const list = (bookings: any[]) => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { bookings } }) });

function cardModifyButton(): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find(
    (b) => b.className.includes('customer-booking-action') && (b.textContent || '').includes(i18n.mbModifyBtn),
  ) as HTMLButtonElement | undefined;
}

/** 목록(즉시) → 수정 → 날짜 변경 → 저장 → 재조회(늦게 resolve). release() 로 재조회를 끝낸다. */
async function saveWithSlowReload(reloaded: any[]) {
  let release: () => void = () => {};
  const slow = new Promise<any>((r) => { release = () => r(list(reloaded)); });
  let listCalls = 0;
  authFetchMock.mockImplementation(async (path: string) => {
    if (path.startsWith('/api/my-bookings')) {
      listCalls += 1;
      return listCalls === 1 ? list([booking()]) : slow;
    }
    if (path === '/api/modifyBooking') {
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { tourDate: NEW, emailSent: true, ignored: [] } }) };
    }
    throw new Error(`unexpected ${path}`);
  });
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
  await waitFor(() => expect(cardModifyButton()).toBeTruthy());
  fireEvent.click(cardModifyButton()!);
  fireEvent.click(await screen.findByRole('button', { name: dc.bdcButton }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(dc.bdcNew), { target: { value: NEW } });
  fireEvent.click(within(dialog).getByRole('button', { name: dc.bdcSubmit }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(listCalls).toBe(2));
  expect(cardModifyButton()).toBeUndefined(); // 재조회 중 — 카드 없음
  return release;
}

beforeEach(() => { authFetchMock.mockReset(); });
afterEach(() => cleanup());

describe('MyBookingsTab — focus after a saved date change', () => {
  it('returns focus to that booking card’s "Modify" button once the list has re-loaded', async () => {
    const release = await saveWithSlowReload([booking({ tourDate: NEW })]);
    release();
    await waitFor(() => expect(cardModifyButton()).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(cardModifyButton()));
  });

  it('falls back to the bookings container when the card button is gone after the re-load', async () => {
    const release = await saveWithSlowReload([booking({ tourDate: NEW, canModify: false })]);
    release();
    await waitFor(() => expect(document.querySelector('.customer-bookings-root')).toBeTruthy());
    expect(cardModifyButton()).toBeUndefined();
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.customer-bookings-root')));
  });
});

describe('MyBookingsTab — a booking whose date cannot be moved online (no seat record)', () => {
  it.each([[false, false], [true, true], [undefined, true]])('canChangeDate=%s → date button %s; the note form stays open either way', async (canChangeDate, shown) => {
    authFetchMock.mockImplementation(async () => list([booking({ productType: 'airport_seoul_central', canChangeDate })]));
    render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
    await waitFor(() => expect(cardModifyButton()).toBeTruthy());
    fireEvent.click(cardModifyButton()!);
    expect(await screen.findByRole('button', { name: i18n.modifySaveBtn })).toBeTruthy();
    expect(!!screen.queryByRole('button', { name: dc.bdcButton })).toBe(shown);
    expect(!!screen.queryByText(dc.bdcErrNoSeatRecord)).toBe(!shown);
  });
});

describe('MyBookingsTab — a booking that cannot be cancelled online (QR transfer, old Braintree)', () => {
  it('no cancel or modify button; the contact line instead, in the list and in the details', async () => {
    const text = dc.bdcCancelByContact;
    authFetchMock.mockImplementation(async () => list([booking({ canRefund: false, canModify: false, contactNote: 'contact' })]));
    render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(cardModifyButton()).toBeUndefined();
    expect(screen.queryByText(i18n.mbRefundWindowClosed || 'Refund/modify window closed')).toBeNull();
    fireEvent.click(document.querySelector('.customer-booking-card') as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(text)).toBeTruthy();
    expect(within(dialog).queryByText(i18n.mbDetailRefundClosed || 'x')).toBeNull();
  });
});

describe('MyBookingsTab — left open past the free-cancel deadline', () => {
  const badge = () => screen.queryByText(i18n.mbRefundBadge(100));
  const cancelButton = () => Array.from(document.querySelectorAll('button')).find((b) => b.className.includes('customer-booking-action') && (b.textContent || '').includes(i18n.mbCancelBtn));
  const openTab = async (ms: number) => {
    authFetchMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/my-bookings')) return list([booking({ canRefund: true, refundPercent: 100, windowClosesInMs: ms })]);
      throw new Error(`unexpected ${path}`);
    });
    render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
    await waitFor(() => expect(cancelButton()).toBeTruthy());
    expect(badge()).toBeTruthy();
  };

  it('buttons and the 100% badge disappear at the deadline without a reload', async () => {
    await openTab(400);
    await waitFor(() => expect(cancelButton()).toBeUndefined(), { timeout: 3000 });
    expect(badge()).toBeNull();
    expect(cardModifyButton()).toBeUndefined();
  });

  it('an open cancel dialog stops promising the refund and cannot be confirmed', async () => {
    await openTab(600);
    fireEvent.click(cancelButton()!);
    const confirm = screen.getByRole('button', { name: i18n.mbCancelModalConfirm }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    await waitFor(() => expect(confirm.disabled).toBe(true), { timeout: 3000 });
    expect(screen.getAllByText(i18n.mbDetailRefundClosed || '').length).toBeGreaterThan(0);
    fireEvent.click(confirm);
    expect(authFetchMock.mock.calls.filter(([p]) => p === '/api/cancelBooking')).toHaveLength(0);
  });
});

describe('MyBookingsTab — changed on another device while this list was open', () => {
  const cancelButton = () => Array.from(document.querySelectorAll('button')).find((b) => b.className.includes('customer-booking-action') && (b.textContent || '').includes(i18n.mbCancelBtn));
  const open = booking({ canRefund: true, refundPercent: 100, windowClosesInMs: 3_600_000 });
  const moved = booking({ canRefund: false, canModify: false, tourDate: NEW });
  async function show(second: any) {
    let n = 0;
    authFetchMock.mockImplementation(async (path: string) => {
      if (!path.startsWith('/api/my-bookings')) throw new Error(`unexpected ${path}`);
      n += 1;
      if (n === 1) return list([open]);
      if (second instanceof Error) throw second;
      return list([second]);
    });
    render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
    await waitFor(() => expect(cancelButton()).toBeTruthy());
  }

  it('opening the cancel dialog reads the booking again: the old 100% promise is gone and it cannot be confirmed', async () => {
    await show(moved);
    fireEvent.click(cancelButton()!);
    const confirm = screen.getByRole('button', { name: i18n.mbCancelModalConfirm }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(true));
  });

  it('the re-check fails: the dialog stays usable (the server decides)', async () => {
    await show(new Error('offline'));
    fireEvent.click(cancelButton()!);
    await waitFor(() => expect(authFetchMock.mock.calls).toHaveLength(2));
    expect((screen.getByRole('button', { name: i18n.mbCancelModalConfirm }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('coming back to the screen after a while refreshes the list by itself, but not on every glance', async () => {
    await show(moved);
    const clock = vi.spyOn(Date, 'now');
    const at = new Date().getTime();
    clock.mockReturnValue(at + 5_000);
    window.dispatchEvent(new Event('focus'));
    expect(authFetchMock.mock.calls).toHaveLength(1);
    clock.mockReturnValue(at + 61_000);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(cancelButton()).toBeUndefined());
    expect(authFetchMock.mock.calls).toHaveLength(2);
    clock.mockRestore();
  });

  it('the edit window opened before the deadline loses its date and save buttons after it', async () => {
    authFetchMock.mockImplementation(async () => list([booking({ canRefund: true, refundPercent: 100, windowClosesInMs: 700 })]));
    render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language="en" /></MemoryRouter>);
    await waitFor(() => expect(cardModifyButton()).toBeTruthy());
    fireEvent.click(cardModifyButton()!);
    expect(await screen.findByRole('button', { name: dc.bdcButton })).toBeTruthy();
    const save = screen.getByRole('button', { name: i18n.modifySaveBtn }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await waitFor(() => expect(save.disabled).toBe(true), { timeout: 3000 });
    expect(screen.queryByRole('button', { name: dc.bdcButton })).toBeNull();
    expect(screen.getByText(dc.bdcErrWindowClosed)).toBeTruthy();
  });
});

describe('withDeadline — a slow answer', () => {
  it('counts from the moment the answer arrived, but a slow answer cannot stretch the refund promise', () => {
    const b = { canRefund: true, refundPercent: 100, windowClosesInMs: 60_000 };
    expect(withDeadline(b, 1_000, 1_400).closesAt).toBe(61_400);
    expect(withDeadline(b, 1_000, 31_000).closesAt).toBe(64_000);
    expect(withDeadline({ ...b, windowClosesInMs: null }, 1_000, 1_400).closesAt).toBeNull();
  });
});

describe('MyBookingsTab detail — Seoul Night Tour meeting point', () => {
  const HOTEL = 'Sample Hotel Myeongdong';
  async function openDetail(b: any, language: 'ko' | 'en') {
    authFetchMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/my-bookings')) return list([b]);
      throw new Error(`unexpected ${path}`);
    });
    render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language={language} /></MemoryRouter>);
    await waitFor(() => expect(document.querySelector('.customer-booking-card')).toBeTruthy());
    fireEvent.click(document.querySelector('.customer-booking-card') as HTMLElement);
    return screen.findByRole('dialog');
  }

  for (const productType of ['tour_seoul_night', 'tour-seoul-night']) {
    for (const lang of ['ko', 'en'] as const) {
      it(`${productType} · ${lang}: meeting point label + note, not the guest hotel`, async () => {
        const dialog = await openDetail(booking({ productType, pickupLocation: HOTEL }), lang);
        expect(within(dialog).getByText(MEETING_POINT[lang].label)).toBeTruthy();
        expect(within(dialog).getByText(MEETING_POINT[lang].note)).toBeTruthy();
        expect(within(dialog).queryByText(HOTEL)).toBeNull();
        expect(within(dialog).queryByText(getWizardI18n(lang).mbDetailPickup || 'Pickup')).toBeNull();
      });
    }
  }

  it('night tour without a hotel still shows the meeting point', async () => {
    const dialog = await openDetail(booking({ productType: 'tour_seoul_night', pickupLocation: '' }), 'en');
    expect(within(dialog).getByText(MEETING_POINT.en.note)).toBeTruthy();
  });

  it('charter booking still shows the pickup label + hotel', async () => {
    const dialog = await openDetail(booking({ productType: 'charter_seoul_city', pickupLocation: HOTEL }), 'en');
    expect(within(dialog).getByText(HOTEL)).toBeTruthy();
    expect(within(dialog).getByText(i18n.mbDetailPickup || 'Pickup')).toBeTruthy();
    expect(within(dialog).queryByText(MEETING_POINT.en.label)).toBeNull();
  });
});
