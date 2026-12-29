import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';

interface MoneyMenus { /** 견적과 보증금 메뉴. 스위치가 꺼져도 받을 현장 잔금이 남았으면 보인다 */ quotes: boolean; /** 새 견적을 만들 수 있나(deposit_quote_enabled) */ make: boolean; /** PayPal로 들어온 돈(paypal_money_enabled) */ paypal: boolean }
const OFF: MoneyMenus = { quotes: false, make: false, paypal: false };
let asked: Promise<MoneyMenus> | null = null;
/** 시험에서 탭을 새로 연 것처럼 되돌린다. */
export function forgetQuotesOn() { asked = null; }

/** 스위치로 켜는 돈 메뉴. 모르면 꺼진 것으로 보고 메뉴를 내지 않는다. */
export function useMoneyMenus(): MoneyMenus {
  const { user } = useAuth();
  const [on, setOn] = useState(OFF);
  useEffect(() => {
    if (!user) return;
    let live = true;
    if (!asked) {
      asked = user.getIdToken()
        .then((token) => fetch('/api/admin-quotes?only=flag', { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } }))
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { enabled?: unknown; collect?: unknown; money?: unknown } | null) => ({ quotes: json !== null && (json.enabled === true || json.collect === true), make: json !== null && json.enabled === true, paypal: json !== null && json.money === true }))
        .catch(() => { asked = null; return OFF; });
    }
    void asked.then((value) => { if (live) setOn(value); });
    return () => { live = false; };
  }, [user]);
  return on;
}
export const useQuotesOn = (): boolean => useMoneyMenus().make;
