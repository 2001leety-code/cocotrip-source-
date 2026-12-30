/** 무드 현황: 남은 돈, 다음 운행 표지판, 한 주 달력, 예약 표. 돈이나 예약을 바꾸는 일은 여기서 하지 않는다. */
import { MOOD_CUT_TEXT } from '@/components/mood/moodFault';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MoodDigits, MoodPull, MoodVan } from '@/components/mood/moodMotion';
import { MoodMonth, type MoodDayMark } from '@/components/mood/MoodMonth';
import {
  addDaysISO, bookingAmount, bookingFlow, bookingServiceTitle, cleanStops, clockLabel, dayLabel, formatBalance, longDayLabel,
  moodDateParts, moodSpendByMonth, restrictionTag, shortPlace, sortMoodBookings, type LedgerTab, type MoodBooking, type MoodData,
} from '@/components/mood/moodPortalData';
import {
  MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE, formatMoodBookingRestrictionLabel, getMoodBookingDateRestriction,
} from '@/lib/moodBookingAvailability';
import { formatKRW } from '@/lib/moodPricing';
import { formatMoodRouteScheduleStopSummary, normalizeMoodRouteSchedule } from '@/lib/moodRouteSchedule';

const ARROW = (
  <svg width="30" height="86" viewBox="0 0 30 86" aria-hidden="true"><path d="M15 0L30 25H20V86H10V25H0Z" fill="#fff" /></svg>
);
const PAGE_SIZE = 3;
let openedOnce = false;

function signSize(text: string): string {
  const size = [...text].reduce((sum, c) => sum + (c === ' ' ? 0.3 : 1), 0);
  return size > 13 ? 'is-longer' : size > 8.4 ? 'is-long' : '';
}

/** 표 한 장. 취소가 끝나면 절취선에서 찢어진다. */
export function MoodTicket({ booking, viewer, today, order, torn, onOpen }: {
  booking: MoodBooking; viewer: { isAdmin: boolean; canApprove: boolean }; today: string; order: number; torn?: boolean; onOpen: () => void;
}) {
  const flow = bookingFlow(booking, viewer);
  const stops = cleanStops(booking.status === 'completed' && booking.finalBreakdown ? booking.finalBreakdown : booking.breakdown).map(shortPlace);
  const schedule = normalizeMoodRouteSchedule(booking.routeSchedule, stops.length, booking.startTime);
  const timed = schedule.slice(1, -1).some((stop) => stop.arrivalTime || stop.pickupTime);
  const hint = booking.influencerName || booking.note;
  const inside = (
    <>
      <span className="mp-when mp-sign-font">{booking.startTime}<small>{dayLabel(booking.date, today)}</small></span>
      <h3><span>{bookingServiceTitle(booking)}</span><span>{formatKRW(bookingAmount(booking))}</span></h3>
      {timed ? (
        <p className="mp-ticket-route">
          {stops.map((place, index) => {
            const time = formatMoodRouteScheduleStopSummary(schedule[index], index, stops.length, true);
            return <span key={index}>{index > 0 && ' → '}{time && <b>{time} </b>}{place}</span>;
          })}
        </p>
      ) : <p>{stops.length > 1 ? stops.join(' → ') : hint ? hint : '주소 없이 잡은 예약'}</p>}
      {flow.label && <span className={`mp-flag ${flow.hot ? 'is-hot' : booking.status === 'completed' ? 'is-ok' : ''}`}>{flow.label}</span>}
    </>
  );
  if (torn) {
    return (
      <div className="mp-ticket is-torn" style={{ padding: 0, background: 'none' }} aria-hidden="true">
        <div className="mp-ticket mp-torn-l">{inside}</div>
        <div className="mp-ticket mp-torn-r">{inside}</div>
      </div>
    );
  }
  return (
    <button type="button" className="mp-ticket mp-b" data-booking={booking.id} style={{ ['--i' as string]: order }} onClick={onOpen}>{inside}</button>
  );
}

export function MoodSkeleton({ top }: { top: ReactNode }) {
  return (
    <div className="mp-col" role="status" aria-label="불러오는 중">
      {top}
      <div className="mp-bone" style={{ height: 15, width: 58, marginTop: 5 }} />
      <div className="mp-bone" style={{ height: 43, width: 252, marginTop: 9 }} />
      <div className="mp-scene is-load mp-go" style={{ marginTop: 20 }}>
        <div className="mp-post" style={{ left: 92 }} /><div className="mp-post" style={{ right: 92 }} />
        <div className="mp-sign" /><div className="mp-road mp-lane" /><MoodVan />
      </div>
      <div className="mp-week">{Array.from({ length: 7 }, (_, i) => <div key={i} className="mp-leaf"><u style={{ opacity: 0.35 }}>&nbsp;</u></div>)}</div>
      <div className="mp-list" style={{ marginTop: 20 }}><div className="mp-bone" style={{ height: 78 }} /><div className="mp-bone" style={{ height: 78 }} /></div>
    </div>
  );
}

/** 읽지 못했을 때의 노란 표지판. 서버가 준 말은 작게 그대로 둔다. */
function ErrorScene({ text, hasData, busy, onRetry }: { text: string; hasData: boolean; busy: boolean; onRetry: () => void }) {
  const offline = text === MOOD_CUT_TEXT || (typeof navigator !== 'undefined' && navigator.onLine === false);
  return (
    <div className="mp-scene" role="alert">
      <div className="mp-post" style={{ left: 92 }} /><div className="mp-post" style={{ right: 92 }} />
      <div className="mp-sign is-warn">
        <svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true" style={{ left: 16, top: 30 }}><path d="M12 2L23 21H1Z" fill="none" stroke="#17191d" strokeWidth="2.6" strokeLinejoin="round" /><path d="M12 9v5M12 16.5v2" stroke="#17191d" strokeWidth="2.6" /></svg>
        <small>{offline ? '길이 잠깐 끊겼어요' : '내용을 읽지 못했어요'}</small>
        <h2>{offline ? '인터넷을 확인해 주세요' : '잠시 뒤 다시 읽어 주세요'}</h2>
        <p>{hasData && '아래는 방금 전 내용이에요. '}<span>{text}</span></p>
      </div>
      <button type="button" className="mp-plaque mp-b" disabled={busy} onClick={onRetry}>{busy ? '읽는 중…' : '다시 읽기'}</button>
      <div className="mp-road mp-lane" /><MoodVan />
    </div>
  );
}

export function MoodHome({
  top, notices, footer, data, error, busy, today, hidden, ledgerTab, setLedgerTab, selectedDate, selectDate, calendarMonth, moveMonth, monthOpen, setMonthOpen,
  notes, memo, overlapByDate, tornId, onOpen, onRefresh,
}: {
  top: ReactNode; notices: ReactNode; footer: ReactNode; data: MoodData | null; error: string | null; busy: boolean; today: string; hidden: boolean;
  ledgerTab: LedgerTab; setLedgerTab: (tab: LedgerTab) => void;
  selectedDate: string; selectDate: (iso: string) => void;
  calendarMonth: string; moveMonth: (delta: number) => void; monthOpen: boolean; setMonthOpen: (open: boolean) => void;
  notes: Record<string, string>; memo: ReactNode; overlapByDate: Record<string, number>; tornId: string | null;
  onOpen: (booking: MoodBooking) => void; onRefresh: () => Promise<unknown>;
}) {
  const [first, setFirst] = useState(() => !openedOnce);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const ready = Boolean(data);
  useEffect(() => { if (ready) openedOnce = true; }, [ready]);

  // 서버에서 새 잔액을 읽은 뒤에만 차이를 띄운다.
  const balance = data ? data.client.balanceKRW : null;
  const clientId = data?.clientId || '';
  const shownBalance = useRef<{ clientId: string; balance: number } | null>(null);
  const [delta, setDelta] = useState<{ key: number; amount: number } | null>(null);
  useEffect(() => {
    if (balance === null) return;
    const before = shownBalance.current;
    shownBalance.current = { clientId, balance };
     
    if (before && before.clientId === clientId && before.balance !== balance) setDelta({ key: Date.now(), amount: balance - before.balance });
  }, [balance, clientId]);

  if (!data) {
    if (!error) return <MoodSkeleton top={top} />;
    return <div className="mp-col">{top}<ErrorScene text={error} hasData={false} busy={busy} onRetry={() => { void onRefresh(); }} />{notices}</div>;
  }

  const viewer = { isAdmin: data.isAdmin, canApprove: Boolean(data.canApproveSettlement) };
  const { active, upcoming, settle, myTurn, byDate } = sortMoodBookings(data.bookings || [], viewer);
  const availability = data.bookingAvailability;
  const byChip = ledgerTab !== 'calendar';
  const list = ledgerTab === 'calendar' ? byDate[selectedDate] || [] : ledgerTab === 'settle' ? settle : ledgerTab === 'all' ? [...active].reverse() : upcoming;
  const shown = list.slice(0, limit);
  const next = upcoming[0];
  const nextStops = next ? cleanStops(next.breakdown) : [];
  const goal = next ? (nextStops.length > 1 ? shortPlace(nextStops[nextStops.length - 1]) : bookingServiceTitle(next)) : '';
  const weekStart = selectedDate > addDaysISO(today, 6) && !byChip ? selectedDate : today;
  const spend = moodSpendByMonth(active, today, data.truncated, data.spendByMonth);
  const top12 = Math.max(1, ...spend.map((m) => m.amountKRW));
  const restriction = getMoodBookingDateRestriction(selectedDate, availability);
  const mark = (iso: string): MoodDayMark => ({
    restriction: getMoodBookingDateRestriction(iso, availability),
    count: (byDate[iso] || []).length,
    open: (byDate[iso] || []).some((b) => b.status !== 'completed'),
    overlap: overlapByDate[iso],
    note: notes[iso],
  });
  const pickDay = (iso: string) => { setFirst(false); selectDate(iso); setLimit(PAGE_SIZE); };
  const pickChip = (tab: LedgerTab) => { setFirst(false); setLedgerTab(tab); setMonthOpen(false); setLimit(PAGE_SIZE); };

  return (
    <MoodPull disabled={hidden} onRefresh={onRefresh}>
      <div className={`mp-col ${first ? 'mp-first' : ''}`}>
        {top}
        <div className="mp-bal">
          <small>남은 돈</small>
          <MoodDigits value={data.client.balanceKRW} className={`mp-big ${data.client.balanceKRW < 0 ? 'is-debt' : ''}`} />
          {data.client.balanceKRW < 0 && <p>외상이에요. 충전이 필요해요.</p>}
          {delta && <span key={delta.key} aria-hidden="true" className={`mp-delta mp-sign-font ${delta.amount > 0 ? 'is-plus' : ''}`}>{delta.amount > 0 ? '+' : '−'}{Math.abs(delta.amount).toLocaleString('ko-KR')}</span>}
        </div>

        {error ? <ErrorScene text={error} hasData busy={busy} onRetry={() => { void onRefresh(); }} /> : next ? (
          <div className="mp-scene">
            <div className="mp-post" style={{ left: 92 }} /><div className="mp-post" style={{ right: 92 }} />
            <button type="button" className="mp-sign mp-b" onClick={() => onOpen(next)}>
              {ARROW}
              <small>{nextStops.length > 1 ? '다음 운행, 가는 곳' : '다음 운행'}</small>
              <h2 className={signSize(goal)}>{goal}</h2>
              <p>{nextStops.length > 1 ? `타는 곳 ${shortPlace(nextStops[0])}` : next.influencerName ? next.influencerName : '주소는 아직 없어요'}</p>
            </button>
            <div className="mp-plaque">{dayLabel(next.date, today)} {clockLabel(next.startTime)}</div>
            <div className="mp-road mp-lane" /><MoodVan />
          </div>
        ) : (
          <div className="mp-scene">
            <div className="mp-post" style={{ left: 104 }} /><div className="mp-post" style={{ right: 104 }} />
            <div className="mp-sign is-center"><h2>잡힌 운행이 없어요</h2><p>부르면 여기에 표지판이 서요</p></div>
            <div className="mp-road mp-lane" /><MoodVan style={{ left: 'calc(50% - 55px)' }} />
          </div>
        )}

        {notices}
        {myTurn.length > 0 && (
          <button type="button" className="mp-ask mp-b" onClick={() => pickChip('settle')}><span>확인할 금액이 {myTurn.length}건 있어요</span><span aria-hidden="true">보기</span></button>
        )}

        {monthOpen ? (
          <div className="mp-month-in">
            <MoodMonth month={calendarMonth} onMonth={moveMonth} selected={selectedDate} today={today} onPick={pickDay} mark={mark} />
          </div>
        ) : (
          <div className="mp-week">
            {Array.from({ length: 7 }, (_, index) => addDaysISO(weekStart, index)).map((iso, index) => {
              const m = mark(iso); const { day, weekday } = moodDateParts(iso);
              const on = byChip ? iso === today : iso === selectedDate;
              return (
                <button key={iso} type="button" className={`mp-leaf ${on ? 'is-on' : ''}`} style={{ ['--i' as string]: index }} aria-pressed={!byChip && on}
                  aria-label={`${longDayLabel(iso)}, 예약 ${m.count}건${m.restriction ? `, ${formatMoodBookingRestrictionLabel(m.restriction)}` : ''}${m.note ? ', 운영 메모 있음' : ''}`}
                  onClick={() => pickDay(iso)}>
                  <u>{weekday}</u>
                  <span className="mp-sign-font">{day}</span>
                  <span className={`mp-dots ${m.open ? '' : 'is-rest'}`}>{Array.from({ length: Math.min(3, m.count) }, (_, i) => <i key={i} />)}</span>
                  {m.restriction && <span className="mp-tag">{restrictionTag(m.restriction)}</span>}
                  {m.note && <span className="mp-fold" />}
                </button>
              );
            })}
          </div>
        )}

        {(monthOpen || !byChip) && (
          <>
            {(monthOpen || !availability || restriction) && <div role="status" aria-label="선택 날짜 예약 상태" className={`mp-state ${!availability ? 'is-stop' : restriction ? 'is-limit' : ''}`}>
              <b>{longDayLabel(selectedDate)}<span className="sr-only"> {selectedDate}</span> · {!availability ? '예약 차단 설정 확인 필요' : restriction ? formatMoodBookingRestrictionLabel(restriction) : selectedDate < today ? '지난 날' : '예약 가능'}</b>
              {!availability
                ? MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE
                : restriction ? `${restriction.reason} · 이미 확정된 예약은 그대로 유지됩니다.` : `예약 ${(byDate[selectedDate] || []).length}건${(overlapByDate[selectedDate] || 0) > 1 ? ` · 동시간대 ${overlapByDate[selectedDate]}건` : ''}`}
            </div>}
            {memo}
          </>
        )}

        <div className="mp-chips">
          {([['upcoming', '예정', upcoming.length], ['settle', '정산', settle.length], ['all', '전체', active.length]] as const).map(([tab, label, count]) => (
            <button key={tab} type="button" aria-pressed={ledgerTab === tab} onClick={() => pickChip(tab)} className={`mp-chip mp-b ${ledgerTab === tab ? 'is-on' : ''} ${tab === 'settle' && count > 0 ? 'is-hot' : ''}`}>{label}<b>{count}</b></button>
          ))}
          <button type="button" aria-pressed={monthOpen} className={`mp-chip mp-b ${monthOpen ? 'is-on' : ''}`} onClick={() => { if (monthOpen) pickChip('upcoming'); else { setMonthOpen(true); pickDay(selectedDate); } }}>{monthOpen ? '달력 접기' : '한 달 보기'}</button>
        </div>

        {list.length === 0 ? (
          <p className="mp-blank">{active.length === 0 ? '아직 잡은 예약이 없어요.' : ledgerTab === 'calendar' ? '이 날은 잡힌 예약이 없어요.' : ledgerTab === 'settle' ? '정산할 예약이 없어요.' : '앞으로 잡힌 예약이 없어요.'}</p>
        ) : (
          <div key={`${ledgerTab}-${ledgerTab === 'calendar' ? selectedDate : ''}`} className={`mp-list ${first ? '' : 'mp-swap'}`}>
            {shown.map((b, index) => <MoodTicket key={b.id} booking={b} viewer={viewer} today={today} order={index % 10} torn={tornId === b.id} onOpen={() => onOpen(b)} />)}
          </div>
        )}
        {list.length > limit && <button type="button" className="mp-link" onClick={() => setLimit((n) => n + 10)}>{list.length - limit}건 더 보기</button>}
        {data.truncated && ledgerTab === 'all' && <p className="mp-blank" style={{ fontSize: 13 }}>최근에 만든 예약 200건까지 보여요. 더 오래된 것은 운영자에게 물어봐 주세요.</p>}

        <div className="mp-spend">
          <span>{moodDateParts(today).month}월에 쓴 돈</span>
          <span className="mp-bars" aria-hidden="true">{spend.map((m, index) => <i key={m.month} className={index === spend.length - 1 ? 'is-now' : ''} style={{ height: `${Math.round((m.amountKRW / top12) * 34)}px`, ['--i' as string]: index }} />)}</span>
          <span className="mp-sign-font">{formatBalance(spend[spend.length - 1]?.amountKRW || 0)}</span>
        </div>
        {footer}
      </div>
    </MoodPull>
  );
}
