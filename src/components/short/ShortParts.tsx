import { useCallback, useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Info, TriangleAlert } from 'lucide-react';
import { ReadSheet } from '@/components/glance/Sheet';
import '@/styles/control-glance.css';
import '@/styles/control-short.css';

export interface ShortTab<K extends string> { key: K; label: string; /** null = 못 셌다 */ count?: number | string | null }

/** 갈래 고르기. 수가 있으면 수가 먼저, 이름이 아래. */
export function ShortTabs<K extends string>({ tabs, value, onChange, label }: { tabs: ShortTab<K>[]; value: K; onChange: (key: K) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="cs-tabs" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map((tab) => (
        <button key={tab.key} type="button" role="tab" aria-selected={tab.key === value} onClick={() => onChange(tab.key)}>
          {tab.count !== undefined && <b>{tab.count === null ? '?' : tab.count}</b>}
          <span>{tab.label}</span>
        </button>
      ))}
    </div>
  );
}

/** 접지 않는 경고 한 줄. onOpen 이 있으면 눌러서 그 목록을 보고, onRetry 가 있으면 그 자리에서 다시 읽는다. */
export function ShortWarn({ children, onOpen, onRetry }: { children: ReactNode; onOpen?: () => void; onRetry?: () => void }) {
  const body = <><TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1">{children}</span></>;
  return onOpen
    ? <button type="button" className="cs-warn" aria-haspopup="dialog" onClick={onOpen}>{body}<ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" /></button>
    : <div role="alert" className="cs-warn">{body}{onRetry && <button type="button" className="cs-again" onClick={onRetry}>다시 읽기</button>}</div>;
}

/** 설명은 누를 때만. */
export function ShortNote({ title, label, children }: { title: string; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="cs-note" aria-haspopup="dialog" onClick={() => setOpen(true)}><Info className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{label}</span></button>
      {open && <ReadSheet title={title} onClose={() => setOpen(false)}><div className="cs-read">{children}</div></ReadSheet>}
    </>
  );
}

export type ShortTone = 'plain' | 'good' | 'warn' | 'bad' | 'quiet';
const TONES: Record<ShortTone, string> = { plain: 'text-slate-300', good: 'text-emerald-300', warn: 'text-amber-200', bad: 'text-rose-300', quiet: 'text-slate-400' };

/** 목록 한 줄: 언제, 무엇, 얼마, 지금 상태. 누르면 자세히. */
export function ShortRow({ when, title, sub, value, word, tone = 'plain', flag = false, onOpen }: {
  when?: string; title: string; sub?: string; value?: string; word?: string; tone?: ShortTone; flag?: boolean; onOpen: () => void;
}) {
  return (
    <button type="button" className="cs-row" aria-haspopup="dialog" onClick={onOpen}>
      {when !== undefined && <span className="cs-when">{when}</span>}
      <span className="min-w-0 flex-1">
        <span className="cs-title">{flag && <TriangleAlert className="mr-1 inline h-4 w-4 text-amber-300" aria-label="확인 필요" />}{title}</span>
        {sub && <span className="cs-sub">{sub}</span>}
      </span>
      {(value || word) && (
        <span className="shrink-0 text-right">
          {value && <span className="block text-[15px] font-bold tabular-nums text-white">{value}</span>}
          {word && <span className={`block text-[13px] font-semibold ${TONES[tone]}`}>{word}</span>}
        </span>
      )}
    </button>
  );
}

/** 창 안의 이름과 값. */
export function ShortFacts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="cs-facts">{rows.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

const LEAST = 3;

/**
 * 긴 목록을 아래로 늘어놓지 않고, 지금 화면에 들어가는 만큼씩 옆으로 넘긴다.
 * 남은 높이를 재서 한 쪽에 몇 줄인지 정한다. 넓으면 두 줄로 나란히.
 */
export function PagedRows<T>({ items, keyOf, render, rowHeight = 62, empty, label }: {
  items: T[]; keyOf: (item: T) => string; render: (item: T) => ReactNode; rowHeight?: number; empty: ReactNode; label: string;
}) {
  // 처음에 목록이 비어 있으면 상자가 나중에 생긴다. 생길 때부터 재게 상태로 든다.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const id = useId();
  const [room, setRoom] = useState({ rows: 6, columns: 1 });
  const [page, setPage] = useState(0);
  // 목록이 비었다가 다시 차면 새 상자는 첫 쪽에서 시작한다. 쪽 번호가 그대로면 보이는 쪽을 누를 수 없다.
  const attach = useCallback((el: HTMLDivElement | null) => { setBox(el); setPage(0); }, []);
  useEffect(() => {
    const el = box;
    if (!el || typeof ResizeObserver !== 'function') return;
    const measure = () => {
      const next = { rows: Math.max(LEAST, Math.floor(el.clientHeight / rowHeight)), columns: el.clientWidth >= 820 ? 2 : 1 };
      setRoom((now) => (now.rows === next.rows && now.columns === next.columns ? now : next));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [box, rowHeight]);
  const per = room.rows * room.columns;
  const pages = Math.max(1, Math.ceil(items.length / per));
  const now = Math.min(page, pages - 1);
  const go = (to: number) => {
    setPage(to);
    if (box && typeof box.scrollTo === 'function') box.scrollTo({ left: to * box.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  if (!items.length) return <div className="cs-empty">{empty}</div>;
  return (
    <div className="cs-paged">
      <div ref={attach} id={id} className="cs-pages" role="group" aria-label={label} style={{ minHeight: Math.min(LEAST, items.length) * rowHeight }}
        onScroll={(event) => { const el = event.currentTarget; if (el.clientWidth) setPage(Math.round(el.scrollLeft / el.clientWidth)); }}>
        {Array.from({ length: pages }, (_, i) => (
          <ul key={i} aria-hidden={i !== now} inert={i !== now} style={{ gridAutoRows: `minmax(${rowHeight}px, auto)`, gridTemplateColumns: `repeat(${room.columns}, minmax(0, 1fr))` }}>
            {items.slice(i * per, (i + 1) * per).map((item) => <li key={keyOf(item)}>{render(item)}</li>)}
          </ul>
        ))}
      </div>
      {pages > 1 && (
        <div className="cs-turn">
          <button type="button" aria-controls={id} aria-label="앞 쪽" disabled={now === 0} onClick={() => go(now - 1)}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
          <span role="status">{now + 1} / {pages}</span>
          <button type="button" aria-controls={id} aria-label="다음 쪽" disabled={now === pages - 1} onClick={() => go(now + 1)}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}

export interface ShortPart { key: string; label: string; node: ReactNode; /** 스스로 남은 높이를 채우는 것(PagedRows) */ full?: boolean }

/** 가끔 보는 숫자 화면: 아래로 쌓여 있던 묶음을 갈래로 바꿔 하나씩 보인다. 묶음 안의 것은 그대로다. */
export function ShortSections({ label, parts, foot }: { label: string; parts: ShortPart[]; foot?: ReactNode }) {
  const [now, setNow] = useState(parts[0].key);
  const part = parts.find((item) => item.key === now) || parts[0];
  return (
    <>
      <ShortTabs label={label} value={part.key} onChange={setNow} tabs={parts.map((item) => ({ key: item.key, label: item.label }))} />
      {part.full ? part.node : <div className="flex-1 py-2">{part.node}</div>}
      {foot && <div className="cs-bar border-t border-white/[0.09]">{foot}</div>}
    </>
  );
}
