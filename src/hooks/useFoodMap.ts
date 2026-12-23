import { useCallback, useEffect, useState } from 'react';
import { loadFoodMap, type FoodMapView } from '@/lib/foodMap';

export type FoodMapAnswer = FoodMapView | 'not-open' | 'error';

/** An open page asks again at least this often, so a refund or a place taken down does not stay on screen. */
const RECHECK_MS = 3_600_000;

/**
 * GET /api/food-map for the page and for the lines on other pages. The server alone decides what a guest may see,
 * so the answer is asked for again when the pass ends, when the guest comes back to the tab, and every hour.
 * An answer that belongs to another account is dropped, not just hidden.
 */
export function useFoodMap(uid: string | null, ready = true): { answer: FoodMapAnswer | null; retry: () => void } {
  const [state, setState] = useState<{ uid: string | null; answer: FoodMapAnswer } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let latest = 0;
    let endsAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = () => {
      latest += 1;
      const mine = latest;
      clearTimeout(timer);
      // The pass on screen has ended: take the list away first, then ask.
      if (endsAt && Date.now() >= endsAt) { endsAt = 0; setState(null); }
      const settle = (next: (now: FoodMapAnswer | null) => FoodMapAnswer) => {
        if (stopped || mine !== latest) return;
        setState((now) => ({ uid, answer: next(now ? now.answer : null) }));
        timer = setTimeout(load, endsAt ? Math.min(RECHECK_MS, endsAt - Date.now() + 1000) : RECHECK_MS);
      };
      loadFoodMap().then(
        (answer) => {
          if (stopped || mine !== latest) return;
          const until = answer !== 'not-open' && answer.passUntil ? Date.parse(answer.passUntil) : 0;
          // The server says the pass is live. A device clock that runs ahead must not lock it.
          endsAt = until > Date.now() ? until : 0;
          settle(() => answer);
        },
        // A recheck that fails does not take the list from a guest whose pass is still running.
        () => settle((now) => (now && now !== 'not-open' ? now : 'error')),
      );
    };
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) load(); };

    load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      setState(null);
    };
  }, [uid, ready, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { answer: ready && state?.uid === uid ? state.answer : null, retry };
}
