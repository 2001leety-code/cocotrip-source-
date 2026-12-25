import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronRight, CircleDashed, RefreshCw, TriangleAlert } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useNow } from '@/hooks/useNow';
import { usePageMeta } from '@/hooks/usePageMeta';
import { AdminSideNav } from '@/components/admin/AdminBottomNav';
import { DecideRow, type AskDriver } from '@/components/glance/DecideRow';
import { SalesRoad } from '@/components/glance/SalesRoad';
import { Tally } from '@/components/glance/Tally';
import { setGlanceHome } from '@/lib/controlHome';
import { decideRows, driverName, kstDate, productName, stateLine, type DecideItem, type GlanceData, type StateTone } from '@/lib/controlGlance';
import '@/styles/control-glance.css';

const LEAVE_MS = 1500; // control-glance.css 의 cg-leave 와 같은 길이
const KEEP_MS = 10 * 60 * 1000;
/** 많은 날에도 숫자가 멀리 밀리지 않게 급한 것부터 몇 개만 펴 둔다. */
const FIRST = 3;
const FULL = '/admin/ai-center?view=full';

/** 다른 화면에 다녀와도 빈 화면부터 기다리지 않게 메모리에만 잠시 둔다. */
let kept: { uid: string; data: GlanceData; at: number } | null = null;
/** 그래프가 올라오는 움직임은 앱을 연 뒤 한 번만. 열 때마다 기다리게 하지 않는다. */
let shownOnce = false;

function useWide() {
  const query = '(min-width: 640px)'; // control-glance.css 에서 두 줄로 나뉘는 너비
  const [wide, setWide] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const onChange = () => setWide(list.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, []);
  return wide;
}

/** 수가 바뀌면 옛 글씨가 위로 밀려나고 새 글씨가 올라온다. */
function Headline({ count }: { count: number }) {
  const text = count === 0 ? '정할 것 없음' : `정할 것 ${count}개`;
  const [seen, setSeen] = useState({ text, before: '' });
  if (seen.text !== text) setSeen({ text, before: seen.text });
  return (
    <h1 className="cg-headline">
      {seen.before && <span key={`${seen.before}>`} className="cg-roll-out" aria-hidden="true">{seen.before}</span>}
      <span key={text} className={seen.before ? 'cg-roll-in' : ''}>{text}</span>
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
  accepted: ['수락', 'text-slate-200'], by_hand: ['정해짐', 'text-slate-200'], waiting: ['답 기다림', 'text-slate-400'],
  no_answer: ['답 없음', 'text-amber-200'], rejected: ['거절', 'text-amber-200'], mismatch: ['겹침', 'text-amber-200'], none: ['기사님 없음', 'text-amber-200'],
};
const JOB_WORDS = { ok: '잘 돌았어요', waiting: '아직 차례가 아니에요', late: '제때 안 돌았어요', failing: '실패했어요' } as const;

const clock = (ms: number) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms);
const checked = (ms: number, now: number) => {
  const minutes = Math.floor((now - ms) / 60_000);
  return minutes < 1 ? '방금 확인' : minutes < 60 ? `${minutes}분 전 확인` : `${clock(ms)} 확인`;
};

function Count({ label, value, unit, to }: { label: string; value: number | null; unit: string; to: string }) {
  return (
    <Link to={to} className="cg-count">
      <span className="cg-label block">{label}</span>
      {value === null ? <span className="mt-1 block text-[15px] font-bold text-amber-200">못 읽었어요</span>
        : <span className="cg-number">{value}<small>{unit}</small></span>}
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

export default function AdminGlance() {
  usePageMeta({ title: '오늘 — CocoTrip Control', description: '정할 것과 숫자' });
  const { user } = useAuth();
  const now = useNow(30_000);
  const wide = useWide();
  const uid = user ? user.uid : '';
  const [data, setData] = useState<GlanceData | null>(() => (kept && kept.uid === uid && Date.now() - kept.at < KEEP_MS ? kept.data : null));
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** 방금 끝난 줄: 잠깐 '물어봤어요' 를 보이고 접는다. */
  const [leaving, setLeaving] = useState<Record<string, { item: DecideItem; text: string; after: string }>>({});
  const said = useRef(new Map<string, string>());
  const busy = useRef(false);
  const [all, setAll] = useState(false);
  const [play] = useState(() => !shownOnce);

  const take = useCallback((next: GlanceData) => {
    setData((before) => {
      const old = before ? decideRows(before.decide) : [];
      const still = new Set(decideRows(next.decide).map((item) => item.id));
      const gone = old.filter((item) => !still.has(item.id));
      if (gone.length) {
        setLeaving((rows) => {
          const add = { ...rows };
          for (const item of gone) {
            const index = old.indexOf(item);
            add[item.id] = { item, text: said.current.get(item.id) || '끝났어요', after: index > 0 ? old[index - 1].id : '' };
          }
          return add;
        });
        window.setTimeout(() => setLeaving((rows) => Object.fromEntries(Object.entries(rows).filter(([id]) => !gone.some((item) => item.id === id)))), LEAVE_MS);
      }
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    if (!user || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/admin-ai-ops-center?view=glance&limit=180', { headers: { Authorization: `Bearer ${token}` } });
      const payload: { ok: boolean; data?: GlanceData } = await response.json();
      if (!response.ok || !payload.ok || !payload.data) throw new Error(`HTTP ${response.status}`);
      kept = { uid: user.uid, data: payload.data, at: Date.now() };
      take(payload.data);
      setFailed(false);
      setGlanceHome(payload.data.glanceHome);
    } catch (error) {
      console.error('[AdminGlance] load failed:', error);
      setFailed(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [take, user]);

  useEffect(() => {
    const first = window.setTimeout(() => { void load(); }, 0);
    const onReturn = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onReturn);
    return () => { window.clearTimeout(first); document.removeEventListener('visibilitychange', onReturn); };
  }, [load]);
  useEffect(() => { if (data) shownOnce = true; }, [data]);

  const askDriver = useCallback<AskDriver>(async (item, driver) => {
    if (!user) return { ok: false };
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/admin-update-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ orderID: item.recordId, action: 'dispatch', driverChatId: driver.id }),
      });
      const result: { ok?: boolean; partial?: boolean; error?: string } = await response.json();
      if (!response.ok || !result.ok) return { ok: false, warning: `보내지 못했어요. ${result.error || ''}`.trim() };
      if (result.partial) return { ok: false, warning: `${driverName(driver.name)} 텔레그램에 글이 안 갔어요. 전화로 알려 주시거나 다른 분을 골라 주세요.` };
      return { ok: true };
    } catch {
      // 답을 못 받았다고 안 보낸 것은 아니다. 다시 누르게 하면 두 번 갈 수 있다.
      return { ok: false, warning: '보냈는지 확인하지 못했어요. 달력에서 확인한 뒤 다시 보내 주세요.' };
    }
  }, [user]);

  const asked = useCallback((item: DecideItem, name: string) => {
    said.current.set(item.id, `${name}께 물어봤어요`);
    if (data) take({ ...data, decide: data.decide.filter((row) => row.id !== item.id) });
    void load();
  }, [data, load, take]);

  /** 접히는 줄을 제자리에 끼워 보인다. */
  const rows = useMemo(() => {
    const list: { item: DecideItem; leaving?: string }[] = decideRows(data ? data.decide : []).filter((item) => !leaving[item.id]).map((item) => ({ item }));
    for (const row of Object.values(leaving)) {
      const at = row.after ? list.findIndex((entry) => entry.item.id === row.after) + 1 : 0;
      list.splice(at, 0, { item: row.item, leaving: row.text });
    }
    return list;
  }, [data, leaving]);

  const state = data ? stateLine(data) : null;
  const Icon = state ? TONE[state.tone].icon : CircleDashed;
  const calm = Boolean(data) && rows.length === 0;
  const read = data ? Date.parse(data.generatedAt) : 0;
  const today = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long' }).format(now);
  const stopped = data ? [...data.troubles.map((line) => ({ id: line.id, to: line.link, label: line.label, detail: line.detail })),
    ...data.cron.troubles.map((job) => ({ id: job.job, to: '/admin/reconciliation', label: job.label, detail: `${JOB_WORDS[job.state]}. ${job.lastOkAtMs ? `마지막으로 잘 끝난 때 ${clock(job.lastOkAtMs)}` : '잘 끝난 기록이 없어요'}` }))] : [];

  return (
    <div className="cg min-h-screen bg-[#111318] text-slate-100">
      <AdminSideNav />
      <main className="cg-page">
        <div className="cg-column">
          <div className="cg-top">
            <span className="cg-label font-semibold">{today}</span>
            <button type="button" className="cg-refresh" onClick={() => { void load(); }} disabled={loading} aria-label="다시 확인">
              <span role="status">{loading ? '확인하는 중' : data ? checked(read, now) : ''}</span>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>

          <header className="cg-head">
            {data ? <Headline count={data.decide.length} /> : <h1 className="cg-headline">{failed ? '못 읽었어요' : '확인하는 중'}</h1>}
            {state && (
              <p className="cg-state"><Icon className={`h-4 w-4 shrink-0 ${TONE[state.tone].className}`} aria-hidden="true" />{state.text}</p>
            )}
            {failed && (
              <div role="alert" className="mt-2 text-sm leading-6 text-amber-200">
                {data ? `새로 읽지 못했어요. ${clock(read)}에 읽은 것을 보여 드려요.` : '인터넷이 끊겼거나 서버가 답하지 않아요. 정할 것이 없다는 뜻이 아니에요.'}
                <button type="button" className="cg-button mt-2 !flex w-fit px-5" onClick={() => { void load(); }} disabled={loading}>다시 확인</button>
              </div>
            )}
          </header>

          {data && (
            <div className="cg-work">
              {stopped.length > 0 && <div className="cg-lines">{stopped.map((line) => <LineLink key={line.id} warn to={line.to} label={line.label} detail={line.detail} />)}</div>}
              {data.retrying.map((line) => (
                <section key={line.id} className="cg-block">
                  <h3 className="cg-title !text-base">{line.label} 다시 하는 중{line.count > 1 ? `, ${line.count}건` : ''}</h3>
                  <p className="cg-why mt-0.5">다섯 번까지 해 보고, 그래도 안 되면 여기에 알려 드려요.</p>
                  <div className="cg-tries" role="img" aria-label={`${line.limit}번 가운데 ${line.tried}번 해 봤어요`}>
                    {Array.from({ length: line.limit }, (_, i) => <i key={i} className={i < line.tried ? 'is-used' : i === line.tried ? 'is-next' : ''} />)}
                  </div>
                </section>
              ))}
              <ul>
                {(all ? rows : rows.slice(0, FIRST)).map((row) => <DecideRow key={row.item.id} item={row.item} nowMs={now} wide={wide} leaving={row.leaving} onAsk={askDriver} onAsked={asked} />)}
              </ul>
              {rows.length > FIRST && (
                <button type="button" className="cg-line w-full text-left text-[15px] font-semibold text-white" aria-expanded={all} onClick={() => setAll((open) => !open)}>
                  <span className="flex-1">{all ? '급한 것만 보기' : `나머지 ${rows.slice(FIRST).reduce((sum, row) => sum + (row.item.together || 1), 0)}개 보기`}</span>
                  <ChevronRight className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${all ? '-rotate-90' : 'rotate-90'}`} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {data && (
            <section className="cg-trips cg-block" aria-labelledby="cg-trips">
              <h2 id="cg-trips" className="cg-section">오늘 일정</h2>
              {data.trips === null ? <p className="cg-why mt-1 !text-amber-200">예약을 못 읽었어요.</p>
                : data.trips.length === 0 ? <p className="cg-why mt-1">오늘은 없어요.</p>
                  : <ul>{data.trips.map((trip) => {
                    const [word, tone] = DISPATCH_WORDS[trip.dispatch] || ['', ''];
                    return (
                      <li key={trip.id}>
                        <Link to={trip.link} className="cg-trip">
                          <span className="font-semibold">{trip.time ? trip.time : '시각 모름'}</span>
                          <span className="min-w-0 truncate font-semibold">{productName(trip.product, trip.source)}{trip.driver && <span className="cg-label ml-1.5 font-normal">{driverName(trip.driver)}</span>}</span>
                          <span className={`text-[13px] font-semibold ${tone}`}>{word}</span>
                        </Link>
                      </li>
                    );
                  })}</ul>}
            </section>
          )}
        </div>

        {data && (
          <div className="cg-column">
            <div className="cg-sales">
              {data.sales ? <SalesRoad sales={data.sales} roomy={calm || wide} play={play} /> : (
                <section className="cg-block"><p className="cg-label">{Number(kstDate(now).slice(5, 7))}월 매출</p><p className="mt-1 text-2xl font-bold text-amber-200">못 읽었어요</p><p className="cg-label mt-1">0원이라는 뜻이 아니에요.</p></section>
              )}
            </div>
            <nav className="cg-counts" aria-label="숫자">
              <Count label="오늘 떠남" value={data.counts.today} unit="건" to={`${FULL}&period=today#ops-reservation`} />
              <Count label="7일 안" value={data.counts.week} unit="건" to={`${FULL}&period=week#ops-reservation`} />
              <Count label="답할 문의" value={data.counts.waiting} unit="건" to={`${FULL}#ops-inbox`} />
            </nav>
            <div className="cg-rest">
              <details className="cg-more">
                <summary>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-white">오늘 저절로 한 일{(data.done.total > 0 || data.cron.status === 'ok' || data.cron.status === 'trouble') && <span className="font-bold"> {data.done.total}</span>}</span>
                    <span className="cg-label line-clamp-2 block">{data.done.items.length ? data.done.items.slice(0, 3).map((item) => `${item.label} ${item.count}`).join(', ')
                      : data.cron.status === 'off' ? '자동 작업 기록을 켜면 여기에 쌓여요' : '아직 없어요'}</span>
                  </span>
                  <Tally count={data.done.total} play={play} />
                  <ChevronRight className="cg-arrow h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                </summary>
                <div className="pb-3">
                  {data.done.items.map((item) => <p key={item.key} className="cg-pair"><span>{item.label}</span><b>{item.count}</b></p>)}
                  {data.cron.jobs.length > 0 && (
                    <>
                      <p className="cg-label mt-3">자동 작업 {data.cron.total}개 가운데 {data.cron.checked}개가 제때 잘 끝났어요{data.cron.waiting ? `. ${data.cron.waiting}개는 아직 차례가 아니에요` : ''}</p>
                      {data.cron.jobs.map((job) => (
                        <p key={job.job} className="cg-pair"><span>{job.label}</span>
                          <span className={job.state === 'late' || job.state === 'failing' ? 'text-amber-200' : 'text-slate-400'}>{job.state === 'ok' ? clock(job.lastRunAtMs) : JOB_WORDS[job.state]}</span></p>
                      ))}
                    </>
                  )}
                </div>
              </details>
              {data.notices.length > 0 && (
                <details className="cg-more">
                  <summary><span className="flex-1 text-[15px] font-semibold text-white">알아 둘 일 {data.notices.length}</span><ChevronRight className="cg-arrow h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" /></summary>
                  <div className="pb-2">{data.notices.map((line) => <LineLink key={line.id} to={line.link} label={line.label} detail={line.detail} />)}</div>
                </details>
              )}
              <LineLink to={`${FULL}#ops-inbox`} label="왓츠앱, 메일, 채팅" detail="받은 글과 답장 초안" />
              <LineLink to={FULL} label="자세히 보기" detail="예약 전체, 연결 상태, 알림 설정" />
              {data.limited && <p className="cg-label pt-3">예약이 많아 최근 것만 세었어요. 매출은 모두 셌어요.</p>}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
