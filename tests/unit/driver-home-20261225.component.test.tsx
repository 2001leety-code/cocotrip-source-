// @vitest-environment jsdom
/** 배차 바로가기 화면과 초대 창 (2026-12-25). 이름, 이메일, 배차는 시험용 가짜다. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const world = vi.hoisted(() => ({
  user: null as { uid: string; email: string } | null, fetch: null as unknown as ReturnType<typeof vi.fn>, on: false,
  push: { state: 'default', subscribe: vi.fn(), phoneId: vi.fn() }, login: vi.fn(), out: vi.fn(),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: world.user, loading: false, error: null }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/hooks/usePushSubscription', () => ({ usePushSubscription: () => ({ ...world.push, busy: false }) }));
vi.mock('@/lib/authFetch', () => ({ authFetch: (...args: unknown[]) => world.fetch(...args) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: () => world.login(), signOutUser: () => world.out() }));

import DriverHome from '../../src/pages/DriverHome';
import { DispatchMembersManager } from '../../src/components/admin/DispatchMembersManager';

const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1';
const OFFER = { id: 'o1', state: 'open', msLeft: 28 * 60_000 - 5_000, summary: { date: '2027-01-15', lastDay: '', time: '09:00', afterShow: false, pax: 4, from: '서울역', to: '강릉 안목' } };
const json = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body });
const answer = (status: number, body: unknown) => { world.fetch = vi.fn(async () => json(status, body)); };
const home = (offers: unknown[] = []) => answer(200, { ok: true, data: { name: '김가짜', phones: world.on ? ['phone-1'] : [], offers } });
const realNavigator = window.navigator;
const phone = (userAgent: string, standalone = false) => {
  vi.stubGlobal('navigator', Object.create(realNavigator, { userAgent: { value: userAgent }, maxTouchPoints: { value: 5 } }));
  vi.stubGlobal('matchMedia', () => ({ matches: standalone }));
};
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => { phone(ANDROID); vi.stubGlobal('Notification', { permission: 'granted' }); world.user = null; world.on = false; world.push = { state: 'default', subscribe: vi.fn(async () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' }, vapidPublicKey: 'v' })), phoneId: vi.fn(async () => 'phone-1') }; world.login = vi.fn(async () => {}); world.out = vi.fn(async () => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('들어오기 전', () => {
  it('꺼져 있으면 로그인도 물어보지 않는다', async () => {
    answer(404, { ok: false, code: 'OFF' });
    render(<DriverHome />);
    await screen.findByText('아직 열지 않았어요');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('쓰던 분은 꺼진 뒤에도 로그아웃할 수 있다', async () => {
    world.user = { uid: 'u', email: 'kim@example.com' };
    answer(404, { ok: false, code: 'OFF' });
    render(<DriverHome />);
    const out = await screen.findByRole('button', { name: '로그아웃' });
    answer(200, { ok: true, data: {} });
    fireEvent.click(out);
    await waitFor(() => expect(world.out).toHaveBeenCalled());
    expect(JSON.parse(world.fetch.mock.calls[0][1].body)).toEqual({ action: 'leave', phone: 'phone-1' }); // 앞서 이 폰에서 켠 알림도 함께 지운다
  });

  it('로그인 전이면 구글 로그인을 띄우고, 실패하면 다시 누르라고 한다', async () => {
    answer(401, { ok: false, code: 'AUTH_FAILED' });
    world.login = vi.fn(async () => { throw new Error('closed'); });
    render(<DriverHome />);
    fireEvent.click(await screen.findByRole('button', { name: '구글로 로그인' }));
    expect((await screen.findByRole('alert')).textContent).toContain('다시 눌러');
  });

  it('카카오톡 창에서는 로그인 대신 밖에서 열게 한다', async () => {
    answer(401, {});
    phone(`${ANDROID} KAKAOTALK 25.1.0`);
    const { unmount } = render(<DriverHome />);
    expect((await screen.findByRole('link', { name: '크롬으로 열기' })).getAttribute('href')).toBe(`kakaotalk://web/openExternal?url=${encodeURIComponent(`${location.origin}/driver`)}`);
    expect(screen.queryByRole('button', { name: '구글로 로그인' })).toBeNull();
    unmount();
    phone(`${ANDROID} Instagram 300.0`);
    render(<DriverHome />);
    expect((await screen.findByRole('link', { name: '크롬으로 열기' })).getAttribute('href')).toMatch(/^intent:\/\/.*\/driver#Intent;scheme=https;package=com\.android\.chrome;end$/);
  });

  it('아이폰은 바로가기를 먼저 만들게 하고, 바로가기 안에서는 바로 로그인한다', async () => {
    answer(401, {});
    phone(IPHONE);
    const { unmount } = render(<DriverHome />);
    await screen.findByText('"홈 화면에 추가" 고르기');
    expect(screen.queryByRole('button', { name: '구글로 로그인' })).toBeNull();
    fireEvent.click(button('알림 없이 배차만 보기'));
    button('구글로 로그인');
    unmount();
    phone(IPHONE, true);
    render(<DriverHome />);
    await screen.findByRole('button', { name: '구글로 로그인' });
  });

  it('초대하지 않은 계정이면 어느 계정인지 알려 주고 나갈 수 있다', async () => {
    world.user = { uid: 'u', email: 'other@example.com' };
    answer(403, { ok: false, code: 'NOT_INVITED' });
    render(<DriverHome />);
    await screen.findByText(/other@example\.com 계정은 명단에 없어요/);
    fireEvent.click(button('다른 계정으로 들어오기'));
    expect(world.out).toHaveBeenCalled();
  });
});

describe('개인정보 글', () => {
  beforeEach(() => { world.user = { uid: 'u', email: 'kim@example.com' }; });
  const consent = (more: object = {}, company = '') => answer(200, { ok: true, data: { name: '김가짜', consent: { text: company ? 'partner-20261225' : 'driver-20261225', declined: false, ...more }, ...(company ? { company } : {}) } });
  const asked = () => world.fetch.mock.calls.filter((one) => one[1]?.body).map((one) => JSON.parse(one[1].body));

  it('배차보다 먼저 보이고, 동의하면 본 글의 판을 보내고 들어간다', async () => {
    consent();
    render(<DriverHome />);
    await screen.findByRole('heading', { name: '배차를 받으려면 이 정보가 필요해요' });
    for (const word of ['받는 것', '쓰는 곳', '두는 기간', '안 받는 것']) expect(screen.getByText(word)).toBeTruthy();
    expect(screen.getByRole('link', { name: '개인정보처리방침 보기' }).getAttribute('href')).toBe('/privacy');
    expect(screen.queryByRole('button', { name: '알림 켜기' })).toBeNull();
    home([OFFER]);
    fireEvent.click(button('확인했고 동의해요'));
    await screen.findByText('답을 기다리는 배차 1건');
    expect(asked()).toEqual([{ action: 'agree', text: 'driver-20261225' }]);
  });

  it('처음이면 확인 번호 여섯 자리부터 적고 글을 본다. 틀리면 번호 화면으로 돌아온다', async () => {
    consent({ code: true });
    render(<DriverHome />);
    const next = await screen.findByRole('button', { name: '다음' }) as HTMLButtonElement;
    expect(screen.queryByRole('button', { name: '확인했고 동의해요' })).toBeNull();
    fireEvent.change(screen.getByLabelText('확인 번호'), { target: { value: '12a34 5' } });
    expect(next.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('확인 번호'), { target: { value: '123 456' } }); // 띄어 붙여 넣어도 된다
    fireEvent.click(next);
    answer(403, { ok: false, code: 'WRONG_CODE' });
    fireEvent.click(await screen.findByRole('button', { name: '확인했고 동의해요' }));
    expect((await screen.findByRole('alert')).textContent).toContain('번호가 달라요');
    expect((screen.getByLabelText('확인 번호') as HTMLInputElement).value).toBe('');
    expect(asked()).toEqual([{ action: 'agree', text: 'driver-20261225', code: '123456' }]);
  });

  it('카카오톡 링크를 고르면 그렇게 알려 주고, 나중에 마음을 바꿀 수 있다', async () => {
    consent();
    render(<DriverHome />);
    const no = await screen.findByRole('button', { name: '카카오톡 링크로 받을게요' });
    consent({ declined: true });
    fireEvent.click(no);
    await screen.findByRole('heading', { name: '카카오톡 링크로 보내 드릴게요' });
    expect(asked()).toEqual([{ action: 'decline' }]);
    fireEvent.click(button('이 화면에서 받기'));
    button('확인했고 동의해요');
  });

  it('사장님께는 사장님 글이 보이고, 저장하지 못하면 다시 누르라고 하고, 로그아웃할 수 있다', async () => {
    consent({}, '가짜관광');
    render(<DriverHome />);
    await screen.findByRole('heading', { name: '배차를 올리려면 이 정보가 필요해요' });
    expect(screen.getByText(/회사 이름, 올린 배차/)).toBeTruthy();
    answer(500, { ok: false, code: 'INTERNAL_ERROR' });
    fireEvent.click(button('확인했고 동의해요'));
    expect((await screen.findByRole('alert')).textContent).toContain('다시 눌러');
    answer(200, { ok: true, data: {} });
    fireEvent.click(button('로그아웃'));
    await waitFor(() => expect(world.out).toHaveBeenCalled());
  });

  it('서버의 글이 새 판이면 옛 글에 동의하게 하지 않는다', async () => {
    consent({ text: 'driver-20270101' });
    render(<DriverHome />);
    await screen.findByText('화면이 새로 바뀌었어요');
    expect(screen.queryByRole('button', { name: '확인했고 동의해요' })).toBeNull();
  });
});

describe('들어온 뒤', () => {
  beforeEach(() => { world.user = { uid: 'u', email: 'kim@example.com' }; });

  it('기다리는 배차를 보이고, 누르면 서버가 준 주소로 연다', async () => {
    home([OFFER, { ...OFFER, id: 'o2', state: 'accepted', msLeft: 0 }]);
    const assign = vi.fn(); vi.stubGlobal('location', { assign, origin: location.origin, pathname: '/driver' });
    render(<DriverHome />);
    await screen.findByText('답을 기다리는 배차 1건');
    expect(screen.getByText('28분 안에 답하기')).toBeTruthy();
    expect(screen.getByText('수락했어요')).toBeTruthy();
    expect(screen.getAllByText(/1월 15일/)[0].textContent).toBe('1월 15일오전 9시');
    world.fetch = vi.fn(async () => json(200, { ok: true, data: { url: '/driver/offer#t=x' } }));
    fireEvent.click(screen.getAllByRole('button', { name: /강릉 안목/ })[0]);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/driver/offer#t=x'));
    expect(JSON.parse(world.fetch.mock.calls[0][1].body)).toEqual({ action: 'open', offerId: 'o1' });
  });

  it('수락한 운행은 내 일정 달력에 초록으로 보이고, 같은 날 새 배차가 오면 알려 준다', async () => {
    const date = new Date(Date.now() + 9 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
    const ride = { ...OFFER, id: 'o2', state: 'accepted', msLeft: 0, sender: '가짜관광', summary: { ...OFFER.summary, date, time: '13:00', to: '수원 화성' } };
    home([{ ...OFFER, summary: { ...OFFER.summary, date } }, ride]);
    render(<DriverHome />);
    await screen.findByText('내 일정');
    expect(screen.getByLabelText(new RegExp(`^${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일, 운행$`)).className).toContain('ride');
    expect(screen.getByText('같은 날 운행이 있어요: 오후 1시, 수원 화성')).toBeTruthy();
    expect(screen.getByText('가짜관광')).toBeTruthy();
  });

  it('보낸 사장님이 취소한 배차는 취소됐다고 따로 보인다', async () => {
    home([{ ...OFFER, state: 'cancelled', msLeft: 0 }]);
    render(<DriverHome />);
    expect(await screen.findByText('취소된 배차')).toBeTruthy();
    expect(screen.getByText('취소됐어요').className).toBe('no');
    expect(screen.queryByText('내 일정')).toBeNull();
  });

  it('알림을 켜고, 시험 알림을 보내고, 로그아웃할 때 그 폰의 배차 알림도 끈다. 사이트의 다른 알림은 건드리지 않는다', async () => {
    home();
    render(<DriverHome />);
    const on = await screen.findByRole('button', { name: '알림 켜기' });
    world.fetch = vi.fn(async (_url: string, init?: { body?: string }) => json(200, { ok: true, data: init?.body ? {} : { name: '김가짜', phones: ['phone-1'], offers: [] } }));
    fireEvent.click(on);
    await screen.findByRole('button', { name: '시험 알림 보내기' });
    expect(JSON.parse(world.fetch.mock.calls[0][1].body)).toEqual({ action: 'alerts', phone: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } } });
    world.fetch = vi.fn(async () => json(200, { ok: true, data: { sent: 1 } }));
    fireEvent.click(await screen.findByRole('button', { name: '시험 알림 보내기' }));
    await screen.findByText(/시험 알림을 보냈어요/);
    fireEvent.click(button('로그아웃'));
    await waitFor(() => expect(world.out).toHaveBeenCalled());
    expect(JSON.parse(world.fetch.mock.calls.at(-1)![1].body)).toEqual({ action: 'leave', phone: 'phone-1' });
  });

  it('알림 끄기는 서버에 이 폰만 알리고, 메일 주소를 이어받은 다른 분께는 다시 초대받으라고 한다', async () => {
    world.on = true; home();
    render(<DriverHome />);
    const off = await screen.findByRole('button', { name: '알림 끄기' });
    world.on = false; home();
    fireEvent.click(off);
    await screen.findByRole('button', { name: '알림 켜기' });
    expect(JSON.parse(world.fetch.mock.calls[0][1].body)).toEqual({ action: 'quiet', phone: 'phone-1' });
    cleanup(); answer(403, { ok: false, code: 'OTHER_ACCOUNT' });
    render(<DriverHome />);
    await screen.findByText(/먼저 들어온 분과 구글 계정이 달라요/);
  });

  it('알림을 끄지 못하면 로그아웃하지 않는다', async () => {
    world.on = true; home();
    render(<DriverHome />);
    await screen.findByRole('button', { name: '시험 알림 보내기' });
    answer(500, { ok: false, code: 'INTERNAL_ERROR' });
    fireEvent.click(button('로그아웃'));
    await screen.findByText(/로그아웃하지 못했어요/);
    expect(world.out).not.toHaveBeenCalled();
  });

  it('계정을 바꾸면 앞 분의 배차가 바로 사라지고, 앞 분 것으로 늦게 온 답도 보이지 않는다', async () => {
    home([OFFER]);
    const { rerender } = render(<DriverHome />);
    await screen.findByText('답을 기다리는 배차 1건');
    let late: (value: unknown) => void = () => {};
    world.fetch = vi.fn(() => new Promise((resolve) => { late = resolve; }));
    document.dispatchEvent(new Event('visibilitychange'));
    const old = late;
    world.user = { uid: 'u2', email: 'lee@example.com' };
    rerender(<DriverHome />);
    expect(screen.queryByText(/강릉 안목/)).toBeNull();
    await act(async () => { old(json(200, { ok: true, data: { name: '김가짜', phones: [], offers: [OFFER] } })); });
    expect(screen.queryByText(/강릉 안목/)).toBeNull();
    await act(async () => { late(json(200, { ok: true, data: { name: '이가짜', phones: [], offers: [] } })); });
    await screen.findByText('이가짜 기사님');
  });

  it('알림을 막아 두었으면 켜는 단추 대신 푸는 법을 알려 준다', async () => {
    home(); world.push.state = 'denied';
    render(<DriverHome />);
    await screen.findByText(/알림이 막혀 있어요/);
    expect(screen.queryByRole('button', { name: '알림 켜기' })).toBeNull();
  });

  it('보고 있다가 인터넷이 끊겨도 보던 배차는 남는다', async () => {
    home([OFFER]);
    render(<DriverHome />);
    await screen.findByText('답을 기다리는 배차 1건');
    world.fetch = vi.fn(async () => { throw new Error('offline'); });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(world.fetch).toHaveBeenCalled());
    expect(screen.getByText('답을 기다리는 배차 1건')).toBeTruthy();
  });
});

describe('사장님으로 들어온 뒤', () => {
  it('올리기를 누르면 그 화면만 남고, 목록으로 돌아오면 알림 안내가 다시 보인다', async () => {
    world.user = { uid: 'u', email: 'boss@example.com' };
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    world.fetch = vi.fn(async (url: string) => json(200, { ok: true, data: url.includes('partner') ? { company: '가짜관광', drivers: [], dispatches: [] } : { name: '나사장', company: '가짜관광', phones: [], offers: [] } }));
    render(<DriverHome />);
    await screen.findByRole('button', { name: '알림 켜기' });
    fireEvent.click(await screen.findByRole('button', { name: '새 배차 올리기' }));
    await screen.findByText('표지판을 채워 주세요');
    expect(screen.queryByRole('button', { name: '알림 켜기' })).toBeNull();
    fireEvent.click(button('목록으로'));
    expect(button('알림 켜기')).toBeTruthy();
    expect(screen.queryByText('새 배차가 없어요')).toBeNull();
  });
});

describe('초대 창', () => {
  const MEMBER = { id: 'm1', email: 'kim@example.com', name: '김가짜', joined: false };
  it('초대하고, 지울 때는 한 번 더 묻고, 꺼져 있으면 알려 준다', async () => {
    answer(200, { ok: true, data: { on: false, members: [] } });
    const { unmount } = render(<DispatchMembersManager onClose={() => {}} />);
    await screen.findByText(/지금은 꺼져 있습니다/);
    expect(screen.queryByRole('button', { name: '초대하기' })).toBeNull();
    unmount();
    answer(200, { ok: true, data: { on: true, members: [] } });
    render(<DispatchMembersManager onClose={() => {}} />);
    await screen.findByRole('button', { name: '초대하기' });
    answer(200, { ok: true, data: { on: true, members: [MEMBER], code: { id: 'm1', number: '012345' } } });
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: '김가짜' } });
    fireEvent.change(screen.getByLabelText('구글 이메일'), { target: { value: 'kim@example.com' } });
    fireEvent.click(button('초대하기'));
    const letter = (await screen.findByLabelText('김가짜 님께 보낼 글') as HTMLTextAreaElement).value;
    for (const word of ['김가짜 기사님', 'kim@example.com', 'https://cocotripkr.com/driver', '확인 번호: 012345']) expect(letter).toContain(word);
    fireEvent.click(await screen.findByRole('button', { name: '김가짜 지우기' }));
    expect(world.fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(button('김가짜 정말 지우기'));
    await waitFor(() => expect(world.fetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(world.fetch.mock.calls[1][1].body)).toEqual({ action: 'remove', id: 'm1' });
  });
});
