/** 차터 예약 손님 AI 플래너 무료 이용권 안내 (2026-12-23). 글·대상 상품 = api/_shared/charter-plan-perk-policy.js 하나(메일·서버와 같은 말). */
import { Link } from 'react-router-dom';
import { Ticket } from 'lucide-react';
import { CHARTER_PLAN_PERK_PATH, charterPlanPerkCopy, isCharterPlanPerkProduct } from '../../api/_shared/charter-plan-perk-policy.js';

/** 결제 전 한 줄. 대상 상품이 아니면 아무것도 그리지 않는다. */
export function CharterPlanPerkOffer({ productType, language }: { productType: string; language: string }) {
  if (!isCharterPlanPerkProduct(productType)) return null;
  return (
    <p className="flex items-start gap-2 text-[13px] leading-relaxed text-white/70" data-testid="charter-plan-perk-offer">
      <Ticket className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
      <span>{charterPlanPerkCopy(language).offer}</span>
    </p>
  );
}

/** 결제 완료 화면. guest = 로그인하지 않은 손님(받는 방법을 한 줄 더 알린다). */
export function CharterPlanPerkDone({ productTypes, language, guest, onNavigate }: {
  productTypes: string[]; language: string; guest: boolean; onNavigate?: () => void;
}) {
  if (!productTypes.some(isCharterPlanPerkProduct)) return null;
  const copy = charterPlanPerkCopy(language);
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 text-left" data-testid="charter-plan-perk-done">
      <p className="flex items-center gap-2 text-sm font-semibold text-white">
        <Ticket className="w-4 h-4 shrink-0" aria-hidden />
        {copy.title}
      </p>
      {guest && <p className="mt-2 text-[13px] leading-relaxed text-white/80">{copy.how}</p>}
      <p className="mt-2 text-[13px] leading-relaxed text-white/60">{copy.terms}</p>
      <Link to={CHARTER_PLAN_PERK_PATH} onClick={onNavigate}
        className="mt-3 inline-flex min-h-[44px] items-center text-sm font-semibold text-white underline underline-offset-4">
        {copy.cta}
      </Link>
    </div>
  );
}
