import { buyPeriodLines, periodCopy } from '@/lib/planPeriodCopy';

/**
 * 결제 단추 바로 위: 이 플랜을 언제까지 보고 고칠 수 있는지 (2026-12-29).
 * 이 안내가 보인 구매에만 서버가 기한을 적는다(usePlannerHandlers 의 planAccessNotice). 안내를 옮기거나 빼면 그 값도 함께 뺀다.
 */
export function PlanPeriodNotice({ trip, language }: {
  trip: { startDate?: unknown; durationDays?: unknown } | null;
  language: string;
}) {
  const words = periodCopy(language);
  return (
    <div className="ec-panel-quiet space-y-1" data-testid="plan-period-notice">
      <p className="text-[14px] font-semibold text-ec-ink">{words.buyTitle}</p>
      {buyPeriodLines(trip, language).map((line) => <p key={line} className="text-[14px] text-ec-ink-2">{line}</p>)}
      <p className="text-[13px] text-ec-ink-3">{words.buyKeep}</p>
    </div>
  );
}
