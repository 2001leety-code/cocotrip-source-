import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '@/lib/authFetch';

export interface CharterPlanPass { code: string; maxDays: number; expiresAt: number }
type Check = { uid: string; key: string; ok: boolean; passes: CharterPlanPass[] };

const RECHECK_GAP_MS = 10_000;
const TIMEOUT_MS = 20_000; // 답이 끝내 안 오면 '확인 중'에 갇히지 않게 실패로 본다
const NO_PASSES: CharterPlanPass[] = [];

/** 서버가 내 차터 예약을 찾아 이용권을 넣고, 지금 쓸 수 있는 것만 돌려준다. null = 확인 실패(이용권이 없다는 뜻이 아니다). */
async function requestPasses(uid: string): Promise<CharterPlanPass[] | null> {
  try {
    const res = await authFetch('/api/charter-plan-perk', { method: 'POST' });
    const body = await res.json();
    // 확인하는 사이에 계정이 바뀌면 서버가 답한 회원이 다르다 → 남의 이용권을 보이지 않는다.
    return res.ok && body?.ok === true && body.uid === uid && Array.isArray(body.passes) ? body.passes : null;
  } catch {
    return null;
  }
}

/**
 * 차터 예약에 딸린 AI 플래너 무료 이용권 확인. uid 가 '' 이면 아무것도 하지 않는다.
 * 다른 기기에서 결제했거나 입금 확인이 늦었을 수 있어, 이 화면으로 돌아올 때·refresh()·visit 이 바뀔 때 다시 본다.
 * passes 는 다시 보는 중이나 실패 때도 같은 회원의 마지막 답을 지킨다(진짜 차단은 쿠폰 조회와 paymentGate). 지금 확인된 답인지는 state 로 본다.
 */
export function useCharterPlanPerk(uid: string, visit = '') {
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<Check | null>(null);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const key = uid ? `${uid}|${attempt}|${visit}` : '';

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    const settle = (passes: CharterPlanPass[] | null) => {
      if (cancelled) return;
      cancelled = true;
      clearTimeout(timer);
      setCheck((prev) => ({ uid, key, ok: passes !== null, passes: passes || (prev?.uid === uid ? prev.passes : NO_PASSES) }));
    };
    const timer = setTimeout(() => settle(null), TIMEOUT_MS);
    void requestPasses(uid).then(settle);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [uid, key]);

  useEffect(() => {
    if (!uid) return;
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < RECHECK_GAP_MS) return;
      last = Date.now();
      refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [uid, refresh]);

  const state: 'idle' | 'checking' | 'ready' | 'failed' = !key ? 'idle' : check?.key !== key ? 'checking' : check.ok ? 'ready' : 'failed';
  return { state, passes: uid && check?.uid === uid ? check.passes : NO_PASSES, refresh };
}
