/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * /api/admin-scan-suspect-bookings · /api/admin-replay-booking-notifications (2026-10-23, PR-4 + Astra 명세 검토 r1).
 * 잠그는 것: 정상 원발송 50건 → 후보 0 + "조회 N건 중 후보 0"(한도 밖에 실패가 있어도 전체 정상이라 하지 않음) ·
 *   실패 1건 → 후보 1(state·missingSteps·lastFailureReason) · 재시도 문서의 정상 생략 근거 반영 ·
 *   정산 대상은 알림 상태와 무관하게 reconciliation 으로 보존 · 결과 미상은 나열되지만 일괄에서 skippedUnknown ·
 *   후보 0 인 POST 도 replay 모드(replayed 0) · 실행 직전 최신 문서·재시도 문서 재판정 · complete/unknown 부수효과 0 ·
 *   단건: complete 는 처리기 미호출 replayed:false, 그 밖엔 실행 + state, requiresReconciliation 전달.
 * 실제 booking-processor·Firestore 없음(fetch·DB 모킹).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Doc = Record<string, any>;
let store: Record<string, Doc>;
/** 단건 읽기(doc().get)가 볼 "최신" 문서 — 스캔(쿼리) 뒤 다른 실행이 문서를 바꾼 상황용. */
let fresh: Record<string, Doc>;
/** pending_processor_retries/{id} — 처리기 재시도 문서(정상 생략·결과 미상 근거). */
let retries: Record<string, Doc>;
const updates: Array<{ id: string; patch: Doc }> = [];
const retryUpdates: Array<{ id: string; patch: Doc }> = [];
/** true = 재시도 문서 조회가 throw(호출자는 retryDoc=null 로 계속 진행). */
let retryReadFails = false;
const fetchMock = vi.fn();

vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, uid: 'admin1', email: 'admin@x' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/cors.js', () => ({ buildAdminCors: () => ({}), buildAdminJsonCors: () => ({}) }));
vi.mock('../../api/_shared/internal-base-url.js', () => ({ internalApiBase: () => 'https://unit.test', vercelBypassHeaders: () => ({}) }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'TS' } }));

function makeDb() {
  const snapOf = (id: string, src: Record<string, Doc> = store) => ({ id, exists: Boolean(src[id]), data: () => (src[id] ? { ...src[id] } : undefined) });
  const query: any = {
    where: () => query,
    orderBy: () => query,
    limit: (n: number) => ({ ...query, _limit: n, get: async () => {
      const docs = Object.keys(store).slice(0, n).map((id) => snapOf(id));
      return { size: docs.length, docs, forEach: (fn: (d: any) => void) => docs.forEach(fn) };
    } }),
  };
  return {
    collection: (name: string) => (name === 'pending_processor_retries' ? {
      where: (_f: string, _op: string, statuses: string[]) => ({ limit: () => ({ get: async () => {
        if (retryReadFails) throw new Error('14 UNAVAILABLE: retry list');
        const docs = Object.keys(retries).filter((id) => statuses.includes(retries[id].status)).map((id) => snapOf(id, retries));
        return { docs, forEach: (fn: (d: any) => void) => docs.forEach(fn) };
      } }) }),
      doc: (id: string) => ({
        get: async () => { if (retryReadFails) throw new Error('14 UNAVAILABLE: retry lookup'); return snapOf(id, retries); },
        update: async (patch: Doc) => { retryUpdates.push({ id, patch }); retries[id] = { ...retries[id], ...patch }; },
        // 실제 Firestore 와 같이 이미 있으면 ALREADY_EXISTS(6).
        create: async (data: Doc) => {
          if (retries[id]) throw Object.assign(new Error('6 ALREADY_EXISTS: Document already exists'), { code: 6 });
          retryUpdates.push({ id, patch: { created: true, ...data } }); retries[id] = { ...data };
        },
      }),
    } : {
      ...query,
      doc: (id: string) => ({
        get: async () => snapOf(id, fresh[id] ? fresh : store),
        update: async (patch: Doc) => { updates.push({ id, patch }); store[id] = { ...store[id], ...patch }; },
      }),
    }),
  };
}
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => makeDb() }));

const { default: scanHandler } = await import('../../api/admin-scan-suspect-bookings.js');
const { default: replayHandler } = await import('../../api/admin-replay-booking-notifications.js');

const HOUR = 60 * 60 * 1000;
const OLD = new Date(Date.now() - 30 * HOUR).toISOString();
const done = (f: string) => ({ [f]: 1, [`${f}State`]: 'completed' });
/** 게스트 유료 정상 원발송 — 시트·확인메일 완료, 적립은 게스트라 정상 제외. */
const normal = (i: number) => ({
  status: 'CONFIRMED', bookingRef: `CT-${i}`, createdAt: OLD, paypalEnvironment: 'live', productType: 'tour_gyeongbok',
  amountUSD: '100', paymentVerified: true, captureID: `CAP-${i}`, uid: null,
  ...done('voucherSentAt'), ...done('sheetsAppendedAt'), ...done('telegramDispatchSentAt'), ...done('telegramPaymentSentAt'),
});
const failedDoc = { ...normal(900), voucherSentAt: undefined, voucherSentAtState: undefined, voucherFailedAt: 1, voucherError: 'Invalid login' };
const unknownDoc = { ...normal(901), voucherSentAt: undefined, voucherSentAtState: 'outcome_unknown', voucherSentAtStateUnknownReason: 'send_result_unknown: ETIMEDOUT' };

async function call(handler: any, method: string, body?: object) {
  const out = { statusCode: 0, body: '' };
  const res = { writeHead(c: number) { out.statusCode = c; }, end(b?: string) { out.body = b || ''; } };
  await handler({ method, url: '/api/x', headers: { host: 'unit.test' }, body } as any, res as any);
  return { ...out, json: out.body ? JSON.parse(out.body) : null };
}
const processorDone = () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { outcome: 'completed', steps: {}, stepStatus: {} } }) });

beforeEach(() => {
  store = {};
  fresh = {};
  retries = {};
  updates.length = 0;
  retryUpdates.length = 0;
  retryReadFails = false;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => processorDone());
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('admin-scan-suspect-bookings — candidates', () => {
  it('50 normal original sends → 0 candidates; hint says "조회 50건 중 후보 0" (+ limit note), not "all fine"', async () => {
    for (let i = 0; i < 50; i += 1) store[`ORD-${String(i).padStart(3, '0')}`] = normal(i);
    const r = await call(scanHandler, 'GET');
    expect(r.statusCode).toBe(200);
    expect(r.json.data).toMatchObject({ mode: 'dryRun', scanned: 50, candidatesCount: 0, failedCount: 0, unknownCount: 0, excludedComplete: 50 });
    expect(r.json.data.candidates).toEqual([]);
    expect(r.json.data.hint).toContain('조회 50건 중 재전송 후보 0건');
    expect(r.json.data.hint).toContain('조회 한도 50건');
    expect(r.json.data.hint).not.toMatch(/정상 전송|No suspect/);
  });

  // 운영자 확인(2026-12-24): 5~6월 예약은 모두 시험 결제 — 확인할 목록에도 정산 목록에도 올리지 않는다.
  it('a booking made in the test period is left out of every list', async () => {
    store['ORD-MAY'] = { ...unknownDoc, createdAt: '2026-05-20T03:00:00Z', requiresReconciliation: true };
    const r = await call(scanHandler, 'GET');
    expect(r.json.data).toMatchObject({ scanned: 1, candidatesCount: 0, excludedTest: 1, reconciliation: [] });
  });

  it('a short scan without hitting the limit has no limit note', async () => {
    store['ORD-1'] = normal(1);
    const r = await call(scanHandler, 'GET');
    expect(r.json.data.hint).toBe('조회 1건 중 재전송 후보 0건');
  });

  it('49 normal + 1 failed → exactly that one candidate with state / missingSteps / lastFailureReason', async () => {
    for (let i = 0; i < 49; i += 1) store[`ORD-${String(i).padStart(3, '0')}`] = normal(i);
    store['ORD-FAIL'] = failedDoc;
    const r = await call(scanHandler, 'GET');
    expect(r.json.data).toMatchObject({ candidatesCount: 1, failedCount: 1, excludedComplete: 49 });
    expect(r.json.data.candidates[0]).toMatchObject({
      bookingId: 'ORD-FAIL', state: 'failed', missingSteps: ['email'], lastFailureReason: 'Invalid login', telegram: 'complete',
    });
  });

  it('50 normal within the limit + a failed booking outside it → still "조회 50건 중 0" with the limit note (never "all fine")', async () => {
    for (let i = 0; i < 50; i += 1) store[`ORD-${String(i).padStart(3, '0')}`] = normal(i);
    store['ORD-ZZZ-FAIL'] = failedDoc; // limit 50 밖 — 이번 조회엔 안 잡힌다
    const r = await call(scanHandler, 'GET');
    expect(r.json.data).toMatchObject({ scanned: 50, candidatesCount: 0 });
    expect(r.json.data.hint).toBe('조회 50건 중 재전송 후보 0건 — 조회 한도 50건에 닿았습니다. since/until 로 기간을 나눠 다시 확인하세요.');
  });

  it('retry doc evidence: sheets skipped (env not configured) → complete, not a candidate', async () => {
    store['ORD-S'] = { ...normal(5), sheetsAppendedAt: undefined, sheetsAppendedAtState: undefined };
    retries['ORD-S'] = { status: 'pending', stepStatus: { sheets: 'skipped_not_applicable', email: 'completed', loyalty: 'skipped_not_applicable' } };
    const r = await call(scanHandler, 'GET');
    expect(r.json.data).toMatchObject({ candidatesCount: 0, excludedComplete: 1 });
  });

  it('reconciliation targets stay listed regardless of notification state', async () => {
    store['ORD-EST-OK'] = { ...normal(7), requiresReconciliation: true }; // 알림 정상
    store['ORD-EST-FAIL'] = { ...failedDoc, productType: 'charter_custom_estimate' }; // 알림 실패 + 추정가
    store['ORD-PLAIN'] = normal(8);
    const r = await call(scanHandler, 'GET');
    expect(r.json.data.candidates.map((c: any) => c.bookingId)).toEqual(['ORD-EST-FAIL']);
    expect(r.json.data.reconciliation.map((c: any) => c.bookingId)).toEqual(['ORD-EST-OK', 'ORD-EST-FAIL']);
  });

  it('test payments and <24h in-flight bookings are excluded and counted', async () => {
    store['ADMIN-BYPASS-1'] = { ...failedDoc };
    store['ORD-NEW'] = { status: 'CONFIRMED', createdAt: new Date().toISOString(), paypalEnvironment: 'live' };
    const r = await call(scanHandler, 'GET');
    expect(r.json.data).toMatchObject({ candidatesCount: 0, excludedTest: 1, excludedPending: 1 });
  });
});

describe('stuck post-payment steps (2026-12-24): which bookings the ops center count means', () => {
  it('lists manual and orphaned held retries with the booking, marks tests and missing bookings; a fresh held one is not stuck', async () => {
    store = { 'O-1': { ...normal(1), tourDate: '2026-08-01' }, 'TEST-2': normal(2) };
    retries = {
      'O-1': { status: 'manual-intervention', updatedAt: Date.parse('2026-08-02T00:00:00Z') },
      'TEST-2': { status: 'permanent-failure', updatedAt: 1 },
      'O-gone': { status: 'held', updatedAt: Date.now() - 24 * HOUR },
      'O-new': { status: 'held', updatedAt: Date.now() },
      'O-done': { status: 'done', updatedAt: 1 },
    };
    const { json: r } = await call(scanHandler, 'GET');
    expect(r.data.stuckRetries.map((s: Doc) => s.bookingId)).toEqual(['O-1', 'TEST-2', 'O-gone']);
    expect(r.data.stuckRetries[0]).toMatchObject({ bookingFound: true, bookingStatus: 'CONFIRMED', tourDate: '2026-08-01', updatedAt: '2026-08-02T00:00:00.000Z', isTest: false });
    expect(r.data.stuckRetries[1].isTest).toBe(true);
    expect(r.data.stuckRetries[2].bookingFound).toBe(false);
  });

  it('a booking stopped because the time is full shows at once with its own mark, never as "mail unknown"; a cancelled one is gone', async () => {
    store = { 'O-full': { ...normal(1), seatUnconfirmed: true, createdAt: new Date(Date.now() - 30 * HOUR).toISOString() }, 'O-off': { ...normal(2), status: 'CANCELED', seatUnconfirmed: true } };
    retries = {
      'O-full': { status: 'held', heldReason: 'seat_full', updatedAt: Date.now() },
      'O-off': { status: 'held', heldReason: 'seat_full', updatedAt: 1 },
    };
    const { json: r } = await call(scanHandler, 'GET');
    expect(r.data.stuckRetries).toMatchObject([{ bookingId: 'O-full', seatFull: true }]);
    expect(r.data.candidates.map((c: Doc) => c.bookingId)).not.toContain('O-full');
  });

  it('a failed read is null, not an empty list, and the scan itself still answers', async () => {
    store = { 'O-1': normal(1) };
    retryReadFails = true;
    const { statusCode, json: r } = await call(scanHandler, 'GET');
    expect(statusCode).toBe(200);
    expect(r.data.stuckRetries).toBeNull();
  });
});

describe('admin-scan-suspect-bookings — batch replay', () => {
  it('unknown is listed but skipped by the batch (skippedUnknown); only failed is replayed', async () => {
    store['ORD-FAIL'] = failedDoc;
    store['ORD-UNK'] = unknownDoc;
    const list = await call(scanHandler, 'GET');
    expect(list.json.data.candidates.map((c: any) => [c.bookingId, c.state])).toEqual([['ORD-FAIL', 'failed'], ['ORD-UNK', 'unknown']]);

    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(r.json.data).toMatchObject({ mode: 'replay', replayed: 1, failed: 0, skippedUnknown: ['ORD-UNK'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).orderID).toBe('ORD-FAIL');
    expect(updates.map((u) => u.id)).toEqual(['ORD-FAIL']); // replayedAt 은 실패 건에만
  });

  it('only complete + unknown → POST has zero side effects (no processor call, no write) and reports skippedUnknown', async () => {
    store['ORD-OK'] = normal(1);
    store['ORD-UNK'] = unknownDoc;
    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(r.json.data).toMatchObject({ mode: 'replay', replayed: 0, failed: 0, skippedUnknown: ['ORD-UNK'] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('no candidates at all → POST still answers in replay mode with replayed 0 / failed 0', async () => {
    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(r.json.data).toMatchObject({ mode: 'replay', scanned: 0, replayed: 0, failed: 0, skippedUnknown: [], results: [] });
  });

  it('uses the retry doc as evidence: retryable → failed candidate; once it turns outcome_unknown the batch does not send', async () => {
    store['ORD-FAIL'] = { ...failedDoc, voucherFailedAt: undefined, voucherError: undefined };
    retries['ORD-FAIL'] = { status: 'pending', stepStatus: { email: 'retryable' } };
    const scan = await call(scanHandler, 'GET');
    expect(scan.json.data.candidates[0]).toMatchObject({ bookingId: 'ORD-FAIL', state: 'failed' });
    retries['ORD-FAIL'] = { status: 'manual-intervention', stepStatus: { email: 'outcome_unknown' } };
    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.json.data.skippedUnknown).toEqual(['ORD-FAIL']);
  });

  it('re-judges the latest document right before replaying (completed meanwhile → not sent, skipped not failed)', async () => {
    store['ORD-FAIL'] = failedDoc;
    fresh['ORD-FAIL'] = normal(900); // 같은 POST 안 — 스캔 조회 뒤, 실행 직전 조회 전에 재시도 큐가 메일을 보냈다
    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.json.data.results[0]).toMatchObject({ bookingId: 'ORD-FAIL', ok: false, skipped: 'STATE_COMPLETE' });
    expect(r.json.data).toMatchObject({ replayed: 0, failed: 0, skipped: 1 });
  });

  it('Astra r1 P2 — turns unknown between the two reads of the same POST → skippedUnknown, not counted as failed', async () => {
    store['ORD-FAIL'] = failedDoc;      // 스캔 조회(쿼리)는 실패로 본다
    fresh['ORD-FAIL'] = unknownDoc;     // 실행 직전 단건 조회는 결과 미상
    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.json.data).toMatchObject({ replayed: 0, failed: 0, skipped: 1, skippedUnknown: ['ORD-FAIL'] });
    expect(r.json.data.results).toEqual([{ bookingId: 'ORD-FAIL', ok: false, skipped: 'STATE_UNKNOWN' }]);
  });

  it('Astra r1 P1 — paid AI benefit retryable after the loyalty marker: candidate, replayed, retry doc closed', async () => {
    store['ORD-AI'] = { ...normal(30), productType: 'ai_planner_full', uid: 'u1', loyaltyEarnedAt: 1, loyaltyEarnedAtState: 'completed' };
    retries['ORD-AI'] = { status: 'pending', stepStatus: { sheets: 'completed', email: 'completed', loyalty: 'retryable' } };
    const scan = await call(scanHandler, 'GET');
    expect(scan.json.data.candidates[0]).toMatchObject({ bookingId: 'ORD-AI', state: 'failed', missingSteps: ['loyalty'], lastFailureReason: 'ai_benefit_retryable' });

    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { outcome: 'completed', stepStatus: { sheets: 'completed', email: 'completed', loyalty: 'completed' } } }) }));
    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(r.json.data).toMatchObject({ replayed: 1, failed: 0 });
    expect(retryUpdates).toEqual([{ id: 'ORD-AI', patch: expect.objectContaining({ status: 'done', outcome: 'completed', stepStatus: { sheets: 'completed', email: 'completed', loyalty: 'completed' }, resolvedBy: 'admin-scan' }) }]);
  });
});

describe('admin-replay-booking-notifications — single replay', () => {
  it('unknown: still runs (operator action), reports the pre-replay state, writes nothing itself', async () => {
    store['ORD-UNK'] = unknownDoc;
    const r = await call(replayHandler, 'POST', { bookingId: 'ORD-UNK' });
    expect(r.statusCode).toBe(200);
    expect(r.json.data).toMatchObject({ bookingId: 'ORD-UNK', state: 'unknown', replayed: true, outcome: 'completed' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([]); // 미상 마커를 풀지 않는다 — 처리기의 선점 정책이 그대로 막는다
  });

  it('complete: does not call the processor, replayed:false + ALREADY_COMPLETE', async () => {
    store['ORD-OK'] = normal(1);
    const r = await call(replayHandler, 'POST', { bookingId: 'ORD-OK' });
    expect(r.json.data).toMatchObject({ bookingId: 'ORD-OK', state: 'complete', replayed: false, reason: 'ALREADY_COMPLETE' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Astra r1 P1 — paid AI benefit retryable: single replay calls the processor (not ALREADY_COMPLETE) and closes the retry doc', async () => {
    store['ORD-AI'] = { ...normal(31), productType: 'ai_planner_full', uid: 'u1', loyaltyEarnedAt: 1, loyaltyEarnedAtState: 'completed' };
    retries['ORD-AI'] = { status: 'pending', stepStatus: { loyalty: 'retryable' } };
    const r = await call(replayHandler, 'POST', { bookingId: 'ORD-AI' });
    expect(r.json.data).toMatchObject({ state: 'failed', replayed: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(retryUpdates.map((u) => [u.id, u.patch.status, u.patch.resolvedBy])).toEqual([['ORD-AI', 'done', 'admin-replay']]);
  });

  it('single replay that does not finish keeps the retry doc open (pending) with the latest result, payload/attempts preserved', async () => {
    store['ORD-AI'] = { ...normal(32), productType: 'ai_planner_full', uid: 'u1', loyaltyEarnedAt: 1, loyaltyEarnedAtState: 'completed' };
    retries['ORD-AI'] = { status: 'pending', stepStatus: { loyalty: 'retryable' }, payload: { orderID: 'ORD-AI' }, attempts: 3 };
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: false, data: { outcome: 'retryable', stepStatus: { loyalty: 'retryable' } } }) }));
    await call(replayHandler, 'POST', { bookingId: 'ORD-AI' });
    expect(retries['ORD-AI']).toMatchObject({ status: 'pending', outcome: 'retryable', stepStatus: { loyalty: 'retryable' }, payload: { orderID: 'ORD-AI' }, attempts: 3, resolvedBy: 'admin-replay' });
  });

  // Astra 코드 리뷰 r2 P1 — 재처리 중 새로 생긴 AI 혜택 실패가 저장되지 않으면 다음 판정이 complete 로 숨긴다.
  it('permanent-failure retry doc → replay completes loyalty but the AI benefit fails → latest retryable saved → next scan failed → second single replay calls the processor', async () => {
    const id = 'ORD-AI-PERM';
    store[id] = { ...normal(40), productType: 'ai_planner_full', uid: 'u1' }; // 적립 마커 없음(이전 실패)
    retries[id] = { status: 'permanent-failure', outcome: 'failed_permanent', stepStatus: { sheets: 'completed', email: 'completed', loyalty: 'failed_permanent' }, payload: { orderID: id }, attempts: 2 };
    // 데이터 수정 뒤 재처리: 처리기가 적립은 완료(마커)했지만 AI 구매 혜택은 실패 → loyalty retryable
    fetchMock.mockImplementation(async () => {
      store[id] = { ...store[id], loyaltyEarnedAt: 1, loyaltyEarnedAtState: 'completed' };
      return { ok: true, status: 200, json: async () => ({ ok: false, outcome: 'retryable', data: { outcome: 'retryable', stepStatus: { sheets: 'completed', email: 'completed', loyalty: 'retryable' } } }) };
    });
    const first = await call(replayHandler, 'POST', { bookingId: id });
    expect(first.json.data).toMatchObject({ state: 'unknown', replayed: false, outcome: 'retryable' });
    expect(retries[id]).toMatchObject({ status: 'pending', outcome: 'retryable', stepStatus: { loyalty: 'retryable' }, payload: { orderID: id }, attempts: 2 });

    const scan = await call(scanHandler, 'GET');
    expect(scan.json.data.candidates.find((c: any) => c.bookingId === id)).toMatchObject({ state: 'failed', lastFailureReason: 'ai_benefit_retryable' });

    fetchMock.mockClear();
    const second = await call(replayHandler, 'POST', { bookingId: id });
    expect(second.json.data.state).toBe('failed'); // ALREADY_COMPLETE 로 막히지 않는다
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('no retry doc + incomplete replay → creates one in the trigger failure shape (manual outcome → manual-intervention)', async () => {
    store['ORD-NEW-FAIL'] = failedDoc;
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: false, data: { outcome: 'manual_intervention', stepStatus: { email: 'outcome_unknown' } } }) }));
    await call(replayHandler, 'POST', { bookingId: 'ORD-NEW-FAIL' });
    expect(retries['ORD-NEW-FAIL']).toMatchObject({
      orderID: 'ORD-NEW-FAIL', retryDocId: 'ORD-NEW-FAIL', status: 'manual-intervention', outcome: 'manual_intervention',
      stepStatus: { email: 'outcome_unknown' }, attempts: 0, source: 'admin-replay', payload: expect.objectContaining({ orderID: 'ORD-NEW-FAIL' }),
    });
  });

  // Astra 코드 리뷰 r3 P2 — 조회 실패로 retryDoc=null 이 왔지만 문서는 실제로 있다 → 덮어쓰지 않는다.
  const existingRetry = () => ({
    status: 'pending', outcome: 'retryable', stepStatus: { email: 'retryable' },
    payload: { orderID: 'ORD-FAIL', original: true }, attempts: 4, firstFailureAt: 'T0', source: 'capture',
  });
  const incomplete = () => ({ ok: true, status: 200, json: async () => ({ ok: false, data: { outcome: 'manual_intervention', stepStatus: { email: 'outcome_unknown' } } }) });

  it('single: retry lookup throws but the doc exists → incomplete replay keeps payload/attempts, updates status/outcome/stepStatus only', async () => {
    store['ORD-FAIL'] = failedDoc;
    retries['ORD-FAIL'] = existingRetry();
    retryReadFails = true;
    fetchMock.mockImplementation(async () => incomplete());
    await call(replayHandler, 'POST', { bookingId: 'ORD-FAIL' });
    expect(retries['ORD-FAIL']).toMatchObject({
      payload: { orderID: 'ORD-FAIL', original: true }, attempts: 4, firstFailureAt: 'T0', source: 'capture',
      status: 'manual-intervention', outcome: 'manual_intervention', stepStatus: { email: 'outcome_unknown' },
    });
    expect(retryUpdates.some((u) => u.patch.created)).toBe(false);
  });

  it('batch: retry lookup throws but the doc exists → same preservation after an incomplete replay', async () => {
    store['ORD-FAIL'] = failedDoc;
    retries['ORD-FAIL'] = existingRetry();
    retryReadFails = true;
    fetchMock.mockImplementation(async () => incomplete());
    const r = await call(scanHandler, 'POST', { dryRun: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.json.data).toMatchObject({ replayed: 0, failed: 1 });
    expect(retries['ORD-FAIL']).toMatchObject({
      payload: { orderID: 'ORD-FAIL', original: true }, attempts: 4,
      status: 'manual-intervention', outcome: 'manual_intervention', stepStatus: { email: 'outcome_unknown' },
    });
    expect(retryUpdates.some((u) => u.patch.created)).toBe(false);
  });

  it('no retry doc + completed replay → nothing written to the retry queue', async () => {
    store['ORD-FAIL'] = failedDoc;
    await call(replayHandler, 'POST', { bookingId: 'ORD-FAIL' });
    expect(retryUpdates).toEqual([]);
  });

  it('passes requiresReconciliation to the processor like the batch path', async () => {
    store['ORD-EST'] = { ...failedDoc, productType: 'charter_custom_estimate' };
    await call(replayHandler, 'POST', { bookingId: 'ORD-EST' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ orderID: 'ORD-EST', requiresReconciliation: true });
  });
});

describe('past trips (2026-12-23): a resend would mail a guest who already travelled', () => {
  const ymd = (days: number) => new Date(Date.now() + 9 * HOUR + days * 24 * HOUR).toISOString().slice(0, 10);
  const past = { ...failedDoc, tourDate: ymd(-60) };

  it('single replay → 409 PAST_TRIP, processor not called; batch skips it and lists it as pastTrip', async () => {
    store.PAST = past;
    const one = await call(replayHandler, 'POST', { bookingId: 'PAST' });
    expect(one.statusCode).toBe(409);
    expect(one.json).toMatchObject({ ok: false, code: 'PAST_TRIP' });
    const all = await call(scanHandler, 'POST', { dryRun: false });
    expect(all.json.data).toMatchObject({ replayed: 0, failed: 0, pastTripCount: 1, failedCount: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the trip date moved into the past only in the latest document → still not mailed by the batch', async () => {
    store.MOVED = { ...failedDoc, tourDate: ymd(3) };
    fresh.MOVED = past;
    const all = await call(scanHandler, 'POST', { dryRun: false });
    expect(all.json.data).toMatchObject({ replayed: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still allowed: upcoming, a multi-day trip that may be under way, its known last day today, no date, and mail already done', async () => {
    store.NEXT = { ...failedDoc, tourDate: ymd(1) };
    store.LONG = { ...failedDoc, productType: 'charter_multiday', tourDate: ymd(-5) };
    store.TODAY = { ...failedDoc, tourDate: ymd(0) };
    store.LAST = { ...failedDoc, tourDate: ymd(-20), tourEndDate: ymd(0) };
    store.NODATE = { ...failedDoc, tourDate: '' };
    store.SHEET = { ...normal(5), sheetsAppendedAt: undefined, sheetsAppendedAtState: undefined, tourDate: ymd(-60) };
    for (const id of Object.keys(store)) expect((await call(replayHandler, 'POST', { bookingId: id })).statusCode, id).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    // 하루짜리는 끝날 칸이 없어도 다음 날부터 막는다.
    store = { ENDED: { ...failedDoc, tourDate: ymd(-3), tourEndDate: ymd(-1) }, DAYTOUR: { ...failedDoc, tourDate: ymd(-1) } };
    for (const id of Object.keys(store)) expect((await call(replayHandler, 'POST', { bookingId: id })).statusCode, id).toBe(409);
  });
});
