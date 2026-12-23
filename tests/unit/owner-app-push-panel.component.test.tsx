/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnerAppPushPanel } from '@/components/OwnerAppPushPanel';
import { createOwnerAppPushAdapter, readOwnerAppHash, type OwnerAppPushAdapter, type OwnerAppPushResult } from '@/lib/ownerAppPush';

const ID = 'dA1b2C3d4E5f6G7h8I9j0K';
const result = (extra: Partial<OwnerAppPushResult> = {}): OwnerAppPushResult => ({ state: 'none', revision: 0, tested: false, phone: 'this', delivering: true, ...extra });
const adapter = (extra: Partial<OwnerAppPushAdapter> = {}): OwnerAppPushAdapter => ({
  status: vi.fn(async () => result()),
  register: vi.fn(async () => result({ state: 'testing', revision: 5, tested: true, test: 'SENT' })),
  confirm: vi.fn(async () => result({ state: 'on', revision: 6, tested: true })),
  resume: vi.fn(async () => result({ state: 'on', revision: 8, tested: true })),
  off: vi.fn(async () => result({ state: 'off', revision: 7, tested: true })),
  ...extra,
});
const press = async (name: string) => { fireEvent.click(await screen.findByRole('button', { name })); };
const status = () => screen.getByRole('status').textContent;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Control 앱 알림 연결 화면', () => {
  it('여는 것만으로는 아무것도 보내거나 바꾸지 않는다', async () => {
    const a = adapter();
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await screen.findByRole('button', { name: '시험 알림 받아 보기' });
    expect(a.status).toHaveBeenCalledTimes(1);
    expect(a.register).not.toHaveBeenCalled();
    expect(a.confirm).not.toHaveBeenCalled();
  });

  it('두 번 눌러 켜고, 되돌릴 수 있다', async () => {
    const a = adapter();
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await press('시험 알림 받아 보기');
    expect(a.register).toHaveBeenCalledWith(ID);
    await press('네, 떴어요');
    expect(a.confirm).toHaveBeenCalledWith(5, ID);
    await waitFor(() => expect(status()).toBe('급한 알림을 Control 앱이 직접 받고 있어요.'));
    await press('예전 방식으로 되돌리기');
    expect(a.off).toHaveBeenCalledWith(6);
    await waitFor(() => expect(status()).toContain('예전 방식'));
  });

  it('안 떴으면 켜지 않고 다시 보내게 한다', async () => {
    const a = adapter();
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await press('시험 알림 받아 보기');
    await press('안 떴거나 다른 이름이에요');
    expect(screen.getByText(/지금 알림 방식은 그대로예요/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '네, 떴어요' })).toBeNull();
    await press('시험 알림 다시 보내기');
    expect(a.register).toHaveBeenCalledTimes(2);
    expect(a.confirm).not.toHaveBeenCalled();
  });

  it('보내지 못한 까닭, 꺼진 알림, 앱 밖에서 연 경우를 쉬운 말로 알린다', async () => {
    const refused = adapter({ register: vi.fn(async () => result({ state: 'testing', revision: 5, test: 'PERMISSION_REQUIRED' })) });
    const view = render(<OwnerAppPushPanel adapter={refused} installationId={ID} alertsAllowed />);
    await press('시험 알림 받아 보기');
    expect(await screen.findByText(/구글 쪽 알림 보내기 설정/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '네, 떴어요' })).toBeNull();
    view.unmount();
    const off = render(<OwnerAppPushPanel adapter={adapter({ status: vi.fn(async () => result({ state: 'on', revision: 6, tested: true })) })} installationId={ID} alertsAllowed={false} />);
    await waitFor(() => expect(status()).toBe('이 폰에서 Control 알림이 꺼져 있어요.'));
    expect(screen.getByText(/급한 운영 알림/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /시험 알림/ })).toBeNull();
    off.unmount();
    render(<OwnerAppPushPanel adapter={adapter()} installationId="" alertsAllowed />);
    expect(await screen.findByText(/새 Control 앱을 열면/)).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('다른 폰이 받고 있으면 그렇게 말하고, 이 폰에서 시험부터 하게 한다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'on', revision: 6, tested: true, phone: 'other' })) });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await waitFor(() => expect(status()).toContain('다른 폰의 Control 앱'));
    expect(a.status).toHaveBeenCalledWith(ID);
    await press('시험 알림 받아 보기');
    await press('네, 떴어요');
    expect(a.confirm).toHaveBeenCalledWith(5, ID);
  });

  it('다른 폰의 시험에는 "네, 떴어요"를 보여 주지 않는다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'testing', revision: 5, tested: true, phone: 'other' })) });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await screen.findByRole('button', { name: '시험 알림 받아 보기' });
    expect(screen.queryByRole('button', { name: '네, 떴어요' })).toBeNull();
  });

  it('시험을 받은 뒤 알림을 끄고 다시 열면 "네, 떴어요"로 옮길 수 없다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'testing', revision: 5, tested: true })) });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed={false} />);
    await screen.findByText(/급한 운영 알림/);
    await waitFor(() => expect(a.status).toHaveBeenCalled());
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('크롬도 못 받으면 "크롬으로 받고 있어요"라고 하지 않고, 앱을 연결하게 한다', async () => {
    for (const [extra, headline] of [[{ receiver: 'none' }, '지금은 급한 알림을 받는 곳이 없어요.'], [{ receiver: 'chrome', failing: true }, '최근 급한 알림이 크롬에 잘 닿지 않았어요.']] as const) {
      for (const state of ['gone', 'off'] as const) {
        const a = adapter({ status: vi.fn(async () => result({ state, revision: 6, tested: true, ...extra })) });
        render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
        await waitFor(() => expect(status()).toBe(headline));
        await press('시험 알림 다시 보내기');
        await press('네, 떴어요');
        await waitFor(() => expect(status()).toBe('급한 알림을 Control 앱이 직접 받고 있어요.'));
        cleanup();
      }
    }
  });

  it('폰의 답을 못 받았으면 켜졌다고 하지 않고, 다시 누를 수 있다', async () => {
    const a = adapter({ confirm: vi.fn(async () => result({ state: 'testing', revision: 6, tested: true, test: 'NO_ANSWER' })) });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await press('시험 알림 받아 보기');
    await press('네, 떴어요');
    expect(await screen.findByText(/받던 곳이 그대로 받아요/)).toBeTruthy();
    expect(status()).not.toContain('직접 받고 있어요');
    await press('네, 떴어요');
    expect(a.confirm).toHaveBeenLastCalledWith(6, ID);
  });

  it('하루 사이 안 떴을 수 있는 알림을 종류와 시각으로 보여 준다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'on', revision: 6, tested: true, missed: [{ kind: 'refund', atMs: Date.parse('2026-12-23T10:05:00Z') }] })) });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    expect((await screen.findByText(/취소·환불/)).textContent).toBe('취소·환불 · 12월 23일 오후 7:05');
    expect(screen.getByText(/텔레그램에는 모두 갔어요/)).toBeTruthy();
    await press('시험 알림 다시 보내기');
    expect(await screen.findByText(/취소·환불/)).toBeTruthy();
  });

  it('알림이 앱에 계속 못 닿으면 정상이라고 하지 않는다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'on', revision: 6, tested: true, failing: true })) });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await waitFor(() => expect(status()).toBe('최근 급한 알림이 앱에 잘 닿지 않았어요.'));
    expect(screen.getByRole('button', { name: '시험 알림 다시 보내기' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '예전 방식으로 되돌리기' })).toBeTruthy();
  });

  it('사이트가 알림을 못 보내는 상태면 알리고 연결을 막는다', async () => {
    const a = adapter({
      status: vi.fn().mockResolvedValueOnce(result({ state: 'testing', revision: 5, tested: true })).mockResolvedValue(result({ state: 'testing', revision: 5, tested: true, delivering: false })),
      confirm: vi.fn(async () => result({ error: 'DELIVERY_STOPPED' })),
    });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await press('네, 떴어요');
    await waitFor(() => expect(status()).toContain('멈춰 있어요'));
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('되돌린 뒤에는 앱 밖에서도 확인했던 폰을 다시 켤 수 있다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'off', revision: 7, tested: true, phone: undefined })) });
    render(<OwnerAppPushPanel adapter={a} installationId="" alertsAllowed />);
    await press('연결했던 폰의 Control 앱으로 다시 받기');
    expect(a.resume).toHaveBeenCalledWith(7);
  });

  it('새 폰에서 알림을 거절하고 열면 예전 폰을 다시 켜는 버튼을 보여 주지 않는다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'off', revision: 7, tested: true, phone: undefined })) });
    render(<OwnerAppPushPanel adapter={a} installationId="" alertsAllowed={false} />);
    await screen.findByText(/급한 운영 알림/);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('크롬 등록이 없으면 되돌리지 않고 까닭을 알린다', async () => {
    const a = adapter({ status: vi.fn(async () => result({ state: 'on', revision: 6, tested: true })), off: vi.fn(async () => result({ error: 'CHROME_NOT_REGISTERED' })) });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await press('예전 방식으로 되돌리기');
    expect(await screen.findByText(/되돌리면 알림이 모두 끊겨요/)).toBeTruthy();
    expect(status()).toBe('급한 알림을 Control 앱이 직접 받고 있어요.');
  });

  it('다른 화면에서 바뀌었으면 지금 상태를 다시 읽는다', async () => {
    const a = adapter({
      status: vi.fn().mockResolvedValueOnce(result({ state: 'testing', revision: 5, tested: true })).mockResolvedValue(result({ state: 'on', revision: 9, tested: true })),
      confirm: vi.fn(async () => result({ error: 'STATE_CHANGED' })),
    });
    render(<OwnerAppPushPanel adapter={a} installationId={ID} alertsAllowed />);
    await press('네, 떴어요');
    await waitFor(() => expect(status()).toBe('급한 알림을 Control 앱이 직접 받고 있어요.'));
  });
});

describe('앱이 넘긴 값과 서버 답', () => {
  it('주소 끝(#)의 값만 읽고 모양이 다르면 버린다', () => {
    expect(readOwnerAppHash(`#app=${ID}&alerts=on`)).toEqual({ installationId: ID, alertsAllowed: true });
    expect(readOwnerAppHash(`#app=${ID}&alerts=off`).alertsAllowed).toBe(false);
    expect(readOwnerAppHash('#alerts=off')).toEqual({ installationId: '', alertsAllowed: false });
    for (const bad of ['', '#', '#app=', '#app=../../x', `#app=${'a'.repeat(200)}`]) expect(readOwnerAppHash(bad).installationId).toBe('');
  });

  it('로그인 값을 붙여 보내고, 실패나 이상한 답은 오류로만 본다', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, data: { state: 'on', revision: 3, tested: true, phone: 'this', delivering: true, other: 'x' } }) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false, code: 'OWNER_MISMATCH' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, data: { state: 'weird', revision: 3 } }) })
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    const a = createOwnerAppPushAdapter({ getIdToken: async () => 'fake-token' });
    expect(await a.register(ID)).toEqual({ state: 'on', revision: 3, tested: true, phone: 'this', delivering: true });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin-owner-app-push');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer fake-token');
    expect((await a.status(ID)).error).toBe('OWNER_MISMATCH');
    expect((await a.status(ID)).error).toBe('REQUEST_FAILED');
    expect((await a.status(ID)).error).toBe('REQUEST_FAILED');
  });
});
