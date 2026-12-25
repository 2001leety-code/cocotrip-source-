/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 web-push. */
/** 배차 알림은 받은 주소에만 보내고, 더는 없는 주소를 알려 준다 (2026-12-26). 주소는 시험용 가짜다. */
import { expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => [] as string[]);
vi.mock('web-push', () => ({ default: { setVapidDetails: () => {}, sendNotification: async (sub: any) => { sent.push(sub.endpoint); if (sub.endpoint === 'old') throw Object.assign(new Error('gone'), { statusCode: 410 }); if (sub.endpoint === 'busy') throw Object.assign(new Error('busy'), { statusCode: 503 }); return { statusCode: 201 }; } } }));
vi.stubEnv('VAPID_PUBLIC_KEY', 'fake'); vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'fake'); vi.stubEnv('VAPID_PRIVATE_KEY', 'fake'); vi.stubEnv('VAPID_SUBJECT', 'mailto:fake@example.com');
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
const { sendPushToPhones } = await import('../../api/_send-push.js');

it('받은 주소에만 보내고, 사라진 주소만 지우라고 알린다. 잠깐 막힌 주소는 둔다', async () => {
  const phones = ['ok', 'old', 'busy'].map((endpoint) => ({ id: `id-${endpoint}`, endpoint, keys: {} }));
  expect(await sendPushToPhones(phones, { title: '새 배차', body: '' })).toEqual({ sent: 1, gone: ['id-old'] });
  expect(sent).toEqual(['ok', 'old', 'busy']);
  expect(await sendPushToPhones([], { title: '새 배차', body: '' })).toEqual({ sent: 0, gone: [] });
});
