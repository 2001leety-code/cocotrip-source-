// AddressAutocomplete — Naver Local Search 기반 주소 자동완성 + 동적 미니 지도 미리보기.
// 차터 위저드 출발/도착 주소 입력에 사용. 자유 입력 폐기 — 자동완성 클릭한 결과만 허용.
//
// 흐름:
//   1. 사용자 타이핑 → 400ms debounce → /api/place-search?query=... 호출
//   2. 후보 5-10개 드롭다운 → 사용자 클릭
//   3. 미니 지도 카드 노출 (NaverMap SDK v3 동적 로드 + Marker 1개)
//   4. "맞음" → onChange({ name, address, lat, lng, category }) + 입력 read-only
//   5. "다시" → selected=null → 드롭다운 다시
//
// SDK 로드: 모듈 단위 싱글톤 — 첫 번째 인스턴스가 script 태그 inject + onload 대기.
// 동일 페이지에 출발/도착 두 인스턴스 = SDK 1회 로드.
//
// 환경변수: VITE_NAVER_MAP_CLIENT_ID (NaverCloudPlatform Maps ncpKeyId).
// 미설정 시 — 미니 지도는 fallback 텍스트 카드로 노출, 자동완성 자체는 동작.

import { useEffect, useRef, useState, useCallback, useId } from 'react';
import { MapPin, Edit2, Loader2, X, Check } from 'lucide-react';
import { orderPlaceResults, type PlaceSearchItem } from '@/lib/placeSearch';
import { naverMapsScriptUrl, onNaverAuthFailure, naverAuthFailed, naverMapSearchUrl } from '@/lib/naverMap';

// ── Naver Maps SDK 타입 (전역) ────────────────────────────────────────────
declare global {
  interface Window {
    naver?: {
      maps: {
        Map: new (el: HTMLElement, options: Record<string, unknown>) => unknown;
        LatLng: new (lat: number, lng: number) => unknown;
        Marker: new (options: Record<string, unknown>) => unknown;
        Position: { TOP_RIGHT: number; TOP_LEFT: number; BOTTOM_RIGHT: number; BOTTOM_LEFT: number };
      };
    };
  }
}

// ── i18n (4-lang inline — 컴포넌트 단위 정적 텍스트만) ─────────────────────
type Lang = 'ko' | 'en' | 'ja' | 'zh';

const I18N: Record<Lang, {
  searching: string;
  noResults: string;
  confirmTitle: string;
  confirmYes: string;
  confirmNo: string;
  changeButton: string;
  errorMessage: string;
  /** 429 (IP당 1시간 검색 횟수 초과) — minutes = Retry-After 를 분으로 올림 */
  rateLimited: (minutes: number) => string;
  mapUnavailable: string;
  viewOnNaverMap: string;
  selectedLabel: string;
}> = {
  ko: {
    searching: '검색 중...',
    noResults: '검색 결과가 없어요. 한글 이름(예: 불국사)이나 가까운 역·호텔 이름으로 찾아보세요.',
    rateLimited: (m) => `검색을 너무 많이 했어요. 약 ${m}분 뒤에 다시 찾아 주세요.`,
    confirmTitle: '이 주소가 맞나요?',
    confirmYes: '맞음',
    confirmNo: '다시 입력',
    changeButton: '변경',
    errorMessage: '검색 실패. 잠시 후 다시 시도하세요.',
    mapUnavailable: '미니 지도를 불러올 수 없습니다',
    viewOnNaverMap: '네이버 지도에서 보기',
    selectedLabel: '선택됨',
  },
  en: {
    searching: 'Searching...',
    noResults: 'No results. Try the Korean name (e.g. 불국사) or a nearby station or hotel.',
    rateLimited: (m) => `Too many searches. Please try again in about ${m} min.`,
    confirmTitle: 'Is this the right address?',
    confirmYes: 'Yes',
    confirmNo: 'Re-enter',
    changeButton: 'Change',
    errorMessage: 'Search failed. Please try again.',
    mapUnavailable: 'Mini map unavailable',
    viewOnNaverMap: 'View on Naver Map',
    selectedLabel: 'Selected',
  },
  ja: {
    searching: '検索中...',
    noResults: '検索結果がありません。韓国語の名前（例: 불국사）か、近くの駅・ホテル名でお試しください。',
    rateLimited: (m) => `検索回数が多すぎます。約${m}分後にもう一度お試しください。`,
    confirmTitle: 'この住所で正しいですか？',
    confirmYes: 'はい',
    confirmNo: '再入力',
    changeButton: '変更',
    errorMessage: '検索失敗。しばらくしてから再度お試しください。',
    mapUnavailable: 'ミニマップを読み込めません',
    viewOnNaverMap: 'Naverマップで見る',
    selectedLabel: '選択済み',
  },
  zh: {
    searching: '搜索中...',
    noResults: '没有搜索结果。请输入韩文名称（例如：불국사），或附近的车站、酒店名称。',
    rateLimited: (m) => `搜索次数过多。请约${m}分钟后再试。`,
    confirmTitle: '这个地址对吗？',
    confirmYes: '是',
    confirmNo: '重新输入',
    changeButton: '更改',
    errorMessage: '搜索失败。请稍后再试。',
    mapUnavailable: '迷你地图无法加载',
    viewOnNaverMap: '在Naver地图中查看',
    selectedLabel: '已选择',
  },
};

function asLang(s: string): Lang {
  if (s === 'ko' || s === 'en' || s === 'ja' || s === 'zh') return s;
  return 'en';
}

// PR-S — 사용자 입력 텍스트로 언어 감지 (regex 기반).
// Hangul 포함 → 한국어 사용자로 간주 (운영자 본인 검수 + 한국어 외국인) → 한글 결과 그대로.
// 그 외 → 사용자 prop 의 language 따라 백엔드에 lang 전달 (en/ja/zh).
const HANGUL_TYPED_RE = /[가-힯ᄀ-ᇿ]/;
function detectQueryLang(query: string, userLang: Lang): Lang {
  if (HANGUL_TYPED_RE.test(query)) return 'ko';
  return userLang;
}

// ── Naver Maps SDK 동적 로드 (싱글톤) ─────────────────────────────────────
let sdkLoadPromise: Promise<boolean> | null = null;

function loadNaverMapsSdk(language?: string): Promise<boolean> {
  // SSR / 미설정 환경 가드
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.naver?.maps) return Promise.resolve(true);
  if (sdkLoadPromise) return sdkLoadPromise;

  const clientId = import.meta.env.VITE_NAVER_MAP_CLIENT_ID as string | undefined;
  if (!clientId) {
    console.warn('[AddressAutocomplete] VITE_NAVER_MAP_CLIENT_ID not set — mini map disabled');
    return Promise.resolve(false);
  }

  sdkLoadPromise = new Promise<boolean>((resolve) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = naverMapsScriptUrl(clientId, undefined, language);
    script.onload = () => {
      if (window.naver?.maps) {
        resolve(true);
      } else {
        console.error('[AddressAutocomplete] SDK loaded but window.naver.maps undefined');
        resolve(false);
      }
    };
    script.onerror = (err) => {
      console.error('[AddressAutocomplete] SDK script load error:', err);
      sdkLoadPromise = null; // 다음 시도 가능하도록 reset
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return sdkLoadPromise;
}

// ── 타입 ──────────────────────────────────────────────────────────────────
export interface AddressResult {
  name: string;       // 사용자 언어 (외국인) 또는 한글 (한국어 사용자)
  address: string;    // 사용자 언어
  lat: number;
  lng: number;
  category?: string;
  // PR-S: 백엔드 라우트 / 네이버맵 검색은 한글이 필요. 외국인 사용자에게 보이는 텍스트와
  // 별개로, 항상 한글 원문을 보존한다 (silent fail X — 운영자 추적 가능).
  originalName?: string;
  originalAddress?: string;
}

export interface AddressAutocompleteProps {
  value?: AddressResult;          // 외부 confirmed value — 있으면 read-only로 노출
  onChange: (coord: AddressResult | null) => void;
  label: string;
  placeholder?: string;
  language: 'ko' | 'en' | 'ja' | 'zh';
  /** input id (라벨 a11y용) */
  id?: string;
  /** 비활성 모드 (ex. 출발지 미확정 시 도착지 비활성) */
  disabled?: boolean;
  /** 결과를 누르면 '맞음'을 묻지 않고 바로 정한다. 고른 주소와 길을 화면에 곧장 보여 주는 곳(무드)에서만 쓴다. */
  pickAtOnce?: boolean;
}

interface ApiItem extends PlaceSearchItem {
  // PR-S: 외국인 사용자에게 번역된 결과가 노출되어도, 백엔드 매칭 / 운영자 검수용으로 한글 원문을 항상 보존.
  // (originalName 은 PlaceSearchItem 에 있음 — 검색 정렬이 그걸 본다.)
  originalAddress?: string;
  originalRoadAddress?: string;
  originalCategory?: string;
  translationSource?: 'cache' | 'mapping' | 'gemini' | 'partial_fallback' | 'original';
}

/** 한글 주소 원문(없으면 화면 주소) — 예약에 싣는 값과 네이버 지도 검색어가 같은 순서를 쓴다. */
function koreanAddress(item: ApiItem): string {
  return item.originalRoadAddress || item.originalAddress || item.roadAddress || item.address;
}

// ── 컴포넌트 ──────────────────────────────────────────────────────────────
export function AddressAutocomplete({
  value,
  onChange,
  label,
  placeholder,
  language,
  id,
  disabled = false,
  pickAtOnce = false,
}: AddressAutocompleteProps) {
  const lang = asLang(language);
  const t = I18N[lang];

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ApiItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ApiItem | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const mapEl = useId();
  const [previousValue, setPreviousValue] = useState(value);

  // 외부 value 변경 추적 — 부모가 reset 시키면 내부도 reset.
  if (value !== previousValue) {
    setPreviousValue(value);
    if (!value) {
      // confirmed → 다시 풀기
      setSelected(null);
      setQuery('');
      setResults([]);
      setShowDropdown(false);
      setLoading(false);
      setError(null);
    }
  }

  // Debounced 검색.
  useEffect(() => {
    if (selected || value) return;
    if (!query || query.trim().length < 2) return;

    let cancelled = false;
    const controller = new AbortController();
    const handle = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        // PR-S: 사용자가 한글 입력 시 → lang='ko' (한글 결과) / 그 외 → userLang (번역 결과)
        const queryLang = detectQueryLang(query.trim(), lang);
        const url = `/api/place-search?query=${encodeURIComponent(query.trim())}&limit=10&lang=${queryLang}`;
        const res = await fetch(url, { signal: controller.signal });
        if (cancelled) return;
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          if (cancelled) return;
          console.warn('[AddressAutocomplete] api error', res.status, txt);
          if (res.status === 429) {
            // 서버가 Retry-After(초)를 준다. 없으면 창 크기(1시간)를 넘지 않는 60분.
            const sec = Number(res.headers.get('Retry-After'));
            setError(t.rateLimited(sec > 0 ? Math.ceil(sec / 60) : 60));
          } else {
            setError(t.errorMessage);
          }
          setResults([]);
          setShowDropdown(true);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        const items: ApiItem[] = Array.isArray(data?.items) ? data.items : [];
        // #4: 쿼리 구문 매칭 우선 안정정렬 — 엉뚱한 첫 결과 방지 (순서만; 결과/좌표 불변).
        // 묶음 1: 서버가 한글 검색어(queryKo)로 더 찾았으면 서버가 세운 순서 그대로 — 규칙은 orderPlaceResults 한 곳.
        setResults(orderPlaceResults(items, query.trim(), data?.queryKo));
        setShowDropdown(true);
      } catch (e) {
        if (cancelled) return;
        console.error('[AddressAutocomplete] fetch err:', e);
        setError(t.errorMessage);
        setResults([]);
        setShowDropdown(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(handle);
      controller.abort();
    };
  }, [query, selected, value, t, lang]); // t = I18N[lang] (상수 표의 한 칸 — 언어가 같으면 같은 객체)

  // ── 미니 지도 동적 임베드 (selected 변경 시) ─────────────────────────────
  const mapInstanceRef = useRef<unknown>(null);
  const markerInstanceRef = useRef<unknown>(null);
  const [mapStatus, setMapStatus] = useState<{ selection: ApiItem | null; ready: boolean; failed: boolean }>({ selection: null, ready: false, failed: false });
  const mapReady = mapStatus.selection === selected && mapStatus.ready;
  const mapFailed = mapStatus.selection === selected && mapStatus.failed;

  useEffect(() => {
    if (!selected) {
      mapInstanceRef.current = null;
      markerInstanceRef.current = null;
      return;
    }

    let cancelled = false;
    const offAuthFail = onNaverAuthFailure(() => { if (!cancelled) setMapStatus({ selection: selected, ready: false, failed: true }); });

    loadNaverMapsSdk(lang).then((ok) => {
      if (cancelled) return;
      if (!ok || naverAuthFailed() || !window.naver?.maps) {
        setMapStatus({ selection: selected, ready: false, failed: true });
        return;
      }
      const el = document.getElementById(mapEl);
      if (!el) {
        // 다음 frame 에서 재시도 — 첫 렌더 직후 div 가 아직 mount 안 됐을 수 있음.
        requestAnimationFrame(() => {
          if (cancelled) return;
          const el2 = document.getElementById(mapEl);
          if (!el2 || !window.naver?.maps) {
            setMapStatus({ selection: selected, ready: false, failed: true });
            return;
          }
          initMap(el2);
        });
        return;
      }
      initMap(el);
    }).catch((err) => {
      if (cancelled) return;
      console.error('[AddressAutocomplete] map load err:', err);
      setMapStatus({ selection: selected, ready: false, failed: true });
    });

    function initMap(el: HTMLElement) {
      if (cancelled) return;
      try {
        const naverMaps = window.naver!.maps;
        const center = new naverMaps.LatLng(selected!.lat, selected!.lng);
        const map = new naverMaps.Map(el, {
          center,
          zoom: 16,
          minZoom: 8,
          maxZoom: 19,
          zoomControl: false,
          // touchEvents 끄기 — 카드 안의 인터랙션은 가벼운 스크롤 정도로 제한.
          draggable: true,
          scrollWheel: false,
        });
        const marker = new naverMaps.Marker({
          position: center,
          map,
        });
        mapInstanceRef.current = map;
        markerInstanceRef.current = marker;
        setMapStatus({ selection: selected, ready: true, failed: false });
      } catch (e) {
        console.error('[AddressAutocomplete] map init err:', e);
        setMapStatus({ selection: selected, ready: false, failed: true });
      }
    }

    return () => {
      cancelled = true;
      offAuthFail();
    };
  }, [selected, mapEl]);

  // ── 핸들러 ──────────────────────────────────────────────────────────────
  const commit = useCallback((item: ApiItem) => {
    onChange({
      name: item.name,
      address: item.roadAddress || item.address,
      lat: item.lat,
      lng: item.lng,
      category: item.category || undefined,
      // PR-S: 한글 원문 보존 (백엔드 라우트 / 네이버맵 검색용). 한국어 사용자 (lang='ko')
      // 의 경우 originalName 미존재 — 그 때는 name 자체가 이미 한글.
      originalName: item.originalName || item.name,
      originalAddress: koreanAddress(item),
    });
  }, [onChange]);

  const handleSelect = useCallback((item: ApiItem) => {
    if (pickAtOnce) { setShowDropdown(false); commit(item); return; }
    // 인증 거절을 이미 받았으면 처음부터 실패 — 지도 칸·로딩이 한 번 스치지 않는다.
    setMapStatus({ selection: item, ready: false, failed: naverAuthFailed() });
    setSelected(item);
    setShowDropdown(false);
  }, [pickAtOnce, commit]);

  const handleConfirm = useCallback(() => {
    if (selected) commit(selected);
  }, [selected, commit]);

  const handleReject = useCallback(() => {
    setSelected(null);
    setShowDropdown(true);
  }, []);

  const handleChangeRequest = useCallback(() => {
    onChange(null);
    setSelected(null);
    setQuery('');
    setResults([]);
    setLoading(false);
    setError(null);
  }, [onChange]);

  // ── 렌더 ─────────────────────────────────────────────────────────────────
  // 외부에서 confirmed value 가 있으면 읽기 전용 표기.
  if (value) {
    return (
      <div className="space-y-2">
        <label className="block text-xs uppercase tracking-wider text-white/55 font-semibold">
          {label}
        </label>
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm text-white/90 font-medium truncate">{value.name}</p>
            <p className="text-xs text-white/55 truncate">{value.address}</p>
          </div>
          <button
            type="button"
            onClick={handleChangeRequest}
            className="min-h-[44px] px-1 text-xs text-[#B668FC] hover:text-[#B668FC]/80 font-medium flex items-center gap-1 shrink-0"
          >
            <Edit2 className="w-3 h-3" /> {t.changeButton}
          </button>
        </div>
      </div>
    );
  }

  // 검색 + 드롭다운 + 미니지도 카드 단계.
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-xs uppercase tracking-wider text-white/55 font-semibold">
        {label}
      </label>

      {/* 입력창 — selected 상태에서는 숨김 (미니지도가 대체) */}
      {!selected && (
        <div className="relative">
          <input
            id={id}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLoading(false);
              if (e.target.value.trim().length < 2) {
                setResults([]);
                setShowDropdown(false);
                setError(null);
              } else if (pickAtOnce) {
                // 누르면 바로 정해지는 곳이라, 글자를 고치면 앞 검색 결과를 곧바로 치운다. 새 결과가 올 때까지는 '검색 중'을 보인다.
                setResults([]);
                setError(null);
                setLoading(true);
                setShowDropdown(true);
              }
            }}
            placeholder={placeholder}
            disabled={disabled}
            autoComplete="off"
            onFocus={() => { if (results.length > 0) setShowDropdown(true); }}
            className="min-h-[44px] w-full px-4 py-3 rounded-xl border border-white/12 bg-white/[0.03] text-white/85 text-base placeholder:text-white/55 outline-none focus:border-[#B668FC]/40 disabled:opacity-50 disabled:cursor-not-allowed"
          />
          {loading && (
            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-white/55">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          )}

          {/* 드롭다운 */}
          {showDropdown && !disabled && (
            <div className="absolute z-30 mt-1 w-full rounded-xl border border-white/15 bg-[#1a1a1a] shadow-xl max-h-72 overflow-y-auto">
              {loading && (
                <div className="px-4 py-3 text-xs text-white/55 flex items-center gap-2">
                  <Loader2 className="w-3 h-3 animate-spin" /> {t.searching}
                </div>
              )}
              {!loading && error && (
                <div className="px-4 py-3 text-xs text-amber-300">
                  {error}
                </div>
              )}
              {!loading && !error && results.length === 0 && query.length >= 2 && (
                <div className="px-4 py-3 text-xs text-white/55">
                  {t.noResults}
                </div>
              )}
              {!loading && !error && results.length > 0 && (
                <ul className="divide-y divide-white/[0.06]">
                  {results.map((it, idx) => (
                    <li key={`${it.name}-${idx}-${it.lat}-${it.lng}`}>
                      <button
                        type="button"
                        onClick={() => handleSelect(it)}
                        className="min-h-[44px] w-full text-left px-4 py-3 hover:bg-white/[0.06] transition-colors flex items-start gap-2"
                      >
                        <MapPin className="w-4 h-4 text-[#B668FC] shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-white/90 font-medium truncate">{it.name}</p>
                          <p className="text-xs text-white/70 truncate">
                            {it.roadAddress || it.address}
                          </p>
                          {it.category && (
                            <p className="text-xs text-white/55 mt-0.5 truncate">{it.category}</p>
                          )}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* 미니 지도 카드 — selected 시 노출, "맞음/다시" 버튼 */}
      {selected && (
        <div className="rounded-xl border border-[#B668FC]/30 bg-[#B668FC]/5 overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-start gap-2">
            <MapPin className="w-4 h-4 text-[#B668FC] shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-sm text-white/90 font-semibold truncate">{selected.name}</p>
              <p className="text-xs text-white/75 line-clamp-2 break-words">
                {selected.roadAddress || selected.address}
              </p>
              {selected.category && (
                <p className="text-xs text-white/65 mt-0.5 truncate">{selected.category}</p>
              )}
            </div>
          </div>

          <div className="relative w-full bg-black/30" style={{ height: 180 }}>
            {/* 서로 다른 key: SDK 가 지도 칸에 인라인 스타일(회색 배경 등)을 쓰므로 안내는 새 칸으로 그린다.
                SDK 가 position: relative 도 직접 써서 absolute inset-0 이 풀린다 → 높이는 h-full w-full 이 지킨다. */}
            {!mapFailed ? (
              <div key="map" id={mapEl} className="absolute inset-0 h-full w-full" aria-label="Mini map preview" />
            ) : (
              <div key="map-unavailable" className="absolute inset-0 flex flex-col items-center justify-center text-xs text-white/55 px-4 text-center">
                {t.mapUnavailable}
                <a
                  href={naverMapSearchUrl(koreanAddress(selected) || selected.originalName || selected.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center px-2 text-[#B668FC] underline"
                >
                  {t.viewOnNaverMap}
                </a>
              </div>
            )}
            {!mapFailed && !mapReady && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                <Loader2 className="w-5 h-5 animate-spin text-white/70" />
              </div>
            )}
          </div>

          <div className="px-4 py-3">
            <p className="text-xs text-white/75 mb-2 font-medium">{t.confirmTitle}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleConfirm}
                className="min-h-[44px] flex-1 py-2 rounded-lg text-sm font-bold text-white flex items-center justify-center gap-1.5"
                style={{ background: 'var(--ec-button-primary-bg, #c9b8ff)', color: 'var(--ec-button-primary-fg, #0a0b14)' }}
              >
                <Check className="w-3.5 h-3.5" /> {t.confirmYes}
              </button>
              <button
                type="button"
                onClick={handleReject}
                className="min-h-[44px] flex-1 py-2 rounded-lg text-sm font-medium text-white/85 border border-white/20 hover:bg-white/[0.06] flex items-center justify-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" /> {t.confirmNo}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AddressAutocomplete;
