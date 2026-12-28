/// <reference lib="WebWorker" />
// Custom Service Worker — VitePWA injectManifest 모드.
// 1) Workbox precache + runtime caching (기존 generateSW workbox 옵션 이전)
// 2) push 이벤트 핸들러 — _send-push.js 발송 payload {title,body,url,tag,icon} 표시
// 3) notificationclick — 클릭 시 url로 focus/open
// 빌드 시 self.__WB_MANIFEST 가 precache 매니페스트로 치환됨.
import { precacheAndRoute, cleanupOutdatedCaches, matchPrecache } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly, StaleWhileRevalidate } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { freshHome, isHomeNavigation } from './lib/freshHome';
import { focusOwnerControllerForNotification } from './lib/ownerNotificationNavigation';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

// Must stay above precacheAndRoute: the first matching route answers, and the precache would answer with the old home.
registerRoute(
  ({ request, url, sameOrigin }) => sameOrigin && isHomeNavigation(request, url),
  ({ request }) => freshHome(() => fetch(request), () => matchPrecache('/index.html')),
);

precacheAndRoute(self.__WB_MANIFEST || []);

// P235: 이전 SW 버전이 캐시한 구 precache 항목 자동 삭제.
// P230/P231 배포 후 구 JS 번들이 남아 Firestore permission-denied 유발 → "플랜을 찾을 수 없습니다"
// 오표시를 방지. activate 시 구 precache (이전 SW 의 workbox-precache-v2 항목) 자동 정리.
cleanupOutdatedCaches();

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'google-fonts',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  })
);

// PR #428 (Audit CZ4 — 2026-05-14): /api/* MUST NOT be cached by the service
// worker. The previous NetworkFirst route cached every API response for 5
// minutes keyed by URL. /api/voucher?bookingID=X (a PII-laden PDF), /api/
// my-bookings (PII), /api/admin-* etc. were all share-cached across users
// on the same device. If user A loaded their voucher and user B (different
// account, same browser) navigated to the same URL with a different
// Authorization header, an offline or 5s-timeout fallback would serve
// user A's response — cross-user PII leak.
//
// Auth-gated, mutating, or PII-bearing endpoints have no business in a
// shared cache. We force NetworkOnly for the entire /api/* surface; the
// cache name 'api-runtime' is also deleted on activate (below) to clear
// any pre-existing entries from old SW deployments.
registerRoute(
  ({ url }) => url.pathname.startsWith('/api/'),
  new NetworkOnly()
);

registerRoute(
  ({ request }) => request.destination === 'image',
  new StaleWhileRevalidate({
    cacheName: 'images',
    plugins: [
      new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 }),
    ],
  })
);

// ───── Web Push ─────
interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  icon?: string;
  badge?: string;
}

self.addEventListener('push', (event: PushEvent) => {
  let payload: PushPayload = {};
  try {
    if (event.data) payload = event.data.json() as PushPayload;
  } catch {
    payload = { title: 'CocoTrip', body: event.data?.text() || '' };
  }
  const title = payload.title || 'CocoTrip';
  const options: NotificationOptions = {
    body: payload.body || '',
    icon: payload.icon || '/icons/icon-192.png',
    // Android 는 badge 의 투명도만 쓴다 — 불투명한 앱 아이콘을 넣으면 흰 네모로 보인다.
    badge: payload.badge || '/icons/badge-96.png',
    tag: payload.tag,
    data: { url: payload.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const target = (event.notification.data && (event.notification.data as { url?: string }).url) || '/';
  event.waitUntil((async () => {
    if (await focusOwnerControllerForNotification(target, self.location.origin, self.clients)) return;
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      if ('focus' in client) {
        try {
          await (client as WindowClient).focus();
          if ('navigate' in client) await (client as WindowClient).navigate(target);
          return;
        } catch { /* fall through to openWindow */ }
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

// #pwa-prompt (2026-06-05): autoUpdate→prompt 전환. install 시 즉시 skipWaiting 하지 않음 —
// 새 SW 는 "대기(waiting)" 상태로 머물다가, 사용자가 업데이트 토스트의 [새로고침] 클릭 시
// (updateServiceWorker(true) → 아래 SKIP_WAITING 메시지) 그때 활성화. 배포-중-세션에서 옛 청크가
// cleanupOutdatedCaches 로 삭제되어 작성 중 강제 리로드되던 문제 제거.
// (/my-plans 결제 경로는 PWAUpdatePrompt 가 즉시 updateServiceWorker(true) 호출 = 강제 최신 유지.)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // PR #428 (CZ4): purge the legacy `api-runtime` cache from previous SW
    // deployments. setDefaultHandler/registerRoute only affects future
    // requests — without this, the stale cross-user PDF responses persist
    // until the per-entry TTL (5min) expires on each pre-PR-#428 client.
    try {
      await caches.delete('api-runtime');
    } catch (e) {
      console.warn('[sw] api-runtime cache delete failed:', e);
    }
    await self.clients.claim();
  })());
});
