// 지도 3곳 "록핀 방식"(2026-12-10) — maplibre 를 부르지 않는 순수 규칙을 잠근다.
// jsdom 에는 WebGL 이 없어 세 컴포넌트는 Leaflet 길을 탄다(leaflet mock 시험 3개가 그대로 통과하는 이유).
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canUseWebGL,
  cartoRasterStyle,
  chooseMapPath,
  fitPadding,
  KOGL_TYPE1_REENCODED,
  labelExpression,
  photoOverlaps,
  pinAriaLabel,
  pinPhotoPath,
  routeFeatureCollection,
  routeLineColor,
  toLngLat,
  startRouteMap,
  transformStyle,
  type RouteMapOptions,
} from '@/lib/maps/mapRules';
import { FALLBACK_HARD_COLOR, MODE_COLOR } from '@/lib/routeSegments';
import { TOURS } from '@/data/tours';
import { naverMapsScriptUrl } from '@/lib/naverMap';

const get = (field: string) => ['get', field];

describe('① 지도 글자 언어 식', () => {
  it('언어 4개의 칸 순서', () => {
    // name:latin 이 name_en 보다 앞 — name_en 은 name:en 이 없으면 한글 name 을 담는다(12/10 실측).
    expect(labelExpression('en')).toEqual(['coalesce', get('name:en'), get('name:latin'), get('name_en'), get('name')]);
    expect(labelExpression('ja')).toEqual(['coalesce', get('name:ja'), get('name:en'), get('name:latin'), get('name_en'), get('name')]);
    expect(labelExpression('zh')).toEqual(['coalesce', get('name:zh-Hans'), get('name:zh'), get('name:zh-Hant'), get('name:en'), get('name:latin'), get('name_en'), get('name')]);
    expect(labelExpression('ko')).toEqual(['coalesce', get('name:ko'), get('name'), get('name:latin')]);
  });
  it('ja·zh 는 한글(name) 보다 라틴이 먼저다', () => {
    for (const lang of ['ja', 'zh'] as const) {
      const flat = JSON.stringify(labelExpression(lang));
      expect(flat.indexOf('"name:latin"')).toBeLessThan(flat.indexOf('"name"]'));
    }
  });
});

describe('② transformStyle', () => {
  const positronLike = {
    version: 8,
    layers: [
      { id: 'label_city', type: 'symbol', 'source-layer': 'place', layout: { 'text-field': ['case', ['has', 'name:nonlatin'], ['concat', ['get', 'name:latin'], '\n', ['get', 'name:nonlatin']], ['coalesce', ['get', 'name_en'], ['get', 'name']]] } },
      { id: 'highway-name-major', type: 'symbol', 'source-layer': 'transportation_name', layout: { 'text-field': '{name}' } },
      { id: 'highway-shield-non-us', type: 'symbol', 'source-layer': 'transportation_name', layout: { 'text-field': ['to-string', ['get', 'ref']] } },
      { id: 'building', type: 'fill', 'source-layer': 'building', paint: { 'fill-color': 'rgb(234, 234, 229)', 'fill-outline-color': 'rgb(219, 219, 218)' } },
      { id: 'park', type: 'fill', 'source-layer': 'park', paint: { 'fill-color': 'rgb(230, 233, 229)' } },
      { id: 'landcover_wood', type: 'fill', 'source-layer': 'landcover', paint: { 'fill-color': 'rgb(220,224,220)' } },
      { id: 'water', type: 'fill', 'source-layer': 'water', paint: { 'fill-color': 'rgb(194, 200, 202)' } },
    ],
  };
  const colors = { building: '#e1e2e6', buildingOutline: '#cbced5', park: '#d6ebcf', landcover: '#dfeed8' };

  it('이름 층만 바꾸고 ref 방패 층은 그대로', () => {
    const out = transformStyle(positronLike, 'ja', colors);
    expect(out.layers[0].layout?.['text-field']).toEqual(labelExpression('ja'));
    expect(out.layers[1].layout?.['text-field']).toEqual(labelExpression('ja'));
    expect(out.layers[2].layout?.['text-field']).toEqual(['to-string', ['get', 'ref']]);
  });
  it('색 3곳(건물·공원·landcover) 반영, 물은 그대로, 원본은 안 바뀜', () => {
    const before = JSON.stringify(positronLike);
    const out = transformStyle(positronLike, 'en', colors);
    expect(out.layers[3].paint).toEqual({ 'fill-color': '#e1e2e6', 'fill-outline-color': '#cbced5' });
    expect(out.layers[4].paint?.['fill-color']).toBe('#d6ebcf');
    expect(out.layers[5].paint?.['fill-color']).toBe('#dfeed8');
    expect(out.layers[6].paint?.['fill-color']).toBe('rgb(194, 200, 202)');
    expect(JSON.stringify(positronLike)).toBe(before);
  });
});

describe('③ 경로 선', () => {
  const tokens = { brand: '#5326d6', notice: '#b45309' };
  it('[위도,경도] → [경도,위도]', () => {
    expect(toLngLat([37.57, 126.98])).toEqual([126.98, 37.57]);
    const fc = routeFeatureCollection([{ path: [[37.5, 127.0], [37.6, 127.1]], color: '#00a84d', dashed: false }], tokens);
    expect(fc.features[0].geometry.coordinates).toEqual([[127.0, 37.5], [127.1, 37.6]]);
  });
  it('실선 = 노선 색 그대로, 점선 = 브랜드, 힘든 점선 = notice, 점 1개 구간은 버림', () => {
    expect(routeLineColor({ path: [], color: '#00a84d', dashed: false }, tokens)).toBe('#00a84d');
    expect(routeLineColor({ path: [], color: '', dashed: false }, tokens)).toBe('#5326d6');
    expect(routeLineColor({ path: [], color: MODE_COLOR.walk, dashed: true }, tokens)).toBe('#5326d6');
    expect(routeLineColor({ path: [], color: FALLBACK_HARD_COLOR, dashed: true }, tokens)).toBe('#b45309');
    expect(routeLineColor({ path: [], color: FALLBACK_HARD_COLOR.toLowerCase(), dashed: true }, tokens)).toBe('#b45309');
    const fc = routeFeatureCollection([{ path: [[37.5, 127.0]], color: '#000', dashed: true }], tokens);
    expect(fc.features).toHaveLength(0);
  });
});

describe('④ 핀 사진 허용', () => {
  it('/Type1_ 과 명시 목록만 허용', () => {
    expect(pinPhotoPath('/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg')).toBe('/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg');
    expect(pinPhotoPath('/1uA0qa_반포대교(1).webp')).toBe('/1uA0qa_반포대교(1).webp');
    for (const denied of [
      '/tourists/people-seoul-myeongdong-night.webp',
      '/서울/서울 (21).jpg',
      '/JnR5Ie_경복궁(1).webp',
      '/3Xgcka_북촌한옥마을(1).webp',
      'https://firebasestorage.googleapis.com/v0/b/x/o/Type1_a.jpg',
      '/Type1_x/../tourists/a.webp',
      '',
      null,
      undefined,
    ]) expect(pinPhotoPath(denied), String(denied)).toBeNull();
  });
  it('정적 투어 전체: 허용된 사진에 /tourists/ 0개', () => {
    const allowed = TOURS.flatMap((tour) => tour.stops || [])
      .map((stop) => (typeof stop.photo === 'string' ? stop.photo : stop.photo && stop.photo.url))
      .map((photo) => pinPhotoPath(photo))
      .filter((photo): photo is string => !!photo);
    expect(allowed.length).toBeGreaterThan(0);
    expect(allowed.filter((photo) => photo.includes('/tourists/'))).toEqual([]);
  });
  it('명시 목록의 각 항목은 같은 id 의 public/Type1_* 원본이 있다', () => {
    const publicFiles = readdirSync(resolve(process.cwd(), 'public'));
    for (const path of KOGL_TYPE1_REENCODED) {
      expect(existsSync(resolve(process.cwd(), 'public', path.slice(1))), path).toBe(true);
      const id = path.slice(1).split('_')[0];
      expect(publicFiles.some((file) => file.startsWith('Type1_') && file.includes(`_${id}(`)), id).toBe(true);
    }
  });
  it('핀 이름·겹침·여백', () => {
    expect(pinAriaLabel(2, 'Bukchon', '11:20')).toBe('2. Bukchon, 11:20');
    expect(pinAriaLabel(3, '')).toBe('3. #3');
    expect(photoOverlaps([{ x: 0, y: 0 }, { x: 30, y: 10 }, { x: 100, y: 0 }, { x: 120, y: 20 }])).toEqual([false, true, false, true]);
    // 배지 먼저: 1번 사진이 바로 위 2번(사진 없음) 배지 가운데를 덮으면 1번 사진을 숨긴다. 아래쪽 배지는 안 덮는다.
    expect(photoOverlaps([{ x: 0, y: 0, photo: true }, { x: 10, y: -20, photo: false }])).toEqual([true, false]);
    expect(photoOverlaps([{ x: 0, y: 0, photo: true }, { x: 10, y: 20, photo: false }])).toEqual([false, false]);
    expect(fitPadding(true)).toEqual({ top: 64, bottom: 40, left: 28, right: 28 });
    expect(fitPadding(false)).toEqual({ top: 28, bottom: 40, left: 28, right: 28 });
  });
});

describe('⑤ 대체 길 고르기', () => {
  it('WebGL 없음 → leaflet, 스타일 실패 + 키 → carto, 키 없음 → leaflet', () => {
    expect(chooseMapPath({ webgl: false, styleOk: true, cartoKey: true })).toBe('leaflet');
    expect(chooseMapPath({ webgl: true, styleOk: true, cartoKey: false })).toBe('openfreemap');
    expect(chooseMapPath({ webgl: true, styleOk: false, cartoKey: true })).toBe('carto');
    expect(chooseMapPath({ webgl: true, styleOk: false, cartoKey: false })).toBe('leaflet');
  });
  it('jsdom(WebGL2 전역 없음) → false', () => {
    expect(canUseWebGL()).toBe(false);
  });
  it('CARTO 래스터 스타일: {r} 을 배율로, 출처를 소스에', () => {
    const style = cartoRasterStyle('https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=k', '© CARTO', 2);
    expect(style.sources.carto.tiles).toEqual(['https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}@2x.png?key=k']);
    expect(style.sources.carto.attribution).toBe('© CARTO');
    expect(cartoRasterStyle('a{r}.png', '', 1).sources.carto.tiles).toEqual(['a.png']);
  });
});

describe('네이버 지도 language', () => {
  it('en·ja·zh 만 붙이고 ko·없음은 안 붙인다', () => {
    expect(naverMapsScriptUrl('abc', 'geocoder', 'ja')).toBe('https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=abc&submodules=geocoder&language=ja');
    expect(naverMapsScriptUrl('abc', undefined, 'zh')).toBe('https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=abc&language=zh');
    expect(naverMapsScriptUrl('abc', 'geocoder', 'ko')).toBe('https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=abc&submodules=geocoder');
    expect(naverMapsScriptUrl('abc')).toBe('https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=abc');
  });
});

// ⑥ 엔진 청크·스타일을 받는 사이 정리되면 상자를 안 건드린다(같은 상자에 지도 2개 방지 — 2026-12-10 검토 꼭 1).
const engine = vi.hoisted(() => ({ gate: null as Promise<void> | null, made: 0, removed: 0, seen: [] as Array<() => boolean> }));
vi.mock('@/lib/maps/mapEngine', () => ({
  createRouteMap: async (_box: unknown, _options: unknown, isDisposed: () => boolean) => {
    engine.seen.push(isDisposed);
    if (engine.gate) await engine.gate;
    if (isDisposed()) throw new Error('route map: disposed'); // mapEngine.createRouteMap 의 같은 줄
    engine.made += 1;
    return { setPinText() {}, remove() { engine.removed += 1; } };
  },
}));

describe('⑥ 만드는 도중 정리', () => {
  const box = {} as HTMLElement; // node 시험 환경엔 IntersectionObserver 가 없어 mountWhenNear 가 바로 mount 한다
  const options = { language: 'en', pins: [], segments: [] } as RouteMapOptions;
  const settle = async () => {
    await import('@/lib/maps/mapEngine');
    for (let i = 0; i < 3; i += 1) await new Promise((r) => setTimeout(r, 0));
  };
  beforeEach(() => {
    engine.gate = null;
    engine.made = 0;
    engine.removed = 0;
    engine.seen = [];
  });

  it('청크를 받기 전에 정리 → 엔진을 부르지 않는다', async () => {
    const onFail = vi.fn();
    const onHandle = vi.fn();
    startRouteMap(box, options, onFail, onHandle)();
    await settle();
    expect(engine.seen).toHaveLength(0);
    expect(onFail).not.toHaveBeenCalled();
    expect(onHandle).not.toHaveBeenCalled();
  });

  it('스타일을 기다리는 사이 정리 → 만들지 않고 Leaflet 으로도 안 간다', async () => {
    let release = () => {};
    engine.gate = new Promise<void>((resolve) => { release = resolve; });
    const onFail = vi.fn();
    const onHandle = vi.fn();
    const stop = startRouteMap(box, options, onFail, onHandle);
    await settle();
    expect(engine.seen).toHaveLength(1);
    stop();
    release();
    await settle();
    expect(engine.seen[0]()).toBe(true);
    expect(engine.made).toBe(0);
    expect(onFail).not.toHaveBeenCalled();
    expect(onHandle).not.toHaveBeenCalled();
  });

  it('정리 안 하면 손잡이를 넘기고, 정리 때 지운다', async () => {
    const onFail = vi.fn();
    const onHandle = vi.fn();
    const stop = startRouteMap(box, options, onFail, onHandle);
    await settle();
    expect(engine.made).toBe(1);
    expect(onHandle).toHaveBeenCalledTimes(1);
    stop();
    expect(engine.removed).toBe(1);
    expect(onHandle).toHaveBeenLastCalledWith(null);
    expect(onFail).not.toHaveBeenCalled();
  });
});
