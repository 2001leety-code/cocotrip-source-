import { useCallback, useEffect, useRef, useState } from 'react';
import { loadFoodMap, type FoodMapView } from '@/lib/foodMap';

export type FoodMapAnswer = FoodMapView | 'not-open' | 'error';
type Settled = { uid: string | null; answer: FoodMapAnswer; confirmed: boolean; goodUntil: number; over: boolean };

/** A page left open in front of the guest asks again this often, so a refund or a place taken down does not stay on screen. */
const RECHECK_MS = 5 * 60_000;
const ANSWER_WITHIN_MS = 15_000;

/**
 * GET /api/food-map for the page and for the lines on other pages. The server alone decides what a guest may see,
 * so the answer is asked for again when it stops being true (`goodForMs`: the pass ends or the day changes in Korea),
 * when the guest comes back to the tab, on `refresh`, and every few minutes. An answer for another account is dropped.
 *
 * One rule: what cannot be confirmed is not shown. While a recheck is on its way a buyer's list, and any answer past its
 * time, is held back (`checking`) and `confirmed` is false, so a line that sells the map waits too. A recheck that fails
 * or takes too long is an error.
 */
export function useFoodMap(uid: string | null, ready = true) {
  const [state, setState] = useState<Settled | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let latest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Runs out with the answer on screen, also while a recheck is on its way. */
    let expiry: ReturnType<typeof setTimeout> | undefined;

    const hold = () => setState((now) => now && { ...now, confirmed: false, over: now.over || Date.now() >= now.goodUntil });
    const load = () => {
      latest += 1;
      const mine = latest;
      const askedAt = Date.now();
      hold();
      const wait = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => { if (document.visibilityState === 'visible') load(); }, ms);
      };
      const fail = () => {
        if (stopped || mine !== latest) return;
        latest += 1; // an answer that still comes is too late
        setState({ uid, answer: 'error', confirmed: false, goodUntil: Infinity, over: false });
        wait(RECHECK_MS);
      };
      clearTimeout(timer);
      timer = setTimeout(fail, ANSWER_WITHIN_MS);
      loadFoodMap().then(
        (answer) => {
          if (stopped || mine !== latest) return;
          // Counted from the moment of asking with the time the server says is left, so neither a slow answer nor a
          // wrong device clock can keep the list open past the end.
          const goodUntil = answer === 'not-open' ? Infinity : askedAt + answer.goodForMs;
          const left = goodUntil - Date.now();
          // It stopped being true while the answer was on its way: keep holding and ask once more.
          if (left <= 0) { wait(1000); return; }
          setState({ uid, answer, confirmed: true, goodUntil, over: false });
          clearTimeout(expiry);
          if (answer !== 'not-open') expiry = setTimeout(hold, left);
          wait(Math.min(left, RECHECK_MS));
        },
        fail,
      );
    };
    const onVisible = () => { if (document.visibilityState === 'visible') load(); else hold(); };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) load(); };

    loadRef.current = load;
    load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      stopped = true;
      loadRef.current = () => {};
      clearTimeout(timer);
      clearTimeout(expiry);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      setState(null);
    };
  }, [uid, ready, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const refresh = useCallback(() => loadRef.current(), []);
  const mine = ready && state?.uid === uid ? state : null;
  const confirmed = !!mine && mine.confirmed;
  const checking = !!mine && !confirmed && typeof mine.answer === 'object' && (mine.over || !!mine.answer.passUntil);
  return { answer: mine && !checking ? mine.answer : null, confirmed, checking, retry, refresh };
}
