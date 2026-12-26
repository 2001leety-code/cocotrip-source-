import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, ChevronRight } from 'lucide-react';
import { WholeText } from '@/components/OwnerRecentAlerts';
import { ReadSheet } from '@/components/glance/Sheet';
import { alertTime, useOwnerAlerts, type OwnerAlert } from '@/hooks/useOwnerAlerts';

const dayOf = (atMs: number) => new Date(atMs).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });

/**
 * 방금 폰에 온 알림을 첫 화면 맨 위, 날짜가 있던 자리에 한 줄로(화면이 길어지지 않는다). 설치된 앱은 어느 알림을 눌러도 첫 화면을 열므로, 이 줄이 그 건으로 가는 길이다.
 * 누르면 창에서 알림의 글을 끝까지 읽고 그 건으로 간다. 새로 온 것이 없으면 날짜와 지난 알림 수가 보인다.
 */
export function GlanceAlerts({ refreshKey, today }: { refreshKey: number; today: string }) {
  const { fresh, past, failed, markSeen } = useOwnerAlerts(refreshKey);
  const [open, setOpen] = useState(false);
  if (!fresh.length && !past.length) return <span className="cg-label font-semibold">{today}{failed && ', 알림을 못 읽었어요'}</span>;
  const row = (item: OwnerAlert, old: boolean) => (
    <div key={item.id} className="cg-alert">
      <Link to={item.path} onClick={() => markSeen([item.id])} className="cg-line">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-white">{item.title} <time className="cg-label font-normal" dateTime={new Date(item.atMs).toISOString()}>{old && `${dayOf(item.atMs)} `}{alertTime(item.atMs)}</time></span>
          <span className="cg-why block whitespace-pre-line break-words">{item.body}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
      </Link>
      {typeof item.detail === 'string' && item.detail && <WholeText text={item.detail} />}
    </div>
  );
  return (
    <div className="cg-alerts" data-quiet={fresh.length ? undefined : ''}>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {fresh.length ? (
          <>
            <Bell className="cg-bell h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate"><span className="sr-only">방금 온 알림 {fresh.length}개, {alertTime(fresh[0].atMs)} </span>{fresh[0].title}</span>
            {fresh.length > 1 && <span className="shrink-0 text-[13px]">외 {fresh.length - 1}개</span>}
            {failed && <span className="shrink-0 text-[13px] text-amber-200">새로 못 읽음</span>}
          </>
        ) : <span className="min-w-0 truncate">{today}, {failed ? '새 알림을 못 읽었어요' : `지난 알림 ${past.length}개`}</span>}
        <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <ReadSheet title={fresh.length ? `방금 온 알림 ${fresh.length}개` : `지난 알림 ${past.length}개`} onClose={() => setOpen(false)}>
          {failed && <p role="alert" className="text-sm leading-6 text-amber-200">새 알림을 못 읽었어요. 아래는 앞서 읽은 것이에요.</p>}
          {(fresh.length ? fresh : past).map((item) => row(item, !fresh.length))}
          {fresh.length > 0 && past.length > 0 && (
            <details className="cg-more"><summary><span className="flex-1 text-[15px] font-semibold text-white">지난 알림 {past.length}개</span><ChevronRight className="cg-arrow h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" /></summary>{past.map((item) => row(item, true))}</details>
          )}
          {fresh.length > 0 && <button type="button" className="cg-button mt-3 w-full" onClick={() => { markSeen(fresh.map((item) => item.id)); setOpen(false); }}>모두 봤어요</button>}
        </ReadSheet>
      )}
    </div>
  );
}
