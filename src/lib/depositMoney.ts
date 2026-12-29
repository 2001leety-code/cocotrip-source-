import type { SiteDeposit } from '@/hooks/useSiteDeposit';

/** 보증금은 달러로 청구한다. 원화는 옆에 뜻으로만. */
export const depositMoney = (deposit: SiteDeposit) => `$${deposit.depositUSD} USD (₩${deposit.depositKRW.toLocaleString('en-US')})`;
