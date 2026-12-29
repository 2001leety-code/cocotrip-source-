// AdminPlans — admin 이 사용자 AI 플랜을 검색·조회·revisionCredits 조정.
// 2026-05-04: Q4 — /api/admin-plan-lookup 엔드포인트 wrap. CS 대응 + 학습 루프 신고 대응.
import { useEffect, useRef, useState } from 'react';
import { Search, Plus, Minus, ExternalLink, Loader2, AlertTriangle, Trash2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Toaster, toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortPlans } from '@/components/short/ShortPlans';
import { adminErrorText } from '@/lib/adminErrorText';
import { askServer, type Did } from '@/lib/didIt';
import { useShortView } from '@/lib/shortView';

export interface PlanSummary {
  planId: string;
  userEmail: string | null;
  title: string | null;
  days: number | null;
  revisionCredits: number;
  paymentStatus: string | null;
  transactionId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  language: string | null;
  /** 손님이 볼 수 있는 마지막 날과 고칠 수 있는 마지막 날(한국 날짜). null = 기한 없음. */
  viewUntil?: string | null;
  editUntil?: string | null;
  complaintsCount: number;
}

interface ComplaintEntry {
  id: string;
  reason: string;
  detail: string;
  status: string;
  userEmail: string | null;
  createdAt: string | null;
}

export interface PlanDetail extends PlanSummary {
  itinerary: unknown;
  complaints: ComplaintEntry[];
}

const REASON_LABELS_KO: Record<string, string> = {
  wrong_address: '주소 오류',
  closed_restaurant: '폐업·운영 종료',
  inefficient_route: '동선 비효율',
  wrong_timing: '시간 부정확',
  other: '기타',
};

export default function AdminPlans() {
  const { user, loading } = useAuth();
  const short = useShortView();
  const asked = (useSearchParams()[0].get('find') || '').trim();
  const [searchEmail, setSearchEmail] = useState('');
  const [searchPlanId, setSearchPlanId] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  /** 찾기의 차례. 먼저 부른 것이 늦게 와서 나중에 찾은 손님의 플랜을 덮지 않게 한다. */
  const turn = useRef(0);
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  /** 지금 목록을 찾은 이메일. 칸에 새로 쓰는 글을 제목으로 쓰면 앞 손님의 목록이 다른 손님 것처럼 보인다. */
  const [foundFor, setFoundFor] = useState('');
  const [notFound, setNotFound] = useState('');
  const [selectedPlan, setSelectedPlan] = useState<PlanDetail | null>(null);
  const [creditDelta, setCreditDelta] = useState<number>(1);
  const [adjusting, setAdjusting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // 손님 삭제 요구 칸 — 켠 일정 번호를 기억해, 다른 일정을 고르면 저절로 꺼진다.
  const [noCopyFor, setNoCopyFor] = useState<string | null>(null);
  const noCopy = !!selectedPlan && noCopyFor === selectedPlan.planId;

  const handleDeletePlan = async () => {
    if (!user || !selectedPlan) return;
    const title = selectedPlan.title || '제목 없음';
    const copyLine = noCopy
      ? '손님 삭제 요구 — 복구용 사본을 남기지 않습니다(되살릴 수 없음).'
      : '복구용 사본이 admin_delete_audit 컬렉션에 30일 남습니다.';
    const confirmMsg = `이 플랜을 정말 삭제할까요?\n\n제목: ${title}\nplanId: ${selectedPlan.planId}\n사용자: ${selectedPlan.userEmail || '-'}\n\n${copyLine}`;
    if (!confirm(confirmMsg)) return;
    setDeleting(true);
    const mine = turn.current;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-plan-lookup', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: selectedPlan.planId, action: 'delete', confirm: true, keepCopy: !noCopy }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || '삭제 실패');
      // 서버 답으로 정한다 — 서버가 옛 판이면 칸을 켜도 사본이 남는다.
      const copied = json.data?.backedUpTo === 'admin_delete_audit';
      if (noCopy && copied) toast.error(`삭제는 됐지만 사본이 남았어요 — Firebase 콘솔 admin_delete_audit 에서 planId ${selectedPlan.planId} 문서를 지우세요`);
      else toast.success(copied ? '삭제 완료 — 사본: admin_delete_audit(30일)' : '삭제 완료 — 사본 없음');
      if (mine === turn.current) setSelectedPlan(null); // 그사이 다른 손님을 찾았으면 그 화면을 닫지 않는다
      // search 결과에서도 제거
      setPlans((prev) => prev.filter((p) => p.planId !== selectedPlan.planId));
    } catch (err) {
      toast.error('삭제 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setDeleting(false);
    }
  };

  const handleSearchByEmail = async () => {
    if (!user || !searchEmail.trim()) return;
    const mine = turn.current += 1;
    const email = searchEmail.trim();
    setSearchLoading(true);
    setSelectedPlan(null);
    setPlans([]); setNotFound(''); // 못 찾거나 못 읽으면 앞 손님의 목록이 남아 그 플랜을 열게 된다
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/admin-plan-lookup?email=${encodeURIComponent(email)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const json = await res.json();
      if (mine !== turn.current) return;
      if (!json.ok) throw new Error(json.error || 'Search failed');
      setPlans(json.data.plans || []);
      setFoundFor(email);
      if ((json.data.plans || []).length === 0) setNotFound(`${email} 손님의 플랜이 없습니다. 이메일을 다시 확인해 주세요.`);
    } catch (err) {
      if (mine === turn.current) setNotFound(`${email} 손님의 플랜을 읽지 못했습니다. 없다는 뜻이 아닙니다. 다시 검색해 주세요. (${adminErrorText(err)})`);
    } finally {
      if (mine === turn.current) setSearchLoading(false);
    }
  };

  const handleSelectPlan = async (planId: string) => {
    if (!user) return;
    const mine = turn.current += 1;
    setSelectedPlan(null); // 못 찾으면 앞 손님의 플랜과 고치는 단추가 남아, 다른 손님의 횟수를 고치게 된다
    setNotFound('');
    setSearchLoading(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/admin-plan-lookup?planId=${encodeURIComponent(planId)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const json = await res.json();
      if (mine !== turn.current) return;
      if (!json.ok) throw new Error(json.error || 'Lookup failed');
      setSelectedPlan(json.data);
    } catch (err) {
      if (mine === turn.current) toast.error('상세 조회 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      if (mine === turn.current) setSearchLoading(false);
    }
  };

  // 결정할 일에서 '보러 가기'로 온 플랜(?find=)은 열자마자 찾아 둔다.
  const openAsked = useRef(handleSelectPlan);
  useEffect(() => { openAsked.current = handleSelectPlan; });
  useEffect(() => { if (user && asked && !short) void openAsked.current(asked); }, [user, asked, short]);

  const handleSearchByPlanId = async () => {
    if (!user || !searchPlanId.trim()) return;
    setPlans([]);
    void handleSelectPlan(searchPlanId.trim());
  };

  const handleAdjustCredits = async () => {
    if (!user || !selectedPlan || !creditDelta) return;
    if (!confirm(`revisionCredits 를 ${creditDelta > 0 ? '+' : ''}${creditDelta} 조정합니다. 진행할까요?`)) return;
    setAdjusting(true);
    const mine = turn.current;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-plan-lookup', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ planId: selectedPlan.planId, action: 'addCredits', credits: creditDelta }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'Adjust failed');
      toast.success(`credits ${creditDelta > 0 ? '+' : ''}${creditDelta} 적용됨 (현재 ${json.data.revisionCredits})`);
      // 상세 재조회. 답을 기다리는 사이 다른 손님을 찾았으면 앞 손님의 플랜을 다시 열지 않는다.
      if (mine === turn.current) void handleSelectPlan(selectedPlan.planId);
    } catch (err) {
      toast.error('조정 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setAdjusting(false);
    }
  };

  if (loading && !short) {
    return <div className="min-h-screen flex items-center justify-center bg-[#111318] text-slate-300">로딩...</div>;
  }

  if (short) {
    const OUT = { ok: false, error: '로그인이 풀렸어요. 다시 로그인해 주세요.' };
    const read = async (query: string) => {
      if (!user) return { error: OUT.error };
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/admin-plan-lookup?${query}`, { headers: { Authorization: `Bearer ${idToken}` } });
        const json = await res.json();
        if (res.status === 404) return { error: '그 번호의 플랜이 없어요. 번호를 다시 봐 주세요.' };
        return json.ok ? { data: json.data } : { error: adminErrorText(json.error, '플랜을 못 읽었어요. 다시 찾아 주세요.') };
      } catch (err) { return { error: adminErrorText(err) }; }
    };
    const write = (body: Record<string, unknown>): Promise<Did> => (user ? askServer(() => user.getIdToken(), '/api/admin-plan-lookup', 'POST', body) : Promise.resolve(OUT));
    const readOne = async (planId: string) => { const got = await read(`planId=${encodeURIComponent(planId)}`); return got.data ? { plan: got.data as PlanDetail } : { error: got.error }; };
    return (
      <ShortPlans key={user ? asked : 'wait'} asked={user ? asked : ''} reasons={REASON_LABELS_KO} onRead={readOne}
        onFind={async (words) => { if (!words.includes('@')) return readOne(words); const got = await read(`email=${encodeURIComponent(words)}`); return got.data ? { plans: (got.data.plans || []) as PlanSummary[] } : { error: got.error }; }}
        onCredits={async (planId, change) => { const did = await write({ planId, action: 'addCredits', credits: change }); return did.ok ? { ok: true, json: did.json?.data as Record<string, unknown> } : did; }}
        onDelete={async (planId, noCopyNow) => {
          const did = await write({ planId, action: 'delete', confirm: true, keepCopy: !noCopyNow });
          if (!did.ok) return did;
          // 서버 답으로 정한다. 서버가 옛 판이면 사본을 남기지 말라고 해도 남는다.
          const copied = (did.json?.data as { backedUpTo?: string } | undefined)?.backedUpTo === 'admin_delete_audit';
          return { ok: true, note: copied && noCopyNow ? `지웠지만 사본이 남았어요. 플랜 번호 ${planId}의 사본을 따로 지워야 해요.` : copied ? '지웠어요. 되살릴 사본은 30일 동안 있어요.' : '지웠어요. 사본은 없어요.' };
        }} />
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] pb-6 text-slate-100">
      <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />
      <AdminPageHeader title="AI 플랜 찾기" />
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-4">
        <p className="text-[13px] leading-5 text-slate-300">손님 이메일이나 플랜 번호로 찾아 남은 수정 횟수를 고칩니다.</p>

        {/* 검색 박스 */}
        <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2 block">사용자 이메일</label>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={searchEmail}
                  onChange={(e) => setSearchEmail(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearchByEmail()}
                  placeholder="user@example.com"
                  className="min-w-0 flex-1 px-3 py-2 rounded-lg border border-white/15 text-sm focus:border-[#7C5CFC] outline-none"
                />
                <button
                  type="button"
                  onClick={handleSearchByEmail}
                  disabled={searchLoading || !searchEmail.trim()}
                  className="shrink-0 whitespace-nowrap px-4 min-h-[44px] bg-[#7C5CFC] text-white text-sm font-bold rounded-lg hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" /> 검색
                </button>
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2 block">Plan ID 직접</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={searchPlanId}
                  onChange={(e) => setSearchPlanId(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearchByPlanId()}
                  placeholder="planId..."
                  className="min-w-0 flex-1 px-3 py-2 rounded-lg border border-white/15 text-sm font-mono focus:border-[#7C5CFC] outline-none"
                />
                <button
                  type="button"
                  onClick={handleSearchByPlanId}
                  disabled={searchLoading || !searchPlanId.trim()}
                  className="shrink-0 whitespace-nowrap px-4 min-h-[44px] bg-[#7C5CFC] text-white text-sm font-bold rounded-lg hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" /> 조회
                </button>
              </div>
            </div>
          </div>
        </div>

        {notFound && <p role="alert" className="text-sm leading-6 text-amber-200 [overflow-wrap:anywhere]">{notFound}</p>}

        {/* 플랜 목록 (이메일 검색 결과) */}
        {plans.length > 0 && !selectedPlan && (
          <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] overflow-hidden">
            <div className="p-4 border-b border-white/[0.08]">
              <h2 className="text-sm font-bold text-white">{foundFor} — {plans.length}개 플랜</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm admin-phone-cards">
                <thead className="bg-white/[0.04]">
                  <tr className="text-slate-300 text-xs uppercase tracking-wider">
                    <th className="text-left px-4 py-3 font-medium">Plan ID</th>
                    <th className="text-left px-4 py-3 font-medium">시각</th>
                    <th className="text-center px-4 py-3 font-medium">일수</th>
                    <th className="text-center px-4 py-3 font-medium">credits</th>
                    <th className="text-center px-4 py-3 font-medium">결제</th>
                    <th className="text-center px-4 py-3 font-medium">액션</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.08]">
                  {plans.map((p) => (
                    <tr key={p.planId} className="hover:bg-white/[0.04]">
                      <td data-label="일정 번호" className="px-4 py-3 text-xs font-mono text-slate-300 max-w-[160px] truncate">{p.planId}</td>
                      <td data-label="만든 때" className="px-4 py-3 text-xs text-slate-300">
                        {p.createdAt ? new Date(p.createdAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '-'}
                      </td>
                      <td data-label="일수" className="px-4 py-3 text-center text-xs">{p.days || '-'}</td>
                      <td data-label="수정 횟수" className="px-4 py-3 text-center text-sm font-bold text-violet-200">{p.revisionCredits}</td>
                      <td data-label="결제" className="px-4 py-3 text-center text-xs">{p.paymentStatus || '-'}</td>
                      <td className="px-4 py-3 text-center max-md:block max-md:px-0 max-md:pb-0 max-md:pt-2">
                        <button
                          type="button"
                          onClick={() => handleSelectPlan(p.planId)}
                          className="text-xs text-violet-200 hover:underline max-md:min-h-[44px] max-md:w-full max-md:rounded-xl max-md:border max-md:border-violet-300/30 max-md:text-sm max-md:font-bold"
                        >
                          상세
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 단일 플랜 상세 */}
        {selectedPlan && (
          <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] overflow-hidden">
            <div className="p-5 border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">{selectedPlan.title || '제목 없음'}</h2>
                <p className="text-xs text-slate-300 font-mono mt-1">{selectedPlan.planId}</p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/my-plans/${selectedPlan.planId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-violet-200 hover:underline inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" /> 플랜 보기
                </a>
                <button
                  type="button"
                  onClick={() => setSelectedPlan(null)}
                  className="text-xs text-slate-300 hover:text-slate-100"
                >
                  닫기
                </button>
              </div>
            </div>
            <div className="p-5 grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
              <div>
                <p className="text-slate-300 uppercase">사용자</p>
                <p className="font-bold text-white mt-1">{selectedPlan.userEmail || '-'}</p>
              </div>
              <div>
                <p className="text-slate-300 uppercase">일수</p>
                <p className="font-bold text-white mt-1">{selectedPlan.days || '-'}일</p>
              </div>
              <div>
                <p className="text-slate-300 uppercase">credits</p>
                <p className="font-bold text-violet-200 mt-1 text-base">{selectedPlan.revisionCredits}</p>
              </div>
              <div>
                <p className="text-slate-300 uppercase">결제</p>
                <p className="font-bold text-white mt-1">{selectedPlan.paymentStatus || '-'}</p>
              </div>
              <div>
                <p className="text-slate-300 uppercase">손님이 보는 기한</p>
                <p className="font-bold text-white mt-1">{selectedPlan.viewUntil ? `${selectedPlan.viewUntil}까지` : '기한 없음'}</p>
              </div>
              <div>
                <p className="text-slate-300 uppercase">손님이 고치는 기한</p>
                <p className="font-bold text-white mt-1">{selectedPlan.editUntil ? `${selectedPlan.editUntil}까지` : '기한 없음'}</p>
              </div>
            </div>

            {/* 신고 목록 */}
            {selectedPlan.complaints.length > 0 && (
              <div className="border-t border-white/[0.08] p-5">
                <div className="flex items-center gap-2 mb-3">
                  <AlertTriangle className="w-4 h-4 text-amber-300" />
                  <h3 className="text-sm font-bold text-white">신고 {selectedPlan.complaints.length}건</h3>
                </div>
                <div className="space-y-2">
                  {selectedPlan.complaints.map((c) => (
                    <div key={c.id} className="bg-amber-300/10 border border-amber-300/25 rounded-lg p-3 text-xs">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-bold text-amber-100">{REASON_LABELS_KO[c.reason] || c.reason}</span>
                        <span className="text-amber-200">· {c.userEmail || '익명'}</span>
                        <span className="text-amber-200 font-mono">· {c.createdAt?.slice(0, 19)}</span>
                      </div>
                      {c.detail && <p className="text-amber-100 leading-relaxed">{c.detail}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* credits 조정 */}
            <div className="border-t border-white/[0.08] p-5">
              <h3 className="text-sm font-bold text-white mb-3">revisionCredits 조정</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreditDelta((d) => d - 1)}
                  className="p-2 rounded-lg border border-white/15 hover:bg-white/[0.04]"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  value={creditDelta}
                  onChange={(e) => setCreditDelta(Number(e.target.value))}
                  className="w-20 px-3 py-2 rounded-lg border border-white/15 text-sm text-center"
                />
                <button
                  type="button"
                  onClick={() => setCreditDelta((d) => d + 1)}
                  className="p-2 rounded-lg border border-white/15 hover:bg-white/[0.04]"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleAdjustCredits}
                  disabled={adjusting || !creditDelta}
                  className="ml-auto px-4 min-h-[44px] bg-[#B668FC] text-white text-sm font-bold rounded-lg hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {adjusting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  적용
                </button>
              </div>
              <p className="text-xs text-slate-300 mt-2">
                음수도 가능 (차감). 사용자가 환불·플랜 재생성 추가 요청 시 사용. 안전 범위: -100 ~ +100.
              </p>
            </div>

            {/* 플랜 삭제 (테스트 또는 무결성 검증 후만 사용) */}
            <div className="border-t border-rose-300/20 p-5 bg-rose-400/[0.06]">
              <h3 className="text-sm font-bold text-rose-200 mb-2 flex items-center gap-1.5">
                <Trash2 className="w-4 h-4" /> 플랜 삭제 (위험)
              </h3>
              <p className="text-xs text-rose-200 mb-3 leading-relaxed">
                테스트 플랜 또는 사용자 요청에 의한 영구 삭제. 삭제 즉시 사용자가 해당 플랜 접근 불가. 복구용 사본이 30일간 <code className="bg-rose-400/15 px-1 rounded">admin_delete_audit</code> 컬렉션에 남습니다 — 손님이 삭제를 요구했으면 아래 칸을 켜세요(사본 없이 지움, 개인정보 보호법·처리방침 제3조). 이미 사본을 남기고 지운 일정에 삭제 요구가 오면 Firebase 콘솔 <code className="bg-rose-400/15 px-1 rounded">admin_delete_audit</code> 에서 그 planId 문서를 지우세요. 일반 사용자 환불은 credits 조정으로 처리하세요.
              </p>
              <label className="flex items-center gap-2 text-xs text-rose-200 mb-3">
                <input
                  type="checkbox"
                  checked={noCopy}
                  onChange={(e) => setNoCopyFor(e.target.checked ? selectedPlan.planId : null)}
                />
                손님이 삭제를 요구함 — 복구용 사본을 남기지 않음
              </label>
              <button
                type="button"
                onClick={handleDeletePlan}
                disabled={deleting}
                className="px-4 min-h-[44px] bg-red-600 text-white text-sm font-bold rounded-lg hover:bg-red-700 disabled:opacity-50 flex items-center gap-1.5"
              >
                {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                플랜 영구 삭제
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
