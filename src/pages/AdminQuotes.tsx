/**
 * 견적과 보증금 (/admin/quotes, 2026-12-29). 운영자가 폰에서 혼자 끝내는 순서:
 *   견적 만들기 → 글 보내기 → 보증금 확인 → 그날 잔금 받기 → 끝
 * 셈은 api/_shared/deposit-quote.js 한 곳, 저장은 api/admin-quotes.js. 스위치 deposit_quote_enabled 가 꺼져 있으면 아무것도 읽지 않는다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StaleNote } from '@/components/admin/StaleNote';
import { GoButton } from '@/components/glance/Feel';
import { MakeQuote } from '@/components/short/MakeQuote';
import { QuoteSheet } from '@/components/short/QuoteSheet';
import { ReadySheet } from '@/components/short/ReadySheet';
import { AllClear, PagedRows, ShortLead, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { useAuth } from '@/hooks/useAuth';
import type { DepositQuote, QuoteSeed, ReadyQuote } from '@/lib/depositQuotes';
import { askServer, type Did } from '@/lib/didIt';
import { freeJobs } from '@/lib/jobs';
import { useKstToday } from '@/lib/shortView';
import { dueKRW, missedKRW, nextDay } from '../../api/_shared/deposit-quote.js';

type Tab = 'send' | 'wait' | 'field' | 'end';
type State = 'checking' | 'live' | 'failed' | 'off';
const TAB_OF: Record<DepositQuote['status'], Tab> = { draft: 'send', sent: 'wait', paid: 'field', done: 'end', canceled: 'end' };
const won = (n: number) => `₩${n.toLocaleString('ko-KR')}`;
const isQuote = (json: Record<string, unknown>) => json.ok === true && json.quote !== null && typeof json.quote === 'object';

const isReady = (json: Record<string, unknown>) => json.ok === true && (typeof json.gone === 'string' || (json.ready !== null && typeof json.ready === 'object'));

export default function AdminQuotes() {
  const { user } = useAuth();
  const today = useKstToday();
  const navigate = useNavigate();
  const location = useLocation();
  const [quotes, setQuotes] = useState<DepositQuote[]>([]);
  const [ready, setReady] = useState<ReadyQuote[]>([]);
  const [state, setState] = useState<State>('checking');
  const [tab, setTab] = useState<Tab | null>(null);
  const focus = useSearchParams()[0].get('focus'); // 보증금 알림에서 온 견적(?focus=번호)은 바로 연다
  const visit = focus ? location.key : '';
  const [seenVisit, setSeenVisit] = useState(visit);
  const [opened, setOpened] = useState<string | null>(focus);
  if (visit !== seenVisit) { setSeenVisit(visit); if (focus) setOpened(focus); }
  const seed = (location.state as { quote?: QuoteSeed } | null)?.quote;
  const [making, setMaking] = useState(Boolean(seed));
  const turn = useRef(0);

  const token = useCallback(async () => { if (!user) throw new Error('다시 로그인해 주세요.'); return user.getIdToken(); }, [user]);
  const load = useCallback(async (): Promise<boolean> => {
    const mine = ++turn.current;
    const from = Date.now();
    try {
      const res = await fetch('/api/admin-quotes', { cache: 'no-store', headers: { Authorization: `Bearer ${await token()}` } });
      const json = await res.json() as { ok?: boolean; enabled?: boolean; quotes?: DepositQuote[]; ready?: ReadyQuote[] };
      if (!res.ok || json.ok !== true) throw new Error('QUOTES');
      if (mine !== turn.current) return true;
      if (json.enabled !== true) { setState('off'); return true; }
      setQuotes(json.quotes ? json.quotes : []);
      setReady(json.ready ? json.ready : []);
      setState('live');
      freeJobs('quote:', from);
      return true;
    } catch {
      if (mine === turn.current) setState('failed');
      return false;
    }
  }, [token]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- 처음 열 때 서버에서 읽는다
  useEffect(() => { if (user) void load(); }, [load, user, visit]);

  /** 시킨 뒤 서버가 돌려준 견적으로 그 자리를 바꾼다. 늦게 온 목록이 덮지 않게 먼저 부른 읽기는 버린다. */
  const act = useCallback(async (body: Record<string, unknown>): Promise<Did> => {
    const did = await askServer(token, '/api/admin-quotes', 'POST', body, { proof: isQuote });
    if (did.ok && did.json) {
      turn.current += 1;
      const quote = did.json.quote as DepositQuote;
      setQuotes((all) => [quote, ...all.filter((item) => item.id !== quote.id)]);
      setState('live');
    } else if (did.json && (did.json.code === 'CHANGED' || did.json.code === 'STATE')) void load();
    return did;
  }, [load, token]);

  /** 미리 채운 견적에 시킨 일. 나갔거나 치운 것은 목록에서 빠지고, 생긴 견적은 다시 읽어 온다. */
  const actReady = useCallback(async (body: Record<string, unknown>): Promise<Did> => {
    const did = await askServer(token, '/api/admin-quotes', 'POST', body, { proof: isReady });
    const json = did.json || {};
    const next = json.ready && typeof json.ready === 'object' ? json.ready as ReadyQuote : null;
    if (next) { turn.current += 1; setReady((all) => all.map((item) => (item.id === next.id ? next : item))); }
    else if (typeof json.gone === 'string' || ['CHANGED', 'ALREADY'].includes(String(json.code))) void load();
    return did;
  }, [load, token]);

  const count = useMemo(() => {
    const all: Record<Tab, number> = { send: ready.length, wait: 0, field: 0, end: 0 };
    for (const quote of quotes) all[TAB_OF[quote.status]] += 1;
    return all;
  }, [quotes, ready]);
  const first: Tab = ready.length ? 'send' : count.field ? 'field' : count.send ? 'send' : count.wait ? 'wait' : 'send';
  const now = tab ? tab : first;
  const dateOf = (quote: DepositQuote) => { const day = nextDay(quote) as { date: string } | null; return day ? day.date : quote.days[0].date; };
  const list = quotes.filter((quote) => TAB_OF[quote.status] === now).sort((a, b) => (now === 'end' ? b.updatedAtMs - a.updatedAtMs : dateOf(a) < dateOf(b) ? -1 : 1));
  const whenOf = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}${date === today ? '\n오늘' : ''}`;
  const rowOf = (quote: DepositQuote): { value: string; word: string; tone: ShortTone } => {
    if (quote.refundFailed) return { value: won(quote.depositKRW), word: '환불 실패', tone: 'bad' };
    if (quote.pay === 'review') return { value: won(quote.depositKRW), word: '보증금 확인', tone: 'bad' };
    if (quote.pay === 'twice') return { value: won(quote.depositKRW), word: '두 번 들어옴', tone: 'bad' };
    if (quote.maybeSent) return { value: won(quote.totalKRW), word: '갔는지 모름', tone: 'bad' };
    if (quote.sendWait) return { value: won(quote.totalKRW), word: '아직 안 갔어요', tone: 'warn' };
    if (quote.sendFailed) return { value: won(quote.totalKRW), word: '못 보냄', tone: 'bad' };
    if (quote.status === 'draft') return { value: won(quote.totalKRW), word: '보낼 글 있음', tone: 'warn' };
    if (quote.held) return { value: won(quote.depositKRW), word: '그날이 차서 멈춤', tone: 'bad' };
    if (quote.status === 'sent') return { value: won(quote.depositKRW), word: '보증금 기다림', tone: 'plain' };
    if (quote.status === 'canceled') return { value: won(quote.totalKRW), word: quote.pay === 'refunded' ? '돌려줌' : '그만둠', tone: 'quiet' };
    if (quote.status === 'done') return quote.days.some((day) => day.state === 'missed') ? { value: won(missedKRW(quote)), word: '못 받은 잔금', tone: 'bad' } : { value: won(quote.totalKRW), word: '다 받음', tone: 'good' };
    const day = nextDay(quote) as { date: string; balanceKRW: number } | null;
    if (quote.fromInquiry && !quote.arranged) return { value: day ? won(day.balanceKRW) : '', word: '차와 기사님 정하기', tone: 'warn' };
    return { value: day ? won(day.balanceKRW) : '', word: day && day.date <= today ? '오늘 받을 잔금' : '받을 잔금', tone: day && day.date <= today ? 'warn' : 'plain' };
  };
  const open = quotes.find((quote) => quote.id === opened);
  const openReady = ready.find((item) => item.id === opened);
  const readyWord = (item: ReadyQuote): { value: string; word: string; tone: ShortTone } => (item.kind === 'ask' ? { value: '', word: '되물을 글 있음', tone: 'warn' }
    : item.kind === 'fill' ? { value: '', word: '금액 넣기', tone: 'warn' } : { value: item.totalKRW ? won(item.totalKRW) : '', word: item.reasons.length ? '보고 보내기' : '보낼 견적 있음', tone: 'warn' });
  const close = () => { setMaking(false); if (seed) navigate(location.pathname, { replace: true, state: null }); };
  const EMPTY: Record<Tab, string> = { send: '보낼 견적이 없어요.', wait: '기다리는 보증금이 없어요.', field: '받을 잔금이 없어요.', end: '끝난 견적이 없어요.' };

  if (state === 'off') {
    return (
      <div className="cs min-h-screen text-slate-100">
        <AdminPageHeader title="견적과 보증금" />
        <main className="cs-main"><div className="cs-empty">아직 켜지 않은 기능이에요.</div></main>
      </div>
    );
  }
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="견적과 보증금" onRefresh={() => { void load(); }} />
      <main className="cs-main">
        <ShortTabs<Tab> label="견적 갈래" value={now} onChange={setTab} tabs={([['send', '보낼 것'], ['wait', '보증금'], ['field', '현장 잔금'], ['end', '끝']] as [Tab, string][]).map(([key, label]) => ({ key, label, count: state === 'live' ? count[key] : null }))} />
        {state === 'failed' && <ShortWarn onRetry={() => { void load(); }}>견적을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
        <StaleNote state={state} hasOld={quotes.length > 0} />
        {now === 'field' && list.length > 0 && <ShortLead value={list.reduce((sum, quote) => sum + dueKRW(quote), 0)} format={won} note="현장에서 받을 돈" />}
        {now === 'send' && ready.length > 0 && (
          <section aria-label="문의에서 채운 견적">
            {ready.map((item) => <ShortRow key={item.id} when={item.rides[0]?.date ? whenOf(item.rides[0].date) : '날짜\n없음'} title={item.guestName ? item.guestName : '이름 모름'} tail={item.pax ? ` ${item.pax}명` : ''} sub={`${item.channel}에서, ${item.tour || [item.rides[0]?.fromKo || item.rides[0]?.from, item.rides[0]?.toKo || item.rides[0]?.to].filter(Boolean).join(' → ') || '장소 없음'}`} todo {...readyWord(item)} onOpen={() => setOpened(item.id)} />)}
          </section>
        )}
        {!(now === 'send' && ready.length > 0 && list.length === 0) && <PagedRows key={now} label="견적" items={list} rowHeight={now === 'end' ? 62 : 88} grow={now === 'end' ? 0 : 118} keyOf={(quote) => quote.id}
          empty={state === 'live' ? <AllClear>{EMPTY[now]}</AllClear> : state === 'failed' ? '못 읽었어요.' : '서버에 확인하는 중이에요.'}
          render={(quote) => <ShortRow when={whenOf(dateOf(quote))} title={quote.guestName} tail={` ${quote.pax}명`} sub={quote.days.length > 1 ? `${quote.days.length}일, 전체 ${won(quote.totalKRW)}` : `하루, 전체 ${won(quote.totalKRW)}`} todo={now === 'send' || now === 'field'} {...rowOf(quote)} onOpen={() => setOpened(quote.id)} />} />}
        <div className="cs-acts pb-3"><GoButton disabled={state !== 'live'} onClick={() => setMaking(true)}>견적 만들기</GoButton></div>
      </main>
      {making && <MakeQuote today={today} seed={seed} onAct={act} onClose={close} onMade={(id) => { close(); setTab('send'); setOpened(id); }} />}
      {openReady && !making && <ReadySheet key={openReady.id} row={openReady} today={today} onAct={actReady} onRead={load} onSent={(id, later) => { setTab(id && !later ? 'wait' : 'send'); setOpened(null); }} onClose={() => setOpened(null)} />}
      {open && !making && <QuoteSheet key={open.id} quote={open} today={today} onAct={act} onRead={load} onClose={() => { setOpened(null); setTab(TAB_OF[open.status]); }} />}
    </div>
  );
}
