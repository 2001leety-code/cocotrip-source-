import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { Van } from '@/components/glance/Feel';
import { AMOUNT_UNKNOWN, bucketMoney, dueIn, leftOut } from '@/lib/booksRate';
import { still } from '@/lib/pressFeel';
import { amountAt, money, salesSummary, whenAt, type MonthSales } from '@/lib/controlGlance';

const DRIVE_MS = 1500;
const CHANGE_MS = 600;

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
  const dayMoney = day ? bucketMoney(day, (usd) => money(usd, 2)) : '';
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
          <p className="cg-label">{picked === null ? `${month}월 매출` : `${month}월 ${picked + 1}일 매출`}{picked === null && sum.unknown > 0 && <span className="text-amber-200"> ({leftOut(sum.unknown)})</span>}</p>
          <p className="cg-money">
            {day ? dayMoney : sum.blank ? AMOUNT_UNKNOWN : <Amount value={sum.total} daily={sales.daily} play={play} />}
          </p>
          {dueIn(day ? day.dueKRW : sum.due) && <p className="cg-label">{dueIn(day ? day.dueKRW : sum.due)}</p>}
        </div>
        {day ? (
          <div className="text-right">
            <p className="cg-strong">예약 {day.count}건</p>
            {day.unknown ? <p className="cg-label text-amber-200">{leftOut(day.unknown)}</p> : null}
            <p className="cg-label">{day.last ? `지난달 ${(picked || 0) + 1}일은 ${bucketMoney(day.last, (usd) => money(usd, 2))}` : `지난달에는 ${(picked || 0) + 1}일이 없어요`}</p>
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
        aria-valuetext={day ? `${month}월 ${(picked || 0) + 1}일 ${dayMoney}, 예약 ${day.count}건` : `오늘 ${bucketMoney(sum.today, (usd) => money(usd, 2))}, 예약 ${sum.today.count}건`}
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
          <span className={`cg-today ${todayAt < 0.15 ? 'is-first' : todayAt > 0.85 ? 'is-last' : ''}`} style={{ left: `${todayAt * 100}%` }}>오늘 {bucketMoney(sum.today, money)}</span>
          {sales.days - sales.today > 4 && <span className="right-0">{sales.days}일</span>}
        </div>
      </div>
    </section>
  );
}
