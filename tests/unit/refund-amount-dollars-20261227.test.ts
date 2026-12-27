/** 달러로 낸 손님께는 돌아가는 달러를 먼저 보인다. 달러를 모르면 지어내지 않고 원화만 적는다 (2026-12-27 시험 결제에서 나온 것). */
import { describe, expect, it } from 'vitest';
import { refundAmountText } from '../../src/lib/refundAmount.js';
import { buildManualPaymentEmail } from '../../api/_shared/manual-payment-emails.js';
import { paidUSDShown, refundShownUSD } from '../../api/_shared/refund-view.js';
import { getWizardI18n } from '../../src/components/charter/wizard-i18n';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const ABOUT = { ko: '약', en: 'about', ja: '約', zh: '约' };

describe('refundAmountText', () => {
  it('달러가 먼저, 원화는 참고', () => {
    for (const lang of LANGS) expect(refundAmountText('59.00', 79650, lang)).toBe(`$59.00 (${ABOUT[lang]} ₩79,650)`);
    expect(refundAmountText(1234.5, 0)).toBe('$1,234.50');
  });
  it('달러를 모르면 원화만', () => {
    for (const usd of [null, undefined, 0, '', 'abc', NaN, -5]) expect(refundAmountText(usd, 79650)).toBe('₩79,650');
  });
});

describe('환불 메일', () => {
  const base = { bookingRef: 'B-1', refundedKRW: 79650 };
  it.each(['refunded', 'refundStarted'] as const)('%s: 네 언어 모두 달러와 원화, 예약자 이름', (kind) => {
    for (const language of LANGS) {
      const mail = buildManualPaymentEmail(kind, { ...base, refundedUSD: 59, bookerName: 'TEST GUESTONE', language });
      for (const body of [mail.html, mail.text]) {
        expect(body).toContain(`$59.00 (${ABOUT[language]} ₩79,650)`);
        expect(body).toContain('TEST GUESTONE');
        expect(body).not.toMatch(/undefined|null|NaN|\$\{/);
      }
    }
  });
  it('달러를 모르는 환불(직접 송금)은 원화만, 이름을 모르면 예전 인사', () => {
    const mail = buildManualPaymentEmail('refunded', { ...base, refundedUSD: null, language: 'en' });
    expect(mail.text).toContain('Refund amount: ₩79,650');
    expect(mail.text).not.toContain('$');
    expect(mail.text).toContain('Hi there,');
  });
  it('이름은 이스케이프하고, 대신 결제한 사람의 이름은 쓰지 않는다', () => {
    const mail = buildManualPaymentEmail('refunded', { ...base, refundedUSD: 59, bookerName: '<img src=x>', payerName: 'OTHER PAYER', language: 'en' });
    expect(mail.html).toContain('Hi &lt;img src=x&gt;,');
    expect(mail.html).not.toContain('<img');
    expect(mail.html).not.toContain('OTHER PAYER');
    expect(buildManualPaymentEmail('refunded', { ...base, payerName: 'OTHER PAYER', language: 'en' }).html).toContain('Hi there,');
  });
});

describe('내 예약의 환불 달러', () => {
  const paid = { amountKRW: 79650, amountUSD: '59.00' };
  it.each<[string, Record<string, unknown>, number]>([
    ['손님이 취소', { status: 'CANCELED', refundedAmount: 79650, refundedUSD: '59.00' }, 59],
    ['일부 환불은 누계 달러', { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 20, refundedUSD: 5, refundedKRWTotal: 27000 }, 20],
    ['원화만 적힌 일부 환불은 달러를 짐작하지 않는다', { status: 'REFUNDED', refundedKRW: 27000 }, 0],
    ['원화만 적힌 취소도 짐작하지 않는다', { status: 'CANCELED', refundedKRW: 79650, refundSource: 'manual' }, 0],
    ['전액 환불이 확인됐고 달러 누계가 없으면 받은 금액', { status: 'REFUNDED', refundedKRW: 79650, receivedUSD: 58.5, fullRefundProof: { refundIDs: ['R'] } }, 58.5],
    ['아직 송금 전이면 원화처럼 달러도 말하지 않는다', { status: 'CANCELED', refundedKRW: 79650, refundedUSD: 59, refundSource: 'manual-pending' }, 0],
    ['금액이 이상해 사람이 보는 중', { status: 'CANCELED', refundedAmount: 79650, refundedUSD: 59, refundRequest: { odd: true } }, 0],
    // QR 송금은 받은 돈이 예약 금액과 다를 수 있고, refundedUSD 에는 예약 금액이 적힌 것이 있다 (PC 검사 2026-12-27)
    ['덜 받은 예약의 전액 취소는 받은 금액', { status: 'CANCELED', refundedAmount: 79650, refundedUSD: 59, receivedUSD: 58.6, refundPercent: 100 }, 58.6],
    ['더 받은 예약의 전액 취소도 받은 금액', { status: 'CANCELED', refundedAmount: 79650, refundedUSD: 59, receivedUSD: 59.4, refundPercent: 100 }, 59.4],
    ['PayPal 이 알려 온 누계가 있으면 그것', { status: 'REFUNDED', refundedKRWTotal: 75000, refundedUSDTotal: 55, refundedUSD: 59, refundPercent: 100, fullRefundProof: { refundIDs: ['R'] } }, 55],
    ['배차 실패로 취소하고 손으로 보낸 돈은 원화만', { status: 'CANCELED', refundedKRW: 79650, refundPercent: 100, refundSource: 'manual' }, 0],
    ['비율을 모르면 받은 돈보다 많이 말하지 않는다', { status: 'CANCELED', refundedAmount: 79650, refundedUSD: 59, receivedUSD: 56 }, 56],
    ['취소하지 않은 예약', { status: 'CONFIRMED' }, 0],
  ])('%s', (_name, over, usd) => {
    expect(refundShownUSD({ ...paid, ...over })).toBe(usd);
  });
});

it('취소 창이 쓰는 낸 달러 = 실제로 받은 달러, 없으면 예약 금액', () => {
  expect(paidUSDShown({ amountUSD: '100.00', receivedUSD: 99.6 })).toBe(99.6);
  expect(paidUSDShown({ amountUSD: '100.00' })).toBe(100);
  expect(paidUSDShown({})).toBe(0);
});

it('취소 창의 글은 네 언어 모두 금액을 그대로 한 번만 넣는다(₩ 가 두 번 나오지 않는다)', () => {
  for (const lang of LANGS) {
    const text = getWizardI18n(lang).mbCancelConfirm(100, refundAmountText(59, 79650, lang));
    expect(text).toContain(`$59.00 (${ABOUT[lang]} ₩79,650)`);
    expect(text.match(/₩/g)).toHaveLength(1);
  }
});
