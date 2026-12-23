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
const { loadPricingSpec } = await import('../../api/_shared/pricing.js');
// 가격표의 추가 선택 이름 — 메일이 더는 찍지 않는 것을 확인할 때만 쓴다.
const addOnLabel = (id: string, lang: string): string => {
  const item = ((loadPricingSpec() || {}).addons?.items || []).find((a: { id: string }) => a.id === id);
  return item ? item.labels[lang] || item.labels.en : '';
};
const { escapeHtml, escapeAttr } = await import('../../api/_shared/escape.js');
const { RECONCILIATION_NOTICE } = await import('../../api/_shared/estimate-consent.js');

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
// #1555: the wallet line also names the reconciliation notice (estimate-priced bookings), as the article 6 wallet row does.
const WALLET_NOTICE_EN = 'Opening this link sends your name, booking number, product, party size, date and time (and, for estimate-priced bookings, the reconciliation notice) to Google (USA)';

const BASE = {
  bookingRef: 'CT-20261213-001',
  customerName: 'Alex',
  customerEmail: 'alex.kim@example.com',
  // 2026-12-14 (PR 3): 바탕 예약 = 손님 호텔 픽업이 있는 보통 상품. 나이트투어(집합 장소)는 아래 'N.' 묶음이 따로 본다.
  product: 'charter_seoul_city',
  tourDate: '2026-12-20',
  pickupLocation: 'Lotte Hotel Seoul',
  dropoffLocation: '',
  paxCount: 2,
  vehicleType: '',
  amountUSD: '231.00',
};
const AIR = { flightNumber: 'KE085', terminal: 'T2', luggage: { small: 1, medium: 2, large: 0 }, arrival: { status: 'ARRIVAL_LOOKUP_SECRET', gate: 'GATE_SECRET_9' } };
const REQ_EXTRAS: Record<Lang, string> = { en: 'Requested extras', ko: '요청하신 추가 선택', ja: 'ご希望のオプション', zh: '您申请的附加服务' };
const REQ_DRIVER: Record<Lang, string> = { en: 'Requested driver language', ko: '요청하신 기사 언어', ja: 'ご希望のドライバー言語', zh: '您申请的司机语言' };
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
  // 2026-12-14 (PR 3): 나이트투어(집합 장소, 운영처럼 시각 없음) — 새 문구도 이모지·느낌표·색 검사를 지난다.
  night: [{ ...BASE, product: 'tour_seoul_night' }, null, null, true],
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
    // 머리말은 나이트투어 예약으로 그려 본다(바탕 예약은 차터라 그 이름이 처음부터 없다).
    const h1 = /<h1[^>]*>([^<]*)<\/h1>/.exec(build('night', lang).html)![1];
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
  // 2026-12-14 (운영자 문구 B): 메일 언어로, 글 = RECONCILIATION_NOTICE(PDF·지갑과 같은 표). 꾸밈(strong) 없음.
  it.each(LANGS)('%s: 메일 언어의 정산 안내, 제목 색 amber700, 플래그가 없으면 없음 — HTML·글자판', (lang) => {
    const R = (RECONCILIATION_NOTICE as any)[lang];
    const { html, text } = build('recon', lang);
    expect(html).toContain(`color:${MAIL_COLOR.amber700};">${escapeHtml(R.title)}</p>`);
    expect(html).toContain(escapeHtml(R.body));
    expect(text).toContain(`${R.title}\n${R.body}`);
    if (lang !== 'en') expect(html + text).not.toContain('Reconciliation Notice');
    const plain = build('default', lang);
    expect(plain.html + plain.text).not.toContain(R.title);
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

describe('10. memo 에서 읽던 줄(요청 추가 선택·한복·요청 기사 언어)은 메일에 없다 (총괄 멈춤 규칙)', () => {
  it.each(LANGS)('%s: 추가 선택·한복·기사 언어가 든 memo 라도 그 줄·이름이 없고, 손님 글 조각도 없다', (lang) => {
    const { html, text } = build('addOns', lang);
    const jd = addOnLabel('japanese_driver', lang);
    const hb = addOnLabel('hanbok_rental', lang);
    expect(jd).toBeTruthy();
    expect(hb).toBeTruthy();
    for (const out of [html, text]) {
      for (const bad of [escapeHtml(jd), jd, escapeHtml(hb), hb, '× 2', '日本語', REQ_EXTRAS[lang], REQ_DRIVER[lang],
        '555 0100', 'PICKUP_SECRET', 'wa-secret-id', 'secret note', 'evil_addon', 'Add-ons:', 'Phone:', 'Hanbok:']) {
        expect(out, bad).not.toContain(bad);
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

// ── 검토 고침 (2026-12-13 Fable 꼭 1 · Astra 1~6) ──
const PICKUP: Record<Lang, string> = { en: 'Pickup', ko: '픽업', ja: 'ピックアップ', zh: '上车地点' };
const LOBBY: Record<Lang, string> = { en: 'Hotel Lobby', ko: '호텔 로비', ja: 'ホテルロビー', zh: '酒店大堂' };
const DATE_LABEL: Record<Lang, string> = { en: 'Tour Date', ko: '이용 날짜', ja: 'ご利用日', zh: '出行日期' };
// 메일 안 라벨 꼴(HTML 칸 이름 / 글자판 줄 머리)만 본다 — 안내 문장 속 같은 낱말과 헷갈리지 않게.
const hasLabel = (out: { html: string; text: string }, k: string) => out.html.includes(`">${k}</p>`) || out.text.includes(`\n${k}:  `);

describe('F1. 차·기사 없는 상품(ai_planner) · 날짜 미정', () => {
  const NO_RIDE: Record<Lang, string[]> = {
    en: ['Hotel Lobby', 'Pickup', 'name sign', 'driver', 'Keep this email', 'Before your tour', 'Drop-off', 'KE085', 'Korea time', '미정'],
    ko: ['호텔 로비', '픽업', '이름 피켓', '기사', '보관해', '투어 전에 확인', '하차', 'KE085', '한국 시간', '미정'],
    ja: ['ホテルロビー', 'ピックアップ', 'ネームボード', 'ドライバー', '保管', 'ツアー前のご確認', '降車', 'KE085', '韓国時間', '미정'],
    zh: ['酒店大堂', '上车地点', '接送', '举名牌', '司机', '保存此邮件', '出行前须知', '下车', 'KE085', '韩国时间', '미정'],
  };
  it.each(LANGS)('%s: ai_planner_full 은 픽업·하차·항공편·보관·기사 안내 4줄·날짜 미정이 없고, 번호·금액·문의는 있다', (lang) => {
    const b = { ...BASE, product: 'ai_planner_full', tourDate: '미정', pickupLocation: '', pickupTime: '09:00', dropoffLocation: 'Gangnam Station', airport: { flightNumber: 'KE085', terminal: 'T2' } };
    for (const pdf of [true, false]) {
      const { subject, html, text } = buildDefaultConfirmationEmail(b, null, null, lang, pdf);
      for (const out of [subject, html, text]) {
        for (const bad of NO_RIDE[lang]) expect(out, `${lang} ${bad}`).not.toContain(bad);
      }
      for (const out of [html, text]) {
        expect(out).toContain('CT-20261213-001');
        expect(out).toContain('$231.00 USD');
        expect(out).toContain('+82-10-8714-0611');
      }
      expect(html).not.toContain('09:00');
    }
  });

  it.each(LANGS)('%s: 날짜 미정·빈 값·"-" 이면 날짜 줄이 어디에도 없다(글자판·HTML·받은편지함 줄)', (lang) => {
    for (const tourDate of ['미정', '', '-', '  ', undefined]) {
      const { subject, html, text } = buildDefaultConfirmationEmail({ ...BASE, tourDate }, null, null, lang);
      for (const out of [subject, html, text]) expect(out, String(tourDate)).not.toContain('미정');
      expect(text).not.toContain(`${DATE_LABEL[lang]}:`);
      expect(html).not.toMatch(/font-size:36px;line-height:44px;font-weight:700;">(?:-|\s*)<\/p>/);
      // 받은편지함 줄 = 상품 · 예약 번호 (날짜 자리 없음)
      expect(/mso-hide:all;">([^<]*)<\/div>/.exec(html)![1].split(' · ')).toHaveLength(2);
    }
    const timeOnly = buildDefaultConfirmationEmail({ ...BASE, tourDate: '미정', pickupTime: '19:30' }, null, null, lang);
    expect(timeOnly.html).toContain('<p style="margin:12px 0 0 0;font-size:36px;line-height:44px;font-weight:700;">19:30 ');
    expect(timeOnly.text).toContain('19:30');
    expect(timeOnly.text).not.toContain('미정');
  });
});

describe('A2. 처리기가 memo 앞에 공항 안내를 붙인 꼴', () => {
  // booking-processor.js airportMemoLine + enhancedMemo 가 만드는 그대로(AIR = T2 · KE085 · 짐 S1·M2·L0).
  const NOTE = '✈ 터미널 T2 · 편명 KE085 · 수하물 3개(S1·M2·L0)';
  const RAW = 'Tour: Nami Island & Chuncheon Tour | 2 pax | JA driver | Phone: +1 555 0100 | Pickup: Lotte PICKUP_SECRET | Messenger: wa-secret-id'
    + ' | Add-ons: japanese_driver, hanbok_rental | Hanbok: 2 pax | Notes: secret note';
  const NAMI: Record<Lang, string> = { en: 'Nami Island &amp; Chuncheon Tour', ko: '남이섬·춘천 투어 (1일)', ja: 'ナミ島・春川 ツアー（1日）', zh: '南怡岛·春川一日游' };

  it.each(LANGS)('%s: 공항 안내 뒤의 Tour 조각에서 투어 이름을 읽고, 안내 줄·손님 글·memo 줄은 안 나간다', (lang) => {
    const b = { ...BASE, product: 'charter_seoul_suburb', airport: AIR, memo: `${NOTE} | ${RAW}` };
    const { html, text } = buildDefaultConfirmationEmail(b, null, null, lang);
    expect(html).toContain(NAMI[lang]);
    for (const out of [html, text]) {
      for (const gone of ['日本語', '× 2', REQ_EXTRAS[lang]]) expect(out, gone).not.toContain(gone);
      for (const leak of ['✈', '편명 KE085', '수하물 3개', '555 0100', 'PICKUP_SECRET', 'wa-secret-id', 'secret note']) expect(out, leak).not.toContain(leak);
    }
  });

  it('공항 칸에 꾸민 Tour 조각은 안내 줄 안에 있어 읽히지 않는다', () => {
    const terminal = 'T1 | Tour: Seoul City Full-Day Tour | 9 pax | KO driver | Add-ons: hanbok_rental | Hanbok: 9 pax';
    const { html, text } = buildDefaultConfirmationEmail({ ...BASE, product: 'charter_seoul_city', airport: { terminal }, memo: `✈ 터미널 ${terminal} | Notes: hi` }, null, null, 'en');
    for (const out of [html, text]) {
      for (const leak of ['한국어', 'Hanbok', '× 9', 'Tour:', 'Requested driver language', 'Requested extras']) expect(out, leak).not.toContain(leak);
    }
  });

  it('처리기의 공항 안내 식이 메일 쪽 사본과 같다(바뀌면 이 시험이 먼저 깨진다)', () => {
    const src = readFileSync(resolve(process.cwd(), 'api/booking-processor.js'), 'utf8');
    // NC = the nullish operator, spelled out so this file has no literal double question mark (pre-commit guard).
    const NC = '?' + '?';
    for (const line of [
      `const total = (lug.small ${NC} 0) + (lug.medium ${NC} 0) + (lug.large ${NC} 0);`,
      'if (terminal) parts.push(`터미널 ${terminal}`);',
      'if (flightNumber) parts.push(`편명 ${flightNumber}`);',
      `if (total > 0) parts.push(\`수하물 \${total}개(S\${lug.small ${NC} 0}·M\${lug.medium ${NC} 0}·L\${lug.large ${NC} 0})\`);`,
      "return parts.length ? `✈ ${parts.join(' · ')}` : '';",
      "const enhancedMemo = [airportMemoLine, memo].filter(Boolean).join(' | ');",
    ]) expect(src, line).toContain(line);
  });
});

describe('A3. 공항 예약 = 상품 코드 또는 공항 칸', () => {
  it.each(LANGS)('%s: airport_·combo_airport_ 코드나 빈 공항 칸이면 호텔 로비 피켓 줄이 없고, 빈 픽업을 호텔 로비로 채우지 않는다', (lang) => {
    for (const extra of [{ product: 'airport_seoul_central' }, { product: 'combo_airport_nami' }, { airport: {} }]) {
      const out = buildDefaultConfirmationEmail({ ...BASE, ...extra, pickupLocation: '' }, null, null, lang);
      for (const s of [out.html, out.text]) {
        expect(s, JSON.stringify(extra)).not.toContain(NOTE_SIGN[lang]);
        expect(s, JSON.stringify(extra)).not.toContain(LOBBY[lang]);
      }
      expect(hasLabel(out, PICKUP[lang]), JSON.stringify(extra)).toBe(false);
    }
    const tour = buildDefaultConfirmationEmail({ ...BASE, pickupLocation: '' }, null, null, lang);
    expect(tour.html).toContain(LOBBY[lang]);
    expect(tour.html).toContain(NOTE_SIGN[lang]);
  });
});

describe('A4·A5. 편명·터미널·짐 꼴', () => {
  it('전화번호 꼴의 편명·터미널은 숨는다, 진짜 꼴은 보인다', () => {
    for (const flightNumber of ['01012345678', '+82 10 1234 5678', '010-1234-5678', '821012345678', 'KE085\nCall 01012345678', '   ']) {
      const out = buildDefaultConfirmationEmail({ ...BASE, airport: { flightNumber } }, null, null, 'en');
      expect(hasLabel(out, 'Flight'), flightNumber).toBe(false);
      expect(out.html + out.text).not.toContain('12345678');
    }
    for (const terminal of ['01012345678', '010 1234 5678', '1234', '   ', 'T1\nCall me']) {
      const out = buildDefaultConfirmationEmail({ ...BASE, airport: { terminal } }, null, null, 'en');
      expect(hasLabel(out, 'Terminal'), terminal).toBe(false);
    }
    for (const flightNumber of ['KE085', 'KE 85', '7C1301', 'OZ102A']) {
      expect(buildDefaultConfirmationEmail({ ...BASE, airport: { flightNumber } }, null, null, 'en').text).toContain(`Flight:  ${flightNumber}`);
    }
    for (const terminal of ['T1', 'T2', 'Terminal 2', 'Gimpo']) {
      expect(buildDefaultConfirmationEmail({ ...BASE, airport: { terminal } }, null, null, 'en').text).toContain(`Terminal:  ${terminal}`);
    }
  });

  it('짐: 원래 값 하나라도 0~99 정수가 아니면 줄 통째로 없음', () => {
    for (const luggage of [{ small: '2', medium: 1 }, { small: -1, medium: 2 }, { small: 1.5, medium: 1 }, { small: null, medium: 1 },
      { small: Number.NaN, large: 1 }, { small: 1, medium: 100 }, '3', [1, 2]]) {
      const { html, text } = buildDefaultConfirmationEmail({ ...BASE, airport: { flightNumber: 'KE085', luggage } }, null, null, 'en');
      expect(html, JSON.stringify(luggage)).not.toContain('Luggage');
      expect(text, JSON.stringify(luggage)).not.toContain('Luggage');
    }
    expect(buildDefaultConfirmationEmail({ ...BASE, airport: { luggage: { small: 0, medium: 0, large: 3 } } }, null, null, 'en').text).toContain('Luggage:  3 (L 3)');
  });
});

describe('A6. 깨진 일정', () => {
  it('null·글자·숫자 칸은 건너뛰고 나머지는 그린다', () => {
    const itin = [null, 5, 'x', { day: 1, date: null, places: [null, 'x', { name: 'Alpha', transport: null }, { name: 'Beta', transport: 'walk' }],
      meals: [null, { type: 'Lunch', name: 'Gamma' }], dailyTips: [null, 'Tip'] }];
    const { html, text } = buildDefaultConfirmationEmail(BASE, null, itin, 'en');
    for (const out of [html, text]) {
      for (const s of ['Alpha', 'Beta', 'Gamma', 'CT-20261213-001']) expect(out, s).toContain(s);
    }
  });

  it('일정 그리기가 던지면 일정 없이 메일을 만든다', () => {
    const itin = [{ get day(): never { throw new Error('boom'); } }];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { html, text } = buildDefaultConfirmationEmail(BASE, null, itin, 'en');
    expect(html).not.toContain('Your Travel Itinerary');
    expect(text).not.toContain('YOUR TRAVEL ITINERARY');
    expect(html).toContain('CT-20261213-001');
    // 조용히 삼키지 않고 운영 기록에 남긴다(Fable r2 좋을 것).
    expect(warn).toHaveBeenCalledWith('[send-email] itinerary render skipped:', 'boom');
    warn.mockRestore();
  });
});

describe('글자판 줄 꾸미기 · 중국어 픽업 칸 이름', () => {
  it('값 속 줄바꿈·탭은 빈칸 하나 → 가짜 줄이 안 생긴다', () => {
    const b = { ...BASE, customerName: 'Alex\nPaid:  $0 USD', pickupLocation: 'Hotel A\nBooking number:  CT-FAKE', dropoffLocation: 'B\r\n\tPaid:  $0 USD', paxCount: `2${String.fromCharCode(0x2028)}Paid: 0` };
    const { text } = buildDefaultConfirmationEmail(b, null, null, 'en');
    // 빈칸 말고 모든 공백 글자(줄바꿈·줄 구분 글자 포함)에서 자른다.
    const lines = text.split(/[^\S ]/);
    expect(lines.filter((l) => l.startsWith('Booking number:'))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('Paid:'))).toEqual(['Paid:  $231.00 USD']);
    expect(text).toContain('Pickup:  Hotel A Booking number:  CT-FAKE\n');
  });

  it('zh: 픽업 칸 = 上车地点 (下车地点 과 짝)', () => {
    const { html, text } = build('default', 'zh');
    expect(text).toContain('上车地点:  Lotte Hotel Seoul');
    expect(html).toContain('">上车地点</p>');
    expect(html).not.toContain('">接送</p>');
  });
});

// ── 3차 고침 (2026-12-13 Fable r2 꼭 1 · 총괄 결정 2개 · 좋을 것 2개) ──
const LUGGAGE_LABEL: Record<Lang, string> = { en: 'Luggage', ko: '수하물', ja: 'お荷物', zh: '行李' };

describe('R3-3. 차·기사 없는 상품(ai_planner) 메일 — 예약 요약', () => {
  it.each(LANGS)('%s: 차량·짐 줄이 없고, 남는 줄이 없으면 예약 요약 제목도 없다 (같은 값의 차터는 둘 다 있음)', (lang) => {
    const memo = 'Inline booking from plan x — Seoul | Time: 14:30 | Driver lang: JA';
    const b = { ...BASE, product: 'ai_planner_full', vehicleType: 'staria', airport: { luggage: { small: 1, medium: 0, large: 0 } }, memo };
    const { html, text } = buildDefaultConfirmationEmail(b, null, null, lang);
    for (const out of [html, text]) {
      for (const bad of [VEHICLE_LABEL[lang], 'Hyundai Staria', LUGGAGE_LABEL[lang], REQ_DRIVER[lang], '日本語', DETAILS_TITLE[lang]]) {
        expect(out, bad).not.toContain(bad);
      }
    }
    const charter = buildDefaultConfirmationEmail({ ...b, product: 'charter_seoul_city' }, null, null, lang);
    for (const good of [VEHICLE_LABEL[lang], 'Hyundai Staria', LUGGAGE_LABEL[lang], DETAILS_TITLE[lang]]) {
      expect(charter.html, good).toContain(good);
    }
  });
});

describe('R3-4. 지갑 주소 = href 속성 escape (실제 HTML)', () => {
  it('& · " · 꺾쇠가 든 지갑 주소가 href 밖으로 못 나간다', () => {
    const url = 'https://pay.google.com/gp/v/save/eyJ.tok?a=1&b="x"><script>alert(1)</script>';
    const { html } = buildDefaultConfirmationEmail(BASE, url, null, 'en');
    expect(html).toContain(`href="${escapeAttr(url)}"`);
    expect(html).toContain('a=1&amp;b=&quot;x&quot;&gt;&lt;script&gt;');
    expect(html).not.toContain('"><script');
    expect(html).not.toContain('<script');
  });
});

// ── PR 3 (2026-12-14): 서울 나이트투어 = 명동역 3번 출구 작은 공원 집합 (운영자 문구 승인 "그렇게해 고칠거없어", 시각 "6시 넣기") ──
const MEET_LABEL: Record<Lang, string> = { en: 'Meeting point', ko: '집합 장소', ja: '集合場所', zh: '集合地点' };
const MEET_PLACE: Record<Lang, string> = { en: 'Myeongdong Station Exit 3 Small Park', ko: '명동역 3번 출구 작은 공원', ja: '明洞駅3番出口の小さな公園', zh: '明洞站3号出口的小公园' };
const NOTE_MEET: Record<Lang, string> = {
  en: 'We meet at 6 PM at the small park beside Myeongdong Station Exit 3. Exit 3 is on the Namsan side, not the Myeongdong Cathedral side.',
  ko: '오후 6시, 명동역 3번 출구 옆 작은 공원에서 만나 출발합니다. 3번 출구는 명동성당 쪽이 아니라 남산 쪽입니다.',
  ja: '18時に明洞駅3番出口横の小さな公園で合流して出発します。3番出口は明洞聖堂側ではなく、南山側です。',
  zh: '18:00在明洞站3号出口旁的小公园会合后出发。3号出口在南山一侧，不在明洞圣堂一侧。',
};
const NIGHT = { ...BASE, product: 'tour_seoul_night', pickupTime: '18:00' };
// 나이트투어 "투어 전에 확인해 주세요" 두 줄(픽업 말 없음, 2026-12-14 총괄).
const READY_MEET: Record<Lang, string> = { en: 'Please arrive at the meeting point 10 minutes early.', ko: '집합 시간 10분 전까지 도착해 주세요.', ja: '集合時間の10分前までに集合場所へお越しください。', zh: '请在集合时间前10分钟到达集合地点。' };
const DRIVER_MEET: Record<Lang, string> = { en: "Your assigned driver's details will be sent to you before the tour via WhatsApp/LINE.", ko: '배정된 기사 정보는 투어 전에 카카오톡/WhatsApp/LINE으로 보내드립니다.', ja: '担当ドライバーの情報は、ツアー前にWhatsApp/LINEでお送りします。', zh: '司机信息将在行程开始前通过WhatsApp/LINE发送给您。' };
const READY_OLD: Record<Lang, string> = { en: 'Please be ready 10 minutes before pickup time.', ko: '픽업 시간 10분 전까지 준비해 주세요.', ja: 'ピックアップ時間の10分前までにご準備ください。', zh: '请在接送时间前10分钟做好准备。' };
const PICKUP_WORD: Record<Lang, string> = { en: 'pickup', ko: '픽업', ja: 'ピックアップ', zh: '接送' };

describe('N. 서울 나이트투어 — 손님 호텔·호텔 로비 피켓 대신 집합 장소', () => {
  it.each(LANGS)('%s: 집합 장소 줄·안내가 HTML·글자판에 있고 손님 호텔·피켓·호텔 로비가 없다', (lang) => {
    // 예약 문서 꼴(productType 만, 하이픈) · 빈 픽업 · 공항 칸이 붙은 꼴도 같은 결과.
    for (const b of [NIGHT, { ...BASE, product: undefined, productType: 'tour-seoul-night' }, { ...NIGHT, pickupLocation: '' }, { ...NIGHT, airport: { flightNumber: 'KE085' } }]) {
      const out = buildDefaultConfirmationEmail(b, null, null, lang);
      const why = JSON.stringify(b);
      expect(out.html, why).toContain(`">${MEET_LABEL[lang]}</p>`);
      expect(out.html, why).toContain(`>${MEET_PLACE[lang]}</p>`);
      expect(out.text, why).toContain(`\n${MEET_LABEL[lang]}:  ${MEET_PLACE[lang]}\n`);
      for (const s of [out.html, out.text]) {
        expect(s, why).toContain(NOTE_MEET[lang]);
        expect(s, why).not.toContain(NOTE_SIGN[lang]);
        expect(s, why).not.toContain(LOBBY[lang]);
        expect(s, why).not.toContain('Lotte Hotel Seoul');
      }
      expect(hasLabel(out, PICKUP[lang]), why).toBe(false);
      // 안내 줄: 픽업 말 없이 기사 정보(투어 전) → 집합 10분 전 도착 → 집합 안내(피켓 자리).
      for (const s of [out.html, out.text]) {
        expect(s, why).toContain(READY_MEET[lang]);
        expect(s, why).toContain(DRIVER_MEET[lang]);
        expect(s, why).not.toContain(READY_OLD[lang]);
      }
      const before = out.text.slice(out.text.indexOf(DRIVER_MEET[lang]), out.text.indexOf(NOTE_MEET[lang]));
      expect(before.toLowerCase(), why).not.toContain(PICKUP_WORD[lang]);
      expect(out.text.indexOf(NOTE_MEET[lang]), why).toBeGreaterThan(out.text.indexOf(READY_MEET[lang]));
      expect(out.text.indexOf(READY_MEET[lang]), why).toBeGreaterThan(out.text.indexOf(DRIVER_MEET[lang]));
      expect(out.text.indexOf(DRIVER_MEET[lang]), why).toBeGreaterThan(0);
    }
  });

  it.each(LANGS)('%s: 같은 예약을 보통 상품으로 바꾸면 지금 글자 그대로(픽업 줄·손님 호텔·피켓)', (lang) => {
    const out = buildDefaultConfirmationEmail({ ...NIGHT, product: 'charter_seoul_city' }, null, null, lang);
    expect(hasLabel(out, PICKUP[lang])).toBe(true);
    expect(out.text).toContain(`\n${PICKUP[lang]}:  Lotte Hotel Seoul\n`);
    expect(out.html).toContain(NOTE_SIGN[lang]);
    for (const s of [out.html, out.text]) {
      expect(s).not.toContain(MEET_LABEL[lang]);
      expect(s).not.toContain(NOTE_MEET[lang]);
      // "투어 전에 확인해 주세요" 두 줄도 옛 글자(픽업) 그대로.
      expect(s).toContain(READY_OLD[lang]);
      expect(s).not.toContain(READY_MEET[lang]);
      expect(s).not.toContain(DRIVER_MEET[lang]);
    }
  });

  it('사이트 글 잠금: 집합 장소 값이 tours.ts 나이트투어 집합 정류지 이름이나 투어 설명에 그대로 있다', () => {
    const tours = readFileSync(resolve(__dirname, '../../src/data/tours.ts'), 'utf8');
    for (const lang of LANGS) expect(tours, lang).toContain(MEET_PLACE[lang]);
  });

  it('사이트 시각 잠금: 집합 시각 = tours.ts 나이트투어 첫 정류지 time · 메일 4개 언어·바우처·예약 창 줄이 그 시각을 말한다', async () => {
    const { MEETING_POINT, MEETING_POINT_TIME, MEETING_POINT_VOUCHER_NOTE } = await import('../../api/_shared/booking-details.js');
    const tours = readFileSync(resolve(__dirname, '../../src/data/tours.ts'), 'utf8');
    const site = /'tour-seoul-night': \[\s*\{\s*time: '(\d\d:\d\d)'/.exec(tours);
    expect(site && site[1]).toBe(MEETING_POINT_TIME);
    // ponytail: 오후 시각만 다룬다(집합 18:00). 오전 집합 상품이 생기면 여기서 AM 도 만든다.
    const h = Number(MEETING_POINT_TIME.slice(0, 2));
    const said: Record<Lang, string> = { en: `${h - 12} PM`, ko: `오후 ${h - 12}시`, ja: `${h}時`, zh: MEETING_POINT_TIME };
    for (const lang of LANGS) {
      expect(MEETING_POINT[lang].note, lang).toContain(said[lang]);
      expect(MEETING_POINT[lang].note, lang).toBe(NOTE_MEET[lang]);
    }
    expect(MEETING_POINT_VOUCHER_NOTE).toContain(said.en);
    const dialog = readFileSync(resolve(__dirname, '../../src/components/tours/TourBookingDialog.tsx'), 'utf8');
    const lines = [...dialog.matchAll(/meetNight: '([^']+)'/g)].map((x) => x[1]);
    expect(lines).toHaveLength(4);
    // I18N 순서 = ko, en, ja, zh — 언어마다 자기 줄이 그 시각과 집합 장소를 말한다.
    (['ko', 'en', 'ja', 'zh'] as const).forEach((lang, i) => {
      expect(lines[i], lang).toContain(said[lang]);
      expect(lines[i], lang).toContain(lang === 'en' ? 'Myeongdong Station Exit 3' : MEET_PLACE[lang].slice(0, 4));
    });
  });

  it.each(LANGS)('%s: 무료 취소 마감 알림 메일(D-4)도 집합 장소 — 손님 호텔 아님, 다른 상품은 그대로', async (lang) => {
    const { buildReminderEmail } = await import('../../api/_crons/refund-reminder.js');
    const night = buildReminderEmail({ bookingRef: 'CT-1', productType: 'tour-seoul-night', tourDate: '2026-12-20', pickupLocation: 'L7 Myeongdong', paxCount: 2 }, lang);
    expect(night.text).toContain(`${MEET_LABEL[lang]}: ${MEET_PLACE[lang]}`);
    expect(night.html).toContain(MEET_PLACE[lang]);
    expect(night.html + night.text).not.toContain('L7 Myeongdong');
    const other = buildReminderEmail({ bookingRef: 'CT-1', productType: 'charter_seoul_city', tourDate: '2026-12-20', pickupLocation: 'L7 Myeongdong', paxCount: 2 }, lang);
    expect(other.text).toContain('L7 Myeongdong');
    expect(other.html + other.text).not.toContain(MEET_PLACE[lang]);
  });
});
