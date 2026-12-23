/**
 * 쿠키 없는 방문 수 세기 (Vercel Web Analytics) — 화면, 단추 3개, 홍보 링크.
 *
 * 세도 되는지는 `canCountVisit` 하나가 정한다. 스크립트 붙이기·보내기·`beforeSend` 가 모두 그 순간에 다시 묻는다.
 * 그 전에는 스크립트 태그도 대기 줄도 없다. 손님 기기에는 아무것도 저장하지 않는다.
 * 여기서 난 오류는 밖으로 내보내지 않는다 — 예약 단추가 같은 클릭에서 부른다.
 */
import { canReadStoredConsent, onConsentChange, readConsent, type ConsentState } from './consent';
import { safePagePath } from './analyticsProps';

declare global {
  interface Window {
    va?: (...args: unknown[]) => void;
    vaq?: unknown[];
  }
}

/**
 * 세기 시작 날짜(한국 0시). 글자 그대로 적는다 — `privacyVersions.ts` 를 가리키면 다음 개정 대기 때 세기가 꺼지고,
 * 불러오기만 해도 옛 처리방침 전문이 첫 화면 묶음에 들어온다.
 */
export const VISIT_COUNT_START = '2026-12-27';
const START_MS = Date.parse(`${VISIT_COUNT_START}T00:00:00+09:00`);

/** `privacyVersions.ts` 의 PRODUCTION_HOSTS 와 같은 목록 (시험이 잠금). */
const PRODUCTION_HOSTS = ['cocotripkr.com', 'www.cocotripkr.com'];

/** 이름이 `Europe/` 로 시작하지 않는 유럽 시간대. */
const EUROPE_ELSEWHERE = [
  'Asia/Nicosia', 'Asia/Famagusta', 'Atlantic/Reykjavik', 'Atlantic/Canary', 'Atlantic/Madeira',
  'Atlantic/Azores', 'Atlantic/Faroe', 'Atlantic/Faeroe', 'Atlantic/Jan_Mayen', 'Africa/Ceuta', 'Arctic/Longyearbyen',
];

/**
 * 지금 세도 되는가. 닫기(`dismissed`)·철회(`revoked`)는 언제나 안 센다.
 * 유럽 시간대는 '동의' 뒤에만 — 못 읽거나 지역/도시 꼴이 아니면(CET·UTC·Etc/… 등) 유럽으로 본다(안 세는 쪽).
 */
export function canCountVisit({ now, hostname, consent, timeZone }: {
  now: Date;
  hostname: string;
  consent: ConsentState;
  timeZone: string;
}): boolean {
  if (!(now.getTime() >= START_MS) || !PRODUCTION_HOSTS.includes(hostname)) return false;
  if (consent === 'accepted') return true;
  const european = !timeZone?.includes('/') || /^(?:Europe|Etc)\//.test(timeZone) || EUROPE_ELSEWHERE.includes(timeZone);
  return consent === 'unset' && !european;
}

function allowedNow(): boolean {
  const consent = readConsent();
  if (consent === 'unset' && !canReadStoredConsent()) return false; // 전에 '닫기'를 눌렀는지 알 수 없다
  let timeZone = '';
  try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* 빈 값 = 유럽으로 본다 */ }
  return canCountVisit({ now: new Date(), hostname: window.location.hostname, consent, timeZone });
}

const FIXED_PAGES = [
  '/', '/tours', '/charter', '/planner', '/map', '/assistant', '/links', '/whatsapp-support', '/community',
  '/community/new', '/guide', '/about', '/terms', '/privacy', '/account-deletion', '/travel-terms',
  '/food-map',
];

const DETAIL_PAGE = /^\/(tours|region|guide)\/[^/]+$/;
/**
 * 우리가 공개한 상세 주소(seoRoutes.ts). 목록에 없는 주소에는 이름·번호가 적혀 있을 수 있어 묶음 이름으로만 센다.
 * 첫 화면 묶음을 키우지 않게 따로 받는다. 받기 전이거나 못 받으면 전부 묶음 이름.
 */
let published: readonly string[] | undefined;
export async function loadPublished(): Promise<void> {
  published = await import('./seoRoutes').then((m) => m.INDEXABLE_ROUTES, () => []);
}

/** 쿼리·해시·끝 빗금을 뗀 주소. */
const cleanPath = (pathname?: string) => safePagePath(pathname).replace(/\/+$/, '') || '/';

/**
 * 보낼 화면 이름. **아는 공개 화면만** 통과하고 나머지(관리자·예약 확인·내 예약·내 일정 목록·/mood·모르는 주소)는 null = 안 보냄.
 * 번호가 든 주소는 번호 대신 묶음 이름을 쓴다. 묶음 이름을 다시 넣어도 같은 값이다(`beforeSend` 가 한 번 더 거친다).
 */
export function visitPageName(pathname: string): string | null {
  const path = cleanPath(pathname);
  // safePagePath 는 못 읽는 주소도 '/' 로 돌려준다 — 진짜 홈일 때만 홈으로 센다.
  if (path === '/' && !/^\/+(?:[?#]|$)/.test(pathname)) return null;
  if (FIXED_PAGES.includes(path) || published?.includes(path)) return path;
  const detail = DETAIL_PAGE.exec(path);
  if (detail) return `/${detail[1]}/:slug`;
  if (/^\/my-plans\/[^/]+$/.test(path)) return '/my-plans/:planId';
  if (/^\/s\/[^/]+$/.test(path)) return '/s/:id';
  if (/^\/community\/post\/[^/]+$/.test(path)) return '/community/post/:postId';
  return null;
}

/** 스크립트가 보내기 직전에 부른다. 스크립트는 지금 주소의 `?` 뒤를 스스로 안 지우므로 여기서 꼭 이름으로 바꾼다. */
function beforeSend<T extends { url: string }>(event: T): T | null {
  try {
    const url = new URL(event.url, window.location.origin);
    const page = allowedNow() && visitPageName(url.pathname);
    return page ? { ...event, url: url.origin + page } : null;
  } catch {
    return null;
  }
}

let started = false;
function start(): void {
  if (started) return;
  window.va = window.va || function () {
    // eslint-disable-next-line prefer-rest-params
    (window.vaq = window.vaq || []).push(arguments);
  };
  window.va('beforeSend', beforeSend); // 태그보다 먼저 줄에 서야 첫 전송부터 걸린다
  const script = document.createElement('script');
  script.src = '/_vercel/insights/script.js';
  script.dataset.disableAutoTrack = '1'; // 화면은 countPage 가 손으로 보낸다
  document.head.appendChild(script);
  started = true;
}

/** 모든 전송의 한 길. 실제로 넘겼으면 true. */
function send(type: 'pageview' | 'event', payload: (page: string) => object, pathname?: string): boolean {
  try {
    const page = visitPageName(pathname || window.location.pathname);
    if (!page || !allowedNow()) return false;
    start();
    window.va!(type, payload(page));
    return true;
  } catch {
    return false;
  }
}

/** 바로 앞에 센 주소 (메모리에만, 보내지 않음). 안 센 화면을 지나면 비워서 돌아온 것을 다시 센다. */
let lastPath = '';

/** 화면 하나. 같은 화면이 잇달아 오면(StrictMode·effect 재실행) 한 번만 센다. */
export function countPage(pathname?: string): void {
  const path = cleanPath(pathname);
  if (path === lastPath) return;
  if (!published && DETAIL_PAGE.test(path)) {
    // 받는 사이에 떠난 화면은 세지 않는다 (지금 화면의 기록을 덮거나, 떠난 뒤의 동의로 세지 않게).
    void loadPublished().then(() => { if (cleanPath(window.location.pathname) === path) countPage(path); });
    return;
  }
  lastPath = send('pageview', (page) => ({ path: page, route: page }), pathname) ? path : '';
}

/** 단추 클릭 하나. */
export function countClick(name: 'whatsapp_click' | 'quote_click' | 'book_click', placement: string): void {
  send('event', (page) => ({ name, data: { page, placement } }));
}

let sourceSent = false;
/** 홍보 링크로 온 방문. 값은 부르는 쪽(analytics.ts)이 이미 거른 것이다. 페이지를 연 동안 한 번. */
export function countSource({ utm_source, utm_campaign }: Record<string, string>): void {
  if (sourceSent || !(utm_source || utm_campaign)) return;
  sourceSent = send('event', () => ({
    name: 'visit_source',
    data: { ...(utm_source && { utm_source }), ...(utm_campaign && { utm_campaign }) },
  }));
}

// 동의 값이 바뀌면(다른 탭 포함) 그 자리에서 다시 묻는다: 유럽에서 '동의'를 누르면 지금 화면을 한 번 센다.
// 이미 센 화면이거나 세면 안 되는 값이면 아무 일도 없다.
onConsentChange(() => countPage());
