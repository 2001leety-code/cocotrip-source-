import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DecisionItem, TodoGroup } from '@/pages/AdminDecisions';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { ReadSheet, Sheet } from '@/components/glance/Sheet';
import { dayTime, useOpened } from '@/lib/openedRow';
import { ActStep, AllClear, PagedRows, ShortNote, ShortRow, ShortTabs, ShortWarn } from '@/components/short/ShortParts';
import type { Did } from '@/lib/didIt';
import { isGoing } from '@/lib/jobs';

type Tab = 'ask' | 'todo' | 'draft';

/** 결정할 일 짧게 보기: 승인할 것은 종이로, 챙길 일과 저절로 쌓이는 맛집 글은 옆 갈래. */
export function ShortDecisions({ items, drafts, words, loading, error, onReload, onCheck, todos, onDecide }: {
  /** null = 아직 못 읽음 */ items: DecisionItem[] | null; drafts: DecisionItem[]; words: Record<string, string>; loading: boolean; error: string | null; onReload: () => void; onCheck: () => Promise<boolean>;
  todos: { groups: TodoGroup[] | null; problem: string | null; busy: boolean }; onDecide: (item: DecisionItem, action: 'approve' | 'reject') => Promise<Did>;
}) {
  const [tab, setTab] = useState<Tab>('ask');
  const { open, show, done, stamp } = useOpened<DecisionItem>((item) => item.id);
  const [step, setStep] = useState<'approve' | 'reject' | null>(null);
  const [groupKey, setGroupKey] = useState<string | null>(null);
  const group = groupKey && todos.groups ? todos.groups.find((item) => item.key === groupKey) : undefined;
  const job = open ? `decision:${open.id}` : '';
  const look = (item: DecisionItem | null) => { if (isGoing(job)) return; setStep(null); show(item); };
  const gone = open !== null && !stamp && !loading && !error && items !== null && ![...items, ...drafts].some((item) => item.id === open.id);
  const kind = (item: DecisionItem) => (words[item.type] ? words[item.type] : item.type);
  const todoCount = todos.groups && !todos.problem && !todos.busy ? todos.groups.reduce((all, item) => all + item.count, 0) : null;
  const waiting = items === null ? (error ? '못 읽었어요.' : '서버에 확인하는 중이에요.') : null;
  const act = async (item: DecisionItem, action: 'approve' | 'reject') => {
    const did = await onDecide(item, action);
    if (did.ok) done(item, action === 'approve' ? '승인' : '거절', action === 'approve' ? 'done' : 'back');
    return did;
  };
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="결정할 일" onRefresh={onReload} refreshing={loading} />
      <main className="cs-main">
        <ShortTabs<Tab> label="결정할 일 갈래" value={tab} onChange={setTab} tabs={[{ key: 'ask', label: '승인할 일', count: items ? items.length : null }, { key: 'todo', label: '챙길 일', count: todoCount }, { key: 'draft', label: '맛집 글', count: items ? drafts.length : null }]} />
        {error && <ShortWarn onRetry={onReload}>{items ? '새로 못 읽어 앞서 읽은 목록이에요.' : '못 읽었어요. 기다리는 일이 없다는 뜻이 아니에요.'}</ShortWarn>}
        {todos.problem && tab === 'todo' && <ShortWarn>{todos.problem}</ShortWarn>}
        {tab === 'todo' ? (
          <PagedRows key="todo" label="챙길 일" items={todos.groups ? todos.groups.filter((item) => item.count > 0) : []} keyOf={(item) => item.key} empty={todos.problem ? '다 읽지는 못했어요.' : todos.busy ? '서버에 확인하는 중이에요.' : todos.groups ? <AllClear>챙길 일이 없어요.</AllClear> : '서버에 확인하는 중이에요.'}
            render={(item) => <ShortRow title={item.label} sub={todos.busy ? '' : item.lines[0]} value={todos.busy ? '확인 중' : `${item.count}건`} onOpen={() => setGroupKey(item.key)} />} />
        ) : (
          <PagedRows key={tab} label={tab === 'ask' ? '승인할 일' : '맛집 글'} items={tab === 'ask' ? (items ? items : []) : drafts} rowHeight={tab === 'ask' ? 88 : 62} grow={tab === 'ask' ? 118 : 0} keyOf={(item) => item.id}
            empty={waiting || (error ? '새로 못 읽었어요. 없다는 뜻이 아니에요.' : tab === 'ask' ? <AllClear>기다리는 일이 없어요.</AllClear> : '쌓인 글이 없어요.')}
            render={(item) => <ShortRow todo={tab === 'ask'} when={dayTime(item.createdAtMs)} title={item.title} sub={item.summary} word={tab === 'ask' ? undefined : kind(item)} tone="quiet" onOpen={() => look(item)} />} />
        )}
        <div className="cs-bar border-t border-white/[0.09]"><ShortNote title="결정할 일" label="승인하면 어떻게 되나요"><p>여기서는 승인이나 거절만 적어요. 실제 일은 그다음에 따로 이어져요.</p><p>맛집 글은 매일 하나씩 저절로 쌓여요. 급한 일이 아니라 할 일로 세지 않아요.</p></ShortNote></div>
      </main>
      {open && (
        <Sheet key={open.id} title={open.title} onClose={() => look(null)}>
          {step && !stamp && !gone ? (
            <ActStep job={job} onCheck={onCheck} hold={step === 'reject'} ask={step === 'approve' ? '승인할까요?' : '거절할까요?'} why={open.title} warns={[step === 'approve' ? '승인으로 적으면 이어지는 일이 따로 진행돼요. 목록에서는 사라져요.' : '거절로 적고 목록에서 사라져요. 여기서 다시 꺼낼 수는 없어요.']} label={step === 'approve' ? '네, 승인' : '꾹 눌러 거절'} busyText="적는 중" onBack={() => setStep(null)} onDo={() => act(open, step)} />
          ) : (
            <>
              <h2 className="cg-sheet-title">{kind(open)}</h2>
              <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
                <p className="cs-say">{open.title}</p>
                {open.summary && <p className="mt-1 text-[15px] leading-6">{open.summary}</p>}
                {open.detail && <><hr /><p className="whitespace-pre-wrap break-words text-[15px] leading-6">{open.detail}</p></>}
                {stamp && <Stamp text={stamp.text} tone={stamp.tone} />}
              </div>
              {gone && <div role="status" className="cs-warns"><p>다시 읽어 보니 이미 정리된 일이에요. 여기서 더 하실 것은 없어요.</p></div>}
              {!stamp && !gone && (
                <div className="cs-acts">
                  <button type="button" className="cg-button is-minor" onClick={() => setStep('reject')}>거절</button>
                  {open.link && <Link to={open.link} className="cg-button">보러 가기</Link>}
                  <GoButton className="flex-[1.5]" onClick={() => setStep('approve')}>승인</GoButton>
                </div>
              )}
              <button type="button" className="cg-button mt-3 w-full" onClick={() => look(null)}>닫기</button>
            </>
          )}
        </Sheet>
      )}
      {group && <ReadSheet title={todos.busy || todos.problem ? group.label : `${group.label} ${group.count}건`} onClose={() => setGroupKey(null)}>{!todos.busy && todos.problem && <div role="alert" className="cs-warns"><p>새로 못 읽은 것이 있어요. 아래는 앞서 읽은 것일 수 있어요.</p></div>}{todos.busy ? <p role="status" className="cs-read">새로 읽는 중이에요.</p> : group.count === 0 && !todos.problem && <p className="cs-read">이제 남은 것이 없어요.</p>}{!todos.busy && group.count > 0 && <ul className="cs-read">{group.lines.map((line, i) => <li key={i} className="break-words">{line}</li>)}</ul>}</ReadSheet>}
    </div>
  );
}
