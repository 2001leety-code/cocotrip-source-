/**
 * Pages that wear the cream look while the home V3 switch is on (customerNight.ts asks).
 * Since 2026-12-20 that is every guest page, an unknown address included. Admin, /mood and the DEV
 * harnesses keep their own surfaces; the two account harnesses show guest pages without signing in.
 * In the first-paint bundle, so keep it small.
 */
const OWN_SURFACE = /^\/(?:admin|mood|preview|dev(?!\/(?:mypage|my-plans)-editorial\/?$))(?:\/|$)/i;

export function isCreamRoute(pathname: string): boolean {
  return !OWN_SURFACE.test(pathname);
}
