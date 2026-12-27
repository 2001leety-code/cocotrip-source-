import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CalendarDays, CarFront, Check, ChevronRight, CircleDashed, MessageCircle, RefreshCw, TriangleAlert } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useNow } from '@/hooks/useNow';
import { GlanceAlerts } from '@/components/glance/GlanceAlerts';
import { usePageMeta } from '@/hooks/usePageMeta';
import { AdminSideNav } from '@/components/admin/AdminBottomNav';
import { AllDecisions, DecideCards, type DecideCard } from '@/components/glance/DecideCards';
import { DriverPicker, type AskDriver } from '@/components/glance/DriverPicker';
import { CountUp } from '@/components/glance/Feel';
import { SalesRoad } from '@/components/glance/SalesRoad';
import { ReadSheet } from '@/components/glance/Sheet';
import { Tally } from '@/components/glance/Tally';
import { doubtGlanceHome, setGlanceHome } from '@/lib/controlHome';
import { feelPresses } from '@/lib/pressFeel';
import { decideRows, driverName, headline, keepUnread, kstDate, productName, stateLine, type DecideItem, type GlanceData, type StateTone } from '@/lib/controlGlance';
import '@/styles/control-glance.css';

feelPresses();

const LEAVE_MS = 1800; // 끝난 카드가 '물어봤어요' 를 보이는 시간
const KEEP_MS = 10 * 60 * 1000;
const FULL = '/admin/ai-center?view=full';

/** 다른 화면에 다녀와도 빈 화면부터 기다리지 않게 메모리에만 잠시 둔다. */
let kept: { uid: string; data: GlanceData; at: number } | null = null;
/** 그래프가 올라오는 움직임은 앱을 연 뒤 한 번만. 열 때마다 기다리게 하지 않는다. */
let shownOnce = false;
/** 답을 못 받아 보냈는지 모르는 예약. 다른 화면에 다녀와도 같은 예약을 두 번 묻지 않게 앱을 다시 열 때까지 둔다. */
const asking = new Set<string>();

/** 한 화면에 정할 것을 몇 장 펼 수 있나. 폰은 한 장씩 옆으로 넘기고, 두 줄로 나뉘는 화면(640px 부터)은 남는 높이만큼 편다. */
const roomNow = () => (window.innerWidth < 640 ? 1 : Math.max(1, Math.floor((window.innerHeight - 270) / (window.innerWidth < 1100 ? 227 : 206))));

function useRoom() {
  const [room, setRoom] = useState(roomNow);
  useEffect(() => {
    const onChange = () => setRoom(roomNow());
    window.addEventListener('resize', onChange);
    return () => window.removeEventListener('resize', onChange);
  }, []);
  return room;
}

/** 글 가운데 숫자만 노랑으로. */
const lit = (text: string) => text.split(/(\d+)/).map((part, i) => (i % 2 ? <em key={i}>{part}</em> : part));

/** 수가 바뀌면 옛 글씨가 위로 밀려나고 새 글씨가 올라온다. */
function Headline({ text }: { text: string }) {
  const [seen, setSeen] = useState({ text, before: '' });
  if (seen.text !== text) setSeen({ text, before: seen.text });
  return (
    <h1 className="cg-headline">
      {seen.before && <span key={`${seen.before}>`} className="cg-roll-out" aria-hidden="true">{lit(seen.before)}</span>}
      <span key={text} className={seen.before ? 'cg-roll-in' : ''}>{lit(text)}</span>
    </h1>
  );
}

const TONE: Record<StateTone, { icon: typeof Check; className: string }> = {
  ok: { icon: Check, className: 'text-emerald-300' },
  work: { icon: RefreshCw, className: 'text-amber-300 cg-turn' },
  warn: { icon: TriangleAlert, className: 'text-amber-300' },
  quiet: { icon: CircleDashed, className: 'text-slate-400' },
};

const DISPATCH_WORDS: Record<string, [string, string]> = {
  accepted: ['수락', 'is-set'], by_hand: ['정해짐', 'is-set'], waiting: ['답 기다림', 'is-wait'],
  no_answer: ['답 없음', 'is-none'], rejected: ['거절', 'is-none'], mismatch: ['겹침', 'is-none'], none: ['기사님 없음', 'is-none'],
};
const JOB_WORDS = { ok: '잘 돌았어요', waiting: '아직 잘 끝난 기록이 없어요', late: '제때 안 돌았어요', failing: '실패했어요' } as const;

const UNREAD_WORDS: Record<string, string> = {
  bookings: '예약', bookings_ahead: '곧 떠나는 예약', bookings_month: '이번 달 매출', pending_bookings: '입금 기다리는 예약', mood_bookings: '무드 예약', mood_ahead: '무드 예약',
  charter_inquiries: '견적 문의', cs_tickets: '예약 손님 문의', payment_reviews: '돈이 안 맞는 결제', decision_queue: '알림', drivers: '기사님 명단', dispatch_messages: '기사님께 물은 기록',
  cron_heartbeats: '자동 작업 기록', runtime_flags: '스위치', pending_processor_retries: '예약 뒤처리', pending_email_retries: '손님 메일', pending_ai_planner_retries: 'AI 일정',
};

const clock = (ms: number) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms);
const checked = (ms: number, now: number) => {
  const minutes = Math.floor((now - ms) / 60_000);
  return minutes < 1 ? '방금 확인' : minutes < 60 ? `${minutes}분 전 확인` : `${clock(ms)} 확인`;
};

function Count({ label, icon: Icon, value, unit, to, play }: { label: string; icon: typeof Bell; value: number | null; unit: string; to: string; play: boolean }) {
  return (
    <Link to={to} className="cg-count">
      <span className="cg-label flex items-center gap-1.5"><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}</span>
      {value === null ? <span className="cg-number !text-[15px] !text-amber-200">못 읽었어요</span>
        : <span className="cg-number"><CountUp value={value} from={play ? 0 : value} /><small>{unit}</small></span>}
    </Link>
  );
}

function LineLink({ to, label, detail, warn = false }: { to: string; label: string; detail?: string; warn?: boolean }) {
  return (
    <Link to={to} className="cg-line">
      {warn && <TriangleAlert className="h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />}
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-white">{label}</span>{detail && <span className="cg-label line-clamp-2 block">{detail}</span>}</span>
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
    </Link>
  );
}

type SheetName = 'all' | 'state' | 'done' | 'notices';

export default function AdminGlance() {
  usePageMeta({ title: '오늘 — CocoTrip Control', description: '정할 것과 숫자' });
  const { user } = useAuth();
  const now = useNow(30_000);
  const room = useRoom();
  const uid = user ? user.uid : '';
  const [data, setData] = useState<GlanceData | null>(() => (kept && kept.uid === uid && Date.now() - kept.at < KEEP_MS ? kept.data : null));
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** 방금 물어본 카드: 잠깐 '물어봤어요' 를 보이고 빠진다. */
  const [leaving, setLeaving] = useState<Record<string, { item: DecideItem; text: string; after: string }>>({});
  /** 읽어 본 횟수. 못 읽었어도 오르므로, 알림은 이 화면을 못 읽을 때도 다시 확인된다. */
  const [tries, setTries] = useState(0);
  const busy = useRef(false);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [picking, setPicking] = useState<DecideItem | null>(null);
  const [play] = useState(() => !shownOnce);

  const load = useCallback(async () => {
    if (!user || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/admin-ai-ops-center?view=glance&limit=180', { headers: { Authorization: `Bearer ${token}` } });
      const payload: { ok: boolean; data?: GlanceData } = await response.json();
      if (!response.ok || !payload.ok || !payload.data) throw new Error(`HTTP ${response.status}`);
      const next = payload.data;
      setData((before) => {
        const whole = { ...next, decide: before ? keepUnread(before.decide, next) : next.decide };
        kept = { uid: user.uid, data: whole, at: Date.now() };
        return whole;
      });
      setFailed(false);
      setGlanceHome(next.glanceHome);
    } catch (error) {
      console.error('[AdminGlance] load failed:', error);
      setFailed(true);
      doubtGlanceHome();
    } finally {
      busy.current = false;
      setLoading(false);
      setTries((n) => n + 1);
    }
  }, [user]);

  useEffect(() => {
    const first = window.setTimeout(() => { void load(); }, 0);
    const onReturn = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onReturn);
    return () => { window.clearTimeout(first); document.removeEventListener('visibilitychange', onReturn); };
  }, [load]);
  useEffect(() => { if (data) shownOnce = true; }, [data]);
  // 켜 둔 채 자정이 지나면 오늘 일정과 매출이 어제 것이 된다. 날이 바뀌면 새로 읽는다.
  const day = kstDate(now);
  const [openedDay] = useState(day);
  useEffect(() => {
    if (day === openedDay) return;
    // 앞의 읽기가 아직 도는 중이면 끝난 뒤에 한 번 더 읽는다. 그 답은 어제 것일 수 있다.
    let next = 0;
    const again = () => { if (busy.current) next = window.setTimeout(again, 1000); else void load(); };
    next = window.setTimeout(again, 0);
    return () => window.clearTimeout(next);
  }, [day, openedDay, load]);

  const askDriver = useCallback<AskDriver>(async (item, driver) => {
    if (!user) return { ok: false, warning: '로그인이 풀렸어요. 다시 로그인해 주세요.' };
    if (asking.has(item.id)) return { ok: false, unsure: true, warning: '이 예약은 이미 물어보는 중이에요. 달력에서 확인해 주세요.' };
    asking.add(item.id);
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/admin-update-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ orderID: item.recordId, action: 'dispatch', driverChatId: driver.id }),
      });
      const result: { ok?: boolean; partial?: boolean; error?: string } = await response.json();
      // 까닭을 모르는 서버 오류는 기사님께 나갔는지 모르는 것이다. 다시 묻게 하지 않는다.
      if (response.status >= 500 || response.status === 408) throw new Error(`HTTP ${response.status}`);
      asking.delete(item.id);
      if (!response.ok || !result.ok) return { ok: false, warning: `보내지 못했어요. ${result.error || ''}`.trim() };
      if (result.partial) return { ok: false, warning: `${driverName(driver.name)} 텔레그램에 글이 안 갔어요. 전화로 알려 주시거나 다른 분을 골라 주세요.` };
      return { ok: true };
    } catch {
      // 답을 못 받았다고 안 보낸 것은 아니다. 다시 누르게 하면 두 번 갈 수 있어 달력에서 확인하게 한다.
      return { ok: false, unsure: true, warning: '보냈는지 확인하지 못했어요. 두 번 가지 않게 달력에서 먼저 확인해 주세요.' };
    }
  }, [user]);

  const pick = useCallback((item: DecideItem) => { setSheet(null); setPicking(item); }, []);
  const asked = useCallback((item: DecideItem, name: string) => {
    setPicking(null);
    if (data) {
      const order = decideRows(data.decide);
      const at = order.findIndex((row) => row.id === item.id);
      setLeaving((rows) => ({ ...rows, [item.id]: { item, text: `${name}께 물어봤어요`, after: at > 0 ? order[at - 1].id : '' } }));
      window.setTimeout(() => setLeaving((rows) => Object.fromEntries(Object.entries(rows).filter(([id]) => id !== item.id))), LEAVE_MS);
      setData({ ...data, decide: data.decide.filter((row) => row.id !== item.id) });
    }
    void load();
  }, [data, load]);

  const items = useMemo(() => decideRows(data ? data.decide : []).filter((item) => !leaving[item.id]), [data, leaving]);
  /** 방금 끝난 카드를 제자리에 끼워 보인다. */
  const cards = useMemo(() => {
    const list: DecideCard[] = items.map((item) => ({ item }));
    for (const row of Object.values(leaving)) {
      const at = row.after ? list.findIndex((entry) => entry.item.id === row.after) + 1 : 0;
      list.splice(at, 0, { item: row.item, leaving: row.text });
    }
    return list;
  }, [items, leaving]);

  const state = data ? stateLine(data) : null;
  const Icon = state ? TONE[state.tone].icon : CircleDashed;
  const read = data ? Date.parse(data.generatedAt) : 0;
  /** 날이 바뀌었는데 아직 새로 못 읽었다. 어제 일정과 수를 오늘 것이라고 하지 않는다. */
  const oldDay = Boolean(data) && kstDate(read) !== day;
  const today = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long' }).format(now);
  const stopped = data ? [...data.troubles.map((line) => ({ id: line.id, to: line.link, label: line.label, detail: line.detail })),
    ...data.cron.troubles.map((job) => ({ id: job.job, to: '/admin/reconciliation', label: job.label, detail: `${JOB_WORDS[job.state]}. ${job.lastOkAtMs ? `마지막으로 잘 끝난 때 ${clock(job.lastOkAtMs)}` : '잘 끝난 기록이 없어요'}` }))] : [];
  const recorded = Boolean(data) && (data!.done.total > 0 || data!.cron.status === 'ok' || data!.cron.status === 'trouble');
  const more = Boolean(state) && state!.tone !== 'ok' && state!.tone !== 'quiet';
  const stateBody = state && <><Icon className={`h-4 w-4 shrink-0 ${TONE[state.tone].className}`} aria-hidden="true" /><span className="min-w-0">{state.text}</span></>;

  return (
    <div className="cg min-h-screen text-slate-100">
      <AdminSideNav />
      <main className="cg-page">
        <div className="cg-column">
          <div className="cg-top">
            <GlanceAlerts refreshKey={tries} today={today} />
            <button type="button" className="cg-refresh" onClick={() => { void load(); }} disabled={loading} aria-label="다시 확인">
              <span role="status">{loading ? '확인하는 중' : data ? checked(read, now) : ''}</span>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>

          <header className="cg-head">
            <div className="cg-between items-center">
              {data ? <Headline text={headline(data)} /> : <h1 className="cg-headline">{failed ? '못 읽었어요' : '확인하는 중'}</h1>}
              {items.length > room && <button type="button" className="cg-refresh shrink-0 font-semibold !text-slate-200" aria-haspopup="dialog" onClick={() => setSheet('all')}>모두 보기<ChevronRight className="h-4 w-4" aria-hidden="true" /></button>}
            </div>
            {state && (more
              ? <button type="button" className="cg-state is-button" aria-haspopup="dialog" onClick={() => setSheet('state')}>{stateBody}<ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" /></button>
              : <p className="cg-state">{stateBody}</p>)}
            {failed && (
              <div role="alert" className={`text-sm leading-5 text-amber-200 ${data ? 'flex items-center justify-between gap-3 pb-2' : 'mt-1 pb-3'}`}>
                {data ? `새로 읽지 못했어요. ${clock(read)}에 읽은 것을 보여 드려요.` : '인터넷이 끊겼거나 서버가 답하지 않아요. 정할 것이 없다는 뜻이 아니에요.'}
                <span className={data ? 'shrink-0' : 'mt-2 flex gap-2'}>
                  <button type="button" className={data ? 'min-h-[44px] font-semibold underline underline-offset-4' : 'cg-button'} onClick={() => { void load(); }} disabled={loading}>다시 확인</button>
                  {!data && <Link className="cg-button" to={FULL}>예전 화면 열기</Link>}
                </span>
              </div>
            )}
          </header>

          {data && <DecideCards cards={cards} room={room} nowMs={now} play={play} onPick={pick} />}

          {data && (
            <section className="cg-trips" aria-label="오늘 일정">
              {data.trips === null || oldDay ? <p className="cg-why !text-amber-200">오늘 일정을 못 읽었어요.</p>
                : data.trips.length === 0 ? <p className="cg-why">오늘 떠나는 일정은 없어요.</p>
                  : <ul className="cg-strip">{data.trips.map((trip) => {
                    const [word, tone] = DISPATCH_WORDS[trip.dispatch] || ['', ''];
                    return (
                      <li key={trip.id}>
                        <Link to={trip.link} className="cg-trip">
                          <span className="flex items-baseline gap-1.5"><b>{trip.time ? trip.time : '시각 모름'}</b>{word && <span className={`cg-chip ${tone}`}>{word}</span>}</span>
                          <span className="cg-label block truncate">{productName(trip.product, trip.source)}{trip.driver && `, ${driverName(trip.driver)}`}</span>
                        </Link>
                      </li>
                    );
                  })}</ul>}
            </section>
          )}
        </div>

        {data && (
          <div className="cg-column">
            {data.sales ? <SalesRoad sales={data.sales} play={play} /> : (
              <section className="cg-sales"><p className="cg-label">{Number(kstDate(now).slice(5, 7))}월 매출</p><p className="mt-1 text-2xl font-bold text-amber-200">못 읽었어요</p><p className="cg-label mt-1">0원이라는 뜻이 아니에요.</p></section>
            )}
            <nav className="cg-counts" aria-label="숫자">
              <Count play={play} icon={CarFront} label="오늘 떠남" value={oldDay ? null : data.counts.today} unit="건" to={`${FULL}&period=today#ops-reservation`} />
              <Count play={play} icon={CalendarDays} label="오늘+7일" value={oldDay ? null : data.counts.week} unit="건" to={`${FULL}&period=week#ops-reservation`} />
              <Count play={play} icon={MessageCircle} label="답할 문의" value={data.counts.waiting} unit="건" to={`${FULL}#ops-inbox`} />
            </nav>
            <div className="cg-tiles">
              <button type="button" aria-haspopup="dialog" onClick={() => setSheet('done')}>
                <span>저절로 한 일{recorded && <b> {oldDay ? '?' : data.done.total}</b>}</span><Tally count={oldDay ? 0 : data.done.total} play={play} />
              </button>
              <button type="button" aria-haspopup="dialog" onClick={() => setSheet('notices')}>
                <Bell className="h-4 w-4 text-slate-400" aria-hidden="true" /><span>알아 둘 일{data.notices.length > 0 && <b> {data.notices.length}</b>}</span>
              </button>
            </div>
          </div>
        )}
      </main>

      {picking && <DriverPicker item={picking} nowMs={now} onAsk={askDriver} onClose={() => setPicking(null)} onAsked={(name) => asked(picking, name)} />}
      {sheet === 'all' && <AllDecisions items={items} nowMs={now} onPick={pick} onClose={() => setSheet(null)} />}
      {data && sheet === 'state' && (
        <ReadSheet title="지금 사이트 상태" note={state ? `${state.text}.` : ''} onClose={() => setSheet(null)}>
          {data.unread.length > 0 && <p className="text-sm leading-6 text-amber-200">못 읽은 것: {[...new Set(data.unread.map((key) => UNREAD_WORDS[key] || '그 밖의 자료'))].join(', ')}. 잠시 뒤 다시 확인해 주세요.</p>}
          {stopped.map((line) => <LineLink key={line.id} warn to={line.to} label={line.label} detail={line.detail} />)}
          {data.retrying.map((line) => (
            <section key={line.id} className="cg-block">
              <h3 className="text-[15px] font-semibold text-white">{line.label} 다시 하는 중{line.count > 1 ? `, ${line.count}건` : ''}</h3>
              <div className="cg-tries" role="img" aria-label={`${line.limit}번 가운데 ${line.tried}번 해 봤어요`}>
                {Array.from({ length: line.limit }, (_, i) => <i key={i} className={i < line.tried ? 'is-used' : i === line.tried ? 'is-next' : ''} />)}
              </div>
            </section>
          ))}
        </ReadSheet>
      )}
      {data && sheet === 'done' && (
        <ReadSheet title={oldDay ? `${Number(kstDate(read).slice(5, 7))}월 ${Number(kstDate(read).slice(8))}일에 저절로 한 일` : recorded ? `오늘 저절로 한 일 ${data.done.total}` : '오늘 저절로 한 일'} onClose={() => setSheet(null)}
          note={data.cron.jobs.length ? `자동 작업 ${data.cron.total}개 가운데 ${data.cron.checked}개가 제때 잘 끝났어요.` : data.cron.status === 'off' ? '자동 작업 기록을 켜면 여기에 쌓여요.' : ''}>
          {data.done.items.map((item) => <p key={item.key} className="cg-pair"><span>{item.label}</span><b>{item.count}</b></p>)}
          {data.cron.jobs.length > 0 && (
            <details className="cg-more">
              <summary><span className="flex-1 text-[15px] font-semibold text-white">자동 작업 하나하나</span><ChevronRight className="cg-arrow h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" /></summary>
              {data.cron.jobs.map((job) => (
                <p key={job.job} className="cg-pair"><span>{job.label}</span>
                  <span className={job.state === 'late' || job.state === 'failing' ? 'text-amber-200' : 'text-slate-400'}>{job.state === 'ok' ? clock(job.lastRunAtMs) : JOB_WORDS[job.state]}</span></p>
              ))}
            </details>
          )}
        </ReadSheet>
      )}
      {data && sheet === 'notices' && (
        <ReadSheet title="알아 둘 일" note={data.notices.length ? '' : data.unread.length ? '다 읽지 못했어요. 빠진 것이 있을 수 있어요.' : '새로 알려 드릴 것이 없어요.'} onClose={() => setSheet(null)}>
          {data.notices.map((line) => <LineLink key={line.id} to={line.link} label={line.label} detail={line.detail} />)}
          <LineLink to={`${FULL}#ops-inbox`} label="왓츠앱, 메일, 채팅" detail="받은 글과 답장 초안" />
          <LineLink to={FULL} label="자세히 보기" detail="예약 전체, 연결 상태, 알림 설정" />
          {data.limited && <p className="cg-label pt-3">예약이 많아 최근 것과 곧 떠나는 것만 세었어요.{data.sales && !oldDay ? ' 매출은 모두 셌어요.' : ''}</p>}
        </ReadSheet>
      )}
    </div>
  );
}
