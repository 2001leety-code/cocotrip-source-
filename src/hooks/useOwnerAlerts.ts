import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';

export interface OwnerAlert { id: string; atMs: number; title: string; body: string; path: string }
const SEEN_KEY = 'owner-alerts-seen';

function readSeen(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}
const isAlert = (item: OwnerAlert | null) => Boolean(item) && typeof item?.id === 'string' && Number.isSafeInteger(item.atMs)
  && typeof item.title === 'string' && typeof item.body === 'string' && /^\/admin\/[a-z-]+(\?|$)/.test(item.path);
export const alertTime = (atMs: number) => new Date(atMs).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });

/** 방금 폰에 온 알림 가운데 아직 안 누른 것. 누른 것은 이 폰에만 적어 둔다. 못 읽으면 빈 목록이다. */
export function useOwnerAlerts(refreshKey?: number | null) {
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
  return { fresh, markSeen };
}
