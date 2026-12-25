// @vitest-environment jsdom
/**
 * 관리 화면 속도 (2026-12-25).
 *  - AI 플랜 품질: 플랜을 통째로 받지 않고 쓰는 칸만 받는다. 답은 통째로 받았을 때와 같아야 한다.
 *  - 관리 화면 코드: 로그인 확인과 같이 받는다. 주소와 화면이 어긋나면 엉뚱한 파일을 받게 되므로 잠근다.
 *  - 매출: 제휴 성과를 매출이 다 온 뒤에야 묻지 않는다.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

const h = vi.hoisted(() => ({
  db: null as unknown,
  user: { getIdToken: async () => 'synthetic-token' },
}));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ wrapHandler: (fn: unknown) => fn, captureError: async () => {} }));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: h.user, loading: false }) }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko', t: {}, changeLanguage: () => {} }) }));
vi.mock('../../src/lib/authFetch', () => ({ authFetch: (url: string) => fetch(url) }));

type Plan = Record<string, unknown>;
const NOW = Date.now();
const plan = (i: number, over: Plan = {}): Plan => ({
  createdAtMs: NOW - i * 3600_000,
  createdAt: new Date(NOW - i * 3600_000).toISOString(),
  input: { area: i % 2 ? 'Seoul' : 'busan', guests: 4, note: 'x'.repeat(50) },
  days: [{ stops: Array.from({ length: 20 }, () => ({ name: 'place', text: 'long text' })) }],
  qualityScore: { score: 60 + i, metrics: { tight_schedule: { count: i % 3, total: 5 }, duplicate_stops: { count: 1, total: 4 } } },
  guestEmail: `guest${i}@example.test`,
  ...over,
});
const PLANS: Plan[] = [
  plan(1), plan(2), plan(3), plan(4),
  plan(5, { isAdminBypass: true }), plan(6, { paymentSource: 'admin-bypass' }),
  plan(7, { input: undefined, area: 'Jeju' }), plan(8, { qualityScore: null }),
];

/** 진짜 저장소처럼 select 를 걸면 그 칸만 돌려준다. ignoreSelect = 예전처럼 통째로 받았을 때. */
function fakeDb({ ignoreSelect = false, broken = '' } = {}) {
  const calls = { selected: [] as string[][], full: [] as string[], counted: [] as string[], since: {} as Record<string, unknown> };
  const pick = (doc: Plan, fields: string[]) => {
    const out: Plan = {};
    for (const field of fields) {
      const [a, b] = field.split('.');
      const value = doc[a];
      if (value === undefined) continue;
      if (!b) out[a] = value;
      else if (value && typeof value === 'object' && b in value) out[a] = { [b]: (value as Plan)[b] };
    }
    return out;
  };
  const query = (name: string, fields: string[] | null) => ({
    where: (_field: string, _op: string, value: unknown) => { calls.since[name] = value; return query(name, fields); }, orderBy: () => query(name, fields), limit: () => query(name, fields),
    select: (...next: string[]) => { calls.selected.push(next); return query(name, next); },
    count: () => ({ get: async () => {
      if (name === broken) throw new Error('index missing');
      calls.counted.push(name);
      return { data: () => ({ count: { plan_complaints: 2, cs_tickets: 3, error_log: 4 }[name] }) };
    } }),
    get: async () => {
      if (!fields) calls.full.push(name);
      const docs = (name === 'plans' ? PLANS : [{}]).map((doc, i) => ({ id: `p${i}`, data: () => (fields && !ignoreSelect ? pick(doc, fields) : doc) }));
      return { docs, empty: docs.length === 0, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    },
  });
  return { calls, db: { collection: (name: string) => query(name, null) } };
}

async function qualitySummary(db: unknown) {
  h.db = db;
  const { default: handler } = await import('../../api/admin-quality-summary.js') as { default: (req: unknown, res: unknown) => Promise<unknown> };
  let status = 0;
  let text = '';
  await handler({ method: 'GET', headers: {}, query: { days: '30' } }, { writeHead: (s: number) => { status = s; }, end: (b: string) => { text = b; } });
  const body = JSON.parse(text);
  delete body.generatedAt;
  delete body.window.sinceISO;
  return { status, body };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('AI plan quality reads only what it uses', () => {
  it('gives the same answer as reading whole plans, without downloading them or the signals', async () => {
    const light = fakeDb();
    const whole = fakeDb({ ignoreSelect: true });
    const a = await qualitySummary(light.db);
    const b = await qualitySummary(whole.db);
    expect(a).toEqual(b);
    expect(a.status).toBe(200);
    expect(a.body.window).toMatchObject({ scannedTotal: 8, scoredCount: 5, excludedTestPlans: 2 });
    expect(Object.keys(a.body.byArea).sort()).toEqual(['busan', 'jeju', 'seoul']);
    expect(a.body).toMatchObject({ userReportCount: 2, csTicketCount: 3, errorLogCount: 4, _collectionMissing: [], _collectionErrors: {} });
    expect(light.calls.full).toEqual([]);
    expect(light.calls.selected).toHaveLength(1);
    expect(light.calls.selected[0]).not.toContain('days');
    expect(light.calls.counted.sort()).toEqual(['cs_tickets', 'error_log', 'plan_complaints']);
    // 저장소는 종류가 같은 값끼리만 견준다: error_log 는 숫자, 나머지는 날짜로 저장된다
    expect(typeof light.calls.since.error_log).toBe('number');
    expect(light.calls.since.cs_tickets).toBeInstanceOf(Date);
  });

  it('a signal that cannot be counted is named, and the rest is still shown', async () => {
    const { db, calls } = fakeDb({ broken: 'cs_tickets' });
    const { status, body } = await qualitySummary(db);
    expect(status).toBe(200);
    expect(body._collectionErrors).toEqual({ cs_tickets: 'index missing' });
    expect(body._collectionMissing).toEqual([]);
    expect(body.userReportCount).toBe(2);
    expect(body.csTicketCount).toBeNull(); // 못 센 것은 0 이 아니다
    expect(calls.full).toEqual([]); // 있는지 보느라 문의 본문을 받지 않는다
  });
});

describe('admin page code is asked for together with the sign-in check', () => {
  const app = read('src/App.tsx');

  it('every admin address loads the screen that its route shows', () => {
    const asked = new Map([...app.matchAll(/const (\w+) = lazy\(page\('(\/admin[^']*)'/g)].map((m) => [m[2], m[1]]));
    const shown = [...app.matchAll(/path="(\/admin[^"]*)"\s*element=\{\s*<AdminRoute>\s*<Suspense[^>]*>\s*<(\w+) \/>/g)].map((m) => [m[1], m[2]]);
    expect(shown.length).toBeGreaterThan(25);
    for (const [path, name] of shown) {
      if (path.includes(':')) continue;
      if (name === 'CommunityModerationPage') continue; // 손님 커뮤니티 묶음 안의 화면이라 따로 둔다
      expect(asked.get(path), path).toBe(name);
    }
  });

  it('main asks for it at once and does not hold the first paint for it', () => {
    const main = read('src/main.tsx');
    expect(main).toMatch(/if \(admin\) loadPage\(opened\)\?\.catch\(\(\) => \{\}\);/);
    expect(main).toMatch(/HOME_V3 && !admin && whenPageCodeLoaded/);
  });

  it('the dispatch screen no longer pulls in the animation library', () => {
    expect(read('src/pages/AdminOpsHub.tsx')).not.toMatch(/framer-motion/);
  });
});

describe('sales screen', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); });

  it('asks for the affiliate numbers while the sales are still on the way', async () => {
    const { default: AdminSales } = await import('../../src/pages/AdminSales');
    render(<MemoryRouter><AdminSales /></MemoryRouter>);
    await waitFor(() => {
      const urls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
      expect(urls.some((u) => u.startsWith('/api/admin-sales'))).toBe(true);
      expect(urls.some((u) => u.startsWith('/api/admin-posthog-affiliate'))).toBe(true);
    });
    expect(screen.getByText('데이터 불러오는 중...')).toBeInTheDocument();
  });

  it('a late answer for 30 days does not replace the 7 days that were asked for after it', async () => {
    const answers: ((days: number) => void)[] = [];
    const bucket = { usd: 0, count: 0 };
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).startsWith('/api/admin-sales') ? new Promise((ok) => {
      answers.push((usd) => ok({ ok: true, status: 200, json: async () => ({ kpi: { today: { usd, count: 1 }, week: bucket, month: bucket, ytd: bucket }, daily: [], byProduct: {}, recent: [], exchangeRate: 1450, totalBookings: 1 }) }));
    }) : new Promise(() => {}))));
    const { default: AdminSales } = await import('../../src/pages/AdminSales');
    render(<MemoryRouter><AdminSales /></MemoryRouter>);
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => answers[0](1));
    fireEvent.click(screen.getByRole('button', { name: /새로/ }));
    await waitFor(() => expect(answers).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('기간'), { target: { value: '7' } });
    await waitFor(() => expect(answers).toHaveLength(3));
    await act(async () => answers[2](777));
    await act(async () => answers[1](3030));
    expect(screen.getByText('$777.00')).toBeInTheDocument();
    expect(screen.queryByText('$3030.00')).toBeNull();
  });
});
