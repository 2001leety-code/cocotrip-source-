/**
 * Error localization lock test (2026-08-24 planner-trust-course issue #5)
 * Ensures all PlannerErrorCode values have localized entries in all 4 locales (ko/en/ja/zh)
 */
import { describe, it, expect } from 'vitest';
import type { PlannerErrorCode } from '../../src/pages/PlannerPage/hooks/usePlannerHandlers';
import en from '../../src/i18n/locales/en.json';
import ko from '../../src/i18n/locales/ko.json';
import ja from '../../src/i18n/locales/ja.json';
import zh from '../../src/i18n/locales/zh.json';
import { resolveErrorMessage, resolvePrepayErrorMessage, resolveCaptureErrorMessage } from '../../src/pages/PlannerPage/hooks/errorMessages';

// Extract all PlannerErrorCode values from the type. This is the source of truth.
const ERROR_CODES: PlannerErrorCode[] = [
  'AI_SCOPE_AUTH_CHANGED',
  'GEMINI_TIMEOUT',
  'GEMINI_ERROR',
  'MISSING_DESTINATION',
  'INVALID_DURATION',
  'INVALID_PAX',
  'MISSING_AIRPORT',
  'UNSUPPORTED_CITY',
  'CITY_DATA_UNAVAILABLE',
  'DIETARY_PREVIEW_UNAVAILABLE',
  'PREFERENCE_DATA_UNAVAILABLE',
  'RATE_PROTECTION_DEGRADED',
  'INVALID_REQUEST',
  'CITY_MISMATCH',
  'MISSING_RESERVATION_STATUS',
  'INVALID_RESERVATION_STATUS',
  'MISSING_ARRIVAL_TIME',
  'PAYMENT_REQUIRED',
  'PAYMENT_INCOMPLETE',
  'PAYMENT_UNDER_REVIEW',
  'PAYMENT_VERIFY_FAILED',
  'PAYMENT_VERIFY_UNAVAILABLE',
  'PAYMENT_REVIEW_CHECK_UNAVAILABLE',
  'ORDER_PROVENANCE_MISSING',
  'ORDER_PRODUCT_MISMATCH',
  'ORDER_PROVENANCE_INVALID',
  'PAYMENT_PENDING_SETTLEMENT',
  'PAYMENT_NOT_CAPTURED',
  'PLAN_GENERATION_IN_PROGRESS',
  'PLAN_ISSUANCE_CHECK_UNAVAILABLE',
  'PLAN_ISSUANCE_NEEDS_REVIEW',
  'DUPLICATE_ORDER',
  'REVISION_EXHAUSTED',
  'FORBIDDEN',
  'INTERNAL_ERROR',
  'NETWORK_ERROR',
  'ABORT_TIMEOUT',
  'PREVIEW_TIMEOUT',
  'INVALID_RESPONSE',
  'MISSING_FORM',
  'NO_PLAN_URL',
  'ROUTE_DAY_INFEASIBLE',
  'DIETARY_MEAL_COVERAGE_FAILED',
  'UNKNOWN_ERROR',
];

describe('Error localization lock — all 4 locales complete', () => {
  it.each([
    ['en', en, 'same order', 'Do not pay again'],
    ['ko', ko, '같은 주문', '다시 결제하지 마세요'],
    ['ja', ja, '同じ注文', '再度お支払いしないでください'],
    ['zh', zh, '同一订单', '请勿重复付款'],
  ] as const)('%s capture uncertainty uses same-order guidance, never unpaid copy', (_lang, locale, sameOrder, warning) => {
    const message = resolveCaptureErrorMessage('PREPAY_CHECK_UNAVAILABLE', locale.planner.errors);
    expect(message).toContain(sameOrder);
    expect(message).toContain(warning);
    expect(message).not.toBe(resolvePrepayErrorMessage('PREPAY_CHECK_UNAVAILABLE', locale.planner.prepayErrors));
    expect(resolveCaptureErrorMessage('PAYMENT_NOT_CAPTURED', locale.planner.errors)).toBeNull();
    expect(resolveCaptureErrorMessage(undefined, locale.planner.errors)).toBeNull();
    expect(resolveCaptureErrorMessage('PREPAY_CHECK_UNAVAILABLE', undefined)).toBeNull();
  });
  it.each([
    ['en', en, 'do not pay again'], ['ko', ko, '다시 결제하지'],
    ['ja', ja, '再度お支払いせず'], ['zh', zh, '请勿重复付款'],
  ] as const)('%s owner mismatch and paid verification failure warn against paying again', (_language, locale, warning) => {
    for (const code of ['FORBIDDEN', 'PAYMENT_VERIFY_UNAVAILABLE'] as const) {
      expect(resolveErrorMessage(code, 'Order does not belong', locale.planner.errors).toLowerCase()).toContain(warning.toLowerCase());
    }
    const before = resolvePrepayErrorMessage('PREPAY_CHECK_UNAVAILABLE', locale.planner.prepayErrors);
    expect(before).toBeTruthy();
    expect(before).not.toBe(locale.planner.errors.PREPAY_CHECK_UNAVAILABLE);
  });
  it('a coupon that could not be applied is explained in each language', () => {
    const texts = [en, ko, ja, zh].map((locale) => resolvePrepayErrorMessage('COUPON_NOT_APPLIED', locale.planner.prepayErrors));
    expect(texts.every(Boolean)).toBe(true);
    expect(new Set(texts).size).toBe(4);
  });
  const enErrors = en.planner?.errors || {};
  const koErrors = ko.planner?.errors || {};
  const jaErrors = ja.planner?.errors || {};
  const zhErrors = zh.planner?.errors || {};

  it('English locale has all error codes with non-empty entries', () => {
    for (const code of ERROR_CODES) {
      expect(enErrors[code as keyof typeof enErrors], `en.planner.errors.${code}`).toBeDefined();
      expect(enErrors[code as keyof typeof enErrors], `en.planner.errors.${code} must not be empty`).toBeTruthy();
      expect(typeof enErrors[code as keyof typeof enErrors]).toBe('string');
    }
  });

  it('Korean locale has all error codes with non-empty entries', () => {
    for (const code of ERROR_CODES) {
      expect(koErrors[code as keyof typeof koErrors], `ko.planner.errors.${code}`).toBeDefined();
      expect(koErrors[code as keyof typeof koErrors], `ko.planner.errors.${code} must not be empty`).toBeTruthy();
      expect(typeof koErrors[code as keyof typeof koErrors]).toBe('string');
    }
  });

  it('Japanese locale has all error codes with non-empty entries', () => {
    for (const code of ERROR_CODES) {
      expect(jaErrors[code as keyof typeof jaErrors], `ja.planner.errors.${code}`).toBeDefined();
      expect(jaErrors[code as keyof typeof jaErrors], `ja.planner.errors.${code} must not be empty`).toBeTruthy();
      expect(typeof jaErrors[code as keyof typeof jaErrors]).toBe('string');
    }
  });

  it('Chinese locale has all error codes with non-empty entries', () => {
    for (const code of ERROR_CODES) {
      expect(zhErrors[code as keyof typeof zhErrors], `zh.planner.errors.${code}`).toBeDefined();
      expect(zhErrors[code as keyof typeof zhErrors], `zh.planner.errors.${code} must not be empty`).toBeTruthy();
      expect(typeof zhErrors[code as keyof typeof zhErrors]).toBe('string');
    }
  });

  it('no extra error codes exist in any locale (no stale keys)', () => {
    const allCodes = new Set<string>([...ERROR_CODES, 'DIETARY_COVERAGE_UNAVAILABLE', 'PREPAY_INPUT_MISSING', 'PREPAY_INPUT_MISMATCH', 'PREPAY_INPUT_INVALID', 'PREPAY_DATE_TOO_SOON', 'PREPAY_CHECK_UNAVAILABLE']);
    for (const key of Object.keys(enErrors)) {
      expect(allCodes.has(key as PlannerErrorCode), `en has unexpected error code: ${key}`).toBe(true);
    }
    for (const key of Object.keys(koErrors)) {
      expect(allCodes.has(key as PlannerErrorCode), `ko has unexpected error code: ${key}`).toBe(true);
    }
    for (const key of Object.keys(jaErrors)) {
      expect(allCodes.has(key as PlannerErrorCode), `ja has unexpected error code: ${key}`).toBe(true);
    }
    for (const key of Object.keys(zhErrors)) {
      expect(allCodes.has(key as PlannerErrorCode), `zh has unexpected error code: ${key}`).toBe(true);
    }
  });
});
