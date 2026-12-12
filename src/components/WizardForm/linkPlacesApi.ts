/**
 * "가고 싶은 곳 링크" 찾기 — 화면 쪽 부르기 (꼭 갈 곳 1차 A5, 2026-12-09).
 * 서버 = api/link-places.js. 어떤 실패(429·503·네트워크·15초 넘김·깨진 응답)도 'busy' 한 가지로 접는다 — 위자드 [다음]은 막지 않는다.
 */
import type { MustVisitPlace } from '@/pages/PlannerPage/lib/mustVisitPlaces';

/** 서버가 돌려주는 장소 = 9칸 + 카드에만 쓰는 칸. 식이 근거 칸은 없다(경고를 빼는 값이 화면에 닿지 않는다). */
export interface LinkPlace extends MustVisitPlace {
  rating?: number;
  photo?: string;
  evidence?: string;
  inTripCity?: boolean;
  alternatives?: LinkPlace[];
}

export type LinkPlacesStatus = 'ok' | 'candidates' | 'not_found' | 'unsupported' | 'busy';

export interface LinkPlacesResult {
  status: LinkPlacesStatus;
  kind?: string;
  places: LinkPlace[];
}

export const LINK_PLACES_TIMEOUT_MS = 15000;

// 서버 normalizeLinkPlacesBody 와 같은 판단: 앞에 scheme 이 있거나 "host.tld/…" 꼴이면 주소, 아니면 가게 이름.
const URL_LIKE = /^([a-z][a-z0-9+.-]*:\/\/|[a-z0-9-]+(\.[a-z0-9-]+)+\/)/i;

export function linkPlacesBody(input: string, cities: string[], language: string) {
  const value = input.trim();
  return URL_LIKE.test(value) ? { url: value, cities, language } : { text: value, cities, language };
}

const isPlace = (p: unknown): p is LinkPlace =>
  !!p && typeof p === 'object' && typeof (p as LinkPlace).id === 'string' && typeof (p as LinkPlace).name === 'string';

export async function findLinkPlaces(
  input: string,
  cities: string[],
  language: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LinkPlacesResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LINK_PLACES_TIMEOUT_MS);
  try {
    const res = await fetchImpl('/api/link-places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(linkPlacesBody(input, cities, language)),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return { status: 'busy', places: [] };
    const data = (await res.json()) as { status?: unknown; kind?: unknown; places?: unknown };
    const kind = typeof data.kind === 'string' ? data.kind : undefined;
    if (data.status === 'ok' || data.status === 'candidates') {
      const places = (Array.isArray(data.places) ? data.places : []).filter(isPlace).map((p) => ({
        ...p,
        alternatives: Array.isArray(p.alternatives) ? p.alternatives.filter(isPlace) : [],
      }));
      return places.length ? { status: data.status, kind, places } : { status: 'not_found', kind, places: [] };
    }
    if (data.status === 'not_found' || data.status === 'unsupported') return { status: data.status, kind, places: [] };
    return { status: 'busy', kind, places: [] };
  } catch {
    return { status: 'busy', places: [] };
  } finally {
    clearTimeout(timer);
  }
}
