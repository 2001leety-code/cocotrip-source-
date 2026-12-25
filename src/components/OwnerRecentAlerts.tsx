import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';

interface OwnerAlert { id: string; atMs: number; title: string; body: string; path: string; /** 결제 알림의 전체 글(손님 정보 없음) */ detail?: string }
const SEEN_KEY = 'owner-alerts-seen';
const SHOWN = 3;
const DAY_MS = 86_400_000;

function readSeen(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}
const isAlert = (item: OwnerAlert | null) => Boolean(item) && typeof item?.id === 'string' && Number.isSafeInteger(item.atMs)
  && typeof item.title === 'string' && typeof item.body === 'string' && /^\/admin\/[a-z-]+(\?|$)/.test(item.path);
const time = (atMs: number) => new Date(atMs).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });
const day = (atMs: number) => new Date(atMs).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
const smallButton = 'min-h-[44px] rounded-lg px-2 text-[13px] font-semibold text-slate-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300';
// flex 는 접기 세모를 없앤다 → 누를 수 있다는 표시로 밑줄.
const foldButton = `${smallButton} flex cursor-pointer items-center underline underline-offset-4`;

/** 결제 알림에는 "이 알림을 클로드에게 보내 주세요"가 있다 → 펼쳐서 다 읽고, 한 번에 복사한다. */
function WholeText({ text }: { text: string }) {
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('');
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied('yes'); } catch { setCopied('no'); }
  }
  return <details className="pb-2">
    <summary className={foldButton}>전체 글 보기</summary>
    <p className="whitespace-pre-line break-words rounded-lg bg-black/20 p-3 text-[13px] leading-6 text-slate-200">{text}</p>
    <button type="button" onClick={() => void copy()} className={smallButton}>{copied === 'yes' ? '복사했어요' : '이 글 복사하기'}</button>
    {copied === 'no' && <span role="alert" className="text-xs text-amber-100">복사가 안 됐어요. 글을 길게 눌러 복사해 주세요.</span>}
  </details>;
}

function AlertRow({ item, past = false, onOpen }: { item: OwnerAlert; past?: boolean; onOpen: () => void }) {
  return <li>
    <Link to={item.path} onClick={onOpen}
      className="flex min-h-[56px] items-center gap-2 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2"><span className="text-[15px] font-semibold leading-snug text-white">{item.title}</span>
          <time className="text-xs text-slate-400" dateTime={new Date(item.atMs).toISOString()}>{past ? `${day(item.atMs)} ` : ''}{time(item.atMs)}</time></span>
        <span className="mt-0.5 block whitespace-pre-line break-words text-[13px] leading-5 text-slate-300">{item.body}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
    </Link>
    {typeof item.detail === 'string' && item.detail && <WholeText text={item.detail} />}
  </li>;
}

/**
 * 방금 폰에 온 알림. 설치된 Control 앱은 어느 알림을 눌러도 이 화면을 열므로, 맨 위 줄을 누르면 그 건으로 간다.
 * 누른 것은 이 폰에서 아래 "지난 알림"으로 내려간다(일주일 치). 텔레그램에 남지 않는 알림을 다시 볼 곳이 여기뿐이다. 못 읽으면 조용히 숨는다 — 아래 문의와 예약은 그대로 보인다. 한국어만(운영자 한 사람이 쓴다).
 */
export function OwnerRecentAlerts({ refreshKey }: { refreshKey?: number | null }) {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<OwnerAlert[]>([]);
  const [seen, setSeen] = useState(readSeen);
  const [loadedAt, setLoadedAt] = useState(0);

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
          setLoadedAt(Date.now());
        }
      } catch { /* 화면이 새로 읽을 때 함께 다시 읽는다. */ }
    })();
    return () => controller.abort();
  }, [user, refreshKey]);

  function markSeen(ids: string[]) {
    const next = [...new Set([...ids, ...seen])].slice(0, 60);
    setSeen(next);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* 저장이 막혀 있으면 이번 화면에서만 숨긴다. */ }
  }

  // 하루가 지난 것은 안 눌렀어도 "방금"이 아니다. 기준은 가장 새로운 알림이 아니라 지금이다.
  const isFresh = (item: OwnerAlert) => !seen.includes(item.id) && loadedAt - item.atMs < DAY_MS;
  const fresh = alerts.filter(isFresh);
  const past = alerts.filter((item) => !isFresh(item));
  if (!alerts.length) return null;
  return <section aria-labelledby={fresh.length ? 'owner-recent-alerts' : undefined} aria-label={fresh.length ? undefined : '지난 알림'}
    className={fresh.length ? 'break-keep rounded-2xl border border-violet-300/30 bg-violet-300/[0.06] px-4 pb-1 pt-2' : 'break-keep px-1'}>
    {fresh.length > 0 && <>
      <div className="flex items-center justify-between gap-3">
        <h2 id="owner-recent-alerts" className="text-[15px] font-bold text-white">방금 온 알림 {fresh.length}개</h2>
        <button type="button" onClick={() => markSeen(fresh.map((item) => item.id))} className={`${smallButton} shrink-0`}>모두 봤어요</button>
      </div>
      <ul className="divide-y divide-white/[0.08]">{fresh.slice(0, SHOWN).map((item) => <AlertRow key={item.id} item={item} onOpen={() => markSeen([item.id])} />)}</ul>
      {fresh.length > SHOWN && <p className="pb-2 text-xs text-slate-400">나머지 {fresh.length - SHOWN}개는 위의 것을 보면 이어서 나와요.</p>}
    </>}
    {past.length > 0 && <details>
      <summary className={foldButton}>지난 알림 {past.length}개</summary>
      <ul className="divide-y divide-white/[0.08]">{past.map((item) => <AlertRow key={item.id} item={item} past onOpen={() => markSeen([item.id])} />)}</ul>
    </details>}
  </section>;
}
