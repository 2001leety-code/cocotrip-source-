import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { PlanDetail, PlanSummary } from '@/pages/AdminPlans';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { DONE_MS } from '@/lib/openedRow';
import { ActStep, NotSure, PagedRows, ShortFacts, ShortRow } from '@/components/short/ShortParts';
import type { Did } from '@/lib/didIt';
import { isGoing, useJob } from '@/lib/jobs';

const PAID: Record<string, string> = { paid: '결제함', completed: '결제함', free: '무료', pending: '결제 전', refunded: '환불함' };
const paid = (status: string | null) => (status ? (PAID[status.toLowerCase()] ? PAID[status.toLowerCase()] : status) : '기록 없음');
const kst = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 9 * 3_600_000).toISOString() : '');
const day = (iso: string | null) => { const at = kst(iso); return at ? `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))}` : '때\n모름'; };
const nameOf = (plan: PlanSummary) => plan.title || (plan.days ? `${plan.days}일 플랜` : '제목 없는 플랜');
const MOST = 100;

/** AI 플랜 찾기: 칸 하나에 이메일이든 플랜 번호든 적는다. 수정 횟수와 지우기는 그 플랜의 창에서만. */
export function ShortPlans({ asked = '', onFind, onRead, onCredits, onDelete, reasons }: {
  /** 다른 화면(결정할 일)에서 찾아 달라고 한 번호나 이메일. 열자마자 찾는다 */ asked?: string;
  /** 이메일이면 목록, 번호면 그 플랜 하나 */ onFind: (words: string) => Promise<{ plans?: PlanSummary[]; plan?: PlanDetail; error?: string }>;
  onRead: (planId: string) => Promise<{ plan?: PlanDetail; error?: string }>;
  onCredits: (planId: string, change: number) => Promise<Did>; onDelete: (planId: string, noCopy: boolean) => Promise<Did & { note?: string }>; reasons: Record<string, string>;
}) {
  const [words, setWords] = useState(asked);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [found, setFound] = useState<PlanSummary[] | null>(null);
  const [plan, setPlan] = useState<PlanDetail | null>(null);
  const [step, setStep] = useState<'look' | 'credits' | 'delete'>('look');
  const [change, setChange] = useState(1);
  const [noCopy, setNoCopy] = useState(false);
  const [stamp, setStamp] = useState('');
  const [after, setAfter] = useState('');
  /** 번호로 찾았다. 그 하나만 본 것이라 비어도 "그 손님의 플랜이 없다"고 하지 않는다. */
  const [byId, setById] = useState(false);
  const timer = useRef(0);
  /** 읽기와 고치기의 차례. 가장 나중 것만 화면에 넣는다. */
  const turn = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  /** 됐는지 답을 못 받았으면 다시 읽기 전에는 같은 단추를 내지 않는다(횟수가 두 번 더해질 수 있다). */
  const job = plan ? `plan:${plan.planId}` : '';
  const unsure = useJob(job)?.state === 'unsure';
  const open = (next: PlanDetail | null) => { if (isGoing(job)) return; if (!next) { turn.current += 1; setBusy(false); } window.clearTimeout(timer.current); setStep('look'); setStamp(''); setChange(1); setNoCopy(false); setPlan(next); };
  const later = (then: () => void) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(then, DONE_MS); };
  /** 창과 목록의 숫자를 함께 바꾼다. */
  const put = (now: PlanDetail) => setFound((list) => (list ? list.map((item) => (item.planId === now.planId ? { ...item, ...now } : item)) : list));
  const find = async () => {
    if (busy || !words.trim()) return;
    setBusy(true); setProblem(''); setAfter(''); setFound(null); // 찾는 동안 앞 손님의 목록을 누르게 두지 않는다
    const got = await onFind(words.trim());
    setBusy(false);
    setById(!words.includes('@'));
    if (got.error) { setProblem(got.error); setFound(null); return; }
    if (got.plan) { setFound([got.plan]); open(got.plan); } else setFound(got.plans || []);
  };
  const first = useRef(find);
  useEffect(() => { if (asked) void first.current(); }, [asked]);
  const read = async (planId: string) => {
    const mine = turn.current += 1;
    setBusy(true); setProblem('');
    const got = await onRead(planId);
    if (mine !== turn.current) return false; // 그 뒤에 다시 읽었거나 고쳤다. 늦은 답은 옛 횟수다.
    setBusy(false);
    if (got.plan) { put(got.plan); open(got.plan); } else setProblem(got.error ? got.error : '플랜을 못 읽었어요.');
    return Boolean(got.plan);
  };
  const total = plan ? plan.revisionCredits + change : 0;
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="AI 플랜 찾기" />
      <main className="cs-main">
        <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); void find(); }}>
          <label className="cs-input min-w-0 flex-1">손님 이메일이나 플랜 번호<input value={words} autoComplete="off" autoCapitalize="none" placeholder="guest@example.com" onChange={(event) => setWords(event.target.value)} /></label>
          <GoButton type="submit" className="!flex-none px-5" disabled={!words.trim()} busy={busy && !plan} busyText="찾는 중">찾기</GoButton>
        </form>
        {problem && <div role="alert" className="cs-warns"><p>{problem}</p></div>}
        {after && <div role="status" className="cs-warns"><p>{after}</p></div>}
        <PagedRows label="찾은 플랜" items={found || []} keyOf={(item) => item.planId} empty={found ? (byId ? '이 손님의 다른 플랜은 이메일로 찾아 주세요.' : after ? '남은 플랜이 없어요.' : '그 손님의 플랜이 없어요. 이메일을 다시 봐 주세요.') : problem ? '' : <>찾으면 그 손님의 플랜이 여기 나와요.<br />남은 수정 횟수도 고칠 수 있어요.</>}
          render={(item) => <ShortRow when={day(item.createdAt)} title={nameOf(item)} sub={item.userEmail || item.planId} value={`${item.revisionCredits}번 남음`} word={item.complaintsCount ? `신고 ${item.complaintsCount}건` : paid(item.paymentStatus)} tone={item.complaintsCount ? 'bad' : 'quiet'} onOpen={() => { if (!busy) void read(item.planId); }} />} />
      </main>
      {plan && (
        <Sheet key={plan.planId} title={nameOf(plan)} onClose={() => open(null)}>
          {step === 'look' && (
            <>
              <h2 className="cg-sheet-title">{nameOf(plan)}</h2>
              <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
                <p className="cs-big">{plan.revisionCredits}번<small>더 고칠 수 있어요</small></p>
                <hr />
                <ShortFacts rows={[['손님', plan.userEmail], ['며칠', plan.days ? `${plan.days}일` : ''], ['결제', paid(plan.paymentStatus)], ['만든 때', kst(plan.createdAt).slice(0, 16).replace('T', ' ')], ['보는 기한', plan.viewUntil ? `${plan.viewUntil}까지` : '없음'], ['고치는 기한', plan.editUntil ? `${plan.editUntil}까지` : '없음'], ['플랜 번호', <a key="plan" href={`/my-plans/${plan.planId}`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">{plan.planId}</a>]]} />
                {plan.complaints.length > 0 && <><hr /><p className="cs-tag">손님이 알려 준 문제 {plan.complaints.length}건</p>{plan.complaints.map((item) => <p key={item.id} className="mt-1 break-words text-[15px] leading-6">{reasons[item.reason] || item.reason}{item.detail ? `: ${item.detail}` : ''}</p>)}</>}
                {stamp && <Stamp text={stamp} tone={stamp === '지움' ? 'back' : 'done'} />}
              </div>
              {unsure && !stamp && <NotSure job={job} onCheck={() => read(plan.planId)}>됐는지 답을 못 받았어요. 두 번 바뀌지 않게 잠가 뒀어요. 몇 번 남았는지 먼저 봐 주세요.</NotSure>}
              {!stamp && !unsure && <div className="cs-acts"><button type="button" className="cg-button is-minor" onClick={() => setStep('delete')}>플랜 지우기</button><GoButton className="flex-[1.5]" onClick={() => setStep('credits')}>수정 횟수 고치기</GoButton></div>}
              <button type="button" className="cg-button mt-3 w-full" onClick={() => open(null)}>닫기</button>
            </>
          )}
          {step === 'credits' && (
            <ActStep job={job} onCheck={() => read(plan.planId)} ask={`${plan.revisionCredits}번에서 ${total}번으로 바꿀까요?`} why={plan.userEmail || plan.planId} warns={['손님은 이 횟수만큼 돈을 더 내지 않고 플랜을 고칠 수 있어요.']} disabled={!change || Math.abs(change) > MOST} label={`${change > 0 ? '+' : ''}${change}번`} busyText="바꾸는 중" onBack={() => setStep('look')}
              onDo={async () => {
                turn.current += 1; setBusy(false); // 먼저 나간 읽기의 답은 옛 횟수다
                const did = await onCredits(plan.planId, change);
                if (did.ok) {
                  const now = typeof did.json?.revisionCredits === 'number' ? did.json.revisionCredits : total;
                  setPlan({ ...plan, revisionCredits: now });
                  put({ ...plan, revisionCredits: now });
                  setStep('look'); setChange(1); setStamp('고침');
                  later(() => setStamp(''));
                }
                return did;
              }}>
              <div className="cs-count"><button type="button" className="cg-button" aria-label="한 번 줄이기" onClick={() => setChange((n) => n - 1)}><Minus className="h-5 w-5" aria-hidden="true" /></button><output aria-live="polite">{change > 0 ? '+' : ''}{change}</output><button type="button" className="cg-button" aria-label="한 번 늘리기" onClick={() => setChange((n) => n + 1)}><Plus className="h-5 w-5" aria-hidden="true" /></button></div>
            </ActStep>
          )}
          {step === 'delete' && (
            <ActStep job={job} onCheck={() => read(plan.planId)} hold ask="이 플랜을 지울까요?" why={`${nameOf(plan)}, ${plan.userEmail || plan.planId}`} warns={['지우면 손님이 이 플랜을 바로 못 열어요.', noCopy ? '손님이 지워 달라고 하신 것이라 사본도 남기지 않아요. 되살릴 수 없어요.' : '되살릴 때 쓸 사본을 30일 동안 남겨 둬요.']} label={noCopy ? '꾹 눌러 사본 없이 지우기' : '꾹 눌러 지우기'} busyText="지우는 중" onBack={() => setStep('look')}
              onDo={async () => {
                turn.current += 1; setBusy(false);
                const did = await onDelete(plan.planId, noCopy);
                if (did.ok) {
                  setAfter(did.note || '');
                  setFound((list) => (list ? list.filter((item) => item.planId !== plan.planId) : list));
                  setStep('look'); setStamp('지움');
                  later(() => setPlan(null));
                }
                return did;
              }}>
              <label className="mt-3 flex min-h-[44px] items-center gap-3 text-[15px] font-semibold leading-6 text-slate-100"><input type="checkbox" className="h-5 w-5 shrink-0" checked={noCopy} onChange={(event) => setNoCopy(event.target.checked)} />손님이 지워 달라고 했어요 (사본도 안 남김)</label>
            </ActStep>
          )}
        </Sheet>
      )}
    </div>
  );
}
