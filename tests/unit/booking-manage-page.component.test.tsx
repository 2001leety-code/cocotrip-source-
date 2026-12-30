// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/no-explicit-any -- fetch 응답 모킹 스캐폴딩. */
/**
 * /booking/manage 페이지 (2026-10-23, 후속 ②a 리뷰 P2).
 * 잠그는 것: 해시 토큰 읽고 주소창에서 제거 · 취소 409 → 최신 상태 재조회 + 안내(오류 화면 아님) ·
 *   5xx → 오류 화면의 "다시 조회"는 조회만 재시도(취소 재전송 없음) · 202 → 확인 중 · 401 → 링크 무효.
 *   ②b: canModify 면 날짜 변경 → 성공 응답의 새 토큰으로 state 토큰 교체 후 새 토큰으로 재조회(해시 미반영) ·
 *   메일 성공/실패 문구 분기.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../src/i18n/locales/en.json';
import ko from '../../src/i18n/locales/ko.json';
import { MEETING_POINT } from '../../api/_shared/booking-details.js';

void React;

const copy = en.bookingManage;
// 화면 언어(기본 en). 서울 나이트투어 집합 장소 시험만 ko 로 바꾼다 — beforeEach 가 en 으로 되돌린다.
const langState = vi.hoisted(() => ({ lang: 'en' as 'en' | 'ko' }));
const manageFetchMock = vi.hoisted(() => vi.fn<(path: string, opts: any) => Promise<any>>());
vi.mock('@/lib/manageFetch', () => ({ manageFetch: (path: string, opts: any) => manageFetchMock(path, opts) }));
// 날짜 변경 모달(②b)이 회원 모드용 authFetch 를 import 한다 — 게스트 페이지 테스트에서는 호출되면 안 된다.
const authFetchMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/authFetch', () => ({ authFetch: authFetchMock }));
const account = vi.hoisted(() => ({ user: null as { uid: string } | null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: account.user, loading: false }) }));
const observeAuth = vi.hoisted(() => vi.fn<(next: (user: typeof account.user) => void) => () => void>(() => vi.fn()));
vi.mock('@/lib/firebase-auth', () => ({ auth: {
  authStateReady: async () => {}, get currentUser() { return account.user; }, onAuthStateChanged: observeAuth,
} }));
vi.mock('@/components/AuthRequired', () => ({ AuthRequired: () => null }));
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: langState.lang, t: langState.lang === 'ko' ? ko : en, changeLanguage: vi.fn() }),
}));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('@/sections/Header', () => ({ Header: () => <div data-testid="header" /> }));
vi.mock('@/sections/Footer', () => ({ Footer: () => <div data-testid="footer" /> }));

const BookingManagePage = (await import('../../src/pages/BookingManagePage')).default;
const BookingChatPage = (await import('../../src/pages/BookingChatPage')).default;
const { kstDatePlusDays } = await import('../../src/lib/bookingDateChange');
const dc = en.bookingDateChange;

const BOOKING = {
  bookingID: 'ORD-1', bookingRef: 'CT-77', label: 'Gyeongbok Tour', tourDate: '2099-12-31', tourTime: '10:00', paxCount: 2,
  pickupLocation: 'Myeongdong', vehicleType: 'van', amountUSD: '100.00', currency: 'USD', status: 'CONFIRMED',
  canRefund: true, refundPercent: 100, maskedEmail: 'gu…＠example.com',
};
const reply = (status: number, body: any) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const lookupOk = (over: Record<string, any> = {}) => reply(200, { ok: true, data: { ...BOOKING, ...over } });

const calls = (path: string) => manageFetchMock.mock.calls.filter(([p]) => p === path);

// 확인 창을 열 때 최신 상태를 조용히 한 번 더 읽는다(다른 기기에서 날짜를 바꿨을 수 있다) — 그 응답까지 순서대로 넣는다.
async function openAndConfirm() {
  const before = calls('/api/booking-manage').length;
  fireEvent.click(await screen.findByRole('button', { name: copy.bmCancelCta }));
  await waitFor(() => expect(calls('/api/booking-manage')).toHaveLength(before + 1));
  fireEvent.click(await screen.findByRole('button', { name: copy.bmConfirmCta }));
}

function renderPage() {
  window.history.replaceState(null, '', '/booking/manage#t=TOKEN-1');
  return render(<MemoryRouter initialEntries={['/booking/manage']}><BookingManagePage /></MemoryRouter>);
}

beforeEach(() => {
  cleanup();
  manageFetchMock.mockReset();
  authFetchMock.mockReset();
  account.user = null;
  langState.lang = 'en';
});

describe('guest messenger return', () => {
  const chatId = 'sess_b' + 'x'.repeat(43);
  const booking = lookupOk({ chat: { unread: false } });
  function visit() {
    window.history.replaceState(null, '', '/booking/manage#t=FIRST');
    manageFetchMock.mockResolvedValue(booking);
    authFetchMock.mockResolvedValue(reply(200, { ok: true, data: {
      chatId, messages: [], trip: { date: BOOKING.tourDate, service: BOOKING.label }, turn: 'ai', phones: [],
    } }));
    return render(<BrowserRouter><Routes>
      <Route path="/booking/manage" element={<BookingManagePage />} />
      <Route path="/messages/:chatId" element={<BookingChatPage />} />
    </Routes></BrowserRouter>);
  }
  async function message() {
    fireEvent.click(await screen.findByRole('button', { name: 'Message us' }));
    return screen.findByRole('button', { name: 'Back' });
  }
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it.each(['arrow', 'phone'])('returns to the booking via %s without persisting the key', async (via) => {
    const storage = vi.spyOn(Storage.prototype, 'setItem');
    const push = vi.spyOn(history, 'pushState');
    const replace = vi.spyOn(history, 'replaceState');
    visit();
    const back = await message();
    expect(location.pathname).toBe('/messages/' + chatId);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(authFetchMock.mock.calls[1][1].body)).toMatchObject({ chatId });
    expect(authFetchMock.mock.calls[1][1].body).not.toContain('FIRST');
    if (via === 'arrow') fireEvent.click(back);
    else window.history.back();
    expect(await screen.findByText(BOOKING.bookingRef)).toBeTruthy();
    expect(calls('/api/booking-manage').map(([, args]) => args.manageToken)).toEqual(['FIRST', 'FIRST']);
    expect(location.hash).toBe('');
    for (const call of storage.mock.calls) {
      expect(call).toEqual(['ct_guest_chat', 'guest']);
      expect(call[1]).not.toContain('FIRST');
    }
    // Exclude the test's initial mail link.
    expect(JSON.stringify([...push.mock.calls, ...replace.mock.calls.slice(1)])).not.toContain('FIRST');
  });

  it('replaces the old key when a new link opens, including on the same route', async () => {
    visit();
    await message();
    act(() => {
      history.pushState(null, '', '/booking/manage#t=SECOND');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByText(BOOKING.bookingRef);
    act(() => { location.hash = 't=THIRD'; });
    await waitFor(() => expect(location.hash).toBe(''));
    fireEvent.click(await message());
    await screen.findByText(BOOKING.bookingRef);
    expect(calls('/api/booking-manage').map(([, args]) => args.manageToken)).toEqual(['FIRST', 'SECOND', 'THIRD', 'THIRD']);
  });

  it('drops the key on sign-in during chat', async () => {
    visit();
    const back = await message();
    account.user = { uid: 'other' };
    fireEvent.click(back);
    expect(await screen.findByText(copy.bmInvalid)).toBeTruthy();
    expect(calls('/api/booking-manage')).toHaveLength(1);
  });

  it('does not restore a key after switching accounts and switching back', async () => {
    account.user = { uid: 'original' };
    visit();
    const back = await message();
    const notify = observeAuth.mock.calls.at(-1)![0];
    notify({ uid: 'other' });
    fireEvent.click(back);
    expect(await screen.findByText(copy.bmInvalid)).toBeTruthy();
    expect(calls('/api/booking-manage')).toHaveLength(1);
  });

  it('does not reuse a key after returning and cancelling', async () => {
    const page = visit();
    fireEvent.click(await message());
    await screen.findByText(BOOKING.bookingRef);
    manageFetchMock.mockResolvedValueOnce(booking).mockResolvedValueOnce(reply(200, { ok: true }));
    await openAndConfirm();
    await screen.findByText(copy.bmResultCanceled);
    page.unmount();
    render(<BrowserRouter><BookingManagePage /></BrowserRouter>);
    expect(await screen.findByText(copy.bmInvalid)).toBeTruthy();
    expect(calls('/api/booking-manage')).toHaveLength(3);
  });

  it('returns with the replacement from a date change', async () => {
    const tourDate = kstDatePlusDays(40);
    manageFetchMock.mockResolvedValueOnce(lookupOk({ canModify: true }))
      .mockResolvedValueOnce(reply(200, { ok: true, data: { tourDate, manageToken: 'ROTATED', emailSent: true } }));
    visit();
    fireEvent.click(await screen.findByRole('button', { name: dc.bdcButton }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(dc.bdcNew), { target: { value: tourDate } });
    fireEvent.click(dialog.getByRole('button', { name: dc.bdcSubmit }));
    fireEvent.click(await message());
    await screen.findByText(BOOKING.bookingRef);
    expect(calls('/api/booking-manage').map(([, args]) => args.manageToken)).toEqual(['FIRST', 'ROTATED', 'ROTATED']);
  });
});

// 2026-12-14 (PR #1585): 서울 나이트투어 = "픽업: <손님 호텔>" 대신 집합 장소(운영자 승인 문구 = api MEETING_POINT).
describe('/booking/manage — Seoul Night Tour meeting point', () => {
  const HOTEL = 'Sample Hotel Myeongdong';
  for (const productType of ['tour_seoul_night', 'tour-seoul-night']) {
    for (const lang of ['ko', 'en'] as const) {
      it(`${productType} · ${lang}: meeting point label + note, not the guest hotel`, async () => {
        langState.lang = lang;
        manageFetchMock.mockResolvedValueOnce(lookupOk({ productType, pickupLocation: HOTEL }));
        renderPage();
        expect(await screen.findByText(MEETING_POINT[lang].label)).toBeTruthy();
        expect(screen.getByText(MEETING_POINT[lang].note)).toBeTruthy();
        expect(screen.queryByText(HOTEL)).toBeNull();
        expect(screen.queryByText((lang === 'ko' ? ko : en).bookingManage.bmPickup)).toBeNull();
      });
    }
  }

  it('night tour without a hotel still shows the meeting point', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk({ productType: 'tour_seoul_night', pickupLocation: '' }));
    renderPage();
    expect(await screen.findByText(MEETING_POINT.en.note)).toBeTruthy();
  });

  it('charter booking still shows the pickup label + hotel', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk({ productType: 'charter_seoul_city', pickupLocation: HOTEL }));
    renderPage();
    expect(await screen.findByText(HOTEL)).toBeTruthy();
    expect(screen.getByText(copy.bmPickup)).toBeTruthy();
    expect(screen.queryByText(MEETING_POINT.en.label)).toBeNull();
  });
});

// 2026-12-14: 추정가 예약 = 내 예약과 같은 정산 안내 한 줄(mypage.estimateBadge).
describe('/booking/manage — estimate reconciliation line', () => {
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: shown only when the API marks the booking`, async () => {
      langState.lang = lang;
      const badge = (lang === 'ko' ? ko : en).mypage.estimateBadge;
      manageFetchMock.mockResolvedValueOnce(lookupOk({ requiresReconciliation: true }));
      renderPage();
      expect(await screen.findByText(badge)).toBeTruthy();
      cleanup();
      manageFetchMock.mockResolvedValueOnce(lookupOk());
      renderPage();
      await screen.findByText('CT-77');
      expect(screen.queryByText(badge)).toBeNull();
    });
  }
});

describe('/booking/manage', () => {
  it('reads #t=, strips it from the address bar, looks the booking up with the token', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk());
    renderPage();
    expect(await screen.findByText('CT-77')).toBeTruthy();
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/booking/manage');
    expect(manageFetchMock).toHaveBeenCalledWith('/api/booking-manage', { manageToken: 'TOKEN-1' });
  });

  it('no token → invalid-link message, no request', async () => {
    window.history.replaceState(null, '', '/booking/manage');
    render(<MemoryRouter><BookingManagePage /></MemoryRouter>);
    expect(await screen.findByText(copy.bmInvalid)).toBeTruthy();
    expect(manageFetchMock).not.toHaveBeenCalled();
  });

  it('cancel 409 → reloads the latest status and shows the conflict notice (not the error screen)', async () => {
    manageFetchMock
      .mockResolvedValueOnce(lookupOk())
      .mockResolvedValueOnce(lookupOk())
      .mockResolvedValueOnce(reply(409, { ok: false, code: 'NO_REFUND', error: 'closed' }))
      .mockResolvedValueOnce(lookupOk({ canRefund: false, refundPercent: 0 }));
    renderPage();
    await openAndConfirm();
    expect(await screen.findByText(copy.bmCancelConflict)).toBeTruthy();
    expect(calls('/api/booking-manage')).toHaveLength(3);
    expect(calls('/api/cancelBooking')).toHaveLength(1);
    expect(calls('/api/cancelBooking')[0][1]).toEqual({ manageToken: 'TOKEN-1', body: { bookingID: 'ORD-1', tourDate: '2099-12-31', reason: '' } });
    expect(screen.queryByText(copy.bmResultError)).toBeNull();
    expect(screen.queryByRole('button', { name: copy.bmCancelCta })).toBeNull();
  });

  it('the refund already failed (409 REFUND_DELAYED) → says it is delayed, not "already handled"', async () => {
    manageFetchMock
      .mockResolvedValueOnce(lookupOk())
      .mockResolvedValueOnce(lookupOk())
      .mockResolvedValueOnce(reply(409, { ok: false, code: 'REFUND_DELAYED', error: 'x' }))
      .mockResolvedValueOnce(lookupOk({ canRefund: false, refundPercent: 0 }));
    renderPage();
    await openAndConfirm();
    expect(await screen.findByText(copy.bmRefundDelayedNote)).toBeTruthy();
    expect(screen.queryByText(copy.bmCancelConflict)).toBeNull();
  });

  it('cancel 5xx → error screen; "check again" retries the lookup only (no second cancel)', async () => {
    manageFetchMock
      .mockResolvedValueOnce(lookupOk())
      .mockResolvedValueOnce(lookupOk())
      .mockResolvedValueOnce(reply(500, { ok: false, code: 'INTERNAL_ERROR' }))
      .mockResolvedValueOnce(lookupOk({ status: 'CANCELED', canRefund: false }));
    renderPage();
    await openAndConfirm();
    fireEvent.click(await screen.findByRole('button', { name: copy.bmRetryLookup }));
    expect(await screen.findByText(copy.bmStatusCanceled)).toBeTruthy();
    expect(calls('/api/cancelBooking')).toHaveLength(1);
    expect(calls('/api/booking-manage')).toHaveLength(3);
  });

  it('network failure on the first lookup → error screen with "check again"', async () => {
    manageFetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(lookupOk());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: copy.bmRetryLookup }));
    expect(await screen.findByText('CT-77')).toBeTruthy();
  });

  it('202 → pending message; 401 → invalid link', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk()).mockResolvedValueOnce(lookupOk()).mockResolvedValueOnce(reply(202, { ok: false, code: 'REFUND_PENDING_VERIFICATION' }));
    renderPage();
    await openAndConfirm();
    expect(await screen.findByText(copy.bmResultPending)).toBeTruthy();

    cleanup();
    manageFetchMock.mockReset();
    manageFetchMock.mockResolvedValueOnce(lookupOk()).mockResolvedValueOnce(lookupOk()).mockResolvedValueOnce(reply(401, { ok: false, code: 'AUTH_REQUIRED' }));
    renderPage();
    await openAndConfirm();
    await waitFor(() => expect(screen.getByText(copy.bmInvalid)).toBeTruthy());
    expect(calls('/api/booking-manage')).toHaveLength(2);
  });

  it('date changed on another device: opening the cancel dialog shows the latest refund, not the old 100%', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk()).mockResolvedValueOnce(lookupOk({ canRefund: false, refundPercent: 0 }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: copy.bmCancelCta }));
    await waitFor(() => expect(screen.queryByText(copy.bmConfirmBody.replace('{percent}', '100'))).toBeNull());
    expect((screen.getByRole('button', { name: copy.bmConfirmCta }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('date changed on another device: the old link no longer works → the invalid-link message instead of the refund promise', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk()).mockResolvedValueOnce(reply(401, { ok: false, code: 'AUTH_REQUIRED' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: copy.bmCancelCta }));
    expect(await screen.findByText(copy.bmInvalid)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls('/api/cancelBooking')).toHaveLength(0);
  });

  it('the quiet re-check fails → the dialog stays as it was (the server decides on the cancel)', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(reply(200, { ok: true }));
    renderPage();
    await openAndConfirm();
    expect(await screen.findByText(copy.bmResultCanceled)).toBeTruthy();
  });
});

describe('/booking/manage — date change (②b)', () => {
  async function changeDate(modifyReply: any, refetch: any) {
    const NEW = kstDatePlusDays(40);
    manageFetchMock
      .mockResolvedValueOnce(lookupOk({ canModify: true }))
      .mockResolvedValueOnce(modifyReply)
      .mockResolvedValueOnce(refetch);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: dc.bdcButton }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(dc.bdcNew), { target: { value: NEW } });
    fireEvent.click(within(dialog).getByRole('button', { name: dc.bdcSubmit }));
    return NEW;
  }

  it('closing the date-change dialog returns focus to the "Change date" button', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk({ canModify: true }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: dc.bdcButton }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: dc.bdcButton })));
  });

  // Astra r3 — 저장 뒤 재조회 동안 버튼이 사라진다 → 재조회가 끝난 뒤 복귀(모달 언마운트 시점이 아니라).
  async function saveWithSlowRefetch(refetchBody: Record<string, any>) {
    const NEW = kstDatePlusDays(40);
    let release: () => void = () => {};
    const slow = new Promise<any>((r) => { release = () => r(lookupOk({ tourDate: NEW, ...refetchBody })); });
    manageFetchMock
      .mockResolvedValueOnce(lookupOk({ canModify: true }))
      .mockResolvedValueOnce(reply(200, { ok: true, data: { tourDate: NEW, manageToken: 'TOKEN-2', emailSent: true } }))
      .mockImplementationOnce(() => slow);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: dc.bdcButton }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(dc.bdcNew), { target: { value: NEW } });
    fireEvent.click(within(dialog).getByRole('button', { name: dc.bdcSubmit }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(calls('/api/booking-manage')).toHaveLength(2));
    // 재조회 중 — 버튼 없음
    expect(screen.queryByRole('button', { name: dc.bdcButton })).toBeNull();
    release();
    return NEW;
  }

  it('after save, focus lands on "Change date" once the re-fetch has finished', async () => {
    await saveWithSlowRefetch({ canModify: true });
    const btn = await screen.findByRole('button', { name: dc.bdcButton });
    await waitFor(() => expect(document.activeElement).toBe(btn));
  });

  it('after save, if the re-fetched booking can no longer be changed, focus falls back to the status notice', async () => {
    const NEW = await saveWithSlowRefetch({ canModify: false });
    const notice = await screen.findByText(dc.bdcSavedGuestMailSent.replace('{date}', NEW));
    await waitFor(() => expect(document.activeElement).toBe(notice));
    expect(screen.queryByRole('button', { name: dc.bdcButton })).toBeNull();
  });

  it('no button when canModify is false', async () => {
    manageFetchMock.mockResolvedValueOnce(lookupOk({ canModify: false }));
    renderPage();
    await screen.findByText('CT-77');
    expect(screen.queryByRole('button', { name: dc.bdcButton })).toBeNull();
  });

  it('success → state token swapped to the new one, booking re-fetched with it, hash stays empty, mail-sent notice', async () => {
    const NEW = kstDatePlusDays(40);
    await changeDate(
      reply(200, { ok: true, data: { tourDate: NEW, manageToken: 'TOKEN-2', emailSent: true } }),
      lookupOk({ tourDate: NEW, canModify: true }),
    );
    expect(await screen.findByText(dc.bdcSavedGuestMailSent.replace('{date}', NEW))).toBeTruthy();
    const modify = calls('/api/modifyBooking');
    expect(modify).toHaveLength(1);
    expect(modify[0][1].manageToken).toBe('TOKEN-1');
    await waitFor(() => expect(calls('/api/booking-manage').at(-1)![1]).toEqual({ manageToken: 'TOKEN-2' }));
    expect(window.location.hash).toBe('');
    expect(authFetchMock).not.toHaveBeenCalled();
  });

  it('mail failed → the "keep managing here, we will resend" notice (never claims the mail went out)', async () => {
    const NEW = kstDatePlusDays(40);
    await changeDate(
      reply(200, { ok: true, data: { tourDate: NEW, manageToken: 'TOKEN-2', emailSent: false } }),
      lookupOk({ tourDate: NEW, canModify: true }),
    );
    expect(await screen.findByText(dc.bdcSavedGuestMailFailed.replace('{date}', NEW))).toBeTruthy();
    expect(screen.queryByText(dc.bdcSavedGuestMailSent.replace('{date}', NEW))).toBeNull();
  });
});
