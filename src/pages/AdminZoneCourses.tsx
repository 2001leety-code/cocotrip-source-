// ─────────────────────────────────────────────────────────────────────────────
// AdminZoneCourses — 어드민 zone_courses 목록 (Track C, 2026-05-21)
//   /admin/zone-courses
//   Firestore zone_courses 컬렉션의 모든 block (draft/published/archived) 노출
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Toaster, toast } from 'sonner';
import {
  ChevronRight, Plus,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import type { ZoneCourseCity, ZoneCourseSource } from '@/data/zone_courses/types';
import {
  fetchZoneCoursesList, type ZoneCourseDoc, type ZoneCourseStatus,
} from '@/lib/zone-courses-firestore';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AgainButton } from '@/components/admin/AgainButton';
import { adminErrorText } from '@/lib/adminErrorText';
import { ShortGoods, type Good } from '@/components/short/ShortGoods';
import { useShortView } from '@/lib/shortView';

const CITY_FILTERS: Array<ZoneCourseCity | 'all'> = [
  'all',
  // 서울권
  'seoul', 'suwon',
  // 부산/경상
  'busan', 'gyeongju', 'andong', 'daegu', 'pohang', 'gyeongsang',
  // 제주
  'jeju',
  // 전라
  'jeonju',
  // 강원
  'gangneung', 'sokcho', 'gangwon',
  // 충청
  'daejeon', 'chungcheong',
];

const CITY_LABEL: Record<string, string> = {
  all: '전체',
  seoul: '서울', suwon: '수원',
  busan: '부산', gyeongju: '경주', andong: '안동', daegu: '대구', pohang: '포항', gyeongsang: '경상',
  jeju: '제주',
  jeonju: '전주',
  gangneung: '강릉', sokcho: '속초', gangwon: '강원',
  daejeon: '대전', chungcheong: '충청',
};

const SOURCE_FILTERS: Array<ZoneCourseSource | 'all'> = [
  'all', 'cocotrip_curated', 'operator_verified', 'user_validated',
];

const SOURCE_LABEL: Record<string, string> = {
  all: '전체',
  cocotrip_curated: '코코트립이 고름',
  operator_verified: '운영자 확인',
  user_validated: '손님 확인',
};

const STATUS: Record<ZoneCourseStatus, { label: string; tone: string }> = {
  draft: { label: '초안', tone: 'text-amber-200' },
  published: { label: '공개 중', tone: 'text-emerald-300' },
  archived: { label: '보관됨', tone: 'text-slate-300' },
};

export default function AdminZoneCourses() {
  const navigate = useNavigate();
  const short = useShortView();
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = useState<ZoneCourseDoc[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [previousAuthLoading, setPreviousAuthLoading] = useState(authLoading);
  if (previousAuthLoading !== authLoading) {
    setPreviousAuthLoading(authLoading);
    if (!authLoading) setLoading(true);
  }
  const [cityFilter, setCityFilter] = useState<ZoneCourseCity | 'all'>('all');
  const [sourceFilter, setSourceFilter] = useState<ZoneCourseSource | 'all'>('all');

  const reload = async () => {
    setLoading(true);
    try {
      const list = await fetchZoneCoursesList({ city: cityFilter, source: sourceFilter });
      setItems(list);
      setLoadError(null);
    } catch (err) {
      setLoadError(adminErrorText(err));
      toast.error(`불러오기 실패: ${adminErrorText(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    void fetchZoneCoursesList({ city: cityFilter, source: sourceFilter })
      .then((list) => { if (!cancelled) { setItems(list); setLoadError(null); } })
      .catch((err) => {
        if (!cancelled) { setLoadError(adminErrorText(err)); toast.error(`불러오기 실패: ${adminErrorText(err)}`); }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [authLoading, cityFilter, sourceFilter]);

  const counts = useMemo(() => {
    const c = { total: items.length, draft: 0, published: 0, archived: 0 };
    for (const it of items) {
      const s = it.status || 'draft';
      c[s] += 1;
    }
    return c;
  }, [items]);

  if (authLoading && !short) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111318] text-sm text-slate-300">
        불러오는 중...
      </div>
    );
  }

  if (!user && !short) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111318] text-sm text-slate-300">
        로그인이 필요합니다.
      </div>
    );
  }

  if (short) {
    const goods = items.map((block): Good => {
      const id = block._docId || block.id || '';
      return { id, name: block.theme || id, state: block.status || 'draft', sub: [CITY_LABEL[block.city || ''] || block.city, block.zone, block.duration_min ? `${Math.round(block.duration_min / 6) / 10}시간` : '', block.stops ? `${block.stops.length}곳` : ''].filter(Boolean).join(', ') };
    });
    return (
      <ShortGoods title="지역 코스" name="코스" goods={goods} loading={loading || authLoading} failed={Boolean(loadError)} onReload={() => { void reload(); }} onNew={() => navigate('/admin/zone-courses/new')} onEdit={(id) => navigate(`/admin/zone-courses/edit/${id}`)}
        bar={(
          <>
            <select aria-label="도시" className="cs-pickbox" value={cityFilter} onChange={(e) => { setLoading(true); setCityFilter(e.target.value as ZoneCourseCity | 'all'); }}>{CITY_FILTERS.map((c) => <option key={c} value={c}>{c === 'all' ? '모든 도시' : CITY_LABEL[c] || c}</option>)}</select>
            <select aria-label="누가 확인했는지" className="cs-pickbox" value={sourceFilter} onChange={(e) => { setLoading(true); setSourceFilter(e.target.value as ZoneCourseSource | 'all'); }}>{SOURCE_FILTERS.map((s) => <option key={s} value={s}>{s === 'all' ? '누가 확인했든' : SOURCE_LABEL[s] || s}</option>)}</select>
          </>
        )} />
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] pb-6 text-slate-100">
      <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />
      <AdminPageHeader
        title="지역 코스"
        onRefresh={reload}
        refreshing={loading}
        actions={
          <button type="button" onClick={() => navigate('/admin/zone-courses/new')} className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-violet-500/25 px-3 text-sm font-semibold text-white hover:bg-violet-500/40">
            <Plus className="h-4 w-4" aria-hidden="true" />새 코스
          </button>
        }
      />

      <div className="mx-auto max-w-6xl space-y-5 px-4 py-4">
        <p className="text-[13px] text-slate-300">
          {loading ? '개수를 확인하는 중입니다' : loadError ? '개수를 확인하지 못했습니다'
            : `모두 ${counts.total}개 · 공개 중 ${counts.published} · 초안 ${counts.draft} · 보관됨 ${counts.archived}`}
        </p>

        {/* 필터 */}
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-[13px] text-slate-300">도시
            <select
              value={cityFilter}
              onChange={(e) => {
                setLoading(true);
                setCityFilter(e.target.value as ZoneCourseCity | 'all');
              }}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-white/15 bg-[#181b22] px-3 text-sm text-white"
            >
              {CITY_FILTERS.map((c) => (
                <option key={c} value={c}>{CITY_LABEL[c] || c}</option>
              ))}
            </select>
          </label>
          <label className="block text-[13px] text-slate-300">출처
            <select
              value={sourceFilter}
              onChange={(e) => {
                setLoading(true);
                setSourceFilter(e.target.value as ZoneCourseSource | 'all');
              }}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-white/15 bg-[#181b22] px-3 text-sm text-white"
            >
              {SOURCE_FILTERS.map((s) => (
                <option key={s} value={s}>{SOURCE_LABEL[s] || s}</option>
              ))}
            </select>
          </label>
        </div>

        {/* 목록 */}
        <div className="bg-[#181b22] rounded-2xl border border-white/[0.08] overflow-hidden">
          {loading ? (
            <div className="p-12 text-center text-slate-400 text-sm">불러오는 중...</div>
          ) : loadError ? (
            <div role="alert" className="p-6 text-center text-sm">
              <p className="font-semibold text-rose-200">지역 코스를 불러오지 못했습니다.</p>
              <p className="mt-1 text-[13px] text-slate-300">코스가 없다는 뜻이 아닙니다. {loadError}</p>
              <AgainButton onClick={reload} className="mt-3 min-h-[44px] rounded-lg border border-rose-300/30 px-4 font-semibold text-rose-100">다시 불러오기</AgainButton>
            </div>
          ) : items.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              등록된 지역 코스가 없습니다.
              <br />
              <button
                type="button"
                onClick={() => navigate('/admin/zone-courses/new')}
                className="mt-1 min-h-[44px] px-3 text-violet-200 underline"
              >
                첫 코스 작성하기
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.08]">
              {items.map((block) => (
                <BlockRow key={block._docId || block.id} block={block} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function BlockRow({ block }: { block: ZoneCourseDoc }) {
  const navigate = useNavigate();
  const blockId = block._docId || block.id || '';

  return (
    <li>
      <button
        type="button"
        onClick={() => navigate(`/admin/zone-courses/edit/${blockId}`)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.04]"
      >
        <span className="min-w-0 flex-1">
          <span className="block break-keep text-[15px] font-semibold leading-5 text-white">{block.theme || blockId}</span>
          <span className="mt-0.5 block text-[13px] leading-5 text-slate-400">
            <span className={STATUS[block.status || 'draft'].tone}>{STATUS[block.status || 'draft'].label}</span>
            {[
              CITY_LABEL[block.city || ''] || block.city,
              block.zone,
              block.duration_min ? `${Math.round(block.duration_min / 6) / 10}시간` : '',
              block.stops ? `${block.stops.length}곳` : '',
              block.source ? SOURCE_LABEL[block.source] || block.source : '',
            ].filter(Boolean).map((part) => ` · ${part}`)}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
      </button>
    </li>
  );
}
