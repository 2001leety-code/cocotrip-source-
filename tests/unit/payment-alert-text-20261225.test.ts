/**
 * 2026-12-25 (운영자: "한글로 무슨 문제, 이거 고침. 아니면 내가 알아보기 힘듦") — 결제·환불 급한 알림은 한 모양, 쉬운 한글.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_SCREENS, PAYMENT_ALERT_NAMES, paymentAlertText } from '../../api/_shared/payment-alert-text.js';
import { discordSafeText } from '../../api/_shared/discord-safe-text.js';

const plain = (html: string) => html.replace(/<[^>]+>/g, '');
const REF = 'CT-20991231-001';
const TRIP = { productType: 'charter_nami_chuncheon', tourDate: '2099-12-31', amountUSD: '215.00', amountKRW: 310000,
  payerName: '홍길동', userEmail: 'guest@example.invalid', customerPhone: '010-1234-5678', pickupLocation: '북촌로 77', memo: '무릎 수술' };
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const walk = (dir: string): string[] => readdirSync(resolve(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => (
  e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.js') && e.name !== 'payment-alert-text.js' ? [read(`${dir}/${e.name}`)] : []));

describe('급한 알림 한 통의 모양', () => {
  it('첫 줄 = 무슨 일, 예약, 손님 쪽, 지금 하실 일, 맨 끝 = 우리용', () => {
    expect(paymentAlertText('paymentUnknown', { ref: REF, trip: TRIP, tech: ['CAPTURE_UNKNOWN', null, 'timeout'] })).toBe([
      '🕒 <b>결제가 됐는지 아직 몰라요</b>', '',
      `<b>예약번호:</b> <code>${REF}</code>`, '<b>상품:</b> 남이섬·춘천 투어', '<b>날짜:</b> 2099-12-31', '<b>금액:</b> $215.00 (₩310,000)', '',
      '<b>손님 결제:</b> 아직 몰라요', '<b>손님 화면:</b> "결제 결과를 확인 중"이라고 나와요', '손님은 새로 결제할 수 없게 막아 뒀어요.', '',
      '<b>지금 하실 일</b>',
      '1. 조금 뒤 관리자 <a href="https://cocotripkr.com/admin/all-bookings">모든 예약</a>에 이 예약이 있는지 봐 주세요. 있으면 하실 일 없어요.',
      '2. 없으면 PayPal 거래 내역에서 이 결제가 있는지 봐 주세요.', '',
      '<i>우리용: CAPTURE_UNKNOWN · timeout</i>',
    ].join('\n'));
  });

  it.each(PAYMENT_ALERT_NAMES)('%s — 운영자가 읽는 줄에 영어·코드가 없고, 할 일이 한두 가지다', (name) => {
    const text = paymentAlertText(name, { ref: REF, trip: TRIP, tech: ['CODE_1'] });
    const lines = plain(text).split('\n');
    expect(lines.at(-1)).toBe('우리용: CODE_1');
    const forOperator = lines.slice(0, -1).join('\n').replace(REF, '');
    expect(forOperator.replace(/PayPal|\bAI\b/g, ''), name).not.toMatch(/[A-Za-z]/);
    expect(lines[0], name).toMatch(/[가-힣]/);
    expect(lines[0].length, name).toBeLessThanOrEqual(60);
    const todo = lines.slice(lines.indexOf('지금 하실 일') + 1, -2);
    expect(todo.length, name).toBeGreaterThanOrEqual(1);
    expect(todo.length, name).toBeLessThanOrEqual(2);
    // 돈이 어떻게 됐는지 말하는 알림은 손님 화면도 말한다(모르면 "아직 몰라요").
    if (/손님 (결제|환불):/.test(text) && !/^(adminRefund|dispatchCanceled|refundDone|refundPartDone|refundNews)/.test(name)) expect(text, name).toContain('손님 화면:');
    // 이름·메일·전화·장소·메모는 예약 문서에 있어도 읽지 않는다.
    expect(text, name).not.toMatch(/홍길동|guest@|1234|북촌|무릎/);
    // 디스코드 사본에도 무슨 일인지와 할 일이 그대로 남는다.
    const copy = discordSafeText(text);
    for (const line of [lines[0], ...todo]) expect(copy, name).toContain(line.trim());
    expect(copy, name).toContain('금액: $215.00');
    expect(copy, name).not.toContain('CODE_1');
  });

  it('"하실 일 없어요" 로 끝나는 알림은 코드가 끝난 것을 확인한 것뿐이다', () => {
    const none = PAYMENT_ALERT_NAMES.filter((name: string) => /지금 하실 일\n하실 일 없어요/.test(plain(paymentAlertText(name, {}))));
    // 쿠폰 거절 = 청구 전에 막음 · 나머지 = PayPal 이 환불 완료(COMPLETED)라고 답함
    expect(none.sort()).toEqual(['adminRefundDone', 'couponRefused', 'promoOverRefunded', 'refundDone']);
  });

  it('관리자 화면 주소는 진짜 있는 것만 쓴다 — /admin/refunds 는 없다', () => {
    const routes = new Set([...read('src/App.tsx').matchAll(/path="(\/admin\/[^"]+)"/g)].map((m) => m[1]));
    for (const path of Object.values(ADMIN_SCREENS)) expect(routes.has(path as string), String(path)).toBe(true);
    expect(walk('api').join('\n')).not.toContain('/admin/refunds');
  });
});

describe('헷갈리게 하지 않는다 (2026-12-25 Astra 5회차)', () => {
  it('손님 메일이 들어가는 알림은 통째로 클로드에게 보내라고 하지 않는다', () => {
    const source = walk('api').join('\n');
    const withMail = [...source.matchAll(/paymentAlertText\('(\w+)'/g)].filter((m) => source.slice(m.index, m.index! + 400).split('\n      })')[0].split('}),')[0].includes('손님 메일')).map((m) => m[1]);
    expect(withMail).toContain('bookingNotSaved');
    for (const name of withMail) expect(plain(paymentAlertText(name, { ref: REF })), name).not.toMatch(/이 알림을.*클로드에게 보내/);
  });

  it('예약을 저장하기 전에 가는 알림은 확정됐다고 하지 않는다', () => {
    expect(plain(paymentAlertText('paymentHeld', { ref: REF }))).not.toMatch(/예약은 확정됐어요|손님 화면: 예약이 확정됐다고/);
  });

  it('식당을 못 찾은 까닭을 모자란 것으로만 말하지 않는다', () => {
    expect(plain(paymentAlertText('planNoFood', { ref: REF }))).toContain('식당 자료를 잠깐 못 읽은 걸 수 있어요');
  });
});

describe('알림 글을 만들다가 결제를 막지 않는다', () => {
  it('값은 모두 escape 하고, 상품·날짜·금액 꼴이 아니면 빼고, 이상한 예약도 할 일은 알린다', () => {
    const text = paymentAlertText('refundUnknown', { ref: '<b>x', trip: { productType: '<i>', tourDate: '내일', amountUSD: 'abc' }, facts: [['환불할 금액', '<u>'], ['빈칸', '']], tech: ['<s>&'] });
    expect(text).toContain('<code>&lt;b&gt;x</code>');
    expect(text).toContain('&lt;i&gt;');
    expect(text).toContain('&lt;s&gt;&amp;');
    expect(text).not.toMatch(/<u>|<s>|빈칸|날짜|<b>금액:/);
    const broken = { get productType() { throw new Error('x'); } };
    expect(paymentAlertText('refundUnknown', { ref: REF, trip: broken })).toContain('PayPal 거래 내역에서 환불이 나갔는지 봐 주세요.');
  });

  it('없는 이름·빈 값·던지는 값이어도 던지지 않는다', () => {
    const loose = paymentAlertText as (...args: unknown[]) => string;
    for (const args of [['no-such'], ['refundUnknown', null], ['toString', { tech: [Symbol('x')] }], [undefined, { ref: { toString() { throw new Error('x'); } } }]]) {
      expect(loose(...args)).toMatch(/[가-힣]/);
    }
  });

  it('장바구니는 건수와 날짜들을 적는다', () => {
    const text = paymentAlertText('paymentHeld', { ref: REF, trip: { usdAmount: 300, totalKRW: 420000, lines: [{ booking: { dateStart: '2099-12-30' } }, undefined, { booking: { tourDate: '2099-12-31' } }] } });
    expect(text).toContain('장바구니 (다건 예약) · 3건');
    expect(text).toContain('<b>날짜:</b> 2099-12-30 · 2099-12-31');
  });
});

describe('부르는 곳', () => {
  const source = walk('api').join('\n');
  it('있는 이름만 부르고, 안 쓰는 글은 없다', () => {
    const names = new Set(PAYMENT_ALERT_NAMES);
    for (const [, first] of source.matchAll(/paymentAlertText\('(\w+)'/g)) expect(names.has(first), first).toBe(true);
    for (const name of PAYMENT_ALERT_NAMES) if (name !== 'unknownAlert') expect(source.includes(`'${name}'`), name).toBe(true);
  });

  it('결제·환불 처리기에 옛 모양의 급한 알림이 남아 있지 않다', () => {
    for (const file of ['capturePaypalOrder', 'captureCartOrder', 'createPaypalOrder', 'createCartOrder', 'paypal-webhook', '_shared/booking-confirm']) {
      expect(read(`api/${file}.js`), file).not.toMatch(/[🚨⚠🕒🟠]️? <b>/u);
    }
  });
});
