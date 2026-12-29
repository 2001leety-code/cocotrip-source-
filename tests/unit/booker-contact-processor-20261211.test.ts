/* eslint-disable @typescript-eslint/no-explicit-any -- 처리기·Firestore 모킹 스캐폴딩. */
/**
 * 예약자(폼) 이름·이메일 → 결제 뒤 처리기 (2026-12-11, 운영자 결정 a·c·d).
 * 잠그는 것:
 *  - d: 확인 메일 인사·PDF·지갑·시트 B·C·텔레그램 알림 = 예약 문서 bookerName·bookerEmail. 없으면 PayPal 값.
 *  - a: 확인 메일·바우처 = 폼 이메일. 게스트 관리(취소) 링크는 결제한 PayPal 주소로 따로(처음 보내는 문구).
 *       두 주소가 같거나(대소문자 무시) 폼 이메일이 없으면 지금처럼 한 통(링크 포함). 회원 예약은 링크 없음 = 한 통.
 *  - 따로 보내기 실패 = 확인 메일 단계를 다시 열지 않는다(두 통 방지) · manageLinkPending 이 남아 어드민이 다시 보낸다 ·
 *       알림에 링크·주소가 없다. 성공하면 pending 을 지우고 manageLinkSentAt.
 *  - payerName·payerEmail 은 문서에서 그대로(정산·환불 근거).
 *  - Fable 꼭 1 (2026-12-12): 확인 메일 받는 곳이 PayPal 주소가 아니면 AI 메일·바우처 글을 쓰지 않고 기본 템플릿(폼 값).
 *       받는 곳 = PayPal 주소(폼 이메일 없음·같은 주소)면 지금처럼 AI.
 *  - Fable 꼭 2 (2026-12-12): 메일 서버가 폼 주소를 거절(EENVELOPE·EMESSAGE)하면 PayPal 주소로 한 번만 다시 보낸다.
 *       결과 미상·이미 PayPal 주소·다시 보내기 실패는 지금 길 그대로.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const seen = vi.hoisted(() => ({
  sheets: [] as any[], pdf: [] as any[], wallet: [] as any[], template: [] as any[], templateArgs: [] as any[], pdfOut: null as any,
  dispatch: [] as any[], payment: [] as any[], confirm: [] as any[][], plain: [] as any[], alerts: [] as any[],
  plainFail: null as null | Error,
  confirmFail: null as null | Error,
  confirmFailOnce: false,
  pendingAtConfirm: [] as any[],
}));
let db: ReturnType<typeof createFakeFirestore>;

vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_telegram.js', () => ({
  sendDispatchAlert: vi.fn(async (b: any) => { seen.dispatch.push({ ...b }); return { ok: true }; }),
  sendBookingPaymentAlert: vi.fn(async (b: any) => { seen.payment.push({ ...b }); return { ok: true }; }),
  sendErrorAlert: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({
  throttledTelegramAlert: vi.fn(async (a: any) => { seen.alerts.push(a); return { ok: true }; }),
}));
vi.mock('../../api/_google-sheets.js', () => ({
  appendBooking: vi.fn(async (b: any) => { seen.sheets.push({ ...b }); return { appendedRow: '시트1!A2' }; }),
  updateBookingStatus: vi.fn(async () => true),
}));
vi.mock('../../api/_send-email.js', () => ({
  sendBookingConfirmation: vi.fn(async (...args: any[]) => {
    seen.confirm.push(args);
    // "보내야 함" 표시가 확인 메일보다 먼저 남았는지 — 보내는 순간의 문서 상태.
    seen.pendingAtConfirm.push((db.__get(`bookings/ORD-BOOKER-1`) || {}).manageLinkPending || null);
    if (seen.confirmFail) {
      const e = seen.confirmFail;
      if (seen.confirmFailOnce) seen.confirmFail = null;
      throw e;
    }
  }),
  buildDefaultConfirmationEmail: vi.fn((b: any, ...rest: any[]) => { seen.template.push({ ...b }); seen.templateArgs.push(rest); return { subject: 's', html: 'h', text: 't' }; }),
  sendEmail: vi.fn(async (opts: any) => {
    seen.plain.push(opts);
    if (seen.plainFail) throw seen.plainFail;
    return { ok: true };
  }),
}));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: vi.fn(async (b: any) => { seen.pdf.push({ ...b }); return seen.pdfOut; }) }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: vi.fn(async (b: any) => { seen.wallet.push({ ...b }); return null; }) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: vi.fn(async () => 1430) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));

const { default: handler } = await import('../../api/booking-processor.js');
const { notify } = await import('../../api/_shared/notify.js');

const ORDER = 'ORD-BOOKER-1';
const DOC = `bookings/${ORDER}`;
const REF = 'CT-20261211-001';
const PAYER = { name: 'Paypal Payer', email: 'payer@example.invalid' };
const BOOKER = { lastName: 'HONG', firstName: 'GILDONG', name: 'HONG GILDONG', email: 'booker@example.invalid' };
const savedEnv = { ...process.env };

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
      orderID: ORDER, bookingRef: REF, payerEmail: PAYER.email, payerName: PAYER.name,
      amount: '9.90', product: 'charter', tourDate: '2099-12-20', memo: 'free note', language: 'en', ...extra,
    },
  } as any, res as any);
  return out;
}

/** 기본 = 게스트(uid·userEmail 없음) + 예약자 칸 있음 → 관리 링크가 생기는 예약. */
function seed(doc: Record<string, unknown> = {}) {
  db = createFakeFirestore({
    [DOC]: {
      paymentVerified: true, captureID: 'CAP-1', amountUSD: 9.9, amountKRW: 14454, capturedExchangeRate: 1460,
      bookingRef: REF, tourTime: '', tourDate: '2099-12-20', productType: 'charter_seoul_city', paypalEnvironment: 'sandbox',
      payerName: PAYER.name, payerEmail: PAYER.email,
      bookerLastName: BOOKER.lastName, bookerFirstName: BOOKER.firstName, bookerName: BOOKER.name, bookerEmail: BOOKER.email,
      ...doc,
    },
  });
}

const customerSides = () => [seen.sheets, seen.pdf, seen.wallet, seen.dispatch, seen.payment];

beforeEach(() => {
  process.env.INTERNAL_API_TOKEN = 'secret-tok';
  process.env.VERCEL_ENV = 'production';
  process.env.VERCEL_URL = 'preview-host.vercel.app';
  process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'S';
  process.env.BOOKING_MANAGE_SIGNING_SECRET = 'b'.repeat(48);
  for (const list of [...customerSides(), seen.template, seen.templateArgs, seen.confirm, seen.plain, seen.alerts, seen.pendingAtConfirm]) list.length = 0;
  seen.plainFail = null;
  seen.confirmFail = null;
  seen.confirmFailOnce = false;
  seen.pdfOut = null;
  vi.mocked(notify).mockClear();
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' })) as never;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'INTERNAL_API_TOKEN', 'GOOGLE_SHEETS_SPREADSHEET_ID', 'BOOKING_MANAGE_SIGNING_SECRET']) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

// 2026-12-20: 장바구니 손님 — 일반 메일 주소·영문 이름이어도 받은 화면 언어로 메일·PDF 를 만든다. 없으면 예전처럼 짐작(여기선 en).
it.each([['ja', 'ja'], ['zh', 'zh'], ['ko', 'ko'], [undefined, 'en']])('requested language %s → mail and PDF in %s', async (language, expected) => {
  seed();
  await run({ language });
  expect(seen.templateArgs.map((a) => a[2])).toEqual([expected]);
  expect(seen.confirm.map((a) => a[6])).toEqual([expected]);
  expect(seen.pdf.map((b) => b.language)).toEqual([expected]);
});

describe('booking-processor — 예약자(폼) 이름·이메일 (결정 d)', () => {
  it('시트·PDF·지갑·기본 템플릿 메일·텔레그램 두 알림이 모두 폼 이름·이메일, 문서의 PayPal 값은 그대로', async () => {
    seed();
    const r = await run();
    expect(r.statusCode).toBe(200);
    for (const list of [...customerSides(), seen.template]) {
      expect(list).toHaveLength(1);
      expect(list[0].customerName).toBe(BOOKER.name);
      expect(list[0].customerEmail).toBe(BOOKER.email);
    }
    // Fable 꼭 1: 받는 곳(폼) ≠ PayPal → 기본 템플릿 그대로 보낸다.
    expect(seen.confirm).toHaveLength(1);
    expect(seen.confirm[0][0]).toBe(BOOKER.email);
    expect(seen.confirm[0][1]).toEqual({ subject: 's', html: 'h', text: 't' });
    expect(seen.confirm[0][2]).toBe('');
    expect(db.__get(DOC)).toMatchObject({ payerName: PAYER.name, payerEmail: PAYER.email, bookerName: BOOKER.name, bookerEmail: BOOKER.email });
  });

  it('예약자 칸이 없으면(장바구니·옛 예약) 지금처럼 PayPal 이름·이메일', async () => {
    seed({ bookerLastName: undefined, bookerFirstName: undefined, bookerName: undefined, bookerEmail: undefined });
    await run();
    // 2026-12-13: 받는 곳이 PayPal 주소여도 정해진 틀 1번, AI 메일·바우처 글 0번.
    for (const list of [...customerSides(), seen.template]) {
      expect(list).toHaveLength(1);
      expect(list[0].customerName).toBe(PAYER.name);
      expect(list[0].customerEmail).toBe(PAYER.email);
    }
    expect(seen.confirm).toHaveLength(1);
    expect(seen.confirm[0][0]).toBe(PAYER.email);
    expect(seen.confirm[0][5]).toMatchObject({ url: expect.stringContaining('/booking/manage#t=') });
    expect(seen.plain).toHaveLength(0);
  });

  it('이름만 비면 이름은 PayPal, 이메일은 폼 — 칸마다 따로 돌아간다', async () => {
    seed({ bookerName: '' });
    await run();
    expect(seen.sheets[0]).toMatchObject({ customerName: PAYER.name, customerEmail: BOOKER.email });
  });
});

describe('booking-processor — 픽업 칸 링크·길이 막기 (운영자 결정 C, 들머리 그물)', () => {
  it('요청 픽업에 링크 → 템플릿·PDF·시트로 가는 예약 값에 http·www 가 없다', async () => {
    seed();
    await run({ pickupLocation: 'Lotte Hotel https://evil.example/pay www.evil.example', dropoffLocation: 'www.evil.example Seoul Station' });
    for (const list of [seen.template, seen.pdf, seen.sheets]) {
      expect(list.length).toBeGreaterThan(0);
      for (const b of list) expect(b.pickupLocation).toBe('Lotte Hotel');
      for (const b of list) expect(b.dropoffLocation).toBe('Seoul Station');
    }
  });
});

// 2026-12-29: 보기 전용 링크 스위치. 켜짐 = PDF 를 만들지 않고 템플릿에 주소, 꺼짐 = 전과 같음.
it.each([[true, 0], [false, 1]])('booking_link_enabled %s → PDF %i개', async (on, pdfs) => {
  seed({ paypalEnvironment: 'live', status: 'CONFIRMED' });
  db.__set('admin_config/runtime_flags', { booking_link_enabled: on });
  const r = await run();
  expect(r.statusCode).toBe(200);
  expect(seen.pdf).toHaveLength(pdfs);
  expect(seen.confirm).toHaveLength(1);
  expect(seen.templateArgs[0][4]).toEqual(on ? expect.stringMatching(/^https:\/\/cocotripkr\.com\/booking\/view#t=/) : null);
});

describe('booking-processor — PDF 가 없으면 템플릿이 "첨부" 말을 빼게 (Fable 다시 보기 D)', () => {
  it('PDF 만들기 실패(null) → 템플릿에 hasPdf=false, PDF 가 있으면 true', async () => {
    seed();
    await run();
    expect(seen.templateArgs).toHaveLength(1);
    expect(seen.templateArgs[0][3]).toBe(false);
    seed();
    seen.templateArgs.length = 0;
    seen.pdfOut = Buffer.from('%PDF-1.4');
    await run();
    expect(seen.templateArgs.at(-1)[3]).toBe(true);
  });
});

describe('booking-processor — 메일 서버가 폼 주소를 거절하면 PayPal 주소로 한 번 (Fable 꼭 2)', () => {
  it.each(['EENVELOPE', 'EMESSAGE'])('%s → 확인 메일을 PayPal 주소로 한 번 다시 보내 성공, 관리 링크는 지금처럼 따로', async (code) => {
    seed();
    seen.confirmFail = Object.assign(new Error('refused'), { code });
    seen.confirmFailOnce = true;
    const r = await run();
    expect(r.statusCode).toBe(200);
    expect(seen.confirm.map((c) => c[0])).toEqual([BOOKER.email, PAYER.email]);
    expect(seen.confirm[1][1]).toEqual({ subject: 's', html: 'h', text: 't' }); // 같은 기본 템플릿(AI 글 아님)
    expect(seen.confirm[1][5]).toBeNull();
    expect(seen.plain).toHaveLength(1);
    expect(seen.plain[0].to).toBe(PAYER.email);
    expect(db.__get(DOC).voucherError).toBeUndefined();
    expect(JSON.stringify((console.warn as any).mock.calls)).not.toMatch(/@example\.invalid/);
    // Fable 다시 보기 B: 링크 메일 문구가 실제(확인 메일도 PayPal 로 감)와 맞고, 문서에는 표시만(주소 없음).
    expect(seen.plain[0].text).toMatch(/could not receive our message/);
    expect(seen.plain[0].text).not.toMatch(/went to the email you entered/);
    expect(db.__get(DOC).voucherSentAtDetail).toEqual({ to: 'redacted', fallback: 'paypal' });
  });

  it('돌려 보내지 않은 예약은 표시가 없고 처음 보내는 문구 그대로 (Fable 다시 보기 B)', async () => {
    seed();
    await run();
    expect(seen.plain[0].text).toMatch(/went to the email you entered/);
    expect(db.__get(DOC).voucherSentAtDetail).toEqual({ to: 'redacted' });
  });

  it('돌려 보낸 뒤 링크 메일도 실패 → 알림 글이 "PayPal 로 나갔다"로 갈린다 (Fable 다시 보기 B)', async () => {
    seed();
    seen.confirmFail = Object.assign(new Error('refused'), { code: 'EENVELOPE' });
    seen.confirmFailOnce = true;
    seen.plainFail = Object.assign(new Error('link refused'), { code: 'EENVELOPE' });
    await run();
    const alertText = JSON.stringify(seen.alerts.find((a) => a.key === `manage-link-separate-failed-${ORDER}`));
    expect(alertText).toContain('PayPal 주소로 나갔습니다(링크 없이)');
    expect(alertText).not.toContain('폼 이메일로 나갔습니다');
    expect(alertText).not.toMatch(/booking\/manage|#t=|@example\.invalid/);
  });

  it('다시 보내는 곳 = 예약 문서의 PayPal 주소(요청 본문 값이 달라도) · 링크는 넣지 않고 따로 한 번', async () => {
    seed();
    seen.confirmFail = Object.assign(new Error('refused'), { code: 'EENVELOPE' });
    seen.confirmFailOnce = true;
    await run({ payerEmail: 'body-other@example.invalid' });
    expect(seen.confirm.map((c) => c[0])).toEqual([BOOKER.email, PAYER.email]);
    expect(seen.confirm[1][5]).toBeNull();
    expect(seen.plain.map((m) => m.to)).toEqual([PAYER.email]);
  });

  it('회원 예약(링크 없음)은 요청의 PayPal 주소로 다시 보낸다', async () => {
    seed({ uid: 'member-1', userEmail: 'member@example.invalid' });
    seen.confirmFail = Object.assign(new Error('refused'), { code: 'EMESSAGE' });
    seen.confirmFailOnce = true;
    await run();
    expect(seen.confirm.map((c) => c[0])).toEqual([BOOKER.email, PAYER.email]);
    expect(seen.confirm[1][5]).toBeNull();
    expect(seen.plain).toHaveLength(0);
  });

  it('받는 곳이 이미 PayPal 주소면 다시 보내지 않는다(지금처럼 재시도 길)', async () => {
    seed({ bookerEmail: PAYER.email });
    seen.confirmFail = Object.assign(new Error('refused'), { code: 'EENVELOPE' });
    seen.confirmFailOnce = true;
    await run();
    expect(seen.confirm).toHaveLength(1);
    expect(db.__get(DOC).voucherError).toBeDefined();
  });

  it('결과 미상(타임아웃)은 다시 보내지 않는다 — 두 통 방지', async () => {
    seed();
    seen.confirmFail = Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' });
    seen.confirmFailOnce = true;
    await run();
    expect(seen.confirm).toHaveLength(1);
    expect(seen.plain).toHaveLength(0);
  });

  // 2026-12-12 (Fable 다시 보기 A): 4xx = 잠깐 거절 → PayPal 로 돌리지 않고 지금 길(실패 기록·단계 풀림 → 다음 재시도가 다시 폼 주소로).
  it.each([
    ['EENVELOPE', 450, 1], ['EMESSAGE', 451, 1],
    ['EENVELOPE', 553, 2], ['EMESSAGE', 554, 2], ['EENVELOPE', undefined, 2],
  ])('%s + 응답 %s → 확인 메일 %i번(4xx 는 PayPal 로 안 돌림)', async (code, responseCode, sends) => {
    seed();
    seen.confirmFail = Object.assign(new Error('refused'), { code, responseCode });
    seen.confirmFailOnce = true;
    await run();
    if (sends === 2) {
      expect(seen.confirm.map((c) => c[0])).toEqual([BOOKER.email, PAYER.email]);
      expect(seen.plain).toHaveLength(1);
      expect(db.__get(DOC).voucherError).toBeUndefined();
    } else {
      expect(seen.confirm.map((c) => c[0])).toEqual([BOOKER.email]);
      expect(seen.plain).toHaveLength(0);
      expect(db.__get(DOC).voucherError).toBeDefined();
      expect(db.__get(DOC).manageLinkPending).toMatchObject({ version: 0 });
    }
  });

  it('다시 보내기도 거절되면 한 번에서 멈추고 지금처럼 실패 기록 · 링크 안 보냄', async () => {
    seed();
    seen.confirmFail = Object.assign(new Error('refused'), { code: 'EENVELOPE' });
    await run();
    expect(seen.confirm.map((c) => c[0])).toEqual([BOOKER.email, PAYER.email]);
    expect(seen.plain).toHaveLength(0);
    expect(db.__get(DOC).voucherError).toBeDefined();
    expect(db.__get(DOC).manageLinkPending).toMatchObject({ version: 0 });
  });
});

describe('booking-processor — 확인 메일과 관리 링크 받는 곳 (결정 a)', () => {
  it('게스트 + 두 주소 다름 → 확인 메일(링크 없음)은 폼 이메일, 관리 링크는 PayPal 주소로 따로(처음 보내는 문구)', async () => {
    seed();
    await run();
    expect(seen.confirm).toHaveLength(1);
    expect(seen.confirm[0][0]).toBe(BOOKER.email);
    expect(seen.confirm[0][5]).toBeNull();
    expect(seen.pendingAtConfirm[0]).toMatchObject({ version: 0 }); // 확인 메일 전에 이미 표시

    expect(seen.plain).toHaveLength(1);
    const mail = seen.plain[0];
    expect(mail.to).toBe(PAYER.email);
    expect(mail.subject).toContain(REF);
    expect(mail.text).toContain('/booking/manage#t=');
    expect(mail.html).toContain('/booking/manage#t=');
    expect(mail.text).not.toMatch(/resend|earlier emails/i); // 첫 메일 = "다시 보냄" 문구가 아니다
    expect(mail.text).toContain('PayPal');

    const doc = db.__get(DOC);
    expect(doc.manageLinkPending).toBeUndefined();
    expect(doc.manageLinkSentAt).toBeTruthy();
    expect(seen.alerts.filter((a) => String(a.key).startsWith('manage-link-separate-failed'))).toHaveLength(0);
  });

  it('두 주소가 같으면(대소문자·앞뒤 빈칸 무시) 지금처럼 한 통, 링크 포함', async () => {
    seed({ bookerEmail: ' PAYER@Example.INVALID ' });
    await run();
    expect(seen.confirm).toHaveLength(1);
    // 받는 곳 = PayPal 주소 → 2026-12-13 부터 이 길도 정해진 틀(AI 메일 없음).
    expect(seen.template).toHaveLength(1);
    expect(seen.pendingAtConfirm[0]).toBeNull();
    expect(seen.confirm[0][5]).toMatchObject({ url: expect.stringContaining('/booking/manage#t=') });
    expect(seen.plain).toHaveLength(0);
    expect(db.__get(DOC).manageLinkPending).toBeUndefined();
  });

  it('확인 메일 결과 미상(타임아웃) → 링크도 안 보냄 · 표시 남음 · 운영자 알림에 "관리 링크도 아직 안 감"(주소·링크 없이)', async () => {
    seed();
    seen.confirmFail = Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' });
    await run();
    expect(seen.plain).toHaveLength(0);
    expect(db.__get(DOC).manageLinkPending).toMatchObject({ version: 0 });
    const texts = vi.mocked(notify).mock.calls.map((c) => String(c[1])).filter((t) => t.includes('예약 확인 메일이 손님께 갔는지 몰라요'));
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('관리(취소) 링크 메일');
    expect(texts[0]).not.toContain(PAYER.email);
    expect(texts[0]).not.toContain('/booking/manage');

    // 다시 처리(재시도) — 확인 메일 단계는 "결과 미상"으로 격리돼 건너뛴다. 그 알림에도 같은 한 줄(문서에 표시가 남아 있으니까).
    vi.mocked(notify).mockClear();
    seen.confirmFail = null;
    await run();
    expect(seen.confirm).toHaveLength(1); // 확인 메일을 다시 보내지 않음
    expect(seen.plain).toHaveLength(0);
    const again = vi.mocked(notify).mock.calls.map((c) => String(c[1])).filter((t) => t.includes('예약 확인 메일이 손님께 갔는지 몰라요'));
    expect(again).toHaveLength(1);
    expect(again[0]).toContain('관리(취소) 링크 메일');
    expect(again[0]).not.toContain(PAYER.email);
  });

  it('한 통으로 보내는 예약(같은 주소)의 결과 미상 알림에는 링크 줄이 없다', async () => {
    seed({ bookerEmail: PAYER.email });
    seen.confirmFail = Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' });
    await run();
    const texts = vi.mocked(notify).mock.calls.map((c) => String(c[1])).filter((t) => t.includes('예약 확인 메일이 손님께 갔는지 몰라요'));
    expect(texts).toHaveLength(1);
    expect(texts[0]).not.toContain('관리(취소) 링크 메일');

    vi.mocked(notify).mockClear();
    seen.confirmFail = null;
    await run();
    const again = vi.mocked(notify).mock.calls.map((c) => String(c[1])).filter((t) => t.includes('예약 확인 메일이 손님께 갔는지 몰라요'));
    expect(again).toHaveLength(1);
    expect(again[0]).not.toContain('관리(취소) 링크 메일');
  });

  it('회원 예약(uid)은 관리 링크가 없다 → 폼 이메일로 한 통, 따로 보내지 않는다', async () => {
    seed({ uid: 'member-1', userEmail: 'member@example.invalid' });
    await run();
    expect(seen.confirm).toHaveLength(1);
    expect(seen.confirm[0][0]).toBe(BOOKER.email);
    expect(seen.confirm[0][5]).toBeNull();
    expect(seen.plain).toHaveLength(0);
  });

  it('따로 보내기 실패 → 확인 메일은 다시 열지 않는다(두 번 처리해도 한 통) · pending 이 남는다 · 알림에 링크·주소 없음', async () => {
    seed();
    seen.plainFail = Object.assign(new Error(`Invalid recipient ${PAYER.email}`), { code: 'EENVELOPE' });
    const r = await run();
    expect(r.statusCode).toBe(200);
    expect(seen.confirm).toHaveLength(1);
    const doc = db.__get(DOC);
    expect(doc.manageLinkPending).toMatchObject({ version: 0 });
    expect(doc.manageLinkSentAt).toBeUndefined();

    const alert = seen.alerts.find((a) => a.key === `manage-link-separate-failed-${ORDER}`);
    expect(alert).toBeTruthy();
    const alertText = JSON.stringify(alert);
    expect(alertText).toContain(REF);
    expect(alertText).not.toMatch(/booking\/manage|#t=|@example\.invalid/);
    for (const spy of [console.log, console.warn, console.error] as any[]) {
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/booking\/manage|#t=|payer@example\.invalid/);
    }

    // 다시 처리(재시도 크론·어드민 재처리) → 확인 메일 단계는 끝난 것으로 남아 두 번째 확인 메일이 없다.
    await run();
    expect(seen.confirm).toHaveLength(1);
  });

  it('링크 받는 곳 = 예약 문서의 PayPal 주소(요청 본문 값이 달라도)', async () => {
    seed();
    await run({ payerEmail: 'body-other@example.invalid' });
    expect(seen.confirm[0][0]).toBe(BOOKER.email);
    expect(seen.plain).toHaveLength(1);
    expect(seen.plain[0].to).toBe(PAYER.email);
  });

  it('확인 메일이 확실히 실패(EAUTH)하면 링크도 안 보내고 표시가 남는다 → 다시 처리하면 확인 메일·링크 한 번씩, 표시 지움', async () => {
    seed();
    seen.confirmFail = Object.assign(new Error('auth failed'), { code: 'EAUTH' });
    await run();
    expect(seen.confirm).toHaveLength(1);
    expect(seen.plain).toHaveLength(0);
    expect(db.__get(DOC).manageLinkPending).toMatchObject({ version: 0 });

    seen.confirmFail = null;
    await run();
    expect(seen.confirm).toHaveLength(2);
    expect(seen.plain).toHaveLength(1);
    expect(db.__get(DOC).manageLinkPending).toBeUndefined();
    expect(db.__get(DOC).manageLinkSentAt).toBeTruthy();
  });

  it('pending 을 지울 때 버전이 바뀌었으면(그 사이 날짜 변경 = 새 링크) 지우지 않는다', async () => {
    seed();
    // 보내는 사이에 버전이 바뀐다: 메일 모킹 안에서 문서 버전을 올린다.
    const sendEmail = (await import('../../api/_send-email.js')).sendEmail as any;
    sendEmail.mockImplementationOnce(async (opts: any) => {
      seen.plain.push(opts);
      await db.collection('bookings').doc(ORDER).set({ manageTokenVersion: 1, manageLinkPending: { version: 1, createdAt: 'x' } }, { merge: true });
      return { ok: true };
    });
    await run();
    const doc = db.__get(DOC);
    expect(doc.manageLinkPending).toMatchObject({ version: 1 });
    expect(doc.manageLinkSentAt).toBeUndefined();
  });
});

describe('buildManageLinkEmail — first separate send wording (4 languages)', () => {
  it('firstSend drops the "resend" and "earlier emails" lines and names PayPal; the admin resend wording is unchanged', async () => {
    const { buildManageLinkEmail } = await import('../../api/_shared/booking-manage-link-emails.js');
    const args = { bookingRef: 'CT-1', manageUrl: 'https://x.invalid/booking/manage#t=a.b' };
    const resendLines: Record<string, RegExp> = {
      en: /resending|earlier emails/, ko: /다시 보내 드립니다|이전 메일/, ja: /再送|以前のメール/, zh: /重新发送|之前邮件/,
    };
    for (const [language, re] of Object.entries(resendLines)) {
      const first = buildManageLinkEmail({ ...args, language, firstSend: true });
      const again = buildManageLinkEmail({ ...args, language });
      expect(first.text).not.toMatch(re);
      expect(first.html).not.toMatch(re);
      expect(again.text).toMatch(re);
      expect(first.text).toContain('PayPal');
      expect(first.html).toContain('#t=a.b');
      expect(first.subject).toBe(again.subject);
    }
  });

  it('confirmFellBack (Fable 다시 보기 B): 4개 언어 모두 "폼 이메일로 보냈다" 대신 "PayPal 로도 보냈다" · 어드민 다시 보내기 문구는 그대로', async () => {
    const { buildManageLinkEmail } = await import('../../api/_shared/booking-manage-link-emails.js');
    const args = { bookingRef: 'CT-1', manageUrl: 'https://x.invalid/booking/manage#t=a.b' };
    const lines: Record<string, [RegExp, RegExp]> = {
      en: [/could not receive our message/, /went to the email you entered/],
      ko: [/전달되지 않아/, /예약할 때 적은 이메일로 보냈고/],
      ja: [/送信できなかったため/, /入力されたメールアドレスへお送りしました/],
      zh: [/无法接收邮件/, /已发送至您预订时填写的邮箱/],
    };
    for (const [language, [fallback, formSent]] of Object.entries(lines)) {
      const fell = buildManageLinkEmail({ ...args, language, firstSend: true, confirmFellBack: true });
      expect(fell.text).toMatch(fallback);
      expect(fell.html).toMatch(fallback);
      expect(fell.text).not.toMatch(formSent);
      expect(fell.text).toContain('PayPal');
      expect(buildManageLinkEmail({ ...args, language, firstSend: true }).text).toMatch(formSent);
      expect(buildManageLinkEmail({ ...args, language, confirmFellBack: true })).toEqual(buildManageLinkEmail({ ...args, language }));
    }
  });
});
