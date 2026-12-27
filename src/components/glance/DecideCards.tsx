import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Banknote, CarFront, ChevronRight, FileText, MessageCircle, Undo2 } from 'lucide-react';
import { Stamp } from '@/components/glance/Feel';
import { ReadSheet } from '@/components/glance/Sheet';
import { decideText, type DecideItem, type DecideKind } from '@/lib/controlGlance';
import { still } from '@/lib/pressFeel';

const FILLED = 'cg-button is-filled';
const PLAIN = 'cg-button';

/** 종류마다 그림과 색이 하나. 글을 읽지 않아도 무슨 일인지 보인다: 초록 표지판 = 차, 빨강 = 돌려주는 돈, 파랑 = 받은 돈, 종이 = 손님 글. */
const KINDS: Record<DecideKind, { word: string; look: string; icon: typeof CarFront }> = {
  driver: { word: '기사님', look: 'is-green', icon: CarFront },
  refund: { word: '환불', look: 'is-red', icon: Undo2 },
  money: { word: '받은 돈', look: 'is-blue', icon: Banknote },
  answer: { word: '답장', look: 'is-paper', icon: MessageCircle },
  quote: { word: '견적', look: 'is-paper', icon: FileText },
};
const ORDER = Object.keys(KINDS) as DecideKind[];

export interface DecideCard { item: DecideItem; leaving?: string }

function Card({ card, nowMs, onPick }: { card: DecideCard; nowMs: number; onPick: (item: DecideItem) => void }) {
  const { item, leaving } = card;
  const copy = decideText(item, nowMs);
  const kind = KINDS[item.kind];
  const Icon = kind.icon;
  const pickHere = item.kind === 'driver' && Boolean(copy.secondary);
  return (
    <li className={`cg-card ${kind.look}`} data-leaving={leaving ? '' : undefined}>
      <div className="cg-card-top"><span className="cg-pic"><Icon aria-hidden="true" /></span><span className={copy.sign ? 'cg-plate' : 'cg-kind'}>{copy.sign ? copy.sign.plate : kind.word}</span></div>
      <h2 className="cg-title" aria-label={copy.title}>{copy.sign ? copy.sign.big : copy.title}</h2>
      <p className="cg-why mt-1">{copy.sign ? copy.sign.small : copy.why}</p>
      <div className="mt-auto flex gap-2.5 pt-3" inert={Boolean(leaving)}>
        {pickHere
          ? <button type="button" className={`${FILLED} flex-[1.4]`} aria-haspopup="dialog" onClick={() => onPick(item)}>{copy.primary}</button>
          : <Link className={`${FILLED} flex-[1.4]`} to={copy.to}>{copy.primary}</Link>}
        {copy.secondary && <Link className={PLAIN} to={copy.secondary.to}>{copy.secondary.label}</Link>}
      </div>
      {leaving && <Stamp text={leaving} />}
    </li>
  );
}

/** 어떤 일이 몇 개인지 그림으로. 누르면 그 종류의 첫 장으로 간다. */
function Kinds({ cards, at, onGo }: { cards: DecideCard[]; at: number; onGo: (index: number) => void }) {
  const here = cards[Math.min(at, cards.length - 1)].item.kind;
  return (
    <div className="cg-kinds" role="group" aria-label="정할 것 종류">
      {ORDER.map((key) => {
        const count = cards.reduce((all, card) => all + (card.item.kind === key && !card.leaving ? card.item.together || 1 : 0), 0);
        if (!count) return null;
        const Icon = KINDS[key].icon;
        return (
          <button key={key} type="button" className={KINDS[key].look} aria-pressed={here === key} aria-label={`${KINDS[key].word} ${count}개 보기`} onClick={() => onGo(cards.findIndex((card) => card.item.kind === key))}>
            <Icon aria-hidden="true" /><b>{count}</b>
          </button>
        );
      })}
    </div>
  );
}

/**
 * 정할 것. 급한 것부터 한 장씩 옆으로 넘겨 본다. 아래로 쌓지 않아 화면 길이가 늘 같다.
 * 넓은 화면(room 이 2 이상)에서는 자리만큼 위아래로 편다.
 */
export function DecideCards({ cards, room, nowMs, play = false, onPick }: { cards: DecideCard[]; room: number; nowMs: number; play?: boolean; onPick: (item: DecideItem) => void }) {
  const strip = useRef<HTMLUListElement>(null);
  const before = useRef(cards.length);
  const [at, setAt] = useState(0);
  // 하나가 끝나 빠지면 다음 장이 옆에서 들어온다.
  useEffect(() => {
    const less = cards.length < before.current;
    before.current = cards.length;
    const el = strip.current;
    if (!less || !el || room > 1 || typeof el.animate !== 'function' || still()) return;
    for (const child of el.children) child.animate([{ transform: 'translateX(70%)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  }, [cards.length, room]);
  const go = useCallback((index: number) => {
    const el = strip.current;
    const card = el && el.children[index];
    if (!(card instanceof HTMLElement) || typeof el!.scrollTo !== 'function') return;
    el!.scrollTo({ left: card.offsetLeft - (el!.children[0] as HTMLElement).offsetLeft, behavior: still() ? 'auto' : 'smooth' });
  }, []);
  // 첫 장을 보고 있을 때 더 급한 것이 앞에 끼어들면(거절당해 되돌아온 예약) 그 장을 보인다. 그냥 두면 왼쪽에 숨는다.
  const first = cards.length ? cards[0].item.id : '';
  const looking = useRef({ first, at });
  useEffect(() => {
    if (looking.current.first !== first && looking.current.at === 0 && room === 1) window.requestAnimationFrame(() => go(0));
    looking.current = { first, at };
  }, [first, at, room, go]);
  const onScroll = () => {
    const el = strip.current;
    const first = el && el.children[0];
    if (!(first instanceof HTMLElement) || !first.offsetWidth) return;
    const wide = el!.children[1] instanceof HTMLElement ? (el!.children[1] as HTMLElement).offsetLeft - first.offsetLeft : first.offsetWidth;
    // 끝까지 넘기면 마지막 장이다. 마지막 장은 왼쪽 끝까지 오지 못할 수 있다.
    setAt(el!.scrollLeft + el!.clientWidth >= el!.scrollWidth - 4 ? el!.children.length - 1 : Math.round(el!.scrollLeft / wide));
  };
  if (!cards.length) return null;
  const phone = room === 1;
  return (
    <div className="cg-deck">
      <ul ref={strip} onScroll={phone ? onScroll : undefined} data-play={play ? '' : undefined} className={`cg-cards ${phone ? '' : 'is-stacked'} ${cards.length === 1 ? 'is-one' : ''}`} tabIndex={cards.length > 1 && phone ? 0 : undefined} aria-label="정할 것">
        {(phone ? cards : cards.slice(0, room)).map((card) => <Card key={card.item.id} card={card} nowMs={nowMs} onPick={onPick} />)}
      </ul>
      {phone && cards.length > 1 && <Kinds cards={cards} at={at} onGo={go} />}
    </div>
  );
}

/** 정할 것 모두를 한 줄씩. 누르면 바로 그 일을 하는 곳으로 간다. */
export function AllDecisions({ items, nowMs, onPick, onClose }: { items: DecideItem[]; nowMs: number; onPick: (item: DecideItem) => void; onClose: () => void }) {
  return (
    <ReadSheet title="정할 것 모두" onClose={onClose}>
      <ul>
        {items.map((item) => {
          const copy = decideText(item, nowMs);
          const Icon = KINDS[item.kind].icon;
          const inner = (
            <>
              <span className={`cg-pic is-small ${KINDS[item.kind].look}`}><Icon aria-hidden="true" /></span>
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
