// 지도 3곳 "록핀 방식"(2026-12-10) — maplibre-gl 과 그 CSS 를 import 하는 유일한 파일.
// mapRules.startRouteMap 이 지도 상자가 화면 가까이 왔을 때만 dynamic import 한다(async 청크 'maplibre').
// 여기서 던지면(스타일·CARTO 둘 다 실패, WebGL 문맥 실패) 컴포넌트가 기존 Leaflet 길로 내려간다.
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/styles/editorial-route-map.css';
import { LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, Popup, setWorkerUrl, type MapOptions } from 'maplibre-gl';
// v6 는 워커를 `import.meta.url` 옆에서 찾는다 — 묶은 뒤에는 그 자리에 없으니 Vite 가 내보낸 주소를 넘긴다.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { CARTO_ATTRIBUTION, CARTO_LIGHT_ALL_URL, OPENFREEMAP_POSITRON_STYLE_URL, cartoKeyConfigured } from '@/lib/basemap';
import { MAP_COPY } from './mapCopy';
import {
  cartoRasterStyle,
  chooseMapPath,
  fitPadding,
  photoOverlaps,
  pinAriaLabel,
  routeFeatureCollection,
  toLngLat,
  transformStyle,
  type RouteMapHandle,
  type RouteMapOptions,
} from './mapRules';

setWorkerUrl(maplibreWorkerUrl);

type MapStyle = Exclude<MapOptions['style'], string | undefined>;

/** 스타일 JSON 을 기다리는 한도. 실측 값이 아니라 조절 손잡이(계약 8절). */
export const STYLE_FETCH_TIMEOUT_MS = 5000;

// 한 화면의 지도 여러 장이 스타일을 1번만 받는다. 실패(null)도 기억해 다음 지도는 기다리지 않는다.
let positronStyle: Promise<MapStyle | null> | null = null;

function loadPositronStyle(): Promise<MapStyle | null> {
  if (!positronStyle) {
    positronStyle = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), STYLE_FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(OPENFREEMAP_POSITRON_STYLE_URL, { signal: controller.signal });
        if (!res.ok) return null;
        const json = await res.json();
        return json && Array.isArray(json.layers) ? (json as MapStyle) : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    })();
  }
  return positronStyle;
}

interface PinRecord {
  order: number;
  label: string;
  time?: string;
  lng: number;
  lat: number;
  el: HTMLElement;
  img: HTMLImageElement | null;
}

function textBlock(className: string, text: string): HTMLDivElement {
  const div = document.createElement('div');
  div.className = className;
  div.textContent = text;
  return div;
}

type BasemapPath = Exclude<ReturnType<typeof chooseMapPath>, 'leaflet'>;

export async function createRouteMap(container: HTMLElement, options: RouteMapOptions, isDisposed: () => boolean = () => false): Promise<RouteMapHandle> {
  const raw = await loadPositronStyle();
  // 스타일을 기다리는 사이 정리됐으면 상자를 건드리지 않는다 — startRouteMap 이 조용히 끝낸다(같은 상자에 지도 2개 방지).
  if (isDisposed()) throw new Error('route map: disposed');
  const path = chooseMapPath({ webgl: true, styleOk: raw !== null, cartoKey: cartoKeyConfigured() });
  if (path === 'leaflet') throw new Error('route map: no basemap');
  // 만드는 도중 어디서 던져도(범위 밖 좌표를 MapLibre 가 거절하는 등) 상자를 처음 모양으로 되돌린 뒤 던진다
  // → Leaflet 길이 빈 상자에 올라간다(캔버스·WebGL 문맥·클래스가 남지 않는다). 세 지도 상자 모두 React 자식이 없다.
  const made: { map: MapLibreMap | null } = { map: null };
  try {
    return buildRouteMap(container, options, path, raw, made);
  } catch (err) {
    if (made.map) {
      try { made.map.remove(); } catch { /* 반쯤 만든 지도 */ }
    }
    container.replaceChildren();
    container.classList.remove('ec-route-map', 'maplibregl-map');
    delete container.dataset.mapReady;
    delete container.dataset.mapBasemap;
    throw err;
  }
}

function buildRouteMap(container: HTMLElement, options: RouteMapOptions, path: BasemapPath, raw: MapStyle | null, made: { map: MapLibreMap | null }): RouteMapHandle {
  container.classList.add('ec-route-map');
  const css = getComputedStyle(container);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const style: MapStyle = path === 'openfreemap' && raw
    ? transformStyle(raw as unknown as Parameters<typeof transformStyle>[0], options.language, {
      building: token('--ec-map-building'),
      buildingOutline: token('--ec-map-building-outline'),
      park: token('--ec-map-park'),
      landcover: token('--ec-map-landcover'),
    }) as unknown as MapStyle
    : cartoRasterStyle(CARTO_LIGHT_ALL_URL, CARTO_ATTRIBUTION, window.devicePixelRatio || 1) as unknown as MapStyle;

  const copy = MAP_COPY[options.language] || MAP_COPY.en;
  const interactive = options.interactive !== false;
  const hasPhoto = options.pins.some((pin) => !!pin.photo);
  const bounds = new LngLatBounds();
  for (const pin of options.pins) bounds.extend([pin.lng, pin.lat]);
  for (const seg of options.segments) for (const pt of seg.path) bounds.extend(toLngLat(pt));

  const map = new MapLibreMap({
    container,
    style,
    bounds,
    fitBoundsOptions: { padding: fitPadding(hasPhoto), maxZoom: 15 },
    interactive,
    cooperativeGestures: interactive,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    fadeDuration: 0,
    attributionControl: { compact: false },
    locale: {
      'Map.Title': copy.mapTitle,
      'NavigationControl.ZoomIn': copy.zoomIn,
      'NavigationControl.ZoomOut': copy.zoomOut,
      'Popup.Close': copy.popupClose,
      'CooperativeGesturesHandler.WindowsHelpText': copy.gestureWindows,
      'CooperativeGesturesHandler.MacHelpText': copy.gestureMac,
      'CooperativeGesturesHandler.MobileHelpText': copy.gestureMobile,
    },
  });
  made.map = map;
  container.dataset.mapBasemap = path;
  if (interactive) {
    map.touchZoomRotate.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  }
  // ponytail: 스타일은 받았는데 지도 조각만 실패하면 빈 바탕에 핀·선만 보인다(대체 길로 안 넘김).
  // 기본 console.error 를 막으려고 듣기만 한다 — 운영에서 보이면 load 감시를 더한다.
  map.on('error', () => undefined);

  // ── 경로 선: 소스 1 + 층 3. 스타일이 실릴 때마다 다시 더한다. ──
  const routeData = routeFeatureCollection(options.segments, { brand: token('--ec-brand'), notice: token('--ec-notice') });
  const casing = token('--ec-surface-raised');
  const lineLayout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.on('style.load', () => {
    if (map.getSource('ec-route')) return;
    map.addSource('ec-route', { type: 'geojson', data: routeData });
    map.addLayer({ id: 'ec-route-casing', type: 'line', source: 'ec-route', layout: lineLayout, paint: { 'line-color': casing, 'line-width': ['case', ['get', 'dashed'], 8, 9] } });
    map.addLayer({ id: 'ec-route-solid', type: 'line', source: 'ec-route', filter: ['!', ['get', 'dashed']], layout: lineLayout, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
    map.addLayer({ id: 'ec-route-dashed', type: 'line', source: 'ec-route', filter: ['get', 'dashed'], layout: lineLayout, paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-dasharray': [1.6, 1.4] } });
  });

  // ── 팝업 1개를 핀·승차 점·주변추천이 같이 쓴다 ──
  const markers: Marker[] = [];
  const popup = new Popup({ closeButton: true, maxWidth: '260px' });
  let openOwner: HTMLElement | null = null;
  popup.on('close', () => {
    if (openOwner) openOwner.classList.remove('is-open');
    openOwner = null;
  });
  const openPopup = (owner: HTMLElement, lngLat: [number, number], content: HTMLElement, offset: number) => {
    if (openOwner) openOwner.classList.remove('is-open');
    popup.setOffset(offset).setLngLat(lngLat).setDOMContent(content);
    if (!popup.isOpen()) popup.addTo(map);
    openOwner = owner;
    owner.classList.add('is-open');
  };
  const addMarker = (el: HTMLElement, lngLat: [number, number], extra?: { anchor?: 'center' | 'bottom'; offset?: [number, number] }) => {
    markers.push(new Marker({ element: el, anchor: (extra && extra.anchor) || 'center', offset: extra && extra.offset }).setLngLat(lngLat).addTo(map));
  };
  const makeTarget = (className: string, ariaLabel: string, onPress: (el: HTMLElement) => void): HTMLElement => {
    if (!interactive) {
      const span = document.createElement('span');
      span.className = className;
      return span;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.setAttribute('aria-label', ariaLabel);
    button.addEventListener('click', (event) => {
      event.stopPropagation(); // 지도 클릭(팝업 닫기)으로 번지지 않게
      onPress(button);
    });
    return button;
  };

  // 층 순서: 승차 점 < 칩 < 주변추천 < 번호 핀(CSS z-index). 같은 층은 뒤 순서가 위.
  for (const seg of options.segments) {
    if (seg.board) {
      const board = seg.board;
      const text = `${seg.label || ''} — ${board.name}`;
      const el = makeTarget('ec-route-board', text, (owner) => {
        const box = document.createElement('div');
        box.append(textBlock('ec-route-popup__title', seg.label || ''), textBlock('ec-route-popup__meta', board.name));
        openPopup(owner, [board.lng, board.lat], box, 10);
      });
      const dot = document.createElement('span');
      dot.className = 'ec-route-board__dot';
      dot.style.borderColor = seg.color; // 노선 색 = 자료
      el.append(dot);
      addMarker(el, [board.lng, board.lat]);
    }
    if (seg.label && seg.path.length >= 2) {
      const chip = document.createElement('div');
      chip.className = 'ec-route-chip';
      chip.setAttribute('aria-hidden', 'true');
      chip.style.borderColor = seg.color;
      chip.textContent = seg.label;
      addMarker(chip, toLngLat(seg.path[Math.floor(seg.path.length / 2)]), { anchor: 'bottom', offset: [0, -8] });
    }
  }

  for (const place of options.nearby || []) {
    const el = makeTarget('ec-route-nearby', place.reason ? `${place.name}, ${place.reason}` : place.name, (owner) => {
      const box = document.createElement('div');
      box.append(textBlock('ec-route-popup__title', place.name));
      if (place.reason) box.append(textBlock('ec-route-popup__reason', place.reason));
      openPopup(owner, [place.lng, place.lat], box, 24);
    });
    const drop = document.createElement('span');
    drop.className = 'ec-route-nearby__drop';
    const emoji = document.createElement('span');
    emoji.textContent = place.emoji;
    drop.append(emoji);
    el.append(drop);
    addMarker(el, [place.lng, place.lat], { offset: [0, -14] });
  }

  const pinContent = (rec: PinRecord) => {
    const box = document.createElement('div');
    box.append(textBlock('ec-route-popup__title', `${rec.order}. ${rec.label || `#${rec.order}`}`));
    if (rec.time) box.append(textBlock('ec-route-popup__meta', rec.time));
    return box;
  };
  const records = new Map<number, PinRecord>();
  let removed = false; // remove() 뒤 늦게 온 사진 오류가 지난 지도의 개수를 보고하지 않게
  const reportPhotos = () => {
    if (!options.onPhotoCount || removed) return;
    let count = 0;
    records.forEach((rec) => { if (rec.img) count += 1; });
    options.onPhotoCount(count);
  };
  for (const pin of options.pins) {
    const rec: PinRecord = { order: pin.order, label: pin.label, time: pin.time, lng: pin.lng, lat: pin.lat, el: document.createElement('span'), img: null };
    rec.el = makeTarget('ec-route-pin', pinAriaLabel(pin.order, pin.label, pin.time), (owner) => {
      const photoShown = !!rec.img && !owner.classList.contains('is-photo-hidden');
      openPopup(owner, [rec.lng, rec.lat], pinContent(rec), photoShown ? 48 : 16);
    });
    if (pin.photo) {
      const img = document.createElement('img');
      img.className = 'ec-route-pin__photo';
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', () => {
        img.remove();
        rec.img = null;
        reportPhotos();
      }, { once: true });
      img.src = pin.photo;
      rec.img = img;
      rec.el.append(img);
    }
    const badge = document.createElement('span');
    badge.className = 'ec-route-pin__badge';
    badge.textContent = String(pin.order);
    rec.el.append(badge);
    records.set(pin.order, rec);
    addMarker(rec.el, [pin.lng, pin.lat]);
  }
  reportPhotos();

  // 작은 지도: 맞춤이 끝난 뒤·이동/확대가 끝날 때, 다른 핀의 번호 배지를 덮거나 앞 순서 사진과 겹치는 사진은 숨기고 배지만 남긴다.
  const updateOverlap = () => {
    const all = Array.from(records.values());
    const hidden = photoOverlaps(all.map((rec) => {
      const pt = map.project([rec.lng, rec.lat]);
      return { x: pt.x, y: pt.y, photo: !!rec.img };
    }));
    all.forEach((rec, i) => { if (rec.img) rec.el.classList.toggle('is-photo-hidden', hidden[i]); });
  };
  updateOverlap();
  map.on('moveend', updateOverlap);
  map.once('load', () => {
    updateOverlap();
    container.dataset.mapReady = '1';
  });

  return {
    setPinText(order, label, time) {
      const rec = records.get(order);
      if (!rec) return;
      rec.label = label;
      rec.time = time;
      if (interactive) rec.el.setAttribute('aria-label', pinAriaLabel(order, label, time));
      if (openOwner === rec.el) popup.setDOMContent(pinContent(rec));
    },
    remove() {
      removed = true;
      popup.remove();
      for (const marker of markers) marker.remove();
      try { map.remove(); } catch { /* 이미 정리됨 */ }
      container.classList.remove('ec-route-map');
      delete container.dataset.mapReady;
      delete container.dataset.mapBasemap;
    },
  };
}
