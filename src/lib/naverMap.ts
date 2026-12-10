/**
 * Naver Maps JS v3 (NCP) — lazy 로더 + 지오코딩 헬퍼.
 *
 * MOOD 경로 미니맵(주소 맞는지 시각 확인)용. 스크립트는 최초 호출 시 1회 로드.
 *
 * 스크립트: https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=<ID>&submodules=geocoder
 *   - ncpKeyId = NCP Application 의 Client ID(공개값, Referer 허용목록으로 보호).
 *     옛 이름 ncpClientId 는 인증이 거절된다 → 키 이름은 naverMapsScriptUrl 한 곳에만 둔다.
 *     Web 서비스 URL 허용목록에 등록된 도메인에서만 인증된다(미리보기·localhost 는 거절 → 인증 실패 알림).
 *   - 클라이언트 ID 미설정(VITE_NCP_MAP_CLIENT_ID 없음) 시 호출부가 링크 폴백으로 우아하게 저하.
 */

/**
 * 지도 SDK 스크립트 주소 — 키 이름(ncpKeyId)은 여기 한 곳에만 둔다.
 * language 가 en·ja·zh 면 지도 글자 언어를 붙인다(ko·없음 = 기본 한국어).
 * 한계: 스크립트는 페이지당 처음 한 번만 실리므로 지도 언어는 첫 로드 때 고정된다 — 화면 언어를 바꿔도
 * 새로고침 전에는 그대로고, 한 화면에 로더 두 개가 다 있으면 먼저 실린 쪽 언어가 이긴다.
 */
export function naverMapsScriptUrl(clientId: string, submodules?: string, language?: string): string {
  const base = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(clientId)}`;
  const withSub = submodules ? `${base}&submodules=${submodules}` : base;
  return language === 'en' || language === 'ja' || language === 'zh' ? `${withSub}&language=${language}` : withSub;
}

// SDK 가 인증을 거절하면 전역 window.navermap_authFailure 를 부른다. 전역 칸은 하나뿐이라 이 파일에서만 건다.
let authFailed = false;
const authFailListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  (window as unknown as { navermap_authFailure?: () => void }).navermap_authFailure = () => {
    authFailed = true;
    authFailListeners.forEach((fn) => fn());
  };
}
/** SDK 인증이 거절된 적이 있는가(키·도메인). 한 번 실패하면 이 화면에서는 계속 실패다. */
export function naverAuthFailed(): boolean { return authFailed; }
/** 인증 실패를 듣는다. 돌려주는 함수로 그만 듣는다. 이미 실패한 뒤에 걸면 불리지 않으니 naverAuthFailed() 를 같이 본다. */
export function onNaverAuthFailure(cb: () => void): () => void {
  authFailListeners.add(cb);
  return () => { authFailListeners.delete(cb); };
}

interface NaverLatLng { lat(): number; lng(): number; }
interface NaverMapsService {
  geocode(
    opts: { query: string },
    cb: (status: string, res: { v2?: { addresses?: Array<{ x: string; y: string }> } }) => void,
  ): void;
  Status: { OK: string };
}
interface NaverMapsNamespace {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => unknown;
  Marker: new (opts: Record<string, unknown>) => unknown;
  LatLng: new (lat: number, lng: number) => NaverLatLng;
  LatLngBounds: new () => { extend(c: NaverLatLng): void };
  Polyline: new (opts: Record<string, unknown>) => unknown; // 경로 선
  Point: new (x: number, y: number) => unknown; // 마커 앵커
  Service: NaverMapsService;
}
type NaverGlobal = { maps: NaverMapsNamespace };

export function getNaver(): NaverGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { naver?: NaverGlobal }).naver;
}

let loadPromise: Promise<NaverGlobal> | null = null;

export function loadNaverMaps(clientId: string, language?: string): Promise<NaverGlobal> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  const existing = getNaver();
  if (existing?.maps?.Service) return Promise.resolve(existing);
  if (loadPromise) return loadPromise;

  loadPromise = new Promise<NaverGlobal>((resolve, reject) => {
    const src = naverMapsScriptUrl(clientId, 'geocoder', language);
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => {
      // geocoder 서브모듈까지 준비됐는지 확인 (간헐적으로 maps 만 먼저 뜨는 케이스 가드).
      const n = getNaver();
      if (n?.maps?.Service) resolve(n);
      else { loadPromise = null; reject(new Error('naver.maps.Service 미로드')); }
    };
    s.onerror = () => { loadPromise = null; reject(new Error('Naver Maps 스크립트 로드 실패')); };
    document.head.appendChild(s);
  });
  return loadPromise;
}

/** 주소/장소명 → { lat, lng } | null (실패·결과없음). */
export function geocodeAddress(query: string): Promise<{ lat: number; lng: number } | null> {
  const n = getNaver();
  const q = String(query || '').trim();
  if (!n?.maps?.Service || !q) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      n.maps.Service.geocode({ query: q }, (status, res) => {
        const addr = status === n.maps.Service.Status.OK ? res?.v2?.addresses?.[0] : null;
        if (addr && addr.x && addr.y) resolve({ lat: parseFloat(addr.y), lng: parseFloat(addr.x) });
        else resolve(null);
      });
    } catch {
      resolve(null);
    }
  });
}

/** 네이버 지도 검색 딥링크 (키 불필요 폴백). 새 탭에서 단일 위치 확인 (주소검색용). */
export function naverMapSearchUrl(query: string): string {
  return `https://map.naver.com/p/search/${encodeURIComponent(String(query || '').trim())}`;
}

/** 네이버 길찾기 이동수단. 경유지(3점 이상)는 **car 에서만** 지원된다. */
export type NaverDirectionsMode = 'car' | 'transit' | 'walk';

/**
 * 네이버 웹 길찾기가 한 URL 에 받아주는 지점 수 상한 (출발 + 경유 + 도착).
 * 넘는 만큼은 호출부가 잘라내고 **그 사실을 사용자에게 알려야** 한다(무언의 누락 금지).
 */
export const NAVER_DIRECTIONS_MAX_STOPS = 6;

/**
 * 네이버 지도 길찾기 딥링크 — 출발·경유·도착 동선을 지도에서 연다 (2026-07-05).
 * 경로 확정된 예약에서 "네이버 지도" 링크가 위치가 아닌 실제 동선을 띄우도록.
 * (주소검색 미니지도는 단일 위치라 naverMapSearchUrl 그대로.)
 *
 * 형식: map.naver.com/p/directions/{경도,위도,이름,,}/…경유…/{도착}/-/{mode}
 * @param stops 출발→(경유…)→도착 순 좌표+이름. 2개 미만이면 빈 문자열.
 * @param mode  기본 car. (2026-07-28) 도보/대중교통 단일 구간 링크용으로 인자화.
 *              지점 3개 이상이면 네이버가 경유지를 자동차에서만 받으므로 car 로 강제한다.
 */
export function naverMapDirectionsUrl(
  stops: Array<{ lat: number; lng: number; name: string }>,
  mode: NaverDirectionsMode = 'car',
): string {
  const valid = stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (valid.length < 2) return '';
  const seg = (s: { lat: number; lng: number; name: string }) =>
    `${s.lng},${s.lat},${encodeURIComponent((s.name || '').trim())},,`;
  // 경유지가 있는데 transit/walk 를 주면 네이버가 경유지를 버린다 → 조용한 동선 손실 방지.
  const effectiveMode = valid.length > 2 ? 'car' : mode;
  return `https://map.naver.com/p/directions/${valid.map(seg).join('/')}/-/${effectiveMode}`;
}
