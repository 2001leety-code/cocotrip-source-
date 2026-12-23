// @vitest-environment jsdom
/**
 * 먼 곳 편도 요금 (운영자 2026-12-23): 실제 도로 거리가 100km 를 넘으면 km × 1,470원, 최소 220,000원.
 * 인천→경주가 인천→부산보다 비쌌고, 공항 화면과 도시 이동 화면이 같은 길에 다른 값을 냈다.
 */
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import web from '../../src/data/pricing_spec.json';
import api from '../../api/_pricing_spec.json';
import { FAR_TRANSFER, airportRouteKrw, farKmKrw, farRoadKm } from '../../api/_shared/far-fare.js';
import { inSeoul } from '../../api/_shared/seoul-area.js';
import { curatedStariaKRW as serverCurated, resolveTransferCheckoutKrw, transferListBaseKrw } from '../../api/_shared/charter-transfer-price.js';
import { resolveMultiDayCheckoutKrw } from '../../api/_shared/charter-multiday-price.js';
import { calculateQuote, useQuoteCalculator } from '../../src/hooks/useQuoteCalculator';
import { curatedStariaKRW } from '../../src/lib/transferQuote';
import { fareDestKey } from '../../src/lib/charterFare';
import { normalizeDestinationToMatrixKey } from '../../src/components/charter/destinationKeyMap';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';

type Row = { km: number; priceKRW?: number };
const rows = Object.entries(web.distance_matrix as unknown as Record<string, Row>).filter(([route]) => route.includes('→'));
const from = (origin: string) => rows.filter(([route]) => route.startsWith(`${origin}→`)).map(([route]) => route.split('→')[1]);
// staria_9 = 7인승 좌석 추가금이 없는 차 → 차량값이 그대로 보인다.
const trip = (p: Partial<WizardState>): WizardState => ({ ...INITIAL_WIZARD_STATE, vehicle: 'staria_9', startDate: '2027-03-02', pickupTime: '10:00', ...p });
const airport = (origin: string, destinationKey: string, p: Partial<WizardState> = {}) => trip({ service: 'airport_transfer', origin, destinationKey, ...p });
const city = (origin: string, destinationKey: string, p: Partial<WizardState> = {}) => trip({ service: 'transfer', origin, destinationKey, tripType: 'oneway', ...p });
const SEOUL_HOTEL = { origin: 'CUSTOM', originCustom: '서울 중구 어느 호텔', originLat: 37.563, originLng: 126.983 };
const ULSAN = { destinationCustom: '울산 남구 어느 길 1', destLat: 35.538, destLng: 129.311 };

function roadReplies(km: number | null) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => km == null
    ? new Response('{}', { status: 502 })
    : new Response(JSON.stringify({ ok: true, data: { km } })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
// 거리 조회는 좌표로 캐시된다 → 시험마다 좌표를 조금 옮긴다.
let shift = 0;
const moved = <T extends { destLat: number }>(p: T): T => ({ ...p, destLat: p.destLat + (shift += 0.001) });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('요금표', () => {
  it('운영자가 정한 숫자', () => {
    expect(FAR_TRANSFER).toMatchObject({ min_km: 100, rate_per_km_krw: 1470, floor_krw: 220000, round_krw: 10000 });
  });

  it('인천·김포·김해와 서울 출발 값', () => {
    const got = (o: string, list: string[]) => Object.fromEntries(list.map((d) => [d, airportRouteKrw(web, o, d) || curatedStariaKRW(o, d)]));
    expect(got('ICN', ['JEONJU', 'ANDONG', 'DAMYANG', 'DAEGU', 'GYEONGJU', 'YEOSU', 'BUSAN'])).toEqual({ JEONJU: 370000, ANDONG: 410000, DAMYANG: 470000, DAEGU: 480000, GYEONGJU: 540000, YEOSU: 580000, BUSAN: 660000 });
    expect(got('GMP', ['GAPYEONG', 'CHUNCHEON', 'PYEONGCHANG', 'SOKCHO', 'GANGNEUNG', 'GYEONGJU', 'BUSAN'])).toEqual({ GAPYEONG: 208000, CHUNCHEON: 220000, PYEONGCHANG: 300000, SOKCHO: 320000, GANGNEUNG: 350000, GYEONGJU: 510000, BUSAN: 620000 });
    expect(got('PUS', ['GYEONGJU', 'DAEGU', 'ANDONG', 'SEL_METRO'])).toEqual({ GYEONGJU: 220000, DAEGU: 220000, ANDONG: 290000, SEL_METRO: 580000 });
    expect(Object.fromEntries(from('SEL_METRO').map((d) => [d, curatedStariaKRW('SEL_METRO', d)]))).toEqual({
      PYEONGCHANG: 280000, SOKCHO: 290000, JEONJU: 320000, GANGNEUNG: 330000, ANDONG: 350000, DAMYANG: 420000, DAEGU: 430000, GYEONGJU: 490000, YEOSU: 530000, BUSAN: 580000,
      GAPYEONG: 137000, CHUNCHEON: 184500, // 전 값 그대로
    });
  });

  it('서울이 끼지 않은 부산 시내 출발은 전 값 그대로다', () => {
    expect(['GYEONGJU', 'DAEGU', 'ANDONG', 'YEOSU', 'JEONJU', 'DAMYANG', 'GANGNEUNG'].map((d) => curatedStariaKRW('BUS_METRO', d))).toEqual([194000, 213000, 255000, 363000, 406500, 406500, 558000]);
    expect(curatedStariaKRW('BUS_METRO', 'SEL_METRO')).toBe(curatedStariaKRW('SEL_METRO', 'BUSAN'));
  });

  it('100km 를 넘는 공항 길은 모두 실제 도로 거리가 적혀 있다', () => {
    const missing = rows.filter(([route, r]) => route.split('→')[0] in web.airports && r.km >= 100 && !farRoadKm(...(route.split('→') as [string, string]))).map(([route]) => route);
    expect(missing).toEqual([]);
  });
});

describe('더 먼 곳이 더 싸지 않다', () => {
  it.each([...Object.keys(web.airports).filter((o) => o !== 'CJU'), 'SEL_METRO'])('%s 출발', (origin) => {
    const list = from(origin).map((d) => ({ d, km: farRoadKm(origin, d) || 0, krw: origin === 'SEL_METRO' ? curatedStariaKRW(origin, d)! : airportRouteKrw(web, origin, d)! }));
    const far = list.filter((r) => r.km > 100).sort((a, b) => a.km - b.km);
    for (let i = 1; i < far.length; i += 1) expect(far[i].krw, `${far[i].d} vs ${far[i - 1].d}`).toBeGreaterThanOrEqual(far[i - 1].krw);
    for (const near of list.filter((r) => r.km <= 100)) for (const f of far) expect(f.krw, `${f.d} vs ${near.d}`).toBeGreaterThanOrEqual(near.krw);
  });

  it('김포는 같은 곳의 인천 값을 넘지 않는다', () => {
    for (const d of from('GMP').filter((x) => from('ICN').includes(x))) expect(airportRouteKrw(web, 'GMP', d)!, d).toBeLessThanOrEqual(airportRouteKrw(web, 'ICN', d)!);
  });

  it('표에 없는 곳도 거리 순서를 지키고, 인천 출발은 요금표의 이웃 도시 사이에 든다', () => {
    for (const origin of ['ICN', 'GMP', 'SEL_METRO']) {
      let before = 0;
      for (let km = 101; km <= 520; km += 1) {
        const krw = farKmKrw(web, km, origin)!;
        expect(krw, `${origin} ${km}km`).toBeGreaterThanOrEqual(before);
        before = krw;
      }
    }
    expect(farKmKrw(web, 268.8, 'ICN')).toBe(410000); // 강릉보다 2km 멀다 → 강릉 값 아래로 안 간다
    expect(farKmKrw(web, 100, 'ICN')).toBeNull();
    for (const bad of [0, -3, NaN, null, undefined]) expect(farKmKrw(web, bad as number, 'ICN')).toBeNull();
  });
});

describe('보이는 값 = 결제하는 값', () => {
  it('모든 길에서 화면과 서버의 시작값이 같다', () => {
    for (const [route] of rows) {
      const [o, d] = route.split('→');
      expect(curatedStariaKRW(o, d), route).toBe(serverCurated(api, o, d));
      expect(curatedStariaKRW(d, o), `${route} 반대로`).toBe(serverCurated(api, d, o));
    }
  });

  it.each(['staria', 'staria_9', 'sprinter'] as const)('도시 이동 %s: 견적 = 결제 판정 = 서버 (편도·왕복)', (vehicle) => {
    vi.stubEnv('VITE_FEATURE_TRANSFER_CHECKOUT', 'true');
    for (const d of from('SEL_METRO')) for (const tripType of ['oneway', 'roundtrip'] as const) {
      const state = city('SEL_METRO', d, { vehicle, tripType });
      const paid = resolveProductType(state);
      expect(paid.payable).toBe(true);
      expect(calculateQuote(state)!.subtotalKRW, d).toBe(paid.priceKRW);
      expect(resolveTransferCheckoutKrw(api, { originKey: paid.originKey, destKey: paid.destKey, tripType, vehicle }, true), d).toBe(paid.priceKRW);
    }
    expect(calculateQuote(city('SEL_METRO', 'BUSAN'))!.subtotalKRW).toBe(551000); // 580,000 − 5%
  });

  it('공항 화면은 새 요금을, 스프린터는 전처럼 그 두 배를 보여 준다', () => {
    expect(calculateQuote(airport('ICN', 'GYEONGJU'))).toMatchObject({ subtotalKRW: 540000, distanceKm: 368.8 });
    expect(calculateQuote(airport('ICN', 'GYEONGJU', { vehicle: 'sprinter' }))!.vehicleChargeKRW).toBe(1080000);
  });

  it('서울 호텔 주소에서 떠나도 서울 카드와 같은 값이다', () => {
    for (const d of from('SEL_METRO')) expect(calculateQuote(city('CUSTOM', d, SEOUL_HOTEL))!.subtotalKRW, d).toBe(calculateQuote(city('SEL_METRO', d))!.subtotalKRW);
  });

  it('경유지: 서울 출발의 먼 길은 화면과 서버가 같은 새 요금이고, 곧장 가는 값보다 싸지 않다', () => {
    vi.stubEnv('VITE_FEATURE_TRANSFER_CHECKOUT', 'true');
    vi.stubEnv('VITE_FEATURE_CHARTER_WAYPOINTS', 'true');
    const state = city('CUSTOM', 'BUSAN', { ...SEOUL_HOTEL, destLat: 35.16, destLng: 129.16, waypoints: [{ name: 'stop', lat: 36.35, lng: 127.38 }] });
    const routeEnds = { origin: { lat: 37.563, lng: 126.983 }, dest: { lat: 35.16, lng: 129.16 } };
    for (const [routeKm, base] of [[420, 620000], [390, 580000]]) {
      const paid = resolveProductType(state, { routeKm });
      const body = { originKey: '', destKey: paid.destKey, tripType: 'oneway', vehicle: 'staria_9' };
      expect(paid.priceKRW).toBe(base * 0.95);
      expect(resolveTransferCheckoutKrw(api, body, true, { routeKm, routeEnds })).toBe(paid.priceKRW);
      expect(transferListBaseKrw(api, body, true, { routeKm, routeEnds })).toBe(base);
    }
    // 서울과 상관없는 길은 전 공식 그대로
    const busan = { originKey: '', destKey: 'ANDONG', tripType: 'oneway', vehicle: 'staria_9' };
    expect(resolveTransferCheckoutKrw(api, busan, true, { routeKm: 210, routeEnds: { origin: { lat: 35.16, lng: 129.16 }, dest: { lat: 36.57, lng: 128.73 } } })).toBe(resolveTransferCheckoutKrw(api, busan, true, { routeKm: 210 }));
  });

  it('경유지 길을 못 쟀으면 곧장 가는 값을 대신 보여 주지 않는다', () => {
    vi.stubEnv('VITE_FEATURE_CHARTER_WAYPOINTS', 'true');
    const state = city('CUSTOM', 'BUSAN', { ...SEOUL_HOTEL, destLat: 35.16, destLng: 129.16, waypoints: [{ name: 'stop', lat: 36.35, lng: 127.38 }] });
    const { result } = renderHook(() => useQuoteCalculator(state, null));
    expect(result.current.quote).toMatchObject({ needsCustomQuote: true, subtotalKRW: 0 });
    expect(renderHook(() => useQuoteCalculator(state, 420)).result.current.quote!.subtotalKRW).toBe(620000 * 0.95);
  });

  it('카드로 고른 곳에 경유지를 넣으면 잴 좌표가 없다 → 곧장 가는 값으로 결제하지 않고 문의로', () => {
    vi.stubEnv('VITE_FEATURE_TRANSFER_CHECKOUT', 'true');
    const state = city('SEL_METRO', 'BUSAN', { waypoints: [{ name: '전주', lat: 35.82, lng: 127.15 }] });
    expect(resolveProductType(state).payable).toBe(true); // 경유지 기능이 꺼져 있으면 칸이 없다
    vi.stubEnv('VITE_FEATURE_CHARTER_WAYPOINTS', 'true');
    expect(resolveProductType(state)).toMatchObject({ payable: false, priceKRW: null });
    expect(renderHook(() => useQuoteCalculator(state, null)).result.current.quote).toMatchObject({ needsCustomQuote: true, subtotalKRW: 0 });
    expect(resolveProductType({ ...state, waypoints: undefined }).payable).toBe(true);
    // 표에 없는 도착 주소도 경유지를 빼고 잰 값을 내지 않는다
    const fetchMock = roadReplies(400);
    const typed = city('SEL_METRO', '', { ...moved(ULSAN), destinationKey: undefined, waypoints: state.waypoints });
    expect(renderHook(() => useQuoteCalculator(typed, null)).result.current.quote!.needsCustomQuote).toBe(true);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('charter-route-km'))).toHaveLength(0);
  });

  it('여러 날 차터의 바탕 거리와 값은 바뀌지 않았다', () => {
    const km = Object.fromEntries(rows.map(([route, r]) => [route, r.km]));
    expect([km['ICN→GYEONGJU'], km['SEL_METRO→GYEONGJU'], km['SEL_METRO→BUSAN'], km['PUS→ANDONG']]).toEqual([420, 370, 400, 140]);
    expect(resolveMultiDayCheckoutKrw(api, { originKey: 'SEL_METRO', destKey: 'GYEONGJU', durationDays: 2, vehicle: 'staria_9' }, true)).toBe(790000 + 400000 + 100000);
  });
});

describe('강남 주소', () => {
  it.each(['서울특별시 강남구 테헤란로 1', '서울 서초구 서초대로 1', '1 Olympic-ro, Songpa-gu, Seoul', 'ソウル特別市 江南区 テヘラン路 1'])('%s', (address) => {
    const key = normalizeDestinationToMatrixKey(address) || 'SEL_METRO';
    const typed = { destinationKey: key, destinationCustomMatched: key, destinationCustom: address };
    expect(calculateQuote(airport('ICN', key, typed))!.subtotalKRW).toBe(145600);
    expect(calculateQuote(airport('GMP', key, typed))!.subtotalKRW).toBe(117000);
    expect(fareDestKey(airport('PUS', key, typed))).toBe('SEL_METRO'); // 강남 값이 따로 없는 공항은 서울 값
    expect(fareDestKey(trip({ service: 'multi_day', origin: 'ICN', ...typed }))).toBe(key); // 여러 날 값은 그대로
  });

  it('도심 주소는 도심 값이다', () => {
    const address = '서울특별시 중구 명동길 1';
    expect(calculateQuote(airport('ICN', 'SEL_METRO', { destinationCustom: address }))!.subtotalKRW).toBe(131000);
  });
});

describe('표에 없는 곳', () => {
  it('공항에서: 실제 도로 거리를 재서 값을 보여 주고, 바로 결제 대신 문의로 잇는다', async () => {
    const fetchMock = roadReplies(411.8);
    const state = airport('ICN', '', { destinationKey: undefined, ...moved(ULSAN) });
    const { result } = renderHook(() => useQuoteCalculator(state));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ distanceSource: 'road', quote: { subtotalKRW: 610000, distanceKm: 411.8, needsCustomQuote: false, askToBook: true } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]!.body)).routeCoords.origin).toEqual({ lng: 126.44, lat: 37.46 });
  });

  it('거리를 못 재면 금액 없이 문의로', async () => {
    roadReplies(null);
    for (const state of [airport('ICN', '', { destinationKey: undefined, ...moved(ULSAN) }), city('SEL_METRO', '', { destinationKey: undefined, ...moved(ULSAN) }), city('CUSTOM', '', { ...SEOUL_HOTEL, destinationKey: undefined, ...moved(ULSAN) })]) {
      const { result } = renderHook(() => useQuoteCalculator(state));
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.quote).toMatchObject({ needsCustomQuote: true, subtotalKRW: 0 });
    }
  });

  it('서울 호텔 주소에서: 도로 거리 값이고 결제 방식은 전과 같다. 가까운 곳은 재면 전 값, 못 재면 문의', async () => {
    roadReplies(371);
    const far = city('CUSTOM', '', { ...SEOUL_HOTEL, destinationKey: undefined, ...moved(ULSAN) });
    const { result } = renderHook(() => useQuoteCalculator(far));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.quote!.subtotalKRW).toBe(550000 * 0.95);
    expect(result.current.quote!.askToBook).toBeUndefined();

    const near = { ...far, destinationCustom: '파주 어느 길 1', destLat: 37.76, destLng: 126.78 };
    roadReplies(48);
    const paju = renderHook(() => useQuoteCalculator(near));
    await waitFor(() => expect(paju.result.current.loading).toBe(false));
    expect(paju.result.current.quote!.subtotalKRW).toBeGreaterThan(0);

    roadReplies(null);
    const failed = renderHook(() => useQuoteCalculator({ ...near, destLat: 37.761 }));
    await waitFor(() => expect(failed.result.current.loading).toBe(false));
    expect(failed.result.current.quote).toMatchObject({ needsCustomQuote: true, subtotalKRW: 0 });
  });

  it('배를 타야 하는 섬은 도로 거리로 재지 않는다', () => {
    const fetchMock = roadReplies(500);
    const { result } = renderHook(() => useQuoteCalculator(airport('ICN', '', { destinationKey: undefined, destinationCustom: '제주 어느 길 1', destLat: 33.4, destLng: 126.5 })));
    expect(result.current).toMatchObject({ loading: false, quote: { needsCustomQuote: true } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('서울 안팎을 실제 경계로 가른다', () => {
  it.each([['시청', 37.566, 126.978], ['강남역', 37.498, 127.028], ['가산디지털단지역', 37.4816, 126.8826], ['구파발역', 37.6366, 126.9188], ['강일동', 37.565, 127.1743], ['사당역', 37.4766, 126.9816], ['온수역', 37.4922, 126.8234], ['도봉산역', 37.6896, 127.0462], ['문정역', 37.4859, 127.1225]])('서울: %s', (_name, lat, lng) => {
    expect(inSeoul({ lat, lng })).toBe(true);
  });
  it.each([['광명시청', 37.479, 126.865], ['철산역', 37.476, 126.8679], ['고양 화정역', 37.6346, 126.8326], ['고양 삼송역', 37.6531, 126.8956], ['구리역', 37.6033, 127.1438], ['하남 미사역', 37.5632, 127.193], ['과천청사역', 37.4265, 126.9898], ['안양 석수역', 37.4351, 126.9023], ['성남 수정구청', 37.4504, 127.1457], ['남양주 별내역', 37.6422, 127.1273], ['부천 까치울역', 37.5062, 126.811], ['수원', 37.263, 127.029], ['인천공항', 37.46, 126.44], ['부산', 35.18, 129.07]])('서울 밖: %s', (_name, lat, lng) => {
    expect(inSeoul({ lat, lng })).toBe(false);
  });
  it('좌표가 없으면 서울이 아니다', () => expect(inSeoul(null)).toBe(false));
  it('광명 주소에서 떠나면 서울 시내 값을 쓰지 않는다', () => {
    const gwangmyeong = { origin: 'CUSTOM', originCustom: '광명시 어느 길 1', originLat: 37.479, originLng: 126.865 };
    expect(calculateQuote(city('CUSTOM', 'BUSAN', gwangmyeong))!.subtotalKRW).toBe(0);
  });
});
