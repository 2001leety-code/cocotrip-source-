import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const captured = vi.hoisted(() => ({ html: '' }));

vi.mock('puppeteer-core', () => ({
  default: {
    launch: vi.fn(async () => ({
      newPage: async () => ({
        setContent: async (h: string) => {
          captured.html = h;
        },
        pdf: async () => Buffer.from('%PDF'),
        evaluateHandle: async () => null,
      }),
      close: async () => {},
    })),
  },
}));

vi.mock('@sparticuz/chromium', () => ({
  default: { args: [], executablePath: async () => '/x', headless: true },
}));

import { buildDefaultConfirmationEmail } from '../../api/_send-email.js';
import { generateVoucherPDF } from '../../api/_generate-voucher.js';

const REF = 'SAMPLE-REF-DAY';
const DATE = '2099-01-01';
const PICKUP = 'ICN Terminal One';
const DROPOFF = 'Central Test Hotel';

const baseBooking = {
  bookingRef: REF,
  transactionId: 'TEST-SYNTHETIC',
  product: 'airport_transfer',
  productType: 'airport_transfer',
  tourDate: DATE,
  pickupLocation: PICKUP,
  dropoffLocation: DROPOFF,
  paxCount: 2,
  amountUSD: '111.00',
  amountKRW: 149760,
  memo: '',
  airport: null,
};

const wizard = (t: string) => ({ itineraryData: { wizard: { pickupTime: t } } });

const cases = [
  { name: 'explicit pickupTime wins over wizard', extra: { pickupTime: '00:05', ...wizard('22:33') }, expected: '00:05', stale: ['22:33'] },
  { name: 'wizard pickupTime used when field absent', extra: wizard('23:55'), expected: '23:55', stale: ['00:05', '22:33'] },
  { name: 'empty pickupTime does not revive wizard', extra: { pickupTime: '', ...wizard('22:33') }, expected: '', stale: ['22:33'] },
];

const langs = ['ko', 'en', 'ja', 'zh'];

describe('booking mail / voucher pickup time and fields agree', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    captured.html = '';
    fetchMock = vi.fn(async () => {
      throw new Error('network blocked in test');
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  for (const lang of langs) {
    for (const c of cases) {
      it(`${lang}: ${c.name}`, async () => {
        const booking = { ...baseBooking, ...c.extra };
        const mail = buildDefaultConfirmationEmail(booking, null, null, lang, true);
        await generateVoucherPDF({ ...booking, language: lang });
        const voucher = captured.html;

        expect(voucher.length).toBeGreaterThan(0);
        expect(mail.subject).toContain(REF);

        const outputs = [mail.html, mail.text, voucher];
        for (const out of outputs) {
          expect(out).toContain(REF);
          expect(out).toContain(DATE);
          expect(out).not.toContain('2098-12-31');
          expect(out).not.toContain('2099-01-02');
          expect(out).toContain(PICKUP);
          expect(out).toContain(DROPOFF);
          if (c.expected) expect(out).toContain(c.expected);
          for (const s of c.stale) expect(out).not.toContain(s);
        }

        expect(fetchMock).toHaveBeenCalledTimes(0);
      });
    }
  }
});
