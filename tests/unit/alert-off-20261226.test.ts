// @vitest-environment jsdom
// 손님 "알림 받기"를 끄는 길. 예전에는 기록부터 지우려다 저장 규칙에 막혀(firestore.rules: 본인 지우기도 거부) 알림이 꺼지지 않았다.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePushSubscription } from '@/hooks/usePushSubscription';
import { sendPushToUser } from '../../api/_send-push.js';

const m = vi.hoisted(() => {
  process.env.VAPID_PUBLIC_KEY = 'test-public'; // api/_send-push.js 는 불러올 때 한 번 읽는다
  process.env.VAPID_PRIVATE_KEY = 'test-private';
  return { steps: [] as string[], getSubscription: vi.fn(), unsubscribe: vi.fn(), setDoc: vi.fn(), send: vi.fn() };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'guest' } }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'), setDoc: m.setDoc, serverTimestamp: () => 'now',
  deleteDoc: () => Promise.reject(new Error('permission-denied')),
}));
vi.mock('web-push', () => ({ default: { setVapidDetails: vi.fn(), sendNotification: m.send } }));

const ENDPOINT = 'https://push.example.invalid/device';
const RECORD = `push_subscriptions/guest_${btoa(ENDPOINT).slice(-32)}`;

beforeEach(() => {
  vi.clearAllMocks();
  m.steps.length = 0;
  m.unsubscribe.mockImplementation(async () => { m.steps.push('phone'); return true; });
  m.setDoc.mockImplementation(async () => { m.steps.push('record'); });
  m.getSubscription.mockResolvedValue({ toJSON: () => ({ endpoint: ENDPOINT }), unsubscribe: m.unsubscribe });
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription: m.getSubscription } }) } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function turnOff() {
  const { result } = renderHook(() => usePushSubscription());
  let off = false;
  await act(async () => { off = await result.current.disable(); });
  expect(result.current.busy).toBe(false);
  return off;
}

describe('손님 알림 끄기', () => {
  it('폰의 주소를 먼저 없애고, 기록에서 주소와 기기 이름을 뺀다', async () => {
    expect(await turnOff()).toBe(true);
    await waitFor(() => expect(m.steps).toEqual(['phone', 'record']));
    expect(m.setDoc).toHaveBeenCalledWith(RECORD, { uid: 'guest', updatedAt: 'now' });
  });

  it('기록을 못 고쳐도, 쓰기가 끝나지 않아도 알림은 꺼진다', async () => {
    m.setDoc.mockRejectedValueOnce(new Error('permission-denied'));
    expect(await turnOff()).toBe(true);
    await waitFor(() => expect(console.error).toHaveBeenCalledWith('[push] record not cleared'));
    m.setDoc.mockReturnValueOnce(new Promise(() => {}));
    expect(await turnOff()).toBe(true);
    expect(m.unsubscribe).toHaveBeenCalledTimes(2);
  });

  it('폰이 못 끄면 꺼졌다고 하지 않고 기록도 그대로 둔다', async () => {
    m.unsubscribe.mockRejectedValueOnce(new Error('no'));
    expect(await turnOff()).toBe(false);
    expect(m.setDoc).not.toHaveBeenCalled();
  });

  it('이미 꺼진 폰이면 그대로 꺼짐이다', async () => {
    m.getSubscription.mockResolvedValueOnce(null);
    expect(await turnOff()).toBe(true);
    expect(m.setDoc).not.toHaveBeenCalled();
  });
});

describe('끈 기록은 서버가 지운다', () => {
  it('주소가 없는 기록에는 보내지 않고 지우며, 켜 둔 다른 폰에는 그대로 보낸다', async () => {
    const offRef = { delete: vi.fn(async () => {}) };
    const onRef = { delete: vi.fn(async () => {}) };
    const docs = [
      { ref: offRef, data: () => ({ uid: 'guest', updatedAt: 1 }) },
      { ref: onRef, data: () => ({ uid: 'guest', endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }) },
    ];
    m.send.mockResolvedValue({});
    const sent = await sendPushToUser({ collection: () => ({ where: () => ({ get: async () => ({ docs }) }) }) }, 'guest', { title: 't', body: 'b' });
    expect(sent).toMatchObject({ sent: 1, total: 1, expired: 1 });
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(offRef.delete).toHaveBeenCalledTimes(1);
    expect(onRef.delete).not.toHaveBeenCalled();
  });
});
