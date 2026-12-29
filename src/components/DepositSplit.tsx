import type { SiteDeposit } from '@/hooks/useSiteDeposit';
import { depositMoney } from '@/lib/depositMoney';
import { depositWords } from '../../api/_shared/site-deposit.js';

/** 결제 버튼 바로 위: 지금 낼 보증금과 만나는 날 낼 잔금. 손님이 누르기 전에 두 금액을 다 본다. */
export function DepositSplit({ deposit, lang }: { deposit: SiteDeposit; lang: string }) {
  const words = depositWords(lang);
  return (
    <div className="rounded-xl border border-white/15 bg-white/[0.04] px-4 py-3 customer-deposit-split">
      <dl className="space-y-1.5 text-sm">
        <div className="flex items-baseline justify-between gap-3"><dt>{words.deposit}</dt><dd className="font-bold">{depositMoney(deposit)}</dd></div>
        <div className="flex items-baseline justify-between gap-3"><dt>{words.balance}</dt><dd className="font-bold">₩{deposit.balanceKRW.toLocaleString('en-US')}</dd></div>
      </dl>
      <p className="mt-2 text-xs opacity-80">{words.how}</p>
    </div>
  );
}
