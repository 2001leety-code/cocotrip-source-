import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { BookingItem } from '@/pages/AdminAllBookings';
import { ReadSheet } from '@/components/glance/Sheet';
import { AllClear, PagedRows, ShortFacts, ShortRow, ShortTabs, ShortWarn, type ShortTone, When } from '@/components/short/ShortParts';
import { concertVanName } from '@/lib/concertVanAdmin';
import { bookingGroup, type BookingGroup as Group } from '@/lib/bookingGroup';
import { useKstToday } from '@/lib/shortView';

const EMPTY: Record<Group, string> = { next: '앞으로 떠날 예약이 없어요.', wait: '입금을 기다리는 예약이 없어요.', past: '지난 예약이 없어요.', off: '취소하거나 환불한 예약이 없어요.' };
const DAY_MS = 86_400_000;
const WEEKDAYS = '일월화수목금토';

/** 확인하지 않으면 손님이 링크를 못 받거나 환불이 막힌 채로 남는 예약. 갈래에 묻히지 않게 위에 따로 알린다. */
const needsLook = (b: BookingItem) => Boolean(b.manageLinkPending || b.linkLookupFailed);
const lookWhy = (b: BookingItem) => (b.linkLookupFailed ? '이어진 예약을 못 읽어 환불을 막아 뒀어요' : '손님께 관리 링크가 갔는지 확인해 주세요');

function shortDay(date: string, today: string) {
  const at = Date.parse(date.slice(0, 10));
  if (Number.isNaN(at)) return '날짜\n모름';
  const days = Math.round((at - Date.parse(today)) / DAY_MS);
  const word = days === 0 ? '오늘' : days === 1 ? '내일' : `${WEEKDAYS[new Date(at).getUTCDay()]}요일`;
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}\n${word}`;
}

/** 앞으로 이레. 날을 누르면 그날 예약만 본다. 일부를 못 읽었으면 수를 다 센 것처럼 보이지 않는다. */
function WeekStrip({ rows, today, value, partial, onChange }: { rows: BookingItem[]; today: string; value: string; partial: boolean; onChange: (day: string) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(today) + i * DAY_MS).toISOString().slice(0, 10));
  const counts = days.map((day) => rows.filter((b) => b.date.slice(0, 10) === day).length);
  const top = Math.max(1, ...counts);
  return (
    <div className="cs-days" role="group" aria-label="앞으로 이레">
      {days.map((day, i) => (
        <button key={day} type="button" className={counts[i] ? '' : 'is-none'} aria-pressed={value === day} aria-label={`${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 ${partial ? `읽은 것 ${counts[i]}건, 더 있을 수 있음` : `${counts[i]}건`}`} onClick={() => onChange(value === day ? '' : day)}>
          {(counts[i] > 0 || partial) && <span className="font-bold leading-none text-slate-100">{counts[i] ? counts[i] : '?'}{counts[i] > 0 && partial ? '+' : ''}</span>}
          <i style={{ height: counts[i] ? 5 + (counts[i] / top) * 15 : 2, animationDelay: `${i * 35}ms` }} />
          <span className="leading-none">{i === 0 ? '오늘' : `${Number(day.slice(8, 10))} ${WEEKDAYS[new Date(day).getUTCDay()]}`}</span>
        </button>
      ))}
    </div>
  );
}

export function ShortBookings({ items, partial, listKey, focus, priceOf, statusOf, actionsOf, bar }: {
  items: BookingItem[];
  /** 일부 예약을 못 읽었다. 0건이나 "없어요"라고 하지 않는다. */
  partial: boolean;
  /** 고른 출처가 바뀌면 첫 쪽부터 다시 보인다. */
  listKey: string;
  /** 알림에서 누른 예약. 그 예약이 있는 갈래로 가서 창을 연다. visit 은 같은 알림을 다시 눌러도 다시 열려고 본다. */
  focus?: { id: string; visit: string };
  priceOf: (b: BookingItem) => { main: string; other: string };
  statusOf: (status: string) => string;
  /** 환불, 취소, 링크 재발송 단추와 막힌 까닭. 눌리면 창을 닫고 지금까지의 확인 창이 뜬다. */
  actionsOf: (b: BookingItem, onPress: () => void) => ReactNode;
  bar: ReactNode;
}) {
  const today = useKstToday();
  const [tab, setTab] = useState<Group>('next');
  const [pickedDay, setDay] = useState('');
  const day = pickedDay >= today ? pickedDay : ''; // 자정이 지나 어제가 된 날은 날짜 줄에 없다. 고른 것이 풀린다.
  const [open, setOpen] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const groups = useMemo(() => {
    const out: Record<Group, BookingItem[]> = { next: [], wait: [], past: [], off: [] };
    for (const b of items) out[bookingGroup(b, today)].push(b);
    out.next.sort((a, b) => a.date.localeCompare(b.date));
    for (const key of ['wait', 'past', 'off'] as const) out[key].sort((a, b) => b.date.localeCompare(a.date));
    return out;
  }, [items, today]);
  const look = items.filter(needsLook);
  const list = tab === 'next' && day ? groups.next.filter((b) => b.date.slice(0, 10) === day) : groups[tab];
  const keyOf = (b: BookingItem) => `${b.kind}:${b.id}`;
  const chosen = open ? items.find((b) => keyOf(b) === open) : undefined;
  const aimed = focus ? items.find((b) => b.id === focus.id || b.bookingRef === focus.id) : undefined;
  const aim = focus ? `${focus.visit}:${focus.id}` : '';
  const [opened, setOpened] = useState('');
  // 다른 알림을 눌렀는데 그 예약이 목록에 없으면, 앞 예약의 창을 새 예약처럼 남겨 두지 않는다.
  const [asked, setAsked] = useState(aim);
  if (asked !== aim) { setAsked(aim); if (aim) { setOpen(null); setLooking(false); } }
  if (aim && aimed && opened !== aim) {
    setOpened(aim);
    setTab(bookingGroup(aimed, today));
    setDay('');
    setLooking(false);
    setOpen(keyOf(aimed));
  }
  const count = (key: Group) => (!partial ? groups[key].length : groups[key].length ? `${groups[key].length}+` : null);
  const wordTone = (b: BookingItem): ShortTone => ({ next: 'plain', wait: 'warn', past: 'quiet', off: 'quiet' } as const)[bookingGroup(b, today)];

  return (
    <>
      <ShortTabs label="예약 갈래" value={tab} onChange={(key) => { setTab(key); setDay(''); }}
        tabs={[{ key: 'next', label: '떠날 예약', count: count('next') }, { key: 'wait', label: '입금 대기', count: count('wait') }, { key: 'past', label: '지난 예약', count: count('past') }, { key: 'off', label: '취소·환불', count: count('off') }]} />
      {focus && !aimed && <ShortWarn>알림에서 누르신 예약 {focus.id}을 목록에서 못 찾았어요{partial ? '. 못 읽은 예약 가운데 있을 수 있어요' : ''}</ShortWarn>}
      {look.length > 0 && <ShortWarn onOpen={() => setLooking(true)}>확인해 주실 예약이 {look.length}건 있어요</ShortWarn>}
      {tab === 'next' && groups.next.length > 0 && <WeekStrip rows={groups.next} today={today} value={day} partial={partial} onChange={setDay} />}
      <PagedRows key={`${listKey}:${tab}:${day}`} label="예약 목록" items={list} keyOf={keyOf} empty={partial ? <>읽은 것 가운데에는 없어요.<br />못 읽은 예약이 있어 없다고 할 수 없어요.</> : tab === 'wait' ? <AllClear>{EMPTY.wait}</AllClear> : EMPTY[tab]} rowHeight={tab === 'wait' ? 88 : 62} grow={tab === 'wait' ? 118 : 0} render={(b) => (
        <ShortRow when={shortDay(b.date, today)} title={concertVanName(b.label) || b.label} sub={b.detail ? b.detail : undefined} value={priceOf(b).main} word={statusOf(b.status)} tone={wordTone(b)} flag={needsLook(b)} todo={tab === 'wait'} onOpen={() => setOpen(keyOf(b))} />
      )} />
      {bar}
      {looking && !chosen && (
        <ReadSheet title="확인해 주실 예약" onClose={() => setLooking(false)}>
          {look.map((b) => <ShortRow key={keyOf(b)} when={shortDay(b.date, today)} title={concertVanName(b.label) || b.label} sub={lookWhy(b)} flag onOpen={() => { setLooking(false); setOpen(keyOf(b)); }} />)}
        </ReadSheet>
      )}
      {chosen && (
        <ReadSheet title={concertVanName(chosen.label) || chosen.label} onClose={() => setOpen(null)}>
          {needsLook(chosen) && <div className="cs-warns"><p>{lookWhy(chosen)}.</p></div>}
          <div className="cs-paper">
            <div className="flex items-center gap-3"><When text={shortDay(chosen.date, today)} /><p className="cs-big">{priceOf(chosen).main}{priceOf(chosen).other && <small>{priceOf(chosen).other}</small>}</p></div>
            <hr />
            <ShortFacts rows={[
              ['날짜', chosen.date], ['상태', `${statusOf(chosen.status)}${chosen.isTest ? ', 시험 예약' : ''}`],
              ['손님', chosen.detail], ['어디서', chosen.source === 'mood' ? '무드' : chosen.kind === 'paypal' ? '코코트립, PayPal 결제' : '코코트립'], ['예약번호', chosen.bookingRef],
            ]} />
          </div>
          <div className="cs-acts flex-wrap items-center">{actionsOf(chosen, () => setOpen(null))}</div>
        </ReadSheet>
      )}
    </>
  );
}
