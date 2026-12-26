import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';

export interface OwnerAlert { id: string; atMs: number; title: string; body: string; path: string; /** 결제 알림의 전체 글(손님 정보 없음) */ detail?: string }
const SEEN_KEY = 'owner-alerts-seen';
const DAY_MS = 86_400_000;

function readSeen(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}
const isAlert = (item: OwnerAlert | null) => Boolean(item) && typeof item?.id === 'string' && Number.isSafeInteger(item.atMs)
  && typeof item.title === 'string' && typeof item.body === 'string' && /^\/admin\/[a-z-]+(\?|$)/.test(item.path);
export const alertTime = (atMs: number) => new Date(atMs).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });

/** 방금 폰에 온 알림(fresh)과 이미 눌렀거나 하루가 지난 것(past, 일주일 치). 누른 것은 이 폰에만 적어 둔다. 못 읽으면 빈 목록이다. */
export function useOwnerAlerts(refreshKey?: number | null) {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<OwnerAlert[]>([]);
  const [seen, setSeen] = useState(readSeen);
  const [now, setNow] = useState(0);
  /** 가장 나중의 읽기가 안 됐다. 알림이 없다는 뜻이 아니다. */
  const [failed, setFailed] = useState(false);

  // 켜 둔 채 하루가 지나면 '방금'에서 빠지게 지금 시각을 5분마다 다시 본다.
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 5 * 60_000); return () => window.clearInterval(timer); }, []);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await user.getIdToken();
        const response = await fetch('/api/admin-owner-alerts', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal });
        const payload = await response.json();
        if (!controller.signal.aborted && response.ok && payload?.ok === true && Array.isArray(payload.data?.alerts)) {
          setAlerts(payload.data.alerts.filter(isAlert));
          setNow(Date.now());
          setFailed(false);
        } else if (!controller.signal.aborted) setFailed(true);
      } catch { if (!controller.signal.aborted) setFailed(true); /* 화면이 새로 읽을 때 함께 다시 읽는다. */ }
    })();
    return () => controller.abort();
  }, [user, refreshKey]);

  function markSeen(ids: string[]) {
    const next = [...new Set([...ids, ...seen])].slice(0, 60);
    setSeen(next);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* 저장이 막혀 있으면 이번 화면에서만 숨긴다. */ }
  }

  // 하루가 지난 것은 안 눌렀어도 "방금"이 아니다. 기준은 가장 새로운 알림이 아니라 지금이다.
  const isFresh = (item: OwnerAlert) => !seen.includes(item.id) && now - item.atMs < DAY_MS;
  return { fresh: alerts.filter(isFresh), past: alerts.filter((item) => !isFresh(item)), failed, markSeen };
}
