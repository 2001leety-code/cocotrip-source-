/* eslint-disable @typescript-eslint/no-explicit-any -- JWT payload·nodemailer 모킹 스캐폴딩. */
/**
 * Google Wallet "모바일 예약 확인 카드" 켜기 준비 (2026-11-21).
 * 잠그는 것: 값 없으면 null(버튼 숨김) · 저장 링크 = 서명된 savetowallet JWT · JWT 안 genericClasses 로 클래스 생성 ·
 *   카드 항목 = 이름·예약 번호·상품·인원·날짜·시각(고른 경우, 머리글)·QR(예약 번호)·회사 왓츠앱만 (PayPal 번호·연락처·메모·기사 이름 없음) ·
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
    GOOGLE_PRIVATE_KEY: undefined,
    GOOGLE_CLIENT_EMAIL: undefined,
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
  // GOOGLE_SERVICE_ACCOUNT_EMAIL 은 뺐다: JSON 키면 이메일을 그 JSON 에서 꺼낸다(시트와 같은 짝, 2026-12-12 · google-wallet-key-pair 시험).
  for (const missing of ['GOOGLE_WALLET_ISSUER_ID', 'GOOGLE_WALLET_CLASS_ID', 'GOOGLE_SERVICE_ACCOUNT_KEY']) {
    it(`${missing} 없음 → null`, async () => {
      setEnv({ [missing]: undefined });
      await expect(createWalletPass(booking)).resolves.toBeNull();
    });
  }

  it('예약 번호·주문 번호 없음 → null (QR·객체 ID 를 다른 번호로 채우지 않음)', async () => {
    setEnv();
    await expect(createWalletPass({ ...booking, bookingRef: '' })).resolves.toBeNull();
    await expect(createWalletPass({ ...booking, transactionId: '' })).resolves.toBeNull();
  });

  it('키가 깨졌으면 throw 없이 null, 오류 로그에 키 글자 없음', async () => {
    const broken = Buffer.from('SECRET-KEY-BYTES not json').toString('base64'); // JSON.parse 오류 글이 앞부분을 인용하는 모양
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: broken });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(createWalletPass(booking)).resolves.toBeNull();
    expect(errSpy).toHaveBeenCalled();
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('SECRET');
    errSpy.mockRestore();
  });

  it('키 = 시트와 같은 순서: GOOGLE_PRIVATE_KEY(PEM, \\n 글자) 만 있어도 서명', async () => {
    const pemOneLine = String(privateKey.export({ type: 'pkcs8', format: 'pem' })).replace(/\n/g, '\\n');
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: undefined, GOOGLE_PRIVATE_KEY: pemOneLine });
    const { ok, claims } = decode((await createWalletPass(booking))!);
    expect(ok).toBe(true);
    expect(claims.iss).toBe(SA_EMAIL);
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
    const hash = crypto.createHash('sha256').update(booking.transactionId).digest('hex').slice(0, 32);
    expect(obj.id).toBe(`3388000000000000001.cocotrip-${hash}`);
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

  it('머리글 = 날짜 + 고른 시각 (KST) — 시각이 있고 날짜가 YYYY-MM-DD 꼴일 때만, 글 항목은 그대로', async () => {
    setEnv();
    const withTime = decode((await createWalletPass({ ...booking, pickupTime: '09:00' }))!);
    expect(withTime.ok).toBe(true);
    const obj = withTime.claims.payload.genericObjects[0];
    expect(obj.header.defaultValue.value).toBe('2026-12-03 09:00 (KST)');
    expect(obj.textModulesData.map((m: any) => m.id)).toEqual(['guest', 'ref', 'service', 'pax', 'contact']);
    expect((await objOf({ ...booking, pickupTime: '09:00', tourDate: '미정' })).header.defaultValue.value).toBe('미정');
    expect((await objOf({ ...booking, pickupTime: '24:00' })).header.defaultValue.value).toBe('2026-12-03');
    expect((await objOf({ ...booking, pickupTime: '' })).header.defaultValue.value).toBe('2026-12-03');
    // memo 는 카드에 안 들어가지만, 정해진 꼴의 시각만은 머리글로 간다(손님 글은 여전히 없음).
    const slot = await objOf({ ...booking, memo: 'Tour: Seoul Night Tour | 2 pax | EN driver | Notes: peanut allergy | Slot: s1 @ 18:00' });
    expect(slot.header.defaultValue.value).toBe('2026-12-03 18:00 (KST)');
    expect(JSON.stringify(slot)).not.toContain('peanut');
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

  it('memo 에서 카드로 가는 것은 시각뿐 — 추가 선택·한복·기사 언어·손님 글은 카드 어디에도 없다 (2026-12-13 잠금)', async () => {
    setEnv();
    // 진짜 memo 순서(pickup-time.js): 투어 · 인원 · 기사 언어가 앞 3칸, 시각 줄(Slot)은 맨 끝 — 이 순서여야 머리글 시각까지 같이 잠긴다.
    const memo = 'Tour: Seoul City Full-Day Tour | 2 pax | JA driver | Add-ons: japanese_driver, hanbok_rental | Hanbok: 99 pax | MEMO_SENTINEL | Slot: x @ 18:00';
    const obj = await objOf({ ...booking, memo });
    // 빈 통과 막기: 카드가 제대로 그려졌다(글 칸 5개·머리글에 시각).
    expect(obj.textModulesData.map((m: any) => m.id)).toEqual(['guest', 'ref', 'service', 'pax', 'contact']);
    expect(obj.header.defaultValue.value).toBe('2026-12-03 18:00 (KST)');
    const all = JSON.stringify(obj);
    for (const absent of ['Add-ons', 'Hanbok', 'hanbok_rental', 'japanese_driver', '99 pax', 'JA driver', 'MEMO_SENTINEL']) {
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
    // 2026-12-14 (운영자 문구 B): 글 = 메일·PDF 와 같은 표 RECONCILIATION_NOTICE.
    const { RECONCILIATION_NOTICE: N } = await import('../../api/_shared/estimate-consent.js');
    for (const key of ['title', 'body'] as const) {
      const loc = key === 'title' ? mod.localizedHeader : mod.localizedBody;
      expect(loc.defaultValue.value).toBe(N.en[key]);
      expect(loc.translatedValues.map((t: any) => t.value)).toEqual([N.ko[key], N.ja[key], N.zh[key]]);
    }
    // web-10-12: 예약 문서 꼴(productType 만, 표식 없음)도 추정가면 안내가 붙는다.
    expect((await objOf({ ...booking, product: undefined, productType: 'charter_custom_estimate' })).textModulesData.some((m: any) => m.id === 'reconciliation')).toBe(true);
  });

  it('객체 ID = 주문마다 다름 (CT 번호가 겹쳐도), 같은 주문 재처리 = 같은 ID', async () => {
    setEnv();
    const a = await objOf(booking);
    const retry = await objOf({ ...booking, bookingRef: 'CT-20261121-999' }); // 재처리 때 CT 번호는 새로 뽑힌다
    const otherOrderSameCt = await objOf({ ...booking, transactionId: 'PAYPALORDER0000B' });
    expect(retry.id).toBe(a.id);
    expect(otherOrderSameCt.id).not.toBe(a.id);
  });

  it('장바구니·재처리 모양(예약 번호 = 주문 번호): 메일과 같은 번호가 카드·QR 에, 객체 ID 엔 해시만', async () => {
    setEnv();
    const order = 'PAYPALORDER5CART1';
    const { claims } = decode((await createWalletPass({ ...booking, transactionId: order, bookingRef: order }))!);
    const obj = claims.payload.genericObjects[0];
    expect(obj.textModulesData.find((m: any) => m.id === 'ref').body).toBe(order);
    expect(obj.barcode.value).toBe(order);
    expect(obj.id).not.toContain(order);
    // 그 번호가 나오는 곳 = 예약 번호 칸 + QR 값 + QR 아래 글자, 이 3곳뿐
    expect(JSON.stringify(claims.payload).split(order).length - 1).toBe(3);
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
    expect(sendMailSpy.mock.calls[0][0].text).toContain(`Google Wallet: ${SAVE_PREFIX}a.b.c`);
  });

  it('기본(폴백) 메일 + 링크 = 버튼·글 줄 하나씩 (두 번 안 붙음)', async () => {
    vi.stubEnv('GMAIL_USER', 'bot@example.com');
    vi.stubEnv('GMAIL_APP_PASSWORD', 'pw');
    const url = `${SAVE_PREFIX}a.b.c`;
    await sendBookingConfirmation('g@x.com', buildDefaultConfirmationEmail(booking, url, null, 'en'), '', null, url, null);
    const { html, text } = sendMailSpy.mock.calls[0][0];
    expect(html.split('Add to Google Wallet').length - 1).toBe(1);
    expect(text.split(url).length - 1).toBe(1);
  });

  // 2026-12-10: 카드 머리글에 시각이 들어가므로 안내 줄 항목에도 시각(4개 언어)이 있어야 한다.
  const NOTICE: Record<string, string> = {
    ko: '인원·날짜·시각(추정가로 결제한 예약은 정산 안내도)이 구글(미국)로 전송됩니다 — 개인정보처리방침 제6·7조',
    en: 'party size, date and time (and, for estimate-priced bookings, the reconciliation notice) to Google (USA) — Privacy Policy, Articles 6–7',
    ja: '人数・日付・時刻（見積もり料金のご予約は精算のご案内も）がGoogle（米国）に送信されます — プライバシーポリシー第6・7条',
    zh: '人数、日期和时间（按预估价支付的预订还包括结算说明）将发送至Google（美国）— 隐私政策第六、七条',
  };

  it('지갑 안내 줄 = 메일 언어대로 4개 언어, 버튼 옆 + 글자 메일, 모르는 언어 = 영어', async () => {
    vi.stubEnv('GMAIL_USER', 'bot@example.com');
    vi.stubEnv('GMAIL_APP_PASSWORD', 'pw');
    const content = { subject: 'Booked', html: '<html><body><p>Hi</p></body></html>', text: 'Hi' };
    for (const [language, expected] of Object.entries({ ...NOTICE, fr: NOTICE.en, 'zh-CN': NOTICE.zh })) {
      sendMailSpy.mockClear();
      await sendBookingConfirmation('g@x.com', content, '', null, `${SAVE_PREFIX}a.b.c`, null, language);
      const { html, text } = sendMailSpy.mock.calls[0][0];
      expect(html).toContain(expected);
      expect(html.indexOf(expected)).toBeGreaterThan(html.indexOf('Add to Google Wallet'));
      expect(text).toContain(expected);
    }
  });

  it('지갑 안내 줄: 기본 메일도 언어대로 한 번씩, 링크 없으면 없음', async () => {
    vi.stubEnv('GMAIL_USER', 'bot@example.com');
    vi.stubEnv('GMAIL_APP_PASSWORD', 'pw');
    const url = `${SAVE_PREFIX}a.b.c`;
    await sendBookingConfirmation('g@x.com', buildDefaultConfirmationEmail(booking, url, null, 'ja'), '', null, url, null, 'ja');
    const { html, text } = sendMailSpy.mock.calls[0][0];
    expect(html.split(NOTICE.ja).length - 1).toBe(1);
    expect(text.split(NOTICE.ja).length - 1).toBe(1);
    const none = buildDefaultConfirmationEmail(booking, null, null, 'ko');
    expect(none.html + none.text).not.toContain('구글(미국)');
  });

  it('AI 메일에 </body> 가 없어도 버튼이 끝에 붙는다', async () => {
    vi.stubEnv('GMAIL_USER', 'bot@example.com');
    vi.stubEnv('GMAIL_APP_PASSWORD', 'pw');
    await sendBookingConfirmation('g@x.com', { subject: 's', html: '<p>Hi</p>', text: 'Hi' }, '', null, `${SAVE_PREFIX}a.b.c`, null);
    const { html } = sendMailSpy.mock.calls[0][0];
    expect(html.startsWith('<p>Hi</p>')).toBe(true);
    expect(html).toContain('Add to Google Wallet');
  });
});
