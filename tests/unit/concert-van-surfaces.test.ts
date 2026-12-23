/* eslint-disable @typescript-eslint/no-explicit-any -- Telegram / Firestore fakes. */
/**
 * Concert private van — what the driver, the operator and the guest read. The return trip is the risky one: it has a show time
 * but no pickup time, so the show time must never look like a pickup time.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { HOTEL, HOTEL_NAME, PHONE, RETURN, ROUND, vanBooking, type VanCode } from './helpers/concert-van-fixture';

const spy = vi.hoisted(() => ({
  callBot: vi.fn<(...args: any[]) => Promise<any>>(async () => ({ result: { message_id: 1 } })),
  sendBotMessage: vi.fn<(...args: any[]) => Promise<any>>(async () => ({ ok: true })),
  notify: vi.fn<(...args: any[]) => Promise<any>>(async () => ({ ok: true })),
  html: { voucher: '' },
}));
let db: ReturnType<typeof createFakeFirestore>;
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot: spy.callBot, sendBotMessage: spy.sendBotMessage, verifyWebhookSecret: () => true, parseUpdate: () => null }));
vi.mock('../../api/_shared/notify.js', async (original) => ({ ...(await original() as object), notify: spy.notify }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue, Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n } }));
vi.mock('puppeteer-core', () => ({ default: { launch: async () => ({
  newPage: async () => ({ setContent: async (h: string) => { spy.html.voucher = h; }, pdf: async () => Buffer.from('%PDF'), evaluateHandle: async () => null }), close: async () => {},
}) } }));
vi.mock('@sparticuz/chromium', () => ({ default: { args: [], executablePath: async () => '/x', headless: true } }));

const { handleDispatchCommand } = await import('../../api/telegram-webhook-admin.js');
const { sendDispatchToDriver } = await import('../../api/_shared/dispatch-helpers.js');
const { sendDispatchAlert } = await import('../../api/_telegram.js');
const { buildDefaultConfirmationEmail } = await import('../../api/_send-email.js');
const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
const { customerServiceLabel } = await import('../../api/_shared/customer-labels.js');
const { productDisplayLabel } = await import('../../api/_shared/pricing.js');
const { discordSafeText } = await import('../../api/_shared/discord-safe-text.js');

const CODES = /concert_van|concert-van|kpop/i;
const processorBooking = (code: VanCode) => ({ ...vanBooking(code), product: code, bookingRef: 'FX-REF', transactionId: 'FX-REF', customerName: 'Fixture Guest', customerEmail: 'guest@example.invalid', amountUSD: '74.00', amountKRW: 100_000 });

beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'driver-token'); });

describe('product name', () => {
  const NAMES: Record<string, [string, string, string]> = {
    en: ['Concert Private Van', 'Return after the show', 'Round trip'], ja: ['コンサート貸切バン', '帰りのみ', '往復'],
    zh: ['演唱会专车', '散场返程', '往返'], ko: ['공연 전용 밴', '공연 뒤 귀가', '왕복'],
  };
  it.each(Object.entries(NAMES))('%s', (lang, [name, back, both]) => {
    for (const [code, option] of [[RETURN, back], [ROUND, both]]) {
      const label = customerServiceLabel({ product: code }, lang);
      expect(label).toContain(name);
      expect(label).toContain(option);
      expect(label).not.toMatch(/shuttle|シャトル|班车|셔틀/i);
    }
  });
  it('operator name is Korean; old shuttle bookings keep theirs', () => {
    expect(productDisplayLabel(RETURN)).toBe('공연 전용 밴 (공연 뒤 귀가)');
    expect(productDisplayLabel(ROUND)).toBe('공연 전용 밴 (왕복)');
    expect(productDisplayLabel('kpop_shuttle_oneway')).toBe('K팝 셔틀 (편도)');
    expect(customerServiceLabel({ product: 'kpop_shuttle_roundtrip' }, 'en')).toBe('K-pop Shuttle (Round-trip)');
  });
});

const driverTexts = (code: VanCode, over: Record<string, unknown> = {}) => [
  ['automatic dispatch', async () => {
    db = createFakeFirestore({ 'drivers/42': { name: 'Driver', active: true } });
    await sendDispatchToDriver({ orderID: 'ORD1', booking: { ...vanBooking(code), ...over }, driverChatId: '42', driver: { name: 'Driver' }, driverBotToken: 'driver-token' });
    return String(spy.callBot.mock.calls[0][2].text);
  }],
  ['/dispatch', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': { ...vanBooking(code), ...over }, 'drivers/42': { name: 'Driver', active: true } });
    await handleDispatchCommand('admin-token', { chatId: 1, args: ['ORD1', '42'] });
    return String(spy.callBot.mock.calls[0][2].text);
  }],
  ['new booking alert', async () => {
    await sendDispatchAlert({ ...processorBooking(code), ...over });
    return String(spy.notify.mock.calls[0][1]);
  }],
] as const;

// 2026-12-23: the offer goes to every active driver, so it names the area only; the operator alert keeps the hotel.
const expectHotel = (name: string, t: string) => {
  if (name === 'new booking alert') return expect(t).toContain(`호텔: ${HOTEL}`);
  expect(t).toContain('호텔: 서울 중구');
  return expect(t).not.toContain(HOTEL_NAME);
};

describe('driver text', () => {
  it.each(driverTexts(RETURN))('return — %s: show date, start, venue, hotel, board after the show; no pickup time', async (name, text) => {
    const t = await text();
    expect(t).toContain('공연 시작: 2027-01-02 18:00 (한국 시간)');
    expect(t).toContain('공연장: 고척스카이돔');
    expectHotel(name, t);
    expect(t).toContain('공연이 끝난 뒤 공연장에서 탑승');
    expect(t).toContain('Fixture One');
    expect(t).not.toMatch(/시간: |픽업|드롭/);
  });

  it.each(driverTexts(ROUND))('round trip — %s: hotel pickup time first, then the show', async (name, text) => {
    const t = await text();
    expect(t).toContain('호텔 픽업: 2027-01-02 14:30 (한국 시간)');
    expect(t).toContain('공연 시작: 2027-01-02 18:00 (한국 시간)');
    expect(t).toContain('공연장: 고척스카이돔');
    expectHotel(name, t);
    expect(t).toContain('공연이 끝난 뒤 공연장에서 탑승');
    expect(t).not.toContain('드롭오프');
  });

  it.each(driverTexts(RETURN, { concertVan: undefined }))('concert data missing — %s: says so instead of guessing', async (_name, text) => {
    expect(await text()).toContain('공연 정보 없음');
  });

  it('a guest memo added later is announced before accepting, not shown (the accepted message has it)', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': { ...vanBooking(RETURN), memo: 'late <b>' }, 'drivers/42': { name: 'Driver', active: true } });
    await handleDispatchCommand('admin-token', { chatId: 1, args: ['ORD1', '42'] });
    expect(String(spy.callBot.mock.calls[0][2].text)).toContain('메모: 손님 요청 글 있음 (수락하면 보입니다)');
    expect(String(spy.callBot.mock.calls[0][2].text)).not.toContain('late');
  });

  it('Discord copy: product, show start and venue stay; guest, phone and hotel do not', async () => {
    await sendDispatchAlert(processorBooking(RETURN));
    const safe = discordSafeText(String(spy.notify.mock.calls[0][1]));
    expect(safe).toContain('상품: 공연 전용 밴 (공연 뒤 귀가)');
    expect(safe).toContain('공연 시작: 2027-01-02 18:00');
    expect(safe).toContain('공연장: 고척스카이돔');
    for (const personal of [HOTEL_NAME, '가상로', 'Fixture Guest', PHONE]) expect(safe).not.toContain(personal);
    expect(discordSafeText('<b>제목</b>\n공연장: 손님이 쓴 글')).not.toContain('손님이 쓴 글');
  });
});

describe('guest mail and voucher', () => {
  const ROWS: Record<string, RegExp[]> = {
    en: [/2027-01-02 18:00 \(Korea time\)/, /Board at the venue after the show ends/], ja: [/2027-01-02 18:00（韓国時間）/, /終演後、会場でご乗車/],
    zh: [/2027-01-02 18:00（韩国时间）/, /演出结束后在场馆上车/], ko: [/2027-01-02 18:00 \(한국 시간\)/, /공연이 끝난 뒤 공연장에서 탑승/],
  };
  it.each(Object.entries(ROWS))('%s mail (HTML and text) carries the concert rows and no code', (lang, patterns) => {
    for (const code of [RETURN, ROUND] as const) {
      const mail = buildDefaultConfirmationEmail(processorBooking(code), null, null, lang, true);
      for (const part of [mail.html, mail.text]) {
        for (const p of patterns) expect(part).toMatch(p);
        expect(part).toContain('Fixture One');
        expect(part).toContain(lang === 'ko' ? '고척스카이돔' : 'Gocheok Sky Dome');
        expect(part).toContain(HOTEL);
        expect(part).not.toMatch(CODES);
        expect(part).not.toMatch(/shuttle|シャトル|班车|셔틀/i);
      }
    }
  });

  it('return: the show start is never printed as a pickup time, and no "be ready / lobby sign" notes', async () => {
    const { text } = buildDefaultConfirmationEmail(processorBooking(RETURN), null, null, 'en', true);
    expect(text).not.toMatch(/Pickup \/ Start Time|10 minutes before|lobby/i);
    await generateVoucherPDF(processorBooking(RETURN));
    expect(spy.html.voucher).not.toMatch(/Pickup \/ Start Time|10 minutes before|lobby/i);
    expect(spy.html.voucher).toContain('2027-01-02 18:00 (Korea time)');
    expect(spy.html.voucher).toContain('Board at the venue after the show ends');
    expect(spy.html.voucher).toContain('Gocheok Sky Dome');
    expect(spy.html.voucher).toContain(HOTEL);
    expect(spy.html.voucher).not.toMatch(CODES);
  });

  it('round trip: hotel pickup time and the usual hotel notes stay', async () => {
    const { text } = buildDefaultConfirmationEmail(processorBooking(ROUND), null, null, 'en', true);
    expect(text).toContain('Pickup / Start Time:  14:30 (Korea time)');
    expect(text).toMatch(/10 minutes before/);
    await generateVoucherPDF(processorBooking(ROUND));
    expect(spy.html.voucher).toContain('14:30 (Korea time)');
    expect(spy.html.voucher).toContain('2027-01-02 18:00 (Korea time)');
    expect(spy.html.voucher).toMatch(/10 minutes before/);
  });

  it('other products are untouched', async () => {
    await generateVoucherPDF({ ...processorBooking(RETURN), product: 'charter_seoul_city', productType: 'charter_seoul_city', pickupTime: '09:00' });
    expect(spy.html.voucher).not.toMatch(/Show starts|after the show/);
    expect(spy.html.voucher).toMatch(/lobby/);
  });
});
