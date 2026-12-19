// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DispatchModal from '@/components/admin/DispatchModal';

void React;

const SERVER_TEXT = '[코코트립 배차]\n예약번호: CT-T-1\n픽업: Lotte Hotel';
const ROOM_TEXT = '12/19 인공픽업 / 피켓\n오전 10:30 픽업\n인공 > 명동\n3명 / 5캐리어 / (가격)k무';
const BOOKING = { id: 'CT-T-1', tourName: 'seoul-city', date: '2027-03-04' };

const api = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, manual: null as null | (() => Response | Promise<Response>) }));

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

function installFetch() {
  api.calls.length = 0;
  api.manual = null;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    api.calls.push(body);
    if (body.action === 'dispatch-text') return json(200, { ok: true, data: { text: SERVER_TEXT, roomText: ROOM_TEXT } });
    return api.manual ? api.manual() : json(200, { ok: true, data: {} });
  }));
}

function renderModal(onClose = vi.fn()) {
  const getIdToken = async () => 'tok';
  render(<DispatchModal booking={BOOKING} getIdToken={getIdToken} onClose={onClose} />);
  return onClose;
}

const textArea = () => screen.getByLabelText('맡은 기사님께만 보낼 글') as HTMLTextAreaElement;
const roomArea = () => screen.getByLabelText('단체방에 올릴 글') as HTMLTextAreaElement;
const button = (area: HTMLTextAreaElement, name: RegExp | string) => within(area.parentElement!).getByRole('button', { name }) as HTMLButtonElement;
const loaded = () => waitFor(() => expect(textArea().value).toBe(SERVER_TEXT));

beforeEach(() => {
  installFetch();
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true, writable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('DispatchModal — 카카오톡 배차', () => {
  it('열리면 서버가 만든 글을 불러와 글 칸에 채운다', async () => {
    renderModal();
    expect(screen.getByText(/배차 글을 불러오는 중/)).toBeTruthy();
    await loaded();
    expect(api.calls).toEqual([{ orderID: 'CT-T-1', action: 'dispatch-text' }]);
    expect(document.body.textContent).not.toMatch(/텔레그램|chat_id/i);
  });

  // 2026-12-19 화면 확인에서 나온 문제: 부모가 다시 그려질 때마다 글을 새로 불러와 서버를 끝없이 부르고 고치던 글을 지웠다.
  it('부모가 새 getIdToken 으로 다시 그려져도 글을 다시 불러오지 않고 고친 글이 남는다', async () => {
    const view = render(<DispatchModal booking={BOOKING} getIdToken={async () => 'tok'} onClose={vi.fn()} />);
    await loaded();
    fireEvent.change(textArea(), { target: { value: '고친 글' } });
    view.rerender(<DispatchModal booking={BOOKING} getIdToken={async () => 'tok2'} onClose={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(api.calls).toHaveLength(1);
    expect(textArea().value).toBe('고친 글');
  });

  it('글 불러오기에 실패하면 다시 시도 단추가 보이고 누르면 다시 불러온다', async () => {
    let first = true;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { body: string }) => {
      api.calls.push(JSON.parse(init.body));
      if (first) { first = false; return json(500, { ok: false, error: '서버 오류', code: 'X' }); }
      return json(200, { ok: true, data: { text: SERVER_TEXT, roomText: ROOM_TEXT } });
    }));
    renderModal();
    await screen.findByText(/배차 글을 불러오지 못했습니다: 서버 오류/);
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await loaded();
    expect(api.calls).toHaveLength(2);
  });

  it('공유가 되는 브라우저에서는 고친 글로 share 를 한 번 부르고, 그 안에서 서버를 다시 부르지 않는다', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    renderModal();
    await loaded();
    fireEvent.change(textArea(), { target: { value: '고친 글' } });
    fireEvent.click(button(textArea(), /카톡으로 보내기/));
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ text: '고친 글' });
    await act(async () => {});
    expect(api.calls).toHaveLength(1); // dispatch-text 한 번뿐
    expect(screen.queryByText(/복사했습니다/)).toBeNull();
  });

  it('공유창을 그냥 닫으면(AbortError) 아무 말도 하지 않는다', async () => {
    const share = vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    renderModal();
    await loaded();
    fireEvent.click(button(textArea(), /카톡으로 보내기/));
    await act(async () => {});
    expect(share).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/복사했습니다|복사하지 못/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('share 가 다른 오류로 실패하면 복사로 넘어간다', async () => {
    const share = vi.fn(async () => { throw new Error('NotAllowedError'); });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    renderModal();
    await loaded();
    fireEvent.click(button(textArea(), /카톡으로 보내기/));
    await screen.findByText('글을 복사했습니다. 카톡 대화방에 붙여 넣으세요.');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(SERVER_TEXT);
  });

  it('share 가 없으면 글을 복사하고 안내를 보여 준다 (작은 복사 단추도 같다)', async () => {
    renderModal();
    await loaded();
    fireEvent.click(button(textArea(), /카톡으로 보내기/));
    await screen.findByText('글을 복사했습니다. 카톡 대화방에 붙여 넣으세요.');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(SERVER_TEXT);
    expect(screen.getByText(/다 잡지는 못합니다.*지우고 보내 주세요.*아래에 기사님을 적고 저장해 주세요/)).toBeTruthy();
    expect(api.calls.some((c) => c.action === 'dispatch-manual')).toBe(false); // 공유해도 자동 저장 없음
  });

  it('단체방 글은 가격을 적어야 보낼 수 있고, 고친 글자는 남고 가격 자리만 바뀐다', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    renderModal();
    await loaded();
    expect(roomArea().value).toBe(ROOM_TEXT);
    expect(button(roomArea(), /카톡으로 보내기/).disabled).toBe(true);
    expect(button(roomArea(), '복사').disabled).toBe(true);
    expect(button(textArea(), /카톡으로 보내기/).disabled).toBe(false);
    screen.getByText('글 속의 (가격) 자리를 채우면 보낼 수 있습니다.');

    fireEvent.change(roomArea(), { target: { value: ROOM_TEXT.replace('명동', '명동역') } });
    fireEvent.change(screen.getByLabelText(/기사님 가격/), { target: { value: '8만0' } });
    expect(roomArea().value).toBe('12/19 인공픽업 / 피켓\n오전 10:30 픽업\n인공 > 명동역\n3명 / 5캐리어 / 80k무');
    fireEvent.change(screen.getByLabelText(/기사님 가격/), { target: { value: '90' } });
    expect(roomArea().value).toContain('5캐리어 / 90k무');
    fireEvent.click(button(roomArea(), /카톡으로 보내기/));
    expect(share).toHaveBeenCalledWith({ text: roomArea().value });

    fireEvent.change(screen.getByLabelText(/기사님 가격/), { target: { value: '' } });
    expect(roomArea().value).toContain('(가격)k무');
    expect(button(roomArea(), /카톡으로 보내기/).disabled).toBe(true);
    await act(async () => {});
    expect(api.calls).toHaveLength(1); // 가격은 서버로 안 간다
  });

  it('기사 이름 없이는 저장하지 않는다', async () => {
    renderModal();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: '배차 저장' }));
    expect(await screen.findByText('기사 이름을 적어 주세요.')).toBeTruthy();
    expect(api.calls.some((c) => c.action === 'dispatch-manual')).toBe(false);
  });

  it('저장하면 dispatch-manual 이 한 번만 가고, 두 번 눌러도 한 번이며, 1.5초 뒤 닫힌다', async () => {
    let release: (r: Response) => void = () => {};
    api.manual = () => new Promise<Response>((r) => { release = r; });
    const onClose = renderModal();
    await loaded();
    fireEvent.change(screen.getByLabelText(/기사 이름/), { target: { value: ' 김기사 ' } });
    fireEvent.change(screen.getByLabelText(/차량/), { target: { value: '스타리아' } });
    fireEvent.change(screen.getByLabelText(/추가 비용/), { target: { value: '20000' } });
    expect(screen.getByLabelText(/배차 메모/).closest('div')?.textContent).toContain('우리만 보는 메모');
    const save = screen.getByRole('button', { name: '배차 저장' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(save);
    fireEvent.click(save);
    await act(async () => {}); // fetch 가 나가고 release 가 잡힐 때까지
    await act(async () => { release(json(200, { ok: true, data: {} })); });
    await screen.findByText('✓ 배차를 저장했습니다');
    const manual = api.calls.filter((c) => c.action === 'dispatch-manual');
    expect(manual).toHaveLength(1);
    expect(manual[0]).toMatchObject({ orderID: 'CT-T-1', driverName: '김기사', driverVehicle: '스타리아', extraCost: 20000 });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1500); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('409 오류는 서버 글 그대로 보이고, 창은 닫히지 않으며 다시 저장할 수 있다', async () => {
    api.manual = () => json(409, { ok: false, error: '취소·환불된 예약이라 배차할 수 없습니다', code: 'BOOKING_CLOSED' });
    const onClose = renderModal();
    await loaded();
    fireEvent.change(screen.getByLabelText(/기사 이름/), { target: { value: '김기사' } });
    fireEvent.click(screen.getByRole('button', { name: '배차 저장' }));
    expect(await screen.findByText(/취소·환불된 예약이라 배차할 수 없습니다/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: '배차 저장' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
