/**
 * Pages that wear the cream look while the home V3 switch is on (customerNight.ts asks).
 * A page joins only after its own package: cream clothes over a page that still has night
 * colours inside are unreadable. In the first-paint bundle, so keep it to the patterns.
 */
const CREAM_ROUTES = [
  /^\/tours\/?$/,
  /^\/tours\/[^/]+\/?$/,
  /^\/charter\/?$/,
  /^\/planner\/?$/,
  /^\/my-plans\/[^/]+\/?$/,
];

export function isCreamRoute(pathname: string): boolean {
  return CREAM_ROUTES.some((route) => route.test(pathname));
}
