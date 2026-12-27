import type { FunnelData } from '@/components/admin/ConversionFunnel';
import { ShortNote } from '@/components/short/ShortParts';

/** 서버 이름은 짧고 어려운 말이라, 여기서는 손님이 한 일로 적는다. */
const DID: Record<string, string> = { wizard_seen: 'AI 플래너를 열어 봄', preview_success: '미리 보기를 받음', payment_started: '결제를 누름', payment_completed: '결제를 끝냄', planner_complete: '플랜을 받음' };
const percent = (n: number) => `${(n * 100).toFixed(1)}%`;

/** 방문과 결제 짧게 보기: 단계마다 한 줄. 가장 많이 떠나는 자리만 색을 준다. */
export function ShortFunnel({ data, total, worst, worstRate, when }: { data: FunnelData; total: string; worst: number; worstRate: number; when: (iso: string) => string }) {
  const steps = data.steps;
  const most = Math.max(1, ...steps.map((step) => step.count));
  return (
    <>
      <div className="cs-bar">
        <p className="text-[15px] font-semibold text-white">최근 {data.days}일, {total}%가 끝까지 갔어요<span className="block text-[13px] font-normal text-slate-400">{when(data.generatedAt)}에 셈</span></p>
      </div>
      <ol className="flex flex-1 flex-col border-t border-white/[0.09]">
        {steps.map((step, i) => {
          const before = i > 0 ? steps[i - 1].count : 0;
          const lost = i > 0 && i === worst;
          return (
            <li key={step.id} className={`cs-step ${lost ? 'is-lost' : ''}`}>
              <span><strong>{DID[step.id] ? DID[step.id] : step.label}</strong><b>{step.count.toLocaleString()}명</b></span>
              <i style={{ width: `${Math.max(1, (step.count / most) * 100)}%` }} />
              {i > 0 && <small>{before === 0 ? '앞 단계가 0명이라 비율이 없어요' : lost ? `앞 단계에서 ${percent(worstRate)}가 떠났어요. 가장 많이 떠나는 자리예요` : `앞 단계의 ${percent(step.count / before)}`}</small>}
            </li>
          );
        })}
      </ol>
      <div className="cs-bar border-t border-white/[0.09]">
        <ShortNote title="세는 법" label="AI 플래너 결제만 세요">
          <p>같은 사람이 위에서 아래 순서로 실제 도착한 단계만 셉니다. AI 플래너 결제만 세고, 순서를 건너뛰면 뺍니다.</p>
          <p>홈페이지 방문 기록(PostHog)으로 셉니다. 전체 예약 수와는 다릅니다.</p>
          <p>본 기간은 {when(data.windowStart)}부터 {when(data.windowEnd)}까지입니다. 가장 최근 기록은 {data.latestEventAt ? when(data.latestEventAt) : '이 기간에 없습니다'}.</p>
        </ShortNote>
      </div>
    </>
  );
}
