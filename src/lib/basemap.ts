/**
 * CARTO basemap (Leaflet raster tiles) — single source for the 3 maps (DayRouteMap, CourseMiniMap,
 * MoodShareRouteMap).
 *
 * 2026-09-29 CARTO terms change: tiles now REQUIRE a key; without one the CDN answers HTTP 200 with an
 * "API KEY REQUIRED" placeholder image (verified 2026-10-11 — production maps were blank). Commercial use is
 * free up to 1M requests/month; the key is a public (browser) key, so it lives in `VITE_CARTO_API_KEY`
 * (🌐 Vercel env, Production + Preview) and should be domain-restricted in the CARTO dashboard.
 * Attribution "© OpenStreetMap contributors © CARTO" is mandatory on every tier.
 *
 * Static `import.meta.env.VITE_…` access only (never dynamic keys — 2026-08-03 bundle leak incident).
 */
const KEY = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim() || '';

/** Builds the tile URL; the new CARTO template has no `{s}` subdomain. */
export function buildCartoTileUrl(key: string = KEY, style = 'voyager'): string {
  const base = `https://basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png`;
  return key ? `${base}?key=${encodeURIComponent(key)}` : base;
}

export const CARTO_VOYAGER_URL = buildCartoTileUrl();
export const CARTO_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
export const CARTO_TILE_OPTIONS = { maxZoom: 20, attribution: CARTO_ATTRIBUTION } as const;
export const cartoKeyConfigured = (): boolean => KEY.length > 0;

/**
 * 2026-12-10 MapLibre 길(지도 3곳 "록핀 방식"). OpenFreeMap Positron 벡터 스타일이 정상 바탕이고,
 * 그 스타일을 못 받으면 같은 MapLibre 지도에 CARTO light_all 회색 래스터를 깐다.
 * light_all 은 rastertiles/ 아래가 아니다(옛 주소 꼴). `{r}` 은 엔진이 화면 배율로 바꾼다.
 * 위 voyager 내보내기는 WebGL 없는 손님의 Leaflet 길이 계속 쓴다.
 */
export const OPENFREEMAP_POSITRON_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const CARTO_LIGHT_ALL_BASE = 'https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
export const CARTO_LIGHT_ALL_URL = KEY ? `${CARTO_LIGHT_ALL_BASE}?key=${encodeURIComponent(KEY)}` : CARTO_LIGHT_ALL_BASE;

if (import.meta.env.DEV && !KEY) {
  console.warn('[basemap] VITE_CARTO_API_KEY is not set — CARTO returns "API KEY REQUIRED" tiles (blank map).');
}
