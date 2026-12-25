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
import { forgetPartnerNotes, NO_NOTES, noteTurn, pruneNotes, readNotes, saveNotes, wholeNumber } from '../../src/pages/driver/driverText';
import type { Notes } from '../../src/pages/driver/driverText';

const TRIP = { to: '강릉 안목', from: '서울역', pickup: '가짜로 1', dropoff: '가짜호텔', date: '2099-01-15', time: '09:00', pax: 4, payKrw: 123_000, payWhen: 'month', carrier: 'rental' };
const one = (patch = {}) => ({ id: 'p1', state: 'sent', ...TRIP, driverName: '김가짜', memberId: '', sentAtMs: Date.now() - 60_000, expiresAtMs: Date.now() + 29 * 60_000, openedAtMs: 0, over: false, ...patch });
const [KEY, OTHER_KEY] = ['A'.repeat(43), 'B'.repeat(43)];
const board = (dispatches: unknown[] = [], drivers: unknown[] = []) => { world.board = { account: 'a1', noteKey: KEY, company: '가짜관광', drivers, dispatches }; };
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const [full, gone] = [vi.fn(), vi.fn()];
const show = () => render(<PartnerBoard onFull={full} onGone={gone} />);

beforeEach(() => { forgetPartnerNotes(); /* 앞 시험이 끝난 뒤에 저장이 끝나도 이 시험의 폰에 적히지 않게 */ localStorage.clear(); world.down = false; world.gone = ''; full.mockClear(); gone.mockClear(); window.scrollTo = vi.fn() as unknown as typeof window.scrollTo; world.post = vi.fn(async () => ({ ok: true, data: { id: 'p1', text: '[가짜관광] 새 배차예요.\nhttps://x.test/driver/offer#t=x', expiresAtMs: Date.now() + 1_800_000, alerted: false } })); });
const RENTAL = '외국인 손님 이름으로 차를 빌렸고, 기사님도 그 회사에서 나와요';
const NOTE = (patch: Partial<Notes> = {}): Notes => ({ drivers: [{ name: '김가짜', phone: '01000001111', memberId: '', atMs: Date.now() }], sent: { p1: { text: 'x', textUntilMs: Date.now() + 1e6, phone: '01000001111', untilMs: Date.now() + 1e9 } }, ...patch });
const saved = (patch: Partial<Notes> = {}) => saveNotes(NOTE(patch), KEY);
const onPhone = () => localStorage.getItem('cc_partner_notes');
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('표지판을 채워 올리고, 글을 카톡으로 보내고, 번호는 이 폰에만 적어 둔다', async () => {
  board(); show();
  await screen.findByText('올린 배차가 없어요');
  press('새 배차 올리기');
  type('가는 지역', '강릉 안목'); type('타는 지역', '서울역'); type('날짜', '2099-01-15'); type('시간', '09:00'); type('인원', '4명');
  type(/받는 금액/, '123000'); fireEvent.blur(screen.getByLabelText(/받는 금액/)); expect((screen.getByLabelText(/받는 금액/) as HTMLInputElement).value).toBe('123,000'); type(/^타는 곳/, '가짜로 1'); type(/^내리는 곳/, '가짜호텔'); type('기사님 이름', '김가짜'); type('기사님 휴대폰 번호', '010-0000-1111');
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('어느 회사인지');
  expect(world.post).not.toHaveBeenCalled();
  expect(screen.queryByText(/자가용$/)).toBeNull();
  fireEvent.click(screen.getByLabelText('렌터카'));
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
    driver: { name: '김가짜', phone: '01000001111', memberId: '' },
  });
  const share = vi.fn(async () => {}); vi.stubGlobal('navigator', Object.create(window.navigator, { share: { value: share } }));
  press('카톡으로 보내기');
  expect(share).toHaveBeenCalledWith({ text: '[가짜관광] 새 배차예요.\nhttps://x.test/driver/offer#t=x' });
  await waitFor(() => expect(onPhone()).toBeTruthy());
  expect(onPhone()).not.toContain('0000'); // 잠겨 있다
  expect((await readNotes(KEY)).sent.p1).toMatchObject({ phone: '01000001111' });
  forgetPartnerNotes();
  expect(onPhone()).toBeNull();
});

it('지난 배차를 다시 올리면 날짜와 렌터카 확인만 비고 나머지는 채워진다', async () => {
  await saved();
  board([one({ state: 'accepted', over: true, date: '2026-01-15' })]); show();
  fireEvent.click(await screen.findByRole('button', { name: '서울역에서 강릉 안목 다시 올리기' }));
  const value = (label: RegExp | string) => (screen.getByLabelText(label) as HTMLInputElement).value;
  expect([value('가는 지역'), value('날짜'), value('시간'), value(/받는 금액/), value(/^타는 곳/), value('기사님 휴대폰 번호')]).toEqual(['강릉 안목', '', '09:00', '123,000', '가짜로 1', '01000001111']);
  expect((screen.getByLabelText('그달 말일') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText(RENTAL) as HTMLInputElement).checked).toBe(false);
});

it('초대된 기사님을 고르면 알림으로 보낸다', async () => {
  board([], [{ id: 'm1', name: '박가짜', joined: true }]); show();
  fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  press('박가짜');
  expect(screen.getByRole('button', { name: '기사님께 알림 보내기' })).toBeTruthy();
  type('기사님 이름', '박가짜 '); type('기사님 이름', '박가짜'); // 이름을 손으로 적으면, 이름이 같아도 초대된 그분으로 보지 않는다
  expect(screen.getByRole('button', { name: '배차 올리기' })).toBeTruthy();
});

it('10분 동안 답이 없으면 알려 주고, 취소는 한 번 더 묻는다', async () => {
  board([one({ sentAtMs: Date.now() - 11 * 60_000 })]); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ }));
  await screen.findByText('10분 동안 답이 없어요');
  expect(screen.getByText(/배차를 올린 폰에만/)).toBeTruthy(); // 다른 폰에서는 링크가 없다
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
  await saved(); board([one({ state: 'expired', carrier: 'bus' })]); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ }));
  press('다시 올리기');
  type('날짜', '2099-01-20'); type('인원', '성인 2명 아동 1명'); fireEvent.click(screen.getByLabelText('차와 기사님이 같은 회사에서 나와요'));
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('숫자 하나로');
  type('인원', '2 1'); press('배차 올리기'); expect((await screen.findByRole('alert')).textContent).toContain('숫자 하나로');
  type('인원', '100'); type(/받는 금액/, '50,000.00');
  expect([(screen.getByLabelText('인원') as HTMLInputElement).value, (screen.getByLabelText(/받는 금액/) as HTMLInputElement).value]).toEqual(['100', '50,000.00']);
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('점은 빼');
  expect(world.post).not.toHaveBeenCalled();
  type('인원', '3'); type(/받는 금액/, '50000'); press('배차 올리기');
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

it('폰에 적은 번호와 글은 잠겨 있고, 그 초대의 열쇠로만, 기한 안의 것만 읽힌다', async () => {
  const now = Date.now();
  await saved();
  expect(onPhone()).not.toMatch(/0000|김가짜/);
  expect((await readNotes(KEY)).drivers).toHaveLength(1);
  expect((await readNotes(KEY, now + 2e6)).sent.p1).toMatchObject({ text: '', phone: '01000001111' });
  expect((await readNotes(KEY, now + 2e9)).sent).toEqual({});
  expect((await readNotes(KEY, now + 91 * 86_400_000)).drivers).toEqual([]);
  expect((await readNotes(KEY)).drivers).toEqual([]); // 기한이 지난 것은 폰에서도 지운다
  await saved();
  expect(await readNotes(OTHER_KEY)).toEqual(NO_NOTES);
  expect(onPhone()).toBeNull(); // 다른 회사 초대로 들어오거나 열쇠가 바뀌면 지운다
});

const MEMBER = { id: 'm1', name: '김가짜', joined: true };
const withMember = () => saved({ drivers: [{ name: '김가짜', phone: '01000001111', memberId: 'm1', atMs: Date.now() }] });
const again = async (patch = {}) => { board([one({ state: 'rejected', carrier: 'bus', memberId: 'm1', ...patch })], [MEMBER]); show(); fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ })); press('다시 올리기'); type('날짜', '2099-01-20'); };
const SAME = '차와 기사님이 같은 회사에서 나와요';

it('고른 기사님의 번호를 바꾸면 그분께 알림을 보내지 않는다', async () => {
  await withMember(); await again();
  expect(screen.getByRole('button', { name: '기사님께 알림 보내기' })).toBeTruthy();
  type('기사님 휴대폰 번호', '01000002222');
  expect(screen.getByRole('button', { name: '김가짜' }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByText(/알림 대신 카카오톡 링크로/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText(SAME)); press('배차 올리기');
  await waitFor(() => expect(world.post).toHaveBeenCalled());
  expect(world.post.mock.calls[0][0].driver).toEqual({ name: '김가짜', phone: '01000002222', memberId: '' });
});

it('번호가 이 폰에 없거나 초대가 지워진 분은 고른 채로 두지 않는다', async () => {
  await again();
  expect(screen.getByRole('button', { name: '김가짜' }).getAttribute('aria-pressed')).toBe('false');
  cleanup();
  await withMember(); board([one({ state: 'rejected', memberId: 'm1' })], []); show();
  fireEvent.click(await screen.findByRole('button', { name: /강릉 안목/ })); press('다시 올리기');
  expect((screen.getByLabelText('기사님 이름') as HTMLInputElement).value).toBe('');
});

it('쓰는 동안 그 기사님의 초대가 지워지면 링크로 바꿔 올리지 않고 다시 고르게 한다', async () => {
  await withMember(); await again();
  fireEvent.click(screen.getByLabelText(SAME));
  board([one({ state: 'rejected', carrier: 'bus', memberId: 'm1' })], []);
  document.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(screen.queryByRole('button', { name: '김가짜' })).toBeNull());
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('명단이 바뀌었어요');
  expect(world.post).not.toHaveBeenCalled();
});

it('같은 회사 확인은 그 기사님에 대한 것이라, 기사님을 바꾸면 풀린다', async () => {
  await withMember(); await again();
  const checked = () => (screen.getByLabelText(SAME) as HTMLInputElement).checked;
  fireEvent.click(screen.getByLabelText(SAME)); expect(checked()).toBe(true);
  type('기사님 이름', '이가짜'); expect(checked()).toBe(false);
  fireEvent.click(screen.getByLabelText(SAME)); type('기사님 휴대폰 번호', '01000003333'); expect(checked()).toBe(false);
  fireEvent.click(screen.getByLabelText(SAME)); fireEvent.click(screen.getByLabelText('택시')); expect(checked()).toBe(false);
});

it('답을 기다리는 사이 로그아웃하면 늦게 온 답이 번호와 링크를 다시 적지 않는다', async () => {
  await withMember(); await again();
  fireEvent.click(screen.getByLabelText(SAME));
  let done: (value: unknown) => void = () => {};
  world.post.mockImplementationOnce(() => new Promise((resolve) => { done = resolve; }));
  press('기사님께 알림 보내기');
  await waitFor(() => expect(world.post).toHaveBeenCalled());
  forgetPartnerNotes(); // 로그아웃 단추가 부른다
  done({ ok: true, data: { id: 'p2', text: '링크', expiresAtMs: Date.now() + 1e6, alerted: true } });
  await waitFor(() => expect(screen.queryByText('보내는 중이에요')).toBeNull());
  expect(onPhone()).toBeNull();
  const turn = noteTurn(); // 첫 배차: 폰에 아직 적은 것이 없다
  localStorage.setItem('cc_partner_out', 'other'); // 다른 탭의 로그아웃
  await saveNotes(NOTE(), KEY, turn);
  expect(onPhone()).toBeNull();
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

it('적어 둔 것의 기한은 화면을 켜 둔 동안에도 본다', () => {
  const now = Date.now(); const notes = NOTE();
  expect(pruneNotes(notes, now)).toBe(notes);
  expect(pruneNotes(notes, now + 2e6).sent.p1.text).toBe('');
});

it('번호를 고친 뒤 같은 기사님을 다시 누르면 새 번호가 남는다', async () => {
  await withMember(); await again();
  type('기사님 휴대폰 번호', '01000002222');
  press('김가짜');
  expect((screen.getByLabelText('기사님 휴대폰 번호') as HTMLInputElement).value).toBe('01000002222');
  expect(screen.getByRole('button', { name: '기사님께 알림 보내기' })).toBeTruthy();
});

it('쓰는 동안 다른 회사로 다시 초대되면 쓰던 화면을 닫고 앞 회사의 것을 남기지 않는다', async () => {
  await withMember(); await again();
  world.board = { account: 'a2', noteKey: OTHER_KEY, company: '견본여행', drivers: [], dispatches: [] };
  document.dispatchEvent(new Event('visibilitychange'));
  await screen.findByText('올린 배차가 없어요');
  expect(screen.getByText(/견본여행에서 올린 배차만/)).toBeTruthy();
  expect(full).toHaveBeenLastCalledWith(false);
  expect(onPhone()).toBeNull();
});

it('초대가 없어지면 폰에 적은 것을 지우고 바깥에 알린다. 인터넷이 끊긴 것과 다르다', async () => {
  await saved(); board([one()]); show();
  await screen.findByRole('button', { name: /강릉 안목/ });
  world.down = true; document.dispatchEvent(new Event('visibilitychange'));
  await screen.findByText(/지금 상태를 확인하지 못했어요/);
  expect(onPhone()).toBeTruthy(); expect(gone).not.toHaveBeenCalled();
  world.down = false; world.gone = 'NOT_INVITED'; document.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(gone).toHaveBeenCalled());
  expect(onPhone()).toBeNull();
});

it('폰에 적지 못해도 방금 올린 배차의 글은 화면에 남는다', async () => {
  await withMember(); await again();
  fireEvent.click(screen.getByLabelText(SAME));
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
  board([one({ memberId: 'm1' })], [MEMBER]);
  press('기사님께 알림 보내기');
  await screen.findByRole('button', { name: '카톡으로 보내기' });
  document.dispatchEvent(new Event('visibilitychange'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByRole('button', { name: '카톡으로 보내기' })).toBeTruthy();
  full.mockRestore();
});
