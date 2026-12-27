// @vitest-environment jsdom
// 마이페이지 "일정 완성 알림" 끄기. 저장소와 브라우저만 가짜이고, 읽고 쓰는 길(src/lib/pushRecord.ts)은 진짜다.
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ store: new Map<string, Record<string, unknown>>(), setDoc: vi.fn(), read: vi.fn(), unsubscribe: vi.fn(), getSubscription: vi.fn() }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'), setDoc: m.setDoc, getDoc: m.read, getDocFromServer: m.read, serverTimestamp: () => 'now',
}));
import { GuestAlertSwitch } from '@/components/GuestAlertSwitch';
import { hasRecord, stopGuestAlerts } from '@/lib/pushRecord';

const ENDPOINT = 'https://push.example.invalid/device';
const PHONE = btoa(ENDPOINT).slice(-32);
const recordOf = (uid: string) => `push_subscriptions/${uid}_${PHONE}`;
const flush = () => new Promise((done) => setTimeout(done, 30));

beforeEach(() => {
  vi.clearAllMocks();
  m.store.clear();
  m.store.set(recordOf('guest'), { uid: 'guest', endpoint: ENDPOINT });
  m.setDoc.mockImplementation(async (path: string, value: Record<string, unknown>) => { m.store.set(path, value); });
  m.read.mockImplementation(async (path: string) => ({ exists: () => m.store.has(path), data: () => m.store.get(path) }));
  // 예전 열쇠로 켠 주소에도 열쇠 칸(options)이 없을 수 있다
  m.getSubscription.mockResolvedValue({ toJSON: () => ({ endpoint: ENDPOINT }), unsubscribe: m.unsubscribe });
  vi.stubGlobal('Notification', { permission: 'granted' });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: m.getSubscription } }) } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('마이페이지 일정 완성 알림 끄기', () => {
  it('켜 둔 브라우저에 켜짐으로 보이고, 누르면 이 손님의 기록에서 주소를 뺀다', async () => {
    render(<GuestAlertSwitch uid="guest" language="en" />);
    const row = await screen.findByRole('switch', { name: 'Itinerary alerts' });
    expect(row).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(row);
    await waitFor(() => expect(row).toHaveAttribute('aria-checked', 'false'));
    expect(m.store.get(recordOf('guest'))).toEqual({ uid: 'guest', updatedAt: 'now' });
    expect(screen.getByRole('status')).toHaveTextContent('We no longer send itinerary alerts to this browser.');
  });

  it('브라우저의 알림 주소는 그대로 둔다: 같은 주소로 배차 알림을 받는 기사님이 있다', async () => {
    render(<GuestAlertSwitch uid="guest" language="en" />);
    fireEvent.click(await screen.findByRole('switch'));
    await waitFor(() => expect(m.setDoc).toHaveBeenCalledTimes(1));
    expect(m.unsubscribe).not.toHaveBeenCalled();
  });

  it('끈 뒤에 다시 들어오면 보이지 않는다: 주소를 비운 기록은 꺼진 것이다', async () => {
    await stopGuestAlerts('guest');
    expect(await hasRecord('guest', PHONE)).toBe(false);
    const { container } = render(<GuestAlertSwitch uid="guest" language="en" />);
    await flush();
    expect(container).toBeEmptyDOMElement();
  });

  it('켠 적 없는 손님, 알림을 막은 폰, 알림이 안 되는 브라우저, 확인하지 못한 때에는 보이지 않는다', async () => {
    const hidden = async (uid = 'guest') => {
      const { container, unmount } = render(<GuestAlertSwitch uid={uid} language="en" />);
      await flush();
      expect(container).toBeEmptyDOMElement();
      unmount();
    };
    await hidden('someone-else');
    m.read.mockRejectedValueOnce(new Error('offline'));
    await hidden();
    m.getSubscription.mockResolvedValueOnce(null);
    await hidden();
    vi.stubGlobal('Notification', { permission: 'denied' });
    await hidden();
    vi.stubGlobal('Notification', undefined);
    await hidden();
  });

  it('서버가 받지 못하면 켜짐 그대로 두고 다시 눌러 달라고 하며, 다시 누르면 꺼진다', async () => {
    m.setDoc.mockRejectedValueOnce(new Error('permission-denied'));
    render(<GuestAlertSwitch uid="guest" language="ko" />);
    const row = await screen.findByRole('switch');
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('끄지 못했어요. 다시 눌러 주세요.'));
    expect(row).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(row);
    await waitFor(() => expect(row).toHaveAttribute('aria-checked', 'false'));
  });

  it('통신이 끊겨 답이 없으면 끝없이 기다리지 않는다', async () => {
    m.setDoc.mockReturnValueOnce(new Promise(() => {}));
    await expect(stopGuestAlerts('guest', 20)).rejects.toThrow('timeout');
  });

  it('끄는 중에 또 눌러도, 꺼진 뒤에 눌러도 한 번만 쓴다', async () => {
    let done = () => {};
    m.setDoc.mockReturnValueOnce(new Promise<void>((resolve) => { done = resolve; }));
    render(<GuestAlertSwitch uid="guest" language="en" />);
    const row = await screen.findByRole('switch');
    fireEvent.click(row);
    await waitFor(() => expect(m.setDoc).toHaveBeenCalledTimes(1));
    fireEvent.click(row);
    done();
    await waitFor(() => expect(row).toHaveAttribute('aria-checked', 'false'));
    fireEvent.click(row);
    await flush();
    expect(m.setDoc).toHaveBeenCalledTimes(1);
  });

  it.each([['ko', '일정 완성 알림', '켜짐', '꺼짐'], ['en', 'Itinerary alerts', 'On', 'Off'], ['ja', '旅程完成のお知らせ', 'オン', 'オフ'], ['zh', '行程完成提醒', '已开启', '已关闭']] as const)('%s 말로 나온다', async (language, label, on, off) => {
    render(<GuestAlertSwitch uid="guest" language={language} />);
    const row = await screen.findByRole('switch', { name: label });
    expect(row).toHaveTextContent(on);
    fireEvent.click(row);
    await waitFor(() => expect(row).toHaveTextContent(off));
  });
});
