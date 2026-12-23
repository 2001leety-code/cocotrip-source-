/**
 * AREX express train, Incheon Airport → Seoul Station. The one place for its fare and times:
 * the plan page, RouteAgent, the self-healed arrival guide and the planner prompt read it from here.
 * Source: airportrailroad.com/train/express/introduce, read 2026-12-23 (adult ₩13,000; T1 43 min, T2 51 min).
 */
export const AREX_EXPRESS_FARE_KRW = 13000;
export const AREX_EXPRESS_MIN = { T1: 43, T2: 51 };

/** Minutes for an airport value such as "ICN_T2" or "ICN T2". Without a terminal → T1, as RouteAgent does. */
export function arexExpressMin(airport) {
  return /T2\b/i.test(String(airport || '')) ? AREX_EXPRESS_MIN.T2 : AREX_EXPRESS_MIN.T1;
}
