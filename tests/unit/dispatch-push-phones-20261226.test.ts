/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore. */
/** 배차 알림은 배차 화면에서 켠 폰에만 가고, 다른 알림은 지금처럼 모든 폰에 간다 (2026-12-26). 주소는 시험용 가짜다. */
import { expect, it, vi } from 'vitest';
import { fakeDb } from './helpers/fake-firestore';

const sent = vi.hoisted(() => [] as string[]);
vi.mock('web-push', () => ({ default: { setVapidDetails: () => {}, sendNotification: async (sub: any) => { sent.push(sub.endpoint); return { statusCode: 201 }; } } }));
vi.stubEnv('VAPID_PUBLIC_KEY', 'fake'); vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'fake'); vi.stubEnv('VAPID_PRIVATE_KEY', 'fake'); vi.stubEnv('VAPID_SUBJECT', 'mailto:fake@example.com');
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
const { sendPushToUser } = await import('../../api/_send-push.js');

it('dispatch 로 보내면 배차를 켠 폰만 받는다', async () => {
  const phone = (id: string, more = {}) => [`push_subscriptions/u_${id}`, { uid: 'u', endpoint: id, ...more }];
  const db = fakeDb(Object.fromEntries([phone('site'), phone('only', { dispatchOnly: true }), phone('both', { dispatchToo: true }), phone('off', { dispatchToo: false })]));
  expect((await sendPushToUser(db, 'u', { title: '새 배차', body: '' }, { dispatch: true })).sent).toBe(2);
  expect(sent.splice(0)).toEqual(['only', 'both']);
  await sendPushToUser(db, 'u', { title: '일정', body: '' });
  expect(sent).toEqual(['site', 'only', 'both', 'off']);
});
