/* eslint-disable @typescript-eslint/no-explicit-any -- api JS 모듈·nodemailer 모킹. */
/**
 * 예약 확인 메일 — 안 C v2 "탑승권 카드" (2026-12-13). 계획 03 §5-I 1~19 + 03b B·H-4.
 * 잠그는 것: 색 값 = editorial.css · 4개 언어 × 상태마다 이모지·느낌표·display:flex·순백/순흑·옛 색 0 ·
 *   꼴 검사(편명·터미널·짐·차종) · memo 손님 글이 안 샘 · escape · 지갑/관리 버튼과 자리 표시 · 다시 보내기 ·
 *   처리기에 AI 메일 길이 없음 · 금액 식 · HTML 크기.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const sendMailSpy = vi.fn<(opts: any) => Promise<any>>(async () => ({ messageId: 'm1' }));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: (opts: any) => sendMailSpy(opts) }) } }));
vi.mock('../../api/_shared/gmail-quota.js', () => ({
  checkGmailQuota: async () => ({ ok: true }), incrementGmailSentCount: async () => undefined, GMAIL_QUOTA_EXCEEDED: 'GMAIL_QUOTA_EXCEEDED',
}));

const { buildDefaultConfirmationEmail, sendBookingConfirmation } = await import('../../api/_send-email.js');
const { MAIL_COLOR, MAIL_FONT } = await import('../../api/_shared/mail-theme.js');
const { addOnLabel } = await import('../../api/_shared/booking-details.js');
const { escapeHtml } = await import('../../api/_shared/escape.js');

const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
type Lang = (typeof LANGS)[number];
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}⃣️‍]/u;
const WALLET = 'https://pay.google.com/gp/v/save/eyJhbGciOi.test-token';
const MANAGE = 'https://cocotripkr.com/booking/manage#t=abc.def';
const SHORT_TIME: Record<Lang, string> = { en: 'Korea time', ko: '한국 시간', ja: '韓国時間', zh: '韩国时间' };
const NAMELESS: Record<Lang, string> = { en: 'Your booking is confirmed.', ko: '예약이 확정되었습니다.', ja: 'ご予約が確定しました。', zh: '您的预订已确认。' };
const NOTE_SIGN: Record<Lang, string> = { en: 'name sign', ko: '이름 피켓', ja: 'ネームボード', zh: '举名牌' };
const VEHICLE_LABEL: Record<Lang, string> = { en: 'Vehicle', ko: '차량', ja: '車両', zh: '车辆' };
const DETAILS_TITLE: Record<Lang, string> = { en: 'Booking Summary', ko: '예약 요약', ja: '予約サマリー', zh: '预订摘要' };
const WALLET_NOTICE_EN = 'Opening this link sends your name, booking number, product, party size, date and time to Google (USA)';

const BASE = {
  bookingRef: 'CT-20261213-001',
  customerName: 'Alex',
  customerEmail: 'alex.kim@example.com',
  product: 'tour_seoul_night',
  tourDate: '2026-12-20',
  pickupLocation: 'Lotte Hotel Seoul',
  dropoffLocation: '',
  paxCount: 2,
  vehicleType: '',
  amountUSD: '231.00',
};
const AIR = { flightNumber: 'KE085', terminal: 'T2', luggage: { small: 1, medium: 2, large: 0 }, arrival: { status: 'ARRIVAL_LOOKUP_SECRET', gate: 'GATE_SECRET_9' } };
const TOUR_MEMO = 'Tour: Seoul City Full-Day Tour | 2 pax | JA driver | Phone: +1 555 0100 | Pickup: Lotte Lobby PICKUP_SECRET'
  + ' | WhatsApp: wa-secret-id | Notes: <script>secret note</script> | Add-ons: japanese_driver, hanbok_rental, evil_addon | Hanbok: 2 pax';
const ITIN = [
  { day: 1, date: '2026-12-20', places: [
    { name: 'Gyeongbokgung', category: 'Palace', duration: '2h', tips: 'Wear comfy shoes', transport: { mode: 'walk', time: '10 min', distance: '700m' } },
    { name: 'Bukchon', category: 'Village', duration: '1h' },
  ], meals: [{ type: 'Lunch', name: 'Tosokchon', price: '₩20,000' }], dailyTips: ['Bring cash'] },
];

type Args = [Record<string, unknown>, string | null, unknown, boolean];
const STATES: Record<string, Args> = {
  default: [BASE, null, null, true],
  time: [{ ...BASE, pickupTime: '19:30' }, null, null, true],
  noPdf: [BASE, null, null, false],
  recon: [{ ...BASE, requiresReconciliation: true }, null, null, true],
  airport: [{ ...BASE, airport: AIR, dropoffLocation: 'Gangnam Station' }, null, null, true],
  addOns: [{ ...BASE, memo: TOUR_MEMO, vehicleType: 'staria' }, null, null, true],
  wallet: [BASE, WALLET, null, true],
  itinerary: [BASE, null, ITIN, true],
  noName: [{ ...BASE, customerName: '' }, null, null, true],
  longest: [{ ...BASE, pickupTime: '07:40', airport: AIR, dropoffLocation: 'Gangnam Station', memo: TOUR_MEMO, vehicleType: 'staria', requiresReconciliation: true }, WALLET, null, true],
};
const build = (state: string, lang: string) => {
  const [b, w, i, pdf] = STATES[state];
  return buildDefaultConfirmationEmail(b, w, i, lang, pdf);
};
const count = (s: string, part: string) => s.split(part).length - 1;
const visibleText = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '');
// 색 자리만 본다(white-space 같은 낱말은 색이 아님).
const pureWhiteOrBlack = (html: string) => {
  const hexes = (html.match(/#[0-9a-f]{3,8}\b/gi) || []).map((h) => h.toLowerCase());
  const badHex = hexes.filter((h) => ['#fff', '#ffffff', '#000', '#000000'].includes(h));
  const named = html.match(/(?:color|background(?:-color)?|border(?:-[a-z]+)?)\s*:\s*[^;"]*\b(?:white|black)\b|bgcolor\s*=\s*"(?:white|black)"/gi) || [];
  return [...badHex, ...named];
};

let logSpy: { mockRestore: () => void };
const saved = { U: process.env.GMAIL_USER, P: process.env.GMAIL_APP_PASSWORD };
beforeEach(() => {
  process.env.GMAIL_USER = 'bot@example.com';
  process.env.GMAIL_APP_PASSWORD = 'pw';
  sendMailSpy.mockClear();
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  for (const [k, v] of [['GMAIL_USER', saved.U], ['GMAIL_APP_PASSWORD', saved.P]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  logSpy.mockRestore();
});
const sentAt = (i: number) => sendMailSpy.mock.calls[i][0] as { subject: string; html: string; text: string };

describe('1. 색 값 = editorial.css', () => {
  it('mail-theme.js 9개 값이 --ecp-* 토큰 값과 같다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/editorial.css'), 'utf8');
    expect(Object.keys(MAIL_COLOR)).toHaveLength(9);
    for (const [key, hex] of Object.entries(MAIL_COLOR as Record<string, string>)) {
      const token = key.replace(/^([a-z]+)(\d+)$/, '--ecp-$1-$2');
      const m = new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
      expect(m, token).not.toBeNull();
      expect(hex.toLowerCase(), token).toBe(m![1].toLowerCase());
    }
  });

  it('_send-email.js 에 hex 색을 직접 적지 않고 _ai-employees.js 를 가져오지 않는다', () => {
    const src = readFileSync(resolve(process.cwd(), 'api/_send-email.js'), 'utf8');
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    expect(src).not.toContain('_ai-employees');
  });
});

describe('2·3. 4개 언어 × 상태 — 글자 검사', () => {
  for (const state of Object.keys(STATES)) {
    it.each(LANGS)(`${state} / %s: 이모지·느낌표·flex·순백/순흑·옛 색 0`, (lang) => {
      const { subject, html, text } = build(state, lang);
      for (const [part, s] of [['subject', subject], ['html', html], ['text', text]] as const) {
        expect(EMOJI.exec(s), `${part}: ${JSON.stringify(EMOJI.exec(s))}`).toBeNull();
      }
      for (const s of [subject, visibleText(html), text]) expect(s).not.toMatch(/[!！]/);
      expect(html).not.toMatch(/display\s*:\s*flex/i);
      expect(pureWhiteOrBlack(html)).toEqual([]);
      expect(html.toLowerCase()).not.toContain('#1a1a2e');
      expect(html.toLowerCase()).not.toContain('#c4956a');
      expect(html).not.toMatch(/<style[\s>]/i);
    });
  }

  it.each(LANGS)('%s: <html lang>·그 언어 글꼴·제목 줄에 예약 번호', (lang) => {
    const { subject, html } = build('default', lang);
    expect(html).toContain(`<html lang="${lang}"`);
    expect(html).toContain(`font-family:${(MAIL_FONT as Record<string, string>)[lang]};`);
    expect(subject).toContain('[CocoTrip]');
    expect(subject).toContain('CT-20261213-001');
  });

  it.each(LANGS)('%s: 머리말에 상품 이름 없음 · 안내 줄에 <strong> 없음 · WhatsApp 번호', (lang) => {
    const { html, text } = build('default', lang);
    const h1 = /<h1[^>]*>([^<]*)<\/h1>/.exec(html)![1];
    expect(h1).not.toContain('Seoul Night Tour');
    expect(h1).not.toContain('나이트투어');
    expect(html).not.toContain('<strong>');
    expect(html).toContain('+82-10-8714-0611');
    expect(text).toContain('+82-10-8714-0611');
  });
});

describe('4·5. 시각 없음 / PDF 없음', () => {
  it.each(LANGS)('%s: 시각이 없으면 한국 시간 낱말이 없고 날짜는 있다', (lang) => {
    const { html } = build('default', lang);
    expect(html).not.toContain(SHORT_TIME[lang]);
    expect(html).toContain('2026-12-20');
    const withTime = build('time', lang).html;
    expect(withTime).toContain('19:30');
    expect(withTime).toContain(SHORT_TIME[lang]);
  });

  it.each(LANGS)('%s: PDF 없으면 안내 줄이 하나 적다', (lang) => {
    const rows = (html: string) => count(html, '<tr><td style="padding:12px 0;');
    expect(rows(build('noPdf', lang).html)).toBe(rows(build('default', lang).html) - 1);
    expect(build('noPdf', lang).text).not.toMatch(/PDF/);
  });
});

describe('6. 정산 안내', () => {
  it('글자 그대로(영어), 제목 색 amber700, 플래그가 없으면 없음 — HTML·글자판', () => {
    const { html, text } = build('recon', 'ko');
    expect(html).toContain(`color:${MAIL_COLOR.amber700};">Estimate-Based Pricing — Reconciliation Notice</p>`);
    expect(html).toContain('<strong>more than ±10%</strong>');
    expect(html).toContain('<strong>1 business day</strong>');
    expect(text).toContain('ESTIMATE-BASED PRICING:');
    expect(text).toContain('more than ±10%');
    const plain = build('default', 'ko');
    expect(plain.html).not.toContain('Reconciliation');
    expect(plain.text).not.toContain('ESTIMATE-BASED');
  });
});

describe('7. 공항 예약', () => {
  it.each(LANGS)('%s: 편명·터미널·짐이 HTML·글자판에 · 호텔 로비 피켓 줄 없음 · 도착 조회 값 없음', (lang) => {
    const { html, text } = build('airport', lang);
    for (const out of [html, text]) {
      expect(out).toContain('KE085');
      expect(out).toContain('T2');
      expect(out).toContain('3 (S 1, M 2)');
      expect(out).not.toContain(NOTE_SIGN[lang]);
      expect(out).not.toContain('ARRIVAL_LOOKUP_SECRET');
      expect(out).not.toContain('GATE_SECRET_9');
    }
    expect(build('default', lang).html).toContain(NOTE_SIGN[lang]);
  });

  it('꼴이 안 맞는 편명·터미널·짐은 그 칸을 통째로 안 그린다', () => {
    for (const flightNumber of ['KE085<script>', 'evil.example/pay', 'ABCDEFGHIJKLM', 'x@y.z']) {
      const { html, text } = buildDefaultConfirmationEmail({ ...BASE, airport: { flightNumber } }, null, null, 'en');
      expect(html, flightNumber).not.toContain('>Flight<');
      expect(text, flightNumber).not.toContain('Flight:');
      expect(html).not.toContain('evil.example');
      expect(html).not.toContain('<script');
    }
    const numericTerminal = buildDefaultConfirmationEmail({ ...BASE, airport: { terminal: 2 } }, null, null, 'en');
    expect(numericTerminal.html).not.toContain('>Terminal<');
    const badLuggage = buildDefaultConfirmationEmail({ ...BASE, airport: { flightNumber: 'KE085', luggage: { small: 120, medium: 1 } } }, null, null, 'en');
    expect(badLuggage.html).not.toContain('Luggage');
    expect(badLuggage.text).not.toContain('Luggage');
  });
});

describe('8·9. 내리는 곳 / 차량', () => {
  it.each(LANGS)('%s: 내리는 곳이 있으면 줄, 빈 값이면 라벨도 없다', (lang) => {
    const drop = { en: 'Drop-off', ko: '하차', ja: '降車場所', zh: '下车地点' }[lang];
    const withDrop = build('airport', lang);
    expect(withDrop.html).toContain(drop);
    expect(withDrop.html).toContain('Gangnam Station');
    expect(withDrop.text).toContain(`${drop}:  Gangnam Station`);
    expect(build('default', lang).html).not.toContain(drop);
  });

  it.each(LANGS)('%s: 차종이 비면(없음·빈칸) 차량 줄·Staria·예약 요약 제목이 없다', (lang) => {
    for (const vehicleType of [undefined, '', '   ']) {
      const { html, text } = buildDefaultConfirmationEmail({ ...BASE, vehicleType }, null, null, lang);
      for (const out of [html, text]) {
        expect(out, JSON.stringify(vehicleType)).not.toContain(VEHICLE_LABEL[lang]);
        expect(out).not.toContain('Staria');
        expect(out).not.toContain(DETAILS_TITLE[lang]);
      }
    }
  });

  it.each(LANGS)('%s: staria → Hyundai Staria 줄, 모르는 값은 줄 없음', (lang) => {
    const known = buildDefaultConfirmationEmail({ ...BASE, vehicleType: 'staria' }, null, null, lang);
    expect(known.html).toContain(VEHICLE_LABEL[lang]);
    expect(known.html).toContain('Hyundai Staria');
    expect(known.text).toContain(`${VEHICLE_LABEL[lang]}:  Hyundai Staria`);
    const unknown = buildDefaultConfirmationEmail({ ...BASE, vehicleType: '<b>x</b> van' }, null, null, lang);
    for (const out of [unknown.html, unknown.text]) {
      expect(out).not.toContain(VEHICLE_LABEL[lang]);
      expect(out).not.toContain('x</b> van');
      expect(out).not.toContain('&lt;b&gt;');
    }
  });
});

describe('10. 추가 선택·한복·기사 언어 (memo 는 정해진 꼴 조각만)', () => {
  it.each(LANGS)('%s: 가격표 이름 + 한복 × 2 + 日本語, 손님 글 조각·목록 밖 id 는 없다', (lang) => {
    const { html, text } = build('addOns', lang);
    const jd = addOnLabel('japanese_driver', lang) as string;
    const hb = addOnLabel('hanbok_rental', lang) as string;
    expect(jd).toBeTruthy();
    expect(hb).toBeTruthy();
    expect(html).toContain(escapeHtml(jd));
    expect(html).toContain(escapeHtml(`${hb} × 2`));
    expect(text).toContain(`${hb} × 2`);
    for (const out of [html, text]) {
      expect(out).toContain('日本語');
      for (const leak of ['555 0100', 'PICKUP_SECRET', 'wa-secret-id', 'secret note', 'evil_addon', 'Add-ons: japanese', 'Phone:', 'Hanbok: 2 pax']) {
        expect(out, leak).not.toContain(leak);
      }
    }
  });
});

describe('11. 무해 처리', () => {
  it('손님 값의 태그·따옴표가 HTML 에 날것으로 안 나간다(제목 태그·aria-label·받은편지함 줄 포함)', () => {
    const X = `<script>alert(1)</script>"'`;
    const b = { ...BASE, customerName: `N${X}`, pickupLocation: `P${X}`, dropoffLocation: `D${X}`, product: `Tour ${X}`, bookingRef: `CT-1${X}` };
    const itin = [{ day: 1, places: [{ name: `Place${X}`, tips: `Tip${X}` }, { name: 'B' }] }];
    for (const lang of LANGS) {
      const { html } = buildDefaultConfirmationEmail(b, WALLET, itin, lang);
      expect(html).not.toContain('<script');
      expect(html).not.toContain(`"'`);
      expect(html).toMatch(/<title>[^<]*<\/title>/);
      expect(html).toMatch(/aria-label="[^"<]*" lang="/);
      expect(html).toMatch(/mso-hide:all;">[^<]*<\/div>/);
      expect(html).toContain('&lt;script&gt;');
    }
  });
});

describe('12. 이름 없음', () => {
  it.each(LANGS)('%s: 빈 이름·Guest·이메일 앞부분이면 이름 없는 머리말, Guest·there 없음', (lang) => {
    for (const extra of [{ customerName: '' }, { customerName: '   ' }, { customerName: 'Guest' }, { customerName: undefined }, { customerName: 'alex.kim' }]) {
      const { html, text } = buildDefaultConfirmationEmail({ ...BASE, ...extra }, null, null, lang);
      expect(html).toContain(`>${NAMELESS[lang]}</h1>`);
      expect(text.startsWith(`${NAMELESS[lang]}\n`)).toBe(true);
      // 인원 라벨 'Guests' 가 있으므로 머리말(h1·글자판 첫 줄)만 본다.
      for (const head of [/<h1[^>]*>([^<]*)<\/h1>/.exec(html)![1], text.split('\n')[0]]) {
        expect(head).not.toContain('Guest');
        expect(head).not.toMatch(/\bthere\b/);
        expect(head).not.toContain('alex.kim');
      }
    }
  });

  it('한국어 머리말은 "Alex님," (님 앞 빈칸 없음)', () => {
    const { html, text } = build('default', 'ko');
    expect(html).toContain('>Alex님, 예약이 확정되었습니다.</h1>');
    expect(text.startsWith('Alex님, 예약이 확정되었습니다.\n')).toBe(true);
  });
});

describe('13. 일정', () => {
  it('배열이면 표로 그린다: flex·이모지 없음, 곳 이름이 나온다', () => {
    const { html, text } = build('itinerary', 'en');
    expect(html).toContain('Your Travel Itinerary');
    expect(html).toContain('Gyeongbokgung');
    expect(html).toContain('Tosokchon');
    expect(html).not.toMatch(/display\s*:\s*flex/);
    expect(EMOJI.test(html)).toBe(false);
    expect(EMOJI.test(text)).toBe(false);
    expect(text).toContain('YOUR TRAVEL ITINERARY');
  });

  it('14일 × 8곳 × 긴 한글 팁 → HTML 102,400바이트 아래, 글자판에는 일정이 있다', () => {
    const long = Array.from({ length: 14 }, (_, d) => ({
      day: d + 1,
      date: `2026-12-${String(d + 1).padStart(2, '0')}`,
      places: Array.from({ length: 8 }, (_, p) => ({ name: `장소 ${d}-${p}`, category: '관광', duration: '1시간', tips: '가'.repeat(200), transport: { mode: 'transit', time: '20분', distance: '3km' } })),
    }));
    for (const lang of LANGS) {
      const { html, text } = buildDefaultConfirmationEmail(BASE, WALLET, long, lang);
      expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(102400);
      expect(text).toContain('장소 13-7');
    }
  });
});

describe('14~16. 지갑·관리 버튼 (진짜 틀 + sendBookingConfirmation)', () => {
  it.each(LANGS)('%s: 지갑 1번 → 안내문 1번 → 관리 라벨 1번 → 꼬리, 자리 표시 0, 순백 0', async (lang) => {
    const content = build('wallet', lang);
    await sendBookingConfirmation('g@x.com', content, '', Buffer.from('pdf'), WALLET, { url: MANAGE, language: lang }, lang);
    const { html, text, subject } = sentAt(0);
    const label = { en: 'Manage booking (cancel)', ko: '예약 관리(취소)', ja: '予約管理（キャンセル）', zh: '管理预订（取消）' }[lang];
    expect(count(html, 'Add to Google Wallet')).toBe(1);
    expect(count(html, `href="${WALLET}"`)).toBe(1);
    expect(count(html, label)).toBe(1);
    expect(html.indexOf(label)).toBeGreaterThan(html.indexOf('Add to Google Wallet'));
    expect(html.indexOf(label)).toBeLessThan(html.indexOf('cocotripkr.com/?utm_source=email'));
    if (lang === 'en') {
      expect(count(html, WALLET_NOTICE_EN)).toBe(1);
      expect(html.indexOf(WALLET_NOTICE_EN)).toBeGreaterThan(html.indexOf('Add to Google Wallet'));
      expect(html.indexOf(label)).toBeGreaterThan(html.indexOf(WALLET_NOTICE_EN));
    }
    expect(html).not.toContain('<!--ct-');
    expect(pureWhiteOrBlack(html)).toEqual([]);
    for (const s of [subject, html, text]) expect(EMOJI.test(s)).toBe(false);
    expect(count(text, `Google Wallet: ${WALLET}`)).toBe(1);
    expect(text).toContain(`${label}: ${MANAGE}`);
  });

  it('관리만 / 둘 다 없음: 버튼 수가 맞고 자리 표시 0', async () => {
    const content = build('default', 'en');
    await sendBookingConfirmation('g@x.com', content, '', null, null, { url: MANAGE, language: 'en' }, 'en');
    await sendBookingConfirmation('g@x.com', content, '', null, null, null, 'en');
    const manageOnly = sentAt(0).html;
    expect(count(manageOnly, 'Manage booking (cancel)')).toBe(1);
    expect(manageOnly).not.toContain('Google Wallet');
    expect(manageOnly).not.toContain('<!--ct-');
    const neither = sentAt(1).html;
    expect(neither).not.toContain('Manage booking');
    expect(neither).not.toContain('Google Wallet');
    expect(neither).not.toContain('<!--ct-');
    expect(neither).toBe(content.html.replace('<!--ct-manage-row-->', ''));
  });

  it('관리 라벨 언어 = manage.language (메일 언어가 아님)', async () => {
    await sendBookingConfirmation('g@x.com', build('default', 'ko'), '', null, null, { url: MANAGE, language: 'ja' }, 'ko');
    expect(sentAt(0).html).toContain('予約管理（キャンセル）');
    expect(sentAt(0).html).not.toContain('예약 관리(취소)');
  });

  it('다시 보내기: 같은 emailContent 객체를 두 번 써도 객체가 안 바뀌고, 두 번째(관리 null)에는 라벨이 없다', async () => {
    const content = build('wallet', 'en');
    const before = JSON.stringify(content);
    await sendBookingConfirmation('form@x.com', content, '', null, WALLET, { url: MANAGE, language: 'en' }, 'en');
    await sendBookingConfirmation('payer@x.com', content, '', null, WALLET, null, 'en');
    expect(JSON.stringify(content)).toBe(before);
    expect(sentAt(0).html).toContain('Manage booking (cancel)');
    expect(sentAt(1).html).not.toContain('Manage booking');
    expect(sentAt(1).html).not.toContain('<!--ct-');
    expect(count(sentAt(1).html, 'Add to Google Wallet')).toBe(1);
  });

  it('자리 표시 없는 HTML + 지갑 + 관리: </body> 앞, 이모지·순백·옛 색 0, 안내문은 버튼 뒤', async () => {
    const plain = { subject: 'Booked', html: '<html><body><p>Hi</p></body></html>', text: 'Hi' };
    await sendBookingConfirmation('g@x.com', plain, '', null, WALLET, { url: MANAGE, language: 'en' }, 'en');
    const { html } = sentAt(0);
    expect(EMOJI.test(html)).toBe(false);
    expect(pureWhiteOrBlack(html)).toEqual([]);
    expect(html.toLowerCase()).not.toContain('#1a1a2e');
    expect(html.toLowerCase()).not.toContain('#c4956a');
    expect(count(html, 'Add to Google Wallet')).toBe(1);
    expect(html.indexOf(WALLET_NOTICE_EN)).toBeGreaterThan(html.indexOf('Add to Google Wallet'));
    expect(html.indexOf('Manage booking (cancel)')).toBeLessThan(html.indexOf('</body>'));
    expect(html.startsWith('<html><body><p>Hi</p>')).toBe(true);
  });
});

describe('17~19. 같은 입력 = 같은 글 / 처리기 / 금액', () => {
  it('같은 예약을 두 번 넣으면 HTML·글자판이 글자까지 같다', () => {
    const a = build('longest', 'ja');
    const b = build('longest', 'ja');
    expect(a.html).toBe(b.html);
    expect(a.text).toBe(b.text);
  });

  it('처리기: AI 메일 함수·_ai-employees 가 없고, 틀을 한 곳에서만 부르고, 스타리아 기본값이 없다', () => {
    // 줄 전체가 주석인 줄은 뺀다(옛 설명 주석이 파일 이름을 적고 있다 — 코드만 잠근다).
    const src = readFileSync(resolve(process.cwd(), 'api/booking-processor.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(src).not.toContain('generateConfirmationEmail');
    expect(src).not.toContain('generateVoucherText');
    expect(src).not.toContain('_ai-employees');
    expect(count(src, 'buildDefaultConfirmationEmail(')).toBe(1);
    expect(src).not.toContain("'스타리아'");
  });

  it.each(LANGS)('%s: 금액 $231.00 USD 가 HTML·글자판에 그대로', (lang) => {
    const { html, text } = build('default', lang);
    expect(html).toContain('$231.00 USD');
    expect(text).toContain('$231.00 USD');
  });
});

describe('HTML 크기', () => {
  it('가장 긴 상태(공항+추가 선택+정산+지갑+관리)를 보낸 HTML 이 20KB 아래', async () => {
    const sizes: Record<string, number> = {};
    for (const lang of LANGS) {
      sizes[`default-${lang}`] = Buffer.byteLength(build('default', lang).html, 'utf8');
      sendMailSpy.mockClear();
      await sendBookingConfirmation('g@x.com', build('longest', lang), '', null, WALLET, { url: MANAGE, language: lang }, lang);
      sizes[`longest-sent-${lang}`] = Buffer.byteLength(sentAt(0).html, 'utf8');
      expect(sizes[`longest-sent-${lang}`]).toBeLessThan(20000);
    }
    process.stdout.write(`[mail-size-bytes] ${JSON.stringify(sizes)}\n`);
  });
});
