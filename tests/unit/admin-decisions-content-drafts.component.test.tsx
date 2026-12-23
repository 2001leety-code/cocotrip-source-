// @vitest-environment jsdom
/**
 * 2026-12-24 실제 자료: 매일 쌓인 맛집 글 초안 170여 건이 운영센터 "처리할 일 181건" 을 채우고, 최근 180건 한도 때문에
 * 결제 점검 같은 급한 카드가 안 읽힐 수 있었다. 글 초안은 세지 않고 결정할 일 화면에 접어 둔다.
 */
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

void React;

const authState = vi.hoisted(() => ({ user: { getIdToken: vi.fn(async () => 'synthetic-token') }, loading: false }));
type Row = { id: string; data: Record<string, unknown> };
const holder = vi.hoisted(() => ({ rows: [] as Row[], limits: {} as Record<string, number> }));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, uid: 'a', email: 'a@x' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/adminRecordedAiUsage.js', () => ({ loadRecordedAiUsage: async () => null }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => {
      const query = (limit = 1e9) => ({
        where: () => query(limit), orderBy: () => query(limit),
        limit: (n: number) => { holder.limits[name] = n; return query(n); },
        get: async () => ({ docs: (name === 'decision_queue' ? holder.rows : []).slice(0, limit).map((r) => ({ id: r.id, data: () => r.data })) }),
        doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }),
      });
      return query();
    },
  }),
}));

const { default: AdminDecisions } = await import('../../src/pages/AdminDecisions');
const { default: opsHandler } = await import('../../api/admin-ai-ops-center.js');

const draft = (i: number): Row => ({ id: `D${String(i).padStart(3, '0')}`, data: { type: 'content_publish', status: 'pending', title: `글 ${i}`, summary: '', link: '', createdAtMs: i } });
const audit: Row = { id: 'Z-audit', data: { type: 'payment-audit', status: 'pending', title: '결제 점검 1건', summary: '', link: '', createdAtMs: 1 } };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('content drafts do not crowd out decisions', () => {
  it('ops center: 185 drafts are not work items and do not push the payment card past the read limit', async () => {
    holder.rows = [...Array.from({ length: 185 }, (_, i) => draft(i)), audit];
    let body = '';
    await opsHandler(
      { method: 'GET', url: '/api/admin-ai-ops-center?limit=180', headers: { host: 'unit.test' } } as never,
      { writeHead: () => {}, end: (b: string) => { body = b; } } as never,
    );
    const { data } = JSON.parse(body);
    expect(data.summary.actionRequired).toBe(1);
    expect(data.workItems.map((w: { sourceRecordId: string }) => w.sourceRecordId)).toEqual(['Z-audit']);
    expect(data.sources.find((s: { key: string }) => s.key === 'decision_queue').possiblyTruncated).toBe(false);
    expect(holder.limits.bookings).toBe(180);
  });

  it('decisions page: other cards first, drafts folded with their count', async () => {
    const items = [draft(1), draft(2), audit].map((r) => ({ id: r.id, ...r.data }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => (String(url).includes('admin-decisions') ? { items } : { groups: [] }) })));
    render(<MemoryRouter><AdminDecisions /></MemoryRouter>);
    const fold = await screen.findByTestId('content-drafts');
    expect(within(fold).getByText('맛집 글 초안 2건 보기')).toBeInTheDocument();
    expect(fold).not.toHaveAttribute('open');
    expect(within(fold).queryByText('결제 점검 1건')).toBeNull();
    expect(screen.getByText('결제 점검 1건')).toBeInTheDocument();
  });
});
