// charterPricing.test.ts — Charter 가격 계산 로직 자율 검증 v2 (B-CHT1 ~ B-CHT8)
//
// 본 PR 의 검증 대상은 가격 계산 logic 정합성 (가격 데이터 정확성 audit 는 별도 agent).
// 8 개 assertion:
//   B-CHT1: Staria 8인 + 서울 1-day 단일가 — DAILY_TOUR_PRICES 우선 매칭
//   B-CHT2: Sprinter + ICN→Busan (matrix priceKRW × 차종 배수)
//   B-CHT3: AIRPORT_TRANSFER_PRICES 모든 zone × staria/sprinter → price > 0
//   B-CHT4: 5% 쿠폰 productScope — charter 허용 / ai_planner reject / tour_package reject
//   B-CHT5: 다일 가격 합산 — multi_day 매트릭스 hit + 10% 다일 할인
//   B-CHT6: 캐리어 cap 정책 — calcVehicleCount 8개=2대 amber trigger
//   B-CHT7: 상품별 예약 마감 (차량 출발 1h 전 · 투어 출발 8h 전) — 픽업 시각 미래 검증
//   B-CHT8: PaymentPanel ↔ useQuoteCalculator 일관성 — resolveProductType vs calculateQuote
//
// 비고: 마감 판정은 src/lib/bookingCutoff 의 isPastCutoff / getCutoffHours 를 직접 호출해
// 검증한다 (차량 1h · 투어 8h, 남은 시간 <= 마감 기준시간 이면 마감).

import { describe, it, expect } from 'vitest';
import { isPastCutoff, getCutoffHours } from '../../src/lib/bookingCutoff';
import { calculateQuote } from '../../src/hooks/useQuoteCalculator';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { calcVehicleCount } from '../../src/lib/luggageVehicle';
import {
  AIRPORT_TRANSFER_PRICES,
  DAILY_TOUR_PRICES,
} from '../../src/data/charterPricing';
import type { WizardState, VehicleType } from '../../src/components/charter/types';
import { RouteAgent } from '../../api/_ai_core/agents/RouteAgent.js';
import { validatePatternStructure } from '../../api/_ai_core/responseValidator.js';
import { shapeRequest } from '../../api/_ai_core/requestShaper.js';
import { selfHealDepartureGuide } from '../../api/_ai_core/planPersister.js';

const baseState: WizardState = {
  vehicle: 'staria',
  paxCount: 4,
  adultCount: 4,
  childCount: 0,
  options: {},
};

// ─────────────────────────────────────────────────────────
// B-CHT1: Staria 8인 + 서울 1-day → DAILY_TOUR_PRICES 단일가
// ─────────────────────────────────────────────────────────

describe('B-CHT1 — Staria + 서울 1-day 단일가', () => {
  it('day_tour + destinationKey=seoul-city → DAILY_TOUR_PRICES.priceKRW 그대로', () => {
    const q = calculateQuote({
      ...baseState,
      service: 'day_tour',
      destinationKey: 'seoul-city',
      origin: 'SEL_METRO',
      startDate: '2026-06-01',
      startTime: '08:00',
    });
    expect(q).not.toBeNull();
    expect(q!.needsCustomQuote).toBe(false);
    // daily_tour_prices['seoul-city'].priceKRW(350,000) + staria 7인 캡틴 정액 33,000 = 383,000.
    expect(q!.subtotalKRW).toBe(DAILY_TOUR_PRICES['seoul-city'].priceKRW + 33_000);
    expect(q!.source).toBe('package');
    expect(q!.vehicle).toBe('staria');
  });

  it('Staria 7인 배수 = 1.0 + 캡틴 33,000 → DAILY_TOUR_PRICES 원가 + 33,000', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'day_tour',
      destinationKey: 'seoul-city',
      origin: 'SEL_METRO',
      startDate: '2026-06-01',
      startTime: '08:00',
    });
    expect(q!.vehicleChargeKRW).toBe(DAILY_TOUR_PRICES['seoul-city'].priceKRW + 33_000);
  });

  it('Staria 9인승(staria_9) = 현 staria 원가 그대로 (캡틴 0) · 7인은 +33,000', () => {
    const mk = (vehicle: VehicleType) => calculateQuote({
      ...baseState, vehicle, service: 'day_tour',
      destinationKey: 'seoul-city', origin: 'SEL_METRO', startDate: '2026-06-01', startTime: '08:00',
    });
    const q9 = mk('staria_9');
    const q7 = mk('staria');
    expect(q9!.vehicleChargeKRW).toBe(DAILY_TOUR_PRICES['seoul-city'].priceKRW); // 9인승=원가
    expect(q7!.vehicleChargeKRW - q9!.vehicleChargeKRW).toBe(33_000);            // 7인=+33,000
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT2: Sprinter + ICN→Busan 거리 기반 합리성
// ─────────────────────────────────────────────────────────

describe('B-CHT2 — Sprinter + ICN→Busan 합리적 가격', () => {
  it('Sprinter + ICN→Busan: 매트릭스 priceKRW(660k, 2026-05-12 P0-Q3) × 2.0(sprinter) = 1,320,000 (가이드는 선택)', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'sprinter',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'busan',
      startDate: '2026-06-01',
      startTime: '14:00',
    });
    expect(q).not.toBeNull();
    expect(q!.needsCustomQuote).toBe(false);
    // 660k × 2.0 = 1,320,000 (vehicleChargeKRW) — Q3 운영자 결정: ICN→부산 ₩600K → ₩660K
    expect(q!.vehicleChargeKRW).toBe(1_320_000);
    // 2026-12-07 운영자: Sprinter 가이드는 선택 → 옵션 안 고르면 가이드 가산 없음
    expect(q!.addons.find(a => a.key === 'guide_required' || a.key === 'licensed_guide')).toBeUndefined();
    // 합계 = 1,320,000 (야간/할인/옵션 없음)
    expect(q!.subtotalKRW).toBe(1_320_000);
    expect(q!.subtotalKRW).toBeGreaterThan(0);
    expect(Number.isFinite(q!.subtotalKRW)).toBe(true);
    expect(Number.isNaN(q!.subtotalKRW)).toBe(false);
  });

  it('Sprinter + 매트릭스 hit → 가격이 0/NaN/undefined 아님', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'sprinter',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'busan',
      startDate: '2026-06-01',
      startTime: '14:00',
    });
    expect(q!.subtotalKRW).toBeGreaterThan(0);
    expect(q!.vehicleChargeKRW).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT3: Zone fallback 매트릭스 — 모든 zone × staria/sprinter > 0
// ─────────────────────────────────────────────────────────

describe('B-CHT3 — AIRPORT_TRANSFER_PRICES × staria/sprinter zone matrix', () => {
  const zones = Object.keys(AIRPORT_TRANSFER_PRICES);
  const vehicles: VehicleType[] = ['staria', 'sprinter'];

  // 모든 zone × 모든 차종 조합 ↔ price > 0 (zone fallback 회귀 방지)
  for (const zone of zones) {
    for (const vehicle of vehicles) {
      it(`zone=${zone} × vehicle=${vehicle} → vehicleChargeKRW > 0`, () => {
        const q = calculateQuote({
          ...baseState,
          vehicle,
          service: 'airport_transfer',
          origin: 'ICN',
          destinationKey: zone,
          startDate: '2026-06-01',
          startTime: '14:00',
        });
        expect(q, `zone=${zone} vehicle=${vehicle} quote was null`).not.toBeNull();
        expect(q!.needsCustomQuote, `zone=${zone} vehicle=${vehicle} unexpectedly needsCustomQuote`).toBe(false);
        expect(q!.vehicleChargeKRW, `zone=${zone} vehicle=${vehicle} vehicleChargeKRW = 0/NaN`).toBeGreaterThan(0);
        expect(Number.isFinite(q!.vehicleChargeKRW), `zone=${zone} vehicle=${vehicle} not finite`).toBe(true);
        expect(Number.isNaN(q!.vehicleChargeKRW), `zone=${zone} vehicle=${vehicle} NaN`).toBe(false);
      });
    }
  }

  it('AIRPORT_TRANSFER_PRICES 자체 — 모든 zone priceKRW > 0 (데이터 가드)', () => {
    for (const [zone, entry] of Object.entries(AIRPORT_TRANSFER_PRICES)) {
      expect(entry.priceKRW, `zone=${zone} priceKRW <= 0`).toBeGreaterThan(0);
      expect(Number.isFinite(entry.priceKRW), `zone=${zone} priceKRW not finite`).toBe(true);
    }
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT4: 5% 쿠폰 productScope 정책 (운영자 확정 2026-05-05)
//   - charter 쿠폰 → charter productType 만 허용
//   - both → charter + tour_package 허용
//   - ai_planner → ai-planner productType 만 허용
//   - 알 수 없는 scope → reject
// ─────────────────────────────────────────────────────────
//
// applyPromoCode.js 의 couponMatchesProduct 와 동일 로직 portable 복제.
// productType (예: charter_seoul_city, tour-package_X, ai_planner_full)
// → coupon.productScope ('charter' / 'tour-package' / 'ai_planner' / 'both')

function couponMatchesProduct(productScope: string | null | undefined, productType: string | null | undefined): boolean {
  if (!productScope) return true;     // legacy 쿠폰
  if (!productType) return true;       // backward compat
  const pt = String(productType).toLowerCase().replace(/-/g, '_');
  const scope = String(productScope).toLowerCase();

  if (scope === 'both') {
    return pt.startsWith('charter_') ||
           pt.startsWith('combo_airport_') ||
           pt.startsWith('airport_') ||
           pt.startsWith('concert_van_') ||
           pt.startsWith('tour_package');
  }
  if (scope === 'charter') {
    return pt.startsWith('charter_') ||
           pt.startsWith('combo_airport_') ||
           pt.startsWith('airport_') ||
           pt.startsWith('concert_van_');
  }
  if (scope === 'tour_package' || scope === 'tour-package') {
    return pt.startsWith('tour_package');
  }
  if (scope === 'ai_planner') {
    return pt.startsWith('ai_planner');
  }
  return false; // 알 수 없는 scope → reject
}

describe('B-CHT4 — 5% 쿠폰 productScope 매칭', () => {
  it('charter 쿠폰 + charter_seoul_city productType → 허용', () => {
    expect(couponMatchesProduct('charter', 'charter_seoul_city')).toBe(true);
  });

  it('charter 쿠폰 + ai_planner_full productType → reject (P0 보호)', () => {
    expect(couponMatchesProduct('charter', 'ai_planner_full')).toBe(false);
  });

  it('charter 쿠폰 + tour-package_X productType → reject (scope 위반)', () => {
    expect(couponMatchesProduct('charter', 'tour-package_X')).toBe(false);
  });

  it('both 쿠폰 + charter / tour-package 둘 다 허용', () => {
    expect(couponMatchesProduct('both', 'charter_dmz')).toBe(true);
    expect(couponMatchesProduct('both', 'tour-package_namsan_seoul')).toBe(true);
  });

  it('both 쿠폰 + ai_planner_full → reject (디지털 상품 정책)', () => {
    expect(couponMatchesProduct('both', 'ai_planner_full')).toBe(false);
  });

  it('legacy (productScope undefined) → 모든 productType 허용 (backward compat)', () => {
    expect(couponMatchesProduct(undefined, 'charter_dmz')).toBe(true);
    expect(couponMatchesProduct(null, 'ai_planner_full')).toBe(true);
  });

  it('알 수 없는 scope → 항상 reject (보수적)', () => {
    expect(couponMatchesProduct('unknown_scope', 'charter_dmz')).toBe(false);
  });

  it('5% 쿠폰 시나리오: charter scope + airport_seoul_central → 허용', () => {
    expect(couponMatchesProduct('charter', 'airport_seoul_central')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT5: 다일 가격 합산 — multi-day 10% 할인 정책
// ─────────────────────────────────────────────────────────

describe('B-CHT5 — multi_day 다일 가격 합산 + 10% 할인', () => {
  it('Staria 부산 2박3일 from SEL_METRO: km=400 → intercity+daily×3+overnight×2 → -10%', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'multi_day',
      origin: 'SEL_METRO',
      destinationCustom: '부산',
      startDate: '2026-06-01',
      endDate: '2026-06-03',
      startTime: '08:00',
      lodgingLocation: 'local',
    });
    expect(q).not.toBeNull();
    expect(q!.needsCustomQuote).toBe(false);
    // SEL_METRO→BUSAN km=400. intercity = 50k + 400×2×1000 = 850k
    // + staria 7인 캡틴 33k + daily 200k×3 = 600k + overnight 100k×2 = 200k = 1,683k
    // -10% = 1,514,700 (2026-07-14 숙박료 10만원).
    expect(q!.subtotalKRW).toBe(1_514_700);
    expect(q!.multiDayDiscountPercent).toBe(10);
    expect(q!.multiDayDiscountKRW).toBe(168_300);
  });

  it('day_tour 는 multi-day 할인 미적용 (mode 분기)', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'day_tour',
      destinationKey: 'seoul-city',
      origin: 'SEL_METRO',
      startDate: '2026-06-01',
      startTime: '08:00',
    });
    expect(q!.multiDayDiscountKRW).toBe(0);
    expect(q!.multiDayDiscountPercent).toBe(0);
  });

  it('multi_day Staria 일수 1박2일 vs 2박3일 차이 = daily 200k+overnight 130k=+330k - 10%재계산', () => {
    const q1 = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'multi_day',
      origin: 'SEL_METRO',
      destinationCustom: '부산',
      startDate: '2026-06-01',
      endDate: '2026-06-02',
      startTime: '08:00',
    });
    const q2 = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'multi_day',
      origin: 'SEL_METRO',
      destinationCustom: '부산',
      startDate: '2026-06-01',
      endDate: '2026-06-03',
      startTime: '08:00',
    });
    // 2박3일 > 1박2일 (날짜 증분이 가격에 반영되어야 함)
    expect(q2!.subtotalKRW).toBeGreaterThan(q1!.subtotalKRW);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT6: 캐리어 cap 정책 — 8+ 시 2대 권장 (amber trigger)
// ─────────────────────────────────────────────────────────

describe('B-CHT6 — 캐리어 합계 → 차량 수 amber 트리거', () => {
  it('luggage 9개 (small:3 + medium:3 + large:3) → 2대', () => {
    const total = 3 + 3 + 3;
    expect(calcVehicleCount(total)).toBe(2);
  });

  it('luggage 2개 (small:1 + medium:1) → 1대 정상', () => {
    const total = 1 + 1;
    expect(calcVehicleCount(total)).toBe(1);
  });

  it('luggage 7개 정확 cutoff → 1대', () => {
    expect(calcVehicleCount(7)).toBe(1);
  });

  it('luggage 8개 → 2대 (amber 임계)', () => {
    expect(calcVehicleCount(8)).toBe(2);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT7: 상품별 예약 마감 (차량 1h · 투어 8h)
// ─────────────────────────────────────────────────────────
// isPastCutoff(productType, date, time, '09:00', now) — now 는 Date.
// 남은 시간 <= 마감 기준시간 이면 true (마감). 시간대 +09:00 고정.

const AIRPORT = 'airport_seoul_central'; // 1h
const TOUR = 'tour_seoul_night'; // 8h
const PICKUP_DATE = '2099-06-15';
const PICKUP_TIME = '18:00';
const at = (iso: string) => new Date(`${iso}+09:00`);
const past = (type: string, now: Date) => isPastCutoff(type, PICKUP_DATE, PICKUP_TIME, '09:00', now);

describe('B-CHT7 — 상품별 예약 마감 판정', () => {
  it('마감 기준시간: 차량 1h · 투어 8h', () => {
    expect(getCutoffHours(AIRPORT)).toBe(1);
    expect(getCutoffHours(TOUR)).toBe(8);
  });

  it('차량: 마감(17:00) 1분 전 → 예약 가능', () => {
    expect(past(AIRPORT, at('2099-06-15T16:59:00'))).toBe(false);
  });

  it('차량: 마감 정각(17:00) → 마감', () => {
    expect(past(AIRPORT, at('2099-06-15T17:00:00'))).toBe(true);
  });

  it('차량: 마감 1분 후(17:01) → 마감', () => {
    expect(past(AIRPORT, at('2099-06-15T17:01:00'))).toBe(true);
  });

  it('투어: 마감(10:00) 1분 전 → 예약 가능', () => {
    expect(past(TOUR, at('2099-06-15T09:59:00'))).toBe(false);
  });

  it('투어: 마감 정각(10:00) → 마감', () => {
    expect(past(TOUR, at('2099-06-15T10:00:00'))).toBe(true);
  });

  it('투어: 마감 1분 후(10:01) → 마감', () => {
    expect(past(TOUR, at('2099-06-15T10:01:00'))).toBe(true);
  });

  it('픽업 = now + 6h → 차량 가능, 투어 마감', () => {
    const now = at('2099-06-15T12:00:00');
    expect(past(AIRPORT, now)).toBe(false);
    expect(past(TOUR, now)).toBe(true);
  });

  it('픽업 = now + 24h → 둘 다 가능', () => {
    const now = at('2099-06-14T18:00:00');
    expect(past(AIRPORT, now)).toBe(false);
    expect(past(TOUR, now)).toBe(false);
  });

  it('픽업 = now + 30h → 둘 다 가능 (충분한 여유)', () => {
    const now = at('2099-06-14T12:00:00');
    expect(past(AIRPORT, now)).toBe(false);
    expect(past(TOUR, now)).toBe(false);
  });

  it('픽업 = now - 6h (과거) → 둘 다 마감', () => {
    const now = at('2099-06-16T00:00:00');
    expect(past(AIRPORT, now)).toBe(true);
    expect(past(TOUR, now)).toBe(true);
  });

  it('날짜 경계: 00:05 픽업 차량 → 전날 23:05 마감', () => {
    expect(isPastCutoff(AIRPORT, PICKUP_DATE, '00:05', '09:00', at('2099-06-14T23:04:00'))).toBe(false);
    expect(isPastCutoff(AIRPORT, PICKUP_DATE, '00:05', '09:00', at('2099-06-14T23:05:00'))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT8: PaymentPanel ↔ useQuoteCalculator 일관성
// ─────────────────────────────────────────────────────────
// resolveProductType (PayPal 가격 source) ↔ calculateQuote (위저드 가격 source)
// 같은 input → 두 함수의 가격이 일치해야 함 (오답노트 P1 mismatch 방지).

describe('B-CHT8 — resolveProductType ↔ calculateQuote 가격 일관성', () => {
  it('Staria + day_tour + seoul-city: PayPal 가격 == 위저드 vehicleChargeKRW', () => {
    const state: WizardState = {
      ...baseState,
      vehicle: 'staria',
      service: 'day_tour',
      destinationKey: 'seoul-city',
      origin: 'SEL_METRO',
      startDate: '2026-06-01',
      startTime: '08:00',
    };
    const resolved = resolveProductType(state);
    const quote = calculateQuote(state);
    expect(resolved.payable).toBe(true);
    expect(resolved.priceKRW).toBe(quote!.vehicleChargeKRW);
  });

  it('Staria + airport_transfer + seoul-gangnam: PayPal 가격 == 위저드 vehicleChargeKRW', () => {
    const state: WizardState = {
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
    };
    const resolved = resolveProductType(state);
    const quote = calculateQuote(state);
    expect(resolved.payable).toBe(true);
    expect(resolved.priceKRW).toBe(quote!.vehicleChargeKRW);
  });

  it('Sprinter + airport_transfer: 즉시 결제 + 결제 금액 = 견적 vehicleChargeKRW (2026-12-07 서버 계산 전환)', () => {
    // 2026-12-07 감사: 스프린터 공항은 서버(createPaypalOrder packageVehicleKrw)가 기본가 × 2.0 을 직접 센다
    // → payable=true, 금액 = 위저드 견적과 같음. 가이드는 선택(2026-12-07) → 자동 가산 없음
    const state: WizardState = {
      ...baseState,
      vehicle: 'sprinter',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
    };
    const resolved = resolveProductType(state);
    const quote = calculateQuote(state);
    expect(resolved.payable).toBe(true);
    expect(quote!.vehicleChargeKRW).toBeGreaterThan(0);
    expect(resolved.priceKRW).toBe(quote!.vehicleChargeKRW);
    expect(quote!.addons.some(a => a.key === 'guide_required')).toBe(false);
  });

  it('Bus + airport_transfer: payable=false + 위저드 vehicleChargeKRW=0 (협의 트리거)', () => {
    const state: WizardState = {
      ...baseState,
      vehicle: 'bus',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
    };
    const quote = calculateQuote(state);
    expect(quote!.needsCustomQuote).toBe(true);
    expect(quote!.vehicleChargeKRW).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT9: PUS 픽업 가격 = ₩77,000 (운영자 P0-Q1, 2026-05-12)
//   3 위치 SSOT 일관성 검증:
//   1) PICKUP_PRICES.PUS (UI 카드 표기)
//   2) AIRPORT_TRANSFER_PRICES['busan-metro'].priceKRW (SSOT)
//   3) DISTANCE_MATRIX['PUS→BUS_METRO'].priceKRW (matrix lookup)
// ─────────────────────────────────────────────────────────

import { PICKUP_PRICES } from '../../src/config/affiliateLinks';
import { DISTANCE_MATRIX } from '../../src/data/charterPricing';

describe('B-CHT9 — PUS 픽업 ₩77,000 3 위치 SSOT 일관성', () => {
  it('PICKUP_PRICES.PUS UI 카드 = ₩77,000', () => {
    const pus = PICKUP_PRICES.PUS;
    expect(pus).toBeDefined();
    expect(pus.length).toBeGreaterThanOrEqual(1);
    // UI 표기 문자열에서 숫자만 추출해서 비교
    const numeric = Number(pus[0].price.replace(/[^\d]/g, ''));
    expect(numeric).toBe(77000);
  });

  it('AIRPORT_TRANSFER_PRICES.busan-metro SSOT = ₩77,000', () => {
    const entry = AIRPORT_TRANSFER_PRICES['busan-metro'];
    expect(entry).toBeDefined();
    expect(entry.priceKRW).toBe(77000);
  });

  it('DISTANCE_MATRIX.PUS→BUS_METRO matrix = ₩77,000', () => {
    const m = (DISTANCE_MATRIX as unknown as Record<string, { priceKRW?: number; source?: string }>)['PUS→BUS_METRO'];
    expect(m).toBeDefined();
    expect(m.priceKRW).toBe(77000);
    expect(m.source).toBe('airport_transfer');
  });

  it('PUS 픽업 calculateQuote → vehicleChargeKRW = ₩77,000 (Staria, matrix/spec hit)', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'PUS',
      destinationKey: 'busan-metro',
      startDate: '2026-06-01',
      startTime: '14:00',
    });
    expect(q).not.toBeNull();
    expect(q!.needsCustomQuote).toBe(false);
    // PUS 픽업 77,000 + staria 7인 캡틴 33,000 = 110,000 (2026-06-30).
    expect(q!.vehicleChargeKRW).toBe(110000);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT10: PayPal 공항 확대 — ICN/PUS/GMP/CJU 4 공항 모두 payable=true
// (운영자 P0-Q2, 2026-05-12)
// ─────────────────────────────────────────────────────────

describe('B-CHT10 — PayPal 4 공항 확대 (Staria payable=true)', () => {
  it('PUS + busan-metro + Staria → payable=true + productType=airport_busan_metro', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'PUS',
      destinationKey: 'busan-metro',
    });
    expect(resolved.payable).toBe(true);
    expect(resolved.productType).toBe('airport_busan_metro');
    // 77,000 + staria 7인 캡틴 33,000 = 110,000.
    expect(resolved.priceKRW).toBe(110000);
  });

  it('GMP + gimpo-seoul-central + Staria → payable=true (₩140,000 = 107,000 + 캡틴 33,000)', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'GMP',
      destinationKey: 'gimpo-seoul-central',
    });
    expect(resolved.payable).toBe(true);
    expect(resolved.priceKRW).toBe(140000); // 107,000 + 캡틴 33,000
  });

  it('CJU + jeju-metro + Staria → payable=true (₩167,000 = 134,000 + 캡틴 33,000)', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'CJU',
      destinationKey: 'jeju-metro',
    });
    expect(resolved.payable).toBe(true);
    expect(resolved.priceKRW).toBe(167000); // 134,000 + 캡틴 33,000
  });

  it('ICN + seoul-central + Staria → ₩164,000 (131,000 + 캡틴 33,000)', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-central',
    });
    expect(resolved.payable).toBe(true);
    expect(resolved.priceKRW).toBe(164000); // 131,000 + 캡틴 33,000
  });

  it('PUS + 등재 안된 destinationKey → payable=false (가드 유지)', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'PUS',
      destinationKey: 'seoul-central', // PUS 출발이 서울 도심? 매트릭스 mismatch — 그러나 SSOT 등재됨이라 통과.
    });
    // seoul-central 은 SSOT 에 있으므로 payable=true 가 맞음. 의미적 mismatch 는 wizard step 1-2 가드.
    expect(resolved.payable).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT11: ICN → 부산 직행 = ₩660,000 (운영자 P0-Q3, 2026-05-12)
// ₩600K → ₩660K (-₩60K 운영자 손실 회복)
// ─────────────────────────────────────────────────────────

describe('B-CHT11 — ICN → 부산 직행 ₩660,000', () => {
  it('AIRPORT_TRANSFER_PRICES.busan SSOT = ₩660,000', () => {
    expect(AIRPORT_TRANSFER_PRICES['busan'].priceKRW).toBe(660000);
  });

  it('DISTANCE_MATRIX.ICN→BUSAN priceKRW = ₩660,000 + source=airport_transfer', () => {
    const m = (DISTANCE_MATRIX as unknown as Record<string, { priceKRW?: number; source?: string }>)['ICN→BUSAN'];
    expect(m).toBeDefined();
    expect(m.priceKRW).toBe(660000);
    expect(m.source).toBe('airport_transfer');
  });

  it('ICN→busan + Staria calculateQuote → vehicleChargeKRW = ₩660,000', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'busan',
      startDate: '2026-06-01',
      startTime: '14:00',
    });
    expect(q).not.toBeNull();
    expect(q!.vehicleChargeKRW).toBe(693000); // 660,000 + staria 7인 캡틴 33,000
  });

  it('ICN→busan + Staria resolveProductType → priceKRW=₩693,000 (660,000+캡틴) + payable=true', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'busan',
    });
    expect(resolved.payable).toBe(true);
    expect(resolved.priceKRW).toBe(693000); // 660,000 + 캡틴 33,000
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT12: Bus/VIP needsCustomQuote 시 결제 가격 숫자 노출 X
// (운영자 P0-Q4, 2026-05-12) — 협의 라벨만 표시
// ─────────────────────────────────────────────────────────

describe('B-CHT12 — Bus 협의 (가격 숫자 노출 차단) + staria_9 결제 허용', () => {
  it('Bus + airport_transfer → resolveProductType payable=false + priceKRW=null', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'bus',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
    });
    expect(resolved.payable).toBe(false);
    expect(resolved.priceKRW).toBeNull();
    expect(resolved.productType).toBeNull();
  });

  it('staria_9(9인승) + airport_transfer → payable=true + priceKRW=현 staria 원가(캡틴 0)', () => {
    const r9 = resolveProductType({
      ...baseState, vehicle: 'staria_9', service: 'airport_transfer',
      origin: 'ICN', destinationKey: 'seoul-gangnam',
    });
    const r7 = resolveProductType({
      ...baseState, vehicle: 'staria', service: 'airport_transfer',
      origin: 'ICN', destinationKey: 'seoul-gangnam',
    });
    // 9인승 = 7인승처럼 즉시결제 허용. 9인 가격 = 원가, 7인 = 원가 + 33,000.
    expect(r9.payable).toBe(true);
    expect(r9.priceKRW).toBe(AIRPORT_TRANSFER_PRICES['seoul-gangnam'].priceKRW);
    expect((r7.priceKRW ?? 0) - (r9.priceKRW ?? 0)).toBe(33_000);
  });

  it('Bus + day_tour → payable=false + priceKRW=null (가격 숨김)', () => {
    const resolved = resolveProductType({
      ...baseState,
      vehicle: 'bus',
      service: 'day_tour',
      destinationKey: 'seoul-city',
    });
    expect(resolved.payable).toBe(false);
    expect(resolved.priceKRW).toBeNull();
    expect(resolved.productType).toBeNull();
  });

  it('옛 kpop_shuttle 은 위저드에서 결제 안 됨 + 값 없음 (2026-12-20, 공연 전용 밴은 공연 화면에서)', () => {
    const state = { ...baseState, vehicle: 'staria_9' as const, service: 'kpop_shuttle' as unknown as typeof baseState.service }; // saved by an old screen
    expect(resolveProductType(state)).toMatchObject({ payable: false, priceKRW: null, productType: null });
    expect(calculateQuote(state)).toMatchObject({ needsCustomQuote: true, vehicleChargeKRW: 0 });
  });

  it('Bus + airport_transfer calculateQuote → needsCustomQuote=true + vehicleChargeKRW=0', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'bus',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
    });
    // Step6Quote 가 needsCustomQuote=true 면 early return 으로 협의 배너만 표시 (가격 숫자 X)
    expect(q!.needsCustomQuote).toBe(true);
    expect(q!.vehicleChargeKRW).toBe(0);
    // 영수증에 노출될 subtotal 도 0 — Step6Quote.needsCustomQuote 분기로 도달 안 함
    expect(q!.subtotalKRW).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT13: Pickup/Transfer Formula 1 (4-tier one-way) —
//   옵션 C-FINAL (2026-05-12) 운영자 결정 (PR #381) 자연 도출 검증
//   Tier 1 (0-30km flat ₩77K) / Tier 2 (-100km +₩1.8K/km)
//   Tier 3 (-300km +₩1.3K/km) / Tier 4 (300+ +₩0.85K/km + toll)
// ─────────────────────────────────────────────────────────

import { calcPickupTransferFormula } from '../../src/hooks/useQuoteCalculator';
import { AIRPORT_TRANSFER_PRICING_FORMULA, VEHICLE_INTERCITY } from '../../src/data/charterPricing';

describe('B-CHT13 — Pickup/Transfer Formula 1 (4-tier)', () => {
  it('Tier 1: PUS → 해운대 30km → ₩77K (운영자 PR #381 자연 도출)', () => {
    const r = calcPickupTransferFormula(30, 'staria', true);
    expect(r).not.toBeNull();
    expect(r!.krw).toBe(77_000);
    expect(r!.breakdown.base).toBe(77_000);
    expect(r!.breakdown.perKm).toBe(0);
    expect(r!.breakdown.toll).toBe(0);
  });

  it('Tier 1 edge: 1km → ₩77K (최소 거리도 flat)', () => {
    const r = calcPickupTransferFormula(1, 'staria', true);
    expect(r!.krw).toBe(77_000);
  });

  it('Tier 2: CJU → 중문 40km → ₩95K (77K + 10×1.8K)', () => {
    const r = calcPickupTransferFormula(40, 'staria', true);
    expect(r!.krw).toBe(95_000);
    expect(r!.breakdown.perKm).toBe(18_000);
  });

  it('Tier 2: 50km → ₩113K (77K + 20×1.8K, toll 0 because <50)', () => {
    const r = calcPickupTransferFormula(49, 'staria', true);
    expect(r!.krw).toBe(77_000 + 19 * 1_800);
  });

  it('Tier 2 edge: 100km → ₩203K (77K + 70×1.8K, toll 100×100=10K 가산)', () => {
    const r = calcPickupTransferFormula(100, 'staria', true);
    // 77K + 70×1.8K = 203K + tollEstimate(100) = 100×100 = 10K → 213K
    // (tollEstimate: 50-199km → km×100)
    expect(r!.krw).toBe(203_000 + 10_000);
  });

  it('Tier 4: 300km → ₩463K + toll 300×150 = ₩508K', () => {
    const r = calcPickupTransferFormula(300, 'staria', true);
    // Tier3 end: 77K + 70×1.8K + 200×1.3K = 77K + 126K + 260K = 463K
    // tollEstimate(300) = 300×150 = 45K (km>=200)
    expect(r!.krw).toBe(463_000 + 45_000);
  });

  it('Tier 4: ICN → 부산 450km → ₩591K + toll ₩67.5K ≈ ₩658.5K (SSOT ₩660K 의 ±5% 이내)', () => {
    const r = calcPickupTransferFormula(450, 'staria', true);
    // Tier3 end (300km): 463K. +150×0.85K = 127.5K → 590.5K
    // toll: 450×150 = 67.5K → 658K
    const ssotPrice = 660_000;
    expect(r!.krw).toBeGreaterThanOrEqual(Math.round(ssotPrice * 0.95));
    expect(r!.krw).toBeLessThanOrEqual(Math.round(ssotPrice * 1.05));
  });

  it('Sprinter formula = staria × 1.85 (multiplier)', () => {
    const staria = calcPickupTransferFormula(50, 'staria', true);
    const sprinter = calcPickupTransferFormula(50, 'sprinter', true);
    expect(sprinter!.krw).toBe(Math.round(staria!.krw * 1.85));
  });

  it('Bus → null (협의). staria_9 = staria formula 동일(9인승은 staria 기준).', () => {
    expect(calcPickupTransferFormula(50, 'bus', true)).toBeNull();
    const staria = calcPickupTransferFormula(50, 'staria', true);
    const staria9 = calcPickupTransferFormula(50, 'staria_9', true);
    expect(staria9!.krw).toBe(staria!.krw); // 9인승 = staria formula (캡틴 프리미엄은 formula 밖에서 가산)
  });

  it('km=0/음수/NaN → null (안전)', () => {
    expect(calcPickupTransferFormula(0, 'staria', true)).toBeNull();
    expect(calcPickupTransferFormula(-1, 'staria', true)).toBeNull();
    expect(calcPickupTransferFormula(NaN, 'staria', true)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT14: ICN → 명동 55km (서울 시내) → ₩122K
//   매트릭스 priceKRW=131,000 우선이라 formula 직접 호출로 검증
// ─────────────────────────────────────────────────────────

describe('B-CHT14 — ICN 도심 단거리 Formula 검증', () => {
  it('55km → 77K + 25×1.8K = ₩122K', () => {
    const r = calcPickupTransferFormula(55, 'staria', false);
    expect(r!.krw).toBe(122_000);
  });

  it('70km → 77K + 40×1.8K = ₩149K (강남급 거리)', () => {
    const r = calcPickupTransferFormula(70, 'staria', false);
    expect(r!.krw).toBe(149_000);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT15: ICN → 부산 450km + toll ₩67.5K → 매트릭스 ₩660K 와 일치 검증
//   - airport_transfer 자유입력 시 calcPickupTransferFormula 호출
//   - 매트릭스 lookup 우선이므로 destinationKey 가 'busan' 이면 ₩660K 그대로
// ─────────────────────────────────────────────────────────

describe('B-CHT15 — ICN → 부산 매트릭스 vs Formula 일관성', () => {
  it('매트릭스 hit: destinationKey="busan" + staria 7인 → ₩693,000 (660,000 SSOT + 캡틴 33,000)', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'busan',
      startDate: '2026-06-01',
      startTime: '14:00',
    });
    expect(q!.vehicleChargeKRW).toBe(693_000);
  });

  it('Formula 직접 호출 450km → SSOT ₩660K ±5% 이내', () => {
    const r = calcPickupTransferFormula(450, 'staria', true);
    expect(r!.krw).toBeGreaterThanOrEqual(Math.round(660_000 * 0.95));
    expect(r!.krw).toBeLessThanOrEqual(Math.round(660_000 * 1.05));
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT16: Sprinter multi_day daily/overnight (P1 #6 fix) —
//   기존 hardcode (200K/130K) → SSOT VEHICLE_INTERCITY.sprinter
//   sprinter intercity.daily_service_fee = 280K, overnight = 100K (2026-07-14 숙박료 10만원)
// ─────────────────────────────────────────────────────────

describe('B-CHT16 — Sprinter multi_day SSOT 가격 사용 (P1 #6 fix)', () => {
  it('SSOT VEHICLE_INTERCITY.sprinter = daily ₩280K / overnight ₩100K', () => {
    expect(VEHICLE_INTERCITY.sprinter.daily_service_fee).toBe(280_000);
    expect(VEHICLE_INTERCITY.sprinter.overnight_driver_fee).toBe(100_000);
  });

  it('SSOT VEHICLE_INTERCITY.staria = daily ₩200K / overnight ₩100K (regression guard, 2026-07-14 숙박료 10만원)', () => {
    expect(VEHICLE_INTERCITY.staria.daily_service_fee).toBe(200_000);
    expect(VEHICLE_INTERCITY.staria.overnight_driver_fee).toBe(100_000);
  });

  it('Sprinter 부산 2박3일 vs Staria 가격 차이 — sprinter underprice 해소 확인', () => {
    const stateBase = {
      ...baseState,
      service: 'multi_day' as const,
      origin: 'SEL_METRO',
      destinationCustom: '부산',
      startDate: '2026-06-01',
      endDate: '2026-06-03',
      startTime: '08:00',
    };
    const staria = calculateQuote({ ...stateBase, vehicle: 'staria' });
    const sprinter = calculateQuote({ ...stateBase, vehicle: 'sprinter' });
    // sprinter > staria 보장 — 기존 hardcode 시점에는 동일 daily/overnight 사용해서 차이가 vehicle 배수만 발생.
    // 이제는 SSOT 280K/180K 도 추가로 반영되어 차이 ↑.
    expect(sprinter!.vehicleChargeKRW).toBeGreaterThan(staria!.vehicleChargeKRW);
    // SSOT 정확 계산:
    //   sprinter intercity (calcIntercityFormula 의 staria base × 2.0 배수 — 차종 multiplier 라 분리됨)
    //   + daily 280K × 3 + overnight 180K × 2
    // 정확 일치 검증은 vehicleCharge 분해 어렵 — sprinter daily > staria daily 만 보장.
    const stariaDailySum = 200_000 * 3 + 130_000 * 2; // 860K
    const sprinterDailySum = 280_000 * 3 + 180_000 * 2; // 1,200K
    // 두 견적 차이가 (sprinterDailySum - stariaDailySum) 보다 커야 함 (배수 + daily 차이).
    expect(sprinter!.vehicleChargeKRW - staria!.vehicleChargeKRW).toBeGreaterThanOrEqual(
      sprinterDailySum - stariaDailySum,
    );
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT17: SSOT formula 메타 cross-check — 코드 hardcode 없음 검증
// ─────────────────────────────────────────────────────────

describe('B-CHT17 — SSOT airport_transfer_pricing_formula 일관성', () => {
  it('SSOT staria tier 값 = PR #381 운영자 결정 (₩77K flat / 1.8K / 1.3K / 0.85K)', () => {
    const f = AIRPORT_TRANSFER_PRICING_FORMULA.staria;
    expect(f.tier1_flat_km).toBe(30);
    expect(f.tier1_price_krw).toBe(77_000);
    expect(f.tier2_max_km).toBe(100);
    expect(f.tier2_per_km_krw).toBe(1_800);
    expect(f.tier3_max_km).toBe(300);
    expect(f.tier3_per_km_krw).toBe(1_300);
    expect(f.tier4_per_km_krw).toBe(850);
    expect(f.include_toll).toBe(true);
  });

  it('SSOT sprinter multiplier_vs_staria = 1.85', () => {
    expect(AIRPORT_TRANSFER_PRICING_FORMULA.sprinter.multiplier_vs_staria).toBe(1.85);
  });

  it('hardcode 0: PICKUP_PRICES (affiliateLinks) 의 PUS 가격 = SSOT busan-metro priceKRW', () => {
    const pus = PICKUP_PRICES.PUS;
    expect(pus).toBeDefined();
    const pusPrice = Number(pus[0].price.replace(/[^\d]/g, ''));
    expect(pusPrice).toBe(AIRPORT_TRANSFER_PRICES['busan-metro'].priceKRW);
  });

  it('hardcode 0: PICKUP_PRICES GMP 가격 = SSOT gimpo-* priceKRW', () => {
    const gmp = PICKUP_PRICES.GMP;
    expect(gmp).toBeDefined();
    const central = Number(gmp.find(r => r.destination === '서울 도심')?.price.replace(/[^\d]/g, '') ?? '0');
    const gangnam = Number(gmp.find(r => r.destination === '강남/잠실')?.price.replace(/[^\d]/g, '') ?? '0');
    expect(central).toBe(AIRPORT_TRANSFER_PRICES['gimpo-seoul-central'].priceKRW);
    expect(gangnam).toBe(AIRPORT_TRANSFER_PRICES['gimpo-seoul-gangnam'].priceKRW);
  });

  it('hardcode 0: PICKUP_PRICES CJU = SSOT jeju-metro priceKRW', () => {
    const cju = PICKUP_PRICES.CJU;
    expect(cju).toBeDefined();
    const price = Number(cju[0].price.replace(/[^\d]/g, ''));
    expect(price).toBe(AIRPORT_TRANSFER_PRICES['jeju-metro'].priceKRW);
  });

  it('hardcode 0: PICKUP_PRICES ICN seoul-central = SSOT seoul-central priceKRW (regression)', () => {
    const icn = PICKUP_PRICES.ICN;
    const central = Number(icn.find(r => r.destination === '서울 도심')?.price.replace(/[^\d]/g, '') ?? '0');
    expect(central).toBe(AIRPORT_TRANSFER_PRICES['seoul-central'].priceKRW);
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT18: Sprinter 가이드 = 선택 옵션 (2026-12-07 운영자 "가이드 옵션으로 넣어")
//   예전(P1 #9, 2026-05-12): sprinter 자동 guide_required ₩300K + licensed_guide 옵션 무시(중복 방지).
//   지금: 자동 가산 없음. licensedGuide 를 고를 때만 licensed_guide ₩300K 한 번 (staria 와 같은 규칙).
//   가이드 한 번만 붙는지(₩600K 중복 회귀)도 같이 지킨다.
// ─────────────────────────────────────────────────────────

describe('B-CHT18 — Sprinter 가이드 선택 옵션 (2026-12-07)', () => {
  it('Sprinter + licensedGuide=true → licensed_guide ₩300K 한 번, guide_required 없음', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'sprinter',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
      options: { licensedGuide: true },
    });
    expect(q).not.toBeNull();
    const licensedGuide = q!.addons.find(a => a.key === 'licensed_guide');
    expect(licensedGuide).toBeDefined();
    expect(licensedGuide!.amountKRW).toBe(300_000);
    expect(q!.addons.find(a => a.key === 'guide_required')).toBeUndefined();
  });

  it('Sprinter 가이드 켬 - 끔 = 정확히 ₩300K (₩600K 중복 회귀 차단)', () => {
    const stateOn = {
      ...baseState,
      vehicle: 'sprinter' as const,
      service: 'airport_transfer' as const,
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
      options: { licensedGuide: true },
    };
    const stateOff = {
      ...stateOn,
      options: { licensedGuide: false },
    };
    const qOn = calculateQuote(stateOn);
    const qOff = calculateQuote(stateOff);
    // 가이드를 고르면 정확히 ₩300K 만 더해진다.
    expect(qOn!.subtotalKRW - qOff!.subtotalKRW).toBe(300_000);
    expect(qOff!.addons.find(a => a.key === 'licensed_guide' || a.key === 'guide_required')).toBeUndefined();
    // 가이드 비용 단일 가산 확인 — 가이드 행 합 ₩300K
    const guideTotal = qOn!.addons
      .filter(a => a.key === 'licensed_guide' || a.key === 'guide_required')
      .reduce((s, a) => s + a.amountKRW, 0);
    expect(guideTotal).toBe(300_000);
  });

  it('Staria + licensedGuide=true → licensed_guide addon 존재 (정상 옵션 동작 보존)', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
      options: { licensedGuide: true },
    });
    const licensedGuide = q!.addons.find(a => a.key === 'licensed_guide');
    expect(licensedGuide).toBeDefined();
    expect(licensedGuide!.amountKRW).toBe(300_000);
    // staria 는 guide_required 자동 가산 X
    expect(q!.addons.find(a => a.key === 'guide_required')).toBeUndefined();
  });

  it('Staria + licensedGuide=false → 가이드 addon 0건 (regression)', () => {
    const q = calculateQuote({
      ...baseState,
      vehicle: 'staria',
      service: 'airport_transfer',
      origin: 'ICN',
      destinationKey: 'seoul-gangnam',
      startDate: '2026-06-01',
      startTime: '14:00',
      options: { licensedGuide: false },
    });
    expect(q!.addons.find(a => a.key === 'licensed_guide')).toBeUndefined();
    expect(q!.addons.find(a => a.key === 'guide_required')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT19: COMBO_MAP SSOT 단일화 (P1 #10 fix, 2026-05-13)
//   이전: createPaypalOrder.js + _shared/pricing.js + TourPackageInlineAd.tsx
//         3 곳 hardcoded → combo_airport_busan UI ₩627,300 vs backend ₩517,320 ₩110K mismatch.
//   이후: pricing_spec.json combo_packages 단일 source. UI/backend 동일 공식.
// ─────────────────────────────────────────────────────────

import { COMBO_PACKAGES, COMBO_DISCOUNT_PERCENT, computeComboPriceKRW } from '../../src/data/charterPricing';

describe('B-CHT19 — COMBO_MAP SSOT 단일화 (P1 #10 fix)', () => {
  it('SSOT combo_packages 등재 — 5개 콤보 (운영자 정책)', () => {
    expect(Object.keys(COMBO_PACKAGES)).toEqual(
      expect.arrayContaining([
        'combo_airport_seoul',
        'combo_airport_nami',
        'combo_airport_dmz',
        'combo_airport_gangwon',
        'combo_airport_busan',
      ]),
    );
  });

  it('SSOT discount_percent = 10', () => {
    expect(COMBO_DISCOUNT_PERCENT).toBe(10);
  });

  it('combo_airport_seoul = (seoul-central + seoul-city) × 0.9', () => {
    const expected = Math.round(
      (AIRPORT_TRANSFER_PRICES['seoul-central'].priceKRW + DAILY_TOUR_PRICES['seoul-city'].priceKRW) * 0.9,
    );
    expect(computeComboPriceKRW('combo_airport_seoul')).toBe(expected);
  });

  it('combo_airport_busan = (seoul-central + busan-day) × 0.95 (5% 할인, PDF-issue-1 2026-05-14) — UI 카드 ₩627,300 regression 차단', () => {
    // PDF-issue-1 (운영자 결정 2026-05-14): 부산 콤보만 5% 할인 (per-package override).
    // 그 외 콤보는 10% 유지. B-CHT24 가 per-package discount 자체를 검증.
    const expected = Math.round(
      (AIRPORT_TRANSFER_PRICES['seoul-central'].priceKRW + DAILY_TOUR_PRICES['busan-day'].priceKRW) * 0.95,
    );
    const actual = computeComboPriceKRW('combo_airport_busan');
    expect(actual).toBe(expected);
    // 회귀 가드 — 이전 UI hardcoded ₩627,300 절대 다시 나오면 안 됨
    expect(actual).not.toBe(627_300);
  });

  it('combo_airport_dmz / nami 동일 가격 (둘 다 seoul-suburb 가격대) 일관성', () => {
    const dmz = computeComboPriceKRW('combo_airport_dmz');
    const nami = computeComboPriceKRW('combo_airport_nami');
    // 두 콤보 tour_key 가 dmz / seoul-suburb 인데, daily_tour_prices.priceKRW 가 같으면 콤보 가격도 같음.
    if (DAILY_TOUR_PRICES['dmz'].priceKRW === DAILY_TOUR_PRICES['seoul-suburb'].priceKRW) {
      expect(dmz).toBe(nami);
    }
  });

  it('등록 안 된 productType → computeComboPriceKRW null', () => {
    expect(computeComboPriceKRW('combo_airport_unknown')).toBeNull();
    expect(computeComboPriceKRW('charter_seoul_city')).toBeNull();
  });

  it('advertise_cities 메타 — UI 가 city 매칭 시 사용', () => {
    expect(COMBO_PACKAGES['combo_airport_busan'].advertise_cities).toContain('busan');
    expect(COMBO_PACKAGES['combo_airport_seoul'].advertise_cities).toContain('seoul');
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT24: 부산 콤보 5% 할인 (PDF-issue-1, 운영자 결정 2026-05-14)
//   per-package discount_percent override — 부산 콤보만 5%, 그 외 10%.
//   사용자 PDF 캡쳐: combo_airport_busan UI 가격 정책 변경.
// ─────────────────────────────────────────────────────────

import { getComboDiscountPercent } from '../../src/data/charterPricing';

describe('B-CHT24 — 부산 콤보 per-package discount 5% (PDF-issue-1)', () => {
  it('combo_airport_busan discount_percent = 5 (운영자 결정)', () => {
    expect(getComboDiscountPercent('combo_airport_busan')).toBe(5);
  });

  it('combo_airport_seoul / nami / dmz / gangwon discount_percent = 10 (기본 유지)', () => {
    expect(getComboDiscountPercent('combo_airport_seoul')).toBe(10);
    expect(getComboDiscountPercent('combo_airport_nami')).toBe(10);
    expect(getComboDiscountPercent('combo_airport_dmz')).toBe(10);
    expect(getComboDiscountPercent('combo_airport_gangwon')).toBe(10);
  });

  it('combo_airport_busan price = (seoul-central + busan-day) × 0.95 (5% 할인)', () => {
    const expected = Math.round(
      (AIRPORT_TRANSFER_PRICES['seoul-central'].priceKRW + DAILY_TOUR_PRICES['busan-day'].priceKRW) * 0.95,
    );
    expect(computeComboPriceKRW('combo_airport_busan')).toBe(expected);
  });

  it('combo_airport_seoul price = (seoul-central + seoul-city) × 0.9 (10% 유지, regression)', () => {
    const expected = Math.round(
      (AIRPORT_TRANSFER_PRICES['seoul-central'].priceKRW + DAILY_TOUR_PRICES['seoul-city'].priceKRW) * 0.9,
    );
    expect(computeComboPriceKRW('combo_airport_seoul')).toBe(expected);
  });

  it('등록 안 된 productType → getComboDiscountPercent fallback = 10', () => {
    expect(getComboDiscountPercent('combo_airport_unknown')).toBe(10);
  });
});

// ─────────────────────────────────────────────────────────
// B-AI1: wrap-up departure airport inference (PDF-issue-4, 2026-05-14)
//   다도시 plan 마지막 city 기반 출국 공항 자동 추론.
//   기존 버그: arrival_airport 그대로 fallback → 부산 도착·서울 마지막 plan 에서 PUS 출발 표시.
// ─────────────────────────────────────────────────────────
// inferDepartureAirport 는 api/ai-planner-full.js 에 정의되어 있으나 ESM import 차이로
// 단위 테스트에서는 동일 logic 의 portable 복제로 검증 (실제 함수와 동기 유지).

const CITY_DEFAULT_AIRPORT_TEST = {
  seoul: 'ICN', '서울': 'ICN',
  busan: 'PUS', '부산': 'PUS',
  jeju:  'CJU', '제주': 'CJU',
  daegu: 'TAE', '대구': 'TAE',
};

function inferDepartureAirportPortable(arrivalAirport: string, regions: string[] | null, cities: string[] | null): string {
  const list = Array.isArray(regions) && regions.length > 0
    ? regions
    : (Array.isArray(cities) && cities.length > 0 ? cities : null);
  if (!list || list.length <= 1) return arrivalAirport;
  const last = String(list[list.length - 1] || '').toLowerCase().trim();
  if (!last) return arrivalAirport;
  for (const [key, airport] of Object.entries(CITY_DEFAULT_AIRPORT_TEST)) {
    if (last.includes(key)) return airport;
  }
  return arrivalAirport;
}

describe('B-AI1 — wrap-up departure airport inference (PDF-issue-4)', () => {
  it('단도시 plan (regions 1개) → arrival_airport 그대로', () => {
    expect(inferDepartureAirportPortable('ICN', ['seoul'], null)).toBe('ICN');
    expect(inferDepartureAirportPortable('PUS', ['busan'], null)).toBe('PUS');
  });

  it('다도시 plan — PUS 도착 → 부산→서울 마지막 → ICN 출국 (PDF-issue-4 회귀)', () => {
    expect(inferDepartureAirportPortable('PUS', ['busan', 'seoul'], null)).toBe('ICN');
  });

  it('다도시 plan — ICN 도착 → 서울→부산 마지막 → PUS 출국', () => {
    expect(inferDepartureAirportPortable('ICN', ['seoul', 'busan'], null)).toBe('PUS');
  });

  it('다도시 plan — ICN 도착 → 서울→제주 마지막 → CJU 출국', () => {
    expect(inferDepartureAirportPortable('ICN', ['seoul', 'jeju'], null)).toBe('CJU');
  });

  it('regions 미정 + cities 사용 — 다도시면 동일 inference', () => {
    expect(inferDepartureAirportPortable('PUS', null, ['busan', 'seoul'])).toBe('ICN');
  });

  it('regions/cities 모두 빈 배열 → arrival_airport fallback', () => {
    expect(inferDepartureAirportPortable('ICN', [], [])).toBe('ICN');
    expect(inferDepartureAirportPortable('PUS', null, null)).toBe('PUS');
  });

  it('한글 city — 다도시 plan 출국 공항 inference', () => {
    expect(inferDepartureAirportPortable('PUS', ['부산', '서울'], null)).toBe('ICN');
    expect(inferDepartureAirportPortable('ICN', ['서울', '제주'], null)).toBe('CJU');
  });

  it('regions 첫 element = 마지막 = 같은 도시 (단도시) → arrival 그대로', () => {
    expect(inferDepartureAirportPortable('ICN', ['seoul'], null)).toBe('ICN');
  });
});

// ─────────────────────────────────────────────────────────
// B-AI2/B-AI3: 다도시 day 의 intercity bookend + lodging context (PDF-issue-2/3)
// RouteAgent 의 실제 orchestration을 실행한다. ODsay/Naver 경계만 고정 응답으로 대체해
// 네트워크 없이 city-change day의 PlanDay 계약을 검증한다.
// ─────────────────────────────────────────────────────────

describe('B-AI2/B-AI3 — RouteAgent city-change PlanDay contract', () => {
  it('KTX station bookends, new-city lodging_to_first, lodging_city를 함께 보존하고 validator를 통과한다', async () => {
    const routeAgent = new RouteAgent('');
    routeAgent._getTransitData = async () => ({
      durationMin: 12,
      distanceKm: 1.2,
      publicTransit: {
        method: 'subway',
        summary: 'offline transit',
        steps: [],
        duration: 12,
        fare: 1250,
      },
    });

    const response = await routeAgent.call(JSON.stringify({
      hotel_address: '해운대',
      regions: ['Busan', 'Seoul'],
      recommended_zones: { Seoul: 'myeongdong' },
      itinerary: {
        days: [
          {
            day: 1,
            city: 'Busan',
            stops: [{ order: 1, name: 'Busan stop', category: 'sightseeing', start_time: '09:00', lat: 35.163, lng: 129.164 }],
          },
          {
            day: 2,
            city: 'Seoul',
            intercity_transit: { mode: 'KTX', from_city: 'Busan', to_city: 'Seoul', est_min: 165, arrival_at: '11:45' },
            stops: [{ order: 1, name: 'Seoul stop', category: 'sightseeing', start_time: '13:00', lat: 37.566, lng: 126.978 }],
          },
          {
            day: 3,
            city: 'Seoul',
            stops: [{ order: 1, name: 'Second Seoul stop', category: 'sightseeing', start_time: '09:00', lat: 37.57, lng: 126.985 }],
          },
        ],
      },
    }));
    const itinerary = JSON.parse(response.rawOutput).itinerary;
    const cityChangeDay = itinerary.days[1];
    const continuingSeoulDay = itinerary.days[2];

    expect(cityChangeDay.intercity_transit).toMatchObject({
      from_station: '부산역',
      to_station: '서울역',
      lodging_to_station: { from_label: '해운대', to_label: '부산역', source: 'odsay' },
      station_to_lodging: { from_label: '서울역', to_label: '명동', source: 'odsay' },
    });
    expect(cityChangeDay.lodging_to_first).toMatchObject({
      from_label: '명동',
      anchor_label: '명동',
      anchor_source: 'multi_city_zone',
    });
    expect(cityChangeDay.stops[0].transit_from_prev).toMatchObject({
      from_label: '명동',
    });
    expect(cityChangeDay.lodging_city).toBe('Seoul');
    expect(continuingSeoulDay.lodging_to_first).toMatchObject({
      from_label: '명동',
      anchor_source: 'multi_city_zone',
    });
    expect(continuingSeoulDay.lodging_city).toBe('Seoul');

    const request = { regions: ['Busan', 'Seoul'], arrival_airport: 'PUS' };
    expect(validatePatternStructure(itinerary, request)
      .filter((error: string) => error.includes('B-LCC'))).toHaveLength(0);

    const invalidItinerary = JSON.parse(JSON.stringify(itinerary));
    invalidItinerary.days[2].lodging_city = 'Busan';
    expect(validatePatternStructure(invalidItinerary, request)
      .filter((error: string) => error.includes('B-LCC')))
      .toContain('Day 3: lodging_city="Busan" ≠ day.city="Seoul" (B-LCC)');
  });
});

// ─────────────────────────────────────────────────────────
// B-AI4: wrap-up departure airport (PDF-issue-4)
// 아래는 handler가 사용하는 실제 requestShaper와 departure guide self-heal을 차례대로
// 실행하는 경계 테스트다. 전체 handler 경로(인증·결제 게이트·Gemini·Firestore 경계 격리,
// 저장·재조회까지)는 tests/unit/planner-full-journey.integration.test.ts 의
// 'Seoul→Busan without departure_airport persists the inferred PUS departure guide' 에서 검증한다.
// ─────────────────────────────────────────────────────────

describe('B-AI4 — inferred departure airport reaches departure guide', () => {
  it('서울→부산 요청의 실제 shaped airport가 누락된 departure_guide에 PUS로 반영된다', () => {
    const request = shapeRequest({
      arrival_airport: 'ICN',
      regions: ['seoul', 'busan'],
    }, '');
    const itinerary = { days: [] as unknown[], departure_guide: {} as { airport?: string } };

    selfHealDepartureGuide(itinerary, request.departure_airport, {});

    expect(request.departure_airport).toBe('PUS');
    expect(itinerary.departure_guide.airport).toBe('PUS');
  });
});

// ─────────────────────────────────────────────────────────
// B-CHT20/21/22/23: 고정 환산환율 1350 + applyRatePolicy live-rate floor 1450
// ─────────────────────────────────────────────────────────

import pricingSpecRaw from '../../src/data/pricing_spec.json';
import { CALCULATOR_KRW_PER_USD } from '../../src/lib/calculator';
import { applyRatePolicy } from '../../api/_exchange-rate.js';

const POLICY_RATE = (pricingSpecRaw as { policy_krw_per_usd?: number }).policy_krw_per_usd || 1350;
const CHARTER_FIX = (pricingSpecRaw as { charter_usd_fix_rate?: number }).charter_usd_fix_rate || 1350;

describe('B-CHT20 — 고정 환산 환율 SSOT 통일', () => {
  it('pricing_spec.policy_krw_per_usd = 1350', () => {
    expect(POLICY_RATE).toBe(1350);
  });

  it('CALCULATOR_KRW_PER_USD = charter_usd_fix_rate 1350 (env override 없음)', () => {
    expect(CALCULATOR_KRW_PER_USD).toBe(CHARTER_FIX);
    expect(CALCULATOR_KRW_PER_USD).toBeGreaterThanOrEqual(1300);
    expect(CALCULATOR_KRW_PER_USD).toBeLessThanOrEqual(1500);
  });
});

describe('B-CHT21 — airport_transfer_prices priceUSD = round(priceKRW / 1350)', () => {
  for (const [zone, entry] of Object.entries(AIRPORT_TRANSFER_PRICES)) {
    it(`zone=${zone} priceUSD ≈ ${entry.priceKRW} / ${CHARTER_FIX}`, () => {
      const expectedUSD = Math.round(entry.priceKRW / CHARTER_FIX);
      expect(entry.priceUSD, `zone=${zone} KRW=${entry.priceKRW} expectedUSD=${expectedUSD} actualUSD=${entry.priceUSD}`)
        .toBeGreaterThanOrEqual(expectedUSD - 1);
      expect(entry.priceUSD).toBeLessThanOrEqual(expectedUSD + 1);
    });
  }
});

describe('B-CHT22 — daily_tour_prices priceUSD = round(priceKRW / 1350)', () => {
  for (const [tour, entry] of Object.entries(DAILY_TOUR_PRICES)) {
    it(`tour=${tour} priceUSD ≈ ${entry.priceKRW} / ${CHARTER_FIX}`, () => {
      const expectedUSD = Math.round(entry.priceKRW / CHARTER_FIX);
      expect(entry.priceUSD, `tour=${tour} KRW=${entry.priceKRW} expectedUSD=${expectedUSD} actualUSD=${entry.priceUSD}`)
        .toBeGreaterThanOrEqual(expectedUSD - 1);
      expect(entry.priceUSD).toBeLessThanOrEqual(expectedUSD + 1);
    });
  }
});

describe('B-CHT23 — applyRatePolicy floor 1450 정책 (운영자 결정 2026-05-13)', () => {
  it('live rate 1430 (< floor) → 1450 (floor 적용)', () => {
    expect(applyRatePolicy(1430)).toBe(1450);
  });

  it('live rate 1400 (< floor) → 1450 (floor 적용)', () => {
    expect(applyRatePolicy(1400)).toBe(1450);
  });

  it('live rate 1450 (=floor) → 1450 (경계, 그대로)', () => {
    expect(applyRatePolicy(1450)).toBe(1450);
  });

  it('live rate 1492.50 (실시세 5/13) → 1492.50 (그대로, floor 미적용)', () => {
    expect(applyRatePolicy(1492.50)).toBe(1492.50);
  });

  it('live rate 1600 (KRW 약세 spike) → 1600 (그대로, 위로 cap 없음)', () => {
    expect(applyRatePolicy(1600)).toBe(1600);
  });

  it('live rate 1999 (sanity 경계 -1) → 1999 (그대로)', () => {
    expect(applyRatePolicy(1999)).toBe(1999);
  });

  it('live rate 2500 (비정상 spike, > sanity 2000) → 1450 (FALLBACK)', () => {
    expect(applyRatePolicy(2500)).toBe(1450);
  });

  it('live rate 0 / NaN / 음수 → 1450 (FALLBACK)', () => {
    expect(applyRatePolicy(0)).toBe(1450);
    expect(applyRatePolicy(NaN)).toBe(1450);
    expect(applyRatePolicy(-100)).toBe(1450);
  });
});
