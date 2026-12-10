/**
 * sendEmail — Resend 스위치 (2026-12-10 운영자 결정: 예약 안내 자동 메일만 Resend, 이탈 메일은 회사 Gmail).
 *
 * 지키는 것:
 *  - RESEND_API_KEY 가 없으면 지금 Gmail 길과 같다(createTransport 인자·From 같음, replyTo 없음).
 *  - 키가 있으면 smtp.resend.com:465, From = booking@cocotripkr.com, Reply-To = 회사 Gmail, 머리글 더하지 않음.
 *  - Resend 가 본문 전에 거절(EAUTH·EENVELOPE·EDNS)했을 때만 Gmail 로 1번. 그 밖의 실패는 그대로 던진다
 *    (본문 뒤일 수 있어 다시 보내면 손님이 두 통 받는다).
 *  - Gmail 한도 막힘·미리보기 억제·gmailOnly 는 키가 있어도 지금처럼.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  const gmailSend = vi.fn();
  const resendSend = vi.fn();
  return {
    gmailSend,
    resendSend,
    createTransport: vi.fn((opts: { host?: string }) => (
      opts && opts.host === 'smtp.resend.com' ? { sendMail: resendSend } : { sendMail: gmailSend }
    )),
    checkGmailQuota: vi.fn(),
    increment: vi.fn(),
  };
});

vi.mock('nodemailer', () => ({ default: { createTransport: m.createTransport } }));
vi.mock('../../api/_shared/gmail-quota.js', () => ({
  checkGmailQuota: m.checkGmailQuota,
  incrementGmailSentCount: m.increment,
  GMAIL_QUOTA_EXCEEDED: 'GMAIL_QUOTA_EXCEEDED',
}));

import { sendEmail } from '../../api/_send-email.js';

const KEYS = ['RESEND_API_KEY', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'VERCEL_ENV'];
const saved: Record<string, string | undefined> = {};
const GMAIL = 'company-test@example.invalid';
const GMAIL_PASS = 'synthetic-app-password';
const RESEND_KEY = 're_synthetic_test_key';
const MAIL = { to: 'guest@example.invalid', subject: 'Booking', html: '<p>hi</p>', text: 'hi' };
const GMAIL_TRANSPORT = { service: 'gmail', auth: { user: GMAIL, pass: GMAIL_PASS } };
const GMAIL_MAIL = { ...MAIL, from: `CocoTripKR <${GMAIL}>`, attachments: [] };

function smtpError(code?: string) {
  const e = new Error(`synthetic ${code || 'no-code'}`) as Error & { code?: string };
  if (code) e.code = code;
  return e;
}

let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.GMAIL_USER = GMAIL;
  process.env.GMAIL_APP_PASSWORD = GMAIL_PASS;
  process.env.RESEND_API_KEY = RESEND_KEY;
  delete process.env.VERCEL_ENV;
  m.createTransport.mockClear();
  m.gmailSend.mockReset().mockResolvedValue({ messageId: '<gmail@example.invalid>' });
  m.resendSend.mockReset().mockResolvedValue({ messageId: '<resend@example.invalid>' });
  m.checkGmailQuota.mockReset().mockResolvedValue({ ok: true, count: 0, quota: 500 });
  m.increment.mockReset().mockResolvedValue(undefined);
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  logSpy.mockRestore();
  warnSpy.mockRestore();
});

describe('sendEmail — Resend switch', () => {
  it('1. no RESEND_API_KEY → the Gmail path exactly as before', async () => {
    delete process.env.RESEND_API_KEY;
    const info = await sendEmail(MAIL);
    expect(m.createTransport).toHaveBeenCalledTimes(1);
    expect(m.createTransport).toHaveBeenCalledWith(GMAIL_TRANSPORT);
    expect(m.gmailSend).toHaveBeenCalledTimes(1);
    expect(m.gmailSend.mock.calls[0][0]).toEqual(GMAIL_MAIL);
    expect(m.gmailSend.mock.calls[0][0]).not.toHaveProperty('replyTo');
    expect(m.resendSend).not.toHaveBeenCalled();
    expect(info.messageId).toBe('<gmail@example.invalid>');
  });

  it('2. key set → smtp.resend.com:465, From booking@cocotripkr.com, Reply-To company Gmail, attachments kept, no headers', async () => {
    const attachments = [{ filename: 'voucher.pdf', content: 'pdf-bytes' }];
    const info = await sendEmail({ ...MAIL, attachments });
    expect(m.createTransport).toHaveBeenCalledTimes(1);
    expect(m.createTransport).toHaveBeenCalledWith({
      host: 'smtp.resend.com',
      port: 465,
      secure: true,
      auth: { user: 'resend', pass: RESEND_KEY },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
    const sent = m.resendSend.mock.calls[0][0];
    expect(sent).toEqual({ ...MAIL, attachments, from: 'CocoTripKR <booking@cocotripkr.com>', replyTo: GMAIL });
    expect(sent).not.toHaveProperty('headers');
    expect(m.gmailSend).not.toHaveBeenCalled();
    expect(info.messageId).toBe('<resend@example.invalid>');
  });

  it('2b. a pasted key with a trailing newline is trimmed; a blank key means no Resend', async () => {
    process.env.RESEND_API_KEY = `  ${RESEND_KEY}\r\n`;
    await sendEmail(MAIL);
    expect(m.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ auth: { user: 'resend', pass: RESEND_KEY } }));
    expect(m.resendSend).toHaveBeenCalledTimes(1);

    process.env.RESEND_API_KEY = ' \n';
    await sendEmail(MAIL);
    expect(m.createTransport).toHaveBeenLastCalledWith(GMAIL_TRANSPORT);
    expect(m.resendSend).toHaveBeenCalledTimes(1);
    expect(m.gmailSend).toHaveBeenCalledTimes(1);
  });

  it('3. key set but GMAIL_USER missing → no Resend; the same env error as today, marked preSend', async () => {
    delete process.env.GMAIL_USER;
    await expect(sendEmail(MAIL)).rejects.toMatchObject({ preSend: true, message: expect.stringContaining('GMAIL_USER') });
    expect(m.createTransport).not.toHaveBeenCalled();
    expect(m.resendSend).not.toHaveBeenCalled();
  });

  it('4. Resend only below 96 sends today: count 95 → Resend, count 96 → Gmail', async () => {
    m.checkGmailQuota.mockResolvedValueOnce({ ok: true, count: 95, quota: 500 });
    await sendEmail(MAIL);
    expect(m.resendSend).toHaveBeenCalledTimes(1);
    expect(m.gmailSend).not.toHaveBeenCalled();

    m.checkGmailQuota.mockResolvedValueOnce({ ok: true, count: 96, quota: 500 });
    await sendEmail(MAIL);
    expect(m.resendSend).toHaveBeenCalledTimes(1);
    expect(m.gmailSend).toHaveBeenCalledTimes(1);
    expect(m.gmailSend.mock.calls[0][0]).toEqual(GMAIL_MAIL);
  });

  it.each(['EAUTH', 'EENVELOPE', 'EDNS'])('5. Resend refused before the message (%s) → Gmail once, counted once', async (code) => {
    m.resendSend.mockRejectedValueOnce(smtpError(code));
    const info = await sendEmail(MAIL);
    expect(m.resendSend).toHaveBeenCalledTimes(1);
    expect(m.gmailSend).toHaveBeenCalledTimes(1);
    expect(m.gmailSend.mock.calls[0][0]).toEqual(GMAIL_MAIL);
    expect(m.createTransport).toHaveBeenLastCalledWith(GMAIL_TRANSPORT);
    expect(info.messageId).toBe('<gmail@example.invalid>');
    expect(m.increment).toHaveBeenCalledTimes(1);
  });

  it.each(['ECONNECTION', 'EMESSAGE', 'ETIMEDOUT', 'ESOCKET', undefined])(
    '6. Resend failure that may come after the message (%s) → thrown as is, no Gmail resend',
    async (code) => {
      const err = smtpError(code);
      m.resendSend.mockRejectedValueOnce(err);
      const thrown = await sendEmail(MAIL).catch((e) => e);
      expect(thrown).toBe(err);
      expect(thrown.preSend).toBeUndefined();
      expect(m.resendSend).toHaveBeenCalledTimes(1);
      expect(m.gmailSend).not.toHaveBeenCalled();
      expect(m.increment).not.toHaveBeenCalled();
    },
  );

  it('7. Resend refused (EAUTH) and the Gmail app password missing → preSend: nothing went out', async () => {
    delete process.env.GMAIL_APP_PASSWORD;
    m.resendSend.mockRejectedValueOnce(smtpError('EAUTH'));
    const thrown = await sendEmail(MAIL).catch((e) => e);
    expect(thrown.preSend).toBe(true);
    expect(m.gmailSend).not.toHaveBeenCalled();
    expect(m.increment).not.toHaveBeenCalled();
  });

  it('8. the Gmail daily block still wins with a key: GMAIL_QUOTA_EXCEEDED + preSend, no transport', async () => {
    m.checkGmailQuota.mockResolvedValueOnce({ ok: false, code: 'GMAIL_QUOTA_EXCEEDED', count: 480, quota: 500 });
    await expect(sendEmail(MAIL)).rejects.toMatchObject({ code: 'GMAIL_QUOTA_EXCEEDED', preSend: true });
    expect(m.createTransport).not.toHaveBeenCalled();
  });

  it('9. preview suppression still wins with a key: no quota read, no transport', async () => {
    process.env.VERCEL_ENV = 'preview';
    const receipt = await sendEmail(MAIL);
    expect(receipt).toMatchObject({ status: 'suppressed', sent: false });
    expect(m.checkGmailQuota).not.toHaveBeenCalled();
    expect(m.createTransport).not.toHaveBeenCalled();
  });

  it('10. a Resend success counts once in the daily counter', async () => {
    await sendEmail(MAIL);
    expect(m.resendSend).toHaveBeenCalledTimes(1);
    expect(m.increment).toHaveBeenCalledTimes(1);
  });

  it('11. gmailOnly: true (cart-recovery email) → Gmail even with a key, and the flag is not passed to the mail', async () => {
    await sendEmail({ ...MAIL, gmailOnly: true });
    expect(m.createTransport).toHaveBeenCalledWith(GMAIL_TRANSPORT);
    expect(m.resendSend).not.toHaveBeenCalled();
    expect(m.gmailSend.mock.calls[0][0]).toEqual(GMAIL_MAIL);
  });
});
