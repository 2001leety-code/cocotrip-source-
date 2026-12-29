/* eslint-disable react-refresh/only-export-components -- 시험 도우미다. 화면에 싣지 않는다. */
// 관리 앱의 모든 화면을 지어낸 자료로 채우고, 보이는 단추와 링크를 하나씩 새로 연 화면에서 눌러 본다.
//  1. 눌렀는데 아무 일도 없는 단추가 있으면 안 된다(이미 고른 갈래만 예외).
//  2. 링크는 있는 화면으로, 지금 보는 곳이 아닌 데로 가야 한다. '결정할 일'의 '보러 가기'가 결정할 일 자신을 가리켜 눌러도 그대로였다.
import React, { useLayoutEffect } from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { forgetJobs } from '@/lib/jobs';
import { forgetReadAgain } from '@/lib/readAgain';

void React;
type Row = { id: string; data: Record<string, unknown> };
const filled = JSON.parse(readFileSync('tests/fixtures/control-filled-20261228.json', 'utf8')) as { now: number; api: Record<string, { status: number; body: unknown }>; store: Record<string, Row[]> };
const seen = vi.hoisted(() => ({ calls: 0, reads: 0, writes: 0, fail: false, wait: 0, store: {} as Record<string, { id: string; data: Record<string, unknown> }[]> }));
const auth = vi.hoisted(() => ({ user: { email: 'admin@example.test', uid: 'admin', displayName: null, getIdToken: async () => 'token', getIdTokenResult: async () => ({ claims: {}, authTime: new Date().toISOString() }) }, loading: false, error: null, signOut: async () => undefined }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('@/lib/authFetch', () => ({ authFetch: (url: string, init?: RequestInit) => fetch(url, init) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => undefined }));
vi.mock('sonner', () => { const say = () => { seen.calls += 1; }; return { Toaster: () => null, toast: Object.assign(say, { success: say, error: say, info: say, warning: say, message: say, loading: say, dismiss: () => undefined }) }; });
vi.mock('firebase/firestore', () => {
  const time = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000), nanoseconds: 0 });
  const live = (value: unknown): unknown => (Array.isArray(value) ? value.map(live) : value && typeof value === 'object' ? ('__ts' in value ? time((value as { __ts: number }).__ts) : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, live(item)]))) : value);
  const snap = (name: string) => { seen.reads += 1; if (seen.fail) throw new Error('permission-denied'); const docs = (seen.store[name] || []).map((row) => ({ id: row.id, ref: { name, id: row.id }, exists: () => true, data: () => live(row.data) })); return { docs, size: docs.length, empty: !docs.length, forEach: (each: (d: unknown) => void) => docs.forEach(each), metadata: { fromCache: false } }; };
  const one = (ref: { name: string; id: string }) => { const row = (seen.store[ref.name] || []).find((item) => item.id === ref.id); return { id: ref.id, exists: () => Boolean(row), data: () => (row ? live(row.data) : undefined) }; };
  const wrote = async () => { seen.calls += 1; seen.writes += 1; return { id: 'new' }; };
  return {
    collection: (_db: unknown, ...path: string[]) => ({ name: path.join('/') }), query: (source: unknown) => source, where: () => ({}), orderBy: () => ({}), limit: () => ({}), startAfter: () => ({}), serverTimestamp: () => null, documentId: () => '__name__', increment: () => 1,
    doc: (_db: unknown, ...path: string[]) => ({ name: path.slice(0, -1).join('/'), id: path[path.length - 1] }), Timestamp: { fromDate: (d: Date) => time(d.getTime()), now: () => time(Date.now()), fromMillis: time },
    addDoc: wrote, updateDoc: wrote, setDoc: wrote, deleteDoc: wrote, writeBatch: () => ({ set: () => undefined, update: () => undefined, delete: () => undefined, commit: wrote }),
    getDoc: async (ref: { name: string; id: string }) => one(ref), getDocFromServer: async (ref: { name: string; id: string }) => one(ref), getDocs: async (source: { name: string }) => snap(source.name), getDocsFromServer: async (source: { name: string }) => snap(source.name), getCountFromServer: async (source: { name: string }) => ({ data: () => ({ count: snap(source.name).size }) }),
    onSnapshot: (source: { name: string }, ...rest: unknown[]) => { seen.reads += 1; const [next, failed] = rest.filter((item) => typeof item === 'function') as ((s: unknown) => void)[]; let on = true; queueMicrotask(() => { if (on) act(() => { if (seen.fail) failed?.(new Error('permission-denied')); else next(snap(source.name)); }); }); return () => { on = false; }; },
    runTransaction: async (_db: unknown, work: (tx: unknown) => Promise<unknown>) => { seen.calls += 1; return work({ get: async (ref: { name: string; id: string }) => one(ref), set: () => undefined, update: () => undefined, delete: () => undefined }); },
  };
});
vi.mock('firebase/storage', () => ({ getStorage: () => ({}), ref: () => ({}), uploadBytes: async () => ({}), getDownloadURL: async () => '' }));

/** 화면마다 실제 화면 코드. 주소는 관리 앱에서 여는 그대로. */
const SCREENS: [name: string, path: string, load: () => Promise<React.ComponentType>][] = [
  ['결정할 일', '/admin/decisions', async () => (await import('@/pages/AdminDecisions')).default],
  ['오늘', '/admin/ai-center', async () => (await import('@/pages/AdminGlance')).default],
  ['전체 메뉴', '/admin', async () => (await import('@/pages/Admin')).default],
  ['모든 예약', '/admin/all-bookings', async () => (await import('@/pages/AdminAllBookings')).default],
  ['신청과 문의', '/admin/claims', async () => (await import('@/pages/AdminClaims')).default],
  ['안 맞는 결제', '/admin/payment-reviews', async () => (await import('@/pages/AdminPaymentReviews')).default],
  ['결제', '/admin/payments', async () => (await import('@/pages/AdminPayments')).default],
  ['후기', '/admin/reviews', async () => (await import('@/pages/AdminReviews')).default],
  ['커뮤니티', '/admin/community', async () => (await import('@/pages/CommunityPage')).CommunityModerationPage],
  ['플랜 찾기', '/admin/plans', async () => (await import('@/pages/AdminPlans')).default],
  ['번역', '/admin/translations', async () => (await import('@/pages/AdminTranslations')).default],
  ['봇 가르치기', '/admin/teach', async () => (await import('@/pages/AdminTeach')).default],
  ['AI 플랜 품질', '/admin/quality', async () => (await import('@/pages/AdminQualityDashboard')).default],
  ['쿠폰 통계', '/admin/promo-stats', async () => (await import('@/pages/AdminPromoStats')).default],
  ['예약 달력', '/admin/calendar', async () => (await import('@/pages/AdminCalendar')).default],
  ['지역 코스', '/admin/zone-courses', async () => (await import('@/pages/AdminZoneCourses')).default],
  ['통계', '/admin/analytics', async () => (await import('@/pages/AdminAnalytics')).default],
  ['정산과 복구', '/admin/reconciliation', async () => (await import('@/pages/AdminReconciliation')).default],
  ['매출', '/admin/sales', async () => (await import('@/pages/AdminSales')).default],
  ['쿠폰 보내기', '/admin/coupons', async () => (await import('@/pages/AdminCoupons')).default],
  ['방문과 결제', '/admin/ops?tab=funnel', async () => (await import('@/pages/AdminOpsHub')).default],
  ['정산', '/admin/ops?tab=profit', async () => (await import('@/pages/AdminOpsHub')).default],
  ['기사 연락', '/admin/ops?tab=telegram', async () => (await import('@/pages/AdminOpsHub')).default],
  ['배차 시간표', '/admin/ops?tab=dispatch', async () => (await import('@/pages/AdminOpsHub')).default],
  ['리뷰와 문의', '/admin/ops?tab=review', async () => (await import('@/pages/AdminOpsHub')).default],
  ['어제 한 장', '/admin/briefing', async () => (await import('@/pages/AdminBriefing')).default],
  ['투어 가능한 날', '/admin/availability', async () => (await import('@/pages/AdminTourAvailability')).default],
  ['상품 관리', '/admin/products', async () => (await import('@/pages/AdminProducts')).default],
];

const ROUTES = [...readFileSync('src/App.tsx', 'utf8').matchAll(/path="(\/[^"]*)"/g)].map((m) => new RegExp(`^${m[1].replace(/\/\*$/, '(/.*)?').replace(/:[^/]+/g, '[^/]+')}$`));
const known = (href: string) => ROUTES.some((route) => route.test(href.split(/[?#]/)[0]));
const same = (href: string, here: string) => { const a = new URL(href, 'http://x'), b = new URL(here, 'http://x'); for (const url of [a, b]) if (url.searchParams.get('view') === 'short') url.searchParams.delete('view'); return a.pathname === b.pathname && String(a.searchParams) === String(b.searchParams) && !a.hash; };

let where = '';
function Where() { const at = useLocation(); useLayoutEffect(() => { where = at.pathname + at.search + at.hash; }, [at]); return null; }
const outside = { opened: 0, copied: 0, asked: 0, scrolled: 0, saved: 0 };

type Item = { box: string; tag: string; label: string; row: boolean; el: HTMLElement; /** 이름이 같아도 다른 곳으로 가는 링크는 다른 것으로 센다 */ key: string };
const words = (text: string | null) => (text || '').replace(/\s+/g, ' ').trim();
const blanks = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]), textarea')].filter((el) => !el.closest('dialog:not([open]), [hidden]') && !el.readOnly && !el.matches(':disabled') && !el.closest('details:not([open])'));
const wordFor = (el: HTMLInputElement) => ({ email: 'mia@example.com', number: '3', date: '2027-01-05', time: '09:00', 'datetime-local': '2027-01-05T09:00', month: '2026-12', tel: '01000001234', url: 'https://example.com/a.jpg' } as Record<string, string>)[el.type] || (/이메일|메일|@/.test(`${el.placeholder}${el.getAttribute('aria-label')}`) ? 'mia@example.com' : '시험으로 적은 글');
/** 지금 손이 닿는 것. 창이 열려 있으면 맨 위 창 안만. */
function reach(): Item[] {
  const boxes = [...document.querySelectorAll<HTMLElement>('dialog[open], [role=dialog]')];
  const root = boxes.length ? boxes[boxes.length - 1] : document.body;
  const box = boxes.length ? words(root.getAttribute('aria-label')) || 'dialog' : '';
  const found = [...root.querySelectorAll<HTMLElement>('button, a[href], summary, select')].filter((el) => {
    const folded = el.closest('details:not([open])');
    return !el.closest('[inert], [hidden], [aria-hidden=true], dialog:not([open])') && (!folded || (el.tagName === 'SUMMARY' && el.parentElement === folded && !folded.parentElement?.closest('details:not([open])')));
  }).map((el) => ({ box: box.replace(/[\d,.:/]+/g, '#'), tag: el.tagName, label: words(el.getAttribute('aria-label') || el.textContent).slice(0, 80), row: /\bcs-row\b/.test(el.className), el, key: '' })).map((item) => ({ ...item, key: `${item.label}¦${item.el.getAttribute('href') || ''}` }));
  return blanks(root).length ? [...found, { box: found[0]?.box || '', tag: 'FILL', label: '칸 채우기', row: false, el: root, key: '칸 채우기' }] : found;
}
const sign = (item: Item) => [item.box, item.tag, item.row ? '줄' : item.label.replace(/[\d,.:/]+/g, '#')].join('¦');
const off = (el: HTMLElement) => el.matches(':disabled, [aria-disabled=true]');
const chosen = (el: HTMLElement) => ['aria-selected', 'aria-pressed', 'aria-current'].some((name) => /^(true|page)$/.test(el.getAttribute(name) || ''));
const values = () => [...document.querySelectorAll<HTMLInputElement>('input, select, textarea')].map((el) => (el.type === 'checkbox' ? String(el.checked) : el.value)).join('|');
const picture = () => JSON.stringify([where, document.body.innerHTML, values(), seen.calls, outside]);

const breathe = (ms = 0) => act(async () => { await new Promise((next) => { setTimeout(next, ms); }); });
/** 읽는 일이 끝나 화면이 더 바뀌지 않을 때까지 */
async function settle() { let last = ''; for (let i = 0, still = 0; i < 60 && still < 4; i += 1) { await breathe(i < 3 ? 0 : 6); const now = document.body.innerHTML; still = now === last ? still + 1 : 0; last = now; } }
async function touch(item: Item) {
  await act(async () => {
    if (item.tag === 'SELECT') { const box = item.el as HTMLSelectElement; const other = [...box.options].find((option) => option.value !== box.value && !option.disabled); if (other) fireEvent.change(box, { target: { value: other.value } }); return; }
    if (item.tag === 'FILL') { for (const el of blanks(item.el)) fireEvent.change(el, { target: { value: wordFor(el) } }); return; }
    if (item.tag === 'SUMMARY') { const fold = item.el.parentElement as HTMLDetailsElement; fold.open = !fold.open; return; }
    fireEvent.click(item.el, { detail: 0 });
    if (item.el.textContent?.startsWith('한 번 더 누르면 돼요')) fireEvent.click(item.el, { detail: 0 });
  });
  await settle();
}
async function open(Page: React.ComponentType, path: string) {
  cleanup(); forgetJobs(); forgetReadAgain(); localStorage.clear(); sessionStorage.clear(); localStorage.setItem('cocotrip.controlHome', 'glance');
  window.history.replaceState(null, '', path);
  await act(async () => { render(<LanguageProvider scope="admin"><MemoryRouter initialEntries={[path]}><Where /><Routes><Route path={path.split('?')[0]} element={<Page />} /><Route path="*" element={<p>다른 화면</p>} /></Routes></MemoryRouter></LanguageProvider>); });
  await settle();
}

beforeEach(() => {
  seen.fail = false; seen.wait = 0;
  seen.store = structuredClone(filled.store);
  vi.useFakeTimers({ toFake: ['Date'], now: filled.now });
  vi.stubEnv('VITE_ADMIN_EMAIL', 'admin@example.test');
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  Element.prototype.scrollIntoView = () => { outside.scrolled += 1; };
  Element.prototype.scrollTo = (() => { outside.scrolled += 1; }) as typeof Element.prototype.scrollTo;
  vi.stubGlobal('scrollTo', () => { outside.scrolled += 1; });
  vi.stubGlobal('confirm', () => { outside.asked += 1; return true; });
  vi.stubGlobal('prompt', () => { outside.asked += 1; return '3'; });
  vi.stubGlobal('alert', () => { outside.asked += 1; });
  vi.stubGlobal('open', () => { outside.opened += 1; return null; });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  URL.createObjectURL = () => { outside.saved += 1; return 'blob:x'; }; URL.revokeObjectURL = () => undefined;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { outside.copied += 1; } } });
  Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { outside.copied += 1; } });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    seen.calls += 1; if (init.method && init.method !== 'GET' && !String(init.body).includes('"admin-list"')) /* 후기 목록은 POST 로 읽는다 */ seen.writes += 1; else seen.reads += 1;
    if (seen.fail) { await new Promise((next) => { setTimeout(next, seen.wait); }); return new Response(JSON.stringify({ ok: false, error: '못 읽음' }), { status: 500, headers: { 'Content-Type': 'application/json' } }); }
    const method = init.method || 'GET'; const url = String(input).replace(/^https?:\/\/[^/]+/, '');
    if (/[?&]planId=/.test(url) && !filled.api[`${method} ${url}`]) return new Response(JSON.stringify({ ok: false, error: 'Plan not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    const told = filled.api[`${method} ${url}`] || (method === 'GET' || url.startsWith('/api/admin-dispatch-members') ? Object.entries(filled.api).find(([key]) => key.split('?')[0] === `GET ${url.split('?')[0]}`)?.[1] : undefined) || { status: 200, body: { ok: true, data: {} } };
    return new Response(JSON.stringify(told.body), { status: told.status, headers: { 'Content-Type': 'application/json' } });
  }));
  for (const name of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, name).mockImplementation(() => undefined);
});
afterEach(async () => { cleanup(); forgetJobs(); forgetReadAgain(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); await new Promise((next) => { setTimeout(next, 30); }); });

/** 다시 읽는 단추가 없는 화면. 열 때 읽는 것이 없거나(플랜 찾기, 쿠폰 보내기), 늘 이어서 듣거나, 다시 열라고 글로 말한다. */
const ALWAYS_LIVE = ['플랜 찾기', '쿠폰 보내기', '기사 연락', '배차 시간표', '방문과 결제', '전체 메뉴'];
const DEEP = 3;
/** 이 이름의 화면들을 눌러 본다. 오래 걸려 시험 파일 셋이 나눠 부른다. */
export function pressScreens(part: number, of: number) {
  describe('채운 화면의 모든 단추', () => {
    it.each(SCREENS.filter((_, i) => i % of === part))('%s: 눌러서 아무 일도 없는 단추가 없고, 링크는 있는 다른 화면으로 간다', async (_name, path, load) => {
      const Page = await load();
      const met = new Map<string, Set<string>>(); const dead: string[] = []; let pressed = 0;
      const line: Item[][] = []; const rows = _name === '결정할 일' ? 20 : 2; // 카드 종류마다 갈 곳이 달라 결정할 일은 줄을 다 연다
      const add = (way: Item[]) => { for (const item of reach()) { const key = sign(item); const names = met.get(key) || new Set<string>(); if (off(item.el) || names.has(item.key) || names.size >= (item.row || (item.tag === 'A' && rows > 2) ? rows : 1)) continue; met.set(key, names.add(item.key)); line.push([...way, item]); } };
      await open(Page, path); add([]);
      expect(line.length, '단추가 하나도 안 보임').toBeGreaterThan(0);
      while (line.length) {
        const way = line.shift()!; await open(Page, path);
        let last: Item | undefined;
        for (const step of way) { last = reach().find((item) => sign(item) === sign(step) && item.key === step.key) || reach().find((item) => sign(item) === sign(step)); if (!last || step === way[way.length - 1]) break; await touch(last); }
        if (!last) continue; // 앞 단추를 누른 뒤의 자료가 달라져 다시 못 찾은 것
        const name = way.map((item) => item.label.slice(0, 30)).join(' > '); const here = where;
        if (last.tag === 'A') {
          const href = last.el.getAttribute('href')!;
          if (href.startsWith('/')) { if (!known(href)) dead.push(`${name}: 없는 화면 ${href}`); if (same(href, here) && !chosen(last.el)) dead.push(`${name}: 지금 보는 화면 ${href}`); } else if (!/^(https:|tel:|mailto:|sms:|blob:|#)/.test(href)) dead.push(`${name}: 이상한 주소 ${href}`);
          pressed += 1; if (!href.startsWith('/') || last.el.getAttribute('target') === '_blank') continue;
        }
        if (chosen(last.el)) { pressed += last.tag === 'A' ? 0 : 1; continue; }
        const before = picture(); await touch(last); if (last.tag !== 'A' && last.tag !== 'FILL') pressed += 1;
        // 빈 칸이 있으면 브라우저가 '이 칸을 채워 주세요' 하고 짚어 준다. 그것은 아무 일도 없는 것이 아니다.
        const asks = last.el instanceof HTMLButtonElement && last.el.type === 'submit' && last.el.form?.checkValidity() === false;
        if (picture() === before && last.tag !== 'FILL' && !asks) dead.push(`${name}: 아무 일도 없음`);
        if (way.length < DEEP && where.split('?')[0] === here.split('?')[0]) add(way);
      }
      expect(dead).toEqual([]);
      expect(pressed).toBeGreaterThan(1);
      if (process.env.SHOW_PRESSED) process.stdout.write(`${_name} ${pressed}\n`);
    }, 60_000);
    it.each(SCREENS.filter((_, i) => i % of === part))('%s: 자료를 못 읽었을 때도 다시 읽는 단추가 눌린 티가 난다', async (_name, path, load) => {
      const Page = await load(); seen.fail = true; await open(Page, path);
      const again = () => reach().filter((item) => item.tag === 'BUTTON' && /다시 (읽기|불러오기|확인)|새로고침/.test(item.label) && !off(item.el));
      const quiet: string[] = [];
      expect(again().length > 0, '다시 읽는 단추가 있나').toBe(!ALWAYS_LIVE.includes(_name));
      for (let i = 0; i < again().length && i < 4; i += 1) {
        await open(Page, path); const item = again()[i]; if (!item) break;
        const before = document.body.innerHTML; const reads = seen.reads; const writes = seen.writes; seen.wait = 60;
        await act(async () => { fireEvent.click(item.el, { detail: 0 }); }); await breathe(10); // 서버가 답하기 전. 손가락을 뗀 바로 그때 무엇이든 달라져 있어야 한다.
        if (document.body.innerHTML === before) quiet.push(item.label);
        if (seen.reads === reads) quiet.push(`${item.label}: 읽으러 가지 않음`);
        if (seen.writes !== writes) quiet.push(`${item.label}: 읽지 않고 고침`);
        seen.wait = 0; await breathe(80);
      }
      expect(quiet).toEqual([]);
    }, 30_000);
  });
}

/** '결정할 일'에서 '보러 가기'를 누르면 정말 그 예약, 그 플랜이 열리는가. 주소만 맞고 딴것이 열리면 남의 예약을 고친다. */
export function followCards() {
  describe('보러 가기의 끝', () => {
    it('카드와 챙길 일의 주소마다 그 번호가 열리거나, 못 찾았다고 말한다', async () => {
      const Decisions = await SCREENS[0][2](); const goes = new Map<string, string>();
      for (const tab of [0, 1]) {
        await open(Decisions, '/admin/decisions'); await touch(reach().filter((item) => /(확인할|챙길) 일/.test(item.label) && item.el.closest('[role=tablist], .cs-tabs'))[tab]);
        const rows = reach().filter((item) => item.row).length;
        for (let i = 0; i < rows; i += 1) {
          await open(Decisions, '/admin/decisions'); await touch(reach().filter((item) => /(확인할|챙길) 일/.test(item.label) && item.el.closest('[role=tablist], .cs-tabs'))[tab]); await touch(reach().filter((item) => item.row)[i]);
          for (const item of reach()) { const href = item.el.getAttribute('href') || ''; if (item.tag === 'A' && /[?](focus|find)=/.test(href)) goes.set(href, words(document.querySelector('dialog[open]')?.textContent || '')); }
        }
      }
      // 어느 카드가 누구를 여는지까지 맞춘다. 주소만 있으면 된다고 보면 남의 플랜이 열려도 모른다.
      const about = (href: string) => goes.get(href) || '';
      expect(about('/admin/plans?find=DEMOPLAN1')).toContain('pc1');
      expect(about('/admin/plans?find=DEMOPLAN2')).toContain('플랜이 아직 안 나왔어요');
      for (const id of ['7DEMO100', '7DEMO102']) expect(about(`/admin/all-bookings?focus=${id}`)).toContain(id);
      expect(goes.size).toBe(5); // 위 넷과 목록에 없는 예약 하나
      const wrong: string[] = [];
      for (const href of goes.keys()) {
        const [path, id] = href.split(/[?]\w+=/); const Page = await SCREENS.find((screen) => screen[1] === path)![2]();
        const known = path === '/admin/plans' ? Boolean(filled.api[`GET /api/admin-plan-lookup?planId=${id}`]) : JSON.stringify(filled.api['GET /api/admin-all-bookings?limit=200'].body).includes(`"${id}"`);
        await open(Page, href);
        const box = document.querySelector('dialog[open]'); const said = document.body.textContent || '';
        if (known ? !box?.textContent?.includes(id) : Boolean(box) || !/못 찾|not found|없/.test(said)) wrong.push(`${href}: ${words(box ? box.textContent : said).slice(0, 80)}`);
      }
      expect(wrong).toEqual([]);
    }, 60_000);
  });
}
