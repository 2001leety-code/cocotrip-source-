// @vitest-environment jsdom
// 잠긴 화면은 안의 자료를 그리지 않고, 지문이 안 되면 다른 길 둘이 늘 보인다.
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
configure({ asyncUtilTimeout: 10_000 }); // 느린 컴퓨터에서는 잠금 화면 파일을 처음 읽는 데 1초가 넘는다
vi.mock('@/lib/firebase-auth', () => ({ auth: {} }));
const account = { email: 'owner@example.com', getIdToken: async () => 't' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: account, loading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko' }) }));
const startAuthentication = vi.fn();
vi.mock('@simplewebauthn/browser', () => ({ startAuthentication: (...args: unknown[]) => startAuthentication(...args), startRegistration: vi.fn(), browserSupportsWebAuthn: () => true }));

type Answer = { status?: number; body: object };
let answers: Record<string, Answer>;
const sent: { op: string; code?: string }[] = [];
const server = vi.fn(async (_url: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : { op: 'status' };
  sent.push(body);
  const { status = 200, body: answer } = answers[body.op] || { status: 400, body: { ok: false, code: 'UNKNOWN_OP' } };
  return new Response(JSON.stringify({ ok: status < 400, ...answer }), { status });
});

HTMLDialogElement.prototype.showModal = function open() { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); sent.length = 0; answers = {};
  startAuthentication.mockReset();
  vi.stubGlobal('fetch', server);
  vi.resetModules();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.stubGlobal('React', React); });
// 창을 닫은 뒤 뒤로 가기 칸을 치우는 일(sheetBack)이 잠깐 뒤에 돈다. 그 전에 시험이 끝나면 없는 화면을 만져 오류로 남는다.
afterAll(async () => { await new Promise((done) => { setTimeout(done, 1_200); }); });

const guard = async () => {
  const { OwnerGuard } = await import('@/components/OwnerGuard');
  return render(<OwnerGuard user={account as never}><textarea aria-label="손님 답장" defaultValue="" /></OwnerGuard>);
};
const page = async () => {
  const { default: AdminKeys } = await import('@/pages/AdminKeys');
  return render(<MemoryRouter><AdminKeys /></MemoryRouter>);
};

describe('잠금 화면', () => {
  it('켜지 않았으면 예전 그대로 보이고, 표시도 남기지 않는다', async () => {
    answers.status = { body: { enabled: false } };
    await guard();
    expect(screen.getByLabelText('손님 답장')).toBeTruthy();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(screen.queryByText('잠겨 있어요')).toBeNull();
    expect(localStorage.length).toBe(0);
  });
  it('켜진 적이 있는 기기는 서버 답을 기다리지 않고 자료를 가린다', async () => {
    localStorage.setItem('cocotrip.controlLock', '1');
    answers.status = { body: { enabled: true, on: true, open: true } };
    await guard();
    expect(screen.queryByLabelText('손님 답장')).toBeNull();
    expect(await screen.findByText('처음 보는 기기예요')).toBeTruthy();
    expect(screen.getByRole('button', { name: /비상 번호 쓰기/ })).toBeTruthy();
    expect(startAuthentication).not.toHaveBeenCalled();
  });
  it('쓰던 답장은 잠겼다 열려도 그대로 있다', async () => {
    sessionStorage.setItem('cocotrip.controlOpen', '1'); localStorage.setItem('cocotrip.controlLock', '1');
    localStorage.setItem('cocotrip.controlTouched', String(Date.now()));
    answers.status = { body: { enabled: true, on: true, open: true } };
    await guard();
    const box = await screen.findByLabelText('손님 답장') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '내일 9시에 만나요' } });
    const state = await import('@/lib/controlLockState');
    act(() => state.closeControl());
    expect(box.closest('[inert]')).toBeTruthy();
    act(() => state.openControl());
    expect((screen.getByLabelText('손님 답장') as HTMLTextAreaElement).value).toBe('내일 9시에 만나요');
    expect(box.closest('[inert]')).toBeNull();
  });
  it('등록한 기기는 보자마자 한 번만 지문을 묻고, 안 되면 다른 길이 보인다', async () => {
    localStorage.setItem('cocotrip.controlLock', '1'); localStorage.setItem('cocotrip.controlKeyHere', '1');
    answers.status = { body: { enabled: true, on: true, open: false } };
    answers['unlock-start'] = { body: { id: 'c1', options: {} } };
    startAuthentication.mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    await guard();
    expect(await screen.findByText('열지 못했어요')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('손을 닦고');
    expect(startAuthentication).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /이 기기를 새로 등록/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /비상 번호 쓰기/ })).toBeTruthy();
    startAuthentication.mockResolvedValue({ id: 'k' });
    answers['unlock-finish'] = { body: {} };
    fireEvent.click(screen.getByRole('button', { name: '다시 대 보기' }));
    expect(await screen.findByLabelText('손님 답장')).toBeTruthy();
  });
  describe('시간이 지나면', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }); vi.setSystemTime(Date.now()); sessionStorage.setItem('cocotrip.controlOpen', '1'); });
    afterEach(() => { vi.useRealTimers(); });
    const later = async (minutes: number, touch: boolean) => { for (let i = 0; i < minutes; i += 1) { if (touch) fireEvent.keyDown(document.body, { key: 'a' }); await act(async () => { await vi.advanceTimersByTimeAsync(60_000); }); } };
    it('켜 놓고 자리를 비우면 인터넷이 끊겨 있어도 10분 뒤 가린다. 쓰는 동안은 그대로다', async () => {
      answers.status = { body: { enabled: true, on: true, open: true } };
      answers.touch = { body: { open: true, leftMs: 12 * 60_000 } };
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent.some((body) => body.op === 'status')).toBe(true));
      await later(25, true);
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeNull();
      expect(sent.filter((body) => body.op === 'touch').length).toBeGreaterThan(4);
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
      await later(7, false); // 서버가 마지막으로 이어 준 것이 많아야 4분 전이라 8분까지는 늘 그대로다
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeNull();
      await later(5, false);
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeTruthy();
    });
    it('쓰는 중이어도 서버가 말해 준 때를 넘겼는데 다시 못 물으면 가린다. 물을 수 있으면 그대로다', async () => {
      answers.status = { body: { enabled: true, on: true, open: true, leftMs: 12 * 60_000 } };
      answers.touch = { body: { open: true, leftMs: 12 * 60_000 } };
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent.some((body) => body.op === 'status')).toBe(true));
      await later(30, true);
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeNull();
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
      await later(8, true);
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeNull();
      await later(5, true);
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeTruthy();
    });
    // 아래는 서버의 끝나는 때(ends)를 진짜처럼 줄여 가며 답한다
    let ends = 0;
    const real = async (_url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : { op: 'status' };
      sent.push(body);
      if (body.op === 'touch' && ends > Date.now()) ends = Date.now() + 12 * 60_000;
      const leftMs = Math.max(0, ends - Date.now());
      return new Response(JSON.stringify({ ok: true, enabled: true, on: true, open: leftMs > 0, leftMs }));
    };
    const start = async (leftMs: number) => {
      ends = Date.now() + leftMs;
      vi.stubGlobal('fetch', vi.fn(real));
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent.length).toBeGreaterThan(0));
      await act(async () => { await Promise.resolve(); });
    };
    const offline = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const seconds = async (count: number) => { for (let i = 0; i < count; i += 1) { if (i % 20 === 0) fireEvent.keyDown(document.body, { key: 'a' }); await act(async () => { await vi.advanceTimersByTimeAsync(1_000); }); } };
    const hidden = () => Boolean(screen.getByLabelText('손님 답장').closest('[inert]'));
    it('남은 시간이 짧을 때 들어와도 바로 이어 달라고 해서, 쓰는 동안 잠기지 않는다', async () => {
      await start(40_000);
      await waitFor(() => expect(sent.some((body) => body.op === 'touch')).toBe(true));
      await seconds(180);
      expect(hidden()).toBe(false);
    });
    it('서버가 말해 준 때에서 몇 초 안에 잠근다', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, enabled: true, on: true, open: true, leftMs: 61_000 }))));
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(localStorage.getItem('cocotrip.controlLock')).toBe('1'));
      offline();
      await seconds(55);
      expect(hidden()).toBe(false);
      await seconds(9);
      expect(hidden()).toBe(true);
      expect(screen.getByRole('dialog', { name: 'Control 잠금 화면' })).toBeTruthy();
    });
    it('때가 지나 다시 묻는 동안에도 가리고, 다른 창에서 이어 두었으면 쓰던 화면 그대로 돌아온다', async () => {
      await start(12 * 60_000);
      const box = screen.getByLabelText('손님 답장') as HTMLTextAreaElement;
      fireEvent.change(box, { target: { value: '내일 9시에 만나요' } });
      let say: (answer: Response) => void = () => {};
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((done) => { say = done; })));
      fireEvent.keyDown(document.body, { key: 'a' });
      vi.setSystemTime(Date.now() + 9 * 60_000); fireEvent.keyDown(document.body, { key: 'a' });
      vi.setSystemTime(Date.now() + 4 * 60_000);
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(hidden()).toBe(true);
      expect(screen.getByRole('status').textContent).toContain('다시 확인하고');
      expect(screen.queryByRole('dialog', { name: 'Control 잠금 화면' })).toBeNull();
      await act(async () => { say(new Response(JSON.stringify({ ok: true, enabled: true, on: true, open: true, leftMs: 11 * 60_000 }))); });
      await waitFor(() => expect(hidden()).toBe(false));
      expect(box.value).toBe('내일 9시에 만나요');
    });
    // 새로 고침: 이 창은 열어 둔 창이고, 이 기기는 잠금을 쓴다
    const reload = async (minutesAgo: number) => {
      localStorage.setItem('cocotrip.controlLock', '1');
      localStorage.setItem('cocotrip.controlTouched', String(Date.now() - minutesAgo * 60_000));
      await guard();
    };
    const lockScreen = () => screen.queryByRole('dialog', { name: 'Control 잠금 화면' });
    it('새로 고치면 서버가 아직 열려 있다고 할 때까지 자료를 그리지 않는다. 지문은 다시 묻지 않는다', async () => {
      ends = Date.now() + 60_000;
      let go = () => {};
      const gate = new Promise<void>((done) => { go = done; });
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { await gate; return real(url, init); }));
      await reload(1);
      await act(async () => { await vi.dynamicImportSettled(); });
      expect(screen.queryByLabelText('손님 답장')).toBeNull();
      expect(screen.getByRole('status').textContent).toContain('다시 확인하고');
      go();
      expect(await screen.findByLabelText('손님 답장')).toBeTruthy();
      expect(lockScreen()).toBeNull();
    });
    it('새로 고쳤는데 서버에 못 물으면 자료를 보이지 않고 잠근다', async () => {
      offline();
      await reload(1);
      await waitFor(() => expect(lockScreen()).toBeTruthy());
      expect(screen.queryByLabelText('손님 답장')).toBeNull();
    });
    it.each([['10분 넘게 안 만진 창', 11], ['기기 시계가 뒤로 맞춰져 앞날이 적힌 창', -5]])('새로 고쳐도 만진 것으로 치지 않는다: %s', async (_name, minutesAgo) => {
      ends = Date.now() + 60_000;
      vi.stubGlobal('fetch', vi.fn(real));
      await reload(minutesAgo);
      await waitFor(() => expect(lockScreen()).toBeTruthy());
      expect(screen.queryByLabelText('손님 답장')).toBeNull();
      expect(sent.some((body) => body.op === 'touch')).toBe(false);
      expect(sent.some((body) => body.op === 'close')).toBe(true);
    });
    it('쓰는 중에 기기 시계가 뒤로 맞춰져도, 답이 늦게 와도 잠그는 때는 그대로다', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'performance'] });
      const state = await import('@/lib/controlLockState');
      const first = state.nextAsk(); const second = state.nextAsk();
      state.trustFor(2 * 60_000, state.steadyNow(), second);
      state.trustFor(12 * 60_000, state.steadyNow(), first); // 먼저 물은 것의 답이 나중에 왔다
      vi.setSystemTime(Date.now() - 5 * 60_000);
      vi.advanceTimersByTime(119_000);
      expect(state.trustIsOver()).toBe(false);
      vi.advanceTimersByTime(2_000);
      expect(state.trustIsOver()).toBe(true);
      state.trustFor(99 * 60 * 60_000, state.steadyNow(), state.nextAsk()); // 말이 안 되게 긴 답
      vi.advanceTimersByTime(12 * 60_000 + 1);
      expect(state.trustIsOver()).toBe(true);
    });
    it('잠금을 안 쓰면 인터넷이 오래 끊겨도 가리지 않는다', async () => {
      sessionStorage.clear();
      answers.status = { body: { enabled: true, on: false, open: false } };
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent).toHaveLength(1));
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
      await later(40, true);
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeNull();
    });
    it('잠긴 화면을 만진 것은 일한 것으로 치지 않고, 10분이 지난 뒤의 첫 손길은 바로 잠근다', async () => {
      answers.status = { body: { enabled: true, on: true, open: true } };
      answers.touch = { body: { open: true } }; answers.close = { body: {} };
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent.some((body) => body.op === 'status')).toBe(true));
      fireEvent.keyDown(document.body, { key: 'a' });
      const last = localStorage.getItem('cocotrip.controlTouched');
      expect(last).toBeTruthy();
      vi.setSystemTime(Date.now() + 11 * 60_000); // 1분마다 보는 때 사이에 돌아와 누른다
      fireEvent.pointerDown(document.body);
      expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeTruthy();
      fireEvent.pointerDown(screen.getByRole('button', { name: /비상 번호 쓰기/ }));
      expect(localStorage.getItem('cocotrip.controlTouched')).toBe(last);
    });
    it('이 기능이 없는 사이트에서는 5분에 한 번만 묻고 아무것도 적지 않는다', async () => {
      sessionStorage.clear();
      answers.status = { body: { enabled: false } };
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent).toHaveLength(1));
      await later(20, true);
      expect(sent.length).toBeLessThan(6);
      expect(localStorage.length).toBe(0);
      // 그사이 잠금을 켰으면: 창으로 돌아온 때, 자리를 비운 때, 같은 브라우저의 다른 창에서 켠 때 모두 바로 안다
      answers.status = { body: { enabled: true, on: true, open: false } };
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeTruthy());
    });
    it.each([['자리를 비운 창', async () => later(7, false)], ['다른 기기에서 켰는데 계속 쓰는 창', async () => later(7, true)], ['같은 브라우저의 다른 창에서 켠 때', async () => act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'cocotrip.controlLock', newValue: '1' })); })]])('기능이 없다고 들은 뒤에 켜도 가린다: %s', async (_name, happen) => {
      sessionStorage.clear();
      answers.status = { body: { enabled: false } };
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent).toHaveLength(1));
      answers.status = { body: { enabled: true, on: true, open: false } };
      await happen();
      await waitFor(() => expect(screen.getByLabelText('손님 답장').closest('[inert]')).toBeTruthy());
    });
    it('다른 기기에서 끄면 잠긴 창도 저절로 열린다', async () => {
      sessionStorage.clear(); localStorage.setItem('cocotrip.controlLock', '1');
      answers.status = { body: { enabled: true, on: true, open: false } };
      await guard();
      await act(async () => { await vi.dynamicImportSettled(); });
      await waitFor(() => expect(sent.some((body) => body.op === 'status')).toBe(true));
      expect(screen.queryByLabelText('손님 답장')).toBeNull();
      answers.status = { body: { enabled: true, on: false, open: false } };
      await later(2, false);
      expect(screen.getByLabelText('손님 답장')).toBeTruthy();
    });
  });
  it('비상 번호는 숫자 12개가 되어야 보내고, 틀리면 그 자리에 알려 준다', async () => {
    localStorage.setItem('cocotrip.controlLock', '1');
    answers.status = { body: { enabled: true, on: true, open: false } };
    answers['use-code'] = { status: 403, body: { code: 'WRONG_CODE' } };
    await guard();
    fireEvent.click(await screen.findByRole('button', { name: /비상 번호 쓰기/ }));
    const box = screen.getByLabelText('비상 번호 12자리');
    fireEvent.change(box, { target: { value: '1111 2222' } });
    expect((screen.getByRole('button', { name: '비상 번호로 열기' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: '1111 2222 3333' } });
    fireEvent.click(screen.getByRole('button', { name: '비상 번호로 열기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('번호가 맞지 않아요');
    expect(sent.at(-1)).toMatchObject({ op: 'use-code' });
  });
  it('잠금 화면은 열어 둔 창 위에 뜨는 창이라, 폰이 뒤로 단추로 닫아도 다시 덮는다', async () => {
    localStorage.setItem('cocotrip.controlLock', '1');
    answers.status = { body: { enabled: true, on: true, open: false } };
    await guard();
    const cover = await screen.findByRole('dialog', { name: 'Control 잠금 화면' }) as HTMLDialogElement;
    cover.removeAttribute('open');
    fireEvent(cover, new Event('close'));
    await waitFor(() => expect(cover.hasAttribute('open')).toBe(true));
  });
  it('비상 번호를 치다가 폰의 뒤로 단추를 누르면 잠금 첫 화면으로 돌아간다', async () => {
    localStorage.setItem('cocotrip.controlLock', '1');
    answers.status = { body: { enabled: true, on: true, open: false } };
    await guard();
    const wait = () => act(() => new Promise<void>((done) => { setTimeout(done, 40); }));
    fireEvent.click(await screen.findByRole('button', { name: /비상 번호 쓰기/ }));
    await wait();
    const at = window.location.href;
    window.history.back();
    await wait();
    expect(screen.queryByLabelText('비상 번호 12자리')).toBeNull();
    expect(screen.getByRole('button', { name: /비상 번호 쓰기/ })).toBeTruthy();
    expect(window.location.href).toBe(at);
  });
});

describe('들어올 수 있는 기기', () => {
  const device = (id: string, kind: string) => ({ id, name: kind === 'pc' ? 'PC' : '폰', kind, synced: false, createdAt: 1, lastUsedAt: 1 });
  it('아직 켜지 않았으면 그렇다고만 말한다', async () => {
    answers.status = { body: { enabled: false } };
    await page();
    expect(await screen.findByText(/아직 켜지 않았어요/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /등록|잠금/ })).toBeNull();
  });
  it('기기 하나, 비상 번호, 켜기 순서로 할 일이 바뀐다', async () => {
    answers.status = { body: { enabled: true, on: false, open: true, here: 'a', devices: [device('a', 'phone')], codesLeft: 0 } };
    const one = await page();
    expect((await screen.findByRole('button', { name: '새 기기 더하기' })).className).toContain('is-filled');
    expect(screen.queryByRole('button', { name: '잠금 켜기' })).toBeNull();
    one.unmount();
    answers.status = { body: { enabled: true, on: false, open: true, here: 'a', devices: [device('a', 'phone'), device('b', 'pc')], codesLeft: 8 } };
    await page();
    fireEvent.click(await screen.findByRole('button', { name: '잠금 켜기' }));
    expect(screen.getByRole('dialog').textContent).toContain('기기 2대');
    expect(sent.some((body) => body.op === 'turn-on')).toBe(false);
  });
  it('비상 번호는 하나를 다시 쳐 봐야 끝난다', async () => {
    answers.status = { body: { enabled: true, on: false, open: true, here: 'a', devices: [device('a', 'phone'), device('b', 'pc')], codesLeft: 0 } };
    answers['make-codes'] = { body: { codes: ['123456789012', '222222222222'] } };
    answers['confirm-codes'] = { body: {} };
    await page();
    fireEvent.click(await screen.findByRole('button', { name: '비상 번호 만들기' }));
    expect(await screen.findByText('1234 5678 9012')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '다 적었어요' }));
    expect(screen.queryByText('1234 5678 9012')).toBeNull();
    fireEvent.change(screen.getByLabelText('적은 비상 번호 하나'), { target: { value: '1234 5678 9012' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByText('비상 번호를 만들었어요')).toBeTruthy();
    expect(screen.queryByText(/전에 적은 번호/)).toBeNull();
    expect(sent.at(-1)).toMatchObject({ op: 'confirm-codes', code: '123456789012' });
  });

  it('글자를 크게 써도 창은 제목부터 보이고, 치는 칸이 있으면 그 칸을 건드리지 않는다', async () => {
    // 폰 크롬처럼 첫 단추(닫기)를 보여 주려고 맨 아래로 내려간 채 뜨는 모양을 흉내 낸다.
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function open() { this.setAttribute('open', ''); this.scrollTop = 300; };
    try {
      const { ReadSheet } = await import('@/components/glance/Sheet');
      const read = render(<ReadSheet title="읽는 창" onClose={() => {}}><p>4821 0573</p></ReadSheet>);
      expect(read.container.querySelector('dialog')!.scrollTop).toBe(0);
      const typing = render(<ReadSheet title="치는 창" onClose={() => {}}><input aria-label="번호" /></ReadSheet>);
      expect(typing.container.querySelector('dialog')!.scrollTop).toBe(300);
    } finally { HTMLDialogElement.prototype.showModal = original; }
  });
});
