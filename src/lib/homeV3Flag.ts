/**
 * Home V3 (cream look, film A) switch — design update 2026-12-19, package 1.
 *
 * On when the build sets `VITE_FEATURE_HOME_V3=true`, or when the tab was opened
 * with `?homeV3=1`. The address is read once at load, so moving to another page and
 * back to Home keeps the look although the query is gone. Off = today's site.
 */
export const HOME_V3 = import.meta.env.VITE_FEATURE_HOME_V3 === 'true'
  || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('homeV3') === '1');
