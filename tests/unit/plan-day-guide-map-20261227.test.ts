// @vitest-environment jsdom
/** 하루 안내 화면 속 지도의 자료 쪽 검사: 조각 읽기, 길 찾기, 길 나누기, 손님 위치. 자료는 모두 지어낸 것이다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findWay, metres, readStreets, simplify, streetWay, tilesFor, type LngLat, type Street } from '../../src/lib/maps/streetWay';
import { betterSteps, legSteps } from '../../src/pages/PlanDetailPage/guide/legParts';
import { buildGuidePlan } from '../../src/pages/PlanDetailPage/guide/model';
import { guidePhotoFor } from '../../src/pages/PlanDetailPage/guide/photos';
import { forgetPlace, wantsPlace, watchPlace, type Fix } from '../../src/pages/PlanDetailPage/guide/whereAmI';
import type { GuideLeg, GuidePlace, GuideWay } from '../../src/pages/PlanDetailPage/guide/types';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';

// 서울 가운데에 지어낸 바둑판 길. 한 칸 0.001도(약 88 x 111 m).
const at = (x: number, y: number): LngLat => [126.98 + x * 0.001, 37.57 + y * 0.001];
const street = (cls: string, ...line: LngLat[]): Street => ({ cls, tunnel: false, lines: [line] });
const long = (path: LngLat[]) => path.reduce((sum, p, i) => sum + (i ? metres(path[i - 1], p) : 0), 0);

// ── 지도 조각을 거꾸로 만드는 작은 도구 ──
const vint = (n: number): number[] => { const out: number[] = []; let v = n; while (v > 127) { out.push((v % 128) + 128); v = Math.floor(v / 128); } out.push(v); return out; };
const field = (no: number, bytes: number[]) => [...vint(no * 8 + 2), ...vint(bytes.length), ...bytes];
const num = (no: number, v: number) => [...vint(no * 8), ...vint(v)];
const text = (no: number, s: string) => field(no, [...new TextEncoder().encode(s)]);
const zig = (n: number) => (n < 0 ? -n * 2 - 1 : n * 2);
function mvt(name: string, features: { type: number; tags: Record<string, string>; line: [number, number][] }[]): number[] {
  const keys: string[] = []; const values: string[] = [];
  const id = (list: string[], v: string) => { if (!list.includes(v)) list.push(v); return list.indexOf(v); };
  const body = features.flatMap(({ type, tags, line }) => {
    let x = 0; let y = 0;
    const steps = line.map(([a, b]) => { const d = [zig(a - x), zig(b - y)]; x = a; y = b; return d; });
    const shape = [9, ...steps[0], (line.length - 1) * 8 + 2, ...steps.slice(1).flat()];
    return field(2, [...field(2, Object.entries(tags).flatMap(([k, v]) => [...vint(id(keys, k)), ...vint(id(values, v))])), ...num(3, type), ...field(4, shape.flatMap(vint))]);
  });
  return field(3, [...num(15, 2), ...text(1, name), ...body, ...keys.flatMap((k) => text(3, k)), ...values.flatMap((v) => field(4, /^-?\d+$/.test(v) ? num(6, zig(Number(v))) : text(1, v))), ...num(5, 4096)]);
}

describe('지도 조각 읽기', () => {
  it('길 층의 선만 읽고, 자리와 갈래를 그대로 돌려준다', () => {
    const tile = { z: 14, x: 13971, y: 6346 };
    const bytes = new Uint8Array([
      ...mvt('water', [{ type: 2, tags: { class: 'river' }, line: [[0, 0], [9, 9]] }]),
      ...mvt('transportation', [
        { type: 2, tags: { class: 'minor' }, line: [[0, 0], [4096, 0], [4096, 4096]] },
        { type: 2, tags: { class: 'service', access: 'no' }, line: [[0, 0], [10, 10]] },
        { type: 3, tags: { class: 'pedestrian' }, line: [[0, 0], [10, 10]] },
        { type: 2, tags: { class: 'path', brunnel: 'tunnel', layer: '-2' }, line: [[-50, 5], [4200, 5]] },
        { type: 2, tags: { class: 'primary', brunnel: 'bridge', oneway: '1', foot: 'no' }, line: [[0, 9], [10, 9]] },
      ]),
    ]);
    const streets = readStreets(bytes, tile);
    expect(streets.map((s) => [s.cls, s.tunnel])).toEqual([['minor', false], ['path', true], ['primary', false]]);
    expect(streets.map((s) => [s.level, s.oneway, s.noFoot])).toEqual([[0, 0, false], [-2, 0, false], [1, 1, true]]);
    const [a, b, c] = streets[0].lines[0];
    expect(a[0]).toBeCloseTo((13971 / 2 ** 14) * 360 - 180, 9);
    expect(b[0] - a[0]).toBeCloseTo(360 / 2 ** 14, 9);
    expect(b[1]).toBeCloseTo(a[1], 9);
    expect(c[1]).toBeLessThan(b[1]);
  });
  it('잘린 조각은 끝없이 돌지 않고 던진다', () => {
    const good = mvt('transportation', [{ type: 2, tags: { class: 'minor' }, line: [[0, 0], [9, 9]] }]);
    expect(() => readStreets(new Uint8Array([26, 200]), { z: 14, x: 0, y: 0 })).toThrow();
    expect(() => readStreets(new Uint8Array([...good, 255]), { z: 14, x: 0, y: 0 })).toThrow();
  });
});

describe('가장 짧은 길', () => {
  const grid: Street[] = [];
  for (let k = 0; k <= 6; k += 1) { grid.push(street('minor', at(k, 0), at(k, 6)), street('minor', at(0, k), at(6, k))); }
  it('네거리를 지나 이어 준다. 처음과 끝은 준 자리다', async () => {
    const path = (await findWay(grid, at(0, 0), at(4, 3), 'walk'))?.path;
    expect(path).toBeDefined();
    expect(metres(path![0], at(0, 0))).toBeLessThan(9);
    expect(metres(path![path!.length - 1], at(4, 3))).toBeLessThan(9);
    expect(long(path!)).toBeGreaterThan(metres(at(0, 0), at(4, 3)));
    expect(long(path!)).toBeLessThan(4 * 88.5 + 3 * 111.5 + 25);
  });
  it('걸을 때는 고속도로로 보내지 않고, 차는 골목보다 큰길로 보낸다', async () => {
    const highway = street('motorway', at(0, 0), at(6, 6));
    const walk = (await findWay([...grid, highway], at(0, 0), at(6, 6), 'walk'))?.path;
    expect(long(walk!)).toBeGreaterThan(metres(at(0, 0), at(6, 6)) * 1.2);
    const car = (await findWay([...grid, highway], at(0, 0), at(6, 6), 'car'))?.path;
    expect(long(car!)).toBeLessThan(metres(at(0, 0), at(6, 6)) * 1.05);
  });
  it('걸을 때 큰길의 터널로 보내지 않는다', async () => {
    const tunnel: Street = { cls: 'primary', tunnel: true, lines: [[at(0, 0), at(6, 6)]] };
    const straight = metres(at(0, 0), at(6, 6));
    expect(long((await findWay([...grid, tunnel], at(0, 0), at(6, 6), 'walk'))!.path)).toBeGreaterThan(straight * 1.2);
    expect(long((await findWay([...grid, tunnel], at(0, 0), at(6, 6), 'car'))!.path)).toBeLessThan(straight * 1.05);
  });
  it('담 안의 산책로처럼 끊긴 길에 서 있어도 바깥 길까지 잇는다', async () => {
    const yard = street('path', at(1.4, 1.4), at(1.6, 1.4), at(1.6, 1.6));
    for (const [from, to] of [[at(1.5, 1.4), at(5, 5)], [at(5, 5), at(1.5, 1.4)]] as const) {
      const path = (await findWay([...grid, yard], from, to, 'walk'))?.path;
      expect(path).toBeDefined();
      expect(metres(path![0], from)).toBeLessThan(9);
      expect(metres(path![path!.length - 1], to)).toBeLessThan(9);
    }
  });
  it('끊긴 곳까지 어림으로 이은 토막은 어림이라고 알린다. 반이 넘으면 길을 찾은 것이 아니다', async () => {
    const yard = street('path', at(3.4, 3.5), at(3.6, 3.5));
    expect((await findWay([...grid, yard], at(0, 0), at(3.5, 3.5), 'walk'))!.loose).toEqual([false, true]);
    expect((await findWay(grid, at(0, 0), at(4, 4), 'walk'))!.loose).toEqual([false, false]);
    const cut = (await findWay([street('minor', at(0, 0), at(1, 0)), street('minor', at(1.2, 0), at(2, 0))], at(0, 0), at(1.2, 0), 'walk'))!;
    expect(cut.loose).toEqual([false, true]); // 담 하나(약 18m)도 길이 아니다
    expect(await findWay([street('minor', at(0, 0), at(1, 0)), street('minor', at(3, 0), at(4, 0))], at(0, 0), at(3.2, 0), 'walk')).toBeNull();
  });
  it('육교 한가운데서 아래 길로 내려가지 않고, 끝에서만 만난다', async () => {
    const road = street('minor', at(3, -3), at(3, 0), at(3, 3));
    const bridge: Street = { cls: 'path', tunnel: false, level: 1, lines: [[at(0, 0), at(3, 0), at(6, 0)]] };
    const round = street('minor', at(6, 0), at(6, 3), at(3, 3));
    const path = (await findWay([road, bridge, round], at(0, 0), at(3, -3), 'walk'))!.path;
    expect(long(path)).toBeGreaterThan(6 * 88 + 3 * 111 + 3 * 88 + 6 * 111 - 30);
    expect((await findWay([road, { ...bridge, level: 0 }, round], at(0, 0), at(3, -3), 'walk'))!.path.length).toBe(3);
  });
  it('두 조각으로 잘린 육교는 이어지고, 잘린 곳 아래의 길로 새지 않는다', async () => {
    const left: Street = { cls: 'path', tunnel: false, level: 1, lines: [[at(0, 0), at(3.05, 0)]] };
    const right: Street = { cls: 'path', tunnel: false, level: 1, lines: [[at(2.95, 0), at(6, 0)]] };
    const under = street('minor', at(3, -3), at(3, 3));
    expect(await findWay([left, right, under, street('minor', at(6, 0), at(7, 0))], at(0, 0), at(3, 3), 'walk')).toBeNull();
    expect(long((await findWay([left, right, under, street('minor', at(6, 0), at(7, 0))], at(0, 0), at(7, 0), 'walk'))!.path)).toBeLessThan(7 * 88.5 + 20);
  });
  it('육교가 나뉜 곳에 아래 길의 점이 있어도 이어지지 않고, 계단이 끝나는 곳에서는 만난다', async () => {
    const bridge: Street = { cls: 'path', tunnel: false, level: 1, lines: [[at(0, 0), at(3, 0)], [at(3, 0), at(6, 0)]] };
    const under = street('minor', at(3, -3), at(3, 0), at(3, 3));
    expect(await findWay([bridge, under, street('minor', at(6, 0), at(7, 0))], at(0, 0), at(3, 3), 'walk')).toBeNull();
    const whole: Street = { cls: 'path', tunnel: false, level: 1, lines: [[at(0, 0), at(3, 0), at(6, 0)]] };
    const stairs = street('path', at(3, 0), at(4, -1));
    expect(long((await findWay([whole, stairs], at(0, 0), at(4, -1), 'walk'))!.path)).toBeLessThan(3 * 88.5 + 145 + 20);
  });
  it('차는 일방통행을 거꾸로 가지 않고, 걷는 사람은 간다', async () => {
    const one: Street = { cls: 'primary', tunnel: false, oneway: 1, lines: [[at(6, 0), at(0, 0)]] };
    const round = street('minor', at(0, 0), at(0, 2), at(6, 2), at(6, 0));
    const direct = metres(at(0, 0), at(6, 0));
    expect(long((await findWay([one, round], at(0, 0), at(6, 0), 'car'))!.path)).toBeGreaterThan(direct * 1.5);
    expect(long((await findWay([one, round], at(6, 0), at(0, 0), 'car'))!.path)).toBeLessThan(direct * 1.05);
    expect(long((await findWay([one, round], at(0, 0), at(6, 0), 'walk'))!.path)).toBeLessThan(direct * 1.05);
  });
  it('가까운 길이 없으면 지어내지 않는다', async () => {
    expect(await findWay(grid, at(60, 60), at(1, 1), 'walk')).toBeNull();
    expect(await findWay([], at(0, 0), at(1, 1), 'walk')).toBeNull();
  });
  it('곧은 데의 점만 뺀다', () => {
    expect(simplify([at(0, 0), at(1, 0), at(2, 0), at(2, 1)], 3)).toEqual([at(0, 0), at(2, 0), at(2, 1)]);
  });
  it('받을 조각이 많아지지 않는다', () => {
    expect(tilesFor(at(0, 0), at(5, 5), 'walk')!.z).toBe(14);
    expect(tilesFor(at(0, 0), at(200, 200), 'walk')).toBeNull();
    const car = tilesFor(at(0, 0), at(500, 300), 'car')!;
    expect(car.z).toBeLessThan(14);
    expect(car.list.length).toBeLessThanOrEqual(12);
  });
});

describe('길 받아 오기', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('인터넷이 없으면 null 이고, 돌아오면 다시 찾는다. 손님 위치나 이름은 보내지 않는다', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await streetWay(at(0, 0), at(2, 2), 'walk')).toBeNull();
    const need = tilesFor(at(0, 0), at(2, 2), 'walk')!;
    const n = 2 ** 14;
    const px = ([lng, lat]: LngLat, x: number, y: number): [number, number] => [Math.round((((lng + 180) / 360) * n - x) * 4096), Math.round((((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * n - y) * 4096)];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      asked.push(url);
      if (url.endsWith('/planet')) return { ok: true, json: async () => ({ tiles: ['https://tiles.openfreemap.org/planet/v/{z}/{x}/{y}.pbf'] }) };
      const [x, y] = url.match(/(\d+)\/(\d+)\.pbf$/)!.slice(1).map(Number);
      const bytes = new Uint8Array(mvt('transportation', [{ type: 2, tags: { class: 'minor' }, line: [px(at(0, 0), x, y), px(at(2, 0), x, y), px(at(2, 2), x, y)] }]));
      return { ok: true, arrayBuffer: async () => bytes.buffer };
    }));
    const found = await streetWay(at(0, 0), at(2, 2), 'walk');
    expect(found!.path.length).toBe(3);
    expect(found!.loose).toEqual([false, false]);
    expect(asked.length).toBe(1 + need.list.length);
    expect(asked.every((url) => /^https:\/\/tiles\.openfreemap\.org\/planet(\/v\/\d+\/\d+\/\d+\.pbf)?$/.test(url))).toBe(true);
    const again = asked.length;
    await streetWay(at(0, 0), at(2, 2), 'walk');
    expect(asked.length).toBe(again);
  });
});

const place = (more: Partial<GuidePlace> = {}): GuidePlace => ({ key: 'x', kind: 'place', act: 'see', name: 'X', short: 'X', nameKo: '지어낸 곳', time: null, until: null, lat: at(5, 5)[1], lng: at(5, 5)[0], addressKo: null, photo: null, rows: [], more: [], alert: null, say: null, ...more });
const leg = (more: Partial<GuideLeg> = {}): GuideLeg => ({ mode: 'walk', minutes: 9, estimated: false, steps: [], naverUrl: null, googleUrl: null, fromHere: { naverUrl: null, googleUrl: null }, train: null, ...more });
const way = (more: Partial<GuideWay> = {}): GuideWay => ({ kind: 'walk', line: null, color: null, from: null, to: null, exit: null, path: null, start: null, end: null, ...more });

describe('길 나누기', () => {
  it('자리를 모르거나 너무 멀거나 같은 곳이면 지도를 그리지 않는다', () => {
    expect(legSteps(null, place(), leg())).toBeNull();
    expect(legSteps(at(0, 0), place({ lat: null, lng: null }), leg())).toBeNull();
    expect(legSteps(at(5, 5), place(), leg())).toBeNull();
    expect(legSteps([129.1, 35.1], place(), leg({ mode: 'ride' }))).toBeNull();
    expect(legSteps(at(0, 0), place(), leg({ mode: 'train' }))).toBeNull();
  });
  it('건너뛰어 수단을 모르면 걸을 만한 거리일 때만', () => {
    expect(legSteps(at(0, 0), place(), leg({ mode: 'none' }))).toEqual([expect.objectContaining({ kind: 'walk', rough: true })]);
    expect(legSteps(at(-60, 0), place(), leg({ mode: 'none' }))).toBeNull();
  });
  it('지하철은 역까지 걷기, 타기, 내려서 걷기로 나누고 저장된 길은 그대로 쓴다', () => {
    const steps = legSteps(at(0, 0), place(), leg({ mode: 'transit', ways: [
      way(),
      way({ kind: 'subway', line: '3', color: '#ef7c1c', from: 'Anguk', to: 'Jongno', path: [at(1, 1), at(2, 2), at(3, 3)], start: at(1, 1), end: at(3, 3) }),
      way({ kind: 'subway', line: '1', color: '#0052a4', from: 'Jongno', to: 'Market', exit: '8', start: at(3, 3.1), end: at(4, 4) }),
      way({ path: [at(4, 4), at(4.5, 4)] }),
    ] }))!;
    expect(steps.map((s) => [s.kind, Boolean(s.rough)])).toEqual([['walk', true], ['subway', false], ['subway', true], ['walk', false]]);
    expect(steps[1].path).toHaveLength(3);
    expect(steps[3].path).toEqual([at(4, 4), at(4, 4), at(4.5, 4), at(5, 5)]);
  });
  it('타는 곳을 하나라도 모르면 역을 지어내지 않고 두 곳만 잇는다', () => {
    const steps = legSteps(at(0, 0), place(), leg({ mode: 'transit', ways: [way({ kind: 'bus', line: '472' })], steps: [{ kind: 'bus', line: '472', color: null, from: 'A', to: 'B', exit: null, minutes: 5 }] }))!;
    expect(steps).toEqual([expect.objectContaining({ kind: 'bus', rough: true, path: [at(0, 0), at(5, 5)] })]);
  });
  it('못 찾은 길은 곧은 점선 그대로 둔다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const steps = legSteps(at(0, 0), place({ lat: at(7, 7)[1], lng: at(7, 7)[0] }), leg())!;
    expect(await betterSteps(steps)).toEqual(steps);
    vi.unstubAllGlobals();
  });
});

describe('플랜에서 길 자료 꺼내기', () => {
  const plan = (more: object) => ({ itinerary: { days: [{ day: 1, city: 'seoul', stops: [
    { name: '지어낸 궁', lat: 37.5788, lng: 126.977 },
    { name: '지어낸 시장', lat: 37.5701, lng: 126.9996, transit_from_prev: { method: 'subway', est_min: 20, source: 'tmap', ...more } },
  ] }] } }) as unknown as PlanDocument;
  const second = (more: object) => buildGuidePlan(plan(more), { planId: 'p', lang: 'en' }).days[0].legs[1];
  it('[위도, 경도] 를 [경도, 위도] 로 바꾸고 떠나는 곳을 적는다', () => {
    const got = second({ steps_detail: [{ mode: 'subway', lineKo: '3호선', routeColor: '#EF7C1C', from: '안국', to: '종로3가', path: [37.5769, 126.98614, 37.5715, 126.9908] }] });
    expect(got.start).toEqual([126.977, 37.5788]);
    expect(got.ways![0]).toMatchObject({ kind: 'subway', color: '#ef7c1c', path: [[126.98614, 37.5769], [126.9908, 37.5715]], start: [126.98614, 37.5769], end: [126.9908, 37.5715] });
  });
  it('한국 밖의 점이 섞인 길과 낡은 길은 쓰지 않는다', () => {
    expect(second({ steps_detail: [{ mode: 'subway', lineKo: '3호선', from: '안국', to: '종로3가', path: [37.5, 126.9, 0, 0] }] }).ways![0]).toMatchObject({ path: null, start: null });
    // 옛 플랜(ODsay)은 { x: 경도, y: 위도 } 로 저장했다. 지하철은 출구, 버스는 정류장.
    expect(second({ steps_detail: [{ mode: 'subway', lineKo: '3호선', from: '안국', to: '종로3가', fromExitCoord: { x: '126.98614', y: '37.5769' }, toExitCoord: { x: 126.9908, y: 37.5715 } }] }).ways![0]).toMatchObject({ path: null, start: [126.98614, 37.5769], end: [126.9908, 37.5715] });
    expect(second({ steps_detail: [{ mode: 'bus', busNo: '109', fromCoord: { x: 126.98614, y: 37.5769 }, toCoord: { x: 0, y: 0 } }] }).ways![0]).toMatchObject({ start: [126.98614, 37.5769], end: null });
    expect(second({ _stale: true, steps_detail: [{ mode: 'walk' }] }).ways).toBeUndefined();
  });
  it('이름의 일부인 큰 글자는 남기고 덧붙인 로마자 이름만 뺀다', () => {
    const name = (n: string) => buildGuidePlan({ itinerary: { days: [{ stops: [{ name: n }] }] } } as unknown as PlanDocument, { planId: 'p', lang: 'en' }).days[0].places[0].nameKo;
    expect(name('BIFF 광장')).toBe('BIFF 광장');
    expect(name('해운대 SEA LIFE')).toBe('해운대 SEA LIFE');
    expect(name('경복궁 Gyeongbokgung Palace')).toBe('경복궁');
    expect(name('광장시장 / Gwangjang Market')).toBe('광장시장');
    expect(name('N서울타워')).toBe('N서울타워');
  });
  it('서울의 식당 "자갈치"에 부산 시장 사진을 붙이지 않는다', () => {
    expect(guidePhotoFor('자갈치', 'seoul', 'en')).toBeNull();
    expect(guidePhotoFor('자갈치', 'busan', 'en')).not.toBeNull();
    expect(guidePhotoFor('자갈치시장', null, 'en')).not.toBeNull();
  });
});

describe('손님의 위치', () => {
  let ok: (pos: unknown) => void; let bad: (e: { code: number }) => void;
  const clearWatch = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers(); forgetPlace(); clearWatch.mockClear();
    vi.stubGlobal('navigator', { geolocation: { watchPosition: (a: typeof ok, b: typeof bad) => { ok = a; bad = b; return 7; }, clearWatch } });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const pos = (accuracy = 10) => ({ coords: { latitude: 37.57, longitude: 126.98, accuracy } });
  it('누르기 전에는 묻지 않고, 한동안 새 자리가 없으면 흐리게 알린다', () => {
    expect(wantsPlace()).toBe(false);
    const fixes: Fix[] = [];
    const stop = watchPlace((f) => fixes.push(f), () => {});
    ok(pos()); ok(pos(500));
    vi.advanceTimersByTime(21_000);
    expect(fixes.map((f) => f.weak)).toEqual([false, true, true]);
    expect(wantsPlace()).toBe(true);
    stop();
    expect(clearWatch).toHaveBeenCalledWith(7);
    ok(pos());
    expect(fixes).toHaveLength(3);
  });
  it('거절하면 다음 길에서 저절로 다시 묻지 않는다', () => {
    const none = vi.fn();
    const stop = watchPlace(() => {}, none);
    bad({ code: 1 });
    expect(none).toHaveBeenCalledWith('denied');
    expect(wantsPlace()).toBe(false);
    stop();
  });
  it('폰을 잠그거나 다른 앱으로 가면 멈추고, 돌아오면 다시 읽는다', () => {
    const shown = vi.spyOn(document, 'visibilityState', 'get');
    const fixes: Fix[] = []; const none = vi.fn();
    const stop = watchPlace((f) => fixes.push(f), none);
    ok(pos());
    const old = ok;
    shown.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'));
    expect(clearWatch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(fixes).toHaveLength(1);
    expect(none).toHaveBeenCalledWith('away');
    shown.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange'));
    expect(ok).not.toBe(old);
    ok(pos());
    expect(fixes).toHaveLength(2);
    stop();
    const last = ok;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(ok).toBe(last);
    shown.mockRestore();
  });
  it('화면은 위치가 온 뒤에만 켜 두고, 거절하면 켜 두지 않는다', async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ release }));
    Object.assign(navigator, { wakeLock: { request } });
    watchPlace(() => {}, () => {});
    expect(request).not.toHaveBeenCalled();
    bad({ code: 1 });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).not.toHaveBeenCalled();
    const stop = watchPlace(() => {}, () => {});
    ok(pos()); ok(pos());
    expect(request).toHaveBeenCalledTimes(1);
    await Promise.resolve(); await Promise.resolve();
    stop();
    expect(release).toHaveBeenCalledTimes(1);
  });
  it('위치가 없는 폰은 알려 준다', () => {
    vi.stubGlobal('navigator', {});
    const none = vi.fn();
    watchPlace(() => {}, none)();
    expect(none).toHaveBeenCalledWith('unable');
  });
});
