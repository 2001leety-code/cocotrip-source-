/**
 * 차터 transfer 가격 backend SSOT + 프론트 일치 가드.
 * 2026-06-05 통일: 옛 km×1500 폐기 → 4-tier(톨 포함) ‖ 매트릭스 priceKRW × 차종 × 편도5%/왕복(×2)10%.
 * 운영자 확정: ICN→강남(priceKRW 145,600) 편도 ₩138,320 / 왕복 ₩262,080. (VAT 는 curatedKRW 에 내장.)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  calcTransferQuote as feQuote,
  fourTierStariaKRW as feFourTier,
  curatedStariaKRW as feCurated,
} from '../../src/lib/transferQuote';
import {
  calcTransferQuote as beQuote,
  fourTierStariaKRW as beFourTier,
  curatedStariaKRW as beCurated,
  resolveTransferCheckoutKrw,
  estimateTransferCostKrw,
} from '../../api/_shared/charter-transfer-price.js';

const SPEC = JSON.parse(readFileSync(join(process.cwd(), 'api/_pricing_spec.json'), 'utf-8'));

describe('calcTransferQuote — 운영자 확정값 (ICN→강남 curatedKRW 145,600)', () => {
  it('편도 staria → 138,320 (145,600 −5%)', () => {
    const q = beQuote({ curatedKRW: 145_600, tripType: 'oneway', vehicle: 'staria' })!;
    expect(q.vehicleBase).toBe(145_600);
    expect(q.tripBase).toBe(145_600);
    expect(q.couponPct).toBe(5);
    expect(q.coupon).toBe(7_280);
    expect(q.total).toBe(138_320);
  });
  it('왕복 staria → 262,080 (145,600 ×2 −10%)', () => {
    const q = beQuote({ curatedKRW: 145_600, tripType: 'roundtrip', vehicle: 'staria' })!;
    expect(q.tripBase).toBe(291_200);
    expect(q.couponPct).toBe(10);
    expect(q.coupon).toBe(29_120);
    expect(q.total).toBe(262_080);
  });
  it('스프린터 ×2 (편도) → 276,640', () => {
    const q = beQuote({ curatedKRW: 145_600, tripType: 'oneway', vehicle: 'sprinter' })!;
    expect(q.vehicleBase).toBe(291_200);
    expect(q.total).toBe(276_640);
  });
  it('bus/vip / 0원 → null', () => {
    expect(beQuote({ curatedKRW: 145_600, tripType: 'oneway', vehicle: 'bus' })).toBeNull();
    expect(beQuote({ curatedKRW: 0, tripType: 'oneway', vehicle: 'staria' })).toBeNull();
  });
});

describe('fourTierStariaKRW — 4-tier + 톨 (VAT 내장)', () => {
  it('tier1 ≤30km flat 77,000 (토클 0)', () => {
    expect(beFourTier(SPEC, 25)).toBe(77_000);
    expect(beFourTier(SPEC, 30)).toBe(77_000);
  });
  it('tier2 65km → 140,000 + 톨 6,500 = 146,500', () => {
    expect(beFourTier(SPEC, 65)).toBe(146_500); // 77,000 + 35×1,800 + 65×100
  });
  it('tier3 120km → 229,000 + 톨 12,000 = 241,000', () => {
    expect(beFourTier(SPEC, 120)).toBe(241_000); // 77,000 + 70×1,800 + 20×1,300 + 120×100
  });
  it('tier4 450km → 590,500 + 톨 67,500 = 658,000', () => {
    expect(beFourTier(SPEC, 450)).toBe(658_000); // ...+ 150×850 + 450×150
  });
});

describe('curatedStariaKRW — priceKRW 우선 ‖ 4-tier 폴백', () => {
  it('큐레이션 zone (priceKRW) 우선: ICN→강남 = 145,600', () => {
    expect(beCurated(SPEC, 'ICN', 'SEL_GANGNAM')).toBe(145_600);
  });
  it('priceKRW 없는 경로 → 4-tier: CJU→SEOGWIPO(40km) = 95,000', () => {
    expect(beCurated(SPEC, 'CJU', 'SEOGWIPO')).toBe(95_000); // 77,000 + 10×1,800
  });
  it('matrix 미존재 → null (협의)', () => {
    expect(beCurated(SPEC, 'ICN', 'VOID_CITY')).toBeNull();
  });
});

describe('transfer 프론트 == 백엔드 (byte-identical 풀파이프라인)', () => {
  // 4-tier 산식 일치
  for (const km of [25, 65, 120, 210, 450]) {
    it(`fourTier ${km}km`, () => {
      expect(feFourTier(km)).toBe(beFourTier(SPEC, km));
    });
  }
  // curated + quote 일치 (실 경로)
  const routes: [string, string][] = [
    ['ICN', 'SEL_GANGNAM'], ['GMP', 'SEL_METRO'], ['SEL_METRO', 'BUSAN'], ['ICN', 'BUSAN'], ['CJU', 'JEJU_METRO'],
  ];
  for (const [o, d] of routes) {
    for (const vehicle of ['staria', 'sprinter']) {
      for (const tripType of ['oneway', 'roundtrip'] as const) {
        it(`${o}→${d} ${vehicle} ${tripType}`, () => {
          const c = feCurated(o, d);
          expect(c).toBe(beCurated(SPEC, o, d));
          if (c == null) return;
          expect(feQuote({ curatedKRW: c, tripType, vehicle })).toEqual(
            beQuote({ curatedKRW: c, tripType, vehicle }),
          );
        });
      }
    }
  }
});

describe('resolveTransferCheckoutKrw — 결제 게이트', () => {
  const body = { originKey: 'ICN', destKey: 'SEL_GANGNAM', tripType: 'oneway', vehicle: 'staria' };
  it('플래그 OFF → null', () => {
    expect(resolveTransferCheckoutKrw(SPEC, body, false)).toBeNull();
  });
  it('플래그 ON + 큐레이션 경로 → 169,670 (편도, staria 7인 캡틴 +33,000)', () => {
    // 145,600(curated) + 33,000(캡틴) = 178,600 → 편도 쿠폰 5% −8,930 = 169,670 (2026-06-30 캡틴프리미엄 반영).
    expect(resolveTransferCheckoutKrw(SPEC, body, true)).toBe(169_670);
  });
  it('matrix 미존재 → null', () => {
    expect(resolveTransferCheckoutKrw(SPEC, { ...body, destKey: 'VOID' }, true)).toBeNull();
  });
  it('client km/priceKRW 변조 무시 (backend matrix 권위)', () => {
    const honest = resolveTransferCheckoutKrw(SPEC, body, true);
    const tampered = resolveTransferCheckoutKrw(SPEC, { ...body, km: 99999, priceKRW: 1 } as never, true);
    expect(tampered).toBe(honest);
  });
});

describe('resolveTransferCheckoutKrw — 경유지 routeKm override (FEATURE_CHARTER_WAYPOINTS)', () => {
  const body = { originKey: 'ICN', destKey: 'SEL_GANGNAM', tripType: 'oneway', vehicle: 'staria' };

  it('opts.routeKm 없음(기본)=현행 curated 경로 무영향', () => {
    const base = resolveTransferCheckoutKrw(SPEC, body, true);
    expect(resolveTransferCheckoutKrw(SPEC, body, true, { routeKm: null })).toBe(base);
    expect(base).toBe(169_670); // curated 145,600 기준
  });

  it('opts.routeKm(경유지) → curated priceKRW 대신 4-tier(routeKm)', () => {
    // routeKm 65 → fourTier 146,500 + 캡틴 33,000 = 179,500, 편도 5% −8,975 = 170,525.
    const priced = resolveTransferCheckoutKrw(SPEC, body, true, { routeKm: 65 });
    expect(priced).toBe(170_525);
    // curated(145,600) 경로와 다른 값 = zone 직선가가 아니라 실제 경로 반영됨
    expect(priced).not.toBe(169_670);
  });

  it('routeKm 이 길수록 청구가 ↑ (detour 반영)', () => {
    const short = resolveTransferCheckoutKrw(SPEC, body, true, { routeKm: 65 })!;
    const long = resolveTransferCheckoutKrw(SPEC, body, true, { routeKm: 210 })!;
    expect(long).toBeGreaterThan(short);
  });

  it('routeKm 은 curated 미존재(협의) 경로도 결제 가능케 함', () => {
    const custom = { originKey: 'NOWHERE', destKey: 'VOID', tripType: 'oneway', vehicle: 'staria' };
    expect(resolveTransferCheckoutKrw(SPEC, custom, true)).toBeNull(); // curated 없음
    expect(resolveTransferCheckoutKrw(SPEC, custom, true, { routeKm: 65 })).toBe(170_525);
  });

  it('routeKm 0/음수/NaN → 무시하고 curated 폴백', () => {
    const base = resolveTransferCheckoutKrw(SPEC, body, true);
    expect(resolveTransferCheckoutKrw(SPEC, body, true, { routeKm: 0 })).toBe(base);
    expect(resolveTransferCheckoutKrw(SPEC, body, true, { routeKm: -5 })).toBe(base);
    expect(resolveTransferCheckoutKrw(SPEC, body, true, { routeKm: NaN })).toBe(base);
  });
});

describe('estimateTransferCostKrw + 최소마진 가드 (transfer_margin_guard)', () => {
  it('추정 원가 산정 (ICN→강남 65km 편도 = 105,340)', () => {
    // 65×1.8=117km / fuel 117×170=19,890 / hours 117/60+1=2.95 driver 73,750 / toll 6500×1.8=11,700
    expect(estimateTransferCostKrw(SPEC, 65, 'oneway')).toBe(105_340);
  });
  it('cost_model 없으면 null (가드 skip)', () => {
    expect(estimateTransferCostKrw({}, 65, 'oneway')).toBeNull();
  });
  it('가드 OFF (기본) → 현행 무영향 (가격 그대로)', () => {
    expect(SPEC.transfer_margin_guard.enabled).toBe(false);
    expect(resolveTransferCheckoutKrw(SPEC, { originKey: 'ICN', destKey: 'BUSAN', tripType: 'oneway', vehicle: 'staria' }, true)).toBeGreaterThan(0);
  });
  it('가드 ON + 1.2배 → 장거리 편도(ICN→부산) 차단 (deadhead 로 마진 미달 → null 협의)', () => {
    const specOn = { ...SPEC, transfer_margin_guard: { ...SPEC.transfer_margin_guard, enabled: true, margin_multiple: 1.2 } };
    // ICN→부산 total 627,000 < cost 621,700 × 1.2 = 746,040 → 차단
    expect(resolveTransferCheckoutKrw(specOn, { originKey: 'ICN', destKey: 'BUSAN', tripType: 'oneway', vehicle: 'staria' }, true)).toBeNull();
  });
  it('가드 ON + 1.2배 → 단거리(ICN→강남)는 통과 (마진 충분)', () => {
    const specOn = { ...SPEC, transfer_margin_guard: { ...SPEC.transfer_margin_guard, enabled: true, margin_multiple: 1.2 } };
    // ICN→강남 total 169,670 (캡틴 +33,000) ≥ cost 105,340 × 1.2 = 126,408 → 통과
    expect(resolveTransferCheckoutKrw(specOn, { originKey: 'ICN', destKey: 'SEL_GANGNAM', tripType: 'oneway', vehicle: 'staria' }, true)).toBe(169_670);
  });
});

describe('FEATURE_DISCOUNT_V2 — transfer 왕복 할인 10→5% (편도 5% 유지)', () => {
  const curatedKRW = 145_600; // ICN→강남

  it('v1(기본): 왕복 10% → 262,080', () => {
    const q = beQuote({ curatedKRW, tripType: 'roundtrip', vehicle: 'staria' })!;
    expect(q.couponPct).toBe(10);
    expect(q.total).toBe(262_080);
  });

  it('v2(discountV2=true): 왕복 5% → 277,240 (145,600 ×2 −5%)', () => {
    const q = beQuote({ curatedKRW, tripType: 'roundtrip', vehicle: 'staria' }, { discountV2: true })!;
    expect(q.couponPct).toBe(5);
    expect(q.tripBase).toBe(291_200);
    expect(q.coupon).toBe(14_560);
    expect(q.total).toBe(276_640); // 291,200 - 14,560
  });

  it('v2(discountV2=true): 편도 5% 유지 → 138,320 (변경 없음)', () => {
    const q = beQuote({ curatedKRW, tripType: 'oneway', vehicle: 'staria' }, { discountV2: true })!;
    expect(q.couponPct).toBe(5);
    expect(q.total).toBe(138_320); // oneway 는 항상 5%
  });

  it('v2: 프론트(feQuote) == 백엔드(beQuote) byte-identical', () => {
    const bq = beQuote({ curatedKRW, tripType: 'roundtrip', vehicle: 'staria' }, { discountV2: true })!;
    const fq = feQuote({ curatedKRW, tripType: 'roundtrip', vehicle: 'staria' }, { discountV2: true })!;
    expect(fq).toEqual(bq);
  });

  it('v2: 플래그 OFF(opts 없음)=현행 10% 무영향', () => {
    const v1 = beQuote({ curatedKRW, tripType: 'roundtrip', vehicle: 'staria' });
    const v2off = beQuote({ curatedKRW, tripType: 'roundtrip', vehicle: 'staria' }, {});
    expect(v2off).toEqual(v1);
  });

  it('v2: resolveTransferCheckoutKrw discountV2 게이트 — 플래그 ON 시 왕복 5%', () => {
    const body = { originKey: 'ICN', destKey: 'SEL_GANGNAM', tripType: 'roundtrip', vehicle: 'staria' };
    // staria 7인 캡틴 +33,000 반영: 왕복 tripBase = 145,600×2 + 33,000 = 324,200.
    const v1 = resolveTransferCheckoutKrw(SPEC, body, true);          // 324,200 −10% = 291,780
    const v2 = resolveTransferCheckoutKrw(SPEC, body, true, { discountV2: true }); // 324,200 −5% = 307,990
    expect(v1).toBe(291_780);
    expect(v2).toBe(307_990);
    expect(v2).toBeGreaterThan(v1!); // 5% < 10% 할인 → 청구액 더 큼
  });
});
