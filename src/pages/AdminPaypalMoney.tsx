/** PayPal로 들어온 돈 (/admin/paypal, 2026-12-29): 날짜, 이름, 금액, 수수료. 읽기만 한다(api/admin-paypal-money.js). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ReadSheet } from '@/components/glance/Sheet';
import { AllClear, PagedRows, ShortFacts, ShortLead, ShortRow, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { useAuth } from '@/hooks/useAuth';

interface Row { id: string; atMs: number; name: string; currency: string; cents: number; feeCents: number; status: 'in' | 'back' | 'wait' | 'refused' | 'reversed' }
interface Total { currency: string; inCents: number; feeCents: number; backCents: number; count: number }
interface Money { test: boolean; oldest: boolean; more: boolean; fromMs: number; toMs: number; refreshedAtMs: number | null; rows: Row[]; totals: Total[] }
type State = 'reading' | 'live' | 'failed' | 'off';

const WORD: Record<Row['status'], [string, ShortTone]> = { in: ['들어옴', 'good'], back: ['돌려준 돈', 'quiet'], wait: ['PayPal이 확인 중', 'warn'], refused: ['거절됨', 'bad'], reversed: ['돌려준 결제', 'quiet'] };
const cash = (cents: number, currency: string) => `${cents < 0 ? '-' : ''}${currency === 'USD' ? '$' : `${currency} `}${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const kst = (ms: number) => new Date(ms + 9 * 3_600_000);
const dayOf = (ms: number) => `${kst(ms).getUTCMonth() + 1}/${kst(ms).getUTCDate()}`;
const timeOf = (ms: number) => `${kst(ms).getUTCMonth() + 1}월 ${kst(ms).getUTCDate()}일 ${String(kst(ms).getUTCHours()).padStart(2, '0')}:${String(kst(ms).getUTCMinutes()).padStart(2, '0')}`;

export default function AdminPaypalMoney() {
  const { user } = useAuth();
  const [back, setBack] = useState(0);
  const [money, setMoney] = useState<Money | null>(null);
  const [state, setState] = useState<State>('reading');
  const [say, setSay] = useState('');
  const [opened, setOpened] = useState<Row | null>(null);
  const turn = useRef(0);

  const load = useCallback(async (which: number) => {
    if (!user) return;
    const mine = ++turn.current;
    try {
      const res = await fetch(`/api/admin-paypal-money?back=${which}`, { cache: 'no-store', headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
      const json = await res.json() as Partial<Money> & { ok?: boolean; enabled?: boolean; error?: string };
      if (mine !== turn.current) return;
      if (!res.ok || json.ok !== true) { setSay(json.error ? json.error : ''); setState('failed'); return; }
      if (json.enabled !== true) { setState('off'); return; }
      setMoney(json as Money);
      setState('live');
    } catch { if (mine === turn.current) { setSay(''); setState('failed'); } }
  }, [user]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- 처음 열 때 서버에서 읽는다
  useEffect(() => { void load(0); }, [load]);
  const move = (which: number) => { setBack(which); setMoney(null); setState('reading'); void load(which); };

  if (state === 'off') {
    return (
      <div className="cs min-h-screen text-slate-100">
        <AdminPageHeader title="PayPal로 들어온 돈" />
        <main className="cs-main"><div className="cs-empty">아직 켜지 않은 기능이에요.</div></main>
      </div>
    );
  }
  const main = money && money.totals.length ? money.totals[0] : null;
  const others = money ? money.totals.slice(1).map((total) => cash(total.inCents, total.currency)).join(', ') : '';
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="PayPal로 들어온 돈" onRefresh={() => { setState('reading'); void load(back); }} />
      <main className="cs-main">
        {state === 'failed' && <ShortWarn onRetry={() => { setState('reading'); void load(back); }}>{say ? say : 'PayPal에서 읽지 못했어요. 없다는 뜻이 아니에요.'}</ShortWarn>}
        {money && money.test && <p className="cs-say">시험용 PayPal이에요. 진짜 돈이 아니에요.</p>}
        {main && <ShortLead key={`${back}:${main.currency}`} value={main.inCents} format={(value) => cash(Math.round(value), main.currency)} note={`${main.count}건, 수수료 ${cash(main.feeCents, main.currency)}`} />}
        {main && (main.backCents > 0 || others) && <p className="cs-say">{[main.backCents > 0 ? `돌려준 돈 ${cash(main.backCents, main.currency)}` : '', others ? `다른 통화 ${others}` : ''].filter(Boolean).join(', ')}</p>}
        <PagedRows key={back} label="PayPal로 들어온 돈" items={money ? money.rows : []} grow={90} keyOf={(row) => row.id}
          empty={state === 'live' ? <AllClear>이 30일에는 들어온 돈이 없어요.</AllClear> : state === 'failed' ? '못 읽었어요.' : 'PayPal에 물어보는 중이에요.'}
          render={(row) => <ShortRow when={dayOf(row.atMs)} title={row.name ? row.name : '이름 없음'} sub={row.feeCents ? `수수료 ${cash(row.feeCents, row.currency)}` : '수수료 없음'} value={cash(row.cents, row.currency)} word={WORD[row.status][0]} tone={WORD[row.status][1]} onOpen={() => setOpened(row)} />} />
        <p className="cs-say">{money && money.more ? '너무 많아서 앞의 1,000건만 보여요.' : '방금 낸 돈은 길면 3시간 뒤에 보여요.'}</p>
        <div className="cs-acts pb-3">
          <button type="button" className="cg-button" disabled={state === 'reading' || (money !== null && money.oldest)} onClick={() => move(back + 1)}>이전 30일</button>
          <button type="button" className="cg-button" disabled={state === 'reading' || back === 0} onClick={() => move(back - 1)}>다음 30일</button>
        </div>
      </main>
      {opened && (
        <ReadSheet title={opened.name ? opened.name : '이름 없음'} onClose={() => setOpened(null)}>
          <ShortFacts rows={[
            ['언제', timeOf(opened.atMs)], ['금액', cash(opened.cents, opened.currency)], ['PayPal 수수료', cash(opened.feeCents, opened.currency)],
            ['남는 돈', opened.status === 'in' ? cash(opened.cents - opened.feeCents, opened.currency) : ''], ['지금', WORD[opened.status][0]], ['거래 번호', opened.id],
          ]} />
        </ReadSheet>
      )}
    </div>
  );
}
