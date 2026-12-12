// 지도 3곳 MapLibre 길(2026-12-10) e2e 공용 — 바깥 지도 요청 0개로 두 길을 다 시험한다.
// OpenFreeMap 스타일 주소에는 소스 없는 작은 스타일을 돌려준다(지도 조각·글꼴 요청 0).
// 앱은 스타일을 fetch 로 받으므로 CORS 머리글이 있어야 한다(없으면 CARTO 대체 길로 빠진다).
import type { Page, Route } from '@playwright/test';

export const OPENFREEMAP_STUB_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'stub-background', type: 'background', paint: { 'background-color': '#eeeeea' } }],
};

const CORS = { 'access-control-allow-origin': '*' };

// 1×1 PNG — MapLibre 래스터 조각은 fetch + 그림 해독이라 SVG·빈 몸은 오류가 된다.
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export const isOpenFreeMapUrl = (url: URL) => url.hostname === 'tiles.openfreemap.org';
/** 새 CARTO 주소는 하위 도메인이 없다(basemaps.cartocdn.com) — 옛 `[a-d].` 꼴도 같이 받는다. */
export const isCartoUrl = (url: URL) => url.hostname === 'basemaps.cartocdn.com' || url.hostname.endsWith('.basemaps.cartocdn.com');

export function fulfillOpenFreeMap(route: Route) {
  if (new URL(route.request().url()).pathname.startsWith('/styles/')) {
    return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(OPENFREEMAP_STUB_STYLE) });
  }
  return route.fulfill({ status: 204, headers: CORS, body: '' });
}

export function fulfillCartoTile(route: Route) {
  return route.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: TINY_PNG });
}

export async function routeOpenFreeMapStub(page: Page, onRoute?: (route: Route) => void) {
  await page.route(isOpenFreeMapUrl, (route) => {
    if (onRoute) onRoute(route);
    return fulfillOpenFreeMap(route);
  });
}

/** addInitScript 용 — webgl 류 문맥을 못 얻게 한다(전역 WebGL2RenderingContext 는 남는다 = 실제 꺼진 브라우저와 같다). */
export function disableWebGLInitScript() {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
    if (/webgl/i.test(String(type))) return null;
    return (original as (...args: unknown[]) => unknown).apply(this, [type, ...rest]);
  } as typeof original;
}
