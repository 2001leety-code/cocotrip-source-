// 종이 지도: 플랜 새 화면의 한지, 세이지 색에 맞춘 지도 모양. 자료는 OpenFreeMap(OpenStreetMap).
const FIELDS = {
  en: ['name:en', 'name:latin', 'name_en', 'name'],
  ja: ['name:ja', 'name:en', 'name:latin', 'name_en', 'name'],
  zh: ['name:zh-Hans', 'name:zh', 'name:en', 'name:latin', 'name_en', 'name'],
  ko: ['name:ko', 'name', 'name:latin'],
};
export const INK = { land: '#f1e9d8', water: '#a9c8cd', park: '#c9d6b0', wood: '#bccd9f', build: '#e4d8c0', buildLine: '#d8c9ab', road: '#fffdf8', casing: '#dccdb0', main: '#fbe3a6', mainCase: '#dfbf73', path: '#d9c49c', rail: '#b9ab92', text: '#5a5042', halo: '#f7f1e4', waterText: '#4f7f88', parkText: '#5f7a44' };
export function paperStyle(lang = 'en', c = INK) {
  const name = ['coalesce', ...FIELDS[lang].map((f) => ['get', f])];
  const ramp = (a, b, d, e) => ['interpolate', ['exponential', 1.5], ['zoom'], 12, a, 14, b, 16, d, 18, e];
  const cls = (...list) => ['in', ['get', 'class'], ['literal', list]];
  const line = (id, filter, color, width, more = {}) => ({ id, type: 'line', source: 'm', 'source-layer': 'transportation', filter, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...more } });
  const small = ['all', cls('minor', 'service', 'tertiary'), ['!=', ['get', 'brunnel'], 'tunnel']];
  const mid = ['all', cls('secondary', 'primary'), ['!=', ['get', 'brunnel'], 'tunnel']];
  const big = ['all', cls('trunk', 'motorway'), ['!=', ['get', 'brunnel'], 'tunnel']];
  const foot = ['all', cls('path', 'pedestrian'), ['==', ['geometry-type'], 'LineString']];
  const label = (id, src, filter, size, color, more = {}, extra = {}) => ({ id, type: 'symbol', source: 'm', 'source-layer': src, filter, layout: { 'text-field': name, 'text-font': ['Noto Sans Bold'], 'text-size': size, 'text-max-width': 7, 'text-padding': 8, ...more }, paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.8 }, ...extra });
  return {
    version: 8,
    sources: { m: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      { id: 'wood', type: 'fill', source: 'm', 'source-layer': 'landcover', filter: cls('wood', 'grass'), paint: { 'fill-color': c.wood, 'fill-opacity': 0.55 } },
      { id: 'park', type: 'fill', source: 'm', 'source-layer': 'park', paint: { 'fill-color': c.park, 'fill-opacity': 0.75 } },
      { id: 'water', type: 'fill', source: 'm', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      { id: 'stream', type: 'line', source: 'm', 'source-layer': 'waterway', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'line-color': c.water, 'line-width': ramp(1, 3, 7, 14) } },
      { id: 'square', type: 'fill', source: 'm', 'source-layer': 'transportation', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': c.road } },
      line('foot-case', foot, c.path, ramp(0.4, 1.4, 3, 6), { 'line-dasharray': [1.4, 1.2] }),
      line('small-case', small, c.casing, ramp(0.6, 2.6, 8, 18)),
      line('mid-case', mid, c.casing, ramp(2.4, 6.4, 15, 32)),
      line('big-case', big, c.mainCase, ramp(3.4, 7.4, 17, 36)),
      line('small', small, c.road, ramp(0.3, 1.6, 6.2, 15)),
      line('mid', mid, c.road, ramp(1.6, 5, 13, 29)),
      line('big', big, c.main, ramp(2.4, 6, 15, 33)),
      line('rail', ['all', cls('rail'), ['!=', ['get', 'brunnel'], 'tunnel']], c.rail, ramp(0.8, 1.2, 2, 3), { 'line-dasharray': [3, 2] }),
      { id: 'build', type: 'fill', source: 'm', 'source-layer': 'building', minzoom: 13.5, paint: { 'fill-color': c.build, 'fill-outline-color': c.buildLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, 0.9] } },
      label('road-name', 'transportation_name', cls('primary', 'secondary', 'trunk', 'tertiary'), ['interpolate', ['linear'], ['zoom'], 13, 9, 17, 14], '#8c7d63', { 'symbol-placement': 'line', 'text-letter-spacing': 0.04, 'symbol-spacing': 420, 'text-max-width': 99 }),
      label('water-name', 'water_name', ['has', 'name'], 15, c.waterText, { 'text-letter-spacing': 0.1 }),
      label('stream-name', 'waterway', ['has', 'name'], 12, c.waterText, { 'symbol-placement': 'line' }),
      label('station', 'poi', ['all', cls('railway'), ['==', ['get', 'subclass'], 'subway']], 12.5, '#2b59a8', { 'text-offset': [0, 0.2] }, { minzoom: 14 }),
      label('sight', 'poi', ['all', cls('attraction', 'museum', 'park', 'castle', 'art_gallery', 'monument', 'town_hall', 'library', 'place_of_worship'), ['<=', ['get', 'rank'], 12]], 12, c.text, {}, { minzoom: 14.2 }),
      label('town', 'place', cls('neighbourhood', 'quarter', 'suburb'), ['interpolate', ['linear'], ['zoom'], 11, 11, 16, 15], '#8a7a60', { 'text-letter-spacing': 0.05 }),
      label('city', 'place', cls('city', 'town'), 18, c.text, {}, { maxzoom: 12 }),
    ],
  };
}
