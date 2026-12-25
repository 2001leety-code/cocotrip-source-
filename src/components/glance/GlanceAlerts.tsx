import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, ChevronRight } from 'lucide-react';
import { ReadSheet } from '@/components/glance/Sheet';
import { alertTime, useOwnerAlerts } from '@/hooks/useOwnerAlerts';

/**
 * 방금 폰에 온 알림을 첫 화면 맨 위, 날짜가 있던 자리에 한 줄로(화면이 길어지지 않는다). 설치된 앱은 어느 알림을 눌러도 첫 화면을 열므로, 이 줄이 그 건으로 가는 길이다.
 * 하나면 바로 그 건으로, 여럿이면 창에서 고른다. 새로 온 것이 없으면 날짜가 보인다.
 */
export function GlanceAlerts({ refreshKey, today }: { refreshKey: number; today: string }) {
  const { fresh, markSeen } = useOwnerAlerts(refreshKey);
  const [open, setOpen] = useState(false);
  if (!fresh.length) return <span className="cg-label font-semibold">{today}</span>;
  const first = fresh[0];
  const line = (
    <>
      <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate"><span className="sr-only">방금 온 알림 {fresh.length}개, {alertTime(first.atMs)} </span>{first.title}</span>
      {fresh.length > 1 && <span className="shrink-0 text-[13px]">외 {fresh.length - 1}개</span>}
      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
    </>
  );
  return (
    <div className="cg-alerts">
      {fresh.length === 1
        ? <Link to={first.path} onClick={() => markSeen([first.id])}>{line}</Link>
        : <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>{line}</button>}
      {open && (
        <ReadSheet title={`방금 온 알림 ${fresh.length}개`} onClose={() => setOpen(false)}>
          {fresh.map((item) => (
            <Link key={item.id} to={item.path} onClick={() => markSeen([item.id])} className="cg-line">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-white">{item.title} <time className="cg-label font-normal" dateTime={new Date(item.atMs).toISOString()}>{alertTime(item.atMs)}</time></span>
                <span className="cg-why block whitespace-pre-line break-words">{item.body}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
            </Link>
          ))}
          <button type="button" className="cg-button mt-3 w-full" onClick={() => { markSeen(fresh.map((item) => item.id)); setOpen(false); }}>모두 봤어요</button>
        </ReadSheet>
      )}
    </div>
  );
}
