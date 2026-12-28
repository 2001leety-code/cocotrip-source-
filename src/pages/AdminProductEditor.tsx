// ─────────────────────────────────────────────────────────────────────────────
// AdminProductEditor — 9-탭 어드민 상품 등록/편집 (Phase 2, 2026-05-19)
//   /admin/products/new — 빈 draft 시작
//   /admin/products/edit/:tourId — 기존 tour 편집 (draft + published merge)
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import {
  Settings, Image as ImageIcon, MapPin, Clock, Tag,
  Map, ShieldCheck, HelpCircle, FileText, Save, Send, Eye, ArrowLeft,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { LoadFailed } from '@/components/admin/LoadFailed';
import { adminErrorText } from '@/lib/adminErrorText';
import {
  fetchTourById, fetchDraft, saveDraft, publishDraft,
} from '@/lib/tours-firestore';
import { validateProductPublish } from '@/lib/admin-product-publish-validation';
import type { Tour } from '@/data/tours';
import { BasicInfoTab } from '@/components/admin/ProductEditor/BasicInfoTab';
import { MediaTab } from '@/components/admin/ProductEditor/MediaTab';
import { StopsTab } from '@/components/admin/ProductEditor/StopsTab';
import { MeetingPointTab } from '@/components/admin/ProductEditor/MeetingPointTab';
import { PricingTab } from '@/components/admin/ProductEditor/PricingTab';
import { IncludedExcludedTab } from '@/components/admin/ProductEditor/IncludedExcludedTab';
import { CancellationTab } from '@/components/admin/ProductEditor/CancellationTab';
import { FaqTab } from '@/components/admin/ProductEditor/FaqTab';
import { MetaTab } from '@/components/admin/ProductEditor/MetaTab';

type TabKey = 'basic' | 'media' | 'stops' | 'meeting' | 'pricing' | 'included' | 'cancel' | 'faq' | 'meta';

const TABS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'basic',    label: '① 기본정보',    icon: Settings },
  { key: 'media',    label: '② 미디어',      icon: ImageIcon },
  { key: 'stops',    label: '③ 일정',        icon: Clock },
  { key: 'meeting',  label: '④ 미팅포인트',   icon: MapPin },
  { key: 'pricing',  label: '⑤ 가격·예약',    icon: Tag },
  { key: 'included', label: '⑥ 포함·미포함',  icon: Map },
  { key: 'cancel',   label: '⑦ 취소정책',     icon: ShieldCheck },
  { key: 'faq',      label: '⑧ FAQ',         icon: HelpCircle },
  { key: 'meta',     label: '⑨ 메타·QA',     icon: FileText },
];

const AUTOSAVE_DELAY_MS = 1000;

const STATUS_LABEL: Record<string, string> = { draft: '초안', published: '공개 중', archived: '보관됨' };

export default function AdminProductEditor() {
  const { tourId: paramId } = useParams<{ tourId?: string }>();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [draft, setDraft] = useState<Partial<Tour>>({});
  const [tourId, setTourId] = useState<string>(paramId || '');
  const [tab, setTab] = useState<TabKey>('basic');
  const [loadingDoc, setLoadingDoc] = useState<boolean>(!!paramId);
  const [previousParamId, setPreviousParamId] = useState(paramId);
  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [savedClock, setSavedClock] = useState(0);
  const [publishing, setPublishing] = useState(false);
  // 못 읽었으면 빈 양식을 열지 않는다. 한 글자만 고쳐도 1초 뒤 자동 저장이 원래 내용을 빈 것으로 덮는다.
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  if (previousParamId !== paramId) {
    setPreviousParamId(paramId);
    if (!paramId) setLoadingDoc(false);
  }

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraftRef = useRef<Partial<Tour> | null>(null);

  // 초기 로드 — 기존 tourId 면 draft + published 중 최신
  useEffect(() => {
    if (!paramId) return;
    let cancelled = false;
    Promise.all([fetchDraft(paramId), fetchTourById(paramId)])
      .then(([d, t]) => {
        if (cancelled) return;
        // draft 가 있으면 그게 우선 (작성 중 상태 보존). 없으면 published 복제.
        const initial = d || t;
        if (!initial) {
          setLoadFailed('이 주소의 상품을 찾지 못했습니다. 목록에서 다시 열어 주세요.');
          return;
        }
        setLoadFailed(null);
        setDraft(initial);
        setTourId(paramId);
      })
      .catch((err) => {
        if (!cancelled) setLoadFailed(adminErrorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingDoc(false);
      });
    return () => { cancelled = true; };
  }, [paramId, reloadKey]);

  // slug 가 tourId 와 다른 경우 (신규 입력) → tourId 동기화
  if (!paramId && draft.slug && draft.slug !== tourId) {
    setTourId(draft.slug);
  }

  // autosave (1초 throttle)
  const scheduleAutosave = (next: Partial<Tour>) => {
    pendingDraftRef.current = next;
    if (!tourId || !user) return; // slug 가 아직 입력 안 됨 → 저장 보류
    setSavingState('saving');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      const toSave = pendingDraftRef.current;
      if (!toSave) return;
      try {
        await saveDraft(tourId, toSave, user.uid);
        setLastSavedAt(Date.now());
        if (pendingDraftRef.current !== toSave) return; // 저장하는 사이 더 고쳤다. 그것은 다음 저장이 맡는다(지우면 마지막 글자가 사라진다)
        setSavingState('saved');
        pendingDraftRef.current = null;
      } catch (err) {
        setSavingState('idle');
        toast.error(`자동저장 실패: ${err instanceof Error ? err.message : 'unknown'}`);
      }
    }, AUTOSAVE_DELAY_MS);
  };

  const handleChange = (patch: Partial<Tour>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      scheduleAutosave(next);
      return next;
    });
  };

  // beforeunload — pending autosave flush
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (pendingDraftRef.current && tourId && user) {
        // sync save 안 됨 (Firestore async) — 사용자에게 confirm
        e.preventDefault();
        e.returnValue = '저장 중인 변경사항이 있습니다.';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [tourId, user]);

  const handleManualSave = async () => {
    if (!tourId || !user) {
      toast.error('슬러그를 먼저 입력해주세요.');
      setTab('basic');
      return;
    }
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingDraftRef.current;
    try {
      setSavingState('saving');
      await saveDraft(tourId, draft, user.uid);
      setLastSavedAt(Date.now());
      if (pendingDraftRef.current === pending) {
        setSavingState('saved');
        pendingDraftRef.current = null;
      }
      toast.success('저장됨');
    } catch (err) {
      setSavingState('idle');
      toast.error(`저장 실패: ${err instanceof Error ? err.message : 'unknown'}`);
    }
  };

  const handlePublish = async () => {
    if (!tourId || !user) {
      toast.error('슬러그를 먼저 입력해주세요.');
      setTab('basic');
      return;
    }
    // A1-7-3: SSOT publish 검증 (i18n basic / stops>=2 / slots>=1 / photos>=3)
    const validation = validateProductPublish(draft);
    if (!validation.ok) {
      toast.error(validation.message || '발행 전 필수 항목이 부족합니다.');
      if (validation.suggestedTab) {
        setTab(validation.suggestedTab);
      }
      return;
    }
    if (!window.confirm(`"${draft.title?.ko}" 투어를 공개할까요?\n바로 손님에게 보입니다.`)) return;

    setPublishing(true);
    try {
      // 먼저 latest draft flush
      await saveDraft(tourId, { ...draft, status: 'published' }, user.uid);
      await publishDraft(tourId, user.uid);
      toast.success('발행 완료');
      // 목록으로 이동
      setTimeout(() => navigate('/admin/products'), 800);
    } catch (err) {
      toast.error(`발행 실패: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      setPublishing(false);
    }
  };

  const handlePreview = () => {
    if (!draft.slug) {
      toast.error('슬러그를 먼저 입력해주세요.');
      setTab('basic');
      return;
    }
    window.open(`/tours/${draft.slug}?preview=draft`, '_blank');
  };

  useEffect(() => {
    if (!lastSavedAt) return;
    const interval = setInterval(() => setSavedClock(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [lastSavedAt]);

  const savedAgo = useMemo(() => {
    if (!lastSavedAt) return null;
    const diff = Math.floor((savedClock - lastSavedAt) / 1000);
    if (diff < 5) return '방금';
    if (diff < 60) return `${diff}초 전`;
    if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
    return `${Math.floor(diff / 3600)}시간 전`;
  }, [lastSavedAt, savedClock]);

  if (loadFailed && !loadingDoc) {
    return (
      <div className="min-h-screen bg-[#111318] text-slate-100">
        <AdminPageHeader title="상품 고치기" />
        <div className="mx-auto max-w-3xl px-4 py-4">
          <LoadFailed title="상품 내용을 불러오지 못했습니다." detail={loadFailed} onRetry={() => { setLoadFailed(null); setLoadingDoc(true); setReloadKey((key) => key + 1); }} />
        </div>
      </div>
    );
  }

  if (authLoading || loadingDoc) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111318] text-slate-300 text-sm">
        불러오는 중...
      </div>
    );
  }

  const title = draft.title?.ko || draft.title?.en || (paramId ? paramId : '새 상품');

  return (
    <div className="min-h-screen bg-[#111318]">
      <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />

      {/* 머리글: 폰에서는 제목 아래에 저장 상태와 버튼이 한 줄로 온다. */}
      <div className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#111318]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-2 gap-y-1 px-1.5 py-1.5 sm:px-4">
          <button
            type="button"
            onClick={() => navigate('/admin/products')}
            aria-label="목록으로"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-200 hover:bg-white/[0.07]"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-bold text-white">{title}</h1>
            <p className="truncate text-xs text-slate-400">
              {STATUS_LABEL[draft.status || 'draft'] || draft.status} · {tourId || '주소 이름 없음'}
              {savingState === 'saving' ? ' · 저장 중' : savedAgo ? ` · ${savedAgo} 저장됨` : ''}
            </p>
          </div>
          <div className="flex w-full items-center justify-end gap-1 px-2 sm:w-auto sm:px-0">
            <button
              type="button"
              onClick={handleManualSave}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-slate-100 hover:bg-white/10"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              저장
            </button>
            <button
              type="button"
              onClick={handlePreview}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-slate-100 hover:bg-white/10"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              미리보기
            </button>
            <button
              type="button"
              onClick={handlePublish}
              disabled={publishing}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-violet-600 px-4 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {publishing ? '공개하는 중' : '공개하기'}
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[200px_1fr] [&>*]:min-w-0">
          {/* Sidebar 탭 */}
          <aside>
            <nav aria-label="편집 항목" className="-mx-4 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:block lg:px-0 lg:sticky lg:top-20">
              {TABS.map((t) => {
                const Icon = t.icon;
                const active = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    aria-current={active ? 'true' : undefined}
                    className={`flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg px-3 text-[13px] font-semibold text-left transition-colors lg:w-full ${
                      active ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* 컨텐츠 */}
          <main className="rounded-xl border border-white/[0.08] bg-[#181b22] p-4">
            {tab === 'basic' && <BasicInfoTab draft={draft} onChange={handleChange} />}
            {tab === 'media' && <MediaTab draft={draft} tourId={tourId || 'new'} onChange={handleChange} />}
            {tab === 'stops' && <StopsTab draft={draft} tourId={tourId || 'new'} onChange={handleChange} />}
            {tab === 'meeting' && <MeetingPointTab draft={draft} tourId={tourId || 'new'} onChange={handleChange} />}
            {tab === 'pricing' && <PricingTab draft={draft} onChange={handleChange} />}
            {tab === 'included' && <IncludedExcludedTab draft={draft} onChange={handleChange} />}
            {tab === 'cancel' && <CancellationTab draft={draft} onChange={handleChange} />}
            {tab === 'faq' && <FaqTab draft={draft} onChange={handleChange} />}
            {tab === 'meta' && <MetaTab draft={draft} onChange={handleChange} />}
          </main>
        </div>
      </div>
    </div>
  );
}
