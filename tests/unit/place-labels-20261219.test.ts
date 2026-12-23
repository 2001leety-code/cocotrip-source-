// web-10-17: 손님 메일·바우처의 픽업·하차 칸에 저장 코드가 그대로 나가지 않는다.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { bookingPlace } from '@/lib/bookingTravelLabel';
import { AIRPORTS_CATALOG, AIRPORT_TRANSFER_PRICES, CITIES_CATALOG, DAILY_TOUR_PRICES, DISTANCE_MATRIX } from '@/data/charterPricing';
import { customerDropoffLabel, customerPickupLabel } from '../../api/_shared/place-labels.js';
import { buildDefaultConfirmationEmail } from '../../api/_send-email.js';
import { buildBookingChangeEmail } from '../../api/_shared/booking-change-emails.js';
import { buildReminderEmail } from '../../api/_crons/refund-reminder.js';

const setContent = vi.fn();
vi.mock('puppeteer-core', () => ({
  default: { launch: vi.fn(async () => ({ newPage: async () => ({ setContent, pdf: async () => Buffer.from('%PDF-1.4'), evaluateHandle: vi.fn() }), close: vi.fn() })) },
}));
vi.mock('@sparticuz/chromium', () => ({ default: { args: [], executablePath: async () => '/mock', headless: true } }));

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const ORIGINS = [...Object.keys(AIRPORTS_CATALOG), 'SEL_METRO', 'BUS_METRO'];
const matrixKeys = Object.keys(DISTANCE_MATRIX).filter((k) => k.includes('→')).flatMap((k) => k.split('→'));
const DROPOFFS = [...new Set([
  ...Object.keys(AIRPORTS_CATALOG), ...Object.keys(CITIES_CATALOG), ...Object.keys(AIRPORT_TRANSFER_PRICES), ...Object.keys(DAILY_TOUR_PRICES), ...matrixKeys,
])];
// 화면 쪽에 JEJU_METRO 의 일본어·중국어 이름이 없어 영어가 나온다. 화면을 고치면 아래 시험이 깨진다 → 이 예외를 지운다.
const SCREEN_GAPS: Record<string, string> = { 'JEJU_METRO/ja': '済州市内', 'JEJU_METRO/zh': '济州市区' };

describe('place labels match the website', () => {
  it('pickup: every origin code in four languages', () => {
    expect(ORIGINS).toHaveLength(12);
    for (const code of ORIGINS) for (const lang of LANGS) {
      expect(customerPickupLabel(code, lang), `${code}/${lang}`).toBe(bookingPlace(code, lang));
      expect(customerPickupLabel(code, lang)).not.toBe(code);
    }
  });

  it('drop-off: every place key of the price spec in four languages', () => {
    expect(DROPOFFS.length).toBeGreaterThan(45);
    for (const code of DROPOFFS) for (const lang of LANGS) {
      const got = customerDropoffLabel(code, lang);
      expect(got, `${code}/${lang}`).toBe(SCREEN_GAPS[`${code}/${lang}`] || bookingPlace(code, lang));
      expect(got).not.toBe(code);
    }
  });

  it('the JEJU_METRO exception is still needed', () => {
    expect(bookingPlace('JEJU_METRO', 'ja')).toBe('Jeju Metro');
    expect(bookingPlace('JEJU_METRO', 'zh')).toBe('Jeju Metro');
  });

  it('the API table holds no key the price spec does not know', () => {
    const src = readFileSync('api/_shared/place-labels.js', 'utf8');
    const keys = [...src.matchAll(/^ {2}'?([A-Za-z_-]+)'?: n\(/gm)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(45);
    expect(new Set(keys).size).toBe(keys.length);
    // SEL_GANGNAM 등 매트릭스 목적지까지 모두 DROPOFFS 에 있다.
    // 'gangneung-sokcho' = 2026-12-23 에 속초와 강릉으로 나누기 전 예약의 이름.
    // 'gangwon'·'ski-resort' = 2026-12-24 에 곳마다 나누기 전 당일 투어 예약의 이름.
    expect(keys.filter((k) => !DROPOFFS.includes(k))).toEqual(['gangneung-sokcho', 'gangwon', 'ski-resort']);
  });

  it('keeps what the guest typed', () => {
    for (const typed of [
      'constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'icn', 'Icn', 'sel_metro', 'Busan',
      'ICN Terminal One', 'LOTTE HOTEL', 'LOTTE', 'SEOUL', 'KSPO Dome', '예시호텔 로비', ' Example Hotel ', '', '   ',
    ]) {
      expect(customerPickupLabel(typed, 'ja')).toBe(typed);
      expect(customerDropoffLabel(typed, 'ja')).toBe(typed);
    }
    for (const odd of [undefined, null, 7, ['ICN']]) expect(customerPickupLabel(odd, 'en')).toBe(odd);
    // 픽업 칸은 출발지 코드만 — 손님이 적은 목적지 낱말은 상품 이름으로 안 바뀐다.
    for (const typed of ['busan', 'dmz', 'gangwon', 'BUSAN', 'SUWON', 'GANGNEUNG', 'seoul-central']) expect(customerPickupLabel(typed, 'en')).toBe(typed);
  });

  it('trims around a code, drops CUSTOM, falls back to English', () => {
    expect(customerPickupLabel(' ICN ', 'ko')).toBe('인천국제공항');
    for (const v of ['CUSTOM', 'custom', ' Custom ']) {
      expect(customerPickupLabel(v, 'en')).toBe('');
      expect(customerDropoffLabel(v, 'en')).toBe('');
    }
    expect(customerPickupLabel('SEL_METRO', 'JA-JP')).toBe('ソウル市内');
    for (const l of ['__proto__', '', 'fr', null]) expect(customerPickupLabel('SEL_METRO', l as string)).toBe('Seoul Metro');
  });
});

const BASE = { bookingRef: 'CT-TEST', transactionId: 'TX', customerName: 'Test Guest', customerEmail: 't@example.com', tourDate: '2027-01-20', pickupTime: '09:00', paxCount: 2, vehicleType: 'staria', amountUSD: '250.00', amountKRW: 337500, memo: '' };
const CODES = /SEL_METRO|GANGNEUNG|seoul-central|SOKCHO|CUSTOM/;

describe('confirmation mail', () => {
  const mail = (b: object, lang: string) => buildDefaultConfirmationEmail({ ...BASE, ...b }, null, null, lang, true);

  it.each([
    [{ product: 'charter_transfer', pickupLocation: 'SEL_METRO', dropoffLocation: 'GANGNEUNG' }, 'SEL_METRO', 'GANGNEUNG'],
    [{ product: 'airport_seoul_central', pickupLocation: 'ICN', dropoffLocation: 'seoul-central', airport: { terminal: 'T2' } }, 'ICN', 'seoul-central'],
  ] as const)('shows names instead of codes in HTML and text %#', (booking, from, to) => {
    for (const lang of LANGS) {
      const m = mail(booking, lang);
      for (const body of [m.html, m.text]) {
        expect(body).toContain(bookingPlace(from, lang));
        expect(body).toContain(bookingPlace(to, lang));
        expect(body).not.toMatch(CODES);
      }
    }
  });

  it('a stored CUSTOM leaves the row out instead of inventing a hotel lobby', () => {
    for (const lang of LANGS) {
      const m = mail({ product: 'charter_transfer', pickupLocation: 'CUSTOM', dropoffLocation: 'CUSTOM' }, lang);
      expect(m.html + m.text).not.toMatch(CODES);
    }
    const m = mail({ product: 'charter_transfer', pickupLocation: 'CUSTOM', dropoffLocation: 'SOKCHO' }, 'en');
    expect(m.text).not.toMatch(/Pickup: /);
    expect(m.text).not.toContain('Pickup:  Hotel Lobby');
    expect(m.text).toContain('Sokcho');
  });

  it('an empty pickup still reads Hotel Lobby, except for airport bookings', () => {
    expect(mail({ product: 'charter_dmz', pickupLocation: '' }, 'en').text).toMatch(/Pickup: +Hotel Lobby/);
    expect(mail({ product: 'airport_seoul_central', pickupLocation: '' }, 'en').text).not.toMatch(/Pickup: /);
  });
});

describe('voucher PDF (English)', () => {
  beforeEach(() => setContent.mockClear());
  const voucher = async (b: object) => {
    const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
    await generateVoucherPDF({ ...BASE, ...b } as never);
    return setContent.mock.calls[0][0] as string;
  };
  const row = (html: string, name: string) => new RegExp(`<td class="label">${name}</td><td class="value">([^<]*)</td>`).exec(html)?.[1];

  it('prints names for codes, also for a Japanese booking', async () => {
    const html = await voucher({ product: 'charter_transfer', language: 'ja', pickupLocation: 'SEL_METRO', dropoffLocation: 'GANGNEUNG' });
    expect(row(html, 'Pickup')).toBe('Seoul Metro');
    expect(row(html, 'Destination')).toBe('Gangneung');
  });

  it('leaves the pickup row out for CUSTOM and keeps the old defaults for empty values', async () => {
    const custom = await voucher({ product: 'charter_transfer', pickupLocation: 'CUSTOM', dropoffLocation: 'CUSTOM' });
    expect(row(custom, 'Pickup')).toBeUndefined();
    expect(row(custom, 'Destination')).toBe('-');
    setContent.mockClear();
    const empty = await voucher({ product: 'charter_transfer', pickupLocation: '', dropoffLocation: '' });
    expect(row(empty, 'Pickup')).toBe('Hotel Lobby');
    expect(row(empty, 'Destination')).toBe('-');
  });

  // 확인 메일은 2026-12-13 부터 공항 예약에 호텔 로비 줄을 안 낸다 — 첨부 바우처도 같은 말을 한다.
  it('airport bookings never mention a hotel lobby, like the mail', async () => {
    for (const b of [
      { product: 'airport_seoul_central', pickupLocation: 'ICN' },
      { productType: 'combo_airport_nami', product: undefined, pickupLocation: '' },
      { product: 'charter_transfer', pickupLocation: 'ICN', airport: { terminal: 'T1' } },
      // 공항에서 바로 다른 도시로 · 1박 이상 · 견적 결제 = 공항 상품 코드도 공항 칸도 없다
      ...['charter_transfer', 'charter_multiday', 'charter_custom_estimate'].map((product) => ({ product, pickupLocation: 'ICN' })),
      ...Object.keys(AIRPORTS_CATALOG).map((pickupLocation) => ({ product: 'charter_transfer', pickupLocation })),
    ]) {
      setContent.mockClear();
      expect(await voucher(b)).not.toMatch(/hotel lobby/i);
      expect(buildDefaultConfirmationEmail({ ...BASE, ...b }, null, null, 'en', true).text).not.toMatch(/hotel lobby/i);
    }
    setContent.mockClear();
    expect(await voucher({ product: 'charter_dmz', pickupLocation: 'Example Hotel' })).toContain('Driver will hold a sign with your name at hotel lobby');
  });

  it('still escapes what the guest typed', async () => {
    const html = await voucher({ product: 'charter_transfer', pickupLocation: '<b>Hotel</b>', dropoffLocation: '<i>x</i>' });
    expect(html).toContain('&lt;b&gt;Hotel&lt;/b&gt;');
    expect(html).not.toContain('<i>x</i>');
  });
});

describe('date change mail and cancel deadline mail', () => {
  const change = (pickupLocation: string, language: string) => buildBookingChangeEmail({
    language, bookingRef: 'CT-TEST', label: 'Sample', oldDate: '2027-01-20', newDate: '2027-01-21', tourTime: '09:00', pickupLocation, paxCount: 2, manageUrl: 'https://example.com/m', myPageUrl: 'https://example.com/p',
  } as never);
  const remind = (pickupLocation: string, lang: string) => buildReminderEmail({ ...BASE, productType: 'charter_transfer', pickupLocation }, lang);

  it('show the name in the guest language', () => {
    for (const m of [change('SEL_METRO', 'ja'), remind('SEL_METRO', 'ja')]) {
      expect(m.html).toContain('ソウル市内');
      expect(m.html + m.text).not.toMatch(CODES);
    }
    expect(remind('ICN', 'zh').html).toContain('仁川国际机场');
  });

  it('never print CUSTOM, and keep typed text', () => {
    expect(change('CUSTOM', 'en').html).not.toMatch(/CUSTOM|Pickup</);
    expect(remind('CUSTOM', 'en').html).not.toContain('CUSTOM');
    expect(change('Lobby', 'en').html).toContain('Lobby');
    expect(remind('Lobby', 'en').html).toContain('Lobby');
  });
});
