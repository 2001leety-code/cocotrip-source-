/**
 * 꼭 갈 곳 1차 A5 (2026-12-09) — 무료 미리보기 아래, 결제 전 한 줄. 0곳이면 아무것도 안 그린다.
 * 뜻: 꼭 갈 곳은 이번 일정표에 넣지 않고 일정 화면에 따로 모은다(확인 화면·일정 칸과 같은 뜻).
 */
export function MustVisitPreviewNote({ p, count }: { p: object; count: number }) {
  if (!(count > 0)) return null;
  const text = ((p as Record<string, string | undefined>).mustVisitPreviewNote ||"Your must-visit places ({n}) aren't added to this itinerary. We list them separately on your plan page (Korean name, address and map).")
    .replace('{n}', String(count));
  return <p className="ec-body-sm text-ec-ink-3" data-testid="quick-preview-must-visit-note">{text}</p>;
}
