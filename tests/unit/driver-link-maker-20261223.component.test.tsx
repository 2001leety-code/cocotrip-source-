// @vitest-environment jsdom
/** 배차 창의 "링크 만들기": 보낸 값, 막는 말, 복사, 다른 기사로 바꿨을 때 앞 글이 남지 않는지. 합성 값만 쓴다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const user = { getIdToken: async () => 'admin-token' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
import { DriverLinkMaker } from '@/components/admin/DriverLinkMaker';

const KIM = { name: '김기사', vehicle: '스타리아', chatId: '42' };
const [TEXT, URL_] = ['[코코트립] 새 배차예요.', 'https://x.test/driver/offer#t=abc'];
const MESSAGE = `${TEXT}\n${URL_}`;
const reply = (status: number, json: unknown) => vi.fn<(url: string, init: RequestInit) => Promise<unknown>>(async () => ({ ok: status === 200, status, json: async () => json }));
const made = () => reply(200, { ok: true, data: { expiresAtMs: Date.parse('2027-01-01T01:30:00Z'), offers: [{ id: 'offer1', driverName: '김기사', url: URL_, message: MESSAGE }] } });
const now = (text: string) => reply(200, { ok: true, data: { text } });
const PREVIEW = '[코코트립] 새 배차예요.\n(링크는 복사할 때 들어갑니다)';
const copyPress = () => fireEvent.click(screen.getByRole('button', { name: '글 복사' }));
const TEXTS = [{ field: 'pickup', label: '타는 곳', text: 'Fake Hotel, 1 Fake-ro', key: 'k1', price: false }, { field: 'phone', label: '손님 전화번호', text: '+1 202 555 0100 / 92 USD', key: 'k2', price: true }];
/** 창이 열릴 때 손님 글을 읽는 물음에는 TEXTS 를, 나머지에는 mock 을 답한다. */
const serve = (mock: (url: string, init: RequestInit) => Promise<unknown>) => vi.stubGlobal('fetch', (url: string, init: RequestInit) => (init.method === 'POST' || url.includes('offer=')
  ? mock(url, init) : Promise.resolve({ ok: true, json: async () => ({ ok: true, data: { guestTexts: TEXTS } }) })));
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const ready = () => screen.findByText('수락한 기사님께 보일 손님 글');
const press = () => fireEvent.click(screen.getByRole('button', { name: '링크 만들기' }));
const fill = () => { type(/휴대폰/, '010-0000-0000'); type(/받는 금액/, '90,000원'); };
const writeText = vi.fn(async () => {});

beforeEach(() => { writeText.mockClear(); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('링크 만들기', () => {
  it('고른 기사, 번호, 금액을 보내고 받은 글을 그대로 복사한다', async () => {
    const fetchMock = made(); serve(fetchMock);
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    expect(((await screen.findByLabelText('기사님께 보낼 글')) as HTMLTextAreaElement).value).toBe(PREVIEW);
    const [url, init] = fetchMock.mock.calls[0];
    expect([url, init.method, (init.headers as Record<string, string>).Authorization]).toEqual(['/api/admin-driver-offers', 'POST', 'Bearer admin-token']);
    expect(JSON.parse(String(init.body))).toEqual({ orderID: 'ORD1', drivers: [{ name: '김기사', phone: '010-0000-0000', vehicle: '스타리아', chatId: '42' }], shown: ['k1'], payKrw: 90000 });
    expect(screen.getByText(/김기사 기사님께만/).textContent).toContain('10:30');
    const check = now(TEXT); serve(check);
    copyPress();
    await screen.findByText(/복사했습니다/);
    expect(check.mock.calls[0][0]).toBe('/api/admin-driver-offers?orderID=ORD1&offer=offer1');
    expect(writeText).toHaveBeenCalledWith(MESSAGE);
  });

  it('다른 기기에서 기사를 바꿨으면 복사되지 않고 글이 사라진다. 확인하지 못해도 복사하지 않는다', async () => {
    serve(made());
    const { rerender } = render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    serve(reply(500, { ok: false })); copyPress();
    expect((await screen.findByRole('alert')).textContent).toContain('확인하지 못했습니다');
    rerender(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled />); // 창이 바뀐 예약을 먼저 알아챈 때
    expect((screen.getByRole('button', { name: '글 복사' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    serve(now('')); copyPress();
    await screen.findByText(/배차가 바뀌었거나/);
    expect(screen.queryByLabelText('기사님께 보낼 글')).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('누를 때마다 서버에서 새 글을 받는다. 예약 내용이 바뀌었으면 바뀐 글을 복사하고, 다음에 기사가 바뀌면 바로 막힌다', async () => {
    serve(made());
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    serve(now('[코코트립] 바뀐 날짜')); copyPress();
    await screen.findByText(/예약 내용이 바뀌어/);
    expect(writeText).toHaveBeenLastCalledWith(`[코코트립] 바뀐 날짜\n${URL_}`);
    serve(now('')); copyPress();
    await screen.findByText(/배차가 바뀌었거나/);
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('답이 오기 전에 창을 닫거나 다른 예약으로 넘어가면 늦게 온 글을 복사하지 않는다', async () => {
    serve(made());
    const { rerender } = render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    let answer: (value: unknown) => void = () => {};
    const slow = vi.fn(() => new Promise((done) => { answer = done; }));
    serve(slow); copyPress();
    await waitFor(() => expect(slow).toHaveBeenCalled());
    rerender(<DriverLinkMaker orderID="ORD2" driver={KIM} disabled={false} />);
    answer({ ok: true, json: async () => ({ ok: true, data: { text: TEXT } }) });
    await new Promise((done) => setTimeout(done, 20));
    expect(writeText).not.toHaveBeenCalled();
  });

  it('아이폰처럼 누른 순간에만 복사할 수 있으면 답을 기다리는 약속을 넘긴다. 답이 나쁘면 복사되지 않는다', async () => {
    const written: string[] = [];
    const write = vi.fn(async (items: { data: Record<string, Promise<Blob>> }[]) => { written.push(await (await items[0].data['text/plain']).text()); });
    vi.stubGlobal('ClipboardItem', class { constructor(public data: Record<string, Promise<Blob>>) {} });
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { write, writeText } }));
    vi.stubGlobal('Blob', class { constructor(private parts: string[]) {} async text() { return this.parts.join(''); } });
    serve(made());
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    serve(now(TEXT)); copyPress();
    expect(write).toHaveBeenCalledTimes(1); // 답이 오기 전, 누른 바로 그때
    await screen.findByText(/복사했습니다/);
    expect(written).toEqual([MESSAGE]);
    serve(now('')); copyPress();
    await screen.findByText(/배차가 바뀌었거나/);
    expect(written).toEqual([MESSAGE]);
  });

  it('복사가 막힌 브라우저에서도 링크를 화면에 꺼내지 않는다. 다시 누르면 새로 확인해 복사한다', async () => {
    serve(made());
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    serve(now(TEXT));
    writeText.mockRejectedValueOnce(new Error('NotAllowed'));
    copyPress(); await screen.findByText(/복사하지 못했습니다/);
    expect((screen.getByLabelText('기사님께 보낼 글') as HTMLTextAreaElement).value).toBe(PREVIEW);
    expect(document.body.innerHTML).not.toContain('#t=');
    copyPress(); await screen.findByText(/복사했습니다/);
    expect(screen.queryByText(/복사하지 못했습니다/)).toBeNull();
  });

  it('손님 글은 고른 것만 보내고, 금액이 섞인 것 같은 글은 처음부터 꺼져 있다. 고른 것을 바꾸면 만든 글이 사라진다', async () => {
    const fetchMock = made(); serve(fetchMock);
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready();
    const [place, phone] = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect([place.checked, phone.checked]).toEqual([true, false]);
    expect(screen.getByText(/금액이 섞인 것 같습니다/)).toBeTruthy();
    fireEvent.click(place); fireEvent.click(phone);
    fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).shown).toEqual(['k2']);
    fireEvent.click(phone);
    expect(screen.queryByLabelText('기사님께 보낼 글')).toBeNull();
    fireEvent.click(place); // 끈 것은 기억되므로 다음 시험을 위해 다시 켠다
  });

  it('끈 손님 글은 기사를 고르거나 창을 다시 열어도 저절로 켜지지 않는다', async () => {
    const fetchMock = made(); serve(fetchMock);
    const place = () => screen.getAllByRole('checkbox')[0] as HTMLInputElement;
    const { rerender, unmount } = render(<DriverLinkMaker orderID="ORD1" disabled={false} />);
    await ready(); fireEvent.click(place());
    rerender(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); expect(place().checked).toBe(false);
    unmount();
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); expect(place().checked).toBe(false);
    fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).shown).toEqual([]);
    fireEvent.click(place()); // 다시 켜면 켠 채로 남는다
    cleanup();
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); expect(place().checked).toBe(true);
  });

  it('손님 글을 불러오지 못하면 링크를 만들 수 없고, 다시 불러올 수 있다', async () => {
    vi.stubGlobal('fetch', reply(500, { ok: false }));
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await screen.findByText(/불러오지 못했습니다/);
    expect((screen.getByRole('button', { name: '링크 만들기' }) as HTMLButtonElement).disabled).toBe(true);
    serve(made());
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await ready();
    expect((screen.getByRole('button', { name: '링크 만들기' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('목록에 없는 기사도 이름을 적어 보낼 수 있고, 다른 기사의 텔레그램 번호를 붙이지 않는다', async () => {
    const fetchMock = made(); serve(fetchMock);
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); type(/이름/, '새기사'); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).drivers).toEqual([{ name: '새기사', phone: '010-0000-0000' }]);
  });

  it('만든 뒤 기사나 금액을 바꾸면 앞에 만든 글이 사라진다', async () => {
    serve(made());
    const { rerender } = render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    rerender(<DriverLinkMaker orderID="ORD1" driver={{ name: '이기사', chatId: '43' }} disabled={false} />);
    expect(screen.queryByLabelText('기사님께 보낼 글')).toBeNull();
    rerender(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); type(/받는 금액/, '80000');
    expect(screen.queryByLabelText('기사님께 보낼 글')).toBeNull();
  });

  it('이름이 같은 다른 기사로 바꿔도 앞 기사의 글과 번호가 남지 않는다. 만드는 중에 바꿔도 같다', async () => {
    const NAMESAKE = { ...KIM, chatId: '43' };
    serve(made());
    const { rerender } = render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    await screen.findByLabelText('기사님께 보낼 글');
    rerender(<DriverLinkMaker orderID="ORD1" driver={NAMESAKE} disabled={false} />);
    expect(screen.queryByLabelText('기사님께 보낼 글')).toBeNull();
    expect((screen.getByLabelText(/휴대폰/) as HTMLInputElement).value).toBe('');

    let answer: (value: unknown) => void = () => {};
    const slow = vi.fn(() => new Promise((done) => { answer = done; }));
    serve(slow);
    await ready(); fill(); press();
    await waitFor(() => expect(slow).toHaveBeenCalled());
    rerender(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    answer({ ok: true, json: async () => ({ ok: true, data: { expiresAtMs: 0, offers: [{ message: MESSAGE }] } }) });
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByLabelText('기사님께 보낼 글')).toBeNull();
  });

  it('여러 날 운행이면 마지막 날 칸이 나오고, 그 사이 여행 날짜가 바뀌었으면 옛 마지막 날을 지우고 다시 묻는다', async () => {
    const ask = (firstDay: string) => reply(400, { ok: false, code: 'LAST_DAY_REQUIRED', firstDay, trip: `${firstDay}~` });
    const sentDays = (mock: ReturnType<typeof reply>) => { const { trip, lastDay } = JSON.parse(String(mock.mock.calls[0][1].body)); return [trip, lastDay]; };
    serve(ask('2027-01-01'));
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    expect((await screen.findByRole('alert')).textContent).toContain('마지막 날');
    const changed = ask('2027-01-05'); serve(changed);
    type(/마지막 운행일/, '2027-01-03'); press();
    await screen.findByLabelText(/첫날 2027-01-05/);
    expect(sentDays(changed)).toEqual(['2027-01-01~', '2027-01-03']);
    expect((screen.getByLabelText(/마지막 운행일/) as HTMLInputElement).value).toBe('');
    const done = () => reply(200, { ok: true, data: { expiresAtMs: 0, trip: '2027-01-05~2027-01-07', offers: [{ id: 'a', message: MESSAGE, url: '' }] } });
    const first = done(); serve(first);
    type(/마지막 운행일/, '2027-01-07'); press();
    await screen.findByLabelText('기사님께 보낼 글');
    expect(sentDays(first)).toEqual(['2027-01-05~', '2027-01-07']);
    // 같은 창에서 한 번 더 만들면 방금 적은 날짜를 본 것으로 보낸다(괜히 다시 묻지 않는다)
    const second = done(); serve(second); press();
    await waitFor(() => expect(second).toHaveBeenCalled());
    expect(sentDays(second)).toEqual(['2027-01-05~2027-01-07', '2027-01-07']);
  });

  it('이미 수락한 기사가 있으면 체크해야 바꾸는 링크를 만든다. 그 사이 배차가 바뀌었으면 다시 체크하게 한다', async () => {
    let held: { driverName: string; key: string } | null = { driverName: '박기사', key: 'held1' };
    const open = (mock: ReturnType<typeof reply>) => vi.stubGlobal('fetch', (url: string, init: RequestInit) => (init.method === 'POST' ? mock(url, init)
      : Promise.resolve({ ok: true, json: async () => ({ ok: true, data: { guestTexts: TEXTS, accepted: held } }) })));
    const changed = reply(409, { ok: false, code: 'DISPATCH_CHANGED' }); open(changed);
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill(); press();
    expect(screen.getByRole('alert').textContent).toContain('이미 수락한 기사님');
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByText(/지금 박기사 기사님으로 정해져/).textContent).toContain('자동으로 알리지 않으니');
    held = { driverName: '최기사', key: 'held2' };
    fireEvent.click(screen.getByLabelText('기사를 바꿉니다')); press();
    await screen.findByText(/지금 최기사 기사님으로 정해져/);
    expect(JSON.parse(String(changed.mock.calls[0][1].body)).replace).toBe('held1');
    expect((screen.getByLabelText('기사를 바꿉니다') as HTMLInputElement).checked).toBe(false);
    const swapped = made(); open(swapped);
    fireEvent.click(screen.getByLabelText('기사를 바꿉니다')); press();
    await screen.findByLabelText('기사님께 보낼 글');
    expect(JSON.parse(String(swapped.mock.calls[0][1].body)).replace).toBe('held2');
    expect(screen.queryByLabelText('기사를 바꿉니다')).toBeNull();
  });

  it('창을 연 사이 기사님이 수락했으면 그때 바꿀지 묻는다', async () => {
    let held: { driverName: string; key: string } | null = null;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method !== 'POST') return { ok: true, json: async () => ({ ok: true, data: { guestTexts: TEXTS, accepted: held } }) };
      held = { driverName: '박기사', key: 'held1' };
      return { ok: false, status: 409, json: async () => ({ ok: false, code: 'ALREADY_ACCEPTED' }) };
    });
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready(); fill();
    expect(screen.queryByLabelText('기사를 바꿉니다')).toBeNull();
    press();
    await screen.findByText(/지금 박기사 기사님으로 정해져/);
    expect(screen.getByRole('alert').textContent).toContain('기사를 바꿉니다');
  });

  it('예약에 시간이나 가는 곳이 없으면 보내기 전에 알린다', async () => {
    const preview = { summary: { time: '', from: '서울 명동', to: '', afterShow: false }, details: { missing: ['손님 전화번호'] } };
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true, data: { guestTexts: TEXTS, preview, accepted: null } }) }));
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    expect((await screen.findByText(/예약에 없는 것/)).textContent).toContain('시간, 가는 지역, 손님 전화번호.');
  });

  it('막힌 예약에서는 누를 수 없고, 서버가 거절하면 까닭을 보인다', async () => {
    const fetchMock = reply(409, { ok: false, code: 'ALREADY_ACCEPTED' }); serve(fetchMock);
    const { rerender } = render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled />);
    await ready(); fill(); press();
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    press();
    expect((await screen.findByRole('alert')).textContent).toContain('이미 수락한 기사님');
    expect(screen.queryByLabelText('기사님께 보낼 글')).toBeNull();
  });
});

describe('알림 받을 기사님 (2026-12-25)', () => {
  const PARK = { id: 'a'.repeat(64), name: '박기사', email: 'park@example.com', joined: true };
  const serveWith = (members: unknown, mock: (url: string, init: RequestInit) => Promise<unknown>) => vi.stubGlobal('fetch', (url: string, init: RequestInit) => (init.method === 'POST'
    ? mock(url, init) : Promise.resolve({ ok: true, json: async () => ({ ok: true, data: { guestTexts: TEXTS, members } }) })));
  const alerted = (value: boolean) => reply(200, { ok: true, data: { expiresAtMs: Date.parse('2027-01-01T01:30:00Z'), offers: [{ id: 'offer1', driverName: '박기사', url: URL_, message: MESSAGE, alerted: value }] } });

  it('초대한 분이 없으면(스위치가 꺼져 있으면) 고르는 칸이 없다', async () => {
    serveWith([], made());
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready();
    expect(screen.queryByLabelText('알림 받을 기사님')).toBeNull();
  });

  it('고르면 이름이 그분으로 정해지고, 앞 기사의 차와 등록 번호는 보내지 않는다', async () => {
    const mock = alerted(true); serveWith([PARK], mock);
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready();
    fireEvent.change(screen.getByLabelText('알림 받을 기사님'), { target: { value: PARK.id } });
    fill();
    fireEvent.click(screen.getByRole('button', { name: '링크 만들고 알림 보내기' }));
    expect(await screen.findByText(/박기사 기사님 폰에 알림을 보냈습니다/)).toBeTruthy();
    expect(JSON.parse(String(mock.mock.calls[0][1].body)).drivers).toEqual([{ name: '박기사', phone: '010-0000-0000', memberId: PARK.id }]);
  });

  it('텔레그램에 등록된 분과 이름이 같아도 섞지 않고, 어느 계정으로 가는지 보인다', async () => {
    const mock = alerted(true); serveWith([{ ...PARK, name: KIM.name }], mock);
    render(<DriverLinkMaker orderID="ORD1" driver={KIM} disabled={false} />);
    await ready();
    fireEvent.change(screen.getByLabelText('알림 받을 기사님'), { target: { value: PARK.id } });
    expect(screen.getByText(/park@example\.com 계정이 이 배차를 맡길 분이 맞는지.*다른 분일 수 있습니다/)).toBeTruthy();
    fill();
    fireEvent.click(screen.getByRole('button', { name: '링크 만들고 알림 보내기' }));
    await screen.findByText(/알림을 보냈습니다/);
    expect(JSON.parse(String(mock.mock.calls[0][1].body)).drivers).toEqual([{ name: KIM.name, phone: '010-0000-0000', memberId: PARK.id }]);
  });

  it('기사님을 바꿔 고르면 앞 기사님의 번호가 남지 않는다', async () => {
    serveWith([PARK, { id: 'b'.repeat(64), name: '이기사', email: 'lee@example.com', joined: true }], alerted(true));
    render(<DriverLinkMaker orderID="ORD1" disabled={false} />);
    await ready();
    fireEvent.change(screen.getByLabelText('알림 받을 기사님'), { target: { value: PARK.id } });
    fill();
    fireEvent.change(screen.getByLabelText('알림 받을 기사님'), { target: { value: 'b'.repeat(64) } });
    expect((screen.getByLabelText('기사 휴대폰 번호') as HTMLInputElement).value).toBe('');
  });

  it('켠 폰이 없으면 카카오톡으로 보내라고 한다', async () => {
    serveWith([PARK], alerted(false));
    render(<DriverLinkMaker orderID="ORD1" disabled={false} />);
    await ready();
    fireEvent.change(screen.getByLabelText('알림 받을 기사님'), { target: { value: PARK.id } });
    fill();
    fireEvent.click(screen.getByRole('button', { name: '링크 만들고 알림 보내기' }));
    expect((await screen.findByText(/알림이 가지 않았습니다/)).textContent).not.toContain('아직 아무에게도');
  });
});
