/**
 * 잠금 (2026-07-29 운영자 가격 정책) — AI 플래너 = **고정 USD $9.90**.
 *
 * 이전 결함: ₩13,300 을 live 환율로 나눠 청구했다. 환율 1,468 이면 실제 청구가 $9.06 인데
 *   화면·마케팅은 $9.90 고정 → 표시가 != 청구가. 환불 판정까지 뒤집혔다.
 *
 * 이 파일이 잠그는 것:
 *  1. 서버 SSOT 와 프론트 미러가 같은 값
 *  2. 주문 생성이 환율 나눗셈을 타지 않는다 (하이픈/언더바 표기 모두)
 *  3. KRW 상품은 SSOT 1350에 맞고 night tour 는 쿠폰 후 KRW에서 최종 USD를 계산한다
 *  4. 화면 금액과 서버 금액이 다르면 결제를 만들지 않는다
 *  5. 예상 여행비(priceUSD)는 판매가·원장과 완전히 분리돼 있다
 *  6. KRW 는 참고 표시용 — 결제·환불 판정에 쓰이지 않는다
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AI_PLANNER_FULL_USD as SERVER_USD, loadPricingSpec, resolveKrwAmount } from '../../api/_shared/pricing.js';
import { fixedUsdPriceFor, isFixedUsdPriceProduct, usesFixedUsdRate } from '../../api/_shared/usd-rate-policy.js';
import { toMinorUnits, verifyCaptureIntegrity } from '../../api/_shared/paypal-capture-verify.js';
import {
  AI_PLANNER_FULL_USD as CLIENT_USD,
  AI_PLANNER_REFERENCE_KRW,
  formatAiPlannerUsd,
  formatAiPlannerApproxKrw,
  fillPrice,
} from '@/lib/aiPlannerPrice';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const codeOf = (p: string) =>
  read(p).replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');

describe('AI 플래너 가격 — 서버 ↔ 프론트 패리티', () => {
  it('두 곳이 같은 값이고 정확히 9.90 이다', () => {
    expect(SERVER_USD).toBe(9.90);
    expect(CLIENT_USD).toBe(SERVER_USD);
  });

  it('정책 테이블이 하이픈·언더바 표기 모두에서 같은 값을 준다', () => {
    expect(fixedUsdPriceFor('ai_planner_full')).toBe(9.90);
    expect(fixedUsdPriceFor('ai-planner-full')).toBe(9.90);
    expect(isFixedUsdPriceProduct('ai-planner-full')).toBe(true);
  });

  it('night tour 의 USD 정찰가는 $59/인 base 이고 인원에 따라 늘어난다', () => {
    expect(fixedUsdPriceFor('tour_seoul_night')).toBe(59);
    expect(fixedUsdPriceFor('tour-seoul-night', 2)).toBe(118);
    expect(isFixedUsdPriceProduct('tour-seoul-night')).toBe(true);
    expect(usesFixedUsdRate('tour_seoul_night')).toBe(true);
    expect(resolveKrwAmount('tour_seoul_night', 1)).toBe(79_650);
    expect(resolveKrwAmount('tour_seoul_night', 2)).toBe(159_300);
    expect(resolveKrwAmount('tour_seoul_night', 1.5)).toBeNull();
    expect(loadPricingSpec()?.fixed_usd_products.tour_seoul_night.unit_price_usd).toBe(59);
  });

  it('표시 문자열을 한 곳에서만 만든다', () => {
    expect(formatAiPlannerUsd()).toBe('$9.90');
  });
});

describe('다른 상품 가격 정책 무영향', () => {
  it('차터는 고정 USD 정찰가 상품이 아니다 (기존 환율 로직 유지)', () => {
    for (const p of ['charter_transfer', 'charter_multiday', 'airport_seoul_central', 'tour_hourly', 'charter_seoul_city']) {
      expect(fixedUsdPriceFor(p), `${p} 가 정찰가 목록에 들어갔다`).toBeNull();
      expect(usesFixedUsdRate(p), `${p} 의 고정환율 정책이 바뀌었다`).toBe(true);
    }
  });
});

describe('주문 생성 — 환율 미개입 + 금액 대조', () => {
  const code = codeOf('api/createPaypalOrder.js');

  it('정찰가 상품은 KRW/환율 나눗셈을 타지 않는다', () => {
    expect(code).toContain('fixedUsdPriceFor(productType)');
    // 줄바꿈에 무관하게 "고정가면 환율 안 탄다" 형태를 확인한다.
    expect(code).toMatch(/fixedUsd\s*!=\s*null[\s\S]{0,40}fixedUsd\.toFixed\(2\)/);
    expect(code).toMatch(/fixedUsd\s*!=\s*null\s*\?\s*fixedUsd\s*:\s*krwAmount\s*\/\s*usdToKrw/);
  });

  it('AI planner 만 최종 native USD override 를 받고 night tour 는 조정된 KRW에서 계산한다', () => {
    expect(code).toContain('const fixedUsd = isAiPlanner ? fixedUsdPriceFor(productType) : null');
    expect(code).toContain("normalized === 'tour_seoul_night'");
    expect(code).toContain('product.unit_price_usd * pax * rate');
  });

  it('주문 스냅샷 환율은 AI 포함 정책값 1350이며 단건 주문이 live FX를 부르지 않는다', () => {
    expect(code).toContain('const usdToKrw = (SPEC && SPEC.charter_usd_fix_rate) || 1350');
    expect(code).not.toContain('getUsdToKrwRaw');
  });

  it('화면 금액과 서버 금액이 다르면 409 로 주문을 만들지 않는다', () => {
    expect(code).toContain('AMOUNT_MISMATCH');
    expect(code).toContain('Math.abs(clientUsd - Number(usdAmount)) > 0.005');
  });

  it('주문 스냅샷에 청구 USD 가 그대로 저장된다 (Capture 검증 근거)', () => {
    expect(code).toContain('expectedUSD: usdAmount');
    expect(code).toContain("expectedCurrency: 'USD'");
  });
});

describe('Capture · booking · 원장 — 금액 출처', () => {
  it('Capture 금액은 PayPal 응답에서 온다 (클라이언트 body 아님)', () => {
    const code = codeOf('api/capturePaypalOrder.js');
    // 2026-10-10 recovery rewrite: `const amount = captureNode?.amount?.value` → `_stored ? _stored.amountValue : (captureNode?.amount?.value ?? '')`
    //   (_stored = the verified-capture summary written only after verifyCaptureIntegrity passed; body never supplies the amount).
    expect(code).toContain('const amount = _stored ? _stored.amountValue : (captureNode?.amount?.value ?? \'\')');
    expect(code).not.toMatch(/const amount = (req\.)?body/);
    expect(code).toContain('amountUSD: amount');
  });

  it('Capture 검증은 스냅샷 expectedUSD 와 대조한다', () => {
    const code = codeOf('api/capturePaypalOrder.js');
    expect(code).toContain('_snapExpectedUSD');
    // 2026-10-10 recovery rewrite: same guarantee, proven by source (call site) + behavior (verifier verdicts)
    expect(code).toMatch(/verifyCaptureIntegrity\(\{\s*capture,\s*expectedAmountMinor:\s*_expectedMinor,\s*expectedCurrency:\s*'USD'\s*\}\)/);
    expect(code).toContain("const _expectedMinor = toMinorUnits(_snapExpectedUSD, 'USD')");
    const cap = (value: string, currency = 'USD') => ({
      status: 'COMPLETED',
      purchase_units: [{ payments: { captures: [{ id: 'CAP1', status: 'COMPLETED', amount: { value, currency_code: currency } }] } }],
    });
    const expectedMinor = toMinorUnits('9.90', 'USD');
    expect(verifyCaptureIntegrity({ capture: cap('9.90'), expectedAmountMinor: expectedMinor, expectedCurrency: 'USD' }).ok).toBe(true);
    const under = verifyCaptureIntegrity({ capture: cap('9.06'), expectedAmountMinor: expectedMinor, expectedCurrency: 'USD' });
    expect(under).toMatchObject({ ok: false, code: 'AMOUNT_MISMATCH' });
    expect(verifyCaptureIntegrity({ capture: cap('9.90', 'KRW'), expectedAmountMinor: expectedMinor, expectedCurrency: 'USD' })).toMatchObject({ ok: false, code: 'CURRENCY_MISMATCH' });
  });

  it('원장은 booking.amountUSD 만 본다 (예상 여행비 아님)', () => {
    const code = codeOf('api/booking-processor.js');
    expect(code).toContain('ledger.amountUSD');
    expect(code).not.toContain('amountUSD: body.amount');
  });
});

describe('예상 여행비 ↔ 판매가 분리', () => {
  it('플랜 파이프라인이 예상치를 판매가로 부르지 않는다', () => {
    const code = codeOf('api/_ai_core/handlerCore.js');
    expect(code).toContain('estimatedTripUSD');
  });

  it('플랜 저장 경로는 원장을 건드리지 않는다', () => {
    const code = codeOf('api/_ai_core/planPersister.js');
    for (const f of ['tripCoins', 'totalSpentUSD', 'bookingCount']) {
      expect(code, `planPersister 가 ${f} 를 쓴다`).not.toContain(f);
    }
  });
});

describe('KRW 는 참고 표시용', () => {
  it('프론트 참고 KRW 상수가 분리돼 있다', () => {
    expect(AI_PLANNER_REFERENCE_KRW).toBe(13365);
  });

  it('🔴 레포 어디에도 가격이 하드코딩돼 있지 않다 (SSOT 한 곳만)', () => {
    // 이전 보고에서 "모든 하드코딩 제거"라고 했지만 실제로는 2개 파일만 고쳤었다.
    // 번역 JSON·MobileHome·HeroCards·MyPage·CourseBuilderShell·PayPalBookingButton 에
    // $9.90 이, WizardStep3Review 에 ₩13,300 이 남아 있었다. 전수로 잠근다.
    const targets = [
      'src/pages/PlannerPage/components/PurchaseSection.tsx',
      'src/components/WizardForm/WizardStep3Review.tsx',
      'src/components/PayPalBookingButton.tsx',
      'src/pages/PlannerPage/components/CourseBuilderShell.tsx',
      'src/pages/MyPage.tsx',
      'src/sections/HeroCards.tsx',
      'src/sections/MobileHome.tsx',
      'src/i18n/locales/ko.json',
      'src/i18n/locales/en.json',
      'src/i18n/locales/ja.json',
      'src/i18n/locales/zh.json',
    ];
    for (const f of targets) {
      const raw = read(f);
      expect(raw, `${f}: $9.90 하드코딩 잔존`).not.toContain('$9.90');
      expect(raw, `${f}: $19.90 하드코딩 잔존`).not.toContain('$19.90');
      expect(raw, `${f}: ₩13,300 하드코딩 잔존`).not.toContain('₩13,300');
    }
  });

  it('번역 JSON 은 가격을 placeholder 로만 갖는다', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      expect(read(`src/i18n/locales/${lang}.json`)).toContain('{price}');
    }
  });

  it('참고 원화에는 "약" 이 붙는다 (청구액으로 오해 금지)', () => {
    expect(formatAiPlannerApproxKrw('ko')).toMatch(/^약 ₩/);
    expect(formatAiPlannerApproxKrw('ja')).toMatch(/^約 ₩/);
    expect(formatAiPlannerApproxKrw('zh')).toMatch(/^约 ₩/);
    expect(formatAiPlannerApproxKrw('en')).toMatch(/^≈ ₩/);
  });

  it('참고 원화는 넘겨준 실환율로도 계산된다 (동적 참고 환율)', () => {
    // 환율 1,468 이면 $9.90 -> 약 ₩14,500 (100원 단위 반올림)
    expect(formatAiPlannerApproxKrw('ko', 1468)).toBe('약 ₩14,500');
  });

  it('fillPrice 가 placeholder 를 실제 값으로 채운다', () => {
    expect(fillPrice('{price} 플래너', 'ko')).toBe('$9.90 플래너');
    expect(fillPrice('{origPrice} → {price}', 'en')).toBe('$19.90 → $9.90');
    expect(fillPrice('{krw}', 'ko')).toBe('약 ₩13,400');
  });

  it('환불 전액/부분 판정에 KRW 가 쓰이지 않는다 (USD 비교)', () => {
    // 2026-07-29: 판정이 api/_shared/refund-ledger.js 로 이동(트랜잭션 원자화).
    const code = codeOf('api/_shared/refund-ledger.js');
    expect(code).toMatch(/Number\(originalUSD\)\s*>\s*0/);
    expect(code).toMatch(/round2\(cumulativeRefundedUSD\)\s*<\s*Number\(originalUSD\)/);
  });
});
