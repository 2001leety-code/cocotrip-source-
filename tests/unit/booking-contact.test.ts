/**
 * 2026-12-11 T1 — booker name/email cleaning at the capture trust boundary (api/_shared/booking-contact.js).
 * Names feed Google Sheets (USER_ENTERED → formulas), Telegram HTML alerts, PDF vouchers and mail greetings;
 * a bad email must fall back to the PayPal address instead of reaching the mailer.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { cleanContactName, cleanContactEmail, joinContactName } from '../../api/_shared/booking-contact.js';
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
    expect(out).toBe('Kim bMin/b ho');
    // Telegram alerts insert the name into HTML unescaped — an ampersand must not reach them.
    expect(cleanContactName('Kim &amp; Lee')).toBe('Kim amp; Lee');
  });

  it('strips leading spreadsheet formula characters', () => {
    expect(cleanContactName('=HYPERLINK("x")')).toBe('HYPERLINK("x")');
    expect(cleanContactName(' +-@= Lee')).toBe('Lee');
    expect(cleanContactName('Anne-Marie')).toBe('Anne-Marie');
  });

  it('caps at 60 code points without splitting an emoji', () => {
    expect(Array.from(cleanContactName('a'.repeat(80)))).toHaveLength(60);
    const out = cleanContactName('a'.repeat(59) + '😀😀');
    expect(Array.from(out)).toHaveLength(60);
    expect(out.endsWith('😀')).toBe(true);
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
