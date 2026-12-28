// ─────────────────────────────────────────────────────────────────────────────
// AdminProducts — 어드민 상품 목록 (Phase 2, 2026-05-19)
//   /admin/products
//   Firestore tours 컬렉션의 모든 상품 (draft/published/archived) 노출
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, query, orderBy } from 'firebase/firestore';
import { toast, Toaster } from 'sonner';
import {
  Plus, Image as ImageIcon, Download, ChevronDown, ChevronUp,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { resolvePhotoUrl, importStaticTour } from '@/lib/tours-firestore';
import type { Tour, TourStatus } from '@/data/tours';
import { TOURS } from '@/data/tours';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AgainButton } from '@/components/admin/AgainButton';
import { adminErrorText } from '@/lib/adminErrorText';
import { readConfirmed } from '@/lib/watchFresh';
import { ShortGoods, type Good } from '@/components/short/ShortGoods';
import { regionName } from '@/lib/regionName';
import type { Did } from '@/lib/didIt';
import { useShortView } from '@/lib/shortView';

async function fetchTours() {
  try {
    const q = query(collection(db, 'tours'), orderBy('createdAt', 'desc'));
    const snap = await readConfirmed(q);
    return snap.docs.map((doc) => ({ ...(doc.data() as Tour), _docId: doc.id }));
  } catch {
    const snap = await readConfirmed(collection(db, 'tours'));
    return snap.docs.map((doc) => ({ ...(doc.data() as Tour), _docId: doc.id }));
  }
}

export default function AdminProducts() {
  const navigate = useNavigate();
  const short = useShortView();
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = useState<Array<Tour & { _docId: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [previousAuthLoading, setPreviousAuthLoading] = useState(authLoading);
  if (previousAuthLoading !== authLoading) {
    setPreviousAuthLoading(authLoading);
    if (!authLoading) setLoading(true);
  }
  const [showStaticImport, setShowStaticImport] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);

  const reload = async () => {
    setLoading(true);
    try {
      const list = await fetchTours();
      setItems(list);
      setLoadFailed(false);
      return true;
    } catch (err) {
      setLoadFailed(true);
      toast.error(adminErrorText(err));
      return false;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    void fetchTours()
      .then((list) => { if (!cancelled) { setItems(list); setLoadFailed(false); } })
      .catch((err) => {
        if (!cancelled) { setLoadFailed(true); toast.error(adminErrorText(err)); }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [authLoading]);

  const handleImportStatic = async (staticTour: Tour) => {
    // 목록을 확인하지 못했으면 이미 고친 상품인지 알 수 없다. 묻지 않고 초안으로 덮어쓰지 않게 막는다.
    if (!user || loading || loadFailed) return;
    const existing = items.find((it) => it._docId === staticTour.id);
    if (existing && !window.confirm(`"${staticTour.title.ko}" 은(는) 이미 가져왔습니다. 지금 초안을 덮어쓸까요?`)) return;

    setImportingId(staticTour.id);
    try {
      const tourId = await importStaticTour(staticTour, user.uid);
      toast.success('초안으로 가져왔습니다');
      navigate(`/admin/products/edit/${tourId}`);
    } catch (err) {
      toast.error(`가져오지 못했습니다: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      setImportingId(null);
    }
  };

  // Firestore 에 이미 등록된 정적 투어 id set — UI 에 "이미 가져옴" 표시
  const importedIds = new Set(items.map((it) => it._docId));

  if (authLoading && !short) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111318] text-sm text-slate-300">
        불러오는 중...
      </div>
    );
  }

  if (short) {
    const lines = (tour: Tour) => [regionName(tour.region), tour.durationDays ? `${tour.durationDays}일` : ''].filter(Boolean).join(', ');
    const goods = items.map((tour): Good => ({ id: tour._docId, name: tour.title?.ko || tour.title?.en || tour._docId, sub: lines(tour), state: tour.status || 'draft', pic: photoOf(tour), see: tour.slug && tour.status === 'published' ? `/tours/${tour.slug}` : undefined, keep: tour.do_not_delete }));
    const bring = async (id: string, already: boolean): Promise<Did> => {
      const tour = TOURS.find((it) => it.id === id);
      if (!tour || !user || loading || loadFailed) return { ok: false, error: '목록을 확인하지 못해 가져오지 않았어요.' };
      // 다른 화면에서 그사이 가져와 고쳤을 수 있다. 덮어쓰기를 물은 적이 없으면 쓰지 않는다.
      const now = await fetchTours().catch(() => null);
      if (!now) return { ok: false, error: '목록을 새로 못 읽어 가져오지 않았어요. 다시 눌러 주세요.' };
      setItems(now);
      if (!already && now.some((it) => it._docId === id)) return { ok: false, error: '그사이 이미 가져온 투어예요. 덮어쓸지 다시 봐 주세요.' };
      try { navigate(`/admin/products/edit/${await importStaticTour(tour, user.uid)}`); return { ok: true }; } catch (err) { return { ok: false, unsure: true, error: adminErrorText(err) }; }
    };
    return <ShortGoods title="상품 관리" name="상품" goods={goods} loading={loading || authLoading} failed={loadFailed} onReload={() => { void reload(); }} onNew={() => navigate('/admin/products/new')} onEdit={(id) => navigate(`/admin/products/edit/${id}`)} onBring={bring} onCheck={reload}
      base={TOURS.map((tour) => ({ id: tour.id, name: tour.title.ko, sub: lines(tour), pic: tour.thumbnail, already: importedIds.has(tour.id) }))} />;
  }

  return (
    <div className="min-h-screen bg-[#111318] pb-6 text-slate-100">
      <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />
      <AdminPageHeader
        title="상품 관리"
        onRefresh={reload}
        refreshing={loading}
        actions={
          <button type="button" onClick={() => navigate('/admin/products/new')} className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-violet-500/25 px-3 text-sm font-semibold text-white hover:bg-violet-500/40">
            <Plus className="h-4 w-4" aria-hidden="true" />새 상품
          </button>
        }
      />

      <div className="mx-auto max-w-6xl space-y-5 px-4 py-4">
        {/* 정적 9 투어 import 섹션 (collapse) */}
        <div className="bg-[#181b22] rounded-2xl border border-white/[0.08] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowStaticImport((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-white/[0.04] transition-colors"
            aria-expanded={showStaticImport}
          >
            <div className="flex items-center gap-2">
              <Download className="w-4 h-4 text-violet-200" />
              <span className="text-sm font-bold text-white">기본 투어 가져오기</span>
              <span className="text-xs bg-amber-300/10 text-amber-200 px-2 py-0.5 rounded-full font-bold">
                {TOURS.length} 개
              </span>
            </div>
            {showStaticImport ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
          </button>
          {showStaticImport && (
            <div className="px-5 pb-4 border-t border-white/[0.08]">
              <p className="my-3 text-[13px] leading-5 text-slate-300">
                홈페이지에 기본으로 들어 있는 투어를 초안으로 복사합니다. 고친 뒤 공개하면 기본 투어 대신 고친 내용이 보입니다.
              </p>
              <ul className="divide-y divide-white/[0.08]">
                {TOURS.map((staticTour) => {
                  const already = importedIds.has(staticTour.id);
                  const busy = importingId === staticTour.id;
                  return (
                    <li key={staticTour.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-100 truncate">
                          {staticTour.title.ko}
                        </p>
                        <p className="text-xs text-slate-400 truncate">
                          {staticTour.id} · {staticTour.region} · {staticTour.durationDays}일 · {staticTour.images.length}장
                        </p>
                      </div>
                      <div className="shrink-0">
                        {already ? (
                          <span className="text-xs font-bold text-emerald-200 bg-emerald-400/10 px-2.5 py-1 rounded-full">
                            등록됨
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleImportStatic(staticTour)}
                            disabled={busy || loading || loadFailed}
                            className="flex items-center gap-1 min-h-[44px] px-3 text-[13px] font-semibold text-violet-200 bg-violet-400/15 rounded-lg hover:bg-violet-400/25 disabled:opacity-50"
                          >
                            <Download className="w-3 h-3" />
                            {busy ? '가져오는 중...' : '가져오기'}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* 목록 */}
        <div className="bg-[#181b22] rounded-2xl border border-white/[0.08] overflow-hidden">
          {loading ? (
            <div className="p-12 text-center text-slate-400 text-sm">불러오는 중...</div>
          ) : loadFailed ? (
            <div role="alert" className="p-8 text-center text-sm text-rose-200">
              <p>상품 목록을 불러오지 못했습니다. 상품이 없다는 뜻이 아닙니다.</p>
              <AgainButton onClick={reload} className="mt-3 min-h-[44px] rounded-lg border border-rose-300/30 px-4 font-semibold text-rose-100">다시 불러오기</AgainButton>
            </div>
          ) : items.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              등록된 상품이 없습니다.
              <br />
              <button
                type="button"
                onClick={() => navigate('/admin/products/new')}
                className="mt-3 text-violet-200 underline"
              >
                첫 상품 등록하기
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.08]">
              {items.map((tour) => (
                <ProductRow key={tour._docId} tour={tour} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** 목록에 보일 사진 한 장. */
function photoOf(tour: Tour): string {
  return tour.thumbnail_photo
    ? resolvePhotoUrl(tour.thumbnail_photo)
    : tour.thumbnail || (tour.photos?.[0] ? resolvePhotoUrl(tour.photos[0]) : '');
}

function ProductRow({ tour }: { tour: Tour & { _docId: string } }) {
  const navigate = useNavigate();
  const thumb = photoOf(tour);

  const status: TourStatus = tour.status ?? 'draft';
  const statusLabel = { draft: '초안', published: '공개 중', archived: '보관됨' }[status];
  const statusTone = status === 'published' ? 'text-emerald-300' : status === 'draft' ? 'text-amber-200' : 'text-slate-300';

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.08]">
          {thumb ? (
            <img
              src={thumb}
              alt=""
              className="h-full w-full object-cover"
              loading="lazy"
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
            />
          ) : (
            <ImageIcon className="h-5 w-5 text-slate-500" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-keep text-[15px] font-semibold leading-5 text-white">
            {tour.title?.ko || tour.title?.en || tour._docId}
          </p>
          <p className="mt-0.5 text-[13px] text-slate-400">
            <span className={statusTone}>{statusLabel}</span>
            {[tour.region, tour.durationDays ? `${tour.durationDays}일` : '', tour.do_not_delete ? '삭제 금지' : ''].filter(Boolean).map((part) => ` · ${part}`)}
          </p>
        </div>
      </div>
      <div className="mt-1 flex justify-end gap-1">
        {tour.slug && tour.status === 'published' && (
          <a
            href={`/tours/${tour.slug}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center rounded-lg px-3 text-[13px] font-semibold text-slate-300 hover:bg-white/[0.06]"
          >
            손님 화면 보기
          </a>
        )}
        <button
          type="button"
          onClick={() => navigate(`/admin/products/edit/${tour._docId}`)}
          className="inline-flex min-h-[44px] items-center rounded-lg px-3 text-[13px] font-semibold text-violet-200 hover:bg-violet-400/15"
        >
          편집
        </button>
      </div>
    </li>
  );
}
