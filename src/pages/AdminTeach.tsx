import { useCallback, useEffect, useState } from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { ActStep, AllClear, PagedRows, ShortFacts, ShortNote, ShortRow, ShortTabs, ShortWarn } from '@/components/short/ShortParts';
import { Meanings, PrivacyTick, TeachFlow } from '@/components/short/TeachFlow';
import { useAuth } from '@/hooks/useAuth';
import { TEACH_SOURCES, isTeachList, readTeach, teach, teachTrouble, type Taught, type TeachList, type TeachQuestion } from '@/lib/botTeach';
import { isGoing } from '@/lib/jobs';
import { dayTime, useOpened } from '@/lib/openedRow';

type Tab = 'ask' | 'taught';
type Open = { kind: 'ask'; question: TeachQuestion } | { kind: 'type' } | { kind: 'try' } | { kind: 'fix'; taught: Taught } | null;
interface Tried { from: 'manual' | 'learned' | 'person'; reply: string; korean: string }
const FROM: Record<Tried['from'], string> = { manual: '매뉴얼로 답해요', learned: '가르쳐 주신 답이 나가요', person: '봇이 못 답해요. 태윤 님께 넘어가요' };
const when = (ms: number | null) => dayTime(ms).replace('\n', ' ');

/** 지어낸 질문으로 봇의 답을 미리 본다. 손님께 가지 않고 남지도 않는다. */
function TryIt({ token, onClose }: { token: () => Promise<string>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [confirmed, setConfirmed] = useState('');
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  const [tried, setTried] = useState<Tried | null>(null);
  const go = async () => {
    if (!text.trim() || confirmed !== text || busy) return;
    setBusy(true); setTrouble(''); setTried(null);
    const did = await teach(token, { action: 'try', question: text, confirmed: { question: confirmed } });
    setBusy(false);
    const prepared = (did.json?.data as { prepared?: { question: string } } | undefined)?.prepared;
    if (prepared) {
      setText(prepared.question); setConfirmed(''); setTrouble('AI에 보낼 질문이 바뀌었어요. 다시 확인해 주세요.');
      return;
    }
    if (did.ok && did.json?.data) setTried(did.json.data as Tried); else setTrouble(teachTrouble(did));
  };
  return (
    <>
      <h2 className="cg-sheet-title">봇에게 물어보기</h2>
      <p className="cg-why mt-1">손님께는 아무것도 가지 않아요. 어느 나라 말로 적어도 돼요.</p>
      <div className="cs-paper">
        <label className="cs-tag block">AI에 보낼 질문<textarea rows={2} maxLength={1000} className="cs-field-paper" placeholder="예) Is there an umbrella in the car?" value={text} disabled={busy} onChange={(event) => { setText(event.target.value); setConfirmed(''); setTried(null); setTrouble(''); }} /></label>
        {tried && <div role="status"><hr /><p className="cs-tag">{FROM[tried.from]}</p><p className="cs-say whitespace-pre-wrap">{tried.korean || tried.reply}</p>{tried.korean && tried.reply !== tried.korean && <details className="ct-original"><summary>손님이 받을 글</summary><p>{tried.reply}</p></details>}</div>}
      </div>
      {trouble && <div role="alert" className="cs-warns"><p>{trouble}</p></div>}
      <PrivacyTick checked={Boolean(confirmed)} disabled={busy || !text.trim()} onCheck={checked => setConfirmed(checked ? text : '')} />
      <div className="cs-acts"><button type="button" className="cg-button" disabled={busy} onClick={onClose}>닫기</button><GoButton className="flex-[1.7]" busy={busy} busyText="봇이 생각하는 중" disabled={!text.trim() || confirmed !== text} onClick={() => { void go(); }}>물어보기</GoButton></div>
    </>
  );
}

/** 배운 답 한 장: 켜고 끄기, 고치기, 지우기. */
function TaughtSheet({ item, token, stamp, onChanged, onFix, onClose, onCheck }: { item: Taught; token: () => Promise<string>; stamp: { text: string; tone: 'done' | 'back' } | null; onChanged: (next: Taught | null, text: string) => void; onFix: () => void; onClose: () => void; onCheck: () => Promise<boolean> }) {
  const [step, setStep] = useState<'read' | 'delete' | 'log'>('read');
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  const flip = async () => {
    setBusy(true); setTrouble('');
    const did = await teach(token, { action: 'switch', id: item.id, revision: item.revision, on: !item.on });
    setBusy(false);
    if (did.ok) onChanged((did.json?.data as { taught: Taught }).taught, item.on ? '껐어요' : '켰어요'); else setTrouble(teachTrouble(did));
  };
  if (step === 'delete' && !stamp) {
    return <ActStep job={`teach:${item.id}`} onCheck={onCheck} hold ask="이 답을 지울까요?" why={item.ask} warns={['지우면 되돌릴 수 없어요. 잠시 안 쓰시려면 끄기만 하셔도 돼요.']} label="꾹 눌러 지우기" busyText="지우는 중" onBack={() => setStep('read')}
      onDo={async () => { const did = await teach(token, { action: 'delete', id: item.id, revision: item.revision }); if (did.ok) onChanged(null, '지웠어요'); return did; }} />;
  }
  if (step === 'log') {
    return (
      <>
        <h2 className="cg-sheet-title">가르친 기록</h2>
        <ul className="ct-log mt-3">{[...item.log].reverse().map((line, i) => <li key={i}><b>{when(line.atMs)}</b> {line.what}</li>)}</ul>
        <button type="button" className="cg-button mt-3 w-full" onClick={() => setStep('read')}>뒤로</button>
      </>
    );
  }
  return (
    <>
      <h2 className="cg-sheet-title">{item.kind === 'manual' ? '매뉴얼을 고쳐 달라고 남긴 답' : item.on ? '봇이 쓰는 답' : '꺼 둔 답'}</h2>
      <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
        <p className="cs-tag">이렇게 물으면</p><p className="ct-ask">{item.ask}</p><hr />
        <p className="cs-tag">봇의 답</p><p className="cs-say">{item.answer.ko}</p>
        <Meanings item={item} />
        {stamp && <Stamp text={stamp.text} tone={stamp.tone} />}
      </div>
      <div className="mt-2"><ShortFacts rows={[['가르친 사람', `${item.mine ? '나' : '다른 관리자'}, ${when(item.taughtAtMs)}`], ['손님께 답한 횟수', item.kind === 'manual' ? '봇은 쓰지 않아요' : item.used ? `${item.used}번, 마지막 ${when(item.lastUsedAtMs)}` : '아직 없어요']]} /></div>
      {trouble && <div role="alert" className="cs-warns"><p>{trouble}</p></div>}
      {!stamp && (
        <>
          <div className="cs-acts">
            {item.kind === 'answer' && <button type="button" className="cg-button" disabled={busy} onClick={() => { void flip(); }}>{busy ? '바꾸는 중' : item.on ? '끄기' : '켜기'}</button>}
            {item.kind === 'answer' && <button type="button" className="cg-button is-filled" disabled={busy} onClick={onFix}>고치기</button>}
          </div>
          <div className="cs-acts"><button type="button" className="cg-button" disabled={busy} onClick={() => setStep('log')}>기록</button><button type="button" className="cg-button is-minor" disabled={busy} onClick={() => setStep('delete')}>지우기</button><button type="button" className="cg-button" disabled={busy} onClick={onClose}>닫기</button></div>
        </>
      )}
    </>
  );
}

/** 봇 가르치기 (운영자 2026-12-29 "응대 학습은 무조건있어야해"): 봇이 못 답한 질문에 답을 가르치고, 배운 답을 켜고 끄고 고친다. */
export default function AdminTeach() {
  const { user } = useAuth();
  const [data, setData] = useState<TeachList | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState(0);
  const [tab, setTab] = useState<Tab>('ask');
  const [open, setOpen] = useState<Open>(null);
  const picked = useOpened<Taught>((item) => item.id);
  const token = useCallback(async () => (user ? user.getIdToken() : ''), [user]);
  const read = useCallback(async () => {
    const next = await readTeach<TeachList>(token);
    const ok = isTeachList(next);
    if (ok) setData(next);
    setFailed(!ok); setLoading(false);
    return ok;
  }, [token]);
  useEffect(() => { if (!user) return; const timer = window.setTimeout(() => { void read(); }, 0); return () => window.clearTimeout(timer); }, [user, read, run]);
  const again = () => { setLoading(true); setRun((n) => n + 1); };

  const put = (saved: Taught | null, id: string) => setData((now) => now && { ...now, taught: saved ? [saved, ...now.taught.filter((item) => item.id !== saved.id)] : now.taught.filter((item) => item.id !== id) });
  const learned = (saved: Taught, key = '') => { put(saved, saved.id); if (key) setData((now) => now && { ...now, questions: now.questions.filter((item) => item.key !== key) }); setOpen(null); setTab('taught'); again(); };
  const skip = async (question: TeachQuestion) => {
    const did = await teach(token, { action: 'skip', key: question.key });
    if (did.ok) { setData((now) => now && { ...now, questions: now.questions.filter((item) => item.key !== question.key) }); setOpen(null); }
    return did.ok;
  };
  const waiting = loading ? '서버에 확인하는 중이에요.' : failed ? '못 읽었어요. 없다는 뜻이 아니에요.' : null;
  const look = (item: Taught | null) => { if (picked.open && isGoing(`teach:${picked.open.id}`)) return; picked.show(item); };

  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="봇 가르치기" onRefresh={again} refreshing={loading} />
      <main className="cs-main">
        <ShortTabs<Tab> label="봇 가르치기 갈래" value={tab} onChange={setTab} tabs={[{ key: 'ask', label: '못 답한 질문', count: data ? data.questions.length : null }, { key: 'taught', label: '배운 답', count: data ? data.taught.length : null }]} />
        {failed && <ShortWarn onRetry={again}>{data ? '새로 못 읽어 앞서 읽은 목록이에요.' : '못 읽었어요. 없다는 뜻이 아니에요.'}</ShortWarn>}
        {data && !data.enabled && <ShortWarn>아직 꺼져 있어요. 미리 가르쳐 두면 켠 뒤부터 답해요.</ShortWarn>}
        {tab === 'ask' ? (
          <PagedRows key="ask" label="못 답한 질문" items={data ? data.questions : []} rowHeight={88} grow={104} keyOf={(item) => item.key} empty={waiting && !data ? waiting : <AllClear>{data?.more ? '최근 글에는 못 답한 질문이 없어요.' : '못 답한 질문이 없어요.'}</AllClear>}
            render={(item) => <ShortRow todo={Boolean(item.reply) && !item.closed} when={dayTime(item.createdAtMs)} title={item.question.replace(/\s+/g, ' ')} sub={item.closed || (item.reply ? `내 답: ${item.reply.replace(/\s+/g, ' ')}` : item.partly ? '일부만 답했어요' : '아직 답이 없어요')} word={item.closed ? '안 배워요' : item.reply ? undefined : TEACH_SOURCES[item.source]} tone="quiet" onOpen={() => setOpen({ kind: 'ask', question: item })} />} />
        ) : (
          <PagedRows key="taught" label="배운 답" items={data ? data.taught : []} rowHeight={74} keyOf={(item) => item.id} empty={waiting && !data ? waiting : '아직 배운 답이 없어요. 아래 단추로 하나 가르쳐 보세요.'}
            render={(item) => <ShortRow title={item.ask} sub={item.answer.ko} value={item.kind === 'manual' ? undefined : `${item.used}번`} word={item.kind === 'manual' ? '매뉴얼 고칠 것' : item.on ? '켜짐' : '꺼 둠'} tone={item.kind === 'manual' ? 'warn' : item.on ? 'good' : 'quiet'} onOpen={() => look(item)} />} />
        )}
        <div className="ct-foot">
          <button type="button" className="cg-button" onClick={() => setOpen({ kind: 'try' })}>봇에게 물어보기</button>
          <button type="button" className="cg-button is-filled" onClick={() => setOpen({ kind: 'type' })}>직접 가르치기</button>
        </div>
        <div className="cs-bar border-t border-white/[0.09]"><ShortNote title="봇 가르치기" label="봇은 이런 차례로 답해요"><p>1. 정해 둔 답과 매뉴얼로 답해요.<br />2. 거기에 없으면 가르쳐 주신 답에서 찾아요.<br />3. 그래도 없으면 태윤 님께 넘겨요.</p><p>봇은 말을 짓지 않아요. 확인하신 글이 그대로 나가요.</p><p>취소와 환불, 사고, 보험, 건강 이야기와 우리 가격은 가르칠 수 없어요. 늘 정해 둔 답이 먼저예요.</p><p>손님 이름, 연락처, 날짜는 남지 않아요. 손님의 글이 지워지면 못 답한 질문에서도 사라져요.</p>{data?.more && <p>최근 질문만 보여요. 더 오래된 글은 빠져 있을 수 있어요.</p>}</ShortNote></div>
      </main>
      {open?.kind === 'ask' && (
        <Sheet key={open.question.key} title={open.question.question} onClose={() => setOpen(null)}>
          {open.question.closed ? (
            <><h2 className="cg-sheet-title">이 이야기는 배우지 않아요</h2><div className="cs-paper"><p className="cs-tag">손님이 물은 것</p><p className="ct-ask">{open.question.question}</p></div><div className="cs-warns"><p>{open.question.closed}.</p></div><div className="cs-acts"><button type="button" className="cg-button" onClick={() => setOpen(null)}>닫기</button><button type="button" className="cg-button is-filled" onClick={() => { void skip(open.question); }}>목록에서 빼기</button></div></>
          ) : <TeachFlow token={token} question={open.question} enabled={Boolean(data?.enabled)} onDone={(saved) => learned(saved, open.question.key)} onSkip={() => skip(open.question)} onClose={() => setOpen(null)} />}
        </Sheet>
      )}
      {open?.kind === 'type' && <Sheet title="직접 가르치기" onClose={() => setOpen(null)}><TeachFlow token={token} enabled={Boolean(data?.enabled)} onDone={(saved) => learned(saved)} onClose={() => setOpen(null)} /></Sheet>}
      {open?.kind === 'try' && <Sheet title="봇에게 물어보기" onClose={() => setOpen(null)}><TryIt token={token} onClose={() => setOpen(null)} /></Sheet>}
      {open?.kind === 'fix' && <Sheet key={`fix-${open.taught.id}`} title="배운 답 고치기" onClose={() => setOpen(null)}><TeachFlow token={token} taught={open.taught} enabled={Boolean(data?.enabled)} onDone={(saved) => learned(saved)} onClose={() => setOpen(null)} /></Sheet>}
      {picked.open && (
        <Sheet key={picked.open.id} title={picked.open.ask} onClose={() => look(null)}>
          <TaughtSheet item={picked.open} token={token} stamp={picked.stamp} onCheck={read} onClose={() => look(null)} onFix={() => { const item = picked.open; look(null); if (item) setOpen({ kind: 'fix', taught: item }); }}
            onChanged={(next, text) => { const item = picked.open; if (!item) return; put(next, item.id); picked.done(next || item, text, next ? 'done' : 'back'); }} />
        </Sheet>
      )}
    </div>
  );
}
