/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore 와 가짜 응답. */
/**
 * 초대한 사장님이 올리는 배차 (2026-12-25). 지키는 것:
 *   1) 스위치 두 개가 다 켜져야 열린다  2) 사장님은 자기 배차만, 기사님은 자기에게 온 것만 본다
 *   3) 자가용은 올릴 수 없고, 렌터카는 외국인 손님 이름으로 빌린 차만  4) 손님 연락처를 적을 수 없다
 *   5) 정확한 주소는 수락한 기사님께만  6) 주소와 기록을 기한에 지운다  7) 우리 예약은 건드리지 않는다
 * 회사, 이름, 번호, 주소, 금액은 모두 시험용 가짜다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldValue, fakeDb } from './helpers/fake-firestore';

const world = vi.hoisted(() => ({ db: null as any, user: null as any, push: null as any, notify: null as any }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => world.db }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => world.user }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: (...args: any[]) => world.notify(...args) }));
vi.mock('../../api/_send-push.js', () => ({ sendPushToPhones: (...args: any[]) => world.push(...args) }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue }));
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
const { default: partner } = await import('../../api/partner-dispatch.js');
// @ts-expect-error — ESM .js
const { default: home } = await import('../../api/driver-home.js');
// @ts-expect-error — ESM .js
const { default: offerApi } = await import('../../api/driver-offer.js');
// @ts-expect-error — ESM .js
const { default: adminMembers } = await import('../../api/admin-dispatch-members.js');
// @ts-expect-error — ESM .js
const { listPartnerDispatches, memberPartnerOffers, sendPartnerDispatch, sweepPartnerDispatches, PARTNER_DISPATCHES } = await import('../../api/_shared/partner-dispatch.js');
// @ts-expect-error — ESM .js
const { RUNTIME_FLAG_KEYS } = await import('../../api/_shared/runtime-flags.js');

const BOTH = { dispatch_app_enabled: true, partner_dispatch_enabled: true };
const [DEVICE_A, DEVICE_B] = ['a'.repeat(43), 'b'.repeat(43)];
const soon = (days: number) => new Date(Date.now() + 9 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
const FORM = () => ({ to: '강릉 안목 바닷가', from: '서울역', pickup: '서울 중구 가짜로 110, 04524', dropoff: '가짜호텔 정문', date: soon(5), time: '09:00', pax: 4, payKrw: 123_000, payWhen: 'day', carrier: 'bus', confirmed: 'bus' });
const DRIVER = { name: '김가짜', phone: '010-0000-1111' };
const ADDRESS = ['가짜로', '가짜호텔'];

const phones = new Map<string, string>(); // 계정마다 자기 폰(로그인 쿠키) 하나
const call = async (handler: any, method: string, body?: any, cookie = phones.get(world.user?.email) || '') => {
  let status = 0; let text = '';
  await handler({ method, body, query: {}, headers: { cookie } }, { writeHead: (code: number, out: any) => { status = code; const set = /^cc_dispatch=[\w-]{43}/.exec(out['Set-Cookie'] || ''); if (set) phones.set(world.user.email, set[0]); }, end: (out: string) => { text = out || ''; } });
  return { status, json: text ? JSON.parse(text) : null };
};
const members = async () => (await call(adminMembers, 'GET')).json.data.members;
const invite = async (name: string, company = '') => {
  const email = `${Buffer.from(name).toString('hex')}@example.com`;
  const code = (await call(adminMembers, 'POST', { action: 'add', email, name, company })).json.data?.code?.number;
  return { ...(await members()).find((one: any) => one.email === email), email, code };
};
const as = (one: any) => { world.user = { ok: true, email: one.email, uid: `uid-${one.name}`, emailVerified: true, loginAt: 1 }; };
let count = 0;
const newKey = () => String(++count).padStart(43, 'k');
/** 링크로 보낼 분은 지금 명단을 보고 확인한 것으로 보낸다 */
const listed = () => world.db.docs.get(`dispatch_members/${boss.id}`)?.data?.listNo || 0;
const send = (form: any = {}, driver: any = DRIVER, more: any = {}) => call(partner, 'POST', { action: 'send', form: { ...FORM(), ...form }, driver: driver?.name ? { checked: listed(), ...driver } : driver, key: newKey(), ...more });
const tokenOf = (text: string) => /#t=([\w-]{43})$/.exec(text)![1];
const answer = async (action: string, token: string, extra: any = {}) => (await call(offerApi, 'POST', { action, token, device: DEVICE_A, ...extra })).json.data;
const stored = () => [...world.db.docs].filter(([key]: any) => key.startsWith(`${PARTNER_DISPATCHES}/`)).map(([, doc]: any) => doc.data);
const flags = (value: any) => world.db.collection('admin_config').doc('runtime_flags').set(value);
let boss: any;
const endpoint = (one: any) => `https://fcm.googleapis.com/fcm/send/${one.id}`; // 알림을 켠 폰의 가짜 주소
/** 처음 들어와 개인정보 글에 동의하고, 알림을 켜고, 화면을 한 번 더 연다(로그인 표시가 심긴다) */
const agree = async (one: any) => { as(one); const { consent } = (await call(home, 'GET')).json.data; await call(home, 'POST', { action: 'agree', text: consent.text, code: one.code }); await call(home, 'POST', { action: 'alerts', phone: { endpoint: endpoint(one), keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(20) } } }); return call(home, 'GET'); };

beforeEach(async () => {
  phones.clear(); world.user = null;
  world.db = fakeDb({ 'admin_config/runtime_flags': BOTH });
  world.push = vi.fn(async () => ({ sent: 1, gone: [] }));
  world.notify = vi.fn(async () => {});
  boss = await invite('나사장', '가짜관광'); await agree(boss);
});

describe('들어올 수 있는 분', () => {
  it('처음 값은 꺼짐이고, 둘 중 하나라도 꺼져 있으면 올릴 수도 답할 수도 없다', async () => {
    expect(RUNTIME_FLAG_KEYS.partner_dispatch_enabled.default).toBe(false);
    const token = tokenOf((await send()).json.data.text);
    for (const off of [{}, { dispatch_app_enabled: true }, { partner_dispatch_enabled: true }]) {
      await flags(off);
      expect((await call(partner, 'GET')).json.code).toBe('OFF');
      expect((await send()).status).toBe(404);
      expect(await answer('view', token)).toEqual({ state: 'check' });
      expect(await answer('accept', token, { phone: DRIVER.phone })).toEqual({ state: 'check' });
    }
    expect(stored()).toHaveLength(1);
    await flags({ dispatch_app_enabled: true });
    expect((await call(home, 'GET')).json.data).not.toHaveProperty('company');
  });

  it('기사님과 초대 안 된 분은 올리지 못하고, 사장님은 자기 배차만 본다', async () => {
    const id = (await send()).json.data.id;
    as(await invite('김가짜')); expect((await send()).status).toBe(403);
    as({ email: 'none@example.com', name: 'x' }); expect((await call(partner, 'GET')).status).toBe(403);
    await agree(await invite('다사장', '견본여행'));
    expect((await call(partner, 'GET')).json.data).toEqual({ account: expect.any(String), listNo: 0, company: '견본여행', drivers: [], dispatches: [] });
    expect((await call(partner, 'POST', { action: 'cancel', id })).status).toBe(404);
    expect(stored()[0].status).toBe('sent');
  });

  it('태윤 님께는 회사 이름과 건수만 보인다', async () => {
    await send();
    const text = JSON.stringify((await call(adminMembers, 'GET')).json);
    expect((await members())[0]).toMatchObject({ company: '가짜관광', sent: 1 });
    for (const word of [...ADDRESS, '강릉', '김가짜', '123000']) expect(text).not.toContain(word);
  });
});

describe('올릴 때', () => {
  it.each<[string, any]>([
    ['INVALID_CARRIER', { carrier: '' }], ['INVALID_CARRIER', { carrier: 'own' }], ['RENTAL_NOT_GUEST', { carrier: 'rental' }], ['NOT_SAME_COMPANY', { confirmed: undefined }], ['NOT_SAME_COMPANY', { carrier: 'taxi' }],
    ['NO_GUEST_CONTACT', { pickup: '서울역 앞 010-0000-2222' }], ['NO_GUEST_CONTACT', { dropoff: '호텔 +1 202 555 0100' }], ['NO_GUEST_CONTACT', { dropoff: 'a@b.com' }],
    ...['010–0000–2222', '010—0000—2222', '010−0000−2222', '010‑0000‑2222', '010·0000·2222', '010_0000_2222'].map((phone) => ['NO_GUEST_CONTACT', { pickup: `가짜호텔 ${phone}` }]),
    ['INVALID_AREA', { to: '퇴계로 12' }], ['INVALID_AREA', { to: 'Pine House Flat B' }], ['INVALID_AREA', { to: '가짜빌라 나동 반지하' }], ['INVALID_AREA', { to: 'a@b.com' }], ['INVALID_AREA', { from: ' ' }], ['NO_GUEST_CONTACT', { pickup: '가짜호텔 (202) 555-0100' }], ['NO_GUEST_CONTACT', { pickup: '가짜호텔 138 1234 5678' }], ['NO_GUEST_CONTACT', { pickup: '가짜호텔 202 555 0100' }], ['NO_GUEST_CONTACT', { pickup: '가짜호텔 12025550100' }], ['NO_GUEST_CONTACT', { pickup: '명동 138 1234 5678' }], ['INVALID_ADDRESS', { pickup: '' }], ['INVALID_ADDRESS', { dropoff: '가'.repeat(121) }],
    ['INVALID_DATE', { date: soon(-1) }], ['INVALID_DATE', { date: soon(400) }], ['INVALID_DATE', { date: '2027-02-30' }], ['INVALID_TIME', { time: '24:00' }], ['INVALID_TIME', { date: soon(0), time: '00:00' }],
    ['INVALID_PAX', { pax: 0 }], ['INVALID_PAX', { pax: 1.5 }], ['PAY_REQUIRED', { payKrw: 9_999 }], ['INVALID_PAY_WHEN', { payWhen: 'toString' }],
  ])('%s: %j 는 올리지 않는다', async (code, patch) => {
    const { status, json } = await send(patch);
    expect([status, json.code]).toEqual([400, code]);
    expect(stored()).toEqual([]);
  });

  it('외국인 손님 이름으로 빌린 렌터카는 올라가고, 번지와 우편번호는 막지 않는다', async () => {
    expect((await send({ carrier: 'rental', confirmed: 'rental', from: '을지로3가', to: '인천공항 제2터미널', pickup: '서울 중구 세종대로 110, 04524 3층 12호' })).status).toBe(200);
    expect((await send({ pickup: '서울 중구 가짜로 12, 101-1203' })).status).toBe(200);
    expect((await send({}, { name: '김가짜', phone: '02-000-0000' })).json.code).toBe('DRIVER_PHONE_REQUIRED');
    expect((await send({}, { name: '', phone: DRIVER.phone })).json.code).toBe('INVALID_DRIVER');
    expect((await send({}, { name: '김가짜 010-0000-1111', phone: DRIVER.phone })).json.code).toBe('INVALID_DRIVER');
  });

  it('지역 칸은 알아본 시, 군, 동네 이름만 남는다. 호텔 이름, 호수, 번호는 저장도 되지 않는다', async () => {
    const cases = [['서울 명동 가짜호텔 1203호', '서울 명동'], ['강릉 안목', '강릉'], ['부산 해운대 Pine House Flat B', '부산 해운대'], ['인천공항 T2', '인천국제공항 2터미널'], ['서울역 010-0000-1111', '서울역'], ['영월군', '영월'], ['전남 해남 땅끝', '해남'], ['서울 명동', '서울 명동']];
    let hour = 0;
    for (const [to] of cases) expect([to, (await send({ to, time: `${String(++hour).padStart(2, '0')}:00` })).status]).toEqual([to, 200]);
    expect(stored().map((one: any) => one.to)).toEqual(cases.map(([, area]) => area));
  });

  it('보낼 글과 저장한 기록에 열쇠와 번호가 없고, 글에 금액과 정확한 주소가 없다', async () => {
    const { json } = await send();
    expect(json.data.alerted).toBe(false);
    const [body, token] = [json.data.text.replace(/\nhttps:.*$/, ''), tokenOf(json.data.text)];
    expect(body).toMatch(/^\[가짜관광\] 새 배차예요\.\n\d+월 \d+일 오전 9시, 4명\n서울역에서 강릉까지\n링크를 열어 답해 주세요\.$/);
    const text = JSON.stringify(stored());
    expect(text).not.toContain(token); expect(text).not.toMatch(/010-?0000-?1111/);
    expect([...world.db.docs.keys()].some((key: any) => key.startsWith('bookings/') || key.startsWith('driver_offers/'))).toBe(false);
  });
});

describe('기사님이 답할 때', () => {
  it('카톡 링크: 수락 전에는 주소가 없고, 본인 번호로만 수락하고, 수락한 폰에서만 주소가 보이고, 사장님께 알린다', async () => {
    await call(home, 'GET'); // 사장님이 한 번 들어왔다
    const { id, text } = (await send()).json.data; const token = tokenOf(text);
    const open = await answer('view', token);
    expect(open).toMatchObject({ state: 'open', sender: '가짜관광', driverName: '김가짜', payKrw: 123_000, payNote: '기름값·통행료 포함. 운행한 날 가짜관광에서 드려요.', summary: { to: '강릉', from: '서울역', time: '09:00', pax: 4 } });
    for (const word of ADDRESS) expect(JSON.stringify(open)).not.toContain(word);
    expect((await call(partner, 'GET')).json.data.dispatches[0]).toMatchObject({ id, state: 'sent', openedAtMs: expect.any(Number) });
    expect((await answer('accept', token, { seen: open.seen })).notice).toBe('phone');
    expect((await answer('accept', token, { seen: open.seen, phone: '010-0000-9999' })).notice).toBe('wrong_phone');
    expect((await answer('accept', token, { seen: 'old', phone: DRIVER.phone })).notice).toBe('changed');
    expect(world.push).not.toHaveBeenCalled();
    const won = await answer('accept', token, { seen: open.seen, phone: DRIVER.phone });
    expect(won).toEqual({ state: 'accepted', driverName: '김가짜', sender: '가짜관광' });
    expect(world.push).toHaveBeenCalledTimes(1);
    expect(world.push.mock.calls[0][0]).toMatchObject([{ endpoint: endpoint(boss) }]);
    expect(world.push.mock.calls[0][1]).toMatchObject({ title: '배차가 확정됐어요', url: '/driver' });
    expect(world.notify).not.toHaveBeenCalled(); // 태윤 님 알림방에는 가지 않는다
    expect((await answer('guest', token)).details).toMatchObject({ pickup: FORM().pickup, dropoff: FORM().dropoff, guest: '', phone: '' });
    expect((await answer('guest', token, { device: DEVICE_B })).state).toBe('other_device');
    expect((await answer('accept', token, { seen: open.seen, phone: DRIVER.phone })).state).toBe('accepted');
    expect(world.push).toHaveBeenCalledTimes(1);
  });

  it('번호가 다섯 번 틀리면 잠기고 사장님께 알린다', async () => {
    await call(home, 'GET');
    const token = tokenOf((await send()).json.data.text);
    const { seen } = await answer('view', token);
    for (let n = 0; n < 4; n++) await answer('reject', token, { seen, phone: '010-0000-9999' });
    expect((await answer('accept', token, { seen, phone: '010-0000-9999' })).state).toBe('locked');
    expect((await answer('accept', token, { seen, phone: DRIVER.phone })).state).toBe('locked');
    expect(world.push.mock.calls[0][1].title).toBe('배차 링크가 잠겼어요');
  });

  it('초대한 기사님: 이어 준 사장님 배차만 알림으로 받고, 번호 없이 수락한다', async () => {
    const kim = await invite('김가짜'); await agree(kim); as(boss);
    expect((await call(partner, 'GET')).json.data.drivers).toEqual([]); // 이어 주기 전에는 다른 회사 사장님께 보이지 않는다
    expect((await send({}, { memberId: kim.id })).json.code).toBe('MEMBER_CHANGED');
    await call(adminMembers, 'POST', { action: 'link', id: kim.id, ownerId: boss.id, on: true });
    expect((await call(partner, 'GET')).json.data.drivers).toEqual([{ id: kim.id, name: '김가짜', joined: true }]);
    expect((await send({}, { memberId: kim.id })).json.data.alerted).toBe(true);
    const [phones, alert] = world.push.mock.calls[0];
    expect((await call(partner, 'GET')).json.data.dispatches.map((item: any) => item.alerted)).toEqual([true]);
    expect([phones[0].endpoint, alert.title]).toEqual([endpoint(kim), '가짜관광 새 배차']);
    for (const word of [...ADDRESS, '123,000', '123000']) expect(JSON.stringify(alert)).not.toContain(word);

    as(kim);
    const list = (await call(home, 'GET')).json.data;
    expect(list.offers).toMatchObject([{ state: 'open', sender: '가짜관광' }]);
    const { url } = (await call(home, 'POST', { action: 'open', offerId: list.offers[0].id })).json.data;
    const pass = tokenOf(url);
    const open = await answer('view', pass);
    expect(open).toMatchObject({ state: 'open', known: true, sender: '가짜관광' });
    expect((await answer('accept', pass, { seen: open.seen })).state).toBe('accepted');
    expect((await answer('guest', pass, { device: DEVICE_B })).details.pickup).toBe(FORM().pickup);
    await call(adminMembers, 'POST', { action: 'remove', id: kim.id });
    expect(await answer('guest', pass)).toEqual({ state: 'reopen' });
  });

  it('초대가 지워진 사장님의 배차는 답을 받지 않는다', async () => {
    const token = tokenOf((await send()).json.data.text);
    const { seen } = await answer('view', token);
    await call(adminMembers, 'POST', { action: 'remove', id: boss.id });
    expect((await answer('accept', token, { seen, phone: DRIVER.phone })).state).toBe('invalid');
    expect(stored()).toEqual([]);
  });
});

describe('Astra 1회차 (2026-12-25)', () => {
  const join = async (one: any) => { await agree(one); as(boss); await call(adminMembers, 'POST', { action: 'link', id: one.id, ownerId: boss.id, on: true }); return one; };
  const acceptBy = async (token: string, extra: any = {}) => answer('accept', token, { seen: (await answer('view', token)).seen, ...extra });

  it('받은 알림의 주소는 그 기사님이 로그인한 폰에서만 열린다', async () => {
    const kim = await join(await invite('김가짜'));
    await send({}, { memberId: kim.id });
    const pass = tokenOf(world.push.mock.calls[0][1].url);
    world.user = null;
    for (const action of ['view', 'guest', 'accept']) expect(await answer(action, pass)).toEqual({ state: 'reopen' });
    as(boss); expect(await answer('guest', pass)).toEqual({ state: 'reopen' });
    as(kim); expect((await answer('view', pass)).state).toBe('open');
  });

  it('초대한 기사님의 배차에는 링크가 없다: 글에는 바로가기 주소만 있고, 로그인한 그 기사님만 답한다', async () => {
    const kim = await join(await invite('김가짜'));
    const { json } = await send({}, { memberId: kim.id });
    expect(json.data.text).toMatch(/배차 바로가기에서 답해 주세요\.\nhttps:\/\/[^/]+\/driver$/);
    const [one] = stored(); expect([one.driverName, one.memberId, one.phoneHash]).toEqual(['김가짜', kim.id, '']);
    expect(JSON.stringify(json)).not.toContain('#t=');
    const pass = tokenOf(world.push.mock.calls[0][1].url);
    await call(adminMembers, 'POST', { action: 'remove', id: kim.id });
    as(kim); expect(await answer('view', pass)).toEqual({ state: 'reopen' });
  });

  it('같은 이메일을 다른 회사로 다시 초대해도 앞 회사의 배차와 기사님이 보이지 않는다', async () => {
    await join(await invite('김가짜'));
    const { id } = (await send({}, { name: '이가짜', phone: DRIVER.phone })).json.data;
    await call(adminMembers, 'POST', { action: 'remove', id: boss.id });
    const { code } = (await call(adminMembers, 'POST', { action: 'add', email: boss.email, name: '나사장', company: '견본여행' })).json.data;
    await agree({ ...boss, code: code.number });
    const { account, ...rest } = (await call(partner, 'GET')).json.data;
    expect(rest).toEqual({ company: '견본여행', listNo: 0, drivers: [], dispatches: [] });
    expect(account).not.toBe(boss.id);
    expect((await send({}, DRIVER, { account: boss.id })).json.code).toBe('ACCOUNT_CHANGED'); // 앞 회사 때 열어 둔 화면
    expect((await call(partner, 'POST', { action: 'cancel', id })).json.code).toBe('NOT_FOUND');
  });

  it('답을 못 받아 다시 눌러도 배차는 하나고, 적은 것이 바뀌었으면 새로 만들지 않는다', async () => {
    const key = newKey();
    const [first, second] = [await send({}, DRIVER, { key }), await send({}, DRIVER, { key })];
    expect(second.json).toEqual(first.json);
    expect((await send({}, { name: '이가짜', phone: '010-0000-2222' }, { key })).json.code).toBe('ALREADY_SENT');
    expect((await send({ pax: 5 }, DRIVER, { key })).json.code).toBe('ALREADY_SENT');
    expect((await send({}, DRIVER, { key: '' })).json.code).toBe('MISSING_KEY');
    expect(stored()).toHaveLength(1);
    expect(JSON.stringify(stored())).not.toContain(key);
  });

  it('앞 배차가 기다리는 중이거나 확정됐으면 다시 올릴 수 없고, 닫혔으면 앞 링크로는 수락되지 않는다', async () => {
    const { id, text } = (await send()).json.data;
    const again = () => send({}, { name: '이가짜', phone: '010-0000-2222' }, { againOf: id });
    expect((await again()).json.code).toBe('STILL_LIVE');
    await acceptBy(tokenOf(text), { phone: DRIVER.phone });
    expect((await again()).json.code).toBe('STILL_LIVE');
    const other = (await send({ time: '15:00' })).json.data;
    await world.db.collection(PARTNER_DISPATCHES).doc(other.id).update({ expiresAtMs: Date.now() - 1 });
    expect((await send({ time: '15:00' }, DRIVER, { againOf: other.id })).status).toBe(200);
    expect(stored()[1].status).toBe('expired');
    as(await invite('다사장', '견본여행')); // 남의 배차 번호를 적어도 그 배차는 그대로다
    await send({}, DRIVER, { againOf: id });
    expect(stored()[0].status).toBe('accepted');
  });

  it('한 운행에서 이어 올린 배차는 하나만 살아 있다 (거절, 다시 올림, 앞 배차를 또 다시 올림)', async () => {
    const first = (await send()).json.data;
    await answer('reject', tokenOf(first.text), { phone: DRIVER.phone });
    const [LEE, PARK] = [{ name: '이가짜', phone: '010-0000-2222' }, { name: '박가짜', phone: '010-0000-3333' }];
    const second = (await send({}, LEE, { againOf: first.id })).json.data;
    expect((await send({}, PARK, { againOf: first.id })).json.code).toBe('STILL_LIVE');
    expect((await send({ time: '09:30' }, PARK, { againOf: first.id })).json.code).toBe('STILL_LIVE');
    expect((await send({ date: soon(6), time: '00:10' }, PARK, { againOf: first.id })).json.code).toBe('STILL_LIVE'); // 자정을 넘겨 늦어진 픽업
    expect((await send({ pickup: ' 서울 중구 가짜로 110 04524' }, PARK)).json.code).toBe('SAME_RIDE'); // 새 배차로 올려도
    await acceptBy(tokenOf(second.text), { phone: LEE.phone });
    expect((await send({}, PARK, { againOf: first.id })).json.code).toBe('STILL_LIVE');
    expect((await send({ pickup: `${FORM().pickup} 2호차` }, PARK)).status).toBe(200);
    // 처음 배차의 날짜가 지난 뒤에도, 날짜를 바꿔 이어 올린 배차가 살아 있으면 막는다
    await world.db.collection(PARTNER_DISPATCHES).doc(first.id).update({ date: soon(-3) });
    expect((await send({ date: soon(9) }, PARK, { againOf: first.id })).json.code).toBe('STILL_LIVE');
    await call(partner, 'POST', { action: 'cancel', id: second.id });
    expect((await send({}, PARK, { againOf: first.id })).status).toBe(200);
  });

  it('밤늦은 운행은 자정이 지나도 열두 시간 동안은 살아 있는 배차다', async () => {
    const made = (await send({ time: '23:50' })).json.data;
    await acceptBy(tokenOf(made.text), { phone: DRIVER.phone });
    const { data } = world.db.docs.get(`${PARTNER_DISPATCHES}/${made.id}`);
    const start = Date.parse(`${data.date}T23:50:00+09:00`);
    const again = (nowMs: number) => sendPartnerDispatch({ db: world.db, owner: { ...boss, company: '가짜관광' }, form: { ...FORM(), date: soon(8), time: '08:00' }, driver: { ...DRIVER, checked: 0 }, key: newKey(), againOf: made.id, origin: 'https://x.test', nowMs });
    expect((await again(start + 3_600_000)).code).toBe('STILL_LIVE');
    expect((await again(start + 13 * 3_600_000)).ok).toBe(true);
  });

  it('초대가 지워진 기사님을 이름 그대로 링크로 바꿔 다시 올리지 못한다', async () => {
    const kim = await join(await invite('김가짜'));
    expect((await send()).json.code).toBe('USE_MEMBER'); // 초대된 분의 이름은 링크로 보내지 않는다
    const { id } = (await send({}, { memberId: kim.id })).json.data;
    expect((await call(partner, 'POST', { action: 'cancel', id })).status).toBe(200);
    await call(adminMembers, 'POST', { action: 'remove', id: kim.id });
    expect((await send({}, DRIVER, { againOf: id })).json.code).toBe('REMOVED_DRIVER');
    await call(adminMembers, 'POST', { action: 'add', email: 'again@example.com', name: '김가짜' }); // 다시 초대했어도 이 사장님과 잇기 전에는
    expect((await send({}, { name: '김 가짜', phone: DRIVER.phone })).json.code).toBe('REMOVED_DRIVER'); // 새 배차로 적어도
    expect((await send({}, { name: '김가짜 기사님', phone: DRIVER.phone })).json.code).toBe('REMOVED_DRIVER');
    expect((await send({}, { name: '이가짜', phone: '010-0000-2222' }, { againOf: id })).status).toBe(200);
  });

  it('명단 밖 기사님께는, 지금 명단을 보고 확인했을 때만 보낸다', async () => {
    const kim = await join(await invite('김가짜'));
    for (const name of ['김가짜 기사님', '김가짜님', '(김가짜)']) expect((await send({}, { name, phone: DRIVER.phone })).json.code).toBe('USE_MEMBER');
    const nick = { name: '인천 형님', phone: DRIVER.phone };
    const seen = listed();
    for (const checked of [undefined, true, 'x', seen - 1]) expect((await send({}, { ...nick, checked })).json.code).toBe('CHECK_DRIVER');
    const park = await join(await invite('박가짜')); // 쓰는 사이 한 분이 이어졌다가 초대가 지워져 명단은 처음과 같다
    await call(adminMembers, 'POST', { action: 'remove', id: park.id });
    expect((await call(partner, 'GET')).json.data).toMatchObject({ listNo: seen + 2, drivers: [{ id: kim.id }] });
    expect((await send({}, { ...nick, checked: seen })).json.code).toBe('CHECK_DRIVER');
    // 저장은 됐는데 답을 못 받아 다시 누른 것도, 그 사이 명단이 바뀌었으면 앞 확인으로 링크를 돌려주지 않는다
    const [key, then] = [newKey(), listed()];
    const first = await send({}, nick, { key });
    expect(first.status).toBe(200);
    expect((await send({}, { ...nick, checked: then }, { key })).json).toEqual(first.json);
    const choi = await join(await invite('최가짜'));
    await call(adminMembers, 'POST', { action: 'remove', id: choi.id });
    expect((await send({}, { ...nick, checked: then }, { key })).json.code).toBe('CHECK_DRIVER');
    expect((await send({}, nick, { key })).json).toEqual(first.json); // 지금 명단으로 새로 확인했으면 같은 배차다
    expect(stored()).toHaveLength(1);
    // 그 사이 이 분을 초대해 바로가기로 보냈다가 초대를 지웠으면, 새로 확인했어도 앞 배차의 링크는 나가지 않는다
    const same = await join(await invite(nick.name));
    expect((await send({ time: '15:35' }, { memberId: same.id })).status).toBe(200);
    await call(adminMembers, 'POST', { action: 'remove', id: same.id });
    expect((await send({}, nick, { key })).json.code).toBe('REMOVED_DRIVER');
  });

  it('자정을 넘긴 확정 배차는 서버가 살아 있다고 보는 동안 사장님도 취소할 수 있다', async () => {
    const { id } = (await send({ time: '23:50' })).json.data;
    await world.db.collection(PARTNER_DISPATCHES).doc(id).update({ status: 'accepted' });
    const start = Date.parse(`${FORM().date}T23:50:00+09:00`);
    const over = async (nowMs: number) => (await listPartnerDispatches({ db: world.db, ownerId: boss.id, nowMs }))[0].over;
    expect([await over(start + 6 * 3_600_000), await over(start + 13 * 3_600_000)]).toEqual([false, true]);
  });

  it('이어 올린 배차 가운데 날짜가 남은 것이 있으면, 지난 배차에서 올려도 같은 운행이다', async () => {
    const first = (await send()).json.data; await call(partner, 'POST', { action: 'cancel', id: first.id });
    const second = (await send({ date: soon(6) }, DRIVER, { againOf: first.id })).json.data; await call(partner, 'POST', { action: 'cancel', id: second.id });
    await world.db.collection(PARTNER_DISPATCHES).doc(first.id).update({ date: soon(-2) });
    expect((await send({ date: soon(6) }, DRIVER, { againOf: first.id })).status).toBe(200);
    expect((await send({ date: soon(6), time: '10:00' }, { name: '박가짜', phone: '010-0000-3333' }, { againOf: second.id })).json.code).toBe('STILL_LIVE');
  });

  it('초대한 기사님의 목록에는 자정을 넘긴 운행도, 취소된 배차도 그 운행이 지날 때까지 보인다', async () => {
    const kim = await join(await invite('김가짜'));
    const { id } = (await send({ time: '23:50' }, { memberId: kim.id })).json.data;
    const row = world.db.collection(PARTNER_DISPATCHES).doc(id);
    const start = Date.parse(`${FORM().date}T23:50:00+09:00`);
    const seen = async (nowMs: number) => (await memberPartnerOffers({ db: world.db, memberId: kim.id, nowMs })).map((one: any) => one.state);
    await row.update({ status: 'accepted', viaApp: true });
    expect([await seen(start + 3_600_000), await seen(start + 13 * 3_600_000)]).toEqual([['accepted'], []]);
    await call(partner, 'POST', { action: 'cancel', id });
    expect([await seen(start - 3_600_000), await seen(start + 13 * 3_600_000)]).toEqual([['cancelled'], []]);
    as(kim);
    const { url } = (await call(home, 'POST', { action: 'open', offerId: id })).json.data;
    expect((await answer('view', tokenOf(url))).state).toBe('cancelled');
  });

  it('두 화면에서 같이 눌러도 한 운행에 배차 하나만 생긴다', async () => {
    const first = (await send()).json.data;
    await answer('reject', tokenOf(first.text), { phone: DRIVER.phone });
    const both = await Promise.all(['이가짜', '박가짜'].map((name) => send({}, { name, phone: DRIVER.phone }, { againOf: first.id })));
    expect(both.map((one) => one.status).sort()).toEqual([200, 409]);
  });

  it('끝난 운행을 본으로 같은 날에 두 번 올리는 것은 막지 않는다', async () => {
    const { id } = (await send()).json.data;
    await world.db.collection(PARTNER_DISPATCHES).doc(id).update({ status: 'accepted', date: soon(-3) });
    expect((await send({}, DRIVER, { againOf: id })).status).toBe(200);
    expect((await send({ time: '14:00' }, DRIVER, { againOf: id })).status).toBe(200);
  });

  it('7일이 지나면 정리 작업이 돌기 전에도 주소가 나오지 않고, 한꺼번에 많아도 다 지운다', async () => {
    const { id } = (await send()).json.data;
    const { data } = world.db.docs.get(`${PARTNER_DISPATCHES}/${id}`);
    const old = { ...data, status: 'accepted', date: soon(-9), nextAtMs: Date.now() - 86_400_000 };
    for (let n = 0; n < 230; n++) await world.db.collection(PARTNER_DISPATCHES).doc(String(n).padStart(64, '0')).set(old);
    const { dispatches } = (await call(partner, 'GET')).json.data;
    expect(dispatches.filter((one: any) => one.pickup || one.dropoff).map((one: any) => one.id)).toEqual([id]);
    expect((await sweepPartnerDispatches({ db: world.db, tell: vi.fn() })).cleaned).toBe(230);
  });

  it('꺼져 있으면 사장님을 초대할 수 없다', async () => {
    await flags({ dispatch_app_enabled: true });
    expect((await call(adminMembers, 'POST', { action: 'add', email: 'new@example.com', name: '새사장', company: '새관광' })).json.code).toBe('OFF');
    expect((await call(adminMembers, 'POST', { action: 'add', email: 'new@example.com', name: '새기사' })).status).toBe(200);
  });
});

describe('거두고 정리하기', () => {
  it('취소하면 기사님 화면이 바로 닫히고, 한 번 더 취소되지 않는다', async () => {
    const { id, text } = (await send()).json.data; const token = tokenOf(text);
    const { seen } = await answer('view', token);
    await answer('accept', token, { seen, phone: DRIVER.phone });
    expect((await call(partner, 'POST', { action: 'cancel', id })).json.data).toEqual({ wasAccepted: true, alerted: false });
    expect((await answer('guest', token)).state).toBe('cancelled');
    expect((await call(partner, 'POST', { action: 'cancel', id })).json.code).toBe('ALREADY_CLOSED');
  });

  it('10분 무응답을 한 번 알리고, 30분에 닫고, 운행 7일 뒤 주소를, 30일 뒤 기록을 지운다', async () => {
    const token = tokenOf((await send()).json.data.text);
    const tell = vi.fn(async () => {});
    const at = (ms: number) => sweepPartnerDispatches({ db: world.db, tell, nowMs: Date.now() + ms });
    const [MIN, DAY] = [60_000, 86_400_000];
    await at(5 * MIN); expect(tell).not.toHaveBeenCalled();
    await at(11 * MIN); await at(16 * MIN);
    expect(tell.mock.calls.map((args: any[]) => args[0])).toEqual(['silent']);
    await at(31 * MIN);
    expect(tell.mock.calls.map((args: any[]) => args[0])).toEqual(['silent', 'expired']);
    expect((await answer('view', token)).state).toBe('expired');
    await at(11 * DAY); expect(stored()[0].pickup).toBeTruthy();
    await at(13 * DAY); expect(stored()[0]).toMatchObject({ pickup: '', dropoff: '', to: '강릉' });
    await at(34 * DAY); expect(stored()).toHaveLength(1);
    await at(36 * DAY); expect(stored()).toEqual([]);
    expect(tell).toHaveBeenCalledTimes(2);
  });
});
