/** 일정 메일의 지도 60일 안내: 지도가 열려 있고 이용권이 살아 있는 손님에게만 붙는다 (2026-12-23). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const env = vi.hoisted(() => ({ flag: true }));
vi.mock('../../api/_shared/runtime-flags.js', () => ({ getFailClosedRuntimeFlag: async (_db: unknown, key: string) => key === 'food_map_enabled' && env.flag }));

import { foodMapMailLine } from '../../api/_ai_core/emailNotifier.js';

const NOW = Date.parse('2027-01-10T03:00:00Z');
const bought = (status: string, activatedAt = NOW) => createFakeFirestore({ 'users/u1/aiPlannerPurchases/ORDER-1': { status, activatedAt } });
const line = (db: unknown, uid: string | null = 'u1') => foodMapMailLine({ db, uid, nowMs: NOW } as never);

beforeEach(() => { env.flag = true; });

describe('일정 메일의 지도 안내', () => {
  it('산 손님에게 끝나는 날과 여는 곳을 알린다', async () => {
    const html = await line(bought('active'));
    expect(html).toContain('60 days, open until Mar 11, 2027, 12:00');
    expect(html).toContain('https://cocotripkr.com/food-map');
    expect(html).toContain('does not renew');
  });

  it('스위치가 꺼져 있거나, 환불됐거나, 산 적이 없으면 붙이지 않는다', async () => {
    env.flag = false;
    expect(await line(bought('active'))).toBe('');
    env.flag = true;
    expect(await line(bought('refunded'))).toBe('');
    expect(await line(createFakeFirestore({}))).toBe('');
    expect(await line(bought('active'), null)).toBe('');
  });

  it('읽지 못하면 안내만 빠지고 메일은 막지 않는다', async () => {
    expect(await line({ collection: () => { throw new Error('down'); } })).toBe('');
  });
});
