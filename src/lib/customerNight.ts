import { isCreamRoute } from '@/lib/creamRoutes';
import { HOME_V3 } from '@/lib/homeV3Flag';

/**
 * Customer routes that wear the approved v3 night look (src/styles/customer-night.css).
 *
 * Allow-list on purpose: admin, /mood, DEV harnesses (/dev, /preview) and
 * /charter-legacy never match, so they keep their own surfaces. Prefix entries
 * match the exact path or a `/`-separated child only — `/charter` does not
 * match `/charter-legacy`.
 */
const CUSTOMER_NIGHT_PREFIXES = [
  '/region',
  '/map',
  '/food-map',
  '/assistant',
  '/charter',
  '/planner',
  '/tours',
  '/links',
  '/whatsapp-support',
  '/community',
  '/guide',
  '/about',
  '/terms',
  '/privacy',
  '/account-deletion',
  '/travel-terms',
  '/mypage',
  '/my-plans',
  '/s',
] as const;

export function isCustomerNightPath(pathname: string): boolean {
  if (pathname === '/') return true;
  return CUSTOMER_NIGHT_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Theme scope class of a route. Home and the pages in creamRoutes.ts are cream
 * (src/styles/customer-cream.css) while the V3 switch is on; every other customer route is
 * night; admin, /mood and DEV get none.
 */
export function customerThemeClass(pathname: string): 'ec-cream' | 'ec-night' | undefined {
  if (HOME_V3 && (pathname === '/' || isCreamRoute(pathname))) return 'ec-cream';
  return isCustomerNightPath(pathname) ? 'ec-night' : undefined;
}

/**
 * Routes that wear Home's own chrome (header/menu/footer from home-dope.css):
 * Home and the exact Planner entry only. `/planner/share/*` and every other
 * night route keep the shared night shell. Cream pages wear it too, by theme (Header.tsx).
 */
export function isHomeChromePath(pathname: string): boolean {
  return pathname === '/' || pathname === '/planner';
}
