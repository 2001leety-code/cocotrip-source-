// 하루 안내의 지도 링크. 모두 열쇠 없는 https 링크이고, 안드로이드 앱 링크는 naverHref 한 곳에서만 만든다.
import { naverMapDirectionsUrl, naverMapSearchUrl, type NaverDirectionsMode } from '@/lib/naverMap';

export interface MapSpot {
  lat: number | null;
  lng: number | null;
  /** 지도에 적을 이름(한글 먼저). */
  name: string;
  /** 좌표를 모를 때 찾을 말. */
  query: string;
}

type Point = MapSpot & { lat: number; lng: number };
const hasPoint = (s: MapSpot | null): s is Point => Boolean(s) && s!.lat !== null && s!.lng !== null;
// 주소의 칸을 나누는 글자는 이름에서 뺀다.
const pathName = (name: string) => name.replace(/[/,\\]+/g, ' ').replace(/\s+/g, ' ').trim();

/** 네이버 길찾기. 출발지를 모르면 비워 두어 지금 있는 곳에서 찾게 한다. 도착 좌표를 모르면 이름 검색. */
export function naverUrl(from: MapSpot | null, to: MapSpot, mode: NaverDirectionsMode): string | null {
  if (!hasPoint(to)) return to.query ? naverMapSearchUrl(to.query) : null;
  const end = { lat: to.lat, lng: to.lng, name: pathName(to.name) };
  if (hasPoint(from)) return naverMapDirectionsUrl([{ lat: from.lat, lng: from.lng, name: pathName(from.name) }, end], mode);
  return `https://map.naver.com/p/directions/-/${end.lng},${end.lat},${encodeURIComponent(end.name)},,/-/${mode}`;
}

/** 구글은 한국에서 걷는 길을 그리지 않으므로 언제나 대중교통 길찾기다. */
export function googleUrl(from: MapSpot | null, to: MapSpot): string | null {
  if (!hasPoint(to)) return to.query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(to.query)}` : null;
  const origin = hasPoint(from) ? `&origin=${from.lat},${from.lng}` : '';
  return `https://www.google.com/maps/dir/?api=1${origin}&destination=${to.lat},${to.lng}&travelmode=transit`;
}

const APP_NAME = 'cocotripkr.com';
const APP_ROUTE: Record<string, string> = { walk: 'walk', transit: 'public', car: 'car' };
// 앱 안의 작은 브라우저는 intent 주소를 열지 못하는 것이 많다.
const IN_APP_RE = /; ?wv\)|FBAN|FBAV|Instagram|KAKAOTALK|NAVER\(inapp|\bLine\//i;

function decode(text: string): string {
  try { return decodeURIComponent(text); } catch { return ''; }
}

/** "경도,위도,이름,," 한 칸을 앱 주소의 s(출발)·d(도착) 칸으로. 좌표가 아니면 빈 글. */
function appPoint(segment: string, side: 's' | 'd'): string {
  const [lng, lat, name] = segment.split(',');
  if (!lng || !lat || !Number.isFinite(Number(lng)) || !Number.isFinite(Number(lat))) return '';
  return `${side}lat=${lat}&${side}lng=${lng}&${side}name=${encodeURIComponent(decode(name || ''))}&`;
}

/**
 * 네이버 링크를 이 기기에 맞는 주소로. 안드로이드 브라우저는 네이버 지도 앱(없으면 같은 https 주소), 나머지는 https 그대로.
 * @param url GuideLeg.naverUrl 처럼 naverUrl() 이 만든 주소
 */
export function naverHref(url: string, userAgent: string): string {
  if (!/Android/i.test(userAgent) || IN_APP_RE.test(userAgent)) return url;
  let path = '';
  const route = /^https:\/\/map\.naver\.com\/p\/directions\/([^/?#]+)\/([^/?#]+)\/-\/(walk|transit|car)$/.exec(url);
  const search = /^https:\/\/map\.naver\.com\/p\/search\/([^/?#]+)$/.exec(url);
  if (route) {
    const end = appPoint(route[2], 'd');
    if (end) path = `route/${APP_ROUTE[route[3]]}?${appPoint(route[1], 's')}${end}`;
  } else if (search) {
    path = `search?query=${encodeURIComponent(decode(search[1]))}&`;
  }
  if (!path) return url;
  return `intent://${path}appname=${APP_NAME}#Intent;scheme=nmap;action=android.intent.action.VIEW;`
    + `category=android.intent.category.BROWSABLE;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(url)};end`;
}
