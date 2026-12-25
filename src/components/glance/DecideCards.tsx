import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { ReadSheet } from '@/components/glance/Sheet';
import { decideText, type DecideItem } from '@/lib/controlGlance';

const FILLED = 'cg-button is-filled';
const PLAIN = 'cg-button';

export interface DecideCard { item: DecideItem; leaving?: string }

function Done({ text }: { text: string }) {
  return (
    <p role="status" className="cg-done">
      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" /><path d="M7.5 12.4l3.1 3.1 6-6.4" />
      </svg>
      {text}
    </p>
  );
}

function Card({ card, nowMs, onPick }: { card: DecideCard; nowMs: number; onPick: (item: DecideItem) => void }) {
  const { item, leaving } = card;
  const copy = decideText(item, nowMs);
  const pickHere = item.kind === 'driver' && Boolean(copy.secondary);
  return (
    <li className="cg-card" data-leaving={leaving ? '' : undefined}>
      {leaving ? <Done text={leaving} /> : (
        <>
          <h2 className="cg-title">{copy.title}</h2>
          <p className="cg-why mt-1">{copy.why}</p>
          <div className="mt-auto flex gap-2 pt-3">
            {pickHere
              ? <button type="button" className={FILLED} aria-haspopup="dialog" onClick={() => onPick(item)}>{copy.primary}</button>
              : <Link className={FILLED} to={copy.to}>{copy.primary}</Link>}
            {copy.secondary && <Link className={PLAIN} to={copy.secondary.to}>{copy.secondary.label}</Link>}
          </div>
        </>
      )}
    </li>
  );
}

/**
 * 정할 것. 급한 것부터 한 장씩 옆으로 넘겨 본다. 아래로 쌓지 않아 화면 길이가 늘 같다.
 * 넓은 화면(room 이 2 이상)에서는 자리만큼 위아래로 편다.
 */
export function DecideCards({ cards, room, nowMs, onPick }: { cards: DecideCard[]; room: number; nowMs: number; onPick: (item: DecideItem) => void }) {
  const strip = useRef<HTMLUListElement>(null);
  const before = useRef(cards.length);
  // 하나가 끝나 빠지면 다음 장이 옆에서 들어온다.
  useEffect(() => {
    const less = cards.length < before.current;
    before.current = cards.length;
    const el = strip.current;
    if (!less || !el || room > 1 || typeof el.animate !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const child of el.children) child.animate([{ transform: 'translateX(70%)' }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  }, [cards.length, room]);
  if (!cards.length) return null;
  return (
    <ul ref={strip} className={`cg-cards ${room > 1 ? 'is-stacked' : ''} ${cards.length === 1 ? 'is-one' : ''}`} tabIndex={cards.length > 1 && room === 1 ? 0 : undefined} aria-label="정할 것">
      {(room > 1 ? cards.slice(0, room) : cards).map((card) => <Card key={card.item.id} card={card} nowMs={nowMs} onPick={onPick} />)}
    </ul>
  );
}

/** 정할 것 모두를 한 줄씩. 누르면 바로 그 일을 하는 곳으로 간다. */
export function AllDecisions({ items, nowMs, onPick, onClose }: { items: DecideItem[]; nowMs: number; onPick: (item: DecideItem) => void; onClose: () => void }) {
  return (
    <ReadSheet title="정할 것 모두" onClose={onClose}>
      <ul>
        {items.map((item) => {
          const copy = decideText(item, nowMs);
          const inner = (
            <>
              <span className="min-w-0 flex-1 text-left"><span className="block text-[15px] font-semibold leading-snug text-white">{copy.title}</span><span className="cg-label block">{copy.why}</span></span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
            </>
          );
          return (
            <li key={item.id}>
              {item.kind === 'driver' && copy.secondary
                ? <button type="button" className="cg-line w-full" onClick={() => onPick(item)}>{inner}</button>
                : <Link className="cg-line" to={copy.to}>{inner}</Link>}
            </li>
          );
        })}
      </ul>
    </ReadSheet>
  );
}
