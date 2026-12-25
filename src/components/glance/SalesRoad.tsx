import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { amountAt, money, salesSummary, whenAt, type MonthSales } from '@/lib/controlGlance';

const DRIVE_MS = 1500;
const CHANGE_MS = 600;

const still = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 처음 열 때는 차가 지난 날까지 더해 올라가고, 뒤에 값이 바뀌면 옛 값에서 새 값으로 짧게 바뀐다. */
function Amount({ value, daily, play }: { value: number; daily: MonthSales['daily']; play: boolean }) {
  const node = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    const el = node.current;
    const from = shown.current;
    shown.current = value;
    if (!el || still() || (from === null && !play) || from === value) return;
    const length = from === null ? DRIVE_MS : CHANGE_MS;
    let frame = 0;
    let start = 0;
    const step = (now: number) => {
      if (!start) start = now;
      const x = Math.min(1, (now - start) / length);
      const next = x === 1 ? value : from === null ? amountAt(daily, x) : from + (value - from) * (1 - (1 - x) ** 3);
      el.textContent = money(Math.round(next));
      if (x < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); el.textContent = money(Math.round(value)); };
    // 금액이 바뀔 때만 움직인다. 같은 금액으로 다시 읽은 것은 그대로 둔다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <span ref={node}>{money(Math.round(value))}</span>;
}

function Van() {
  return (
    <svg viewBox="0 0 34 17" width="34" height="17" aria-hidden="true">
      <path fill="#eceef2" d="M2 3.6C2 2 3 1.2 4.6 1.2h15.9c2.9 0 4.7.8 6.5 2.9l3 3.3c2 .6 2.8 1.6 2.8 3.4v1.6c0 .8-.5 1.2-1.2 1.2H2.9c-.7 0-1.3-.5-1.3-1.3z" />
      <path fill="#1d2230" d="M4.4 3.5h5.8v3.9H4.1zM11.6 3.5h6.8v3.9h-6.8zM19.8 3.5H21c1.7 0 2.9.5 4 1.8l1.8 2.1h-7z" />
      <rect fill="#c4b5fd" x="30.6" y="9.2" width="2.1" height="1.8" rx=".6" />
      <circle fill="#0b0d11" cx="8.6" cy="13.4" r="3.3" /><circle fill="#0b0d11" cx="25.6" cy="13.4" r="3.3" />
      <circle fill="#8f97a6" cx="8.6" cy="13.4" r="1.35" /><circle fill="#8f97a6" cx="25.6" cy="13.4" r="1.35" />
    </svg>
  );
}

/**
 * 이번 달 매출. 차가 1일부터 오늘까지 달리면 지난 자리마다 그날 매출이 올라온다. 뒤의 흐린 막대는 지난달 같은 날.
 * 손가락을 대거나 좌우 글쇠를 누르면 그날 금액이 큰 숫자 자리에 보인다.
 */
export function SalesRoad({ sales, play }: { sales: MonthSales; play: boolean }) {
  const [touched, setPicked] = useState<number | null>(null);
  // 열어 둔 사이에 달이 바뀌면 고른 날이 이번 달에는 아직 없을 수 있다.
  const picked = touched !== null && touched < sales.today ? touched : null;
  const strip = useRef<HTMLDivElement>(null);
  const sum = salesSummary(sales);
  const month = Number(sales.month.slice(5));
  const slots = Math.max(sales.days, sales.last.length);
  const top = Math.max(1, ...sales.daily.map((day) => day.usd), ...sales.last.map((day) => day.usd));
  const day = picked === null ? null : { ...sales.daily[picked], last: sales.last[picked] };
  const todayAt = (sales.today - 0.5) / slots;

  const pickAt = (event: PointerEvent) => {
    const box = strip.current && strip.current.getBoundingClientRect();
    if (!box || !box.width) return;
    const slot = Math.floor(((event.clientX - box.left) / box.width) * slots);
    setPicked(Math.min(sales.today - 1, Math.max(0, slot)));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const from = picked === null ? sales.today - 1 : picked;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: sales.today - 1 }[event.key];
    if (event.key === 'Escape') setPicked(null);
    if (to === undefined) return;
    event.preventDefault();
    setPicked(Math.min(sales.today - 1, Math.max(0, to)));
  };

  return (
    <section className="cg-sales" aria-label={`${month}월 매출`}>
      <div className="cg-between items-end">
        <div>
          <p className="cg-label">{picked === null ? `${month}월 매출` : `${month}월 ${picked + 1}일 매출`}</p>
          <p className="cg-money">
            {day ? money(day.usd, 2) : <Amount value={sum.total} daily={sales.daily} play={play} />}
          </p>
        </div>
        {day ? (
          <div className="text-right">
            <p className="cg-strong">예약 {day.count}건</p>
            <p className="cg-label">{day.last ? `지난달 ${(picked || 0) + 1}일은 ${money(day.last.usd, 2)}` : `지난달에는 ${(picked || 0) + 1}일이 없어요`}</p>
          </div>
        ) : (
          <div className={`text-right ${play ? 'cg-after-drive' : ''}`}>
            {sum.diffText && <p className={`cg-strong ${sum.up ? 'text-emerald-300' : ''}`}>{sum.diffText}</p>}
            <p className="cg-label">{sum.note}</p>
          </div>
        )}
      </div>

      <div
        role="slider" tabIndex={0} aria-label={`${month}월 날짜 고르기`} aria-valuemin={1} aria-valuemax={sales.today}
        aria-valuenow={picked === null ? sales.today : picked + 1}
        aria-valuetext={day ? `${month}월 ${(picked || 0) + 1}일 ${money(day.usd, 2)}, 예약 ${day.count}건` : `오늘 ${money(sum.today.usd, 2)}, 예약 ${sum.today.count}건`}
        className="cg-road" data-picked={picked === null ? undefined : ''} data-play={play ? '' : undefined}
        onPointerDown={pickAt}
        onPointerMove={(event) => { if (event.pointerType === 'mouse' || event.buttons > 0) pickAt(event); }}
        onPointerLeave={(event) => { if (event.pointerType === 'mouse') setPicked(null); }}
        onBlur={() => setPicked(null)}
        onKeyDown={onKeyDown}
      >
        <div ref={strip} className="cg-bars">
          {Array.from({ length: slots }, (_, i) => {
            const now = sales.daily[i];
            const before = sales.last[i];
            return (
              <span key={i} className="cg-day">
                {before && before.usd > 0 && <i style={{ height: `${(before.usd / top) * 100}%` }} />}
                {now && now.usd > 0 && (
                  <b className={i === picked ? 'is-picked' : i === sales.today - 1 ? 'is-today' : ''}
                    style={{ height: `${Math.max(3, (now.usd / top) * 100)}%`, animationDelay: `${Math.round(whenAt((i + 0.5) / sales.today) * DRIVE_MS)}ms` }} />
                )}
              </span>
            );
          })}
        </div>
        <div className="cg-lane" style={{ '--at': todayAt } as CSSProperties}>
          <span className="cg-lane-ahead" /><span className="cg-lane-driven" />
          <span className="cg-van"><Van /></span>
        </div>
        <div className="cg-days">
          {sales.today > 4 && <span className="left-0">1일</span>}
          <span className={`cg-today ${todayAt < 0.15 ? 'is-first' : todayAt > 0.85 ? 'is-last' : ''}`} style={{ left: `${todayAt * 100}%` }}>오늘 {money(sum.today.usd, 0)}</span>
          {sales.days - sales.today > 4 && <span className="right-0">{sales.days}일</span>}
        </div>
      </div>
    </section>
  );
}
