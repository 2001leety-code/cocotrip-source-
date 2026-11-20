/* eslint-disable @typescript-eslint/no-explicit-any -- JWT payload·nodemailer 모킹 스캐폴딩. */
/**
 * Google Wallet "모바일 예약 확인 카드" 켜기 준비 (2026-11-21).
 * 잠그는 것: 값 없으면 null(버튼 숨김) · 저장 링크 = 서명된 savetowallet JWT · JWT 안 genericClasses 로 클래스 생성 ·
 *   카드 항목 = 이름·예약 번호·상품·인원·날짜·QR(예약 번호)·회사 왓츠앱만 (PayPal 번호·연락처·메모·기사 이름 없음) ·
 *   이미지 = public/ 에 실제 있는 파일 · 메일 버튼은 링크 있을 때만, 잠금 화면 약속 문구 없음.
 * 환경 값·비밀 없음 — 시험마다 새 RSA 키를 만든다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const sendMailSpy = vi.fn<(opts: any) => Promise<any>>(async () => ({ messageId: 'm1' }));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: (opts: any) => sendMailSpy(opts) }) } }));
vi.mock('../../api/_shared/gmail-quota.js', () => ({
  checkGmailQuota: async () => ({ ok: true }), incrementGmailSentCount: async () => undefined, GMAIL_QUOTA_EXCEEDED: 'GMAIL_QUOTA_EXCEEDED',
}));

const { createWalletPass } = await import('../../api/_create-wallet-pass.js');
const { sendBookingConfirmation, buildDefaultConfirmationEmail } = await import('../../api/_send-email.js');
const { COCOTRIP_WHATSAPP_URL } = await import('../../src/lib/charterFirst.js');

const SAVE_PREFIX = 'https://pay.google.com/gp/v/save/';
const SA_EMAIL = 'wallet-test@example-project.iam.gserviceaccount.com';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY_B64 = Buffer.from(JSON.stringify({
  client_email: SA_EMAIL,
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
})).toString('base64');

const booking = {
  bookingRef: 'CT-20261121-ABCD',
  transactionId: 'PAYPALORDER9XY77',
  customerName: 'Test Guest',
  customerEmail: 'guest@example.com',
  customerPhone: '+1-555-0100',
  product: 'Seoul City Tour',
  tourDate: '2026-12-03',
  pickupLocation: 'Hotel Pickup Street 1',
  dropoffLocation: 'Dropoff Avenue 2',
  paxCount: 3,
  memo: 'Halal only | peanut allergy',
  amountUSD: '210.00',
  requiresReconciliation: false,
};

function setEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    GOOGLE_WALLET_ISSUER_ID: '3388000000000000001',
    GOOGLE_WALLET_CLASS_ID: 'cocotrip_booking',
    GOOGLE_SERVICE_ACCOUNT_EMAIL: SA_EMAIL,
    GOOGLE_SERVICE_ACCOUNT_KEY: KEY_B64,
    ...overrides,
  };
  for (const [k, v] of Object.entries(base)) vi.stubEnv(k, v || '');
}

function decode(url: string) {
  expect(url.startsWith(SAVE_PREFIX)).toBe(true);
  const parts = url.slice(SAVE_PREFIX.length).split('.');
  expect(parts).toHaveLength(3);
  const [h, p, s] = parts;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url'));
  return { header: JSON.parse(Buffer.from(h, 'base64url').toString('utf8')), claims: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')), ok };
}

let logSpy: { mockRestore: () => void };
beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  sendMailSpy.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  logSpy.mockRestore();
});

describe('createWalletPass — 값 없으면 건너뜀 (버튼 숨김)', () => {
  for (const missing of ['GOOGLE_WALLET_ISSUER_ID', 'GOOGLE_WALLET_CLASS_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_SERVICE_ACCOUNT_KEY']) {
    it(`${missing} 없음 → null`, async () => {
      setEnv({ [missing]: undefined });
      await expect(createWalletPass(booking)).resolves.toBeNull();
    });
  }

  it('예약 번호 없음 → null (QR·객체 ID 를 다른 번호로 채우지 않음)', async () => {
    setEnv();
    await expect(createWalletPass({ ...booking, bookingRef: '' })).resolves.toBeNull();
  });

  it('키가 깨졌으면 throw 없이 null', async () => {
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: 'not-base64-json' });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(createWalletPass(booking)).resolves.toBeNull();
    errSpy.mockRestore();
  });
});

describe('createWalletPass — 저장 링크', () => {
  it('서명된 savetowallet JWT 링크', async () => {
    setEnv();
    const { header, claims, ok } = decode((await createWalletPass(booking))!);
    expect(ok).toBe(true);
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(claims).toMatchObject({ iss: SA_EMAIL, aud: 'google', typ: 'savetowallet', origins: ['https://cocotripkr.com'] });
    expect(typeof claims.iat).toBe('number');
  });

  it('클래스를 JWT 안에서 만든다 (genericClasses) + 객체가 같은 클래스를 가리킨다', async () => {
    setEnv();
    const { claims } = decode((await createWalletPass(booking))!);
    expect(claims.payload.genericClasses).toEqual([{ id: '3388000000000000001.cocotrip_booking' }]);
    expect(claims.payload.genericObjects).toHaveLength(1);
    const obj = claims.payload.genericObjects[0];
    expect(obj.classId).toBe('3388000000000000001.cocotrip_booking');
    expect(obj.id).toBe('3388000000000000001.cocotrip-CT-20261121-ABCD');
  });
});

describe('createWalletPass — 카드 항목', () => {
  const objOf = async (b: any) => decode((await createWalletPass(b))!).claims.payload.genericObjects[0];

  it('글 항목 = 이름·예약 번호·상품·인원·회사 왓츠앱, 날짜는 머리글', async () => {
    setEnv();
    const obj = await objOf(booking);
    expect(obj.textModulesData).toEqual([
      { id: 'guest', header: 'Guest', body: 'Test Guest' },
      { id: 'ref', header: 'Booking Ref', body: 'CT-20261121-ABCD' },
      { id: 'service', header: 'Service', body: 'Seoul City Tour' },
      { id: 'pax', header: 'Party Size', body: '3 person(s)' },
      { id: 'contact', header: 'CocoTripKR WhatsApp', body: '+82-10-8714-0611' },
    ]);
    expect(obj.header.defaultValue.value).toBe('2026-12-03');
  });

  it('QR = 예약 번호 (PayPal 거래 번호 아님)', async () => {
    setEnv();
    const obj = await objOf(booking);
    expect(obj.barcode).toEqual({ type: 'QR_CODE', value: 'CT-20261121-ABCD', alternateText: 'CT-20261121-ABCD' });
  });

  it('카드에 없어야 할 것: PayPal 번호·메일·전화·출발/도착지·메모(식이)·기사 이름', async () => {
    setEnv({});
    const { claims } = decode((await createWalletPass(booking))!);
    const all = JSON.stringify(claims.payload);
    for (const absent of [booking.transactionId, booking.customerEmail, booking.customerPhone, booking.pickupLocation,
      booking.dropoffLocation, 'Halal', 'allergy', 'Taeo', 'Driver', booking.amountUSD]) {
      expect(all).not.toContain(absent);
    }
  });

  it('연락 링크 = 회사 왓츠앱 상수 + 누리집', async () => {
    setEnv();
    const obj = await objOf(booking);
    expect(obj.linksModuleData.uris.map((u: any) => u.uri)).toEqual(['https://cocotripkr.com', COCOTRIP_WHATSAPP_URL]);
    expect(JSON.stringify(obj.linksModuleData)).not.toMatch(/driver/i);
  });

  it('이미지 주소 = public/ 에 실제 있는 파일, 로고 PNG', async () => {
    setEnv();
    const obj = await objOf(booking);
    for (const uri of [obj.logo.sourceUri.uri, obj.heroImage.sourceUri.uri]) {
      const { origin, pathname } = new URL(uri);
      expect(origin).toBe('https://cocotripkr.com');
      expect(existsSync(resolve('public', pathname.slice(1)))).toBe(true);
    }
    expect(obj.logo.sourceUri.uri.endsWith('.png')).toBe(true);
  });

  it('추정가 정산 안내 = 표식 있을 때만, 4개 언어', async () => {
    setEnv();
    expect((await objOf(booking)).textModulesData.some((m: any) => m.id === 'reconciliation')).toBe(false);
    const mod = (await objOf({ ...booking, requiresReconciliation: true })).textModulesData.find((m: any) => m.id === 'reconciliation');
    expect(mod.localizedBody.defaultValue.language).toBe('en');
    expect(mod.localizedBody.translatedValues.map((t: any) => t.language)).toEqual(['ko', 'ja', 'zh']);
  });

  it('같은 예약 = 같은 객체 ID (다시 처리해도 패스 하나)', async () => {
    setEnv();
    const a = await objOf(booking);
    const b = await objOf({ ...booking, transactionId: 'OTHER' });
    expect(a.id).toBe(b.id);
  });
});

describe('확인 메일 — 지갑 버튼', () => {
  it('링크 없으면 기본 메일에 버튼·문구 없음', () => {
    const { html, text } = buildDefaultConfirmationEmail(booking, null, null, 'en');
    expect(html).not.toContain('Google Wallet');
    expect(text).not.toContain('Google Wallet');
  });

  it('링크 있으면 기본 메일에 버튼, 잠금 화면 약속 문구 없음', () => {
    const { html, text } = buildDefaultConfirmationEmail(booking, `${SAVE_PREFIX}a.b.c`, null, 'en');
    expect(html).toContain(`href="${SAVE_PREFIX}a.b.c"`);
    expect(text).toContain(`Google Wallet: ${SAVE_PREFIX}a.b.c`);
    expect(html).not.toMatch(/lock screen/i);
  });

  it('AI 메일 경로: 링크 없으면 버튼 안 붙음, 있으면 붙음 (잠금 화면 문구 없음)', async () => {
    vi.stubEnv('GMAIL_USER', 'bot@example.com');
    vi.stubEnv('GMAIL_APP_PASSWORD', 'pw');
    const content = { subject: 'Booked', html: '<html><body><p>Hi</p></body></html>', text: 'Hi' };
    await sendBookingConfirmation('g@x.com', content, '', null, null, null);
    expect(sendMailSpy.mock.calls[0][0].html).not.toContain('Google Wallet');
    sendMailSpy.mockClear();
    await sendBookingConfirmation('g@x.com', content, '', null, `${SAVE_PREFIX}a.b.c`, null);
    expect(sendMailSpy.mock.calls[0][0].html).toContain('Add to Google Wallet');
    expect(sendMailSpy.mock.calls[0][0].html).not.toMatch(/lock screen/i);
  });
});
