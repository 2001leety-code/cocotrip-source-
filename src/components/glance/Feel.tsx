import { Children, useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { Check } from 'lucide-react';
import { haptic } from '@/lib/haptic';
import { still } from '@/lib/pressFeel';

export function Van({ size = 34 }: { size?: number }) {
  return (
    <svg viewBox="0 0 34 17" width={size} height={size / 2} aria-hidden="true">
      <path fill="#f4efe7" d="M2 3.6C2 2 3 1.2 4.6 1.2h15.9c2.9 0 4.7.8 6.5 2.9l3 3.3c2 .6 2.8 1.6 2.8 3.4v1.6c0 .8-.5 1.2-1.2 1.2H2.9c-.7 0-1.3-.5-1.3-1.3z" />
      <path fill="#23211f" d="M4.4 3.5h5.8v3.9H4.1zM11.6 3.5h6.8v3.9h-6.8zM19.8 3.5H21c1.7 0 2.9.5 4 1.8l1.8 2.1h-7z" />
      <rect fill="#ffc917" x="30.6" y="9.2" width="2.1" height="1.8" rx=".6" />
      <circle fill="#0f0e0d" cx="8.6" cy="13.4" r="3.3" /><circle fill="#0f0e0d" cx="25.6" cy="13.4" r="3.3" />
      <circle fill="#a49c90" cx="8.6" cy="13.4" r="1.35" /><circle fill="#a49c90" cx="25.6" cy="13.4" r="1.35" />
    </svg>
  );
}

/** 화면에서 누를 것 하나(노랑). 보내는 동안은 단추가 길이 되고 차가 달린다. 답이 올 때까지 멈추지 않는다. */
export function GoButton({ busy = false, busyText = '보내는 중', className = '', disabled, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; busyText?: string }) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} className={`cg-button is-filled ${busy ? 'is-going' : ''} ${className}`}>
      {busy ? <><span className="cg-going" aria-hidden="true"><Van size={30} /></span><span role="status">{busyText}</span></> : children}
    </button>
  );
}

const HOLD_MS = 900;

/**
 * 돈이 나가거나 되돌릴 수 없는 일. 잘못 스쳐서 눌리지 않게 1초쯤 꾹 눌러야 된다.
 * 손을 떼거나, 누르는 사이에 단추가 잠기면 처음으로 돌아간다. 글쇠판은 Enter 나 빈칸을 누르고 있으면 된다. 화면 읽기 프로그램은 꾹 누를 수 없어 두 번 눌러야 된다.
 */
export function HoldButton({ busy = false, busyText = '하는 중', disabled = false, onDone, children }: { busy?: boolean; busyText?: string; disabled?: boolean; onDone: () => void; children: ReactNode }) {
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const timer = useRef(0);
  const off = disabled || busy;
  // 글자(금액)가 바뀌면 앞에서 한 첫 번째 누름은 없던 것이다.
  const label = Children.toArray(children).filter((part) => typeof part === 'string' || typeof part === 'number').join('');
  const [shown, setShown] = useState(label);
  if (shown !== label) { setShown(label); setArmed(false); }
  // 누르기 시작한 때의 것이 아니라 지금 것으로 한다. 그사이 잠겼거나 금액이 바뀌었으면 하지 않는다.
  const now = useRef({ off, onDone, label });
  useEffect(() => { now.current = { off, onDone, label }; });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (off && (holding || armed)) { setHolding(false); setArmed(false); }
  useEffect(() => { if (off) { window.clearTimeout(timer.current); timer.current = 0; } }, [off]);
  useEffect(() => { if (!armed) return; const calm = window.setTimeout(() => setArmed(false), 6000); return () => window.clearTimeout(calm); }, [armed]);
  const stop = () => { window.clearTimeout(timer.current); timer.current = 0; setHolding(false); };
  const start = () => {
    if (off || timer.current) return;
    setHolding(true);
    timer.current = window.setTimeout(() => { stop(); if (now.current.off || now.current.label !== label) return; haptic('success'); now.current.onDone(); }, HOLD_MS);
  };
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!event.repeat) start(); } };
  const onPointerDown = (event: PointerEvent) => { if (event.button === 0) start(); };
  // 손가락으로 누르면 단추 밖으로 끌어도 '나갔다'는 신호가 안 오는 폰이 있다. 자리를 직접 본다.
  const onPointerMove = (event: PointerEvent) => {
    if (!timer.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (event.clientX < box.left - 12 || event.clientX > box.right + 12 || event.clientY < box.top - 12 || event.clientY > box.bottom + 12) stop();
  };
  return (
    <button type="button" className={`cg-button is-danger cg-hold ${busy ? 'is-going' : ''}`} disabled={off} data-holding={holding ? '' : undefined}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onKeyDown={onKeyDown} onKeyUp={(event) => { if (event.key === ' ') event.preventDefault(); stop(); }} onBlur={() => { stop(); setArmed(false); }}
      onContextMenu={(event) => event.preventDefault()} onClick={(event) => { if (event.detail !== 0 || off || timer.current) return; if (armed) { setArmed(false); onDone(); } else setArmed(true); }}>
      {busy ? <><span className="cg-going" aria-hidden="true"><Van size={30} /></span><span role="status">{busyText}</span></> : <><i aria-hidden="true" /><span role={armed ? 'status' : undefined}>{armed ? `한 번 더 누르면 돼요 (${label.replace('꾹 눌러 ', '')})` : holding ? '그대로 누르고 계세요' : children}</span></>}
    </button>
  );
}

/** 끝났다는 도장. 종이 위에 쾅 찍힌다. 서버가 됐다고 답한 뒤에만 쓴다. */
export function Stamp({ text, tone = 'done' }: { text: string; tone?: 'done' | 'back' }) {
  useEffect(() => { haptic('success'); }, []);
  return <p role="status" className={`cg-stamp ${tone === 'back' ? 'is-back' : ''}`}><Check aria-hidden="true" /><span>{text}</span></p>;
}

const COUNT_MS = 700;
/** 처음에는 0에서, 뒤에는 옛 값에서 새 값으로 올라가는 숫자. 값이 그대로면 움직이지 않는다. */
export function CountUp({ value, format = String, from = 0 }: { value: number; format?: (value: number) => string; from?: number }) {
  const node = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    const el = node.current;
    const before = shown.current === null ? from : shown.current;
    shown.current = value;
    if (!el || still() || before === value) return;
    let frame = 0;
    let start = 0;
    const step = (now: number) => {
      if (!start) start = now;
      const x = Math.min(1, (now - start) / COUNT_MS);
      el.textContent = format(Math.round(before + (value - before) * (1 - (1 - x) ** 3)));
      if (x < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); el.textContent = format(value); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <span ref={node}>{format(value)}</span>;
}

/** 뜯는 달력 한 장. 날짜는 읽지 않아도 보인다. */
export function Leaf({ month, day, word, now = false }: { month: string; day: string; word?: string; now?: boolean }) {
  return <span className={`cg-leaf ${now ? 'is-now' : ''}`}><i>{month}월</i><b>{day}</b>{word && <em>{word}</em>}</span>;
}
