import { AgainButton } from '@/components/admin/AgainButton';
import { useCallback, useEffect, useId, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Info, TriangleAlert } from 'lucide-react';
import { CountUp, GoButton, HoldButton, Leaf } from '@/components/glance/Feel';
import { ReadSheet } from '@/components/glance/Sheet';
import type { Did } from '@/lib/didIt';
import { freeJob, useAct, useJob } from '@/lib/jobs';
import { plainTrouble } from '@/lib/plainTrouble';
import { feelPresses, still } from '@/lib/pressFeel';
import '@/styles/control-glance.css';
import '@/styles/control-short.css';

feelPresses();

export interface ShortTab<K extends string> { key: K; label: string; /** null = 못 셌다 */ count?: number | string | null }

/** 갈래 고르기. 수가 있으면 수가 먼저, 이름이 아래. */
export function ShortTabs<K extends string>({ tabs, value, onChange, label }: { tabs: ShortTab<K>[]; value: K; onChange: (key: K) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="cs-tabs" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`, '--n': tabs.length, '--at': Math.max(0, tabs.findIndex((tab) => tab.key === value)) } as CSSProperties}>
      {tabs.map((tab) => (
        <button key={tab.key} type="button" role="tab" aria-selected={tab.key === value} onClick={() => onChange(tab.key)}>
          {tab.count !== undefined && <b>{tab.count === null ? '?' : typeof tab.count === 'number' ? <CountUp value={tab.count} from={tab.count} /> : tab.count}</b>}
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
    : <div role="alert" className="cs-warn">{body}{onRetry && <AgainButton className="cs-again" onClick={onRetry} />}</div>;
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

const TODAY_WORDS = new Set(['오늘']);
/** '12/26\n오늘' 은 뜯는 달력 한 장으로. 날짜를 모르면 글로 남긴다. */
export function When({ text }: { text: string }) {
  const found = /^(\d{1,2})\/(\d{1,2})(?:\n(.*))?$/.exec(text);
  return found ? <><span className="sr-only">{text}</span><span aria-hidden="true"><Leaf month={found[1]} day={found[2]} word={found[3]?.replace('요일', '')} now={TODAY_WORDS.has(found[3])} /></span></> : <span className="cs-when">{text}</span>;
}

/** 목록 한 줄: 언제, 무엇, 얼마, 지금 상태. 누르면 자세히. todo = 태윤 님이 하실 것이라 종이로 보인다. */
export function ShortRow({ when, pic, title, tail, sub, value, word, tone = 'plain', flag = false, todo = false, onOpen }: {
  when?: string; /** 앞에 두는 작은 사진. 빈 글이면 사진 없는 자리만 */ pic?: string; title: string; /** 이름이 길어도 줄이지 않고 뒤에 보일 것(몇 명) */ tail?: string; sub?: string; value?: string; word?: string; tone?: ShortTone; flag?: boolean; todo?: boolean; onOpen: () => void;
}) {
  return (
    <button type="button" className={`cs-row ${todo ? 'is-todo' : ''}`} aria-haspopup="dialog" onClick={onOpen}>
      {when !== undefined && <When text={when} />}
      {pic !== undefined && <span className="cs-pic">{pic && <img src={pic} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = 'none'; }} />}</span>}
      <span className="min-w-0 flex-1">
        <span className="cs-title">{flag && <TriangleAlert className={`mr-1 inline h-4 w-4 ${todo ? 'text-amber-700' : 'text-amber-300'}`} aria-label="확인 필요" />}{tail ? <span className="flex"><span className="min-w-0 truncate">{title}</span><span className="shrink-0 whitespace-pre">{tail}</span></span> : title}</span>
        {sub && <span className="cs-sub">{sub}</span>}
      </span>
      {(value || word) && (
        <span className="shrink-0 text-right">
          {value && <span className="cs-value">{value}</span>}
          {word && <span className={`cs-word is-${tone} ${todo ? '' : TONES[tone]}`}>{word}</span>}
        </span>
      )}
      {todo && <ChevronRight className="-ml-2 -mr-1 h-5 w-5 shrink-0 text-[#6e5e4a]" aria-hidden="true" />}
    </button>
  );
}

/** 목록 위 큰 숫자 하나. 갈래를 바꾸면 그 갈래의 합으로 올라간다. */
export function ShortLead({ value, format, note }: { value: number; format: (value: number) => string; note: string }) {
  return <p className="cs-lead"><b><CountUp value={value} format={format} /></b><span>{note}</span></p>;
}

/** 할 것이 하나도 없을 때. 못 읽었을 때는 쓰지 않는다(없다는 뜻이 아니다). */
export function AllClear({ children }: { children: ReactNode }) {
  return <div className="cs-clear"><span><Check aria-hidden="true" /></span><p>{children}</p></div>;
}

/** 창 안의 이름과 값. */
export function ShortFacts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="cs-facts">{rows.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export interface NumberLine { name: string; value: string; note?: string; bad?: boolean }

/** 이름과 큰 숫자를 한 줄씩. 남은 높이를 고르게 나눠 가진다. */
export function ShortLines({ rows }: { rows: NumberLine[] }) {
  return <ul className="cs-lines">{rows.map((row) => <li key={row.name} className={row.bad ? 'is-bad' : ''}><span>{row.name}{row.note && <small>{row.note}</small>}</span><b>{row.value}</b></li>)}</ul>;
}

/** 이름, 수, 길이로 견주는 막대. part 는 0에서 1. */
export function ShortBar({ name, value, part }: { name: string; value: string; part: number }) {
  return <div className="cs-share"><span><strong>{name}</strong><span className="shrink-0 tabular-nums">{value}</span></span><i style={{ width: `${Math.max(1, Math.min(1, part) * 100)}%` }} /></div>;
}

const LEAST = 3;

/**
 * 긴 목록을 아래로 늘어놓지 않고, 지금 화면에 들어가는 만큼씩 옆으로 넘긴다.
 * 남은 높이를 재서 한 쪽에 몇 줄인지 정한다. 넓으면 두 줄로 나란히.
 */
export function PagedRows<T>({ items, keyOf, render, rowHeight = 62, grow = 0, empty, label }: {
  items: T[]; keyOf: (item: T) => string; render: (item: T) => ReactNode; rowHeight?: number; /** 몇 줄 안 되면 한 줄을 이 높이까지 키워 아래를 비워 두지 않는다 */ grow?: number; empty: ReactNode; label: string;
}) {
  // 처음에 목록이 비어 있으면 상자가 나중에 생긴다. 생길 때부터 재게 상태로 든다.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const id = useId();
  const [room, setRoom] = useState({ rows: 6, columns: 1, height: 0 });
  const [page, setPage] = useState(0);
  // 목록이 비었다가 다시 차면 새 상자는 첫 쪽에서 시작한다. 쪽 번호가 그대로면 보이는 쪽을 누를 수 없다.
  const attach = useCallback((el: HTMLDivElement | null) => { setBox(el); setPage(0); }, []);
  useEffect(() => {
    const el = box;
    if (!el || typeof ResizeObserver !== 'function') return;
    const measure = () => {
      const next = { rows: Math.max(LEAST, Math.floor(el.clientHeight / rowHeight)), columns: el.clientWidth >= 820 ? 2 : 1, height: el.clientHeight };
      setRoom((now) => (now.rows === next.rows && now.columns === next.columns && now.height === next.height ? now : next));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [box, rowHeight]);
  const per = room.rows * room.columns;
  const pages = Math.max(1, Math.ceil(items.length / per));
  const now = Math.min(page, pages - 1);
  const lines = Math.ceil(items.length / room.columns);
  const tall = grow && room.height && lines <= room.rows ? Math.min(grow, Math.max(rowHeight, Math.floor(room.height / lines))) : rowHeight;
  const go = (to: number) => {
    setPage(to);
    if (box && typeof box.scrollTo === 'function') box.scrollTo({ left: to * box.clientWidth, behavior: still() ? 'auto' : 'smooth' });
  };
  if (!items.length) return <div className="cs-empty">{empty}</div>;
  return (
    <div className="cs-paged">
      <div ref={attach} id={id} className="cs-pages" role="group" aria-label={label} style={{ minHeight: Math.min(LEAST, items.length) * rowHeight }}
        onScroll={(event) => { const el = event.currentTarget; if (el.clientWidth) setPage(Math.round(el.scrollLeft / el.clientWidth)); }}>
        {/* 줄 높이는 내용이 정한다. minmax(px, auto) 는 쪽이 모자라면 줄을 내용보다 낮게 눌러, 다음 줄이 단추를 덮는다. 넘치면 그 쪽만 아래로 밀린다. */}
        {Array.from({ length: pages }, (_, i) => (
          <ul key={i} aria-hidden={i !== now} inert={i !== now} style={{ gridAutoRows: 'max-content', gridTemplateColumns: `repeat(${room.columns}, minmax(0, 1fr))` }}>
            {items.slice(i * per, (i + 1) * per).map((item) => <li key={keyOf(item)} style={{ minHeight: tall }}>{render(item)}</li>)}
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

/**
 * 됐는지 답을 못 받은 일. 두 번 되지 않게 단추를 거두고, 서버를 새로 읽어 확인한 뒤에만 다시 풀어 준다.
 * onCheck 는 서버를 새로 읽고, 읽었으면 true 를 돌려준다. 확인할 곳이 이 화면에 없으면 비워 둔다(잠근 채로 둔다).
 */
export function NotSure({ job, children, onCheck }: { job: string; children: ReactNode; onCheck?: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const said = useJob(job)?.said;
  const check = async () => {
    if (!onCheck || busy) return;
    setBusy(true);
    setNote('');
    const from = Date.now();
    const read = await onCheck().catch(() => false);
    setBusy(false);
    setNote(!read ? '새로 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.' : freeJob(job, from) ? '' : '서버가 아직 하는 중일 수 있어요. 1분쯤 뒤에 다시 눌러 주세요.');
  };
  return (
    <div role="alert" className="cs-warns">
      <p>{children}</p>
      {said && /[가-힣]/.test(said) && <p>{said}</p>}
      {note && <p>{note}</p>}
      {onCheck && <button type="button" className="cs-link" disabled={busy} onClick={() => { void check(); }}>{busy ? '읽는 중' : '다시 읽어 확인하기'}</button>}
    </div>
  );
}

const UNSURE = '됐는지 답을 못 받았어요. 두 번 되지 않게 잠가 뒀어요.';

/**
 * 창 안의 한 걸음: 무엇을 할지 다시 묻고, 경고를 접지 않고 보이고, 단추는 하나만 둔다.
 * hold = 돈이 나가거나 되돌릴 수 없는 일(1초쯤 꾹). 답을 못 받으면 됐다고 하지 않고, 창을 닫았다 열어도 단추를 거둔 채로 둔다(lib/jobs.ts).
 */
export function ActStep({ job, ask, why, warns = [], hold = false, label, busyText, unsureText = UNSURE, disabled = false, children, onBack, onCheck, onDo }: {
  /** 무엇을 하는 일인지의 이름표 */ job: string; ask: string; why?: ReactNode; warns?: ReactNode[]; hold?: boolean; label: ReactNode; busyText: string; unsureText?: string; disabled?: boolean; children?: ReactNode; onBack: () => void; onCheck?: () => Promise<boolean>; onDo: () => Promise<Did>;
}) {
  const { busy, unsure, error, run } = useAct(job);
  const go = () => { if (!disabled) void run(onDo); };
  return (
    <div className="cs-step-in">
      <h2 className="cs-ask">{ask}</h2>
      {why && <p className="cg-why mt-1 break-words">{why}</p>}
      <fieldset className="contents" disabled={busy || unsure}>{children}</fieldset>
      {warns.length > 0 && <div className="cs-warns">{warns.map((warn, i) => <p key={i}>{warn}</p>)}</div>}
      {unsure && <NotSure job={job} onCheck={onCheck}>{unsureText}</NotSure>}
      {error && <div role="alert" className="cs-warns"><p>안 됐어요. {plainTrouble(error)}</p></div>}
      <div className="cs-acts">
        <button type="button" className="cg-button" disabled={busy} onClick={onBack}>뒤로</button>
        {!unsure && (hold
          ? <HoldButton busy={busy} busyText={busyText} disabled={disabled} onDone={go}>{label}</HoldButton>
          : <GoButton className="flex-[1.7]" busy={busy} busyText={busyText} disabled={disabled} onClick={go}>{label}</GoButton>)}
      </div>
    </div>
  );
}
