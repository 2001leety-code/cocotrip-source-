// ─────────────────────────────────────────────────────────────────────────────
// AdminZoneCourseEditor — 9-탭 어드민 zone_courses 편집 (Track C, 2026-05-21)
//   /admin/zone-courses/new — 빈 draft 시작
//   /admin/zone-courses/edit/:blockId — 기존 block 편집 (draft + published merge)
//
// AdminProductEditor (Phase 2, 2026-05-19) 패턴 100% 재활용:
//   - 1초 throttle autosave (P105)
//   - beforeunload pending flush
//   - 낙관적 lock 기반 publish
//   - 9 탭 sidebar + block_type 별 동적 10탭
//
// 2026-05-21 trek/run 분기:
//   - block_type === 'trekking'      → 9 탭 + Trekking Meta = 10 탭
//   - block_type === 'running_route' → 9 탭 + Running Meta  = 10 탭
//   - 그 외 (city_day / cycling / guided_tour / dmz_tour) → 9 탭 유지
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import {
  Settings, MapPin, Map, Star, Utensils,
  Ticket, TrendingUp, MessageSquare, FileText,
  Save, Send, ArrowLeft, Mountain, Footprints,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { LoadFailed } from '@/components/admin/LoadFailed';
import { adminErrorText } from '@/lib/adminErrorText';
import {
  fetchZoneCourseById, fetchDraft, saveDraft, publishDraft,
  type ZoneCourseDoc,
} from '@/lib/zone-courses-firestore';
import { BasicTab } from '@/components/admin/ZoneCourseEditor/BasicTab';
import { StopsTab } from '@/components/admin/ZoneCourseEditor/StopsTab';
import { TransitMatrixTab } from '@/components/admin/ZoneCourseEditor/TransitMatrixTab';
import { BestForTab } from '@/components/admin/ZoneCourseEditor/BestForTab';
import { DietaryTab } from '@/components/admin/ZoneCourseEditor/DietaryTab';
import { BookingTab } from '@/components/admin/ZoneCourseEditor/BookingTab';
import { TrendHintsTab } from '@/components/admin/ZoneCourseEditor/TrendHintsTab';
import { PainpointsTab } from '@/components/admin/ZoneCourseEditor/PainpointsTab';
import { MetaTab } from '@/components/admin/ZoneCourseEditor/MetaTab';
import { TrekkingMetaTab } from '@/components/admin/ZoneCourseEditor/TrekkingMetaTab';
import { RunningMetaTab } from '@/components/admin/ZoneCourseEditor/RunningMetaTab';
import { validateZoneCoursePublish } from '@/lib/zone-course-publish-validation';

type TabKey =
  | 'basic' | 'stops' | 'transit' | 'bestfor' | 'dietary'
  | 'booking' | 'trend' | 'painpoints' | 'meta'
  | 'trekking_meta' | 'running_meta';

const BASE_TABS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'basic',      label: '① 기본정보',          icon: Settings },
  { key: 'stops',      label: '② Stops',             icon: MapPin },
  { key: 'transit',    label: '③ Transit Matrix',    icon: Map },
  { key: 'bestfor',    label: '④ Best / Unsuitable', icon: Star },
  { key: 'dietary',    label: '⑤ Dietary',           icon: Utensils },
  { key: 'booking',    label: '⑥ Booking',           icon: Ticket },
  { key: 'trend',      label: '⑦ Trend Hints',       icon: TrendingUp },
  { key: 'painpoints', label: '⑧ Painpoints',        icon: MessageSquare },
  { key: 'meta',       label: '⑨ Meta·QA',           icon: FileText },
];

const TREKKING_META_TAB: typeof BASE_TABS[number] = {
  key: 'trekking_meta', label: '⑩ Trekking Meta', icon: Mountain,
};
const RUNNING_META_TAB: typeof BASE_TABS[number] = {
  key: 'running_meta',  label: '⑩ Running Meta',  icon: Footprints,
};

const AUTOSAVE_DELAY_MS = 1000;

const STATUS_LABEL: Record<string, string> = { draft: '초안', published: '공개 중', archived: '보관됨' };

export default function AdminZoneCourseEditor() {
  const { blockId: paramId } = useParams<{ blockId?: string }>();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [draft, setDraft] = useState<Partial<ZoneCourseDoc>>({});
  const [blockId, setBlockId] = useState<string>(paramId || '');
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
  const pendingDraftRef = useRef<Partial<ZoneCourseDoc> | null>(null);

  const isNew = !paramId;

  // 초기 로드 — 기존 blockId 면 draft + published 중 draft 우선
  useEffect(() => {
    if (!paramId) return;
    let cancelled = false;
    Promise.all([fetchDraft(paramId), fetchZoneCourseById(paramId)])
      .then(([d, b]) => {
        if (cancelled) return;
        const initial = d || b;
        if (!initial) {
          setLoadFailed('이 주소의 코스를 찾지 못했습니다. 목록에서 다시 열어 주세요.');
          return;
        }
        setLoadFailed(null);
        setDraft(initial);
        setBlockId(paramId);
      })
      .catch((err) => {
        if (!cancelled) setLoadFailed(adminErrorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingDoc(false);
      });
    return () => { cancelled = true; };
  }, [paramId, reloadKey]);

  // 신규 작성 시 draft.id 가 입력되면 blockId 동기화
  if (!paramId && draft.id && draft.id !== blockId) {
    setBlockId(draft.id);
  }

  // autosave (1초 throttle, P105 패턴)
  const scheduleAutosave = (next: Partial<ZoneCourseDoc>) => {
    pendingDraftRef.current = next;
    if (!blockId || !user) return; // id 미입력 시 저장 보류
    setSavingState('saving');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      const toSave = pendingDraftRef.current;
      if (!toSave) return;
      try {
        await saveDraft(blockId, toSave, user.uid);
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

  const handleChange = (patch: Partial<ZoneCourseDoc>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      scheduleAutosave(next);
      return next;
    });
  };

  // beforeunload — pending autosave flush
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (pendingDraftRef.current && blockId && user) {
        e.preventDefault();
        e.returnValue = '저장 중인 변경사항이 있습니다.';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [blockId, user]);

  const handleManualSave = async () => {
    if (!blockId || !user) {
      toast.error('블록 ID 를 먼저 입력해주세요.');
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
      await saveDraft(blockId, draft, user.uid);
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
    if (!blockId || !user) {
      toast.error('블록 ID 를 먼저 입력해주세요.');
      setTab('basic');
      return;
    }

    // A1-7-2: block_type ↔ meta 매트릭스 검증 강화 (SAFETY-CRITICAL)
    // basic / stops / trekking_meta / running_meta 누락을 한 번에 검사.
    // 비유: "등산이라면서 등산화 권고 없이 메뉴 발행 → 손님 운동화로 가서 다침"
    const validation = validateZoneCoursePublish(draft);
    if (!validation.ok) {
      if (validation.reason === 'missing_basic') {
        toast.error(validation.message);
        setTab('basic');
        return;
      }
      if (validation.reason === 'insufficient_stops') {
        toast.error(validation.message);
        setTab('stops');
        return;
      }
      if (validation.reason === 'missing_meta' && validation.missingMeta) {
        // SAFETY-CRITICAL — toast 대신 alert (반드시 확인 필요)
        window.alert(validation.message);
        setTab(validation.missingMeta.metaField);
        return;
      }
      // fallback (미래 reason 추가 시)
      toast.error(validation.message);
      return;
    }

    if (!window.confirm(
      `"${draft.theme}" (${(draft.city || '').toUpperCase()} ${draft.zone}) 을 발행할까요?\nAI 플래너 후보로 노출됩니다.`,
    )) return;

    setPublishing(true);
    try {
      await saveDraft(blockId, { ...draft, status: 'published' }, user.uid);
      await publishDraft(blockId, user.uid);
      toast.success('발행 완료');
      setTimeout(() => navigate('/admin/zone-courses'), 800);
    } catch (err) {
      toast.error(`발행 실패: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      setPublishing(false);
    }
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

  // block_type 에 따라 sidebar 의 추가 탭 결정 (2026-05-21).
  //   trekking      → 9 탭 + Trekking Meta
  //   running_route → 9 탭 + Running Meta
  //   그 외          → 9 탭만
  const tabs = useMemo(() => {
    const bt = draft.block_type || 'city_day';
    if (bt === 'trekking') return [...BASE_TABS, TREKKING_META_TAB];
    if (bt === 'running_route') return [...BASE_TABS, RUNNING_META_TAB];
    return BASE_TABS;
  }, [draft.block_type]);

  // block_type 이 바뀌면 더 이상 유효하지 않은 탭에서 basic 으로 폴백.
  if (!tabs.some((t) => t.key === tab)) {
    setTab('basic');
  }

  if (loadFailed && !loadingDoc) {
    return (
      <div className="min-h-screen bg-[#111318] text-slate-100">
        <AdminPageHeader title="코스 고치기" />
        <div className="mx-auto max-w-3xl px-4 py-4">
          <LoadFailed title="코스 내용을 불러오지 못했습니다." detail={loadFailed} onRetry={() => { setLoadFailed(null); setLoadingDoc(true); setReloadKey((key) => key + 1); }} />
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

  const title = draft.theme || draft.id || '새 지역 코스';

  return (
    <div className="min-h-screen bg-[#111318]">
      <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />

      {/* 머리글: 폰에서는 제목 아래에 저장 상태와 버튼이 한 줄로 온다. */}
      <div className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#111318]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-2 gap-y-1 px-1.5 py-1.5 sm:px-4">
          <button
            type="button"
            onClick={() => navigate('/admin/zone-courses')}
            aria-label="목록으로"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-200 hover:bg-white/[0.07]"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-bold text-white">{title}</h1>
            <p className="truncate text-xs text-slate-400">
              {STATUS_LABEL[draft.status || 'draft'] || draft.status} · {blockId || 'ID 없음'}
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
              {tabs.map((t) => {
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
            {tab === 'basic'         && <BasicTab        draft={draft} onChange={handleChange} isNew={isNew} />}
            {tab === 'stops'         && <StopsTab        draft={draft} onChange={handleChange} />}
            {tab === 'transit'       && <TransitMatrixTab draft={draft} onChange={handleChange} />}
            {tab === 'bestfor'       && <BestForTab      draft={draft} onChange={handleChange} />}
            {tab === 'dietary'       && <DietaryTab      draft={draft} onChange={handleChange} />}
            {tab === 'booking'       && <BookingTab      draft={draft} onChange={handleChange} />}
            {tab === 'trend'         && <TrendHintsTab   draft={draft} onChange={handleChange} />}
            {tab === 'painpoints'    && <PainpointsTab   draft={draft} />}
            {tab === 'meta'          && <MetaTab         draft={draft} onChange={handleChange} />}
            {tab === 'trekking_meta' && <TrekkingMetaTab draft={draft} onChange={handleChange} />}
            {tab === 'running_meta'  && <RunningMetaTab  draft={draft} onChange={handleChange} />}
          </main>
        </div>
      </div>
    </div>
  );
}
