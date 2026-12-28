import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { PlainDecision, TodoGroup } from '@/pages/AdminDecisions';
import { todoLink, todoScreen } from '../../../api/_shared/decision-card.js';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { ReadSheet, Sheet } from '@/components/glance/Sheet';
import { dayTime, useOpened } from '@/lib/openedRow';
import { ActStep, AllClear, PagedRows, ShortNote, ShortRow, ShortTabs, ShortWarn } from '@/components/short/ShortParts';
import type { Did } from '@/lib/didIt';
import { isGoing } from '@/lib/jobs';

type Tab = 'ask' | 'todo' | 'draft';

/**
 * 결정할 일 짧게 보기: 사이트가 찾아서 알린 것은 종이로, 챙길 일과 저절로 쌓이는 맛집 글은 옆 갈래.
 * 이 화면이 하는 일은 목록에서 빼는 것뿐이라 단추도 '확인했어요' 하나다. '보러 가기'는 정말 갈 화면이 있을 때만 둔다.
 */
export function ShortDecisions({ items, drafts, words, loading, error, onReload, onCheck, todos, onDecide }: {
  /** null = 아직 못 읽음 */ items: PlainDecision[] | null; drafts: PlainDecision[]; words: Record<string, string>; loading: boolean; error: string | null; onReload: () => void; onCheck: () => Promise<boolean>;
  todos: { groups: TodoGroup[] | null; problem: string | null; busy: boolean }; onDecide: (item: PlainDecision) => Promise<Did>;
}) {
  const [tab, setTab] = useState<Tab>('ask');
  const { open, show, done, stamp } = useOpened<PlainDecision>((item) => item.id);
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | ''>('');
  const [groupKey, setGroupKey] = useState<string | null>(null);
  const group = groupKey && todos.groups ? todos.groups.find((item) => item.key === groupKey) : undefined;
  const job = open ? `decision:${open.id}` : '';
  const look = (item: PlainDecision | null) => { if (isGoing(job)) return; setAsking(false); setCopied(''); show(item); };
  const gone = open !== null && !stamp && !loading && !error && items !== null && ![...items, ...drafts].some((item) => item.id === open.id);
  const kind = (item: PlainDecision) => (words[item.type] ? words[item.type] : item.type);
  const todoCount = todos.groups && !todos.problem && !todos.busy ? todos.groups.reduce((all, item) => all + item.count, 0) : null;
  const waiting = items === null ? (error ? '못 읽었어요.' : '서버에 확인하는 중이에요.') : null;
  const act = async (item: PlainDecision) => {
    const did = await onDecide(item);
    if (did.ok) done(item, '확인함');
    return did;
  };
  const copy = (text: string) => { void Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => setCopied('yes'), () => setCopied('no')); };
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="결정할 일" onRefresh={onReload} refreshing={loading} />
      <main className="cs-main">
        <ShortTabs<Tab> label="결정할 일 갈래" value={tab} onChange={setTab} tabs={[{ key: 'ask', label: '확인할 일', count: items ? items.length : null }, { key: 'todo', label: '챙길 일', count: todoCount }, { key: 'draft', label: '맛집 글', count: items ? drafts.length : null }]} />
        {error && <ShortWarn onRetry={onReload}>{items ? '새로 못 읽어 앞서 읽은 목록이에요.' : '못 읽었어요. 기다리는 일이 없다는 뜻이 아니에요.'}</ShortWarn>}
        {todos.problem && tab === 'todo' && <ShortWarn>{todos.problem}</ShortWarn>}
        {tab === 'todo' ? (
          <PagedRows key="todo" label="챙길 일" items={todos.groups ? todos.groups.filter((item) => item.count > 0) : []} keyOf={(item) => item.key} empty={todos.problem ? '다 읽지는 못했어요.' : todos.busy ? '서버에 확인하는 중이에요.' : todos.groups ? <AllClear>챙길 일이 없어요.</AllClear> : '서버에 확인하는 중이에요.'}
            render={(item) => <ShortRow title={item.label} sub={todos.busy ? '' : item.lines[0]} value={todos.busy ? '확인 중' : `${item.count}건`} onOpen={() => setGroupKey(item.key)} />} />
        ) : (
          <PagedRows key={tab} label={tab === 'ask' ? '확인할 일' : '맛집 글'} items={tab === 'ask' ? (items ? items : []) : drafts} rowHeight={tab === 'ask' ? 88 : 62} grow={tab === 'ask' ? 118 : 0} keyOf={(item) => item.id}
            empty={waiting || (error ? '새로 못 읽었어요. 없다는 뜻이 아니에요.' : tab === 'ask' ? <AllClear>확인할 일이 없어요.</AllClear> : '쌓인 글이 없어요.')}
            render={(item) => <ShortRow todo={tab === 'ask'} when={dayTime(item.createdAtMs)} title={item.title} sub={item.summary} word={tab === 'ask' ? (item.calm ? '요즘 안 남' : undefined) : kind(item)} tone="quiet" onOpen={() => look(item)} />} />
        )}
        <div className="cs-bar border-t border-white/[0.09]"><ShortNote title="결정할 일" label="확인하면 어떻게 되나요"><p>[확인했어요]를 누르면 이 목록에서만 빠져요. 예약, 돈, 손님께 가는 글은 하나도 바뀌지 않아요.</p><p>고칠 것이 있으면 [보러 가기]로 그 화면에 가서 고쳐요. 갈 화면이 없는 것은 무슨 일인지 카드에 적어 두었어요.</p><p>맛집 글은 매일 하나씩 저절로 쌓여요. 인스타에 저절로 올라가지는 않아요.</p></ShortNote></div>
      </main>
      {open && (
        <Sheet key={open.id} title={open.title} onClose={() => look(null)}>
          {asking && !stamp && !gone ? (
            <ActStep job={job} onCheck={onCheck} ask="목록에서 뺄까요?" why={open.title} warns={['여기서 다시 꺼낼 수는 없어요. 예약, 돈, 손님께 가는 글은 바뀌지 않아요.']} label="네, 뺄게요" busyText="빼는 중" onBack={() => setAsking(false)} onDo={() => act(open)} />
          ) : (
            <>
              <h2 className="cg-sheet-title">{kind(open)}</h2>
              <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
                <p className="cs-say">{open.title}</p>
                {open.summary && <p className="mt-1 text-[15px] leading-6">{open.summary}</p>}
                {open.says.map((line) => <p key={line} className="mt-2 text-[15px] leading-6">{line}</p>)}
                {open.detail && <><hr /><p className="whitespace-pre-wrap break-words text-[15px] leading-6">{open.detail}</p></>}
                {stamp && <Stamp text={stamp.text} tone={stamp.tone} />}
              </div>
              {gone && <div role="status" className="cs-warns"><p>다시 읽어 보니 이미 정리된 일이에요. 여기서 더 하실 것은 없어요.</p></div>}
              {!stamp && !gone && (
                <div className="cs-acts">
                  {open.detail && <button type="button" className="cg-button" onClick={() => copy(open.detail || '')}>{copied === 'yes' ? '복사했어요' : '글 복사하기'}</button>}
                  {open.link
                    ? <><button type="button" className="cg-button" onClick={() => setAsking(true)}>확인했어요</button><Link to={open.link} className="cg-button is-filled flex-[1.5]">보러 가기</Link></>
                    : <GoButton className="flex-[1.5]" onClick={() => setAsking(true)}>확인했어요</GoButton>}
                </div>
              )}
              {copied === 'no' && <p role="alert" className="cs-warns">복사하지 못했어요. 위 글을 길게 눌러 복사해 주세요.</p>}
              <button type="button" className="cg-button mt-3 w-full" onClick={() => look(null)}>닫기</button>
            </>
          )}
        </Sheet>
      )}
      {group && <ReadSheet title={todos.busy || todos.problem ? group.label : `${group.label} ${group.count}건`} onClose={() => setGroupKey(null)}>{!todos.busy && todos.problem && <div role="alert" className="cs-warns"><p>새로 못 읽은 것이 있어요. 아래는 앞서 읽은 것일 수 있어요.</p></div>}{todos.busy ? <p role="status" className="cs-read">새로 읽는 중이에요.</p> : group.count === 0 && !todos.problem && <p className="cs-read">이제 남은 것이 없어요.</p>}{!todos.busy && group.count > 0 && <ul className="cs-read">{group.lines.map((line, i) => { const to = todoLink(group, i); return <li key={i} className={to ? 'flex items-center justify-between gap-3 py-1' : 'break-words'}>{to ? <><span className="min-w-0 break-words">{line}</span><Link to={to} aria-label={`${line} 보러 가기`} className="cg-button shrink-0">보러 가기</Link></> : line}</li>; })}</ul>}{!todos.busy && group.key === 'plan_complaints' && group.lines.some((_, i) => !todoLink(group, i)) && <p className="cs-read mt-2">단추가 없는 줄은 플랜 번호를 못 읽은 신고예요.</p>}{todoScreen(group) && <Link to={todoScreen(group)} className="cg-button is-filled mt-3 w-full">{group.key === 'plan_complaints' ? '플랜 직접 찾기' : '보러 가기'}</Link>}</ReadSheet>}
    </div>
  );
}
