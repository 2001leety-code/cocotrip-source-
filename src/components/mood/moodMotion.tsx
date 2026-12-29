/**
 * MOOD 화면의 움직임 조각. 모양과 시간은 mood.css 에 있고, 여기는 언제 움직일지만 정한다.
 * 돈이 바뀌는 움직임(숫자 구르기, 도장, 표 찢기)은 서버가 됐다고 답한 뒤에만 부른다.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motionWait } from '@/components/mood/moodCalm';
import { holdBack } from '@/lib/sheetBack';

/** 납작한 승합차. 바퀴는 부모에 mp-go 가 붙은 동안만 돈다. */
export function MoodVan({ className = '', style, dark = false }: { className?: string; style?: CSSProperties; dark?: boolean }) {
  return (
    <svg className={`mp-van ${dark ? 'mp-van-dark' : ''} ${className}`} style={style} viewBox="-332 -262 664 282" aria-hidden="true" focusable="false">
      <path className="mp-van-body" d="M-318-52L-324-172Q-322-234-262-244Q-60-262 92-248Q204-228 286-142Q322-114 326-78Q328-44 300-40L-300-38Q-316-40-318-52Z" />
      <path className="mp-van-glass" d="M-294-138L-290-200Q-284-218-252-222L-160-228V-138ZM-144-230H-20V-138H-144ZM-4-231H108V-138H-4ZM124-224Q182-202 232-138H124Z" />
      <rect x="-324" y="-196" width="13" height="92" rx="5" fill="#C23B2A" />
      <rect x="296" y="-116" width="27" height="30" rx="8" fill="#FFC915" />
      <rect x="-320" y="-110" width="630" height="6" fill="#0002" />
      {[-206, 206].map((x) => (
        <g key={x} className="mp-wheel">
          <circle cx={x} cy="-40" r="56" fill="#07161f" />
          <circle cx={x} cy="-40" r="34" fill="#d9cfbf" />
          <path d={`M${x - 34}-40H${x + 34}M${x - 17}-69.4L${x + 17}-10.6M${x + 17}-69.4L${x - 17}-10.6`} stroke="#07161f" strokeWidth="8" />
        </g>
      ))}
    </svg>
  );
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function DigitColumn({ digit, order }: { digit: number; order: number }) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAt(digit));
    return () => cancelAnimationFrame(frame);
  }, [digit]);
  return (
    <span className="mp-digit">
      <span style={{ transform: `translateY(${at * -1.1}em)`, transitionDelay: `${order * 35}ms` }}>
        {DIGITS.map((d) => <span key={d}>{d}</span>)}
      </span>
    </span>
  );
}

/** 구르는 금액. 읽어 주는 프로그램에는 글자 한 줄로만 들린다. */
export function MoodDigits({ value, className = '' }: { value: number; className?: string }) {
  const amount = Math.round(Number(value) || 0);
  const text = Math.abs(amount).toLocaleString('ko-KR');
  return (
    <span className={`mp-digits ${className}`}>
      <span className="sr-only">{amount < 0 ? '-' : ''}{text}원</span>
      <span aria-hidden="true" className="mp-digits-row">
        {amount < 0 && <span>-</span>}
        {[...text].map((char, index) => {
          // 자리는 오른쪽부터 센다. 자릿수가 늘어도 원래 있던 자리가 그대로 구른다.
          const place = text.length - index;
          return /\d/.test(char)
            ? <DigitColumn key={`d${place}`} digit={Number(char)} order={index} />
            : <span key={`c${place}`}>{char}</span>;
        })}
        <span className="mp-won">원</span>
      </span>
    </span>
  );
}

export function MoodStamp({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`mp-stamp ${className}`}>{children}</span>;
}

const HOLD_MS = 1500;

/** 1.5초 꾹 눌러야 실행되는 단추. 자판과 읽어 주는 프로그램은 onAsk 로 두 번 묻는 길을 쓴다. */
export function MoodHoldButton({ label, busyLabel, busy, onDone, onAsk }: {
  label: string; busyLabel: string; busy: boolean; onDone: () => void; onAsk: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef(0);
  const stop = () => { window.clearTimeout(timer.current); timer.current = 0; setHolding(false); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={`mp-hold ${holding || busy ? 'is-on' : ''}`}
      disabled={busy}
      onPointerDown={(event) => {
        if (busy || (event.pointerType === 'mouse' && event.button !== 0)) return;
        setHolding(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => { timer.current = 0; setHolding(false); onDone(); }, HOLD_MS);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => { if (event.detail === 0) onAsk(); }}
    >
      <span>{busy ? busyLabel : label}</span>
      <span className="mp-hold-fill" aria-hidden="true">{busy ? busyLabel : label}</span>
    </button>
  );
}

const PULL_REST = 88;
const PULL_READY = 72;

/** 맨 위에서 아래로 당기면 차가 길을 지나가며 새로 읽는다. 끌리는 동안 화면을 다시 그리지 않고 자리만 옮긴다. */
export function MoodPull({ disabled, onRefresh, children }: { disabled: boolean; onRefresh: () => Promise<unknown>; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const lane = useRef<HTMLDivElement>(null);
  const refresh = useRef(onRefresh);
  useEffect(() => { refresh.current = onRefresh; });
  useEffect(() => {
    const el = body.current; const road = lane.current;
    if (!el || !road || disabled) return undefined;
    let startX = 0; let startY = 0; let pulled = 0; let mode: 'idle' | 'maybe' | 'pull' | 'busy' = 'idle';
    let here = true;
    const place = (y: number, ease = '') => {
      el.style.transition = ease; el.style.transform = y ? `translateY(${y}px)` : '';
      road.style.visibility = y ? 'visible' : 'hidden';
      road.style.setProperty('--pull', String(Math.min(1, y / PULL_REST)));
    };
    const rest = () => {
      place(0, 'transform 380ms cubic-bezier(.16,1,.3,1)'); road.classList.remove('mp-go', 'is-leaving'); mode = 'idle';
    };
    const start = (event: TouchEvent) => {
      if (mode === 'busy') return;
      const target = event.target as HTMLElement | null;
      if (window.scrollY > 0 || event.touches.length !== 1 || target?.closest('input,textarea,select')) { mode = 'idle'; return; }
      startX = event.touches[0].clientX; startY = event.touches[0].clientY; pulled = 0; mode = 'maybe';
    };
    const move = (event: TouchEvent) => {
      if (mode !== 'maybe' && mode !== 'pull') return;
      const dx = event.touches[0].clientX - startX; const dy = event.touches[0].clientY - startY;
      if (mode === 'maybe') {
        if (Math.abs(dx) > 10 || dy < -4) { mode = 'idle'; return; }
        if (dy < 8) return;
        mode = 'pull'; road.classList.add('mp-go');
      }
      if (event.cancelable) event.preventDefault();
      pulled = Math.max(0, dy * 0.5); if (pulled > PULL_REST) pulled = PULL_REST + (pulled - PULL_REST) * 0.25;
      place(pulled);
    };
    const end = () => {
      if (mode !== 'pull') { if (mode === 'maybe') mode = 'idle'; return; }
      if (pulled < PULL_READY) { rest(); return; }
      mode = 'busy';
      place(PULL_REST, 'transform 200ms ease-out'); road.classList.add('is-leaving');
      void Promise.all([refresh.current(), motionWait(700)]).catch(() => undefined).then(() => { if (here) rest(); });
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    const root = document.documentElement; const before = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = 'contain';
    return () => {
      here = false; root.style.overscrollBehaviorY = before; place(0);
      el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end);
    };
  }, [disabled]);
  return (
    <div className="mp-pull">
      <div ref={lane} className="mp-pull-lane" aria-hidden="true"><MoodVan /></div>
      <div ref={body} className="mp-pull-body">{children}</div>
    </div>
  );
}

/** 아래에서 올라오는 창. 폰의 뒤로 단추, 바깥 누르기, 손잡이 끌기로 닫힌다. */
export function MoodSheet({ label, onClose, locked = false, children }: { label: string; onClose: () => void; locked?: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const latest = useRef({ onClose, locked });
  useEffect(() => { latest.current = { onClose, locked }; });
  const close = useRef(() => {
    if (latest.current.locked) return false;
    setLeaving(true);
    void motionWait(220).then(() => latest.current.onClose());
    return true;
  });
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    const release = holdBack(() => close.current());
    const key = (event: KeyboardEvent) => {
      // 이 창 위에 다른 창(영수증, 변경)이 떠 있으면 그 창이 먼저 닫힌다.
      if (event.key === 'Escape' && document.querySelectorAll('[role="dialog"]').length <= 1) close.current();
    };
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { release(); document.removeEventListener('keydown', key); document.body.style.overflow = overflow; opener?.focus?.({ preventScroll: true }); };
  }, []);
  const drag = useRef({ y: 0, on: false });
  const setY = (y: number, ease = '') => { const el = panel.current; if (el) { el.style.transition = ease; el.style.transform = y ? `translateY(${y}px)` : ''; } };
  return (
    <div className={`mp mp-sheet ${leaving ? 'is-leaving' : ''}`}>
      <div className="mp-scrim" onClick={() => close.current()} />
      <div ref={panel} className="mp-sheet-panel" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <div
          className="mp-sheet-grip"
          onPointerDown={(event) => { drag.current = { y: event.clientY, on: true }; event.currentTarget.setPointerCapture?.(event.pointerId); }}
          onPointerMove={(event) => { if (drag.current.on) setY(Math.max(0, event.clientY - drag.current.y)); }}
          onPointerUp={(event) => {
            if (!drag.current.on) return;
            drag.current.on = false;
            if (event.clientY - drag.current.y > 90) { close.current(); setY(0); } else setY(0, 'transform 260ms cubic-bezier(.16,1,.3,1)');
          }}
          onPointerCancel={() => { drag.current.on = false; setY(0); }}
        ><i /></div>
        <button type="button" className="mp-sheet-x" aria-label="창 닫기" onClick={() => close.current()}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 2l14 14M16 2L2 16" stroke="currentColor" strokeWidth="2.6" /></svg>
        </button>
        <div className="mp-sheet-body">{children}</div>
      </div>
    </div>
  );
}
