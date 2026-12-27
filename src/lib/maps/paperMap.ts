// 하루 안내 화면 속 종이 지도. 우리 사이트가 이미 쓰는 지도(MapLibre 와 OpenFreeMap, OpenStreetMap 자료)를 한지와 세이지 색으로 그린다.
// maplibre-gl 을 끌고 오므로 guide/mapBase.ts 가 지도가 필요할 때만 dynamic import 한다. 길, 손님의 점, 사진은 guide/legMap.ts 가 위에 그린다.
import 'maplibre-gl/dist/maplibre-gl.css';
import { Map as MapLibreMap, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Language } from '@/i18n';
import { labelExpression } from './mapRules';
import { PLANET_URL } from './streetWay';

setWorkerUrl(maplibreWorkerUrl);

/** 지도 캔버스는 CSS 변수를 읽지 못해 색을 여기 둔다. 화면의 종이색(guide.css .pg-mapwin)과 맞춘다. */
const INK = {
  land: '#f1e9d8', water: '#a9c8cd', park: '#c9d6b0', wood: '#bccd9f', build: '#e4d8c0', buildLine: '#d8c9ab', road: '#fffdf8', casing: '#dccdb0',
  main: '#fbe3a6', mainCase: '#dfbf73', path: '#d9c49c', rail: '#b9ab92', text: '#5a5042', halo: '#f7f1e4', waterText: '#4f7f88', station: '#2b59a8', road2: '#8c7d63', town: '#8a7a60',
};

export function paperStyle(lang: Language): StyleSpecification {
  const name = labelExpression(lang);
  const wide = (a: number, b: number, c: number, d: number) => ['interpolate', ['exponential', 1.5], ['zoom'], 12, a, 14, b, 16, c, 18, d];
  const cls = (...list: string[]) => ['in', ['get', 'class'], ['literal', list]];
  const open = ['!=', ['get', 'brunnel'], 'tunnel'];
  const line = (id: string, filter: unknown, color: string, width: unknown, more: object = {}) => ({ id, type: 'line', source: 'm', 'source-layer': 'transportation', filter, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...more } });
  const small = ['all', cls('minor', 'service', 'tertiary'), open];
  const mid = ['all', cls('secondary', 'primary'), open];
  const big = ['all', cls('trunk', 'motorway'), open];
  const foot = ['all', cls('path', 'pedestrian'), ['==', ['geometry-type'], 'LineString']];
  const label = (id: string, layer: string, filter: unknown, size: unknown, color: string, more: object = {}, extra: object = {}) => ({
    id, type: 'symbol', source: 'm', 'source-layer': layer, filter,
    layout: { 'text-field': name, 'text-font': ['Noto Sans Bold'], 'text-size': size, 'text-max-width': 7, 'text-padding': 8, ...more },
    paint: { 'text-color': color, 'text-halo-color': INK.halo, 'text-halo-width': 1.8 }, ...extra,
  });
  const style = {
    version: 8,
    sources: { m: { type: 'vector', url: PLANET_URL } },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': INK.land } },
      { id: 'wood', type: 'fill', source: 'm', 'source-layer': 'landcover', filter: cls('wood', 'grass'), paint: { 'fill-color': INK.wood, 'fill-opacity': 0.55 } },
      { id: 'park', type: 'fill', source: 'm', 'source-layer': 'park', paint: { 'fill-color': INK.park, 'fill-opacity': 0.75 } },
      { id: 'water', type: 'fill', source: 'm', 'source-layer': 'water', paint: { 'fill-color': INK.water } },
      { id: 'stream', type: 'line', source: 'm', 'source-layer': 'waterway', filter: open, paint: { 'line-color': INK.water, 'line-width': wide(1, 3, 7, 14) } },
      { id: 'square', type: 'fill', source: 'm', 'source-layer': 'transportation', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': INK.road } },
      line('foot', foot, INK.path, wide(0.4, 1.4, 3, 6), { 'line-dasharray': [1.4, 1.2] }),
      line('small-case', small, INK.casing, wide(0.6, 2.6, 8, 18)),
      line('mid-case', mid, INK.casing, wide(2.4, 6.4, 15, 32)),
      line('big-case', big, INK.mainCase, wide(3.4, 7.4, 17, 36)),
      line('small', small, INK.road, wide(0.3, 1.6, 6.2, 15)),
      line('mid', mid, INK.road, wide(1.6, 5, 13, 29)),
      line('big', big, INK.main, wide(2.4, 6, 15, 33)),
      line('rail', ['all', cls('rail'), open], INK.rail, wide(0.8, 1.2, 2, 3), { 'line-dasharray': [3, 2] }),
      { id: 'build', type: 'fill', source: 'm', 'source-layer': 'building', minzoom: 13.5, paint: { 'fill-color': INK.build, 'fill-outline-color': INK.buildLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, 0.9] } },
      label('road-name', 'transportation_name', cls('primary', 'secondary', 'trunk', 'tertiary'), ['interpolate', ['linear'], ['zoom'], 13, 9, 17, 14], INK.road2, { 'symbol-placement': 'line', 'text-letter-spacing': 0.04, 'symbol-spacing': 420, 'text-max-width': 99 }, { minzoom: 15 }),
      label('water-name', 'water_name', ['has', 'name'], 15, INK.waterText, { 'text-letter-spacing': 0.1 }),
      label('town', 'place', cls('neighbourhood', 'quarter', 'suburb'), ['interpolate', ['linear'], ['zoom'], 11, 11, 16, 15], INK.town, { 'text-letter-spacing': 0.05, 'text-padding': 20 }),
      // 글자가 많으면 길이 안 보인다. 지하철역이 먼저이고, 이름난 곳 몇 개만 남긴다.
      label('sight', 'poi', ['all', cls('attraction', 'museum', 'park', 'castle', 'monument'), ['<=', ['get', 'rank'], 5]], 12, INK.text, { 'text-padding': 26, 'text-max-width': 9 }, { minzoom: 14 }),
      label('station', 'poi', ['all', cls('railway'), ['==', ['get', 'subclass'], 'subway']], 13, INK.station, { 'text-offset': [0, 0.2] }, { minzoom: 13 }),
      label('city', 'place', cls('city', 'town'), 18, INK.text, {}, { maxzoom: 12 }),
    ],
  };
  return style as unknown as StyleSpecification;
}

/** x, y 는 center 가 놓일 화면 자리(px). bearing 과 pitch 는 도. */
export interface PaperView { center: [number, number]; zoom: number; bearing: number; pitch: number; x: number; y: number; w: number; h: number }
export interface PaperMap { look: (view: PaperView) => void; size: () => void; destroy: () => void }

export function createPaperMap(host: HTMLElement, lang: Language, view: PaperView, onReady: () => void): PaperMap {
  const camera = (v: PaperView) => ({
    center: v.center, zoom: v.zoom, bearing: v.bearing, pitch: v.pitch,
    // 가운데가 (x, y) 에 오게 하는 가장자리. MapLibre 는 가장자리를 뺀 자리의 가운데에 center 를 놓는다.
    padding: { left: Math.max(0, 2 * v.x - v.w), right: Math.max(0, v.w - 2 * v.x), top: Math.max(0, 2 * v.y - v.h), bottom: Math.max(0, v.h - 2 * v.y) },
  });
  const map = new MapLibreMap({
    container: host, style: paperStyle(lang), center: view.center, zoom: view.zoom, bearing: view.bearing, pitch: view.pitch,
    interactive: false, attributionControl: false, fadeDuration: 0, maxPitch: 60, renderWorldCopies: false,
    pixelRatio: Math.min(2, window.devicePixelRatio || 1), // 3배 화면에서도 2배만 그린다. 느린 폰에서 끊기지 않게.
    localIdeographFontFamily: '"Noto Sans KR", "Noto Sans JP", "Noto Sans SC", sans-serif',
  });
  map.jumpTo(camera(view));
  map.on('error', () => undefined); // 조각을 못 받아도 종이 바탕에 길과 점은 남는다
  // 다 받을 때까지(느린 폰은 10초) 기다리지 않고, 첫 조각이 오면 바로 보인다. 나머지는 종이 위에 차례로 그려진다.
  let shown = false;
  const show = () => { if (!shown) { shown = true; onReady(); } };
  map.once('load', show);
  map.on('sourcedata', (event) => { if (event.tile) show(); });
  return {
    look(v) { map.jumpTo(camera(v)); map.redraw(); }, // 위에 그리는 길과 같은 순간에 움직이게 바로 그린다
    size() { map.resize(); },
    destroy() { try { map.remove(); } catch { /* 이미 정리됨 */ } },
  };
}
