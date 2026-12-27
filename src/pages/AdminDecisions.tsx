// /admin/decisions — 의사결정 큐 (자가운영 에이전시 P5). 운영자가 결정할 것만 카드로 (승인/거절).
import { useEffect, useState, useCallback } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { adminErrorText } from '@/lib/adminErrorText';
import { Link } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortDecisions } from '@/components/short/ShortDecisions';
import { surgeName } from '../../api/_shared/error-surge-names.js';
import { askServer, type Did } from '@/lib/didIt';
import { useShortView } from '@/lib/shortView';

export interface DecisionItem {
  id: string;
  type: string;
  title: string;
  summary: string;
  detail?: string;
  link: string;
  createdAtMs: number;
}

export interface TodoGroup {
  key: string;
  label: string;
  count: number;
  lines: string[];
}

const cardStyle = { background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)' };
const TYPE_LABEL: Record<string, string> = {
  content_publish: '글 올리기',
  cs_reply: '문의 답변',
  ops_alert: '운영 경보',
  'payment-audit': '결제 점검',
  'plan-stuck': '플랜이 안 만들어짐',
  'error-surge': '오류가 많아짐',
  transit: '교통 서비스',
  service: '서비스 갱신',
  ops: '운영',
  general: '일반',
};

/** 짧게 보기에서만: 코드용 오류 이름을 쉬운 말로. */
const plainSurge = (item: DecisionItem): DecisionItem => (item.type === 'error-surge' ? { ...item, title: surgeName(item.title), summary: `하루에 여러 번 났어요. ${/(\d+)회/.exec(item.summary)?.[1] ? `그날 ${/(\d+)회/.exec(item.summary)?.[1]}번` : ''}`.trim() } : item);

async function fetchDecisions(user: User): Promise<DecisionItem[]> {
  const idToken = await user.getIdToken();
  const res = await fetch('/api/admin-decisions', { headers: { Authorization: `Bearer ${idToken}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || '불러오기 실패');
  return json.items || [];
}

/** 챙길 일 — 예전에 텔레그램 To-do 로 따로 오던 목록. dryRun 이라 알림은 나가지 않는다. */
async function fetchTodo(user: User): Promise<{ groups: TodoGroup[]; missing: number }> {
  const idToken = await user.getIdToken();
  const res = await fetch('/api/cron-runner?job=operator-todo-reminder&dryRun=1', { headers: { Authorization: `Bearer ${idToken}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || '챙길 일을 불러오지 못했어요');
  return { groups: json.groups || [], missing: (json.collectionMissing || []).length };
}

/** 챙길 일. groups 가 null 이면 아직 못 읽은 것이다. */
function useTodo(user: User | null, readKey: number) {
  const [groups, setGroups] = useState<TodoGroup[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [readFor, setReadFor] = useState(-1);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetchTodo(user)
      .then((r) => {
        if (cancelled) return;
        setGroups(r.groups);
        setProblem(r.missing > 0 ? '일부 항목을 불러오지 못했어요. 0건이라는 뜻이 아니에요.' : null);
      })
      .catch((e) => { if (!cancelled) setProblem(adminErrorText(e, '챙길 일을 불러오지 못했어요.')); })
      .finally(() => { if (!cancelled) setReadFor(readKey); });
    return () => { cancelled = true; };
  }, [user, readKey]);

  return { groups, problem, /** 새로 읽는 중. 앞서 읽은 0건을 '없음'으로 보이지 않는다 */ busy: readFor !== readKey };
}

function TodoSection({ todos }: { todos: ReturnType<typeof useTodo> }) {
  const { problem } = todos;
  const groups = todos.groups || [];
  if (groups.length === 0 && !problem) return null;
  return (
    <section className="mb-6">
      <h2 className="text-[16px] font-bold text-white mb-2">챙길 일</h2>
      {problem && <p className="text-red-400 text-sm mb-2">{problem}</p>}
      <div className="space-y-2">
        {groups.map((g) => (
          <details key={g.key} className="rounded-2xl px-4 py-3" style={cardStyle}>
            <summary className="flex min-h-[44px] cursor-pointer items-center text-[15px] font-semibold text-white">{g.label} {g.count}건</summary>
            <ul className="mt-2 space-y-1">
              {g.lines.map((line, i) => (
                <li key={i} className="text-[12px] text-white/60 break-all">{line}</li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}

export default function AdminDecisions() {
  const { user } = useAuth();
  const short = useShortView();
  // 새로고침하면 승인할 일과 챙길 일을 함께 다시 읽는다.
  const [readKey, setReadKey] = useState(0);
  const todos = useTodo(user, readKey);
  const [items, setItems] = useState<DecisionItem[] | null>(null);
  const [loading, setLoading] = useState(!!user);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [previousUser, setPreviousUser] = useState(user);
  if (previousUser !== user) {
    setPreviousUser(user);
    if (user) {
      setLoading(true);
      setError(null);
    }
  }

  const reload = useCallback(async () => {
    if (!user) return false;
    setLoading(true); setError(null);
    setReadKey((n) => n + 1);
    try {
      const next = await fetchDecisions(user);
      setItems(next);
      return true;
    } catch (e) {
      setError(adminErrorText(e));
      return false;
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetchDecisions(user)
      .then((next) => { if (!cancelled) setItems(next); })
      .catch((err) => { if (!cancelled) setError(adminErrorText(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user]);

  const resolve = useCallback(async (id: string, action: 'approve' | 'reject', title: string) => {
    if (!user) return;
    // 누르면 목록에서 바로 사라지므로, 스크롤하다 스친 것으로 처리되지 않게 한 번 묻는다.
    if (!window.confirm(`"${title}"\n\n${action === 'approve' ? '승인' : '거절'}할까요?`)) return;
    setBusy(id);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-decisions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action }),
      });
      if (!res.ok) { const j = await res.json(); throw new Error(j.error || '처리 실패'); }
      setItems((prev) => (prev || []).filter((it) => it.id !== id)); // 낙관적 제거
    } catch (e) {
      setError(adminErrorText(e, '처리하지 못했습니다. 다시 눌러 주세요.'));
    } finally {
      setBusy(null);
    }
  }, [user]);

  const drafts = (items || []).filter((it) => it.type === 'content_publish');
  const others = (items || []).filter((it) => it.type !== 'content_publish');
  const renderCard = (it: DecisionItem) => (
    <div key={it.id} className="rounded-2xl p-4" style={cardStyle}>
      <p className="text-xs text-slate-400 mb-1">{TYPE_LABEL[it.type] || it.type}</p>
      <p className="text-[15px] font-bold text-white">{it.title}</p>
      {it.summary && <p className="text-[13px] text-white/60 mt-1">{it.summary}</p>}
      {it.detail && (
        <details className="mt-2">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-[13px] text-slate-200">글 전체 보기</summary>
          <p className="text-[13px] text-white/70 mt-2 whitespace-pre-wrap break-words select-text">{it.detail}</p>
        </details>
      )}
      <div className="flex items-center gap-2 mt-3">
        <button
          onClick={() => resolve(it.id, 'approve', it.title)}
          disabled={busy === it.id}
          className="min-h-[44px] flex-1 rounded-xl px-4 text-[15px] font-semibold disabled:opacity-50"
          style={{ background: 'rgba(16,185,129,0.18)', color: '#6EE7B7' }}
        >
          {busy === it.id ? '…' : '승인'}
        </button>
        <button
          onClick={() => resolve(it.id, 'reject', it.title)}
          disabled={busy === it.id}
          className="min-h-[44px] flex-1 rounded-xl px-4 text-[15px] font-semibold disabled:opacity-50"
          style={{ background: 'rgba(248,113,113,0.15)', color: '#FCA5A5' }}
        >
          거절
        </button>
        {it.link && (
          <Link to={it.link} className="inline-flex min-h-[44px] items-center rounded-xl border border-white/15 px-4 text-[15px] text-slate-200">
            보기
          </Link>
        )}
      </div>
    </div>
  );

  if (short) {
    const decide = async (item: DecisionItem, action: 'approve' | 'reject'): Promise<Did> => {
      if (!user) return { ok: false, error: '로그인이 풀렸어요. 다시 로그인해 주세요.' };
      const did = await askServer(() => user.getIdToken(), '/api/admin-decisions', 'POST', { id: item.id, action });
      if (did.ok) setItems((prev) => (prev || []).filter((it) => it.id !== item.id));
      return did;
    };
    return <ShortDecisions items={items ? others.map(plainSurge) : null} drafts={drafts} words={TYPE_LABEL} loading={loading} error={error} onReload={() => { void reload(); }} onCheck={reload} todos={todos} onDecide={decide} />;
  }

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="결정할 일" onRefresh={reload} refreshing={loading} />
      <div className="mx-auto max-w-3xl px-4 py-4">
        {user && <TodoSection todos={todos} />}

        <h2 className="mb-1 text-lg font-bold text-white">승인을 기다리는 일</h2>
        <p className="mb-3 text-[13px] text-slate-400">AI 사무실이 올린 일입니다. 여기서는 승인이나 거절만 적습니다. 실제 처리는 따로 이어집니다.</p>

        {error && <p className="text-red-400 text-sm py-3">{error}</p>}
        {items && others.length === 0 && !error && (
          <p className="text-slate-400 py-12 text-center">기다리는 일이 없습니다</p>
        )}
        {!items && !error && <p className="text-slate-400 py-12 text-center">불러오는 중...</p>}

        <div className="space-y-3">{others.map(renderCard)}</div>

        {drafts.length > 0 && (
          <details className="mt-6 border-t border-white/[0.08]" data-testid="content-drafts">
            <summary className="flex min-h-[52px] cursor-pointer items-center text-[15px] font-semibold text-slate-200">맛집 글 초안 {drafts.length}건 보기</summary>
            <p className="mb-3 text-[13px] leading-5 text-slate-400">매일 하나씩 저절로 쌓입니다. 급한 일이 아니라 할 일 건수에는 넣지 않습니다.</p>
            <div className="space-y-3">{drafts.map(renderCard)}</div>
          </details>
        )}
      </div>
    </div>
  );
}
