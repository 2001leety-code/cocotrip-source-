import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';

let asked: Promise<boolean> | null = null;
/** 시험에서 탭을 새로 연 것처럼 되돌린다. */
export function forgetQuotesOn() { asked = null; }

/** 스위치 deposit_quote_enabled 가 켜졌는지. 모르면 꺼진 것으로 보고 메뉴를 내지 않는다. */
export function useQuotesOn(): boolean {
  const { user } = useAuth();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!user) return;
    let live = true;
    if (!asked) {
      asked = user.getIdToken()
        .then((token) => fetch('/api/admin-quotes?only=flag', { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } }))
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { enabled?: unknown } | null) => json !== null && json.enabled === true)
        .catch(() => { asked = null; return false; });
    }
    void asked.then((value) => { if (live) setOn(value); });
    return () => { live = false; };
  }, [user]);
  return on;
}
