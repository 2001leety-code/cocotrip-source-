import { useCallback, useEffect, useRef, useState } from 'react';
import { loadFoodMap, type FoodMapView } from '@/lib/foodMap';

export type FoodMapAnswer = FoodMapView | 'not-open' | 'error';
type Settled = { uid: string | null; answer: FoodMapAnswer; confirmed: boolean };

/** A page left open in front of the guest asks again this often, so a refund or a place taken down does not stay on screen. */
const RECHECK_MS = 5 * 60_000;
const ANSWER_WITHIN_MS = 15_000;

/**
 * GET /api/food-map for the page and for the lines on other pages. The server alone decides what a guest may see,
 * so the answer is asked for again when the pass ends, when the guest comes back to the tab, on `refresh`, and
 * every few minutes. An answer that belongs to another account is dropped, not just hidden.
 *
 * One rule: what cannot be confirmed is not shown. A recheck that fails or takes too long becomes the error with a retry, and
 * `confirmed` is false while a recheck is on its way, so a line that sells the map waits for the answer.
 */
export function useFoodMap(uid: string | null, ready = true) {
  const [state, setState] = useState<Settled | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let latest = 0;
    let endsAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = () => {
      latest += 1;
      const mine = latest;
      const askedAt = Date.now();
      // The pass on screen has ended: take the list away first, then ask.
      if (endsAt && askedAt >= endsAt) { endsAt = 0; setState(null); }
      else setState((now) => now && { ...now, confirmed: false });
      const until = (ms: number) => (endsAt ? Math.min(ms, Math.max(endsAt - Date.now(), 0) + 500) : ms);
      const wait = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => { if (document.visibilityState === 'visible') load(); }, until(ms));
      };
      const fail = () => {
        if (stopped || mine !== latest) return;
        latest += 1; // an answer that still comes is too late
        endsAt = 0;
        setState({ uid, answer: 'error', confirmed: false });
        wait(RECHECK_MS);
      };
      clearTimeout(timer);
      timer = setTimeout(fail, until(ANSWER_WITHIN_MS));
      loadFoodMap().then(
        (answer) => {
          if (stopped || mine !== latest) return;
          // Counted from the moment of asking with the time the server says is left, so neither a slow answer nor a
          // wrong device clock can keep the list open past the end.
          endsAt = answer !== 'not-open' && answer.passUntil ? askedAt + answer.passMsLeft : 0;
          // It ended while the answer was on its way: show nothing and ask once more.
          if (endsAt && Date.now() >= endsAt) { endsAt = 0; setState(null); wait(1000); return; }
          setState({ uid, answer, confirmed: true });
          wait(RECHECK_MS);
        },
        fail,
      );
    };
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) load(); };

    loadRef.current = load;
    load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      stopped = true;
      loadRef.current = () => {};
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      setState(null);
    };
  }, [uid, ready, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const refresh = useCallback(() => loadRef.current(), []);
  const mine = ready && state?.uid === uid ? state : null;
  return { answer: mine ? mine.answer : null, confirmed: !!mine && mine.confirmed, retry, refresh };
}
