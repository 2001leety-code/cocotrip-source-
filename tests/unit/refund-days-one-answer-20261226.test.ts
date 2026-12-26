/**
 * "When does my refund arrive?" has one answer (2026-12-26): src/lib/refundDays.js.
 * Before, the refund mail said 2 to 5 business days while the site, the chat and the cancel mail said 7 to 10.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { REFUND_DAYS } from '../../src/lib/refundDays.js';
import { buildManualPaymentEmail } from '../../api/_shared/manual-payment-emails.js';
import { cancelEmailHtml } from '../../api/_booking-templates.js';
import { loadChatEntries } from '../../api/_shared/support-chat.js';
import { NOTES } from '../../src/components/tours/refundPolicyData';
import { getWizardI18n } from '../../src/components/charter/wizard-i18n';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const { min, max } = REFUND_DAYS;
const RANGE = new RegExp(`(?<!\\d)${min}\\s?(?:-|~|〜|～|至|to)\\s?${max}\\s?(?:영업일|business days|営業日|个工作日)`);

describe('환불이 들어오는 날은 어디서나 같다', () => {
  it('값은 7~10영업일이다', () => {
    expect(REFUND_DAYS).toEqual({ min: 7, max: 10 });
  });

  it.each(LANGS)('환불 완료 메일 %s', (language) => {
    const booking = { bookingRef: 'CT-20261226-TEST', refundedKRW: 100000, language, customerEmail: 'guest@example.com' };
    const mail = buildManualPaymentEmail('refunded', booking);
    expect(mail.html).toMatch(RANGE);
    expect(mail.text).toMatch(RANGE);
    expect(mail.html).not.toMatch(/2\s?[-〜~]\s?5/);
  });

  it.each(LANGS)('투어 화면의 환불 안내와 취소 확인 창 %s', (lang) => {
    expect(NOTES[lang].filter((line) => RANGE.test(line))).toHaveLength(1);
    expect(getWizardI18n(lang).mbCancelConfirm(100, '350,000')).toMatch(RANGE);
    expect(getWizardI18n(lang).mbCancelConfirm(100, '350,000')).not.toMatch(/[{}]/);
  });

  it('취소 메일과 챗봇', () => {
    for (const lang of ['ko', 'en']) {
      expect(cancelEmailHtml({ bookingRef: 'CT-1', productType: 'x', tourDate: '2027-01-02', paxCount: 2, refundUSD: 10, refundPercent: 100, lang })).toMatch(RANGE);
    }
    const answer = loadChatEntries().find((entry: { id: string }) => entry.id === 'CXL-3') as unknown as Record<string, string>;
    for (const lang of LANGS) expect(answer[lang]).toMatch(RANGE);
  });
});

describe('새로 손으로 적으면 막는다', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
  // "7~10영업일", "2-5 business days" 처럼 숫자 둘로 적은 영업일. "1영업일 안에"(정산, 견적 답장) 같은 하루 약속은 다른 이야기다.
  const TYPED = /\d+\s?(?:-|~|〜|～|–|至|to)\s?\d+\s?(?:일|days|日|天)?\s?(?:영업일|business days|working days|営業日|个工作日)|(?:영업일 기준|営業日で)\s?\d+/;

  it('src 와 api 에 영업일 범위를 숫자로 적은 곳이 없다', () => {
    const hits = ['src', 'api'].flatMap((dir) => walk(path.resolve(dir)))
      .filter((file) => /\.(ts|tsx|js|json)$/.test(file))
      .filter((file) => TYPED.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(process.cwd(), file).replace(/\\/g, '/'));
    expect(hits).toEqual([]);
  });
});
