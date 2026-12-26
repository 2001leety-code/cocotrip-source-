/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore 와 가짜 응답. */
/**
 * 배차 바로가기 (2026-12-25). 지키는 것:
 *   1) 스위치가 꺼져 있으면 아무것도 열리지 않고 알림도 가지 않는다. 카카오톡 링크는 그대로다
 *   2) 초대한 구글 계정만, 그것도 본인에게 온 배차만 연다  3) 초대를 지우면 이미 받은 알림의 링크도 바로 닫힌다
 *      알림의 주소만 받은 사람은 열지 못한다: 그 기사님으로 로그인한 브라우저의 표시(쿠키)가 함께 있어야 한다
 *   4) 알림과 목록에 금액, 손님 정보, 이메일이 없다  5) 저장한 기록에 임시 열쇠와 휴대폰 번호가 없다
 * 이름, 번호, 이메일, 금액은 모두 시험용 가짜다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldValue, fakeDb } from './helpers/fake-firestore';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { createDriverOffers, DRIVER_OFFER_PASSES, handleDriverOffer, makeOfferPass, memberOffers, offerSummary, sweepDriverOffers } from '../../api/_shared/driver-offer.js';
// @ts-expect-error — ESM .js
import { addMember, addPhone, agreeMember, alertMember, keepSession, listMembers, memberOfLogin, offerAlertText, removeMember } from '../../api/_shared/dispatch-members.js';
// @ts-expect-error — ESM .js
import { RUNTIME_FLAG_KEYS } from '../../api/_shared/runtime-flags.js';

const world = vi.hoisted(() => ({ db: null as any, user: null as any, push: null as any }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => world.db }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => world.user }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async (req: any) => (req.headers.admin ? { ok: true } : { ok: false, status: 401, error: 'no' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_send-push.js', () => ({ sendPushToPhones: (...args: any[]) => world.push(...args) }));
// @ts-expect-error — ESM .js
const { default: home } = await import('../../api/driver-home.js');
// @ts-expect-error — ESM .js
const { default: adminMembers } = await import('../../api/admin-dispatch-members.js');
// @ts-expect-error — ESM .js
const { default: adminOffers } = await import('../../api/admin-driver-offers.js');

/** 알림을 켠 폰. 주소는 시험용 가짜다 */
const PHONE = (uid: string) => expect.objectContaining({ endpoint: `https://fcm.googleapis.com/fcm/send/${uid}` });
const FLAGS = 'admin_config/runtime_flags';
const [DEVICE_A, DEVICE_B] = ['a'.repeat(43), 'b'.repeat(43)];
const MAIL = 'kim.driver@example.com';
const BOOKING = {
  status: 'CONFIRMED', productType: 'charter_day', tourDate: '2099-01-15', tourTime: '09:30', paxCount: 4,
  pickupLocation: 'Secret Hotel Myeongdong, 77 Toegye-ro, Jung-gu, Seoul', dropoffLocation: 'Hidden Resort, Pyeongchang',
  bookerName: 'HONG GILDONG', customerPhone: '+82 10-0000-0000', payerEmail: 'guest@example.com', amountKRW: 654321, memo: 'Notes: wheelchair',
};
const SECRETS = ['Secret Hotel', 'Hidden Resort', 'HONG', '0000-0000', 'guest@', 'wheelchair', '654321', '77000', '77,000', MAIL];
const clean = (value: unknown) => { const text = JSON.stringify(value); for (const word of SECRETS) expect(text).not.toContain(word); };
const passOf = (url: string) => { expect(url).toMatch(/^\/driver\/offer#t=[\w-]{43}$/); return url.split('#t=')[1]; };

const call = async (handler: any, method: string, { body, query = {}, admin = false, cookie = '' }: any = {}) => {
  let status = 0; let text = ''; let set = '';
  await handler({ method, body, query, headers: { cookie, ...(admin ? { admin: '1' } : {}) } }, { writeHead: (code: number, out: any) => { status = code; set = out['Set-Cookie'] || ''; }, end: (out: string) => { text = out || ''; } });
  return { status, json: text ? JSON.parse(text) : null, set };
};
const login = (email = MAIL, uid = 'uid-kim', emailVerified = true, loginAt = 100) => { world.user = { ok: true, email, uid, emailVerified, loginAt }; };
const member = async (name = '김기사', email = MAIL) => { const { code } = await addMember(world.db, { email, name }); return { ...(await listMembers(world.db)).find((one: any) => one.email === email), code }; };
/** 초대하고, 개인정보 글에 동의한 기사님. 로그인 표시는 아직 없다 */
const agreed = async (name?: string, email = MAIL) => {
  const one = await member(name, email);
  await agreeMember(world.db, { id: one.id, auth: { uid: email === MAIL ? 'uid-kim' : 'uid-lee' }, text: 'driver-20261225', code: one.code });
  return one;
};
/** 자기 폰에서 로그인까지 한 기사님. session = 그 폰의 로그인 표시 */
const invite = async (name = '김기사', email = MAIL) => {
  const one = await agreed(name, email);
  const session = await keepSession(world.db, await memberOfLogin(world.db, { ok: true, email, uid: email === MAIL ? 'uid-kim' : 'uid-lee', emailVerified: true }), '', 100);
  await addPhone(world.db, { id: one.id, loginAt: 100, uid: email === MAIL ? 'uid-kim' : 'uid-lee', phone: { endpoint: `https://fcm.googleapis.com/fcm/send/${email === MAIL ? 'uid-kim' : 'uid-lee'}`, keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(20) } } });
  mine = mine || session;
  return { ...one, session };
};
let mine = ''; // 맨 먼저 초대한 분의 폰
const postOffer = (drivers: any[]) => call(adminOffers, 'POST', { admin: true, body: { orderID: 'ORD-1', drivers, payKrw: 77_000, shown: [] } });
const kim = (memberId?: string, name = '김기사') => ({ name, phone: '010-0000-1111', ...(memberId ? { memberId } : {}) });
const answer = (action: string, token: string, extra: any = {}) => handleDriverOffer({ db: world.db, FieldValue, action, token, device: DEVICE_A, session: mine, ...extra });

beforeEach(() => {
  mine = '';
  world.db = fakeDb({ 'bookings/ORD-1': BOOKING, [FLAGS]: { dispatch_app_enabled: true } });
  world.push = vi.fn(async () => ({ sent: 1, gone: [] }));
  world.user = { ok: false, status: 401, error: 'no token' };
});
const off = () => world.db.collection('admin_config').doc('runtime_flags').set({});

describe('꺼져 있을 때', () => {
  it('처음 값은 꺼짐이다', () => { expect(RUNTIME_FLAG_KEYS.dispatch_app_enabled.default).toBe(false); });

  it('화면도 목록도 닫혀 있고, 고른 기사님으로 링크를 만들지 않고, 알림도 없다', async () => {
    const one = await invite(); login(); await off();
    expect(await call(home, 'GET')).toEqual({ status: 404, json: { ok: false, code: 'OFF' }, set: '' });
    expect((await call(home, 'POST', { body: { action: 'test' } })).status).toBe(404);
    expect((await postOffer([kim(one.id)])).json.code).toBe('MEMBER_CHANGED');
    expect((await call(adminOffers, 'GET', { admin: true, query: { orderID: 'ORD-1' } })).json.data).not.toHaveProperty('members');
    expect((await call(adminMembers, 'POST', { admin: true, body: { action: 'add', email: 'new@example.com', name: '새기사' } })).json.code).toBe('OFF');
    expect((await call(adminMembers, 'POST', { admin: true, body: { action: 'remove', id: one.id } })).status).toBe(200);
    expect(world.push).not.toHaveBeenCalled();
    expect([...world.db.docs.keys()].some((key) => key.startsWith('driver_offers/'))).toBe(false);
  });

  it('카카오톡 링크는 예전 그대로 만들어지고 번호로 수락된다', async () => {
    await off();
    const { status, json } = await postOffer([kim()]);
    expect(status).toBe(200);
    expect(Object.keys(json.data.offers[0]).sort()).toEqual(['driverName', 'id', 'message', 'url']);
    const token = json.data.offers[0].url.split('#t=')[1];
    const { result } = await answer('view', token);
    expect(result).toMatchObject({ state: 'open' });
    expect(result).not.toHaveProperty('known');
    expect((await answer('accept', token, { seen: result.seen })).result.notice).toBe('phone');
    expect((await answer('accept', token, { seen: result.seen, phone: '010-0000-1111' })).result.state).toBe('accepted');
  });

  it('알림을 받은 뒤 끄면 그 링크도 열리지 않는다', async () => {
    const one = await invite(); await postOffer([kim(one.id)]);
    const pass = passOf(world.push.mock.calls[0][1].url);
    await off();
    expect((await answer('view', pass)).result).toEqual({ state: 'reopen' });
  });
});

describe('들어올 수 있는 분', () => {
  it('로그인 전 401, 초대 안 됨 403, 확인 안 된 이메일 403, 초대한 분 200', async () => {
    await agreed();
    expect((await call(home, 'GET')).status).toBe(401);
    login('other@example.com'); expect((await call(home, 'GET')).json.code).toBe('NOT_INVITED');
    login(MAIL, 'uid-kim', false); expect((await call(home, 'GET')).json.code).toBe('NOT_INVITED');
    login(MAIL.toUpperCase()); expect((await call(home, 'GET')).json).toEqual({ ok: true, data: { name: '김기사', phones: [], offers: [] } });
    expect((await listMembers(world.db))[0].joined).toBe(true);
  });

  it('초대는 관리자만, 같은 이메일은 한 번만, 지우면 바로 못 들어온다', async () => {
    expect((await call(adminMembers, 'GET')).status).toBe(401);
    const add = (body: any) => call(adminMembers, 'POST', { admin: true, body: { action: 'add', ...body } });
    expect((await add({ email: 'not-mail', name: '김기사' })).json.code).toBe('INVALID_EMAIL');
    expect((await add({ email: MAIL, name: ' ' })).json.code).toBe('INVALID_NAME');
    const made = await add({ email: ` ${MAIL.toUpperCase()} `, name: '김기사' });
    expect(made.json.data).toEqual({ on: true, partnerOn: false, code: { id: made.json.data.members[0].id, number: expect.stringMatching(/^\d{6}$/) }, members: [{ id: expect.stringMatching(/^[0-9a-f]{64}$/), email: MAIL, name: '김기사', joined: false, known: false, declined: false, company: '', from: [] }] });
    expect((await add({ email: MAIL, name: '다른이름' })).status).toBe(409);
    login(); expect((await call(home, 'GET')).status).toBe(200);
    expect((await call(adminMembers, 'POST', { admin: true, body: { action: 'remove', id: made.json.data.members[0].id } })).json.data.members).toEqual([]);
    expect((await call(home, 'GET')).status).toBe(403);
    expect((await call(adminMembers, 'POST', { admin: true, body: { action: 'remove', id: '../x' } })).status).toBe(400);
  });
});

describe('알림으로 온 배차', () => {
  it('고른 기사님께만 알림이 가고, 번호 없이 수락하고, 다른 폰에서도 본인 배차를 다시 본다', async () => {
    const one = await invite();
    const { json } = await postOffer([kim(one.id)]);
    expect(json.data.offers[0].alerted).toBe(true);
    expect(world.push).toHaveBeenCalledTimes(1);
    const [phones, alert] = world.push.mock.calls[0];
    expect(phones).toEqual([PHONE('uid-kim')]);
    clean(alert);
    const pass = passOf(alert.url);
    const { result } = await answer('view', pass);
    expect(result).toMatchObject({ state: 'open', driverName: '김기사', payKrw: 77_000, known: true });
    expect((await answer('accept', pass, { seen: 'old' })).result.notice).toBe('changed');
    expect((await answer('accept', pass, { seen: result.seen })).result.state).toBe('accepted');
    expect(world.db.docs.get('bookings/ORD-1').data).toMatchObject({ dispatchStatus: 'accepted', driver: '김기사' });
    expect((await answer('guest', pass, { device: DEVICE_B })).result).toMatchObject({ state: 'accepted', known: true });
    // 카카오톡 링크는 여전히 수락한 폰에서만 열린다
    const link = json.data.offers[0].url.split('#t=')[1];
    expect((await answer('view', link, { device: DEVICE_B })).result.state).toBe('other_device');
  });

  it('초대를 지우거나, 열쇠가 지났거나, 남의 배차를 가리키면 열리지 않는다', async () => {
    const [own, other] = [await invite(), await invite('이기사', 'lee.driver@example.com')];
    const { json } = await postOffer([kim(own.id)]);
    const offerId = json.data.offers[0].id;
    const pass = passOf(world.push.mock.calls[0][1].url);
    const foreign = await makeOfferPass({ db: world.db, offerId, memberId: other.id });
    for (const session of [own.session, other.session]) expect((await answer('view', foreign, { session })).result).toEqual({ state: 'reopen' });
    expect((await answer('view', pass, { nowMs: Date.now() + 13 * 3_600_000 })).result).toEqual({ state: 'reopen' });
    await removeMember(world.db, own.id);
    for (const action of ['view', 'accept', 'reject', 'guest']) expect((await answer(action, pass)).result).toEqual({ state: 'reopen' });
    expect((await answer('view', 'A'.repeat(43))).result).toEqual({ state: 'invalid' });
  });

  it('명단과 이름이 다르면 링크도 알림도 만들지 않는다', async () => {
    const one = await invite();
    const { status, json } = await postOffer([kim(one.id, '이기사')]);
    expect([status, json.code]).toEqual([409, 'MEMBER_CHANGED']);
    expect((await postOffer([kim('f'.repeat(64))])).json.code).toBe('MEMBER_CHANGED');
    expect(world.push).not.toHaveBeenCalled();
  });

  it('로그인한 적이 없거나, 켠 폰이 없거나, 보내다 틀어져도 링크는 준다', async () => {
    const one = await member();
    expect((await postOffer([kim(one.id)])).json.data.offers[0]).toMatchObject({ alerted: false, url: expect.any(String) });
    expect(world.push).not.toHaveBeenCalled();
    login(MAIL); await call(home, 'GET');
    world.push = vi.fn(async () => ({ sent: 0, gone: [] }));
    expect((await postOffer([kim(one.id)])).json.data.offers[0].alerted).toBe(false);
    world.push = vi.fn(async () => { throw new Error('down'); });
    expect((await postOffer([kim(one.id)])).json.data.offers[0].alerted).toBe(false);
  });

  it('저장한 기록에 임시 열쇠와 번호가 없고, 지난 열쇠는 치운다', async () => {
    const one = await invite(); await postOffer([kim(one.id)]);
    const pass = passOf(world.push.mock.calls[0][1].url);
    const stored = JSON.stringify([...world.db.docs]);
    expect(stored).not.toContain(pass);
    expect(stored).not.toMatch(/010-?0000-?1111/);
    const onNobody = vi.fn();
    const passes = () => [...world.db.docs.keys()].filter((key) => key.startsWith(`${DRIVER_OFFER_PASSES}/`)).length;
    await sweepDriverOffers({ db: world.db, FieldValue, onNobody }); expect(passes()).toBe(1);
    await sweepDriverOffers({ db: world.db, FieldValue, onNobody, nowMs: Date.now() + 13 * 3_600_000 }); expect(passes()).toBe(0);
  });
});

describe('남의 손에 간 알림 주소 (2026-12-25 Astra)', () => {
  it('로그인하지 않은 브라우저와 다른 기사님의 폰에서는 수락 전에도 뒤에도 열리지 않는다', async () => {
    const own = await invite(); const other = await invite('이기사', 'lee.driver@example.com');
    await postOffer([kim(own.id)]);
    const pass = passOf(world.push.mock.calls[0][1].url);
    const closed = async () => { for (const session of ['', 'z'.repeat(43), other.session]) for (const action of ['view', 'guest', 'accept', 'reject']) expect((await answer(action, pass, { session })).result).toEqual({ state: 'reopen' }); };
    await closed();
    await answer('accept', pass, { seen: (await answer('view', pass)).result.seen });
    await closed();
    expect((await answer('guest', pass)).result.state).toBe('accepted');
    // 30일 뒤에는 새로 온 알림이어도 다시 로그인해야 열린다
    const later = Date.now() + 31 * 86_400_000;
    const next = await makeOfferPass({ db: world.db, offerId: [...world.db.docs.keys()].find((key: any) => key.startsWith('driver_offers/')).split('/')[1], memberId: own.id, nowMs: later });
    expect((await answer('guest', next, { nowMs: later })).result).toEqual({ state: 'reopen' });
    expect((await answer('guest', next, { nowMs: Date.now() + 29 * 86_400_000 })).result.state).toBe('accepted');
  });

  it('로그인 표시는 화면이 읽지 못하는 쿠키로 심고, 로그아웃하면 그 폰의 알림 주소도 닫힌다', async () => {
    const own = await agreed(); login();
    const first = await call(home, 'GET');
    expect(first.set).toMatch(/^cc_dispatch=[\w-]{43}; Path=\/api; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/);
    const session = first.set.slice(12, 55); const cookie = `a=1; cc_dispatch=${session}; b=2`;
    expect(JSON.stringify([...world.db.docs])).not.toContain(session);
    expect((await call(home, 'GET', { cookie })).set.slice(12, 55)).toBe(session); // 다시 들어와도 값은 그대로 두고 기한만 늘린다
    await postOffer([kim(own.id)]);
    const pass = passOf(world.push.mock.calls[0][1].url);
    expect((await answer('view', pass, { session })).result.state).toBe('open');
    expect((await call(home, 'POST', { cookie, body: { action: 'leave' } })).set).toMatch(/^cc_dispatch=; .*Max-Age=0/);
    expect((await answer('view', pass, { session })).result).toEqual({ state: 'reopen' });
    login('other@example.com'); expect((await call(home, 'GET', { cookie })).set).toMatch(/Max-Age=0/);
  });

  it('로그아웃과 엇갈려 늦게 온 물음은 로그인 표시를 되살리지 못하고, 다시 로그인하면 열린다', async () => {
    const own = await agreed(); login();
    const early = (await call(home, 'GET')).set.slice(12, 55); // 목록을 묻는 중이라 답(쿠키)이 아직 폰에 닿지 않았다
    await call(home, 'POST', { body: { action: 'leave' } });
    await postOffer([kim(own.id)]);
    const pass = passOf(world.push.mock.calls[0][1].url);
    expect((await answer('view', pass, { session: early })).result).toEqual({ state: 'reopen' });
    expect((await call(home, 'GET')).set).toBe(''); // 로그아웃 뒤에 닿은, 같은 로그인의 물음
    login(MAIL, 'uid-kim', true, 200);
    expect((await answer('view', pass, { session: (await call(home, 'GET')).set.slice(12, 55) })).result.state).toBe('open');
  });

  it('스위치를 끈 뒤에도 로그아웃하면 로그인 표시가 지워진다', async () => {
    await agreed(); login();
    const cookie = (await call(home, 'GET')).set.split(';')[0];
    await off();
    expect(await call(home, 'POST', { cookie, body: { action: 'leave' } })).toMatchObject({ status: 200, set: expect.stringMatching(/Max-Age=0/) });
    expect((await world.db.collection('dispatch_members').get()).docs[0].data().sessions).toEqual([]);
  });

  it('초대한 분을 고르면 이름이 같은 텔레그램 기사님의 등록 번호와 차는 버린다', async () => {
    const own = await invite();
    await postOffer([{ ...kim(own.id), chatId: '12345', vehicle: '가짜 12가 3456' }]);
    const offer = [...world.db.docs].find(([key]: any) => key.startsWith('driver_offers/'))[1].data;
    expect(offer).toMatchObject({ memberId: own.id, driverChatId: null, driverVehicle: '' });
  });

  it('지웠다가 같은 이메일로 다시 초대한 분께 앞 분의 배차가 보이지 않는다', async () => {
    const own = await invite(); await postOffer([kim(own.id)]);
    const pass = passOf(world.push.mock.calls[0][1].url);
    await answer('accept', pass, { seen: (await answer('view', pass)).result.seen });
    await removeMember(world.db, own.id);
    const next = await invite('이기사');
    expect(next.id).not.toBe(own.id);
    login(); expect((await call(home, 'GET')).json.data).toEqual({ name: '이기사', phones: [expect.any(String)], offers: [] });
    expect((await answer('guest', pass, { session: next.session })).result).toEqual({ state: 'reopen' });
  });

  it('같은 이름은 두 번 초대하지 못하고, 카톡 링크로 수락한 배차의 손님 정보는 바로가기에 나오지 않는다', async () => {
    const own = await invite();
    expect((await call(adminMembers, 'POST', { admin: true, body: { action: 'add', email: 'two@example.com', name: '김 기사' } })).json.code).toBe('SAME_NAME');
    const { json } = await postOffer([kim(own.id)]);
    const link = json.data.offers[0].url.split('#t=')[1];
    await answer('accept', link, { seen: (await answer('view', link)).result.seen, phone: '010-0000-1111' });
    login(); expect((await call(home, 'GET')).json.data.offers).toMatchObject([{ state: 'accepted' }]);
    const pass = passOf(world.push.mock.calls[0][1].url);
    expect((await answer('guest', pass)).result).toEqual({ state: 'other_device', known: true });
    expect((await answer('guest', link)).result.state).toBe('accepted');
  });

  it('링크를 만드는 사이에 초대를 지웠으면 알림이 가지 않는다', async () => {
    const own = await invite(); const held = { ...own, uid: 'uid-kim' }; await removeMember(world.db, own.id);
    expect(await alertMember({ db: world.db, member: held, offerId: 'b'.repeat(64), summary: offerSummary(BOOKING), expiresAtMs: Date.now() })).toBe(false);
    expect(world.push).not.toHaveBeenCalled();
  });
});

describe('바로가기 화면의 목록', () => {
  it('본인 배차만, 손님 정보와 금액 없이 보이고, 눌러서 연다', async () => {
    const one = await invite(); await invite('이기사', 'lee.driver@example.com');
    await postOffer([kim(one.id)]);
    login(MAIL);
    const { data } = (await call(home, 'GET')).json;
    expect(data.offers).toEqual([{ id: expect.any(String), state: 'open', msLeft: expect.any(Number), summary: expect.objectContaining({ date: '2099-01-15', time: '09:30', pax: 4, to: '평창' }) }]);
    clean(data);
    const opened = await call(home, 'POST', { body: { action: 'open', offerId: data.offers[0].id }, cookie: `cc_dispatch=${mine}` });
    expect(opened.set.slice(12, 55)).toBe(mine);
    const pass = passOf(opened.json.data.url);
    const { result } = await answer('view', pass);
    await answer('accept', pass, { seen: result.seen });
    expect((await call(home, 'GET')).json.data.offers).toMatchObject([{ state: 'accepted', msLeft: 0 }]);

    login('lee.driver@example.com', 'uid-lee');
    expect((await call(home, 'GET')).json.data.offers).toEqual([]);
    expect((await call(home, 'POST', { body: { action: 'open', offerId: data.offers[0].id } })).status).toBe(404);
    expect((await call(home, 'POST', { body: { action: 'accept' } })).status).toBe(400);
  });

  it('답할 시간이 지났거나, 거절했거나, 취소됐거나, 끝난 운행은 안 보인다', async () => {
    const make = async (booking: any = BOOKING) => {
      const db = fakeDb({ 'bookings/ORD-1': booking });
      const made = await createDriverOffers({ db, FieldValue, orderID: 'ORD-1', drivers: [kim('a'.repeat(64))], payKrw: 77_000, shown: [], origin: 'https://x.test' });
      return { db, id: made.offers[0].id };
    };
    const list = (db: any, nowMs?: number) => memberOffers({ db, memberId: 'a'.repeat(64), ...(nowMs ? { nowMs } : {}) });
    const { db, id } = await make();
    expect(await list(db)).toHaveLength(1);
    expect(await list(db, Date.now() + 31 * 60_000)).toEqual([]);
    await db.collection('bookings').doc('ORD-1').update({ status: 'CANCELED' });
    expect(await list(db)).toEqual([]);
    await db.collection('bookings').doc('ORD-1').update({ status: 'CONFIRMED' });
    await db.collection('driver_offers').doc(id).update({ status: 'rejected' });
    expect(await list(db)).toEqual([]);
    const done = await make();
    const { offers } = { offers: done.db.docs.get(`driver_offers/${done.id}`)!.data };
    await done.db.collection('driver_offers').doc(done.id).update({ ...offers, status: 'accepted' });
    await done.db.collection('bookings').doc('ORD-1').update({ dispatchStatus: 'accepted', dispatchOfferId: done.id });
    expect(await list(done.db, Date.parse('2099-01-20T00:00:00Z'))).toEqual([]);
  });

  it('시험 알림은 본인에게만 간다', async () => {
    await invite(); login();
    expect((await call(home, 'POST', { body: { action: 'test' } })).json.data).toEqual({ sent: 1 });
    expect(world.push.mock.calls[0][0]).toEqual([PHONE('uid-kim')]);
  });
});

describe('잠금 화면 글', () => {
  const until = Date.parse('2027-01-10T02:30:00Z'); // 한국 오전 11시 30분
  it('날짜, 시간, 인원, 지역, 답할 시각만 적는다', () => {
    expect(offerAlertText(offerSummary({ ...BOOKING, tourDate: '2027-01-15' }), until)).toEqual({ title: '새 배차가 왔어요', body: '1월 15일 오전 9시 30분, 4명\n서울 명동에서 평창까지\n오전 11시 30분까지 답해 주세요.' });
  });
  it('여러 날, 공연 뒤, 자정과 정오, 모르는 값', () => {
    const text = (patch: any) => offerAlertText({ date: '2027-01-15', lastDay: '', time: '', afterShow: false, pax: 0, from: '', to: '', ask: [], ...patch }, until).body.split('\n')[0];
    expect(text({ lastDay: '2027-01-17', time: '00:00' })).toBe('1월 15일 ~ 1월 17일 오전 12시');
    expect(text({ afterShow: true, time: '22:00', pax: 2 })).toBe('1월 15일 공연이 끝난 뒤, 2명');
    expect(text({ time: '12:05' })).toBe('1월 15일 오후 12시 5분');
    expect(text({ time: '' })).toBe('1월 15일');
  });
  it('알림을 보낼 계정을 모르면 열쇠도 만들지 않는다', async () => {
    expect(await alertMember({ db: world.db, member: { id: 'a'.repeat(64), uid: '' }, offerId: 'b'.repeat(64), summary: offerSummary(BOOKING), expiresAtMs: until })).toBe(false);
    expect([...world.db.docs.keys()].some((key) => key.startsWith(`${DRIVER_OFFER_PASSES}/`))).toBe(false);
  });
});
