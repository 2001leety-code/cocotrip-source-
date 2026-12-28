import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { adminNavCopy } from '@/lib/adminNavCopy';

const ICON_BUTTON = 'inline-flex h-11 min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-200 hover:bg-white/[0.07] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300';

/**
 * 관리 화면 공통 머리글. 뒤로는 항상 '방금 있던 화면' 으로 간다
 * (예전에는 어디서 왔든 관리자 홈으로 갔다). 앱이 이 화면부터 열렸으면 전체 메뉴로 간다.
 */
export function AdminPageHeader({ title, detail, onRefresh, refreshing = false, actions, showBack = true }: {
  title: ReactNode;
  detail?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  actions?: ReactNode;
  showBack?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const copy = adminNavCopy[useLanguage().language];
  // 읽을 것이 이미 와 있으면 눈 깜짝할 새에 끝나 눌린 줄 모른다. 누르면 적어도 한 바퀴는 돈다.
  const [turning, setTurning] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const refresh = () => { window.clearTimeout(timer.current); setTurning(true); timer.current = window.setTimeout(() => setTurning(false), 700); onRefresh?.(); };
  return (
    <header className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#111318]">
      <div className="mx-auto flex min-h-[56px] w-full max-w-6xl items-center gap-1 px-1.5 py-1.5 sm:px-4">
        {showBack ? (
          <button type="button" aria-label={copy.back} className={ICON_BUTTON}
            onClick={() => { if (location.key === 'default') navigate('/admin'); else navigate(-1); }}>
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        ) : <span className="w-2.5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold leading-tight text-white">{title}</h1>
          {detail && <div className="min-w-0 text-xs text-slate-400">{detail}</div>}
        </div>
        {actions}
        {onRefresh && (
          <button type="button" aria-label={copy.refresh} disabled={refreshing} onClick={refresh} className={ICON_BUTTON}>
            <RefreshCw className={`h-[18px] w-[18px] ${refreshing || turning ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
}
