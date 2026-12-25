// @vitest-environment jsdom
/**
 * /admin/reconciliation — 재전송 후보 화면 (2026-10-23, PR-4).
 * 잠그는 것: 상태 배지(실패/결과 미상 + "수신 확인 필요") · 텔레그램 별도 표시 · 일괄 버튼 = "실패 N건 미완료 단계 재처리" ·
 *   일괄 replayed 0: 대상 없음 = 정보 / 전부 미완료 = 오류 / 1건↑ = 성공 · 단건 미완료 = 경고, 이미 완료 = 정보(성공 아님) ·
 *   후보 0 문구 "조회 N건 중 후보 0"(전체 정상 단정 금지) · 정산 대상은 알림 상태와 별도 구역.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;

const fetchMock = vi.fn();
const toastSpy = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
const authState = vi.hoisted(() => ({ user: { getIdToken: vi.fn(async () => 'synthetic-token') }, loading: false }));

vi.stubGlobal('fetch', fetchMock);
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('sonner', () => ({ Toaster: () => null, toast: toastSpy }));

const { default: AdminReconciliation } = await import('../../src/pages/AdminReconciliation');

const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const cand = (over: Record<string, unknown>) => ({
  bookingRef: null, productType: 'tour_gyeongbok', productLabel: '경복궁 투어', amountKRW: 135000, amountUSD: '100',
  userEmail: 'g@example.com', tourDate: '2026-11-20', provider: 'paypal', captureID: 'CAP', createdAt: '2026-10-21T00:00:00.000Z',
  requiresReconciliation: false, missingSteps: ['email'], lastFailureReason: null, telegram: 'complete', ...over,
});
const SCAN = {
  ok: true,
  data: {
    candidates: [cand({ bookingId: 'ORD-FAIL', state: 'failed' }), cand({ bookingId: 'ORD-UNK', state: 'unknown', telegram: 'missing' })],
    reconciliation: [],
    scanned: 12, rangeSince: '2026-05-03T11:51:00.000Z', rangeUntil: '2026-10-23T00:00:00.000Z',
  },
};
const EMPTY = { ok: true, data: { candidates: [], reconciliation: [], scanned: 12, rangeSince: 'a', rangeUntil: 'b' } };
const BATCH = /실패 1건 미완료 단계 재처리/;

beforeEach(() => {
  cleanup();
  fetchMock.mockReset();
  Object.values(toastSpy).forEach((f) => f.mockReset());
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function renderPage(scan: unknown = SCAN) {
  fetchMock.mockResolvedValueOnce(json(scan));
  render(<MemoryRouter><AdminReconciliation /></MemoryRouter>);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
}

describe('AdminReconciliation — stuck post-payment steps', () => {
  const stuck = { bookingId: 'ORD-STUCK', updatedAt: '2026-08-02T00:00:00.000Z', bookingFound: true, bookingStatus: 'CONFIRMED', productLabel: '공항 픽업/이동', tourDate: '2026-08-01', isTest: true };
  it('a booking stopped because the time is full can be taken from the list', async () => {
    await renderPage({ ok: true, data: { ...EMPTY.data, stuckRetries: [{ ...stuck, bookingId: 'ORD-FULL', isTest: false, seatFull: true }] } });
    const box = await screen.findByTestId('stuck-retries');
    expect(box.textContent).toContain('자리가 다 차서');
    fetchMock.mockResolvedValue(json({ ok: true, data: { replayed: true } }));
    fireEvent.click(within(box).getByRole('button', { name: '이 예약 받기' }));
    await waitFor(() => expect(fetchMock.mock.calls[1][0]).toBe('/api/admin-replay-booking-notifications'));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ bookingId: 'ORD-FULL' });
  });
  it('names the bookings behind the ops center count, with no send button', async () => {
    await renderPage({ ok: true, data: { ...EMPTY.data, stuckRetries: [stuck] } });
    const box = await screen.findByTestId('stuck-retries');
    expect(within(box).getByText('멈춘 후속처리 1건')).toBeInTheDocument();
    expect(within(box).getByText('ORD-STUCK')).toBeInTheDocument();
    expect(within(box).getByText('시험 결제')).toBeInTheDocument();
    expect(within(box).queryByRole('button')).toBeNull();
  });
  it('a failed read says so instead of showing nothing', async () => {
    await renderPage({ ok: true, data: { ...EMPTY.data, stuckRetries: null } });
    expect(await screen.findByText(/멈춘 후속처리를 확인하지 못했습니다/)).toBeInTheDocument();
  });
});

describe('AdminReconciliation — candidates', () => {
  it('state badges + batch button counts failed only', async () => {
    await renderPage();
    const list = await screen.findByTestId('current-candidates'); // 설명문·가이드에도 같은 단어가 있어 목록 안으로 좁힌다
    expect(within(list).getByText('실패')).toBeInTheDocument();
    expect(within(list).getByText('결과 모름')).toBeInTheDocument();
    expect(within(list).getByText('손님이 메일을 받았는지 먼저 확인하세요.')).toBeInTheDocument(); // unknown 은 "재전송 가능" 이 아니라 수신 확인
    expect(within(list).getByText('텔레그램: 기록 없음')).toBeInTheDocument(); // 텔레그램은 판정과 별도 표시
    expect(screen.getByRole('button', { name: BATCH })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /2건/ })).toBeNull();
    expect(within(list).getAllByText(/: 확인메일$/).length).toBe(2); // missingSteps 라벨
    expect(screen.queryByTestId('old-candidates')).toBeNull();
  });

  it('past trips are folded without a resend button and never counted for the batch', async () => {
    await renderPage({ ok: true, data: { ...SCAN.data, candidates: [
      cand({ bookingId: 'PAST-FAIL', state: 'failed', pastTrip: true }),
      cand({ bookingId: 'PAST-UNK', state: 'unknown', pastTrip: true }),
      cand({ bookingId: 'OLD-AI', state: 'unknown', tourDate: null, createdAt: '2026-06-01T00:00:00.000Z' }),
    ] } });
    const old = await screen.findByTestId('old-candidates');
    expect(within(old).getByText('지난 예약 3건 보기')).toBeInTheDocument();
    expect(within(old).getAllByRole('listitem')).toHaveLength(3);
    // 이용일이 없는 옛 예약(AI 일정)만 다시 보낼 수 있다.
    expect(within(old).getAllByRole('button', { name: /알림 재전송/, hidden: true })).toHaveLength(1);
    expect(screen.getByText('지금 다시 보낼 예약은 없습니다.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /미완료 단계 재처리/ })).toBeNull();
  });

  it('reconciliation targets render in their own section even when there are no replay candidates', async () => {
    await renderPage({ ...EMPTY, data: { ...EMPTY.data, reconciliation: [cand({ bookingId: 'ORD-EST', bookingRef: 'CT-EST-1', productLabel: '추정가 전세', requiresReconciliation: true, state: 'complete' })] } });
    const section = await screen.findByTestId('reconciliation-section');
    expect(within(section).getByText('CT-EST-1')).toBeInTheDocument();
    expect(within(section).getByText('추정가 전세')).toBeInTheDocument();
    expect(screen.getByText('조회 12건 중 재전송 후보 0건')).toBeInTheDocument();
  });

  it('batch replay with replayed 0 → no success toast, info "재전송 대상 0건"', async () => {
    await renderPage();
    fetchMock.mockResolvedValueOnce(json({ ok: true, data: { mode: 'replay', replayed: 0, failed: 0, results: [], skippedUnknown: ['ORD-UNK'] } }));
    fetchMock.mockResolvedValueOnce(json(SCAN)); // 재스캔
    fireEvent.click(await screen.findByRole('button', { name: BATCH }));
    await waitFor(() => expect(toastSpy.info).toHaveBeenCalledWith('재전송 대상 0건'));
    expect(toastSpy.success).not.toHaveBeenCalled();
    const [, init] = fetchMock.mock.calls[1];
    expect(JSON.parse(init.body)).toEqual({ dryRun: false });
  });

  it('batch replay where every attempt failed → error toast, not success', async () => {
    await renderPage();
    fetchMock.mockResolvedValueOnce(json({ ok: true, data: { mode: 'replay', replayed: 0, failed: 1, results: [{ ok: false }], skippedUnknown: [] } }));
    fetchMock.mockResolvedValueOnce(json(SCAN));
    fireEvent.click(await screen.findByRole('button', { name: BATCH }));
    await waitFor(() => expect(toastSpy.error).toHaveBeenCalled());
    expect(toastSpy.success).not.toHaveBeenCalled();
  });

  it('batch replay with replayed > 0 → success toast', async () => {
    await renderPage();
    fetchMock.mockResolvedValueOnce(json({ ok: true, data: { mode: 'replay', replayed: 1, failed: 0, results: [{ ok: true }], skippedUnknown: ['ORD-UNK'] } }));
    fetchMock.mockResolvedValueOnce(json(SCAN));
    fireEvent.click(await screen.findByRole('button', { name: BATCH }));
    await waitFor(() => expect(toastSpy.success).toHaveBeenCalledWith('1건 재전송 완료'));
  });

  it('single replay that the processor did not finish → warning, not success', async () => {
    await renderPage();
    fetchMock.mockResolvedValueOnce(json({ ok: true, data: { bookingId: 'ORD-UNK', replayed: false, outcome: 'manual_intervention', state: 'unknown' } }));
    fetchMock.mockResolvedValueOnce(json(SCAN));
    fireEvent.click((await screen.findAllByRole('button', { name: /알림 재전송/ }))[1]);
    await waitFor(() => expect(toastSpy.warning).toHaveBeenCalled());
    expect(toastSpy.success).not.toHaveBeenCalled();
  });

  it('Astra r1 P2 — single replay of an UNKNOWN row asks for receipt confirmation; cancel → no POST', async () => {
    await renderPage();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click((await screen.findAllByRole('button', { name: /알림 재전송/ }))[1]); // ORD-UNK
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/수신 여부를 확인했나요[\s\S]*두 번 받을 수 있습니다/);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1); // 첫 스캔뿐 — 단건 POST 없음
  });

  it('single replay of a FAILED row does not need the receipt confirmation', async () => {
    await renderPage();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fetchMock.mockResolvedValueOnce(json({ ok: true, data: { bookingId: 'ORD-FAIL', replayed: true, outcome: 'completed', state: 'failed' } }));
    fetchMock.mockResolvedValueOnce(json(SCAN));
    fireEvent.click((await screen.findAllByRole('button', { name: /알림 재전송/ }))[0]); // ORD-FAIL
    await waitFor(() => expect(toastSpy.success).toHaveBeenCalled());
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('batch: replayed 0 / failed 0 but some skipped right before sending → info that mentions the skip', async () => {
    await renderPage();
    fetchMock.mockResolvedValueOnce(json({ ok: true, data: { mode: 'replay', replayed: 0, failed: 0, skipped: 1, results: [{ ok: false, skipped: 'STATE_UNKNOWN' }], skippedUnknown: ['ORD-UNK', 'ORD-FAIL'] } }));
    fetchMock.mockResolvedValueOnce(json(SCAN));
    fireEvent.click(await screen.findByRole('button', { name: BATCH }));
    await waitFor(() => expect(toastSpy.info).toHaveBeenCalledWith('재전송 대상 0건 — 실행 직전 상태가 바뀐 1건은 건너뜀'));
    expect(toastSpy.success).not.toHaveBeenCalled();
    expect(toastSpy.error).not.toHaveBeenCalled();
  });

  it('single replay of an already-complete booking (replayed:false, ALREADY_COMPLETE) → info, not success', async () => {
    await renderPage();
    fetchMock.mockResolvedValueOnce(json({ ok: true, data: { bookingId: 'ORD-FAIL', replayed: false, state: 'complete', reason: 'ALREADY_COMPLETE' } }));
    fetchMock.mockResolvedValueOnce(json(SCAN));
    fireEvent.click((await screen.findAllByRole('button', { name: /알림 재전송/ }))[0]);
    await waitFor(() => expect(toastSpy.info).toHaveBeenCalled());
    expect(String(toastSpy.info.mock.calls[0][0])).toContain('이미 처리 완료');
    expect(toastSpy.success).not.toHaveBeenCalled();
  });

  it('zero candidates → "조회 N건 중 재전송 후보 0건" (no "all notifications sent" claim), no batch button', async () => {
    await renderPage(EMPTY);
    expect(await screen.findByText('조회 12건 중 재전송 후보 0건')).toBeInTheDocument();
    expect(screen.queryByText(/모든 알림이 정상/)).toBeNull();
    expect(screen.queryByRole('button', { name: /미완료 단계 재처리/ })).toBeNull();
  });
});
