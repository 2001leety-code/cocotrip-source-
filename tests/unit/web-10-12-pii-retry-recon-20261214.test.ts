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
import { generateVoucherPDF } from '../../api/_generate-voucher.js';
import { createWalletPass } from '../../api/_create-wallet-pass.js';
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
      text: '예약:\n손님: 혜미\n연락처: \n날짜: 2026-07-08\n시각: 18:00\n편명: KE085\n캐리어: S 2 / M 1 / L 0',
      phone: '010-1234-5678',
    });
    expect(splitQuickBookPhone('예약: 7월 8일 Tom +1 555-123-4567 명동 2명')).toEqual({ text: '예약: 7월 8일 Tom  명동 2명', phone: '+1 555-123-4567' });
    expect(splitQuickBookPhone('예약: Li 13812345678 운행 0900-1800 2026-2027')).toEqual({ text: '예약: Li  운행 0900-1800 2026-2027', phone: '13812345678' });
    expect(splitQuickBookPhone('예약: +82 10 1234 5678 성인 2 ₩350,000').phone).toBe('+82 10 1234 5678');
    expect(splitQuickBookPhone('예약: +82 10 1234 5678 성인 2 ₩350,000').text).toBe('예약:  성인 2 ₩350,000');
    // 양식 빈칸 = 빈 값(숫자 3개는 그대로 둔다)
    expect(splitQuickBookPhone('연락처: 010-')).toEqual({ text: '연락처: 010-', phone: '' });
    expect(splitQuickBookPhone('예약: 7월 8일 18시 혜미 명동→인천공항 T1 KE085 성인 2 캐리어 S2 M1').phone).toBe('');
  });

  // 검토 네 번(Astra·Fable)이 낸 꼴 전부. [넣은 글, 뽑을 전화, AI 글에 꼭 남을 조각들]
  //   약속: 전화 값이 맞고 · 전화 아닌 조각은 남고 · 전화 끝 네 자리는 AI 글에 없다(남을 조각에 있는 숫자는 빼고).
  const CASES: Array<[string, string, string[]]> = [
  ['예약:\n손님: 혜미\n연락처: 010-1234-5678\n날짜: 2026-07-08\n시각: 18:00\n편명: KE085\n캐리어: S 2 / M 1 / L 0', '010-1234-5678', ['2026-07-08', '18:00', 'KE085', 'S 2 / M 1 / L 0']],
  ['예약: 7월 8일 Tom +1 555-123-4567 명동 2명', '+1 555-123-4567', ['7월 8일', '명동 2명']],
  ['예약: Li 13812345678 운행 0900-1800 2026-2027', '13812345678', ['0900-1800 2026-2027']],
  ['예약: +82 10 1234 5678 성인 2 ₩350,000', '+82 10 1234 5678', ['성인 2 ₩350,000']],
  ['연락처: 010-', '', ['010-']],
  ['예약: 7월 8일 18시 혜미 명동→인천공항 T1 KE085 성인 2 캐리어 S2 M1', '', ['7월 8일 18시', 'KE085']],
  ['예약: 혜미 연락처:010-1234-5678 7월 8일', '010-1234-5678', ['7월 8일']],
  ['연락처: 010-1234-5678 2026-12-20 18:00', '010-1234-5678', ['2026-12-20 18:00']],
  ['Phone: 1234 5678 18:00 pickup', '1234 5678', ['18:00 pickup']],
  ['Hotel: 123 Teheran-ro, Seoul', '', ['123 Teheran-ro']],
  ['연락처: 2026-12-20', '', ['2026-12-20']],
  ['HP:010-1234-5678', '010-1234-5678', []], ['Tel.010-1234-5678', '010-1234-5678', []], ['핸드폰번호:010-1234-5678', '010-1234-5678', []],
  ['혜미/010-1234-5678/명동', '010-1234-5678', ['혜미/', '/명동']],
  ['예약: 혜미 010 1234-5678', '010 1234-5678', []], ['010-1234 5678', '010-1234 5678', []],
  ['(02) 123-4567', '(02) 123-4567', []], ['예약: Tom (415) 555-0123', '(415) 555-0123', []],
  ['전화: 010-1234-5678, 날짜: 7/8, 시간: 18시', '010-1234-5678', ['날짜: 7/8, 시간: 18시']],
  ['연락처: 010 1234 5678 18:00', '010 1234 5678', ['18:00']],
  ['+82 10-1234-5678 18:00', '+82 10-1234-5678', ['18:00']], ['+82 10-1234-5678 10명', '+82 10-1234-5678', ['10명']],
  ['+82 10-1234-5678 2026-12-20', '+82 10-1234-5678', ['2026-12-20']],
  ['예약: Tom +82 10-1234-5678 2026-07-08 18:00 명동', '+82 10-1234-5678', ['2026-07-08 18:00 명동']],
  ['+1 555-123-4567 2026-07-08', '+1 555-123-4567', ['2026-07-08']], ['+86 138 1234 5678 2026-07-08', '+86 138 1234 5678', ['2026-07-08']],
  ['+1 555-123-4567 18:00', '+1 555-123-4567', ['18:00']], ['+82 10-1234-5678 12/25', '+82 10-1234-5678', ['12/25']],
  ['+82 10 1234 5678 350,000', '+82 10 1234 5678', ['350,000']], ['+82 10 1234 5678 12월 3일', '+82 10 1234 5678', ['12월 3일']],
  ['+1 (415) 555-0123 2 pax', '+1 (415) 555-0123', ['2 pax']], ['+44 20 7946 0958', '+44 20 7946 0958', []],
  ['+82 2 1234 5678, 명동', '+82 2 1234 5678', [', 명동']], ['+82 10-1234-5678, 명동', '+82 10-1234-5678', [', 명동']],
  ['+82 10 1234 5678 1800 픽업', '+82 10 1234 5678', ['1800 픽업']],
  ['연락처: +33 6 12 34 56 78', '+33 6 12 34 56 78', []], ['Tel: +44 (0)20 7946 0958', '+44 (0)20 7946 0958', []],
  ['전화: +82 2-123-4567', '+82 2-123-4567', []], ['+65 9123 4567 25 Dec 10:00', '+65 9123 4567', ['25 Dec 10:00']],
  ['+1 415 555 0123 10 adults', '+1 415 555 0123', ['10 adults']], ['+82 10 1234 5678 10 AM', '+82 10 1234 5678', ['10 AM']],
  ['연락처: 010-1234-5678(카톡)', '010-1234-5678', ['(카톡)']],
  // Astra 3차
  ['Phone: 91234567', '91234567', []], ['Tel: 07700 900123', '07700 900123', []], ['예약: Tom 0412 345 678', '0412 345 678', []],
  ['WhatsApp:\u00A0+82\u00A010\u00A01234\u00A05678', '+82 10 1234 5678', []],
  ['Tel: +44 (0) 7700 900 123', '+44 (0) 7700 900 123', []], ['+82 10 1234 56 78', '+82 10 1234 56 78', []],
  ['Phone: 9123 4567 1800 pickup', '9123 4567 1800', ['pickup']], ['Phone: 9123 4567 10 adults', '9123 4567', ['10 adults']],
  ['연락처: 010-1234-5678 0900-1800', '010-1234-5678', ['0900-1800']],
  ['CT-20261214-0001 138 1234 5678', '138 1234 5678', ['CT-20261214-0001']],
  ['예약:\n손님: 혜미\n연락처: 010-1234-5678\n호텔: +82 2 555 0123', '010-1234-5678', []],
  // 내 탐침
  ['+82-10-1234-5678', '+82-10-1234-5678', []], ['+8210 1234 5678', '+8210 1234 5678', []], ['(+82) 10 1234 5678', '(+82) 10 1234 5678', []],
  ['+82 (0)10 1234 5678', '+82 (0)10 1234 5678', []], ['+81 90-1234-5678 2名', '+81 90-1234-5678', ['2名']],
  ['+61 412 345 678 2 adults', '+61 412 345 678', ['2 adults']], ['+1-415-555-0123', '+1-415-555-0123', []],
  ['+44 7700 900123 KE085', '+44 7700 900123', ['KE085']], ['+65 9123-4567 7/8 18:00', '+65 9123-4567', ['7/8 18:00']],
  ['+86 138-1234-5678 ₩350,000', '+86 138-1234-5678', ['₩350,000']], ['카톡 010.1234.5678', '010.1234.5678', []],
  ['010-1234-5678 CT-20261214-0001', '010-1234-5678', ['CT-20261214-0001']],
  ['예약 CT-20261214-0001 2026-12-20 KE085 2명', '', ['CT-20261214-0001 2026-12-20 KE085 2명']],
  ['+82 10 1234 5678 / 2026.12.20 / 4 pax', '+82 10 1234 5678', ['2026.12.20 / 4 pax']], ['Phone: (415) 555-0123 ext 2', '(415) 555-0123', ['ext 2']],
  ['1588-1234', '', ['1588-1234']], ['02-1234-5678', '02-1234-5678', []], ['+1 212 555 0199, 3 pax', '+1 212 555 0199', [', 3 pax']],
  ['Telephone: 010-1234-5678', '010-1234-5678', []], ['Phone: 9123 4567 12-25', '9123 4567', ['12-25']],
  ['예약: 2026-12-20 09:00 - 18:00 ₩350,000 KE 085 OZ0102', '', ['2026-12-20 09:00 - 18:00 ₩350,000 KE 085 OZ0102']],
  ['예약: 2026.12.20 10:00 명동 롯데호텔 2명 ₩450,000', '', ['2026.12.20 10:00 명동 롯데호텔 2명 ₩450,000']],
  // Fable 3차
  ['연락처: 07911 123456', '07911 123456', []], ['연락처: 0151 23456789', '0151 23456789', []], ['연락처: 91234567', '91234567', []],
  ['전화: 02)123-4567', '02)123-4567', []], ['연락처: 8 916 123-45-67', '8 916 123-45-67', []], ['연락처: 06 12 34 56 78', '06 12 34 56 78', []],
  ['연락처: 001 82 10 1234 5678', '001 82 10 1234 5678', []], ['+212 6 12 34 56 78', '+212 6 12 34 56 78', []], ['+90 532 123 45 67', '+90 532 123 45 67', []],
  ['+886 0912 345 678', '+886 0912 345 678', []], ['+62 0812 3456 7890', '+62 0812 3456 7890', []], ['+49 (0)151 2345 6789', '+49 (0)151 2345 6789', []],
  ['+380 67 123 45 67', '+380 67 123 45 67', []], ['+998 90 123 45 67', '+998 90 123 45 67', []], ['+43 664 1234567', '+43 664 1234567', []],
  ['+358 40 123 4567', '+358 40 123 4567', []], ['+45 12 34 56 78 10 adults', '+45 12 34 56 78', ['10 adults']], ['연락처: +54 9 11 1234-5678', '+54 9 11 1234-5678', []],
  ['+82 10 1234 5678 10 명', '+82 10 1234 5678', ['10 명']], ['+82 10 1234 5678 45만원', '+82 10 1234 5678', ['45만원']], ['+44 20 7946 0958 0930', '+44 20 7946 0958', ['0930']],
  ['연락처：０１０－１２３４－５６７８', '010-1234-5678', []], ['20261220 1800 명동', '', ['20261220 1800 명동']], ['09:00-18:00 350000원', '', ['09:00-18:00 350000원']],
  ['+1 2026-12-20', '', ['2026-12-20']], ['Hostel: 12 Myeongdong-gil', '', ['12 Myeongdong-gil']],
  // Astra 4차
  ['예약: Tom/010-1234-5678/명동', '010-1234-5678', ['Tom/', '/명동']], ['WhatsApp: https://wa.me/821012345678', '821012345678', ['wa.me/']],
  ['연락처: 010  1234 5678', '010 1234 5678', []], ['Tel: +1(415)555-0123', '+1(415)555-0123', []],
  ['연락처: 010 1234 5678/2명', '010 1234 5678', ['/2명']], ['WhatsApp: +65 9123 4567 Dec 25 10:00', '+65 9123 4567', ['Dec 25 10:00']],
  ['예약: Li 18:00 138 1234 5678 명동', '138 1234 5678', ['18:00', '명동']], ['KE 085 138 1234 5678', '138 1234 5678', ['KE 085']],
  ['연락처: 010-1234-5678 45만원', '010-1234-5678', ['45만원']], ['연락처: 010-1234-5678 10 명', '010-1234-5678', ['10 명']],
  ['Phone: 9123 4567 25-12-26', '9123 4567', ['25-12-26']],
  ['예약:\n호텔 전화: 02-1234-5678\n손님: 혜미\n손님 연락처: 010-9876-5432', '010-9876-5432', []],
  ['예약: 전화 0900-1800 사이 가능, 손님 연락처: 010-1234-5678', '010-1234-5678', ['0900-1800 사이 가능']],
  ['연락처: +82-010 1234 5678', '+82-010 1234 5678', []], ['TOM 010-1234-5678', '010-1234-5678', ['TOM']],
  ['전화 010-1234-5678', '010-1234-5678', []], ['Tel 02 1234 5678', '02 1234 5678', []],
  // Fable 4차
  ['예약: Tom +82 10-1234-5678 Dec 20 18:00 명동→인천공항 2 pax', '+82 10-1234-5678', ['Dec 20 18:00 명동→인천공항 2 pax']],
  ['Phone: +82 10-1234-5678\nPax: 2', '+82 10-1234-5678', ['Pax: 2']], ['+86 138 1234 5678 Dec 20', '+86 138 1234 5678', ['Dec 20']],
  ['+82 10-1234-5678/2명', '+82 10-1234-5678', ['/2명']], ['예약: Tom/+82 10-1234-5678/Myeongdong', '+82 10-1234-5678', ['Tom/', '/Myeongdong']],
  ['T.02-123-4567 M.010-1234-5678', '010-1234-5678', ['T.', 'M.']], ['Phone number: 9123 4567', '9123 4567', []], ['Contact: 9123 4567', '9123 4567', []],
  ['(+82)10-1234-5678', '(+82)10-1234-5678', []], ['+52 1 55 1234 5678', '+52 1 55 1234 5678', []], ['예약번호: CT-20261214-0001', '', ['CT-20261214-0001']],
  ['Phone: 9123 4567 2026/12/25', '9123 4567', ['2026/12/25']],
  ];

  it('검토가 낸 꼴 전부: 라벨(줄 중간·붙여 씀·HP·Tel.)·국제번호(짧은 묶음·(0)·국내 0)·나라별 국내 꼴·예약번호 옆·특수 공백/전각', () => {
    const bad: string[] = [];
    for (const [input, phone, keep] of CASES) {
      const r = splitQuickBookPhone(input);
      const tail = phone.replace(/\D/g, '').slice(-4);
      const leak = !!tail && r.text.replace(/\D/g, '').includes(tail) && !keep.some((k) => k.replace(/\D/g, '').includes(tail));
      if (r.phone !== phone || !keep.every((k) => r.text.includes(k)) || leak) bad.push(`${JSON.stringify(input)} => ${JSON.stringify(r)}`);
    }
    expect(bad).toEqual([]);
  });

  it('손님 연락처는 라벨 붙은 번호가 먼저 — 뒤에 호텔 국제번호가 있어도', () => {
    const r = splitQuickBookPhone('예약:\n손님: 혜미\n연락처: 010-1234-5678\n호텔: +82 2 555 0123');
    expect(r.phone).toBe('010-1234-5678');
    expect(r.text).not.toMatch(/5678|0123/);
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

  it('그 표식이면 실제 틀 메일에 정산 안내가 들어간다', async () => {
    const real: any = await vi.importActual('../../api/_send-email.js');
    const mail = real.buildDefaultConfirmationEmail({
      bookingRef: 'CT-1', customerName: 'Buyer', customerEmail: 'buyer@example.com', product: 'charter_custom_estimate',
      tourDate: '2026-08-01', pickupLocation: 'Hotel A', paxCount: 2, amountUSD: '300.00', requiresReconciliation: true,
    }, null, null, 'ja', true);
    expect(mail.html).toContain('Reconciliation Notice');
    expect(mail.text).toContain('ESTIMATE-BASED PRICING');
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
