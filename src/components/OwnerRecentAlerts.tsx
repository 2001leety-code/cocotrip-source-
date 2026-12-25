import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';

interface OwnerAlert { id: string; atMs: number; title: string; body: string; path: string }
const SEEN_KEY = 'owner-alerts-seen';
const SHOWN = 3;

function readSeen(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}
const isAlert = (item: OwnerAlert | null) => Boolean(item) && typeof item?.id === 'string' && Number.isSafeInteger(item.atMs)
  && typeof item.title === 'string' && typeof item.body === 'string' && /^\/admin\/[a-z-]+(\?|$)/.test(item.path);
const time = (atMs: number) => new Date(atMs).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });

/**
 * 방금 폰에 온 알림. 설치된 Control 앱은 어느 알림을 눌러도 이 화면을 열므로, 맨 위 줄을 누르면 그 건으로 간다.
 * 누른 것은 이 폰에서 사라진다. 못 읽으면 조용히 숨는다 — 아래 문의와 예약은 그대로 보인다. 한국어만(운영자 한 사람이 쓴다).
 */
export function OwnerRecentAlerts({ refreshKey }: { refreshKey?: number | null }) {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<OwnerAlert[]>([]);
  const [seen, setSeen] = useState(readSeen);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await user.getIdToken();
        const response = await fetch('/api/admin-owner-alerts', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal });
        const payload = await response.json();
        if (!controller.signal.aborted && response.ok && payload?.ok === true && Array.isArray(payload.data?.alerts)) setAlerts(payload.data.alerts.filter(isAlert));
      } catch { /* 화면이 새로 읽을 때 함께 다시 읽는다. */ }
    })();
    return () => controller.abort();
  }, [user, refreshKey]);

  function markSeen(ids: string[]) {
    const next = [...new Set([...ids, ...seen])].slice(0, 60);
    setSeen(next);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* 저장이 막혀 있으면 이번 화면에서만 숨긴다. */ }
  }

  const fresh = alerts.filter((item) => !seen.includes(item.id));
  if (!fresh.length) return null;
  return <section aria-labelledby="owner-recent-alerts" className="break-keep rounded-2xl border border-violet-300/30 bg-violet-300/[0.06] px-4 pb-1 pt-2">
    <div className="flex items-center justify-between gap-3">
      <h2 id="owner-recent-alerts" className="text-[15px] font-bold text-white">방금 온 알림 {fresh.length}개</h2>
      <button type="button" onClick={() => markSeen(fresh.map((item) => item.id))}
        className="min-h-[44px] shrink-0 rounded-lg px-2 text-[13px] font-semibold text-slate-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">모두 봤어요</button>
    </div>
    <ul className="divide-y divide-white/[0.08]">{fresh.slice(0, SHOWN).map((item) => <li key={item.id}>
      <Link to={item.path} onClick={() => markSeen([item.id])}
        className="flex min-h-[56px] items-center gap-2 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2"><span className="text-[15px] font-semibold leading-snug text-white">{item.title}</span>
            <time className="text-xs text-slate-400" dateTime={new Date(item.atMs).toISOString()}>{time(item.atMs)}</time></span>
          <span className="mt-0.5 block whitespace-pre-line break-words text-[13px] leading-5 text-slate-300">{item.body}</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
      </Link></li>)}</ul>
    {fresh.length > SHOWN && <p className="pb-2 text-xs text-slate-400">나머지 {fresh.length - SHOWN}개는 위의 것을 보면 이어서 나와요.</p>}
  </section>;
}
