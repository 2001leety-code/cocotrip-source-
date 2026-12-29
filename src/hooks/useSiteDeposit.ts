import { useEffect, useState } from 'react';
import { fetchPromoConfig } from '@/lib/promoConfig';
import { siteDepositOf } from '../../api/_shared/site-deposit.js';

export type SiteDeposit = NonNullable<ReturnType<typeof siteDepositOf>>;

/** 이 상품을 지금 보증금으로 파는가(서버 스위치 + 상품 + 금액). 모르거나 못 읽으면 null = 지금처럼 전액. 청구 금액은 서버가 다시 센다. */
export function useSiteDeposit(productType: string, totalKRW: number, skip: boolean): SiteDeposit | null {
  const could = skip ? null : siteDepositOf(productType, totalKRW);
  const ask = could !== null;
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!ask) return undefined;
    let live = true;
    fetchPromoConfig().then((config) => { if (live) setOn(!!config && config.siteDeposit === true); }).catch(() => undefined);
    return () => { live = false; };
  }, [ask]);
  return on ? could : null;
}
