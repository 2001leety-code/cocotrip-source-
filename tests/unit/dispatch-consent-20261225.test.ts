/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore 와 가짜 응답. */
/**
 * 배차 화면의 개인정보 (2026-12-25). 처리방침에 적을 말과 코드가 같은지 지킨다:
 *   1) 동의하기 전에는 계정 번호도 로그인 표시도 적지 않고 배차도 보이지 않는다  2) 카카오톡 링크를 고르면 링크로 보낼 수 있다
 *   3) 초대가 끝나면 이 화면에서 켠 알림 주소와 사장님의 지난 배차가 바로 지워진다  4) 1년 동안 안 들어온 초대는 지워진다
 *   5) 금액 기록은 세금 신고 기한부터 5년 뒤 지워진다  6) 같은 메일 주소를 이어받은 다른 사람께는 열리지 않는다
 * 회사, 이름, 번호, 주소, 금액은 모두 시험용 가짜다.
 */
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldValue, fakeDb } from './helpers/fake-firestore';
import { TEXT } from '../../src/pages/driver/Consent';

const world = vi.hoisted(() => ({ db: null as any, user: null as any, push: null as any }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => world.db }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => world.user }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_send-push.js', () => ({ sendPushToPhones: (...args: any[]) => world.push(...args) }));
vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn() })); // 화면 쪽 글의 판만 읽는다
vi.mock('firebase-admin/firestore', () => ({ FieldValue }));
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
const { default: partner } = await import('../../api/partner-dispatch.js');
// @ts-expect-error — ESM .js
const { default: home } = await import('../../api/driver-home.js');
// @ts-expect-error — ESM .js
const { default: adminMembers } = await import('../../api/admin-dispatch-members.js');
// @ts-expect-error — ESM .js
const { declineMember, memberOfLogin, livePhones, removeMember, renewSession, sweepMembers, tellMember } = await import('../../api/_shared/dispatch-members.js');
// @ts-expect-error — ESM .js
const { payYearDone, sweepDriverOffers } = await import('../../api/_shared/driver-offer.js');
// @ts-expect-error — ESM .js
const { handlePartnerOffer, sweepPartnerDispatches } = await import('../../api/_shared/partner-dispatch.js');
// @ts-expect-error — ESM .js
const { CONSENT_TEXT } = await import('../../api/_shared/dispatch-member-keys.js');

const DAY = 86_400_000;
const MIN = 60_000;
const soon = (days: number) => new Date(Date.now() + 9 * 3_600_000 + days * DAY).toISOString().slice(0, 10);
const FORM = () => ({ to: '강릉', from: '서울역', pickup: '서울 중구 가짜로 110', dropoff: '가짜호텔 정문', date: soon(5), time: '09:00', pax: 4, payKrw: 123_000, payWhen: 'day', carrier: 'bus', confirmed: 'bus' });
const call = async (handler: any, method: string, body?: any, cookie = '') => {
  let status = 0; let text = ''; let set = '';
  await handler({ method, body, query: {}, headers: { cookie } }, { writeHead: (code: number, out: any) => { status = code; set = out['Set-Cookie'] || ''; }, end: (out: string) => { text = out || ''; } });
  return { status, json: text ? JSON.parse(text) : null, set };
};
const invite = async (name: string, company = '') => {
  const email = `${Buffer.from(name).toString('hex')}@example.com`;
  const { members, code } = (await call(adminMembers, 'POST', { action: 'add', email, name, company })).json.data;
  return { code: code.number, ...members.find((one: any) => one.email === email), uid: `uid-${name}`, googleId: `google-${name}` };
};
const as = (one: any) => { world.user = { ok: true, email: one.email, uid: one.uid, googleId: one.googleId, emailVerified: true, loginAt: 1 }; };
const saved = (id: string) => world.db.docs.get(`dispatch_members/${id}`)?.data;
const names = (folder: string) => [...world.db.docs.keys()].filter((key: any) => key.startsWith(`${folder}/`)).map((key: any) => key.split('/')[1]);
const agree = async (one: any, text = one.company ? TEXT.partner : TEXT.driver) => { as(one); return call(home, 'POST', { action: 'agree', text, code: one.code }); };
const link = (driver: any, owner: any) => call(adminMembers, 'POST', { action: 'link', id: driver.id, ownerId: owner.id, on: true });
let count = 0;
const send = (owner: any, driver: any, form: any = {}) => { as(owner); return call(partner, 'POST', { action: 'send', form: { ...FORM(), ...form }, driver: driver.name ? { checked: saved(owner.id).listNo || 0, ...driver } : driver, key: String(++count).padStart(43, 'k') }); };
const PUSH = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(20) } }); // 가짜 주소
/** 이 분의 폰에서 배차 알림을 켠다. 답은 그 폰의 이름 */
const turnOn = async (one: any, name: string, loginAt = 1) => { as(one); world.user.loginAt = loginAt; expect((await call(home, 'POST', { action: 'alerts', phone: PUSH(name) })).status).toBe(200); return saved(one.id).phones[0].id; };
const sites = (uid: string, id: string) => world.db.collection('push_subscriptions').doc(`${uid}_${id}`).set({ uid, endpoint: `https://push.example/${id}` });

beforeEach(() => {
  world.db = fakeDb({ 'admin_config/runtime_flags': { dispatch_app_enabled: true, partner_dispatch_enabled: true } });
  world.push = vi.fn(async () => ({ sent: 1, gone: [] }));
  world.user = null;
});

describe('처음 들어온 분', () => {
  it('화면과 서버가 같은 글의 판을 쓴다', () => expect(TEXT).toEqual(CONSENT_TEXT));

  it('동의하기 전에는 아무것도 적지 않고, 배차도 다른 부름도 열리지 않는다', async () => {
    const kim = await invite('김가짜'); as(kim);
    const before = world.db.writes();
    const seen = await call(home, 'GET');
    expect(seen).toEqual({ status: 200, set: '', json: { ok: true, data: { name: '', consent: { text: TEXT.driver, declined: false, code: true } } } });
    for (const action of ['open', 'test']) expect((await call(home, 'POST', { action })).json.code).toBe('CONSENT');
    expect((await call(home, 'POST', { action: 'agree', text: 'driver-20200101' })).json.code).toBe('TEXT_CHANGED');
    expect((await call(home, 'POST', { action: 'leave' })).status).toBe(200);
    expect(world.db.writes()).toBe(before);
    expect(world.push).not.toHaveBeenCalled();
  });

  it('동의하면 때와 글의 판을 적고, 그때부터 들어온 것으로 본다', async () => {
    const kim = await invite('김가짜');
    expect((await agree(kim)).status).toBe(200);
    expect(saved(kim.id)).toMatchObject({ uid: kim.uid, agreedText: TEXT.driver, agreedAtMs: expect.any(Number) });
    const home1 = await call(home, 'GET');
    expect(home1.json.data).toEqual({ name: '김가짜', phones: [], offers: [] });
    expect(home1.set).toMatch(/^cc_dispatch=[\w-]{43};/);
  });

  it('글의 판이 바뀌면 다시 동의를 받고, 같은 분의 계정이 새로 만들어졌으면 앞 계정의 표시와 알림을 지운다', async () => {
    const kim = await invite('김가짜'); await agree(kim); await call(home, 'GET');
    await world.db.collection('dispatch_members').doc(kim.id).update({ agreedText: 'driver-20200101' });
    expect((await call(home, 'GET')).json.data).toHaveProperty('consent');
    await agree(kim); await turnOn(kim, 'a');
    as({ ...kim, uid: 'uid-새계정' });
    expect((await call(home, 'GET')).json.data).toHaveProperty('consent');
    expect(saved(kim.id)).toMatchObject({ uid: '', sessions: [], agreedText: '' });
    expect(names('push_subscriptions')).toEqual([]);
  });

  it('글의 판이 바뀐 뒤에는 앞서 받은 알림의 주소로도 손님 정보가 열리지 않는다', async () => {
    const [boss, kim] = [await invite('나사장', '가짜관광'), await invite('김가짜')];
    await agree(boss); await agree(kim); await link(kim, boss);
    const { id } = (await send(boss, { memberId: kim.id })).json.data;
    as(kim);
    const cookie = /cc_dispatch=([\w-]{43})/.exec((await call(home, 'GET')).set)![1];
    const token = (await call(home, 'POST', { action: 'open', offerId: id })).json.data.url.split('#t=')[1];
    const ask = (action: string, more: any = {}) => handlePartnerOffer({ db: world.db, action, token, device: 'd'.repeat(43), session: cookie, ...more });
    const { result } = await ask('view');
    expect((await ask('accept', { seen: result.seen })).result.state).toBe('accepted');
    expect((await ask('guest')).result.details.pickup).toBe('서울 중구 가짜로 110');
    await world.db.collection('dispatch_members').doc(kim.id).update({ agreedText: 'driver-20200101' });
    for (const action of ['view', 'guest', 'step']) expect((await ask(action)).result).toEqual({ state: 'reopen' });
    await agree(kim);
    expect((await ask('guest')).result.state).toBe('accepted');
  });

  it('같은 메일 주소를 다른 사람이 이어받으면 앞 분의 배차가 열리지 않고, 다시 초대해야 한다', async () => {
    const kim = await invite('김가짜'); await agree(kim); await call(home, 'GET'); await turnOn(kim, 'a');
    for (const next of [{ uid: 'uid-새직원', googleId: 'google-새직원' }, { googleId: 'google-새직원' }]) { // 새 계정이거나, 같은 계정에 구글만 바뀌었거나
      as({ ...kim, ...next });
      for (const [method, body] of [['GET'], ['POST', { action: 'agree', text: TEXT.driver }], ['POST', { action: 'decline' }]] as any[]) expect((await call(home, method, body)).json.code).toBe('OTHER_ACCOUNT');
      expect((await call(partner, 'GET')).json.code).toBe('NOT_INVITED');
    }
    expect(saved(kim.id)).toMatchObject({ uid: '', sessions: [], agreedText: '' });
    expect(names('push_subscriptions')).toEqual([]);
    await agree(kim); expect((await call(home, 'GET')).json.data).toHaveProperty('offers'); // 앞 분이면 다시 동의하고 들어온다
    await call(home, 'POST', { action: 'decline' });
    as({ ...kim, uid: 'uid-새직원', googleId: 'google-새직원' });
    expect((await call(home, 'GET')).json.code).toBe('OTHER_ACCOUNT');
    expect(JSON.stringify(saved(kim.id))).not.toMatch(/google-|uid-/);
  });

  it('아직 동의 전에 메일 주소를 다른 사람이 이어받아도, 카카오톡으로 받은 확인 번호가 없으면 들어오지 못한다', async () => {
    const [boss, kim] = [await invite('나사장', '가짜관광'), await invite('김가짜')];
    await agree(boss); await link(kim, boss); await send(boss, { memberId: kim.id });
    expect(kim.code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(saved(kim.id))).not.toContain(kim.code);
    const wrong = kim.code === '000000' ? '111111' : '000000';
    as({ ...kim, uid: 'uid-새직원', googleId: 'google-새직원' });
    const press = async (body: any) => (await call(home, 'POST', { text: TEXT.driver, ...body })).json.code;
    expect(await press({ action: 'agree' })).toBe('WRONG_CODE'); // 빈칸은 세지 않는다
    expect(JSON.stringify((await call(home, 'GET')).json)).not.toMatch(/김가짜|가짜관광|강릉/);
    for (const action of ['agree', 'decline', 'agree', 'decline']) expect(await press({ action, code: wrong })).toBe('WRONG_CODE');
    expect(await press({ action: 'agree', code: wrong })).toBe('CODE_LOCKED');
    expect(await press({ action: 'agree', code: kim.code })).toBe('CODE_LOCKED');
    expect(saved(kim.id)).toMatchObject({ uid: '' }); expect(saved(kim.id).declinedAtMs).toBeUndefined();

    const { code } = (await call(adminMembers, 'POST', { action: 'code', id: kim.id })).json.data;
    expect(code.id).toBe(kim.id);
    expect((await agree({ ...kim, code: code.number })).status).toBe(200);
    expect((await call(adminMembers, 'POST', { action: 'code', id: kim.id })).status).toBe(400); // 이제 구글 계정으로 알아본다
    await call(home, 'POST', { action: 'decline' });
    expect((await call(home, 'GET')).json.data).toMatchObject({ name: '김가짜', consent: { declined: true } });
    expect((await agree({ ...kim, code: undefined })).status).toBe(200);
  });

  it('사장님은 사장님 글에 동의해야 올리는 화면이 열린다', async () => {
    const boss = await invite('나사장', '가짜관광'); as(boss);
    expect((await call(home, 'GET')).json.data).toEqual({ name: '', consent: { text: TEXT.partner, declined: false, code: true } });
    expect((await call(partner, 'GET')).json.code).toBe('CONSENT');
    expect((await send(boss, { name: '이가짜', phone: '010-0000-1111' })).json.code).toBe('CONSENT');
    expect((await agree(boss, TEXT.driver)).json.code).toBe('TEXT_CHANGED');
    await agree(boss);
    expect((await call(partner, 'GET')).status).toBe(200);
    await world.db.collection('admin_config').doc('runtime_flags').set({ dispatch_app_enabled: true });
    expect((await call(home, 'GET')).json.data).toHaveProperty('offers'); // 사장님 글에 기사님 글이 다 들어 있다
  });

  it('초대가 지워진 뒤에 누른 동의는 아무것도 되살리지 않는다', async () => {
    const kim = await invite('김가짜'); as(kim);
    await removeMember(world.db, kim.id);
    expect((await agree(kim)).status).toBe(403);
    expect(names('dispatch_members')).toEqual([]);
  });
});

describe('카카오톡 링크로 받겠다는 분', () => {
  it('뜻만 적고 계정 번호와 알림 주소를 지운다. 사장님은 그분께 링크로 보낼 수 있고, 다시 동의하면 명단에 돌아온다', async () => {
    const [boss, kim] = [await invite('나사장', '가짜관광'), await invite('김가짜')];
    await agree(boss); await link(kim, boss);
    const first = (await send(boss, { memberId: kim.id })).json.data; // 아직 동의하기 전이라 알림은 가지 않는다
    expect(first.alerted).toBe(false);
    expect(first.text).toMatch(/\/driver$/);
    await agree(kim); await turnOn(kim, 'a');
    expect((await call(home, 'POST', { action: 'decline' })).set).toMatch(/Max-Age=0/);
    expect(saved(kim.id)).toMatchObject({ uid: '', sessions: [], agreedAtMs: 0, agreedText: '', declinedAtMs: expect.any(Number) });
    expect(names('push_subscriptions')).toEqual([]);
    expect((await call(home, 'GET')).json.data.consent.declined).toBe(true);
    expect((await call(adminMembers, 'GET')).json.data.members.find((one: any) => one.id === kim.id)).toMatchObject({ joined: false, declined: true });

    as(boss); expect((await call(partner, 'GET')).json.data.drivers).toEqual([]);
    expect((await send(boss, { memberId: kim.id }, { time: '10:00' })).json.code).toBe('MEMBER_CHANGED');
    expect((await send(boss, { name: '김가짜', phone: '010-0000-1111' }, { time: '10:00' })).json.data.text).toMatch(/#t=[\w-]{43}$/);

    const no = saved(boss.id).listNo;
    await agree(kim);
    expect(saved(boss.id).listNo).toBe(no + 1);
    expect((await send(boss, { name: '김가짜', phone: '010-0000-1111' }, { time: '11:00' })).json.code).toBe('USE_MEMBER');
  });
});

describe('초대가 끝나면', () => {
  it('배차 알림을 켠 폰의 주소가 함께 사라지고, 다시 초대해도 예전 폰에 가지 않는다. 사이트의 다른 알림은 그대로다', async () => {
    const kim = await invite('김가짜'); await agree(kim); await turnOn(kim, 'old'); await sites(kim.uid, 'owner');
    await call(adminMembers, 'POST', { action: 'remove', id: kim.id });
    expect(JSON.stringify([...world.db.docs])).not.toContain('fcm.googleapis');
    const again = await invite('김가짜'); await agree(again);
    expect((await call(home, 'GET')).json.data.phones).toEqual([]);
    await turnOn(again, 'new'); await call(home, 'POST', { action: 'decline' });
    expect(saved(again.id).phones).toEqual([]);
    expect(names('push_subscriptions')).toEqual([`${kim.uid}_owner`]);
  });

  it('사장님의 배차는 확정된 운행만 그날이 끝날 때까지 남고 모두 바로 지워진다. 다른 회사 것은 그대로다', async () => {
    const [boss, other] = [await invite('나사장', '가짜관광'), await invite('다사장', '견본여행')];
    await agree(boss); await agree(other);
    const driver = { name: '이가짜', phone: '010-0000-1111' };
    const ids = [];
    for (const time of ['09:00', '10:00', '11:00', '12:00', '13:00']) ids.push((await send(boss, driver, { time })).json.data.id);
    const theirs = (await send(other, driver)).json.data.id;
    const rides = world.db.collection('partner_dispatches');
    await rides.doc(ids[0]).update({ status: 'accepted' });
    await rides.doc(ids[1]).update({ status: 'accepted', date: soon(-3) });
    await rides.doc(ids[2]).update({ status: 'rejected' });
    await rides.doc(ids[4]).update({ status: 'accepted', steps: { done: 1 } }); // 출발 시각보다 먼저 누른 것은 잘못 누른 것이다
    await call(adminMembers, 'POST', { action: 'remove', id: boss.id });
    expect(names('partner_dispatches').sort()).toEqual([ids[0], ids[4], theirs].sort());
    const over = Date.parse(`${FORM().date}T00:00:00+09:00`) + DAY; // 그 운행 날이 끝나는 때
    const sweep = (nowMs: number) => sweepPartnerDispatches({ db: world.db, tell: async () => {}, nowMs });
    await rides.doc(theirs).update({ status: 'accepted', nextAtMs: over + 7 * DAY });
    await sweep(over - 2 * MIN); expect(names('partner_dispatches')).toHaveLength(3);
    await sweep(over + 60_000); expect(names('partner_dispatches').sort()).toEqual([ids[4], theirs].sort()); // 13시 운행은 열두 시간 동안 하는 중으로 본다
    await sweep(over + 61 * 60_000); expect(names('partner_dispatches')).toEqual([theirs]); // 볼 사장님이 없는 기록은 7일이나 30일을 두지 않는다
  });

  it('볼 사장님이 없는 운행은 끝났다고 누르거나 시간이 끝나는 순간부터 주소가 보이지 않고, 정리할 때 지워진다', async () => {
    const boss = await invite('나사장', '가짜관광'); await agree(boss);
    const driver = { name: '이가짜', phone: '010-0000-1111' };
    const post = async (time: string) => {
      const { id, text } = (await send(boss, driver, { time })).json.data;
      const ask = (action: string, nowMs: number, more: any = {}) => handlePartnerOffer({ db: world.db, action, token: text.split('#t=')[1], device: 'd'.repeat(43), nowMs, ...more });
      expect((await ask('accept', Date.now(), { phone: driver.phone, seen: (await ask('view', Date.now())).result.seen })).result.state).toBe('accepted');
      return { id, ask };
    };
    const [ride, before, silent] = [await post('09:00'), await post('10:00'), await post('11:00')];
    const at = (time: string) => Date.parse(`${FORM().date}T${time}:00+09:00`);
    const over = at('00:00') + DAY;
    await ride.ask('step', at('08:30'), { step: 'done' }); // 출발 전에 누른 것은 잘못 누른 것이다
    await before.ask('step', at('12:00'), { step: 'done' });
    // 사장님이 있는 동안은 끝난 뒤에도 7일 동안 다시 열 수 있다. 열어 둔 화면은 2분마다 다시 확인받아야 한다
    const after = (await before.ask('guest', at('12:30'))).result;
    expect([after.details.dropoff, after.closesInMs]).toEqual(['가짜호텔 정문', 2 * MIN]);
    expect((await silent.ask('guest', at('12:30'))).result.closesInMs).toBeGreaterThan(10 * 60 * MIN);
    await removeMember(world.db, boss.id, { nowMs: at('13:00') });
    expect(names('partner_dispatches').sort()).toEqual([ride.id, silent.id].sort()); // 이미 끝난 것은 바로 지운다
    expect((await ride.ask('guest', at('13:01'))).result.details.dropoff).toBe('가짜호텔 정문');
    const { details, closesInMs } = (await silent.ask('guest', over - 2 * MIN)).result;
    expect(details.dropoff).toBe('가짜호텔 정문'); expect(closesInMs).toBeLessThanOrEqual(2 * MIN); // 열어 둔 화면도 그때 스스로 닫는다
    expect((await silent.ask('guest', over)).result).toEqual({ state: 'ended', driverName: '이가짜', sender: '가짜관광' }); // 정리하는 일이 아직 돌지 않았어도
    await world.db.collection('partner_dispatches').doc(ride.id).update({ steps: {} });
    expect(await ride.ask('step', at('14:00'), { step: 'done' })).toMatchObject({ changed: 'done', result: { state: 'ended' } });
    expect((await ride.ask('guest', at('14:00'))).result.state).toBe('ended');
    expect(world.db.docs.get(`partner_dispatches/${ride.id}`).data).toMatchObject({ pickup: '', dropoff: '' });
    await sweepPartnerDispatches({ db: world.db, tell: async () => {}, nowMs: at('14:05') });
    expect(names('partner_dispatches')).toEqual([silent.id]);
  });
});

describe('배차 알림 끄기와 로그아웃', () => {
  it('그 폰의 주소만 지운다. 다른 폰, 다른 분의 폰, 사이트의 다른 알림은 그대로다', async () => {
    const [kim, lee] = [await invite('김가짜'), await invite('이가짜')];
    await agree(lee); const other = await turnOn(lee, 'lee');
    await agree(kim); const [one, two, three] = [await turnOn(kim, '1', 1), await turnOn(kim, '2', 2), await turnOn(kim, '3', 3)];
    await turnOn(kim, '3', 3); await sites(kim.uid, one); // 다시 켜도 한 번만 적는다
    expect((await call(home, 'GET')).json.data.phones).toEqual([three, two, one]);
    await call(home, 'POST', { action: 'quiet', phone: one });
    world.user.loginAt = 4; await call(home, 'POST', { action: 'leave', phone: two });
    world.user.loginAt = 3;
    for (const no of [other, '', undefined]) expect((await call(home, 'POST', { action: 'quiet', phone: no })).status).toBe(200);
    expect(saved(kim.id).phones.map((phone: any) => phone.id)).toEqual([three]);
    expect(saved(lee.id).phones).toHaveLength(1);
    expect(names('push_subscriptions')).toEqual([`${kim.uid}_${one}`]);
  });

  it('구글과 애플이 전하는 주소만 적고, 동의한 분만 켤 수 있다', async () => {
    const kim = await invite('김가짜'); as(kim);
    expect((await call(home, 'POST', { action: 'alerts', phone: PUSH('a') })).json.code).toBe('CONSENT');
    await agree(kim);
    for (const endpoint of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com:8443/a', 'https://evilgoogleapis.com/a', 'https://fcm.googleapis.com.evil.example/a', 'https://updates.push.services.mozilla.com/a', 'https://127.0.0.1/a', '', undefined]) {
      expect((await call(home, 'POST', { action: 'alerts', phone: { ...PUSH('a'), endpoint } })).json.code).toBe('PUSH_NOT_SUPPORTED');
    }
    for (const keys of [undefined, {}, { p256dh: 'p'.repeat(20) }, { p256dh: 1, auth: 2 }]) expect((await call(home, 'POST', { action: 'alerts', phone: { ...PUSH('a'), keys } })).status).toBe(400);
    expect((await call(home, 'POST', { action: 'alerts', phone: { ...PUSH('a'), endpoint: 'https://web.push.apple.com/a' } })).status).toBe(200);
  });

  it('로그아웃하면 그 로그인으로 켠 폰이 모두 꺼지고, 늦게 온 켜기 요청은 받지 않는다', async () => {
    const kim = await invite('김가짜'); await agree(kim); await call(home, 'GET'); await turnOn(kim, 'here');
    await turnOn(kim, 'other', 2);
    world.user.loginAt = 1; await call(home, 'POST', { action: 'leave' }); // 폰 이름을 알리지 못했어도
    expect(saved(kim.id).phones).toHaveLength(1);
    expect((await call(home, 'POST', { action: 'alerts', phone: PUSH('here') })).json.code).toBe('SIGNED_OUT');
    expect(saved(kim.id).phones).toHaveLength(1);
  });

  it('같은 폰에서 다시 로그인한 뒤 로그아웃하면 앞 로그인으로 켠 폰도 꺼지고, 앞 로그인의 늦은 요청도 받지 않는다', async () => {
    for (const visit of [true, false]) { // 다시 로그인하고 화면을 열었거나, 바로 로그아웃했거나
      const kim = await invite(visit ? '김가짜' : '이가짜'); await agree(kim);
      const cookie = (set: string) => /cc_dispatch=[\w-]{43}/.exec(set)![0];
      const first = cookie((await call(home, 'GET')).set);
      expect((await call(home, 'POST', { action: 'alerts', phone: PUSH(kim.name) }, first)).status).toBe(200);
      world.user.loginAt = 2;
      const second = visit ? cookie((await call(home, 'GET', undefined, first)).set) : first;
      expect(saved(kim.id).phones).toHaveLength(1); // 다시 로그인해도 알림은 켜진 채다
      await call(home, 'POST', { action: 'leave' }, second);
      expect(saved(kim.id)).toMatchObject({ phones: [], sessions: [] });
      for (const loginAt of [1, 2]) {
        world.user.loginAt = loginAt;
        expect((await call(home, 'POST', { action: 'alerts', phone: PUSH(kim.name) }, first)).json.code).toBe('SIGNED_OUT');
      }
    }
  });

  it('30일 동안 쓰지 않아 로그인이 끝난 폰에는 보내지 않고 주소도 지운다. 알림을 눌러 배차를 연 것도 쓴 것이다', async () => {
    const kim = await invite('김가짜'); await agree(kim);
    const session = /cc_dispatch=([\w-]{43})/.exec((await call(home, 'GET')).set)![1]; await turnOn(kim, 'a');
    const now = Date.now();
    await world.db.collection('driver_offer_passes').doc(createHash('sha256').update('열쇠').digest('hex')).set({ memberId: kim.id });
    const renew = (days: number, cookie = session, more = 0) => renewSession(world.db, '열쇠', cookie, now + days * DAY + more);
    const live = (days: number) => livePhones(saved(kim.id), now + days * DAY).length;
    expect(await renew(5)).toBe(session); // 값은 그대로 두고 기한만 늘린다. 함께 열린 화면이 끊기지 않는다
    expect(await renew(5, session, 9 * MIN)).toBe(''); // 1분마다 묻는 화면이어도 10분에 한 번만 적는다
    expect([34.9, 35.1].map(live)).toEqual([1, 0]); // 처음 로그인한 때가 아니라 마지막으로 쓴 때부터 30일
    for (const other of ['x'.repeat(43), '']) expect(await renew(6, other)).toBe('');
    for (let days = 30; days <= 390; days += 30) expect(await renew(days, session, -DAY)).toBe(session);
    expect([await sweepMembers({ db: world.db, nowMs: now + 400 * DAY }), saved(kim.id).phones.length]).toEqual([{ deleted: 0 }, 1]); // 알림으로만 일한 분의 초대도 마지막으로 쓴 때부터 1년
    await world.db.collection('dispatch_members').doc(kim.id).update({ sessions: saved(kim.id).sessions.map((one: any) => ({ ...one, untilMs: now - 1 })) });
    expect(await tellMember({ db: world.db, member: { id: kim.id, ...saved(kim.id) }, title: '새 배차', body: '', tag: 't' })).toBe(true); // 가짜 발송기는 늘 1을 준다
    expect([world.push.mock.calls[0][0], saved(kim.id).phones]).toEqual([[], []]);
  });

  it('로그인이 끝난 뒤 다시 로그인했다가 로그아웃하면, 폰 이름을 알리지 못해도 앞 로그인의 폰 주소까지 지워진다', async () => {
    for (const visit of [true, false]) {
      const kim = await invite(visit ? '김가짜' : '이가짜'); await agree(kim); await call(home, 'GET'); await turnOn(kim, kim.name);
      await world.db.collection('dispatch_members').doc(kim.id).update({ sessions: saved(kim.id).sessions.map((one: any) => ({ ...one, untilMs: Date.now() - 1 })) });
      world.user.loginAt = 2; // 쿠키도 이미 사라졌다
      if (visit) await call(home, 'GET'); else await call(home, 'POST', { action: 'leave' });
      expect(saved(kim.id).phones).toEqual([]);
    }
  });

  it('앞서 돌던 발송 작업은 그 사이 다시 살아난 폰을 지우지 않는다', async () => {
    const kim = await invite('김가짜'); await agree(kim); await call(home, 'GET'); await turnOn(kim, 'a');
    const row = world.db.collection('dispatch_members').doc(kim.id);
    const { sessions, phones } = saved(kim.id);
    await row.update({ sessions: sessions.map((one: any) => ({ ...one, untilMs: Date.now() - 1 })) });
    world.push.mockImplementationOnce(async () => { // 보내는 사이에 다시 로그인하고 같은 폰을 켰다
      await row.update({ sessions: [{ ...sessions[0], loginAt: 2 }], phones: [{ ...phones[0], loginAt: 2 }] });
      return { sent: 0, gone: [] };
    });
    await tellMember({ db: world.db, member: { id: kim.id, ...saved(kim.id) }, title: '새 배차', body: '', tag: 't' });
    expect(saved(kim.id).phones).toEqual([{ ...phones[0], loginAt: 2 }]);
  });

  it('한 폰을 두 분이 쓰면 마지막에 켠 분의 배차만 온다', async () => {
    const [kim, lee] = [await invite('김가짜'), await invite('이가짜')];
    await agree(kim); await turnOn(kim, 'shared'); await agree(lee); await turnOn(lee, 'shared');
    expect([saved(kim.id).phones.length, saved(lee.id).phones.length]).toEqual([0, 1]);
  });

  it('보내려는 사이에 초대가 끝나거나 로그아웃하면 보내지 않는다', async () => {
    const kim = await invite('김가짜'); await agree(kim); await turnOn(kim, 'a');
    const read = { id: kim.id, ...saved(kim.id) }; // 앞서 읽어 둔 것
    await call(home, 'POST', { action: 'leave' });
    await tellMember({ db: world.db, member: read, title: '새 배차', body: '', tag: 't' });
    expect(world.push.mock.calls.map(([phones]: any) => phones)).toEqual([[]]);
    await call(adminMembers, 'POST', { action: 'remove', id: kim.id });
    expect(await tellMember({ db: world.db, member: read, title: '새 배차', body: '', tag: 't' })).toBe(false);
    expect(world.push).toHaveBeenCalledTimes(1);
  });

  it('배차 알림은 이 초대에서 켠 폰에만 보내고, 더는 없는 주소는 지운다', async () => {
    const kim = await invite('김가짜'); await agree(kim); const old = await turnOn(kim, 'old'); const now = await turnOn(kim, 'now');
    world.push = vi.fn(async () => ({ sent: 1, gone: [old] }));
    expect((await call(home, 'POST', { action: 'test' })).json.data).toEqual({ sent: 1 });
    expect(world.push.mock.calls[0][0].map((phone: any) => phone.id)).toEqual([now, old]);
    expect(saved(kim.id).phones.map((phone: any) => phone.id)).toEqual([now]);
  });
});

describe('1년 동안 들어오지 않은 초대', () => {
  it('들어올 때마다 뒤로 가고(10분에 한 번만 적는다), 1년이 지나면 지워진다', async () => {
    const [kim, lee] = [await invite('김가짜'), await invite('이가짜')];
    await agree(kim);
    const start = Date.now();
    const visit = (nowMs: number) => memberOfLogin(world.db, { ok: true, email: kim.email, uid: kim.uid, googleId: kim.googleId, emailVerified: true }, nowMs);
    const before = world.db.writes();
    await visit(start + 9 * MIN); expect(world.db.writes()).toBe(before);
    expect(await removeMember(world.db, kim.id, { unusedAt: start + 365 * DAY + 9 * MIN })).toEqual({ ok: false, code: 'STILL_USED' }); // 적지 않은 방문에서도 1년은 둔다
    await visit(start + 100 * DAY); expect(world.db.writes()).toBe(before + 1);
    expect(await sweepMembers({ db: world.db, nowMs: start + 365 * DAY - MIN })).toEqual({ deleted: 0 });
    expect(await sweepMembers({ db: world.db, nowMs: start + 365 * DAY + MIN })).toEqual({ deleted: 1 }); // 한 번도 안 들어온 분은 초대한 때부터 1년
    expect(names('dispatch_members')).toEqual([kim.id]);
    expect(saved(lee.id)).toBeUndefined();
    expect(await removeMember(world.db, kim.id, { unusedAt: start + 366 * DAY })).toEqual({ ok: false, code: 'STILL_USED' }); // 찾은 뒤에 들어왔다
    expect(await sweepMembers({ db: world.db, nowMs: start + 465 * DAY + 11 * MIN })).toEqual({ deleted: 1 });
  });

  it('카카오톡 링크를 고른 분은 고른 때부터 1년이다. 그 뒤의 방문은 본인인지 모르니 세지 않고, 본인이 다시 고르면 그때부터 센다', async () => {
    const lee = await invite('이가짜');
    const auth = { ok: true, email: lee.email, uid: lee.uid, googleId: lee.googleId, emailVerified: true };
    const start = Date.now();
    expect(await declineMember(world.db, { id: lee.id, auth, code: lee.code, nowMs: start })).toBe('');
    await memberOfLogin(world.db, { ...auth, uid: 'uid-남', googleId: 'google-남' }, start + 300 * DAY);
    await memberOfLogin(world.db, auth, start + 300 * DAY);
    expect(saved(lee.id).endsAtMs).toBeLessThan(start + 366 * DAY);
    expect(await declineMember(world.db, { id: lee.id, auth, code: lee.code, nowMs: start + 360 * DAY })).toBe('');
    expect(await sweepMembers({ db: world.db, nowMs: start + 724 * DAY })).toEqual({ deleted: 0 });
    expect(await sweepMembers({ db: world.db, nowMs: start + 726 * DAY })).toEqual({ deleted: 1 });
  });
});

describe('기사님 금액 기록', () => {
  it('운행한 해의 신고 기한(이듬해 3월 31일)부터 5년이 지나야 지운다', async () => {
    const at = (iso: string) => Date.parse(`${iso}+09:00`);
    expect(payYearDone(at('2033-03-31T23:59:00'))).toBe(2026);
    expect(payYearDone(at('2033-04-01T00:00:00'))).toBe(2027);
    const pay = (id: string, tourDate: string, accepted: string) => world.db.collection('driver_pay_records').doc(id).set({ orderID: id, driverName: '김가짜', tourDate, payKrw: 1, acceptedAtMs: at(accepted) });
    await pay('old', '2027-12-31', '2027-12-30T10:00:00');
    await pay('next', '2028-01-02', '2027-12-30T10:00:00'); // 해를 넘긴 운행
    await pay('blank', '', '2028-01-01T00:00:00');
    const sweep = (iso: string) => sweepDriverOffers({ db: world.db, FieldValue, onNobody: async () => {}, nowMs: at(iso) });
    expect((await sweep('2033-03-31T23:59:00')).payDeleted).toBe(0);
    expect((await sweep('2033-04-01T00:00:00')).payDeleted).toBe(1);
    expect(names('driver_pay_records')).toEqual(['next', 'blank']);
    expect((await sweep('2034-04-01T00:00:00')).payDeleted).toBe(2);
  });

  it('아직 둘 기록이 100건 넘게 앞에 있어도 지난 기록을 지운다', async () => {
    const add = (id: string, tourDate: string) => world.db.collection('driver_pay_records').doc(id).set({ orderID: id, tourDate, payKrw: 1, acceptedAtMs: Date.parse('2027-12-30T10:00:00+09:00') });
    for (let n = 0; n < 120; n++) await add(`a${n}`, '2028-01-02');
    await add('late', '2027-12-31');
    expect((await sweepDriverOffers({ db: world.db, FieldValue, onNobody: async () => {}, nowMs: Date.parse('2033-04-01T00:00:00+09:00') })).payDeleted).toBe(1);
    expect(names('driver_pay_records')).not.toContain('late');
  });

  it('수락한 뒤 예약 날짜가 바뀌면 기록의 운행일도 따라간다. 다른 기사님께 넘어간 배차의 기록은 그대로다', async () => {
    const [record, booking] = [world.db.collection('driver_pay_records').doc('offer1'), world.db.collection('bookings').doc('ORD-1')];
    const nowMs = Date.parse('2027-12-20T10:00:00+09:00');
    const look = async () => { await world.db.collection('driver_offers').doc('offer1').set({ orderID: 'ORD-1', status: 'accepted', checkAtMs: nowMs }); await sweepDriverOffers({ db: world.db, FieldValue, onNobody: async () => {}, nowMs }); return (await record.get()).data().tourDate; };
    await record.set({ orderID: 'ORD-1', tourDate: '2027-12-31', payKrw: 1, acceptedAtMs: nowMs });
    await booking.set({ dispatchOfferId: 'offer1', tourDate: '2027-12-31', tourEndDate: '2027-12-31' });
    expect(await look()).toBe('2027-12-31');
    await booking.update({ tourDate: '2028-01-02', tourEndDate: '2028-01-03' });
    expect(await look()).toBe('2028-01-03');
    await booking.update({ dispatchOfferId: 'offer2', tourDate: '2029-01-02', tourEndDate: '2029-01-02' });
    expect(await look()).toBe('2028-01-03');
  });
});
