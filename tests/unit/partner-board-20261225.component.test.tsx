// @vitest-environment jsdom
/** 사장님이 배차를 올리는 화면 (2026-12-25). 회사, 이름, 번호, 배차는 시험용 가짜다. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const world = vi.hoisted(() => ({ board: null as unknown, down: false, gone: '', post: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock('@/lib/authFetch', () => ({
  authFetch: async (_url: string, init: { body?: string }) => {
    if (!init.body && world.down) throw new Error('offline');
    const answer = init.body ? await world.post(JSON.parse(init.body)) : world.gone ? { ok: false, code: world.gone } : { ok: true, data: await world.board };
    return { ok: answer.ok, status: answer.ok ? 200 : 400, json: async () => answer };
  },
}));
import { PartnerBoard } from '../../src/pages/driver/PartnerBoard';
import { wholeNumber } from '../../src/pages/driver/driverText';

const TRIP = { to: '강릉 안목', from: '서울역', pickup: '가짜로 1', dropoff: '가짜호텔', date: '2099-01-15', time: '09:00', pax: 4, payKrw: 123_000, payWhen: 'month', carrier: 'rental' };
const one = (patch = {}) => ({ id: 'p1', state: 'sent', ...TRIP, driverName: '김가짜', memberId: '', sentAtMs: Date.now() - 60_000, expiresAtMs: Date.now() + 29 * 60_000, openedAtMs: 0, over: false, ...patch });
const board = (dispatches: unknown[] = [], drivers: unknown[] = [], listNo = 0) => { world.board = { account: 'a1', company: '가짜관광', listNo, drivers, dispatches }; };
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const [full, gone] = [vi.fn(), vi.fn()];
const show = () => render(<PartnerBoard onFull={full} onGone={gone} />);

beforeEach(() => { localStorage.clear(); world.down = false; world.gone = ''; full.mockClear(); gone.mockClear(); window.scrollTo = vi.fn() as unknown as typeof window.scrollTo; world.post = vi.fn(async () => ({ ok: true, data: { id: 'p1', text: '[가짜관광] 새 배차예요.\nhttps://x.test/driver/offer#t=x', expiresAtMs: Date.now() + 1_800_000, alerted: false } })); });
const PHONE = /^기사님 휴대폰 번호/;
const OTHER = '명단에 있는 기사님도, 초대가 지워진 기사님도 아니에요';
const RENTAL = '외국인 손님 이름으로 차를 빌렸고, 기사님도 그 회사에서 나와요';
afterEach(() => { expect(localStorage.length).toBe(0); /* 폰에는 아무것도 적지 않는다 */ cleanup(); vi.unstubAllGlobals(); });

it('표지판을 채워 올리고, 글을 카톡으로 보낸다. 번호와 글은 폰에 적지 않는다', async () => {
  board(); show();
  await screen.findByText('올린 배차가 없어요');
  press('새 배차 올리기');
  type('가는 지역', '강릉 안목'); type('타는 지역', '서울역'); type('날짜', '2099-01-15'); type('시간', '09:00'); type('인원', '4명');
  type(/받는 금액/, '123000'); fireEvent.blur(screen.getByLabelText(/받는 금액/)); expect((screen.getByLabelText(/받는 금액/) as HTMLInputElement).value).toBe('123,000'); type(/^타는 곳/, '가짜로 1'); type(/^내리는 곳/, '가짜호텔'); type('기사님 이름', '김가짜'); type(PHONE, '010-0000-1111');
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('어느 회사인지');
  expect(world.post).not.toHaveBeenCalled();
  expect(screen.queryByText(/자가용$/)).toBeNull();
  fireEvent.click(screen.getByLabelText('렌터카'));
  press('배차 올리기'); await screen.findByText(/초대가 지워진 기사님이 아닌지 확인하고/);
  expect(world.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(OTHER));
  world.post.mockResolvedValueOnce({ ok: false, code: 'RENTAL_NOT_GUEST' });
  press('배차 올리기');
  await screen.findByText('외국인 손님 이름으로 빌린 렌터카인지 확인하고 체크해 주세요.');
  fireEvent.click(screen.getByLabelText(RENTAL));
  board([one()]);
  press('배차 올리기');
  await screen.findByText(/답을 기다리고/);
  expect(world.post.mock.calls[0][0].key).toBe(world.post.mock.calls[1][0].key); // 다시 눌러도 같은 배차다
  expect(world.post.mock.calls[1][0]).toEqual({
    action: 'send', account: 'a1', key: expect.stringMatching(/^[\w-]{43}$/), form: { to: '강릉 안목', from: '서울역', pickup: '가짜로 1', dropoff: '가짜호텔', date: '2099-01-15', time: '09:00', payWhen: 'day', carrier: 'rental', pax: 4, payKrw: 123_000, confirmed: 'rental' },
    driver: { name: '김가짜', phone: '01000001111', checked: 0 },
  });
  const share = vi.fn(async () => {}); vi.stubGlobal('navigator', Object.create(window.navigator, { share: { value: share } }));
  press('카톡으로 보내기');
  expect(share).toHaveBeenCalledWith({ text: '[가짜관광] 새 배차예요.\nhttps://x.test/driver/offer#t=x' });
  expect(screen.getByRole('link', { name: '전화 걸기' }).getAttribute('href')).toBe('tel:01000001111'); // 화면을 열어 둔 동안에는 전화도 걸 수 있다
  cleanup(); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ }));
  await screen.findByText(/화면을 열어 둔 동안에만/);
  expect(screen.queryByRole('link', { name: '전화 걸기' })).toBeNull();
});

it('지난 배차를 다시 올리면 날짜, 기사님 번호, 회사 확인만 비고 나머지는 채워진다', async () => {
  board([one({ state: 'accepted', over: true, date: '2026-01-15' })]); show();
  fireEvent.click(await screen.findByRole('button', { name: '서울역에서 강릉 안목 다시 올리기' }));
  const value = (label: RegExp | string) => (screen.getByLabelText(label) as HTMLInputElement).value;
  expect([value('가는 지역'), value('날짜'), value('시간'), value(/받는 금액/), value(/^타는 곳/), value('기사님 이름'), value(PHONE)]).toEqual(['강릉 안목', '', '09:00', '123,000', '가짜로 1', '김가짜', '']);
  expect((screen.getByLabelText('그달 말일') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText(RENTAL) as HTMLInputElement).checked).toBe(false);
});

it('초대된 기사님을 고르면 이름과 번호를 적지 않고 알림으로 보낸다', async () => {
  board([one({ state: 'expired', driverName: '박가짜' })], [{ id: 'm1', name: '박가짜', joined: true }]); show();
  fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  press('박가짜');
  expect(screen.queryByLabelText('기사님 이름')).toBeNull();
  expect(screen.getByRole('button', { name: '기사님께 알림 보내기' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /박가짜/ })).toHaveLength(1); // 앞에 링크로 보냈어도 같은 이름은 초대된 분 하나만 보인다
  press('박가짜');
  expect(screen.getByRole('button', { name: '배차 올리기' })).toBeTruthy();
});

it('10분 동안 답이 없으면 알려 주고, 취소는 한 번 더 묻는다', async () => {
  board([one({ sentAtMs: Date.now() - 11 * 60_000 })]); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ }));
  await screen.findByText('10분 동안 답이 없어요');
  expect(screen.getByText(/화면을 열어 둔 동안에만/)).toBeTruthy(); // 다른 폰에서는 링크가 없다
  press('배차 취소'); expect(world.post).not.toHaveBeenCalled();
  board([one({ state: 'cancelled' })]);
  press('정말 취소하기');
  await screen.findByText('취소한 배차예요');
  expect(world.post.mock.calls[0][0]).toEqual({ action: 'cancel', id: 'p1' });
  press('목록으로');
  await waitFor(() => expect(screen.getByText('올린 배차가 없어요')).toBeTruthy());
});

it('기사님이 누른 단추가 시각과 함께 보인다', async () => {
  board([one({ state: 'accepted', steps: { go: Date.parse('2099-01-14T23:05:00Z'), aboard: Date.parse('2099-01-15T00:03:00Z') } })]); show();
  expect(await screen.findByText(/손님을 태웠어요/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /강릉 안목/ }));
  expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('김가짜 기사님이손님을 태웠어요');
  expect(screen.getByText('오전 8시 5분')).toBeTruthy();
  expect(screen.getByText('오전 9시 3분')).toBeTruthy();
  expect(screen.getByText(/위치는 모으지 않아요/)).toBeTruthy();
});

it('숫자를 다르게 읽을 수 있으면 보내지 않고 다시 묻는다', async () => {
  expect(['4', '4명', ' 12 ', '50,000원', '1,234,567'].map(wholeNumber)).toEqual([4, 4, 12, 50_000, 1_234_567]);
  for (const text of ['', '성인 2명 아동 1명', '2+1', '50,000.00', '50,00', '50000,00', '2 1', '1 000', '5만원', '-3']) expect(wholeNumber(text)).toBeNaN();
  board([one({ state: 'expired', carrier: 'bus' })]); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ }));
  press('다시 올리기');
  type('날짜', '2099-01-20'); type(PHONE, '010-0000-1111'); type('인원', '성인 2명 아동 1명'); fireEvent.click(screen.getByLabelText('차와 기사님이 같은 회사에서 나와요'));
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('숫자 하나로');
  type('인원', '2 1'); press('배차 올리기'); expect((await screen.findByRole('alert')).textContent).toContain('숫자 하나로');
  type('인원', '100'); type(/받는 금액/, '50,000.00');
  expect([(screen.getByLabelText('인원') as HTMLInputElement).value, (screen.getByLabelText(/받는 금액/) as HTMLInputElement).value]).toEqual(['100', '50,000.00']);
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('점은 빼');
  expect(world.post).not.toHaveBeenCalled();
  type('인원', '3'); type(/받는 금액/, '50000'); fireEvent.click(screen.getByLabelText(OTHER)); press('배차 올리기');
  await waitFor(() => expect(world.post).toHaveBeenCalled());
  expect(world.post.mock.calls[0][0]).toMatchObject({ againOf: 'p1', form: { pax: 3, payKrw: 50_000, confirmed: 'bus' } });
});

it('취소는 됐는데 목록을 다시 읽지 못해도 확정으로 남지 않고, 확인하지 못했다고 알린다', async () => {
  board([one({ state: 'accepted' })]); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ }));
  await screen.findByText(/확정됐어요/);
  world.down = true;
  press('배차 취소'); press('정말 취소하기');
  await screen.findByText('취소한 배차예요');
  await screen.findByText(/지금 상태를 확인하지 못했어요/);
  expect(screen.queryByText(/손님 이름과 연락처는 기사님께 직접/)).toBeNull();
});

const MEMBER = { id: 'm1', name: '김가짜', joined: true };
const again = async (patch = {}) => { board([one({ state: 'rejected', carrier: 'bus', memberId: 'm1', ...patch })], [MEMBER]); show(); fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ })); press('다시 올리기'); type('날짜', '2099-01-20'); };
const SAME = '차와 기사님이 같은 회사에서 나와요';

it('초대된 기사님은 다시 올릴 때도 고른 그대로고, 보낼 때 이름과 번호 대신 초대 번호만 간다', async () => {
  await again();
  expect(screen.getByRole('button', { name: '김가짜' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByLabelText(SAME)); press('기사님께 알림 보내기');
  await waitFor(() => expect(world.post).toHaveBeenCalled());
  expect(world.post.mock.calls[0][0].driver).toEqual({ memberId: 'm1' });
});

it('초대가 지워진 기사님은 다시 올릴 때 비우고, 쓰는 동안 지워지면 다시 고르게 한다', async () => {
  board([one({ state: 'rejected', memberId: 'm1' })], []); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ })); press('다시 올리기');
  expect((screen.getByLabelText('기사님 이름') as HTMLInputElement).value).toBe('');
  cleanup();
  await again(); fireEvent.click(screen.getByLabelText(SAME));
  board([one({ state: 'rejected', carrier: 'bus', memberId: 'm1' })], []);
  document.dispatchEvent(new Event('visibilitychange'));
  await screen.findByText(/명단에서 빠졌어요/);
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('명단이 바뀌었어요');
  expect(world.post).not.toHaveBeenCalled();
});

it('같은 회사 확인은 그 기사님에 대한 것이라, 기사님이나 회사 종류를 바꾸면 풀린다', async () => {
  await again();
  const box = () => screen.getByLabelText(SAME) as HTMLInputElement;
  const check = () => { fireEvent.click(box()); expect(box().checked).toBe(true); };
  check(); press('김가짜'); expect(box().checked).toBe(false);
  type('기사님 이름', '이가짜'); check(); type('기사님 이름', '박가짜'); expect(box().checked).toBe(false);
  check(); type(PHONE, '01000003333'); expect(box().checked).toBe(false);
  check(); fireEvent.click(screen.getByLabelText('택시')); expect(box().checked).toBe(false);
});

it('연락처 고르기가 있는 폰에서는 한 분을 골라 채운다. 없는 폰에는 단추가 없다', async () => {
  board(); show(); fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  expect(screen.queryByRole('button', { name: '연락처에서 고르기' })).toBeNull();
  cleanup();
  const select = vi.fn(async () => [{ name: ['이가짜'], tel: ['+82 10-0000-2222'] }]);
  vi.stubGlobal('navigator', Object.create(window.navigator, { contacts: { value: { select } } }));
  show(); fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  press('연락처에서 고르기');
  await waitFor(() => expect((screen.getByLabelText('기사님 이름') as HTMLInputElement).value).toBe('이가짜'));
  expect((screen.getByLabelText(PHONE) as HTMLInputElement).value).toBe('010-0000-2222');
});

it('답을 기다리는 사이 다른 회사로 다시 초대되면, 늦게 온 답이 새 회사 화면에 들어오지 않는다', async () => {
  board(); show(); fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  type('가는 지역', '강릉'); type('타는 지역', '서울역'); type('날짜', '2099-01-15'); type('시간', '09:00'); type('인원', '4'); type(/받는 금액/, '123000');
  type(/^타는 곳/, '가짜로 1'); type(/^내리는 곳/, '가짜호텔'); type('기사님 이름', '이가짜'); type(PHONE, '01000002222');
  fireEvent.click(screen.getByLabelText('택시')); fireEvent.click(screen.getByLabelText(OTHER)); fireEvent.click(screen.getByLabelText(SAME));
  let done: (value: unknown) => void = () => {};
  world.post.mockImplementationOnce(() => new Promise((resolve) => { done = resolve; }));
  press('배차 올리기'); await waitFor(() => expect(world.post).toHaveBeenCalled());
  world.board = { account: 'a2', company: '견본여행', drivers: [], dispatches: [] };
  document.dispatchEvent(new Event('visibilitychange'));
  await screen.findByText(/견본여행에서 올린 배차만/);
  expect(full).toHaveBeenLastCalledWith(false);
  done({ ok: true, data: { id: 'p2', text: '앞 회사 링크' } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByText('올린 배차가 없어요')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/앞 회사|이가짜/);
});

it('취소하기 전에 물은 목록이 늦게 와도 확정으로 돌아가지 않는다', async () => {
  board([one({ state: 'accepted' })]); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ }));
  await screen.findByText(/확정됐어요/);
  let late: (value: unknown) => void = () => {};
  world.board = new Promise((resolve) => { late = resolve; });
  const old = { account: 'a1', company: '가짜관광', drivers: [], dispatches: [one({ state: 'accepted' })] };
  document.dispatchEvent(new Event('visibilitychange')); // 취소 전에 물었다
  world.down = true; // 취소 뒤의 목록은 오지 않는다
  press('배차 취소'); press('정말 취소하기');
  await screen.findByText('취소한 배차예요');
  late(old);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByText('취소한 배차예요')).toBeTruthy();
});

it('초대가 없어지면 바깥에 알린다. 인터넷이 끊긴 것과 다르다', async () => {
  board([one()]); show();
  await screen.findByRole('button', { name: /강릉 안목/ });
  world.down = true; document.dispatchEvent(new Event('visibilitychange'));
  await screen.findByText(/지금 상태를 확인하지 못했어요/);
  expect(gone).not.toHaveBeenCalled();
  world.down = false; world.gone = 'NOT_INVITED'; document.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(gone).toHaveBeenCalled());
});

it('화면을 열어 두면 운행 다음 날이 지났을 때, 인터넷이 끊겨 있어도 번호와 글을 버린다', async () => {
  board(); show(); fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  type('가는 지역', '강릉'); type('타는 지역', '서울역'); type('날짜', '2099-01-15'); type('시간', '09:00'); type('인원', '4'); type(/받는 금액/, '123000');
  type(/^타는 곳/, '가짜로 1'); type(/^내리는 곳/, '가짜호텔'); type('기사님 이름', '이가짜'); type(PHONE, '01000002222');
  fireEvent.click(screen.getByLabelText('택시')); fireEvent.click(screen.getByLabelText(OTHER)); fireEvent.click(screen.getByLabelText(SAME));
  board([one({ state: 'accepted' })]); press('배차 올리기');
  await screen.findByRole('link', { name: '기사님께 전화하기' });
  world.down = true;
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2099-01-17T00:00:01+09:00'));
  document.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(screen.queryByRole('link', { name: '기사님께 전화하기' })).toBeNull());
  later.mockRestore();
});

it('초대가 지워진 분이 아니라는 확인은 그 이름, 번호, 명단에 대한 것이라, 하나라도 바뀌면 풀린다. 초대된 분을 고르면 묻지 않는다', async () => {
  board([], [{ id: 'm1', name: '박가짜', joined: true }]); show(); fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  type('기사님 이름', '인천 형님'); type(PHONE, '01000002222');
  const checked = () => (screen.getByLabelText(OTHER) as HTMLInputElement).checked;
  fireEvent.click(screen.getByLabelText(OTHER)); expect(checked()).toBe(true);
  type(PHONE, '01000003333'); expect(checked()).toBe(false);
  fireEvent.click(screen.getByLabelText(OTHER)); type('기사님 이름', '부산 형님'); expect(checked()).toBe(false);
  fireEvent.click(screen.getByLabelText(OTHER)); expect(checked()).toBe(true);
  board([], [{ id: 'm1', name: '박가짜', joined: true }, { id: 'm2', name: '최가짜', joined: true }], 1); document.dispatchEvent(new Event('visibilitychange'));
  await screen.findByRole('button', { name: '최가짜' }); expect(checked()).toBe(false); // 쓰는 사이 명단이 바뀌었다
  board([], [{ id: 'm1', name: '박가짜', joined: true }], 2); document.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(screen.queryByRole('button', { name: '최가짜' })).toBeNull()); expect(checked()).toBe(false); // 되돌아와도 되살아나지 않는다
  press('박가짜'); expect(screen.queryByLabelText(OTHER)).toBeNull();
});
