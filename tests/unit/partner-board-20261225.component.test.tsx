// @vitest-environment jsdom
/** 사장님이 배차를 올리는 화면 (2026-12-25). 회사, 이름, 번호, 배차는 시험용 가짜다. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const world = vi.hoisted(() => ({ board: null as unknown, post: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock('@/lib/authFetch', () => ({
  authFetch: async (_url: string, init: { body?: string }) => {
    const answer = init.body ? await world.post(JSON.parse(init.body)) : { ok: true, data: world.board };
    return { ok: answer.ok, status: answer.ok ? 200 : 400, json: async () => answer };
  },
}));
import { PartnerBoard } from '../../src/pages/driver/PartnerBoard';
import { forgetPartnerNotes } from '../../src/pages/driver/driverText';

const TRIP = { to: '강릉 안목', from: '서울역', pickup: '가짜로 1', dropoff: '가짜호텔', date: '2099-01-15', time: '09:00', pax: 4, payKrw: 123_000, payWhen: 'month', carrier: 'rental' };
const one = (patch = {}) => ({ id: 'p1', state: 'sent', ...TRIP, driverName: '김가짜', memberId: '', sentAtMs: Date.now() - 60_000, expiresAtMs: Date.now() + 29 * 60_000, openedAtMs: 0, over: false, ...patch });
const board = (dispatches: unknown[] = [], drivers: unknown[] = []) => { world.board = { company: '가짜관광', drivers, dispatches }; };
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const show = () => render(<PartnerBoard onFull={() => {}} />);

beforeEach(() => { localStorage.clear(); window.scrollTo = vi.fn() as unknown as typeof window.scrollTo; world.post = vi.fn(async () => ({ ok: true, data: { id: 'p1', text: '[가짜관광] 새 배차예요.\nhttps://x.test/driver/offer#t=x', alerted: false } })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('표지판을 채워 올리고, 글을 카톡으로 보내고, 번호는 이 폰에만 적어 둔다', async () => {
  board(); show();
  await screen.findByText('올린 배차가 없어요');
  press('새 배차 올리기');
  type('가는 지역', '강릉 안목'); type('타는 지역', '서울역'); type('날짜', '2099-01-15'); type('시간', '09:00'); type('인원', '4명');
  type(/받는 금액/, '123000'); type(/^타는 곳/, '가짜로 1'); type(/^내리는 곳/, '가짜호텔'); type('기사님 이름', '김가짜'); type('기사님 휴대폰 번호', '010-0000-1111');
  press('배차 올리기');
  expect((await screen.findByRole('alert')).textContent).toContain('어느 회사인지');
  expect(world.post).not.toHaveBeenCalled();
  expect(screen.queryByText(/자가용$/)).toBeNull();
  fireEvent.click(screen.getByLabelText('렌터카'));
  world.post.mockResolvedValueOnce({ ok: false, code: 'RENTAL_NOT_GUEST' });
  press('배차 올리기');
  await screen.findByText('렌터카는 외국인 손님 이름으로 빌린 차만 올릴 수 있어요.');
  fireEvent.click(screen.getByLabelText('외국인 손님 이름으로 차를 빌렸어요'));
  board([one()]);
  press('배차 올리기');
  await screen.findByText(/답을 기다리고/);
  expect(world.post.mock.calls[1][0]).toEqual({
    action: 'send', form: { to: '강릉 안목', from: '서울역', pickup: '가짜로 1', dropoff: '가짜호텔', date: '2099-01-15', time: '09:00', payWhen: 'day', carrier: 'rental', pax: 4, payKrw: 123_000, rentedByGuest: true },
    driver: { name: '김가짜', phone: '01000001111' },
  });
  const share = vi.fn(async () => {}); vi.stubGlobal('navigator', Object.create(window.navigator, { share: { value: share } }));
  press('카톡으로 보내기');
  expect(share).toHaveBeenCalledWith({ text: '[가짜관광] 새 배차예요.\nhttps://x.test/driver/offer#t=x' });
  expect(localStorage.getItem('cc_partner_notes')).toContain('01000001111');
  forgetPartnerNotes();
  expect(localStorage.length).toBe(0);
});

it('지난 배차를 다시 올리면 날짜와 렌터카 확인만 비고 나머지는 채워진다', async () => {
  localStorage.setItem('cc_partner_notes', JSON.stringify({ phones: { 김가짜: '01000001111' }, texts: {} }));
  board([one({ state: 'accepted', over: true, date: '2026-01-15' })]); show();
  fireEvent.click(await screen.findByRole('button', { name: '서울역에서 강릉 안목 다시 올리기' }));
  const value = (label: RegExp | string) => (screen.getByLabelText(label) as HTMLInputElement).value;
  expect([value('가는 지역'), value('날짜'), value('시간'), value(/받는 금액/), value(/^타는 곳/), value('기사님 휴대폰 번호')]).toEqual(['강릉 안목', '', '09:00', '123,000', '가짜로 1', '01000001111']);
  expect((screen.getByLabelText('이달 말') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText('외국인 손님 이름으로 차를 빌렸어요') as HTMLInputElement).checked).toBe(false);
});

it('초대된 기사님을 고르면 알림으로 보낸다', async () => {
  board([], [{ id: 'm1', name: '박가짜', joined: true }]); show();
  fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
  press('박가짜');
  expect(screen.getByRole('button', { name: '기사님께 알림 보내기' })).toBeTruthy();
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
