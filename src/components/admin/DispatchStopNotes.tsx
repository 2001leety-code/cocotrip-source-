/**
 * DispatchStopNotes — 예약 캘린더 배차 창 안의 "가는 곳 안내" (2026-12-23).
 * 기사님 글에 붙을 말을 보내기 전에 보여 주고, 그날 쉬는 곳이 있으면 빨갛게 알린 뒤 "그래도 보내기"를 켜야 보낼 수 있게 한다.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';

interface Report { brief: string[]; full: string[]; closed: { id: string; name: string; why: string }[]; stale?: boolean }
export interface ClosedStops { blocked: boolean; okIds: string[] }
interface Props {
  orderID: string;
  memo: string;
  /** blocked = 쉬는 곳이 있는데 아직 "그래도 보내기"를 안 켬 · okIds = 보고도 보내기로 한 쉬는 곳 */
  onChange: (state: ClosedStops) => void;
}

export function DispatchStopNotes({ orderID, memo, onChange }: Props) {
  const { user } = useAuth();
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [agreed, setAgreed] = useState('');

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
      } catch { if (!gone) setFailed(true); }
    }, 400);
    return () => { gone = true; clearTimeout(timer); };
  }, [user, orderID, memo]);

  // 켠 뒤에 메모를 고쳐 다른 쉬는 곳이 생기면 다시 묻는다
  const closedKey = report ? report.closed.map((c) => `${c.id}:${c.why}`).join('|') : '';
  const blocked = !!closedKey && agreed !== closedKey;
  useEffect(() => {
    onChange({ blocked, okIds: agreed && agreed === closedKey ? agreed.split('|').map((k) => k.split(':')[0]) : [] });
  }, [blocked, agreed, closedKey, onChange]);

  return (
    <div className="rounded-lg border border-gray-800 bg-[#0a0b14] p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-gray-200">가는 곳 안내</span>
        <Link to="/admin/stop-notes" target="_blank" className="inline-flex min-h-[44px] items-center text-xs text-emerald-300 underline">안내 고치기</Link>
      </div>
      {failed && <p className="text-amber-300">안내를 못 읽었어요. 쉬는 곳이 있으면 보낼 때 다시 알려 드려요.</p>}
      {!report && !failed && <p className="text-gray-400">찾는 중</p>}
      {report?.stale && <p className="text-amber-300">직접 고치신 말을 지금 못 읽어서 처음 안내로 보여 드려요.</p>}
      {!!closedKey && (
        <div role="alert" className="mb-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-red-200">
          <p className="font-bold">그날 쉬는 곳이 있어요</p>
          {report!.closed.map((c) => <p key={c.id}>{c.name}: {c.why}</p>)}
          <label className="mt-2 flex min-h-[44px] items-center gap-2 text-white">
            <input type="checkbox" className="h-5 w-5 accent-red-500" checked={!blocked} onChange={(e) => setAgreed(e.target.checked ? closedKey : '')} />알고 있어요. 그래도 보내기
          </label>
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
