/**
 * 2026-12-11 T1 — booker name/email cleaning at the capture trust boundary (api/_shared/booking-contact.js).
 * Names feed Google Sheets (USER_ENTERED → formulas), Telegram HTML alerts, PDF vouchers and mail greetings;
 * a bad email must fall back to the PayPal address instead of reaching the mailer.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { cleanContactName, cleanContactEmail, joinContactName, cleanPickupText, emptiedPlaceNames } from '../../api/_shared/booking-contact.js';
import { findKeyPaths, PAYMENT_COPY_TRIP_KEYS } from '../../api/_shared/privacy-retention.js';

const ch = (cp: number) => String.fromCharCode(cp);
const RLO = ch(0x202e);
const ZWSP = ch(0x200b);
const LSEP = ch(0x2028);
const BOM = ch(0xfeff);

describe('cleanContactName', () => {
  it('turns newlines/control chars into one space and drops tags, invisible and bidi characters', () => {
    const out = cleanContactName(`  Kim\n<b>Min</b>${RLO}${ZWSP}  ho\t${LSEP}${BOM} `);
    for (const bad of ['<', '>', '\n', '\t', RLO, ZWSP, LSEP, BOM]) expect(out.includes(bad)).toBe(false);
    expect(out).toBe('Kim b Min b ho');
    // Telegram alerts insert the name into HTML unescaped — an ampersand must not reach them.
    expect(cleanContactName('Kim &amp; Lee')).toBe('Kim amp Lee');
  });

  it('strips leading spreadsheet formula characters', () => {
    expect(cleanContactName('=HYPERLINK("x")')).toBe('HYPERLINK x');
    expect(cleanContactName(' +-@= Lee')).toBe('Lee');
    expect(cleanContactName('Anne-Marie')).toBe('Anne-Marie');
  });

  // Fable 꼭 1 (2026-12-12): 이름 칸 = 이름 글자만. 링크·숫자·문장부호·이모지는 메일·알림에 실리지 않는다.
  it('keeps name characters only — no links, digits or punctuation', () => {
    expect(cleanContactName('Kim https://evil.example/pay?id=1')).toBe('Kim https evil example pay id');
    expect(cleanContactName('Lee (call +82 10-1234)')).toBe('Lee call -');
    // 2026-12-12 (Fable 다시 보기 E): 빼는 글자 자리는 빈칸, 줄표 종류는 '-'.
    expect(cleanContactName('KIM/MINHO')).toBe('KIM MINHO');
    expect(cleanContactName('J.R.Smith')).toBe('J R Smith');
    expect(cleanContactName('Anne\u2013Marie')).toBe('Anne-Marie');
    expect(cleanContactName('Anne\u2014Marie')).toBe('Anne-Marie');
    expect(cleanContactName("O'Brien D\u2019Angelo")).toBe("O'Brien D\u2019Angelo");
    expect(cleanContactName('Llu\u00eds Gal\u00b7la')).toBe('Llu\u00eds Gal\u00b7la');
    expect(cleanContactName('\u30b8\u30e7\u30f3\u30fb\u30b9\u30df\u30b9')).toBe('\u30b8\u30e7\u30f3\u30fb\u30b9\u30df\u30b9');
    expect(cleanContactName('Kim 😀')).toBe('Kim');
    expect(cleanContactName("'-Kim")).toBe('Kim');
    expect(cleanContactName('12345')).toBe('');
  });

  it('caps at 60 code points without splitting a non-BMP letter', () => {
    expect(Array.from(cleanContactName('a'.repeat(80)))).toHaveLength(60);
    const out = cleanContactName('a'.repeat(59) + '\u{20000}\u{20000}');
    expect(Array.from(out)).toHaveLength(60);
    expect(out.endsWith('\u{20000}')).toBe(true);
  });

  it('keeps non-Latin names (NFC) and rejects non-strings', () => {
    expect(cleanContactName('김 민호')).toBe('김 민호');
    expect(cleanContactName(`Jose${ch(0x301)}`)).toBe('José');
    for (const v of [undefined, null, 42, {}, ['x']]) expect(cleanContactName(v)).toBe('');
  });
});

describe('cleanContactEmail', () => {
  it('trims and lowercases a valid address', () => {
    expect(cleanContactEmail('  Kim@Example.COM ')).toBe('kim@example.com');
    expect(cleanContactEmail('first.last+tag@sub.example.co.kr')).toBe('first.last+tag@sub.example.co.kr');
  });

  it('returns empty for malformed, injected or oversized input (→ PayPal fallback)', () => {
    for (const v of ['no-at-sign', 'a b@c.com', 'x@y', '<x@y.com>', 'x@y.com\nBcc: z@w.com', 'x@y.com,z@w.com', `${'a'.repeat(250)}@b.co`,
      'a&b@c.com', '=1+2@c.com', '+x@c.com', '-x@c.com', '', undefined, null, 7]) {
      expect(cleanContactEmail(v)).toBe('');
    }
  });

  // Fable 꼭 2 (2026-12-12): 메일 서버(Gmail 553 5.1.3)가 거절하는 꼴은 '' → 확인 메일은 PayPal 주소로 간다.
  it('rejects addresses mail servers refuse (dots, labels, TLD, local length)', () => {
    for (const v of ['john..doe@gmail.com', 'john.@gmail.com', '.john@gmail.com', 'john@gmail..com', 'john@.gmail.com',
      'john@gmail.com.', 'john@-gmail.com', 'john@gmail-.com', 'john@gmail.c', 'john@gmail.c0m', 'jo"hn@gmail.com', "o'brien@gmail.com",
      'kim@한국.kr', `${'a'.repeat(65)}@gmail.com`, 'jo(hn)@gmail.com', 'john@[127.0.0.1]', 'jo:hn@gmail.com', 'john@gmail.com:25']) {
      expect(cleanContactEmail(v)).toBe('');
    }
  });

  it('keeps common valid shapes', () => {
    for (const v of ['john.doe@gmail.com', 'a+b@x.co', 'user_name-1@sub.domain.co.kr', 'x@xn--3e0b707e.xn--3e0b707e', `${'a'.repeat(64)}@gmail.com`, 'n@1.example.org']) {
      expect(cleanContactEmail(v)).toBe(v);
    }
  });
});

describe('joinContactName', () => {
  it('"last first" only when both parts exist (charter order)', () => {
    expect(joinContactName('Doe', 'Jane')).toBe('Doe Jane');
    expect(joinContactName('Doe', '')).toBe('');
    expect(joinContactName('', 'Jane')).toBe('');
  });
});

describe('charter wiring (CharterNewPage → PayPalBookingButton)', () => {
  it('both payment buttons pass the Step 5 booker passport name and email', () => {
    const src = readFileSync(join(process.cwd(), 'src/pages/CharterNewPage.tsx'), 'utf8');
    const blocks = src.split('<PayPalBookingButton').slice(1).map((b) => b.slice(0, b.indexOf('/>')));
    expect(blocks).toHaveLength(2);
    for (const props of blocks) {
      expect(props).toContain('bookerLastName={state.customerLastName');
      expect(props).toContain('bookerFirstName={state.customerFirstName');
      expect(props).toContain('bookerEmail={state.customerEmail');
    }
  });
});

describe('retention of the booker copy inside payment records', () => {
  it('the retention sweep clears booker fields from the capture intent copy, like the phone number', () => {
    const lock = { intent: { body: { tourDate: '2026-10-01', customerPhone: '+82', userEmail: 'account@example.invalid',
      bookerLastName: 'SYNTHLAST', bookerFirstName: 'SYNTHFIRST', bookerEmail: 'booker@example.invalid' } } };
    const paths = findKeyPaths(lock, PAYMENT_COPY_TRIP_KEYS, { under: ['intent', 'body'], maxDepth: 1 }).map((p) => p.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['intent.body.bookerLastName', 'intent.body.bookerFirstName', 'intent.body.bookerEmail', 'intent.body.customerPhone']));
    expect(paths).not.toContain('intent.body.userEmail'); // account email = payment record, unchanged policy
  });
});

// 2026-12-12 (운영자 결정 C "링크·길이 막기"): 픽업 칸 200자, http·www 링크 지움.
describe('cleanPickupText', () => {
  it.each([
    ['Lotte Hotel https://evil.example/pay?id=1', 'Lotte Hotel'],
    ['Lotte Hotelhttps://evil.example', 'Lotte Hotel'],
    ['www.evil.example/pay Lobby', 'Lobby'],
    ['HTTP://EVIL.EXAMPLE Lobby', 'Lobby'],
    ['http:evil.example Lobby', 'Lobby'],
    ['javascript://x Lobby', 'Lobby'],
    ['\uff48\uff54\uff54\uff50\uff53\uff1a\uff0f\uff0f\uff45\uff56\uff49\uff4c\uff0e\uff45\uff58 Lobby', 'Lobby'],
    ['ht\u200btps://evil.example Lobby', 'Lobby'],
    ['ww\u200dw.evil.example Lobby', 'Lobby'],
    ['https://evil.example', ''],
    ['<b>Lobby</b>', 'b Lobby /b'],
    ['=HYPERLINK("x")', 'HYPERLINK("x")'],
    ['+82 Lobby', '82 Lobby'],
    ['- @Lobby', 'Lobby'],
    ['Lotte\nHotel\t 2F', 'Lotte Hotel 2F'],
    ['\uc11c\uc6b8 \uc911\uad6c \uc744\uc9c0\ub85c 30 \ub86f\ub370\ud638\ud154', '\uc11c\uc6b8 \uc911\uad6c \uc744\uc9c0\ub85c 30 \ub86f\ub370\ud638\ud154'],
    ['\u6771\u4eac\u90fd\u65b0\u5bbf\u533a\u897f\u65b0\u5bbf2-7-2', '\u6771\u4eac\u90fd\u65b0\u5bbf\u533a\u897f\u65b0\u5bbf2-7-2'],
    ['Hotel & Spa #1203, 97 Toegye-ro', 'Hotel & Spa #1203, 97 Toegye-ro'],
    ['Cafe\u200d\u0301 Seoul', 'Caf\u00e9 Seoul'], // 숨은 글자 + 결합 부호 — 두 번 돌려도 같음 (Fable 검토)
    ['Lob\ude00by\ud83d 2F', 'Lobby 2F'], // 홀로 든 이모지 반쪽(앞·뒤) — 첫 번째에 지워 두 번째도 같음 (Fable 다시 보기)
  ])('%j -> %j', (input, out) => {
    expect(cleanPickupText(input)).toBe(out);
    expect(cleanPickupText(cleanPickupText(input))).toBe(out);
  });

  it('removing a link or a bracket never glues the sides into a new link', () => {
    expect(cleanPickupText('ww<w.evil.example')).not.toMatch(/www\./i);
    expect(cleanPickupText('htt https://x.example ps://evil.example')).not.toMatch(/:\/\//);
    expect(cleanPickupText('ht<tp://evil.example')).not.toMatch(/:\/\//);
  });

  it('emptiedPlaceNames names only the fields cleaning emptied — never the text (operator decision 4)', () => {
    expect(emptiedPlaceNames('https://evil.example', 'Seoul Station')).toEqual(['\ud53d\uc5c5']);
    expect(emptiedPlaceNames('Lobby https://evil.example', 'www.evil.example')).toEqual(['\ub3c4\ucc29\uc9c0']);
    expect(emptiedPlaceNames('https://a.example', 'http://b.example')).toEqual(['\ud53d\uc5c5', '\ub3c4\ucc29\uc9c0']);
    expect(emptiedPlaceNames('', undefined)).toEqual([]);
    expect(emptiedPlaceNames('  ', 42)).toEqual([]);
  });

  it('sibling paths (hub decision 7): manual payment stores cleaned text, the refund reminder escapes the pickup', () => {
    const manual = readFileSync(join(process.cwd(), 'api/manual-payment-request.js'), 'utf8');
    expect(manual).toContain('pickupLocation: cleanPickupText(pickupLocation), dropoffLocation: cleanPickupText(dropoffLocation),');
    const refund = readFileSync(join(process.cwd(), 'api/_crons/refund-reminder.js'), 'utf8');
    // 2026-12-14 PR 3: 픽업 값은 placeValue(나이트투어 = 집합 장소, 그 밖 = 손님 픽업)로 모은 뒤 escape.
    expect(refund).toContain("const placeValue = meet ? meet.place : (customerPickupLabel(booking.pickupLocation, lang) || '-');");
    expect(refund).toContain('<td>${escapeHtml(placeValue)}</td>');
    expect(refund).not.toContain("<td>${booking.pickupLocation || '-'}</td>");
    expect(refund).not.toContain('<td>${placeValue}</td>');
  });

  it('caps at 200 code points without splitting an emoji, and rejects non-strings', () => {
    const out = cleanPickupText('a'.repeat(199) + '\u{1F600}\u{1F600}');
    expect(Array.from(out)).toHaveLength(200);
    expect(out.endsWith('\u{1F600}')).toBe(true);
    for (const v of [undefined, null, 42, {}, ['x']]) expect(cleanPickupText(v)).toBe('');
  });

  it('cuts a long paste before the link scan — 300,000 characters finish fast, no half emoji left (Fable review must-fix 1)', () => {
    const t = performance.now();
    expect(cleanPickupText('a'.repeat(300000))).toBe('a'.repeat(200));
    expect(performance.now() - t).toBeLessThan(1000);
    // the 2000-unit cut lands inside the emoji: its front half must not survive once the link is gone
    expect(cleanPickupText('https://evil.example/' + 'a'.repeat(1977) + ' \u{1F600}')).toBe('');
    // the second cut (4000 after NFKC: each \u2167 becomes "VIII") also lands inside the emoji
    expect(cleanPickupText('https://x/' + '\u2167'.repeat(997) + ' \u{1F600}')).toBe('');
  });
});
