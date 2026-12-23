/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러·Firestore 모킹 스캐폴딩. */
/**
 * 손님 이름 하나 = bookingGuestName (2026-12-11 운영자 결정 d, 독립 검토 "꼭 고칠 것" 1건).
 * 새 예약 PDF 만 폼(여권) 이름이고 다른 길은 PayPal 이름이던 것을 막는다. 잠그는 것:
 *  - 순서: bookerName → customerName → payerName, 글자가 아니거나 빈 값은 건너뜀, 다 없으면 ''.
 *  - 날짜 변경 PDF(buildChangeVoucherInput) · 바우처 다시 받기(api/voucher.js) · 배차 미입력 알림(dispatch-reminder)이
 *    같은 이름을 쓴다. 새 칸이 없는 옛 예약은 지금처럼 PayPal 이름.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const h = vi.hoisted(() => ({
  pdfInputs: [] as any[],
  voucherDoc: null as any,
  dispatchDocs: [] as Array<{ id: string; data: () => any }>,
  botTexts: [] as string[],
}));

vi.mock('../../api/_shared/telegram-bot.js', () => ({
  callBot: vi.fn(async () => ({ result: { message_id: 1 } })),
  sendBotMessage: vi.fn(async (_t: string, _c: number, text: string) => { h.botTexts.push(String(text)); return { ok: true }; }),
  verifyWebhookSecret: () => true,
  parseUpdate: () => null,
}));

vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_generate-voucher.js', () => ({
  generateVoucherPDF: vi.fn(async (b: any) => { h.pdfInputs.push({ ...b }); return Buffer.from('%PDF-1.4'); }),
}));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, uid: 'u1', email: 'member@example.invalid' }) }));
vi.mock('../../api/_ai_core/firestoreAdmin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: !!h.voucherDoc, data: () => h.voucherDoc }) }) }) }),
}));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: vi.fn(async () => ({ ok: true })), notifyOperatorLong: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: () => {
      const q: any = { where: () => q, get: async () => ({ forEach: (fn: (d: any) => void) => h.dispatchDocs.forEach(fn) }) };
      return q;
    },
  }),
}));

const { bookingGuestName } = await import('../../api/_shared/booking-contact.js');
const { buildChangeVoucherInput } = await import('../../api/_shared/booking-change-emails.js');
const { default: voucherHandler } = await import('../../api/voucher.js');
const { default: dispatchHandler } = await import('../../api/_crons/dispatch-reminder.js');
const { handleUnassignedCommand } = await import('../../api/telegram-webhook-admin.js');
const adminBotSrc = readFileSync(resolve(process.cwd(), 'api/telegram-webhook-admin.js'), 'utf8');

const BOOKER = 'HONG GILDONG';
const PAYER = 'Pay Er';

beforeEach(() => {
  h.pdfInputs.length = 0;
  h.voucherDoc = null;
  h.dispatchDocs = [];
  h.botTexts.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('bookingGuestName — 한 곳에서 고르는 손님 이름', () => {
  it('폼(여권) 이름 → customerName → PayPal 이름, 빈 값·글자 아님은 건너뛴다', () => {
    expect(bookingGuestName({ bookerName: BOOKER, customerName: 'X', payerName: PAYER })).toBe(BOOKER);
    expect(bookingGuestName({ bookerName: '', customerName: 'Legacy Name', payerName: PAYER })).toBe('Legacy Name');
    expect(bookingGuestName({ bookerName: '   ', payerName: PAYER })).toBe(PAYER);
    expect(bookingGuestName({ bookerName: 42, payerName: ` ${PAYER} ` } as any)).toBe(PAYER);
    expect(bookingGuestName({})).toBe('');
    expect(bookingGuestName(null)).toBe('');
  });
});

describe('바우처 PDF 이름 — 새 예약과 같은 이름이 모든 길에', () => {
  it('날짜 변경 PDF: 폼 이름이 있으면 그것, 없으면(옛 예약) PayPal 이름', () => {
    expect(buildChangeVoucherInput({ bookerName: BOOKER, payerName: PAYER }, 'ORD-1', '2099-12-21').customerName).toBe(BOOKER);
    expect(buildChangeVoucherInput({ payerName: PAYER }, 'ORD-1', '2099-12-21').customerName).toBe(PAYER);
  });

  it('바우처 다시 받기: 문서에 customerName 칸이 없어도 폼 이름(없으면 PayPal 이름)이 PDF 에 간다', async () => {
    const res: any = { headers: {} as Record<string, string>, statusCode: 0, setHeader(k: string, v: string) { this.headers[k] = v; }, end() { return this; } };
    h.voucherDoc = { userEmail: 'member@example.invalid', status: 'CONFIRMED', bookingRef: 'CT-1', bookerName: BOOKER, payerName: PAYER };
    await voucherHandler({ method: 'GET', query: { bookingID: 'ORD-1' }, headers: {} } as any, res);
    expect(res.statusCode).toBe(200);
    expect(h.pdfInputs[0].customerName).toBe(BOOKER);

    h.voucherDoc = { userEmail: 'member@example.invalid', status: 'CONFIRMED', bookingRef: 'CT-2', payerName: PAYER };
    await voucherHandler({ method: 'GET', query: { bookingID: 'ORD-2' }, headers: {} } as any, res);
    expect(h.pdfInputs[1].customerName).toBe(PAYER);
  });
});

describe('배차 미입력 알림 — 손님 정보를 싣지 않는다 (2026-12-23)', () => {
  it('텔레그램 글과 목록에 이름·상품·인원이 없고, 건수와 짧은 예약번호만 있다', async () => {
    const tomorrowKst = new Date(Date.now() + 9 * 3600e3 + 86400e3).toISOString().slice(0, 10);
    const doc = (id: string, extra: Record<string, unknown>) => ({ id, data: () => ({ status: 'CONFIRMED', tourDate: tomorrowKst, bookingRef: id, productType: 'charter_dmz', paxCount: 7, ...extra }) });
    h.dispatchDocs = [doc('CT-20261224-ABCDEFGH', { bookerName: BOOKER, payerName: PAYER }), doc('B2', { customerName: 'Kim & Lee <VIP>' })];
    const out: any = {};
    const res: any = { status(c: number) { out.status = c; return this; }, json(b: any) { out.body = b; return this; }, end() { return this; } };
    await dispatchHandler({ method: 'GET', query: { dryRun: '1' }, headers: {} } as any, res);
    expect(out.status).toBe(200);
    expect(out.body.message).toContain('배차 미입력 2건');
    expect(out.body.message).toContain('<code>CT-20261…DEFGH</code> 기사 미배정');
    expect(out.body.message).not.toMatch(/ABCDEFGH|HONG|Pay Er|Kim|charter|7명/);
    expect(JSON.stringify(out.body.found)).not.toMatch(/HONG|Pay Er|Kim|charter/);
  });

  it('손님이 멀리 미룬 예약도 기사가 옛 날짜로 알고 있으면 알린다', async () => {
    const day = 86400e3;
    const old = new Date(Date.now() + day).toISOString().slice(0, 10);
    h.dispatchDocs = [{ id: 'MOVED', data: () => ({ status: 'CONFIRMED', tourDate: new Date(Date.now() + 40 * day).toISOString().slice(0, 10), bookingRef: 'MOVED', productType: 'charter_dmz', driver: '가기사', driverChatId: 1, dispatchStatus: 'accepted', dispatchedAt: Date.now() - 2 * day, modifications: [{ at: new Date(Date.now() - day).toISOString(), changes: { tourDate: { from: old, to: 'x' } } }] }) }];
    const out: any = {};
    const res: any = { status() { return this; }, json(b: any) { out.body = b; return this; }, end() { return this; } };
    await dispatchHandler({ method: 'GET', query: { dryRun: '1' }, headers: {} } as any, res);
    expect(out.body.message).toContain('손님이 날짜를 뒤로 옮김 (기사는 옛 날짜로 앎): 1건');
    expect(out.body.message).toContain('MOVED');
  });

  it('어드민 봇 "미배차" 목록(쌍둥이 조회)도 같은 이름 — 자동 알림과 봇 목록이 다르게 보이지 않게', async () => {
    const doc = (id: string, extra: Record<string, unknown>) => ({ id, data: () => ({ status: 'CONFIRMED', tourDate: '2099-12-20', bookingRef: id, productType: 'charter', paxCount: 2, ...extra }) });
    h.dispatchDocs = [doc('B1', { bookerName: BOOKER, payerName: PAYER }), doc('B2', { payerName: PAYER }), doc('B3', {})];
    await handleUnassignedCommand('admin-token', { chatId: 1, args: [] });
    const text = h.botTexts.join('\n');
    expect(text).toContain(`<code>B1</code> · ${BOOKER} · charter`);
    expect(text).toContain(`<code>B2</code> · ${PAYER} · charter`);
    expect(text).toContain('<code>B3</code> · - · charter');
    expect(text).not.toContain(`<code>B1</code> · ${PAYER}`);
  });

  it('어드민 빠른 예약 이름(걸러지지 않은 customerName)도 텔레그램 HTML 에 escape 되어 들어간다', async () => {
    h.dispatchDocs = [{ id: 'Q1', data: () => ({ status: 'CONFIRMED', tourDate: '2099-12-20', bookingRef: 'Q1', productType: 'charter', paxCount: 2, customerName: 'Kim & Lee <VIP>' }) }];
    await handleUnassignedCommand('admin-token', { chatId: 1, args: [] });
    const text = h.botTexts.join('\n');
    expect(text).toContain('<code>Q1</code> · Kim &amp; Lee &lt;VIP&gt; · charter');
  });
});

describe('어드민 봇 다른 조회도 폼 값 먼저 (소스 잠금 — 오늘 예약·검색·상세·다가오는 운행·이슈 자동 채움)', () => {
  it('PayPal 이름을 먼저 고르는 줄이 남지 않고, 검색은 폼 이름·이메일로도 찾는다', () => {
    expect(adminBotSrc).not.toMatch(/\bb\.payerName \|\|/);
    expect((adminBotSrc.match(/bookingGuestName\(b\)/g) || []).length).toBeGreaterThanOrEqual(6);
    expect(adminBotSrc).toMatch(/doc\.id, b\.bookerName, b\.payerName, b\.customerName,\s*b\.bookerEmail, b\.userEmail/);
    // 상세: 폼 이메일 먼저, 다르면 PayPal 주소도(관리 링크·환불이 가는 곳). 이름·이메일·CS 손님 칸은 escape.
    expect(adminBotSrc).toContain("const shownEmail = b.bookerEmail || b.userEmail || b.payerEmail || b.customerEmail || '-';");
    expect(adminBotSrc).toContain('`이메일: ${escapeHtmlLocal(shownEmail)}`');
    expect(adminBotSrc).toContain('`PayPal: ${escapeHtmlLocal(b.payerEmail)}`');
    expect(adminBotSrc).not.toMatch(/\$\{bookingGuestName\(b\)/); // 템플릿에 escape 없이 바로 넣는 곳 없음
    expect(adminBotSrc).not.toMatch(/\$\{t\.customer \|\|/);
  });

  it('운영자 할 일 알림의 손님 연락 주소도 폼 이메일 먼저(4곳)', () => {
    const todoSrc = readFileSync(resolve(process.cwd(), 'api/_crons/operator-todo-reminder.js'), 'utf8');
    expect((todoSrc.match(/userEmail: b\.bookerEmail \|\| b\.userEmail \|\| b\.payerEmail \|\| '-',/g) || []).length).toBe(4);
    expect(todoSrc).not.toMatch(/userEmail: b\.userEmail \|\| b\.payerEmail/);
  });
});
