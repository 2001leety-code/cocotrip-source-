import { Link } from 'react-router-dom';
import { useQuotesOn } from '@/hooks/useQuotesOn';
import { QUOTES_PAGE, type QuoteSeed } from '@/lib/depositQuotes';

/** 문의나 메일을 보다가 바로 견적으로. 스위치가 꺼져 있으면 아무것도 안 보인다. */
export function MakeQuoteLink({ seed }: { seed: QuoteSeed }) {
  return useQuotesOn() ? <Link to={QUOTES_PAGE} state={{ quote: seed }} className="mt-2 inline-flex min-h-[44px] items-center text-sm font-semibold text-slate-200 underline underline-offset-4">이 손님 견적 만들기</Link> : null;
}
