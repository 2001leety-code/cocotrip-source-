/**
 * DispatchStopNotes — 예약 캘린더 배차 창 안의 "가는 곳 안내" (2026-12-23).
 * 기사님 글에 붙을 말과, 여행 날짜에 쉬는 곳을 보내기 전에 보여 준다. 알려만 주고 배차를 막지 않는다.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';

interface Report { full: string[]; closed: { id: string; name: string; why: string }[] }

export function DispatchStopNotes({ orderID, memo }: { orderID: string; memo: string }) {
  const { user } = useAuth();
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!user) return;
    let gone = false;
    const timer = setTimeout(async () => {
      try {
        const query = new URLSearchParams({ orderID, memo });
        const res = await fetch(`/api/admin-stop-notes?${query}`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error);
        if (!gone) { setReport(json); setFailed(false); }
      } catch { if (!gone) { setReport(null); setFailed(true); } }
    }, 400);
    return () => { gone = true; clearTimeout(timer); };
  }, [user, orderID, memo]);

  return (
    <div className="rounded-lg border border-gray-800 bg-[#0a0b14] p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-gray-200">가는 곳 안내</span>
        <Link to="/admin/stop-notes" target="_blank" className="inline-flex min-h-[44px] items-center text-xs text-emerald-300 underline">안내 고치기</Link>
      </div>
      {failed && <p className="text-amber-300">안내를 못 읽었어요. 배차는 보내실 수 있고, 안내를 못 붙이면 보낸 뒤에 알려 드려요.</p>}
      {!report && !failed && <p className="text-gray-400">찾는 중</p>}
      {!!report?.closed.length && (
        <div role="alert" className="mb-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-red-200">
          <p className="font-bold">여행 날짜에 쉬는 곳이 있어요</p>
          {report.closed.map((c) => <p key={c.id}>{c.name}: {c.why}</p>)}
          <p className="mt-1 text-gray-300">일정을 확인하고 보내 주세요.</p>
        </div>
      )}
      {report && !report.full.length && <p className="text-gray-400">이 예약에서 아는 장소를 못 찾았어요. 필요한 말은 배차 메모에 적어 주세요.</p>}
      {!!report?.full.length && (
        <details>
          <summary className="flex min-h-[44px] cursor-pointer items-center text-gray-300">기사님 글에 붙는 {report.full.length}곳 보기</summary>
          <div className="space-y-3 pb-1">{report.full.map((block) => <p key={block} className="whitespace-pre-line text-gray-300">{block}</p>)}</div>
        </details>
      )}
    </div>
  );
}
