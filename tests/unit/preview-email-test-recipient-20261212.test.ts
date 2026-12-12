/* eslint-disable @typescript-eslint/no-explicit-any -- 처리기·메일 모킹 스캐폴딩. */
/**
 * 미리보기 결제 메일 시험 주소 (2026-12-12 운영자 결정).
 *   Gmail 길 먼저 · 시험 주소 = 회사 Gmail +꼬리표 꼴 · 열 범위 = 공통 보내기 함수(_send-email.js)를 거치는 메일 전부,
 *   받는 주소가 시험 주소일 때만 · 11/09 "미리보기 발송 항상 꺼짐" → "회사 시험 주소 1곳만 예외".
 * 잠그는 것(계획 4장 1~9):
 *  1. 운영(Production)은 새 값이 있든 깨졌든 손님 주소로 지금처럼 보낸다.
 *  2~5. 미리보기: 값 없음·주소 다름·값 이상함 = 0통, 같음(앞뒤 빈칸·대소문자 무시) = 그 주소로 정확히 1통 + 가린 주소 로그 1줄.
 *  6. 나가는 메일에 cc·bcc 없음.
 *  7. 처리기: 확인 메일 받는 곳이 시험 주소가 아니면 지금처럼 suppressed: preview_policy · 선점 0.
 *  8. 관리(취소) 링크 메일이 막히면 manageLinkPending 이 남는다.
 *  9. AI 일정 메일·수동 입금 확정 메일·실패 메일 다시 보내기는 시험 값이 있어도 0통.
 *  + 시험 주소가 거절해 PayPal 주소로 다시 보내려다 막히면 "보냄"으로 적지 않는다.
 * 보내기 = nodemailer 를 가짜로 바꿔 센다(실제 메일 0). Firestore = 가짜. 실제 _send-email.js·처리기를 그대로 돌린다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const m = vi.hoisted(() => {
  const sendMail = vi.fn(async (_mail: Record<string, unknown>) => ({ messageId: 'test-msg' }));
  return {
    sendMail,
    createTransport: vi.fn(() => ({ sendMail })),
    checkGmailQuota: vi.fn(async () => ({ ok: true, count: 0 })),
    increment: vi.fn(async () => {}),
    initAdminDb: vi.fn(),
    notify: vi.fn(async () => ({ ok: true })),
  };
});
let db: ReturnType<typeof createFakeFirestore>;

vi.mock('nodemailer', () => ({ default: { createTransport: m.createTransport } }));
vi.mock('../../api/_shared/gmail-quota.js', () => ({ checkGmailQuota: m.checkGmailQuota, incrementGmailSentCount: m.increment, GMAIL_QUOTA_EXCEEDED: 'GMAIL_QUOTA_EXCEEDED' }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: m.initAdminDb }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: m.notify, default: m.notify }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => ({ ok: true, source: 'test' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_telegram.js', () => ({
  sendDispatchAlert: vi.fn(async () => ({ ok: true })),
  sendBookingPaymentAlert: vi.fn(async () => ({ ok: true })),
  sendErrorAlert: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_google-sheets.js', () => ({
  appendBooking: vi.fn(async () => ({ appendedRow: '시트1!A2' })),
  updateBookingStatus: vi.fn(async () => true),
  sheetsCredentials: vi.fn(() => null),
}));
vi.mock('../../api/_ai-employees.js', () => ({
  generateConfirmationEmail: vi.fn(async () => ({ subject: 'AI', html: '<p>AI</p>', text: 'AI' })),
  generateVoucherText: vi.fn(async () => 'voucher'),
}));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: vi.fn(async () => Buffer.from('%PDF-test')) }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: vi.fn(async () => null) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: vi.fn(async () => 1430) }));

import { isPreviewEmailSuppressedFor, isNotificationSuppressed, emailSuppressedReceipt } from '../../api/_shared/preview-notification-policy.js';
import { sendEmail, sendBookingConfirmation } from '../../api/_send-email.js';
import { sendNotificationEmail } from '../../api/_ai_core/emailNotifier.js';
import { sendCustomerEmailWithAlert } from '../../api/_shared/customer-email-trigger.js';
import retrySweep from '../../api/_crons/email-retry-sweep.js';
import processor from '../../api/booking-processor.js';
import { BOOKING_STEP_MARKERS, stepStateField } from '../../api/_shared/booking-idempotency.js';
import { STEP } from '../../api/_shared/processor-outcome.js';

const OWNER = 'owner@example.test'; // GMAIL_USER = 회사 Gmail 자리
const TEST_TO = 'owner+mailtest@example.test'; // 시험 주소 = 회사 Gmail +꼬리표
const GUEST = 'guest@example.invalid';
const PAYER = 'sandbox-buyer@example.invalid';
const MAIL = { subject: 's', html: '<p>h</p>', text: 't' };
const ORDER = 'ORD-MAILTEST-1';
const DOC = `bookings/${ORDER}`;
const REF = 'CT-20261212-001';
const VOUCHER = BOOKING_STEP_MARKERS.voucher;

function setEnv(vercelEnv: string, testTo?: string): void {
  vi.stubEnv('VERCEL_ENV', vercelEnv);
  vi.stubEnv('PREVIEW_EMAIL_TEST_RECIPIENT', testTo as string);
  vi.stubEnv('GMAIL_USER', OWNER);
  vi.stubEnv('GMAIL_APP_PASSWORD', 'test-pass');
  vi.stubEnv('RESEND_API_KEY', undefined as unknown as string);
  vi.stubEnv('INTERNAL_API_TOKEN', 'secret-tok');
  vi.stubEnv('VERCEL_URL', 'cocotrip-git-mail-test.vercel.app');
  vi.stubEnv('BOOKING_MANAGE_SIGNING_SECRET', 'b'.repeat(48));
  vi.stubEnv('AUTO_DISPATCH_BROADCAST', undefined as unknown as string);
}

const sent = (): Array<Record<string, unknown>> => m.sendMail.mock.calls.map((c) => c[0]);
const logText = (): string => JSON.stringify([(console.log as any).mock.calls, (console.warn as any).mock.calls, (console.error as any).mock.calls]);
const passLogs = (): unknown[][] => (console.log as any).mock.calls.filter((c: unknown[]) => String(c[0]).includes('미리보기 시험 주소'));

function expectNothingSent(): void {
  expect(m.sendMail).not.toHaveBeenCalled();
  expect(m.createTransport).not.toHaveBeenCalled();
  expect(m.checkGmailQuota).not.toHaveBeenCalled();
  expect(passLogs()).toHaveLength(0);
}

/** 게스트 예약(관리 링크가 생김). 기본 = 폼 이메일 GUEST, 결제한 PayPal = 샌드박스 구매자 PAYER. */
function seed(doc: Record<string, unknown> = {}): void {
  db = createFakeFirestore({
    [DOC]: {
      paymentVerified: true, captureID: 'CAP-1', amountUSD: 9.9, amountKRW: 14454, capturedExchangeRate: 1460,
      bookingRef: REF, tourTime: '', tourDate: '2099-12-20', productType: 'charter_seoul_city', paypalEnvironment: 'sandbox',
      payerName: 'Sandbox Buyer', payerEmail: PAYER,
      bookerLastName: 'TEST', bookerFirstName: 'GUEST', bookerName: 'TEST GUEST', bookerEmail: GUEST,
      ...doc,
    },
  });
  m.initAdminDb.mockImplementation(() => db);
}

async function runProcessor(body: Record<string, unknown> = {}) {
  const out = { statusCode: 0, body: null as any };
  const res = {
    setHeader() {},
    status(c: number) { out.statusCode = c; return this; },
    json(b: any) { out.body = b; return this; },
    end() { return this; },
  };
  await processor({
    method: 'POST',
    headers: { 'x-internal-token': 'secret-tok' },
    body: { orderID: ORDER, bookingRef: REF, payerEmail: PAYER, payerName: 'Sandbox Buyer', amount: '9.90', product: 'charter', tourDate: '2099-12-20', language: 'en', ...body },
  } as any, res as any);
  return out;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.sendMail.mockImplementation(async () => ({ messageId: 'test-msg' }));
  m.initAdminDb.mockImplementation(() => null);
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network denied in test'))));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('1. 운영(Production)은 지금 그대로 — 새 값이 있든 깨졌든', () => {
  it.each([undefined, TEST_TO, `${TEST_TO},${GUEST}`, ' broken \n value ', `Owner <${TEST_TO}>`])('값 %j → 손님 주소로 1통, 시험 주소 로그 없음', async (value) => {
    setEnv('production', value);
    expect(await sendEmail({ to: GUEST, ...MAIL })).toEqual({ messageId: 'test-msg' });
    expect(sent()).toHaveLength(1);
    expect(sent()[0].to).toBe(GUEST);
    expect(passLogs()).toHaveLength(0);
    // 운영은 받는 곳을 보지 않는다(배열이어도 지금처럼 막지 않는다).
    expect(isPreviewEmailSuppressedFor(GUEST)).toBe(false);
    expect(isPreviewEmailSuppressedFor([GUEST])).toBe(false);
  });

  it('개발(development)·VERCEL_ENV 없음도 그대로', async () => {
    setEnv('development', TEST_TO);
    await sendEmail({ to: GUEST, ...MAIL });
    vi.stubEnv('VERCEL_ENV', undefined as unknown as string);
    await sendEmail({ to: GUEST, ...MAIL });
    expect(sent().map((x) => x.to)).toEqual([GUEST, GUEST]);
  });

  it('처리기: 시험 값이 있어도 확인 메일 = 폼 주소, 관리 링크 = PayPal 주소로 따로 — 지금처럼 2통', async () => {
    setEnv('production', TEST_TO);
    seed();
    const r = await runProcessor();
    expect(r.body.data.steps.email).toBe('ok');
    expect(sent().map((x) => x.to)).toEqual([GUEST, PAYER]);
    expect(db.__get(DOC).manageLinkPending).toBeUndefined();
    expect(db.__get(DOC).manageLinkSentAt).toBeTruthy();
  });
});

describe('2~5. 미리보기 — 받는 주소가 시험 주소와 같을 때만', () => {
  it('2. 값 없음 → 시험 주소로 보내도 0통', async () => {
    setEnv('preview');
    expect(await sendEmail({ to: TEST_TO, ...MAIL })).toEqual(emailSuppressedReceipt());
    expect(await sendBookingConfirmation(TEST_TO, MAIL, 'v', null, null, null, 'en')).toEqual(emailSuppressedReceipt());
    expectNothingSent();
  });

  it('3. 주소 다름 → 0통', async () => {
    setEnv('preview', TEST_TO);
    for (const to of [GUEST, PAYER, OWNER, 'owner+other@example.test']) {
      expect(isNotificationSuppressed(await sendEmail({ to, ...MAIL }))).toBe(true);
    }
    expect(isNotificationSuppressed(await sendBookingConfirmation(GUEST, MAIL, 'v'))).toBe(true);
    expectNothingSent();
  });

  it('4. 같음(앞뒤 빈칸·대소문자 무시) → 정확히 그 주소로 1통 + 가린 주소 로그 1줄', async () => {
    setEnv('preview', ' Owner+MailTest@Example.TEST \n');
    expect(await sendEmail({ to: 'OWNER+mailtest@example.test ', ...MAIL })).toEqual({ messageId: 'test-msg' });
    expect(sent()).toHaveLength(1);
    expect(typeof sent()[0].to).toBe('string');
    expect(String(sent()[0].to).trim().toLowerCase()).toBe(TEST_TO);
    expect(passLogs()).toEqual([[expect.stringContaining('미리보기 시험 주소'), 'o***@example.test']]);
    expect(logText()).not.toContain('mailtest@');
  });

  it('4. 예약 확인 메일(PDF·관리 링크)도 같은 문 → 그 주소로 1통', async () => {
    setEnv('preview', TEST_TO);
    await sendBookingConfirmation(TEST_TO, MAIL, 'v', Buffer.from('%PDF-test'), null, { url: 'https://x.invalid/booking/manage#t=a.b', language: 'en' }, 'en');
    expect(sent()).toHaveLength(1);
    expect(sent()[0].to).toBe(TEST_TO);
    expect((sent()[0].attachments as any[])[0]).toMatchObject({ filename: 'CocoTripKR_Voucher.pdf' });
  });

  it('4. 회사 도메인(@cocotripkr.com) 시험 주소도 받는다', async () => {
    setEnv('preview', 'qa-mail@cocotripkr.com');
    await sendEmail({ to: 'qa-mail@cocotripkr.com', ...MAIL });
    expect(sent().map((x) => x.to)).toEqual(['qa-mail@cocotripkr.com']);
  });

  it.each([
    ['주소 2개(쉼표)', `${TEST_TO},${GUEST}`, TEST_TO],
    ['주소 2개(빈칸)', `${TEST_TO} ${GUEST}`, TEST_TO],
    ['주소 2개(줄바꿈)', `${TEST_TO}\n${GUEST}`, TEST_TO],
    ['주소 2개(세미콜론)', `${TEST_TO};${GUEST}`, TEST_TO],
    ['이름 + 꺾쇠', `Owner <${TEST_TO}>`, TEST_TO],
    ['빈 값', '', ''],
    ['빈칸만', '   ', '   '],
    ['회사 것 아님(남의 주소)', GUEST, GUEST],
    ['회사 것 아님(Gmail 이름이 다름)', 'ownerx@example.test', 'ownerx@example.test'],
    ['회사 것 아님(꼬리표 아닌 덧붙임)', 'owner.x@example.test', 'owner.x@example.test'],
    ['회사 것 아님(도메인 다름)', 'owner+t@other.test', 'owner+t@other.test'],
    ['회사 것 아님(도메인 뒤 덧붙임)', 'owner+t@example.test.evil.test', 'owner+t@example.test.evil.test'],
    ['회사 것 아님(cocotripkr.com 흉내)', 'qa@cocotripkr.com.evil.test', 'qa@cocotripkr.com.evil.test'],
    ['회사 것 아님(cocotripkr.com 하위 도메인)', 'qa@mail.cocotripkr.com', 'qa@mail.cocotripkr.com'],
  ])('5. 값이 이상함(%s) → 0통', async (_label, value, to) => {
    setEnv('preview', value);
    expect(isNotificationSuppressed(await sendEmail({ to, ...MAIL }))).toBe(true);
    expect(isNotificationSuppressed(await sendBookingConfirmation(to, MAIL, 'v'))).toBe(true);
    expectNothingSent();
  });

  it('5. GMAIL_USER 가 없으면 +꼬리표 주소가 회사 것인지 못 가린다 → 0통', async () => {
    setEnv('preview', TEST_TO);
    vi.stubEnv('GMAIL_USER', undefined as unknown as string);
    expect(isNotificationSuppressed(await sendEmail({ to: TEST_TO, ...MAIL }))).toBe(true);
    expectNothingSent();
  });

  it.each([
    ['배열', [TEST_TO]],
    ['한 줄에 두 주소', `${TEST_TO}, ${GUEST}`],
    ['이름 + 꺾쇠', `Owner <${TEST_TO}>`],
    ['없음', undefined],
  ])('5. 받는 곳이 주소 1개 글자가 아님(%s) → 0통', async (_label, to) => {
    setEnv('preview', TEST_TO);
    expect(isNotificationSuppressed(await sendEmail({ to, ...MAIL }))).toBe(true);
    expectNothingSent();
  });

  it('5. 소문자로 바꾸면 ASCII 가 되는 글자(켈빈 기호 K)로 시험 주소 흉내 → 0통', async () => {
    setEnv('preview', 'qa-mail@cocotripkr.com');
    const lookalike = 'qa-mail@cocotripKr.com';
    expect(lookalike.toLowerCase()).toBe('qa-mail@cocotripkr.com'); // 흉내가 실제로 같아 보이는지 먼저 확인
    expect(isNotificationSuppressed(await sendEmail({ to: lookalike, ...MAIL }))).toBe(true);
    expect(isNotificationSuppressed(await sendBookingConfirmation(lookalike, MAIL, 'v'))).toBe(true);
    expectNothingSent();
  });
});

describe('6. 나가는 메일에 cc·bcc 없음', () => {
  it('부르는 쪽이 cc·bcc 를 넣어도 떨어진다 — 받는 곳은 시험 주소 1개뿐', async () => {
    setEnv('preview', TEST_TO);
    const withCopies = { to: TEST_TO, cc: GUEST, bcc: PAYER, ...MAIL };
    await sendEmail(withCopies);
    await sendBookingConfirmation(TEST_TO, MAIL, 'v', Buffer.from('%PDF-test'), null, null, 'en');
    expect(sent()).toHaveLength(2);
    for (const mail of sent()) {
      expect(mail).not.toHaveProperty('cc');
      expect(mail).not.toHaveProperty('bcc');
      expect(mail.to).toBe(TEST_TO);
    }
    expect(JSON.stringify(sent())).not.toMatch(/guest@|sandbox-buyer@/);
  });
});

describe('7. 처리기 — 확인 메일 받는 곳이 시험 주소가 아니면 지금처럼', () => {
  function expectEmailStepClosed(r: { statusCode: number; body: any }): void {
    expect(r.statusCode).toBe(200);
    expect(r.body.data.steps.email).toBe('suppressed: preview_policy');
    expect(r.body.data.stepStatus.email).toBe(STEP.SKIPPED);
    expect(r.body.data.steps.voucherStatus).toBe('suppressed: preview_policy');
    expect(r.body.data.notificationSuppression.email).toEqual(emailSuppressedReceipt());
    const doc = db.__get(DOC);
    // 선점 0: 확인 메일 단계 표식·상태가 문서에 없다. "보내야 함" 표시도 없다.
    for (const k of [VOUCHER, stepStateField(VOUCHER), 'voucherFailedAt', 'voucherError', 'manageLinkPending', 'manageLinkSentAt']) {
      expect(doc[k]).toBeUndefined();
    }
    expectNothingSent();
  }

  it('폼 주소 ≠ 시험 주소 → suppressed: preview_policy · 선점 0 · 0통', async () => {
    setEnv('preview', TEST_TO);
    seed();
    expectEmailStepClosed(await runProcessor());
  });

  it('PayPal 주소만 시험 주소여도(폼 주소는 다름) 메일 단계는 닫힘 — 문은 확인 메일 받는 곳 하나', async () => {
    setEnv('preview', TEST_TO);
    seed({ payerEmail: TEST_TO });
    expectEmailStepClosed(await runProcessor({ payerEmail: TEST_TO }));
  });

  it('값 없음 → 폼 주소가 시험 주소 꼴이어도 닫힘', async () => {
    setEnv('preview');
    seed({ bookerEmail: TEST_TO });
    expectEmailStepClosed(await runProcessor());
  });

  it('폼 주소 = 시험 주소(PayPal 도 같음) → 선점하고 그 주소로 확인 메일 1통(링크 포함) · 단계 완료', async () => {
    setEnv('preview', TEST_TO);
    seed({ bookerEmail: TEST_TO, payerEmail: TEST_TO });
    const r = await runProcessor({ payerEmail: TEST_TO });
    expect(r.body.data.steps.email).toBe('ok');
    expect(r.body.data.stepStatus.email).toBe(STEP.COMPLETED);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].to).toBe(TEST_TO);
    expect(String(sent()[0].text)).toContain('/booking/manage#t=');
    expect(db.__get(DOC)[stepStateField(VOUCHER)]).toBe('completed');
    expect(passLogs()).toHaveLength(1);
  });
});

describe('8. 관리(취소) 링크 메일이 막히면 manageLinkPending 이 남는다', () => {
  it('폼 = 시험 주소, PayPal = 샌드박스 구매자 → 확인 메일 1통(시험 주소) · 링크 메일 0통 · 표시 남음', async () => {
    setEnv('preview', TEST_TO);
    seed({ bookerEmail: TEST_TO });
    const r = await runProcessor();
    expect(r.body.data.steps.email).toBe('ok');
    expect(sent().map((x) => x.to)).toEqual([TEST_TO]);
    expect(String(sent()[0].text)).not.toContain('/booking/manage');
    const doc = db.__get(DOC);
    expect(doc.manageLinkPending).toMatchObject({ version: 0 });
    expect(doc.manageLinkSentAt).toBeUndefined();
    expect(logText()).not.toMatch(/booking\/manage|#t=|sandbox-buyer@/);
  });
});

describe('9. 따로 닫힌 곳은 시험 값이 있어도 0통', () => {
  it('AI 일정 메일(emailNotifier)', async () => {
    setEnv('preview', TEST_TO);
    expect(await sendNotificationEmail({ email: TEST_TO, guestName: 'g', tourTitle: 't', planId: 'p', planUrl: '/p' })).toEqual(emailSuppressedReceipt());
    expectNothingSent();
  });

  it('수동 입금 확정 메일(customer-email-trigger)', async () => {
    setEnv('preview', TEST_TO);
    const add = vi.fn();
    const fakeDb = { collection: vi.fn(() => ({ add })) };
    expect(await sendCustomerEmailWithAlert({ db: fakeDb, to: TEST_TO, ...MAIL, context: { emailType: 'test' } })).toEqual({ ok: false, ...emailSuppressedReceipt() });
    expect(fakeDb.collection).not.toHaveBeenCalled();
    expectNothingSent();
  });

  it('실패 메일 다시 보내기(email-retry-sweep) — DB 도 안 연다', async () => {
    setEnv('preview', TEST_TO);
    const res = { status: vi.fn(), json: vi.fn() };
    res.status.mockReturnValue(res);
    await retrySweep({}, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ ok: true, swept: 0, ...emailSuppressedReceipt() });
    expect(m.initAdminDb).not.toHaveBeenCalled();
    expectNothingSent();
  });
});

describe('시험 주소가 거절해 PayPal 주소로 다시 보내려다 막히면 "보냄"으로 적지 않는다', () => {
  it('EENVELOPE → PayPal(샌드박스) 주소는 막힘 → 확인 메일 단계 = 실패·재시도 · 선점 풀림 · 링크 표시 남음', async () => {
    setEnv('preview', TEST_TO);
    seed({ bookerEmail: TEST_TO });
    m.sendMail.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'EENVELOPE' }));
    const r = await runProcessor();
    expect(r.body.data.steps.email).toBe('error: refused');
    expect(r.body.data.stepStatus.email).toBe(STEP.RETRYABLE);
    expect(m.sendMail).toHaveBeenCalledTimes(1); // 시험 주소로 1번 시도뿐 — PayPal 주소로는 안 나감
    const doc = db.__get(DOC);
    expect(doc.voucherError).toBe('refused');
    expect(doc[VOUCHER]).toBeUndefined();
    expect(doc[stepStateField(VOUCHER)]).toBeUndefined();
    expect(doc.manageLinkPending).toMatchObject({ version: 0 });
  });
});
