/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * web-10-12 (2026-12-14): 개인정보 길 정리 + 추정가 정산 안내 보장.
 *  1. 텔레그램 빠른 예약 — 전화번호는 AI(Gemini)로 안 간다. 로컬에서 뽑아 customerPhone 에 넣는다.
 *  2. 재시도 큐 — 예약 문서에 있는 손님 정보 칸(전화·메모·픽업/하차·공항)은 참조로만, 마법사 상태 통째는 안 남긴다.
 *     처리기는 적힌 칸만 예약 문서에서 채우고, 문서가 없으면 503(빈 칸으로 손님 메일을 보내지 않음).
 *  3. 추정가 상품(charter_custom_estimate)은 글에 표식이 없어도 확인 메일·바우처·지갑 표식이 참.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { splitQuickBookPhone } from '../../api/_shared/quick-book-phone.js';
import { retryQueuePayload, bookingDocKeysOf } from '../../api/_shared/retry-payload.js';
import {
  acquirePaymentAttempt, persistBookingsAtomically, makeRetryPersister, RETRIES_COLLECTION,
} from '../../api/_shared/payment-fulfillment-recovery.js';

const sendBookingConfirmation = vi.fn(async () => undefined);
const buildDefault = vi.fn((..._args: any[]) => ({ subject: 's', html: 'h', text: 't' }));
const llmPrompts: string[] = [];
let llmReply = '{}';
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
vi.mock('../../api/_shared/llm/index.js', () => ({
  resolveLlmApiKey: () => 'k',
  createLlmModel: () => ({
    generateContent: async (prompt: string) => { llmPrompts.push(prompt); return { response: { text: () => llmReply } }; },
  }),
}));

const { default: handler } = await import('../../api/booking-processor.js');
const { geminiParseBookingInput } = await import('../../api/telegram-webhook-admin.js');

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
  llmPrompts.length = 0;
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' })) as never;
});
afterEach(() => {
  for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'INTERNAL_API_TOKEN', 'GOOGLE_SHEETS_SPREADSHEET_ID']) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('1. 빠른 예약 — 전화번호는 AI 로 안 간다', () => {
  it('양식·자연어·국제 번호를 뽑고 지운다, 날짜·시각·편명·짐·시간대는 그대로', () => {
    const form = '예약:\n손님: 혜미\n연락처: 010-1234-5678\n날짜: 2026-07-08\n시각: 18:00\n편명: KE085\n캐리어: S 2 / M 1 / L 0';
    expect(splitQuickBookPhone(form)).toEqual({
      text: '예약:\n손님: 혜미\n연락처:\n날짜: 2026-07-08\n시각: 18:00\n편명: KE085\n캐리어: S 2 / M 1 / L 0',
      phone: '010-1234-5678',
    });
    expect(splitQuickBookPhone('예약: 7월 8일 Tom +1 555-123-4567 명동 2명')).toEqual({ text: '예약: 7월 8일 Tom  명동 2명', phone: '+1 555-123-4567' });
    expect(splitQuickBookPhone('예약: Li 13812345678 운행 0900-1800 2026-2027')).toEqual({ text: '예약: Li  운행 0900-1800 2026-2027', phone: '13812345678' });
    expect(splitQuickBookPhone('예약: +82 10 1234 5678 성인 2 ₩350,000').phone).toBe('+82 10 1234 5678');
    expect(splitQuickBookPhone('예약: +82 10 1234 5678 성인 2 ₩350,000').text).toBe('예약:  성인 2 ₩350,000');
    // 양식 빈칸 = 빈 값
    expect(splitQuickBookPhone('연락처: 010-')).toEqual({ text: '연락처:', phone: '' });
    expect(splitQuickBookPhone('예약: 7월 8일 18시 혜미 명동→인천공항 T1 KE085 성인 2 캐리어 S2 M1').phone).toBe('');
  });

  it('Gemini 프롬프트에 전화번호·customerPhone 칸이 없고, customerPhone 은 로컬 값으로 덮어쓴다', async () => {
    llmReply = JSON.stringify({ customerName: '혜미', customerPhone: '+1 000 000 0000', from: '명동', to: '인천공항' });
    const parsed = await geminiParseBookingInput('예약:\n손님: 혜미\n연락처: 010-1234-5678\n출발: 명동');
    expect(llmPrompts).toHaveLength(1);
    expect(llmPrompts[0]).not.toMatch(/1234|5678|customerPhone/);
    expect(llmPrompts[0]).toContain('손님: 혜미');
    expect(parsed.customerPhone).toBe('010-1234-5678');
    llmReply = JSON.stringify({ customerName: 'X', customerPhone: '+1 000 000 0000' });
    expect((await geminiParseBookingInput('예약: X 명동')).customerPhone).toBe('');
  });
});

describe('2. 재시도 큐 — 손님 정보는 예약 문서 참조로만', () => {
  const full = {
    orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '99.00', product: 'charter_seoul_city',
    tourDate: '2026-08-01', pickupLocation: 'Hotel A', dropoffLocation: 'Hotel B', paxCount: 2, vehicleType: 'staria',
    customerPhone: PHONE, couponApplied: false, memo: MEMO, airport: { flightNumber: 'KE001' }, language: 'en',
    itineraryData: { wizard: { customerName: 'Kim', customerPhone: PHONE, pickupTime: '09:30', startTime: null }, estimateBreakdown: { x: 1 } },
  };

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

  it('결제 순간 만드는 재시도 문서(persistBookingsAtomically)·실패 기록(makeRetryPersister)에 손님 정보가 없다', async () => {
    db = createFakeFirestore({});
    const acquired: any = await acquirePaymentAttempt({
      db, orderID: ORDER, flow: 'single', environment: 'live', requestKey: 'k', intent: { version: 1, body: {} },
    } as any);
    expect(acquired.kind).toBe('claimed');
    await persistBookingsAtomically({
      db, attempt: acquired.attempt, timestamp: 'TS',
      bookings: [{ orderID: ORDER, doc: { status: 'CONFIRMED', customerPhone: PHONE, memo: MEMO }, payload: full, source: 'capturePaypalOrder' }],
    } as any);
    const retry: any = (await db.collection(RETRIES_COLLECTION).doc(ORDER).get()).data();
    expect(retry.payload).toEqual(retryQueuePayload(full));
    const booking: any = (await db.collection('bookings').doc(ORDER).get()).data();
    expect(booking.customerPhone).toBe(PHONE);

    db = createFakeFirestore({});
    await makeRetryPersister({ db, timestamp: 'TS' })('CART__L1', full, 'http-500', { retryDocId: 'CART__L1', status: 'pending' });
    const persisted: any = (await db.collection(RETRIES_COLLECTION).doc('CART__L1').get()).data();
    expect(JSON.stringify(persisted.payload)).not.toMatch(/9876|Vegan|Hotel|KE001|Kim/);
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

    buildDefault.mockClear();
    db = createFakeFirestore({ [`bookings/${ORDER}`]: { ...estimateDoc, productType: 'charter_seoul_city' } });
    await runProcessor({ orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '300.00', product: 'charter_seoul_city', tourDate: '2026-08-01' });
    expect(bookingSeen().requiresReconciliation).toBe(false);
  });

  it('그 표식이면 실제 틀 메일에 정산 안내가 들어간다', async () => {
    const real: any = await vi.importActual('../../api/_send-email.js');
    const mail = real.buildDefaultConfirmationEmail({
      bookingRef: 'CT-1', customerName: 'Buyer', customerEmail: 'buyer@example.com', product: 'charter_custom_estimate',
      tourDate: '2026-08-01', pickupLocation: 'Hotel A', paxCount: 2, amountUSD: '300.00', requiresReconciliation: true,
    }, null, null, 'ja', true);
    expect(mail.html).toContain('Reconciliation Notice');
    expect(mail.text).toContain('ESTIMATE-BASED PRICING');
  });

  it('처리기: 예약 문서에 상품 코드가 없으면(옛 문서·장바구니) 글의 상품 코드로 정한다', async () => {
    const { productType: _omit, ...noType } = estimateDoc;
    db = createFakeFirestore({ [`bookings/${ORDER}`]: noType });
    await runProcessor({ orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '300.00', product: 'charter_custom_estimate', tourDate: '2026-08-01' });
    expect(bookingSeen().requiresReconciliation).toBe(true);
  });
});
