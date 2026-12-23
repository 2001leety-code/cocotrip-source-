/**
 * DispatchStopNotes — 예약 캘린더 배차 창 안의 "가는 곳 안내" (2026-12-23).
 * 수락한 기사님께 갈 말과 가는 날에 쉬는 곳을 보내기 전에 보여 준다. 배차를 막지 않는다.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';

export function DispatchStopNotes({ orderID }: { orderID: string }) {
  const { user } = useAuth();
  const [report, setReport] = useState<{ full: string[]; closed?: string } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!user) return;
    let gone = false;
    void (async () => {
      try {
        const query = new URLSearchParams({ orderID });
        const res = await fetch(`/api/admin-stop-notes?${query}`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error);
        if (!gone) { setReport(json); setFailed(false); }
      } catch { if (!gone) { setReport(null); setFailed(true); } }
    })();
    return () => { gone = true; };
  }, [user, orderID]);

  return (
    <div className="rounded-lg border border-gray-800 bg-[#0a0b14] p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-gray-200">가는 곳 안내</span>
        <Link to="/admin/stop-notes" target="_blank" className="inline-flex min-h-[44px] items-center text-xs text-emerald-300 underline">안내 고치기</Link>
      </div>
      {failed && <p className="text-amber-300">안내를 못 읽었어요. 배차는 보내실 수 있고, 안내를 못 붙이면 보낸 뒤에 알려 드려요.</p>}
      {report?.closed && <p role="alert" className="mb-1 rounded-lg border border-amber-400/40 bg-amber-500/10 p-2 text-amber-100">{report.closed}</p>}
      {!report && !failed && <p className="text-gray-400">찾는 중</p>}
      {report && !report.full.length && <p className="text-gray-400">이 예약에서 아는 장소를 못 찾았어요. 필요한 말은 배차 메모에 적어 주세요.</p>}
      {!!report?.full.length && (
        <details>
          <summary className="flex min-h-[44px] cursor-pointer items-center text-gray-300">수락한 기사님께 가는 {report.full.length}곳 보기</summary>
          <div className="space-y-3 pb-1">{report.full.map((block) => <p key={block} className="whitespace-pre-line text-gray-300">{block}</p>)}</div>
        </details>
      )}
    </div>
  );
}
