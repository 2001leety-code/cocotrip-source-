import { authFetch } from '@/lib/authFetch';
import type { Language } from '@/i18n';

type Localized = Record<Language, string>;
export type FoodKind = 'restaurant' | 'bakery';

/** What GET /api/food-map sends (api/_shared/food-map.js, toGuestPlace). */
export interface FoodPlace {
  id: string;
  kind: FoodKind;
  name: Localized;
  area: Localized;
  why: Localized;
  when: Localized;
  station: { name: Localized; exit: string | null; walkMin: number | null };
  order: { name: Localized; krw: number }[];
  sayKo: string;
  hours: { from: number; to: number; open: string; close: string }[];
  mainFoods: string[];
  solo: boolean;
  takeoutOnly: boolean;
  mapQuery: string;
  checkedAt: string;
}

export interface FoodMapView {
  places: FoodPlace[];
  /** Places the guest cannot see yet: a count only, never names or areas. */
  locked: Record<FoodKind, number>;
  passUntil: string | null;
  /** How long this answer stays true, counted by the server: until the pass ends or the day changes in Korea. */
  goodForMs: number;
  /** True once enough places are confirmed. Before that nothing on the site says the map is for sale. */
  onSale: boolean;
}

/** `not-open` = the switch is off. Anything else that fails throws, so a paying guest never sees "locked" by mistake. */
export async function loadFoodMap(): Promise<FoodMapView | 'not-open'> {
  let res = await authFetch('/api/food-map');
  if (res.status === 401) res = await authFetch('/api/food-map', {}, { forceRefresh: true });
  if (res.status === 404) return 'not-open';
  const body = await res.json();
  if (!res.ok || !body.ok) throw new Error(`food-map ${res.status}`);
  return body as FoodMapView;
}

export const naverSearch = (q: string) => `https://map.naver.com/p/search/${encodeURIComponent(q)}`;
export const googleSearch = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${q} 서울`)}`;

/** 1 = Monday … 7 = Sunday, in the guest's language. 2024-01-01 was a Monday. */
export function dayRange(from: number, to: number, language: Language): string {
  const name = (d: number) => new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, d)));
  return from === to ? name(from) : `${name(from)}–${name(to)}`;
}

/** The minute a pass ends, with the zone written out: guests may read this before they land in Korea. */
export function endTime(iso: string, language: Language): string {
  return new Intl.DateTimeFormat(language, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Seoul', timeZoneName: 'short',
  }).format(new Date(iso));
}

export function shortDate(iso: string, language: Language): string {
  return new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Seoul' }).format(new Date(iso));
}
