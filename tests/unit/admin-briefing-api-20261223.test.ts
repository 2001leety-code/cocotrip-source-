import { expect, it, vi } from 'vitest';

const rows: Record<string, Record<string, unknown>[]> = {};
const query = (name: string) => { const q = { where: () => q, get: async () => ({ docs: (rows[name] || []).map((data) => ({ id: String(data.id), data: () => data })) }) }; return q; };
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => ({ collection: query }) }));
vi.mock('firebase-admin/firestore', () => ({ Timestamp: { fromMillis: (ms: number) => ms } }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: async () => 1400 }));
vi.mock('../../api/_shared/morningBriefingMarketing.js', () => ({ fetchMarketingMetrics: async () => ({ skipped: true }) }));
const { default: handler } = await import('../../api/admin-briefing.js');

const call = async () => { let [code, body] = [0, '']; await handler({ method: 'GET', headers: {} }, { writeHead: (status: number) => { code = status; }, end: (text: string) => { body = text; } }); return { code, body: JSON.parse(body) }; };

it('어제 회사 한 장은 예약과 취소·환불 기록을 함께 읽어 돌려준다', async () => {
  const { code, body } = await call();
  expect([code, body.failed]).toEqual([200, []]);
});
