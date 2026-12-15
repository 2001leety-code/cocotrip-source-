/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * web-10-12 (2026-12-14): 개인정보 길 정리 + 추정가 정산 안내 보장.
 *  (1. 빠른 예약 전화번호 — 이 PR 에서 뺌, 운영자 결정 2026-12-14: "연락처 줄 로컬 + 7자리 가림" 새 PR 로.)
 *  2. 재시도 큐 — 예약 문서에 있는 손님 정보 칸(전화·메모·픽업/하차·공항)은 참조로만, 마법사 상태 통째는 안 남긴다.
 *     처리기는 적힌 칸만 예약 문서에서 채우고, 문서가 없으면 503(빈 칸으로 손님 메일을 보내지 않음).
 *  3. 추정가 상품(charter_custom_estimate)은 글에 표식이 없어도 확인 메일·바우처·지갑 표식이 참.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { generateVoucherPDF } from '../../api/_generate-voucher.js';
import { createWalletPass } from '../../api/_create-wallet-pass.js';
import { retryQueuePayload, bookingDocKeysOf } from '../../api/_shared/retry-payload.js';
import {
  acquirePaymentAttempt, persistBookingsAtomically, makeRetryPersister, RETRIES_COLLECTION,
} from '../../api/_shared/payment-fulfillment-recovery.js';

const sendBookingConfirmation = vi.fn(async () => undefined);
const buildDefault = vi.fn((..._args: any[]) => ({ subject: 's', html: 'h', text: 't' }));
let db: ReturnType<typeof createFakeFirestore>;

vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_telegram.js', () => ({
  sendDispatchAlert: vi.fn(async () => ({ ok: true })),
  sendBookingPaymentAlert: vi.fn(async () => ({ ok: true })),
  sendErrorAlert: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_google-sheets.js', () => ({
  appendBooking: vi.fn(async () => ({ appendedRow: '시트1!A2' })),
  updateBookingStatus: vi.fn(async () => true),
}));
vi.mock('../../api/_send-email.js', () => ({
  sendBookingConfirmation: (...a: any[]) => sendBookingConfirmation(...a),
  buildDefaultConfirmationEmail: (...a: any[]) => buildDefault(...a),
  sendEmail: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: vi.fn(async () => null) }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: vi.fn(async () => null) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: vi.fn(async () => 1430) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));

const { default: handler } = await import('../../api/booking-processor.js');

const ORDER = 'ORD-WEB-10-12';
const PHONE = '+82 10-9876-5432';
const MEMO = 'Vegan, nut allergy';
const savedEnv = { ...process.env };

function mockRes() {
  const out = { statusCode: 0, body: null as any };
  return {
    out,
    setHeader() {},
    status(c: number) { out.statusCode = c; return this; },
    json(b: any) { out.body = b; return this; },
    end() { return this; },
  };
}
async function runProcessor(body: Record<string, unknown>) {
  const res = mockRes();
  await handler({ method: 'POST', headers: { 'x-internal-token': 'secret-tok' }, body } as any, res as any);
  return res.out;
}
const bookingSeen = () => buildDefault.mock.calls[0][0];

beforeEach(() => {
  process.env.INTERNAL_API_TOKEN = 'secret-tok';
  process.env.VERCEL_ENV = 'production';
  process.env.VERCEL_URL = 'preview-host.vercel.app';
  process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'S';
  sendBookingConfirmation.mockClear();
  buildDefault.mockClear();
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' })) as never;
});
afterEach(() => {
  for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'INTERNAL_API_TOKEN', 'GOOGLE_SHEETS_SPREADSHEET_ID']) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('2. 재시도 큐 — 손님 정보는 예약 문서 참조로만', () => {
  const full = {
    orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '99.00', product: 'charter_seoul_city',
    tourDate: '2026-08-01', pickupLocation: 'Hotel A', dropoffLocation: 'Hotel B', paxCount: 2, vehicleType: 'staria',
    customerPhone: PHONE, couponApplied: false, memo: MEMO, airport: { flightNumber: 'KE001' }, language: 'en',
    itineraryData: { wizard: { customerName: 'Kim', customerPhone: PHONE, pickupTime: '09:30', startTime: null }, estimateBreakdown: { x: 1 } },
  };

  // capturePaypalOrder bookingDocPayload 꼴: 다섯 칸이 글과 같은 값.
  const captureDoc = { customerPhone: PHONE, memo: MEMO, pickupLocation: 'Hotel A', dropoffLocation: 'Hotel B', airport: { flightNumber: 'KE001' } };

  it('retryQueuePayload: 5칸은 bookingDocKeys 로만, 마법사 상태는 시각 두 칸만, 받는 곳·예약 값은 남긴다', () => {
    const r: any = retryQueuePayload(full);
    expect(r).toEqual({
      orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '99.00', product: 'charter_seoul_city',
      tourDate: '2026-08-01', paxCount: 2, vehicleType: 'staria', couponApplied: false, language: 'en',
      itineraryData: { wizard: { pickupTime: '09:30', startTime: null } },
      bookingDocKeys: ['customerPhone', 'memo', 'pickupLocation', 'dropoffLocation', 'airport'],
    });
    expect(JSON.stringify(r)).not.toMatch(/9876|Vegan|Hotel|KE001|Kim/);
    expect(retryQueuePayload(r)).toEqual(r);
    // 글에 처음부터 없던 칸은 적지 않는다(booking-confirm 글에는 customerPhone 이 없다).
    expect(retryQueuePayload({ orderID: 'X', memo: 'm' })).toEqual({ orderID: 'X', bookingDocKeys: ['memo'] });
    // 일정 날 목록(메일 일정 칸)은 그대로, wizard 가 객체가 아니면 null
    const days = [{ day: 1, places: [{ name: 'Gyeongbokgung' }] }];
    expect((retryQueuePayload({ orderID: 'X', itineraryData: days }) as any).itineraryData).toBe(days);
    expect((retryQueuePayload({ orderID: 'X', itineraryData: { wizard: null } }) as any).itineraryData).toBeNull();
    expect((retryQueuePayload({ orderID: 'X', itineraryData: { wizard: {} } }) as any).itineraryData).toEqual({ wizard: {} });
    expect(bookingDocKeysOf({ bookingDocKeys: ['memo', 'payerEmail', 'amount'] })).toEqual(['memo']);
  });

  it('retryQueuePayload(글, 예약 문서): 문서 값과 똑같은 칸만 참조 — 다르거나 문서에 없는 칸은 글에 그대로(재시도 = 첫 호출과 같은 값)', () => {
    const doc = { customerPhone: PHONE, memo: MEMO, pickupLocation: 'Hotel A', airport: { flightNumber: 'KE001' } };
    const r: any = retryQueuePayload({ ...full, memo: 'EDITED' }, doc);
    expect(r.bookingDocKeys).toEqual(['customerPhone', 'pickupLocation', 'airport']); // airport = 열쇠 순서 무관 깊은 비교
    expect(r).toMatchObject({ memo: 'EDITED', dropoffLocation: 'Hotel B' });
    expect(r).not.toHaveProperty('customerPhone');
    // 문서가 비면 아무 칸도 참조로 안 바꾼다
    expect(retryQueuePayload(full, {})).not.toHaveProperty('bookingDocKeys');
    // 앞서 적은 참조는 합치고, 글에 값이 다시 있으면 그 칸은 참조에서 뺀다
    expect(retryQueuePayload({ orderID: 'X', bookingDocKeys: ['memo'], pickupLocation: 'P' }, { pickupLocation: 'P' })).toEqual({ orderID: 'X', bookingDocKeys: ['memo', 'pickupLocation'] });
    expect(retryQueuePayload({ orderID: 'X', bookingDocKeys: ['memo'], memo: 'NEW' }, {})).toEqual({ orderID: 'X', memo: 'NEW' });
    // 시각 칸: 글자·null 만, 그 밖의 값은 '' (bookingPickupTime 결과 같음)
    expect((retryQueuePayload({ orderID: 'X', itineraryData: { wizard: { pickupTime: { phone: PHONE }, startTime: '09:00' } } }) as any).itineraryData)
      .toEqual({ wizard: { pickupTime: '', startTime: '09:00' } });
  });

  it('결제 순간 만드는 재시도 문서(persistBookingsAtomically)·실패 기록(makeRetryPersister)에 손님 정보가 없다', async () => {
    db = createFakeFirestore({});
    const acquired: any = await acquirePaymentAttempt({
      db, orderID: ORDER, flow: 'single', environment: 'live', requestKey: 'k', intent: { version: 1, body: {} },
    } as any);
    expect(acquired.kind).toBe('claimed');
    await persistBookingsAtomically({
      db, attempt: acquired.attempt, timestamp: 'TS',
      bookings: [{ orderID: ORDER, doc: { status: 'CONFIRMED', ...captureDoc }, payload: full, source: 'capturePaypalOrder' }],
    } as any);
    const retry: any = (await db.collection(RETRIES_COLLECTION).doc(ORDER).get()).data();
    expect(retry.payload).toEqual(retryQueuePayload(full));
    expect(JSON.stringify(retry.payload)).not.toMatch(/9876|Vegan|Hotel|KE001|Kim/);
    const booking: any = (await db.collection('bookings').doc(ORDER).get()).data();
    expect(booking.customerPhone).toBe(PHONE);

    // 예약 문서가 먼저 있고 칸이 빠져 있으면(덮어쓰지 않음) 그 칸은 글에 남는다 — 재시도가 빈 칸을 읽지 않게.
    db = createFakeFirestore({ [`bookings/${ORDER}`]: { status: 'CONFIRMED', customerPhone: PHONE, memo: MEMO } });
    const again: any = await acquirePaymentAttempt({
      db, orderID: ORDER, flow: 'single', environment: 'live', requestKey: 'k', intent: { version: 1, body: {} },
    } as any);
    await persistBookingsAtomically({
      db, attempt: again.attempt, timestamp: 'TS',
      bookings: [{ orderID: ORDER, doc: { status: 'CONFIRMED', ...captureDoc }, payload: full, source: 'capturePaypalOrder' }],
    } as any);
    const partial: any = (await db.collection(RETRIES_COLLECTION).doc(ORDER).get()).data();
    expect(partial.payload.bookingDocKeys).toEqual(['customerPhone', 'memo']);
    expect(partial.payload).toMatchObject({ pickupLocation: 'Hotel A', dropoffLocation: 'Hotel B', airport: { flightNumber: 'KE001' } });

    db = createFakeFirestore({ 'bookings/CART__L1': { ...captureDoc } });
    await makeRetryPersister({ db, timestamp: 'TS' })('CART__L1', full, 'http-500', { retryDocId: 'CART__L1', status: 'pending' });
    const persisted: any = (await db.collection(RETRIES_COLLECTION).doc('CART__L1').get()).data();
    expect(JSON.stringify(persisted.payload)).not.toMatch(/9876|Vegan|Hotel|KE001|Kim/);
    // 예약 문서가 없으면 참조로 안 바꾼다(빈 칸으로 다시 보내지 않게)
    db = createFakeFirestore({});
    await makeRetryPersister({ db, timestamp: 'TS' })('CART__L2', full, 'http-500', { retryDocId: 'CART__L2', status: 'pending' });
    expect((await db.collection(RETRIES_COLLECTION).doc('CART__L2').get()).data()!.payload).not.toHaveProperty('bookingDocKeys');
  });

  it('처리기: 참조 글이면 예약 문서 값으로 메일을 만든다 (첫 호출과 같은 값)', async () => {
    db = createFakeFirestore({
      [`bookings/${ORDER}`]: {
        paymentVerified: true, captureID: 'CAP-1', amountUSD: 99, amountKRW: 141570, capturedExchangeRate: 1430, productType: 'charter_seoul_city',
        customerPhone: PHONE, memo: MEMO, pickupLocation: 'Hotel A', dropoffLocation: 'Hotel B', airport: { flightNumber: 'KE001' },
      },
    });
    const out = await runProcessor(retryQueuePayload(full) as any);
    expect(out.statusCode).toBe(200);
    expect(bookingSeen()).toMatchObject({
      customerPhone: PHONE, pickupLocation: 'Hotel A', dropoffLocation: 'Hotel B', airport: { flightNumber: 'KE001' },
    });
    expect(bookingSeen().memo).toContain(MEMO);
    expect(bookingSeen().pickupTime).toBe('09:30');
  });

  it('처리기: 참조 글인데 예약 문서가 없으면 503 — 빈 칸 메일을 보내지 않는다', async () => {
    db = createFakeFirestore({});
    const out = await runProcessor(retryQueuePayload(full) as any);
    expect(out.statusCode).toBe(503);
    expect(sendBookingConfirmation).not.toHaveBeenCalled();
    expect(buildDefault).not.toHaveBeenCalled();
  });

  it('어드민 다시 보내기 기록(recordReplayOutcome)도 예약 문서와 같은 칸만 참조로', async () => {
    const { recordReplayOutcome } = await import('../../api/_shared/booking-processor-trigger.js');
    db = createFakeFirestore({ [`bookings/${ORDER}`]: { customerPhone: PHONE, memo: MEMO } });
    await recordReplayOutcome({ db, retryDocId: ORDER, retryDoc: null, outcome: 'retryable', reason: 'x', payload: { orderID: ORDER, customerPhone: PHONE, memo: MEMO, dropoffLocation: '' }, by: 'admin' } as any);
    const doc: any = (await db.collection(RETRIES_COLLECTION).doc(ORDER).get()).data();
    expect(doc.payload).toEqual({ orderID: ORDER, dropoffLocation: '', bookingDocKeys: ['customerPhone', 'memo'] });
  });

  it('어드민 다시 보내기 기록: 부르는 곳이 읽은 문서를 쓰고, 다시 읽다 실패해도 기록은 남긴다(참조 없이)', async () => {
    const { recordReplayOutcome } = await import('../../api/_shared/booking-processor-trigger.js');
    const payload = { orderID: ORDER, customerPhone: PHONE, memo: MEMO };
    db = createFakeFirestore({});
    await recordReplayOutcome({ db, retryDocId: ORDER, retryDoc: null, outcome: 'retryable', reason: 'x', payload, by: 'admin', bookingDoc: { customerPhone: PHONE, memo: MEMO } } as any);
    expect((await db.collection(RETRIES_COLLECTION).doc(ORDER).get()).data()!.payload).toEqual({ orderID: ORDER, bookingDocKeys: ['customerPhone', 'memo'] });
    const base = createFakeFirestore({});
    const flaky: any = { ...base, collection: (name: string) => (name === 'bookings' ? { doc: () => ({ get: async () => { throw new Error('UNAVAILABLE'); } }) } : base.collection(name)) };
    expect(await recordReplayOutcome({ db: flaky, retryDocId: ORDER, retryDoc: null, outcome: 'retryable', reason: 'x', payload, by: 'admin' } as any)).toBe(true);
    expect((await base.collection(RETRIES_COLLECTION).doc(ORDER).get()).data()!.payload).toEqual(payload);
  });

  it('처리기: 참조 칸이 예약 문서에 없으면 503 — 빈 칸 메일을 보내지 않는다', async () => {
    db = createFakeFirestore({
      [`bookings/${ORDER}`]: { paymentVerified: true, captureID: 'CAP-1', amountUSD: 99, amountKRW: 141570, capturedExchangeRate: 1430, customerPhone: PHONE, memo: MEMO },
    });
    const out = await runProcessor(retryQueuePayload(full) as any);
    expect(out.statusCode).toBe(503);
    expect(sendBookingConfirmation).not.toHaveBeenCalled();
    expect(buildDefault).not.toHaveBeenCalled();
  });

  it('처리기: 통째 글(첫 호출·옛 재시도 문서)은 글 값 그대로 — 예약 문서로 바꾸지 않는다', async () => {
    db = createFakeFirestore({
      [`bookings/${ORDER}`]: { paymentVerified: true, captureID: 'CAP-1', amountUSD: 99, amountKRW: 141570, capturedExchangeRate: 1430, customerPhone: 'DOC-PHONE', pickupLocation: 'DOC' },
    });
    await runProcessor({ ...full, bookingDocKeys: undefined });
    expect(bookingSeen()).toMatchObject({ customerPhone: PHONE, pickupLocation: 'Hotel A' });
  });
});

describe('3. 추정가 정산 안내 — 결제 길에서 표식이 늘 참', () => {
  const estimateDoc = { paymentVerified: true, captureID: 'CAP-1', amountUSD: 300, amountKRW: 429000, capturedExchangeRate: 1430, productType: 'charter_custom_estimate' };

  it('처리기: 글에 표식이 없어도 추정가 상품이면 참, 확정가 상품은 거짓', async () => {
    db = createFakeFirestore({ [`bookings/${ORDER}`]: estimateDoc });
    await runProcessor({ orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '300.00', product: 'charter_custom_estimate', tourDate: '2026-08-01' });
    expect(bookingSeen().requiresReconciliation).toBe(true);
    // 같은 예약이 PDF 바우처·구글 지갑으로 간다(표식 → 안내 글은 voucher.test.ts · google-wallet-pass-20261121.test.ts 가 잠금).
    expect(vi.mocked(generateVoucherPDF).mock.lastCall?.[0]).toMatchObject({ requiresReconciliation: true });
    expect(vi.mocked(createWalletPass).mock.lastCall?.[0]).toMatchObject({ requiresReconciliation: true });

    buildDefault.mockClear();
    db = createFakeFirestore({ [`bookings/${ORDER}`]: { ...estimateDoc, productType: 'charter_seoul_city' } });
    await runProcessor({ orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '300.00', product: 'charter_seoul_city', tourDate: '2026-08-01' });
    expect(bookingSeen().requiresReconciliation).toBe(false);
    expect(vi.mocked(generateVoucherPDF).mock.lastCall?.[0]).toMatchObject({ requiresReconciliation: false });
    expect(vi.mocked(createWalletPass).mock.lastCall?.[0]).toMatchObject({ requiresReconciliation: false });
  });

  it('바우처 PDF 는 메일과 같은 언어를 받는다 (2026-12-15)', async () => {
    for (const [asked, name, want] of [['zh', 'Buyer', 'zh'], [undefined, '김민수', 'ko']] as const) {
      buildDefault.mockClear();
      db = createFakeFirestore({ [`bookings/${ORDER}`]: estimateDoc });
      await runProcessor({ orderID: ORDER, payerEmail: 'buyer@example.com', payerName: name, amount: '300.00', product: 'charter_custom_estimate', tourDate: '2026-08-01', language: asked });
      expect(vi.mocked(generateVoucherPDF).mock.lastCall?.[0]).toMatchObject({ language: want });
      expect((buildDefault.mock.lastCall as any)?.[3]).toBe(want);
    }
  });

  it('그 표식이면 실제 틀 메일에 정산 안내가 들어간다', async () => {
    const real: any = await vi.importActual('../../api/_send-email.js');
    const mail = real.buildDefaultConfirmationEmail({
      bookingRef: 'CT-1', customerName: 'Buyer', customerEmail: 'buyer@example.com', product: 'charter_custom_estimate',
      tourDate: '2026-08-01', pickupLocation: 'Hotel A', paxCount: 2, amountUSD: '300.00', requiresReconciliation: true,
    }, null, null, 'ja', true);
    // 2026-12-14: 안내는 메일 언어(ja)로 — 글 = RECONCILIATION_NOTICE.
    expect(mail.html).toContain('概算料金の精算のご案内');
    expect(mail.text).toContain('概算料金の精算のご案内');
  });

  it('처리기: 예약 문서에 정산 표식이 적혀 있으면(상품 코드 없는 옛 문서) 참', async () => {
    const { productType: _omit, ...noType } = estimateDoc;
    db = createFakeFirestore({ [`bookings/${ORDER}`]: { ...noType, requiresReconciliation: true } });
    await runProcessor({ orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '300.00', tourDate: '2026-08-01' });
    expect(bookingSeen().requiresReconciliation).toBe(true);
  });

  it('처리기: 예약 문서에 상품 코드가 없으면(옛 문서·장바구니) 글의 상품 코드로 정한다', async () => {
    const { productType: _omit, ...noType } = estimateDoc;
    db = createFakeFirestore({ [`bookings/${ORDER}`]: noType });
    await runProcessor({ orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '300.00', product: 'charter_custom_estimate', tourDate: '2026-08-01' });
    expect(bookingSeen().requiresReconciliation).toBe(true);
  });
});
