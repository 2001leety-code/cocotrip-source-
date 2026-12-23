/**
 * AREX express train, Incheon Airport → Seoul Station. The one place for its fare and times:
 * the plan page, RouteAgent, the self-healed arrival guide and the planner prompt read it from here.
 * Source: airportrailroad.com/train/express/introduce, read 2026-12-23 (adult ₩13,000; T1 43 min, T2 51 min).
 */
export const AREX_EXPRESS_FARE_KRW = 13000;
export const AREX_EXPRESS_MIN = { T1: 43, T2: 51 };

/** The terminal of an airport value such as "ICN_T2" or "ICN T2"; null when only "ICN" is known. */
export function arexTerminal(airport) {
  return (/T([12])\b/i.exec(String(airport || ''))?.[0].toUpperCase()) ?? null;
}

/** One number for a schedule. Terminal unknown → the longer time, so nobody plans 8 minutes too few. */
export function arexExpressMin(airport) {
  return AREX_EXPRESS_MIN[arexTerminal(airport) ?? 'T2'];
}

/** For the screen: "43", "51", or "43–51" while the terminal is unknown. */
export function arexExpressMinText(airport) {
  return arexTerminal(airport) ? String(arexExpressMin(airport)) : `${AREX_EXPRESS_MIN.T1}–${AREX_EXPRESS_MIN.T2}`;
}
