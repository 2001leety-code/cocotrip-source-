// PainpointsTab — 탭 ⑧ User Painpoints (Reddit r/koreatravel etc)
// city 매칭 painpoint top 5 — block tweak 운영자 참고용.
import { useState, useEffect } from 'react';
import { MessageSquare, ExternalLink, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { ZoneCourseDoc } from '@/lib/zone-courses-firestore';
import { useAuth } from '@/hooks/useAuth';
import { fetchTrendHints, type PainpointHint } from '@/lib/zone-courses-trend';

interface Props {
  draft: Partial<ZoneCourseDoc>;
}

export function PainpointsTab({ draft }: Props) {
  const { user } = useAuth();
  const [painpoints, setPainpoints] = useState<PainpointHint[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [automaticRequest, setAutomaticRequest] = useState(() => (
    user && draft.city ? { user, city: draft.city, zone: draft.zone } : null
  ));
  const [previousTarget, setPreviousTarget] = useState(() => ({ city: draft.city, zone: draft.zone }));
  const [loading, setLoading] = useState(!!automaticRequest);

  if (draft.city !== previousTarget.city || draft.zone !== previousTarget.zone) {
    setPreviousTarget({ city: draft.city, zone: draft.zone });
    if (user && draft.city && !loaded && !loading) {
      setAutomaticRequest({ user, city: draft.city, zone: draft.zone });
      setLoading(true);
    }
  }

  const load = async () => {
    if (!user || !draft.city) return;
    setLoading(true);
    try {
      const data = await fetchTrendHints(user, {
        city: draft.city,
        zone: draft.zone,
      });
      setPainpoints(data.painpoints);
      setNotices(data.notices);
      setLoaded(true);
    } catch (err) {
      toast.error(`painpoints 로드 실패: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!automaticRequest) return;
    let cancelled = false;
    void fetchTrendHints(automaticRequest.user, {
      city: automaticRequest.city,
      zone: automaticRequest.zone,
    })
      .then((data) => {
        if (cancelled) return;
        setPainpoints(data.painpoints);
        setNotices(data.notices);
        setLoaded(true);
      })
      .catch((err) => {
        if (!cancelled) toast.error(`painpoints 로드 실패: ${err instanceof Error ? err.message : 'unknown'}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [automaticRequest]);

  if (!draft.city) {
    return (
      <div className="text-center py-12 text-xs text-slate-400 border border-dashed border-white/15 rounded-lg">
        도시(city)를 먼저 선택해주세요. (Basic 탭)
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs text-slate-300 flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5" />
            {draft.city.toUpperCase()} 의 외국인 painpoint — Reddit (r/koreatravel + r/Korea + r/seoul) 1주 hot top 5.
          </p>
          <p className="text-xs text-slate-400 mt-0.5">
            이 zone 의 stops 조정 참고용. 예: "wheelchair access 어렵다" → Unsuitable 에 wheelchair_user 추가 검토.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-violet-200"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          새로고침
        </button>
      </div>

      {notices.length > 0 && (
        <div className="bg-amber-300/10 border border-amber-300/25 rounded-lg p-3">
          <ul className="text-xs text-amber-200 space-y-0.5">
            {notices.map((n, i) => <li key={i}>• {n}</li>)}
          </ul>
        </div>
      )}

      {loading && (
        <div className="text-center py-8 text-xs text-slate-400">불러오는 중...</div>
      )}

      {!loading && painpoints.length === 0 && loaded && (
        <div className="text-center py-8 text-xs text-slate-400 border border-dashed border-white/15 rounded-lg">
          {draft.city.toUpperCase()} 매칭 painpoint 가 아직 없습니다.
        </div>
      )}

      {painpoints.length > 0 && (
        <ul className="space-y-2">
          {painpoints.map((p) => (
            <li key={p.reddit_post_id} className="bg-[#181b22] border border-white/15 rounded-xl p-3">
              <div className="flex items-start justify-between gap-3 mb-1.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-100 line-clamp-2">{p.title}</p>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className="text-xs font-bold text-[#FF4500] bg-[#FF4500]/5 px-1.5 py-0.5 rounded-full">
                      r/{p.subreddit}
                    </span>
                    <span className="text-xs text-slate-300">
                      ↑ {p.score.toLocaleString()} · 💬 {p.comments_count.toLocaleString()}
                    </span>
                    {p.detected_categories?.slice(0, 3).map((c) => (
                      <span key={c} className="text-xs text-slate-300 bg-white/[0.04] px-1.5 py-0.5 rounded-full">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
                {p.url && (
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 text-slate-400 hover:text-violet-200 shrink-0"
                    title="Reddit 원문 열기"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
              {p.selftext && (
                <p className="text-xs text-slate-300 line-clamp-3 leading-relaxed">
                  {p.selftext}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
