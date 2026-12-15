/* eslint-disable @typescript-eslint/no-explicit-any -- 처리기·Firestore 모킹 스캐폴딩. */
/**
 * 예약 번호 하나 (2026-12-15).
 * 전: 일반 결제(capturePaypalOrder)·수동 결제(booking-confirm)의 처리기 글에는 bookingRef 가 없어 처리기가 부를 때마다 'CT-날짜-난수'를 새로 만들었다
 *     → 확인 메일·PDF·지갑·시트·텔레그램 번호가 결제 완료 화면·내 예약·관리 페이지·어드민(= 예약 문서 번호)과 달랐다.
 * 잠그는 것: 처리기가 쓰는 번호 = 예약 문서의 bookingRef → 글의 bookingRef → 주문 번호. 새로 만들지 않는다.
 *   배차 단계(AUTO_DISPATCH_BROADCAST)에 넘기는 문서 ID 는 preview-dispatch-suppression-20261109.test.ts 가 잠근다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const seen = vi.hoisted(() => ({ mail: [] as any[], pdf: [] as any[], wallet: [] as any[], sheets: [] as any[], dispatch: [] as any[], payment: [] as any[] }));
const sendBookingConfirmation = vi.fn<(...a: any[]) => Promise<undefined>>(async () => undefined);
let db: ReturnType<typeof createFakeFirestore>;

vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_telegram.js', () => ({
  sendDispatchAlert: vi.fn(async (b: any) => { seen.dispatch.push(b.bookingRef); return { ok: true }; }),
  sendBookingPaymentAlert: vi.fn(async (b: any) => { seen.payment.push(b.bookingRef); return { ok: true }; }),
  sendErrorAlert: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_google-sheets.js', () => ({
  appendBooking: vi.fn(async (b: any) => { seen.sheets.push(b.bookingRef); return { appendedRow: '시트1!A2' }; }),
  updateBookingStatus: vi.fn(async () => true),
}));
vi.mock('../../api/_send-email.js', () => ({
  sendBookingConfirmation: (...a: any[]) => sendBookingConfirmation(...a),
  buildDefaultConfirmationEmail: (b: any) => { seen.mail.push(b.bookingRef); return { subject: 's', html: 'h', text: 't' }; },
  sendEmail: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: vi.fn(async (b: any) => { seen.pdf.push(b.bookingRef); return Buffer.from('%PDF'); }) }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: vi.fn(async (b: any) => { seen.wallet.push(b.bookingRef); return null; }) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: vi.fn(async () => 1430) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));

const { default: handler } = await import('../../api/booking-processor.js');

const ORDER = '5O190127TN364715T';
const savedEnv = { ...process.env };

// 본문 = capturePaypalOrder processorPayload 꼴(bookingRef 없음).
async function run(extra: Record<string, unknown> = {}) {
  const out = { statusCode: 0, body: null as any };
  const res = {
    setHeader() {},
    status(c: number) { out.statusCode = c; return this; },
    json(b: any) { out.body = b; return this; },
    end() { return this; },
  };
  await handler({
    method: 'POST',
    headers: { 'x-internal-token': 'secret-tok' },
    body: {
      orderID: ORDER, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '9.90',
      product: 'charter', tourDate: '2099-12-20', paxCount: 2, language: 'en', ...extra,
    },
  } as any, res as any);
  return out;
}

const bookingDoc = (over: Record<string, unknown> = {}) => ({
  paymentVerified: true, captureID: 'CAP-1', uid: null, amountUSD: 9.9, amountKRW: 14454, capturedExchangeRate: 1460,
  status: 'CONFIRMED', productType: 'charter', tourTime: '', bookingRef: ORDER, orderID: ORDER, ...over,
});

beforeEach(() => {
  process.env.INTERNAL_API_TOKEN = 'secret-tok';
  process.env.VERCEL_ENV = 'production';
  process.env.VERCEL_URL = 'preview-host.vercel.app';
  process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'S';
  for (const list of Object.values(seen)) list.length = 0;
  sendBookingConfirmation.mockReset();
  sendBookingConfirmation.mockResolvedValue(undefined);
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' })) as never;
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'INTERNAL_API_TOKEN', 'GOOGLE_SHEETS_SPREADSHEET_ID']) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

describe('예약 번호 = 예약 문서 번호 하나', () => {
  it('일반 결제(글에 bookingRef 없음): 메일·PDF·지갑·시트·텔레그램 2곳·응답이 모두 예약 문서 번호', async () => {
    db = createFakeFirestore({ [`bookings/${ORDER}`]: bookingDoc() });
    const out = await run();
    expect(out.statusCode).toBe(200);
    expect(seen).toEqual({ mail: [ORDER], pdf: [ORDER], wallet: [ORDER], sheets: [ORDER], dispatch: [ORDER], payment: [ORDER] });
    expect(out.body.data.bookingRef).toBe(ORDER);
  });

  it('메일이 안 나가 다시 처리해도 같은 번호', async () => {
    db = createFakeFirestore({ [`bookings/${ORDER}`]: bookingDoc() });
    sendBookingConfirmation.mockRejectedValueOnce(Object.assign(new Error('auth'), { code: 'EAUTH' }));
    await run();
    await run();
    expect(seen.mail).toEqual([ORDER, ORDER]);
    expect(seen.sheets).toEqual([ORDER]);
  });

  it('수동 결제(QR): 손님이 받은 CT 번호(예약 문서) — 새 CT 도 문서 ID(거래 번호)도 아니다', async () => {
    const CT = 'CT-20261215-101';
    db = createFakeFirestore({ [`bookings/${ORDER}`]: bookingDoc({ bookingRef: CT }) });
    await run(); // booking-confirm processorPayload 에는 bookingRef 가 없다
    expect(seen).toEqual({ mail: [CT], pdf: [CT], wallet: [CT], sheets: [CT], dispatch: [CT], payment: [CT] });
  });

  it('장바구니: 상품마다 자기 번호(주문번호__L0) 그대로', async () => {
    const CHILD = `${ORDER}__L0`;
    db = createFakeFirestore({ [`bookings/${CHILD}`]: bookingDoc({ bookingRef: CHILD, orderID: CHILD }) });
    await run({ orderID: CHILD, bookingRef: CHILD });
    expect(seen).toEqual({ mail: [CHILD], pdf: [CHILD], wallet: [CHILD], sheets: [CHILD], dispatch: [CHILD], payment: [CHILD] });
  });

  it('글과 예약 문서의 번호가 다르면 문서가 이긴다(다른 화면이 모두 문서 값을 읽는다)', async () => {
    db = createFakeFirestore({ [`bookings/${ORDER}`]: bookingDoc() });
    const out = await run({ bookingRef: 'CT-20261201-555' });
    expect(seen.mail).toEqual([ORDER]);
    expect(out.body.data.bookingRef).toBe(ORDER);
  });

  it('예약 문서나 문서의 번호 칸이 없으면 주문 번호(난수를 만들지 않는다)', async () => {
    db = createFakeFirestore({});
    expect((await run()).body.data.bookingRef).toBe(ORDER);
    db = createFakeFirestore({ [`bookings/${ORDER}`]: bookingDoc({ bookingRef: undefined }) });
    expect((await run()).body.data.bookingRef).toBe(ORDER);
    // 문서에 번호 칸이 없고 글에만 있으면 글의 번호.
    db = createFakeFirestore({ [`bookings/${ORDER}`]: bookingDoc({ bookingRef: undefined }) });
    expect((await run({ bookingRef: 'CT-20261215-101' })).body.data.bookingRef).toBe('CT-20261215-101');
  });
});
