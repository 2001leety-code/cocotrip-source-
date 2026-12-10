// 지도 3곳 "록핀 방식"(2026-12-10) — 순수 규칙. maplibre-gl 을 import 하지 않는다.
// 컴포넌트는 이 파일(과 mapCopy)만 정적으로 부르고, 그리는 엔진(mapEngine)은
// startRouteMap 안에서 화면 가까이 왔을 때만 dynamic import 한다 → 첫 화면 번들 무영향.
// WebGL 이 없거나 엔진이 실패하면 컴포넌트는 기존 Leaflet 길(대체 길)을 그대로 탄다.
import type { Language } from '@/i18n';
import { FALLBACK_HARD_COLOR } from '@/lib/routeSegments';

// ── 지도 글자 언어 (계약 2절) ─────────────────────────────────────────────────
// 앞에서부터 처음 있는 칸. ja·zh 에 그 언어 이름이 없으면 한글 말고 라틴으로 떨어진다.
// 순서는 서울 경복궁~광장시장 z12·z14·z16 칸 채움 실측(2026-12-10)으로 확정: `name_en` 은 모든 조각에
// 차 있지만 `name:en` 이 없으면 한글 `name` 을 그대로 담는다 → `name:latin` 을 그 앞에 둔다(한글이 덜 남음).
// 빈 문자열 칸은 0개라 빈값 거르기는 넣지 않았다.
const LABEL_FIELDS: Record<Language, string[]> = {
  en: ['name:en', 'name:latin', 'name_en', 'name'],
  ja: ['name:ja', 'name:en', 'name:latin', 'name_en', 'name'],
  zh: ['name:zh-Hans', 'name:zh', 'name:zh-Hant', 'name:en', 'name:latin', 'name_en', 'name'],
  ko: ['name:ko', 'name', 'name:latin'],
};

export function labelFields(language: Language): string[] {
  return LABEL_FIELDS[language] || LABEL_FIELDS.en;
}

export function labelExpression(language: Language): unknown[] {
  return ['coalesce', ...labelFields(language).map((field) => ['get', field])];
}

/** 이름 칸을 쓰는 글자 식인지 — 도로 번호(ref) 방패 같은 층은 건드리지 않는다. */
const NAME_FIELD_RE = /"name(?:[:_][^"]*)?"|\{name/;

/** 지도 캔버스 색 4개(editorial-route-map.css 의 --ec-map-*). 빈 값이면 Positron 색 그대로. */
export interface MapPaintColors {
  building: string;
  buildingOutline: string;
  park: string;
  landcover: string;
}

type StyleLayerLike = {
  type?: string;
  'source-layer'?: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
};
type StyleLike = { layers?: StyleLayerLike[] };

/** 받은 스타일 JSON 을 손님 언어·우리 색으로 고친 사본. 원본은 바꾸지 않는다(한 화면 여러 지도가 공유). */
export function transformStyle<T extends StyleLike>(style: T, language: Language, colors?: Partial<MapPaintColors>): T {
  const out = JSON.parse(JSON.stringify(style)) as T;
  for (const layer of out.layers || []) {
    const layout = layer.layout;
    if (layer.type === 'symbol' && layout && layout['text-field'] !== undefined
      && NAME_FIELD_RE.test(JSON.stringify(layout['text-field']))) {
      layout['text-field'] = labelExpression(language);
    }
    if (layer.type !== 'fill' || !colors) continue;
    const paint = (layer.paint = layer.paint || {});
    const sourceLayer = layer['source-layer'];
    if (sourceLayer === 'building') {
      if (colors.building) paint['fill-color'] = colors.building;
      if (colors.buildingOutline) paint['fill-outline-color'] = colors.buildingOutline;
    } else if (sourceLayer === 'park' && colors.park) {
      paint['fill-color'] = colors.park;
    } else if (sourceLayer === 'landcover' && colors.landcover) {
      paint['fill-color'] = colors.landcover;
    }
  }
  return out;
}

// ── 대체 바탕 (계약 8절) ──────────────────────────────────────────────────────
/** OpenFreeMap 스타일 실패 때 같은 MapLibre 지도에 까는 CARTO light_all 래스터. 지도 글자는 CARTO 가 구운 것. */
export function cartoRasterStyle(tileUrl: string, attribution: string, pixelRatio = 1) {
  return {
    version: 8 as const,
    sources: {
      carto: {
        type: 'raster' as const,
        tiles: [tileUrl.replace('{r}', pixelRatio > 1 ? '@2x' : '')],
        tileSize: 256,
        maxzoom: 20,
        attribution,
      },
    },
    layers: [{ id: 'carto-light', type: 'raster' as const, source: 'carto' }],
  };
}

export type MapPath = 'leaflet' | 'openfreemap' | 'carto';

/** WebGL 없음 → Leaflet. 스타일 실패 + CARTO 키 있음 → CARTO 래스터. 키도 없음 → Leaflet. */
export function chooseMapPath(state: { webgl: boolean; styleOk: boolean; cartoKey: boolean }): MapPath {
  if (!state.webgl) return 'leaflet';
  if (state.styleOk) return 'openfreemap';
  return state.cartoKey ? 'carto' : 'leaflet';
}

let webglCache: boolean | null = null;

/**
 * MapLibre 6 은 WebGL2 만 받는다(d.ts: `contextType` 은 'webgl2' 뿐). 전역 존재만으로는 모자라
 * (`--disable-webgl2` 브라우저에도 전역은 남는다) 캔버스에서 실제로 문맥을 얻어 본다.
 * 전역이 아예 없으면(jsdom) getContext 를 부르지 않는다. 얻은 문맥은 바로 놓아 문맥 수를 아낀다.
 */
export function canUseWebGL(): boolean {
  if (webglCache !== null) return webglCache;
  webglCache = false;
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined'
      || typeof (window as unknown as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext === 'undefined') {
      return webglCache;
    }
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      webglCache = true;
    }
  } catch {
    webglCache = false;
  }
  return webglCache;
}

// ── 경로 선 (계약 4절) ────────────────────────────────────────────────────────
export interface RouteLineInput {
  path: [number, number][]; // [위도, 경도] — routeSegments 와 같은 순서
  color: string;
  dashed: boolean;
}

export interface RouteLineTokens {
  brand: string;
  notice: string;
}

/** 실선 = 노선 색 그대로(없으면 브랜드). 점선 = 힘든 구간이면 --ec-notice, 아니면 브랜드 보라. */
export function routeLineColor(seg: RouteLineInput, tokens: RouteLineTokens): string {
  if (!seg.dashed) return seg.color || tokens.brand;
  return (seg.color || '').toUpperCase() === FALLBACK_HARD_COLOR ? tokens.notice : tokens.brand;
}

/** routeSegments 는 [위도, 경도], GeoJSON 은 [경도, 위도]. */
export function toLngLat(point: [number, number]): [number, number] {
  return [point[1], point[0]];
}

export function routeFeatureCollection(segments: RouteLineInput[], tokens: RouteLineTokens) {
  return {
    type: 'FeatureCollection' as const,
    features: segments
      .filter((seg) => seg.path.length >= 2)
      .map((seg) => ({
        type: 'Feature' as const,
        properties: { color: routeLineColor(seg, tokens), dashed: seg.dashed },
        geometry: { type: 'LineString' as const, coordinates: seg.path.map(toLngLat) },
      })),
  };
}

// ── 핀 (계약 5절) ─────────────────────────────────────────────────────────────
/**
 * 공공누리 1유형으로 재인코딩한 사본(같은 id 의 `public/Type1_*` 원본이 있음). 새로 넣을 때는
 * 원본 파일이 public 에 있는지 확인한다 — tests/unit/map-rules.test.ts 가 잠근다.
 */
export const KOGL_TYPE1_REENCODED: readonly string[] = ['/1uA0qa_반포대교(1).webp'];

/**
 * 핀에 얹어도 되는 사진 경로 또는 null(번호 배지만). `/Type1_` 공공 경로 + 명시 목록만 허용.
 * `/tourists/`(AI 사람 사진), `/<지역>/…`(출처 불명), http·Storage(어드민 업로드), 구글 장소 사진은 전부 null.
 */
export function pinPhotoPath(photo: string | null | undefined): string | null {
  if (typeof photo !== 'string' || !photo) return null;
  if (KOGL_TYPE1_REENCODED.includes(photo)) return photo;
  if (/^\/Type1_[^/]+$/.test(photo) && !photo.includes('..')) return photo;
  return null;
}

export function pinAriaLabel(order: number, label: string, time?: string): string {
  return `${order}. ${label || `#${order}`}${time ? `, ${time}` : ''}`;
}

export const PIN_PHOTO_SIZE = 44;

/**
 * 숨길 사진이면 true(사진 숨김·배지만). 배지가 먼저다 — 사진 네모(핀 가운데 바로 위 44×44)가
 * ① 다른 핀의 번호 배지 가운데를 덮거나 ② 앞 순서의 보이는 사진과 겹치면 숨긴다.
 * 입력 = 모든 핀의 화면 좌표(방문 순서), photo:false = 사진 없는 핀(배지로만 센다, 늘 false).
 * ponytail: O(n²) 이중 반복 — 1차 지도는 핀 ≤ 12쯤. 큰 지도(2차)에서 핀이 수십 개면 격자 버킷으로 바꾼다.
 */
export function photoOverlaps(points: { x: number; y: number; photo?: boolean }[], size = PIN_PHOTO_SIZE): boolean[] {
  const shown: { x: number; y: number }[] = [];
  return points.map((p, i) => {
    if (p.photo === false) return false;
    const coversBadge = points.some((q, j) => j !== i && Math.abs(q.x - p.x) <= size / 2 && q.y <= p.y && p.y - q.y <= size);
    const hit = coversBadge || shown.some((q) => Math.abs(p.x - q.x) < size && Math.abs(p.y - q.y) < size);
    if (!hit) shown.push(p);
    return hit;
  });
}

/** 사진 핀이 있으면 위 64(사진 높이), 아래는 늘 40(출처 줄 자리). */
export function fitPadding(hasPhoto: boolean) {
  return hasPhoto
    ? { top: 64, bottom: 40, left: 28, right: 28 }
    : { top: 28, bottom: 40, left: 28, right: 28 };
}

// ── 엔진 연결 ────────────────────────────────────────────────────────────────
export interface RouteMapPin {
  lat: number;
  lng: number;
  order: number;
  label: string;
  time?: string;
  photo?: string | null;
}

export interface RouteMapSegment extends RouteLineInput {
  label?: string | null;
  board?: { lat: number; lng: number; name: string } | null;
}

export interface RouteMapNearby {
  lat: number;
  lng: number;
  name: string;
  emoji: string;
  reason?: string;
}

export interface RouteMapOptions {
  language: Language;
  pins: RouteMapPin[];
  segments: RouteMapSegment[];
  nearby?: RouteMapNearby[];
  /** false = MOOD 공유 카드(조작·단추 없음). */
  interactive?: boolean;
  /** 실제로 그려진(불러오기 실패 안 한) 사진 핀 수 — 사진 출처 줄을 켤지 정한다. */
  onPhotoCount?: (count: number) => void;
}

export interface RouteMapHandle {
  setPinText(order: number, label: string, time?: string): void;
  remove(): void;
}

/** 지도 상자가 화면 위아래 200px 안에 오면 mount, 멀어지면 unmount(WebGL 문맥을 한꺼번에 여러 개 안 만든다). */
export function mountWhenNear(el: Element, mount: () => () => void): () => void {
  let unmount: (() => void) | null = null;
  if (typeof IntersectionObserver === 'undefined') {
    unmount = mount();
    return () => { if (unmount) unmount(); };
  }
  const io = new IntersectionObserver((entries) => {
    const near = entries[entries.length - 1].isIntersecting;
    if (near && !unmount) {
      unmount = mount();
    } else if (!near && unmount) {
      unmount();
      unmount = null;
    }
  }, { rootMargin: '200px 0px' });
  io.observe(el);
  return () => {
    io.disconnect();
    if (unmount) unmount();
    unmount = null;
  };
}

/**
 * 새 길 시작. 엔진 청크 로드 실패·WebGL 문맥 실패·스타일+CARTO 둘 다 실패면 onFail → 컴포넌트가 Leaflet 길로.
 * 반환 = effect cleanup.
 */
export function startRouteMap(
  container: HTMLElement,
  options: RouteMapOptions,
  onFail: () => void,
  onHandle?: (handle: RouteMapHandle | null) => void,
): () => void {
  return mountWhenNear(container, () => {
    let disposed = false;
    let handle: RouteMapHandle | null = null;
    // 정리된 묶음은 상자를 아예 안 건드린다: 청크를 받는 사이 정리되면 엔진을 안 부르고,
    // 스타일을 받는 사이 정리되면 엔진이 만들기 직전에 멈춘다(isDisposed). 안 그러면 같은 상자에 지도 2개.
    import('./mapEngine')
      .then((engine) => (disposed ? null : engine.createRouteMap(container, options, () => disposed)))
      .then((created) => {
        if (!created) return;
        if (disposed) {
          created.remove();
          return;
        }
        handle = created;
        if (onHandle) onHandle(created);
      })
      .catch(() => {
        if (!disposed) onFail();
      });
    return () => {
      disposed = true;
      if (handle) {
        handle.remove();
        handle = null;
        if (onHandle) onHandle(null);
      }
    };
  });
}
