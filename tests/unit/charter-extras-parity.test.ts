/**
 * charter-extras-parity — 차터 옵션·야간할증 청구(서버) ↔ 표시(프론트) 1:1 파리티 가드.
 *
 * 🔴 2026-07-18 돈버그 fix 회귀 가드: 옵션(면허가이드 ₩300,000·픽켓·카시트)·야간 20% 가
 * 위저드 표시 총액에만 있고 청구(createPaypalOrder/resolve-line-item)에서 통째로 빠지던
 * 과소청구(스크린샷 사례: 표시 ₩424,800 vs 청구 ₩124,800). 서버 정본 = api/_shared/charter-extras.js,
 * 프론트 미러 = src/lib/charterExtras.ts — 두 구현이 같은 금액을 내는지 전 조합 대조.
 */
import { describe, it, expect } from 'vitest';
import spec from '../../src/data/pricing_spec.json';
import {
  isCharterExtrasProduct,
  sanitizeCharterOptions,
  deriveNightFromPickup,
  charterExtrasKrw as serverExtras,
  charterGuideDays,
} from '../../api/_shared/charter-extras.js';
import { charterExtrasKrw as frontExtras, charterTripDays, withDerivedNight } from '../../src/lib/charterExtras';
import { resolveLineItemKrw, computeCartTotalKrw } from '../../api/_shared/resolve-line-item.js';

const GUIDE = (spec as { extra_charges: { english_guide_per_day: number } }).extra_charges.english_guide_per_day; // 300,000
const PICKET = (spec as { extra_charges: { airport_picket_service: number } }).extra_charges.airport_picket_service; // 20,000
const SEAT = (spec as { extra_charges: { child_seat_per_trip: number } }).extra_charges.child_seat_per_trip; // 20,000
const NIGHT_PCT = (spec as { extra_charges: { night_surcharge_percent: number } }).extra_charges.night_surcharge_percent; // 20
const ALL_FLAT = GUIDE + PICKET + SEAT; // 340,000
const ALL_OPTS = { licensedGuide: true, airportPicket: true, childSeat: true };
/** 테스트 쪽 독립 기대값 — 야간할증 = 차량 운임(코어)만 × 요율, 반올림. 옵션은 기준액에 안 들어간다. */
const nightOnCore = (core: number) => Math.round((core * NIGHT_PCT) / 100);
type FrontOpts = Parameters<typeof frontExtras>[2];

describe('isCharterExtrasProduct — 적용 상품군', () => {
  it('차터 결제 상품 전부 포함', () => {
    for (const pt of [
      'airport_seoul_central', 'airport_busan_metro',
      'charter_seoul_city', 'charter_seoul_suburb', 'charter_dmz', 'charter_gyeongju',
      'charter_danyang', 'charter_chuncheon', 'charter_sokcho', 'charter_gangneung', 'charter_yongpyong',
      'charter_high1', 'charter_vivaldi', 'charter_gyeongju_seoul', 'charter_jeonju', 'charter_busan',
      'tour_hourly', 'charter_transfer', 'charter_multiday',
      'kpop_shuttle_oneway', 'kpop_shuttle_roundtrip',
    ]) expect(isCharterExtrasProduct(pt), pt).toBe(true);
  });
  it('제외: custom_estimate(이중가산 금지)·combo·AI플래너·투어패키지', () => {
    for (const pt of ['charter_custom_estimate', 'combo_airport_seoul', 'ai_planner_full', 'tour_package_seoul', '', undefined]) {
      expect(isCharterExtrasProduct(pt as string), String(pt)).toBe(false);
    }
  });
});

describe('sanitizeCharterOptions — boolean true 만 신뢰 (위조 입력 방어)', () => {
  it("문자열 'true'·1·객체 → false (과청구 방지 방향)", () => {
    expect(sanitizeCharterOptions({ licensedGuide: 'true', airportPicket: 1, childSeat: {}, night: 'yes' }))
      .toEqual({ licensedGuide: false, airportPicket: false, childSeat: false, night: false });
  });
  it('null/undefined body → 전부 false', () => {
    expect(sanitizeCharterOptions(null)).toEqual({ licensedGuide: false, airportPicket: false, childSeat: false, night: false });
  });
});

describe('서버 charterExtrasKrw — 금액 규칙', () => {
  const CORE = 124_800; // 스크린샷 사례: staria_9 ICN→서울도심
  it('면허가이드 옵션 = +₩300,000 (스크린샷 재현: 124,800 코어 → 424,800 총액)', () => {
    const r = serverExtras(spec, CORE, { vehicle: 'staria_9', options: { licensedGuide: true } });
    expect(r.addonsKRW).toBe(GUIDE);
    expect(CORE + r.totalKRW).toBe(424_800);
  });
  it('sprinter → 가이드는 선택 (2026-12-07): 고르면 licensed_guide +₩300,000, 안 고르면 0', () => {
    const on = serverExtras(spec, CORE, { vehicle: 'sprinter', options: { licensedGuide: true } });
    expect(on.addons.map((a: { key: string }) => a.key)).toEqual(['licensed_guide']);
    expect(on.addonsKRW).toBe(GUIDE);
    const off = serverExtras(spec, CORE, { vehicle: 'sprinter', options: {} });
    expect(off.addons).toEqual([]);
    expect(off.totalKRW).toBe(0);
  });
  it('야간 = 코어(차량 운임)만 ×20% 반올림 — 카시트는 할증 없는 정액 (2026-12-15 운영자)', () => {
    const r = serverExtras(spec, CORE, { vehicle: 'staria_9', options: { childSeat: true, night: true } });
    expect(r.surchargeKRW).toBe(24_960);
    expect(r.addonsKRW).toBe(SEAT);
    expect(CORE + r.totalKRW).toBe(169_760);
  });
  it('코어 0/음수/NaN → 전부 0 (안전)', () => {
    for (const bad of [0, -1, NaN, null, undefined]) {
      const r = serverExtras(spec, bad as number, { vehicle: 'staria', options: { licensedGuide: true } });
      expect(r.totalKRW).toBe(0);
    }
  });
});

describe('spec 확인 — 아래 고정 예시 금액의 전제', () => {
  it('야간 요율 20%, 가이드 300,000, 픽켓 20,000, 카시트 20,000', () => {
    expect(NIGHT_PCT).toBe(20);
    expect(GUIDE).toBe(300_000);
    expect(PICKET).toBe(20_000);
    expect(SEAT).toBe(20_000);
  });
});

describe('🔴 야간할증 = 차량 운임만 (2026-12-15 운영자) — 서버·프론트 두 미러 각각', () => {
  const CORE = 124_800;
  const MIRRORS: Array<[string, (core: number, options: FrontOpts) => { addonsKRW: number; surchargeKRW: number; totalKRW: number }]> = [
    ['server', (core, options) => serverExtras(spec, core, { vehicle: 'staria_9', options })],
    ['front', (core, options) => frontExtras(core, 'staria_9', options)],
  ];
  // [옵션, addonsKRW, surchargeKRW, 코어 포함 총액]
  const CASES: Array<[FrontOpts, number, number, number]> = [
    [{}, 0, 0, 124_800],
    [{ night: true }, 0, 24_960, 149_760],
    [{ childSeat: true, night: true }, 20_000, 24_960, 169_760],
    [{ airportPicket: true, night: true }, 20_000, 24_960, 169_760],
    [{ licensedGuide: true, night: true }, 300_000, 24_960, 449_760],
    [{ ...ALL_OPTS, night: true }, 340_000, 24_960, 489_760],
    [{ ...ALL_OPTS }, 340_000, 0, 464_800],
  ];
  for (const [name, calc] of MIRRORS) {
    it(`${name}: 고정 예시 — 할증은 옵션과 무관하게 항상 24,960, 옵션은 정액 한 번`, () => {
      for (const [options, addons, surcharge, grand] of CASES) {
        const label = `${name} opts=${JSON.stringify(options)}`;
        const r = calc(CORE, options);
        expect(r.addonsKRW, label).toBe(addons);
        expect(r.surchargeKRW, label).toBe(surcharge);
        expect(r.totalKRW, label).toBe(addons + surcharge);
        expect(CORE + r.totalKRW, label).toBe(grand);
      }
    });
    it(`${name}: 옵션 전부 vs 없음 — 야간할증 같고, 총액 차이는 정액 합(340,000)뿐`, () => {
      for (const core of [72_800, 99_999, 124_800, 593_000]) {
        const none = calc(core, { night: true });
        const all = calc(core, { ...ALL_OPTS, night: true });
        expect(none.surchargeKRW, `core=${core}`).toBe(nightOnCore(core));
        expect(all.surchargeKRW, `core=${core}`).toBe(nightOnCore(core));
        expect(all.totalKRW - none.totalKRW, `core=${core}`).toBe(ALL_FLAT);
      }
      expect(calc(99_999, { night: true }).surchargeKRW).toBe(20_000); // 19,999.8 → 반올림
    });
  }
  it('front: 픽업시각 경계 20:59/21:00/05:59/06:00 — stale night flag 를 시각이 이긴다', () => {
    for (const [time, isNight] of [['20:59', false], ['21:00', true], ['05:59', true], ['06:00', false]] as const) {
      const r = frontExtras(CORE, 'staria_9', withDerivedNight({ ...ALL_OPTS, night: !isNight }, time));
      expect(r.surchargeKRW, time).toBe(isNight ? 24_960 : 0);
      expect(CORE + r.totalKRW, time).toBe(isNight ? 489_760 : 464_800);
    }
  });
});

describe('🔴 파리티 — 서버(청구) == 프론트(표시) 전 조합', () => {
  const CORES = [72_800, 124_800, 249_600, 330_000, 593_000];
  const VEHICLES = ['staria', 'staria_9', 'sprinter'];
  const OPTION_SETS = [
    {},
    { licensedGuide: true },
    { airportPicket: true, childSeat: true },
    { night: true },
    { licensedGuide: true, airportPicket: true, childSeat: true, night: true },
  ];
  it('addonsKRW·surchargeKRW·totalKRW 전 조합 일치', () => {
    for (const core of CORES) {
      for (const vehicle of VEHICLES) {
        for (const options of OPTION_SETS) {
          const s = serverExtras(spec, core, { vehicle, options });
          const f = frontExtras(core, vehicle, options as Parameters<typeof frontExtras>[2]);
          const label = `core=${core} vehicle=${vehicle} opts=${JSON.stringify(options)}`;
          expect(f.addonsKRW, label).toBe(s.addonsKRW);
          expect(f.surchargeKRW, label).toBe(s.surchargeKRW);
          expect(f.totalKRW, label).toBe(s.totalKRW);
          expect(f.addons.map((a) => a.key), label).toEqual(s.addons.map((a: { key: string }) => a.key));
          // 두 미러가 같이 틀려도 잡히도록 독립 기대값 — 할증은 코어만
          expect(s.surchargeKRW, label).toBe((options as { night?: boolean }).night ? nightOnCore(core) : 0);
          expect(s.totalKRW, label).toBe(s.addonsKRW + s.surchargeKRW);
        }
      }
    }
  });
});

describe('cart 경로(resolve-line-item) — 옵션 가산 회귀 가드', () => {
  it('airport 상품 + 면허가이드 옵션 → 코어 + ₩300,000', () => {
    const base = resolveLineItemKrw(spec, { productType: 'airport_seoul_central', passengers: 2, vehicle: 'staria_9' });
    const withGuide = resolveLineItemKrw(spec, {
      productType: 'airport_seoul_central', passengers: 2, vehicle: 'staria_9',
      options: { licensedGuide: true },
    });
    expect(base).toBeGreaterThan(0);
    expect(withGuide).toBe((base as number) + GUIDE);
  });
  it('옵션 없는 booking → 기존 금액 그대로 (하위호환)', () => {
    const a = resolveLineItemKrw(spec, { productType: 'airport_seoul_central', passengers: 2, vehicle: 'staria_9' });
    const b = resolveLineItemKrw(spec, { productType: 'airport_seoul_central', passengers: 2, vehicle: 'staria_9', options: {} });
    expect(b).toBe(a);
  });
  it('픽켓+카시트+야간 조합 — 할증은 코어만, 픽켓·카시트는 정액', () => {
    const core = resolveLineItemKrw(spec, { productType: 'charter_seoul_city', passengers: 4, vehicle: 'staria' }) as number;
    const total = resolveLineItemKrw(spec, {
      productType: 'charter_seoul_city', passengers: 4, vehicle: 'staria',
      options: { airportPicket: true, childSeat: true, night: true },
    }) as number;
    expect(core).toBeGreaterThan(0);
    expect(total).toBe(core + PICKET + SEAT + nightOnCore(core));
  });

  const BOOK = { productType: 'airport_seoul_central', passengers: 2, vehicle: 'staria_9' };
  it('resolveLineItemKrw 픽업시각 경계 20:59/21:00/05:59/06:00 × 옵션 없음/전부 (stale night flag 무시)', () => {
    const core = resolveLineItemKrw(spec, BOOK) as number;
    expect(core).toBeGreaterThan(0);
    for (const [time, isNight] of [['20:59', false], ['21:00', true], ['05:59', true], ['06:00', false]] as const) {
      const night = isNight ? nightOnCore(core) : 0;
      expect(resolveLineItemKrw(spec, { ...BOOK, pickupTime: time }), `${time} none`).toBe(core + night);
      expect(
        resolveLineItemKrw(spec, { ...BOOK, pickupTime: time, options: { ...ALL_OPTS, night: !isNight } }),
        `${time} all`,
      ).toBe(core + ALL_FLAT + night);
    }
  });
  it('resolveLineItemKrw 가격 조정(priceModifierKrw)은 코어에 들어가 할증 기준액이 된다 — 옵션은 여전히 제외', () => {
    const core = (resolveLineItemKrw(spec, BOOK) as number) + 10_000;
    const total = resolveLineItemKrw(spec, { ...BOOK, pickupTime: '21:00', options: ALL_OPTS }, { priceModifierKrw: 10_000 });
    expect(total).toBe(core + ALL_FLAT + nightOnCore(core));
  });
  it('computeCartTotalKrw — 야간 전부옵션 + 주간 카시트 두 줄, 줄별·합계 모두 할증은 코어만', () => {
    const core = resolveLineItemKrw(spec, BOOK) as number;
    const r = computeCartTotalKrw(spec, [
      { booking: { ...BOOK, pickupTime: '21:00', options: ALL_OPTS } },
      { booking: { ...BOOK, pickupTime: '20:59', options: { childSeat: true, night: true } } },
    ]) as { ok: boolean; totalKRW: number; lines: Array<{ amountKRW: number }> };
    const lineNight = core + ALL_FLAT + nightOnCore(core);
    const lineDay = core + SEAT;
    expect(r.ok).toBe(true);
    expect(r.lines.map((l) => l.amountKRW)).toEqual([lineNight, lineDay]);
    expect(r.totalKRW).toBe(lineNight + lineDay);
  });
});

describe('여러 날 차터의 가이드 = 하루 300,000원 × 일수 (2026-12-23: 며칠이든 한 번만 받고 있었다)', () => {
  const TRIP = { productType: 'charter_multiday', originKey: 'SEL_METRO', destKey: 'BUSAN', vehicle: 'staria_9', durationDays: 6 };
  const on = { multidayEnabled: true, discountV2: true };
  it('서울→부산 6일: 차량 2,422,500원 + 가이드 1,800,000원, 팻말과 카시트는 그대로 한 번', () => {
    expect(resolveLineItemKrw(spec, TRIP, on)).toBe(2_422_500);
    expect(resolveLineItemKrw(spec, { ...TRIP, options: { licensedGuide: true } }, on)).toBe(4_222_500);
    expect(resolveLineItemKrw(spec, { ...TRIP, options: ALL_OPTS }, on)).toBe(4_262_500);
  });
  it('화면과 서버가 같은 일수와 같은 값을 센다', () => {
    for (const [endDate, days] of [['2099-09-02', 2], ['2099-09-06', 6], ['2099-09-30', 30], ['', 1], ['2099-08-30', 1]] as const) {
      const shown = charterTripDays({ startDate: '2099-09-01', endDate });
      expect(shown, endDate).toBe(days);
      expect(charterGuideDays('charter_multiday', shown)).toBe(days);
      expect(frontExtras(1_000_000, 'staria_9', { ...ALL_OPTS, night: true }, shown).totalKRW)
        .toBe(serverExtras(spec, 1_000_000, { options: { ...ALL_OPTS, night: true }, guideDays: days }).totalKRW);
    }
  });
  it('하루 상품은 일수가 섞여 와도 한 번, 여러 날 상품의 잘못된 일수는 하루', () => {
    for (const pt of ['airport_seoul_central', 'charter_transfer', 'tour_hourly', 'charter_dmz', '', undefined]) expect(charterGuideDays(pt as string, 6)).toBe(1);
    for (const bad of [0, -3, NaN, null, undefined, 'x']) expect(charterGuideDays('charter_multiday', bad as number)).toBe(1);
    expect(charterGuideDays('charter-multiday', 99)).toBe(30);
  });
});

describe('deriveNightFromPickup — 야간 flag 서버 파생 (위조 우회 차단)', () => {
  it('21:00~05:59 = 야간, 06:00~20:59 = 주간 (프론트 Step5 파생 규칙과 동일)', () => {
    expect(deriveNightFromPickup('21:00', spec)).toBe(true);
    expect(deriveNightFromPickup('23:30', spec)).toBe(true);
    expect(deriveNightFromPickup('05:59', spec)).toBe(true);
    expect(deriveNightFromPickup('00:10', spec)).toBe(true);
    expect(deriveNightFromPickup('06:00', spec)).toBe(false);
    expect(deriveNightFromPickup('09:00', spec)).toBe(false);
    expect(deriveNightFromPickup('20:59', spec)).toBe(false);
  });
  it('유효하지 않은 시각 → null (판정 불가 시 클라 flag 사용)', () => {
    expect(deriveNightFromPickup('', spec)).toBe(null);
    expect(deriveNightFromPickup('25:00', spec)).toBe(null);
    expect(deriveNightFromPickup(undefined, spec)).toBe(null);
  });
});

describe('withDerivedNight(front) ↔ 서버 pickupTime override 동형 — 결제패널 시간 edit 회귀 가드', () => {
  it('stale night flag 를 pickupTime 이 이긴다 (09:00 선택 후 22:00 수정 시나리오)', async () => {
    const { withDerivedNight, deriveNightFromPickup: frontDerive } = await import('../../src/lib/charterExtras');
    // 표시측: night:false 로 남은 stale options + 22:00 → night true 로 재파생
    expect(withDerivedNight({ night: false }, '22:00')).toEqual({ night: true });
    // 역방향: night:true stale + 10:00 → false
    expect(withDerivedNight({ night: true, childSeat: true }, '10:00')).toEqual({ night: false, childSeat: true });
    // 시각 무효 → 클라 flag 유지 (서버 deriveNightFromPickup null 폴백과 동형)
    expect(withDerivedNight({ night: true }, '')).toEqual({ night: true });
    // 경계값이 서버 파생과 1:1
    for (const t of ['21:00', '20:59', '06:00', '05:59', '00:00', '23:59']) {
      expect(frontDerive(t), t).toBe(deriveNightFromPickup(t, spec));
    }
  });
});
