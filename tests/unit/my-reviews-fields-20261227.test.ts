/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 Firestore 받침. */
// 내 후기 응답은 화면이 쓰는 칸만 담는다 (2026-12-27). 자료는 모두 지어낸 것이다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stored = {
  authorUid: 'fake-author', authorName: 'Fake Writer', authorPhotoURL: null, targetType: 'plan', targetId: 'fake-plan',
  rating: 4, text: 'fake text', photos: ['p1'], language: 'en', status: 'reported', createdAt: 1000, updatedAt: 1000,
  bookingId: 'fake-booking', driverChatId: 42, driverName: 'Fake Driver', moderatedBy: 'fake-owner@example.com', moderatedAt: 3000,
  reportReason: 'fake reason', reportedBy: 'fake-reader', reportedAt: 2000, reports: [{ reporterUid: 'fake-reader', reason: 'fake reason', createdAt: 2000 }],
};
const query: any = { where: () => query, orderBy: () => query, limit: () => query, get: async () => ({ docs: [{ id: 'r1', data: () => stored }] }) };
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => ({ collection: () => query }), initAdminApp: () => null }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, uid: 'fake-author', email: 'writer@example.com' }) }));

async function call(action: string) {
  const res: any = { writeHead(status: number) { res.status = status; return res; }, end(text: string) { res.body = text; return res; } };
  await (await import('../../api/reviews.js')).default({ method: 'POST', headers: {}, body: { action } } as any, res);
  return res;
}

describe('후기 응답에 담기는 칸', () => {
  beforeEach(() => { vi.stubEnv('VERCEL_ENV', 'preview'); });
  afterEach(() => { vi.unstubAllEnvs(); });

  const guest = ['authorName', 'authorPhotoURL', 'createdAt', 'id', 'language', 'photos', 'rating', 'targetId', 'targetType', 'text'];
  it.each([['list', guest], ['my-reviews', [...guest, 'authorUid'].sort()]])('%s 는 정한 칸만 보낸다', async (action, keys) => {
    const res = await call(action);
    expect(res.status).toBe(200);
    expect(Object.keys(JSON.parse(res.body).data.reviews[0]).sort()).toEqual(keys);
    expect(JSON.parse(res.body).data.reviews[0]).toMatchObject({ id: 'r1', targetId: 'fake-plan', photos: ['p1'], createdAt: 1000 });
    for (const hidden of ['fake-reader', 'fake reason', 'fake-owner@example.com', 'Fake Driver', 'fake-booking']) expect(res.body).not.toContain(hidden);
  });
});
