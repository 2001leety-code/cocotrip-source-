/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore. */
/**
 * 운행하는 날의 도구 (2026-12-25): 전날 저녁과 2시간 전 알림, 출발·도착·태움·끝 단추. 시험용 가짜 값만 쓴다.
 */
import { describe, expect, it, vi } from 'vitest';
import { FieldValue, fakeDb } from './helpers/fake-firestore';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { sessionHash } from '../../api/_shared/dispatch-member-keys.js';
// @ts-expect-error — ESM .js
import { reminderText, rideReminder, stepsOpen, takeStep } from '../../api/_shared/ride-day.js';
// @ts-expect-error — ESM .js
import { createDriverOffers, handleDriverOffer, makeOfferPass, sweepRideReminders } from '../../api/_shared/driver-offer.js';
// @ts-expect-error — ESM .js
import { handlePartnerOffer, listPartnerDispatches, PARTNER_DISPATCHES, sendPartnerDispatch, sweepPartnerReminders } from '../../api/_shared/partner-dispatch.js';

const kst = (text: string) => Date.parse(`${text}:00+09:00`);
const RIDE = { date: '2027-01-15', lastDay: '', time: '09:00', afterShow: false, pax: 4, from: '서울역', to: '강릉 안목', ask: [] };
const MIN = 60_000;
const DEVICE = 'a'.repeat(43);
const PHONE = 's'.repeat(43); // 기사님이 로그인한 폰
const SIGNED_IN = { sessions: [{ hash: sessionHash(PHONE), untilMs: Number.MAX_SAFE_INTEGER }] };

describe('미리 알림', () => {
  /** 5분마다 도는 점검을 처음부터 끝까지 흉내 낸다 */
  const run = (from: number, to: number, ride: any = () => RIDE, acceptedAtMs = from) => {
    const [sent, at]: [string[], string[]] = [[], []];
    let next: number | null = from;
    for (let now = from; now <= to && next !== null; now += 5 * MIN) {
      if (next > now) continue;
      const got: any = rideReminder({ summary: ride(now), acceptedAtMs, sent, nowMs: now });
      if (got.due) { sent.push(got.key); at.push(`${got.due} ${new Date(now + 9 * 3_600_000).toISOString().slice(5, 16)}`); }
      next = got.nextAtMs;
    }
    return { at, next };
  };

  it('전날 저녁 8시와 2시간 전에 한 번씩만, 운행이 끝나면 더 보지 않는다', () => {
    expect(run(kst('2027-01-10T12:00'), kst('2027-01-17T00:00'))).toEqual({ at: ['eve 01-14T20:00', 'soon 01-15T07:00'], next: null });
  });
  it('저녁 8시 뒤나 2시간 안에 수락한 운행은 방금 봤으니 그 알림을 보내지 않는다', () => {
    expect(run(kst('2027-01-14T21:00'), kst('2027-01-17T00:00')).at).toEqual(['soon 01-15T07:00']);
    expect(run(kst('2027-01-15T08:00'), kst('2027-01-17T00:00')).at).toEqual([]);
  });
  it('날짜가 바뀌면 바뀐 날짜로 다시 알린다', () => {
    const moved = (now: number) => (now < kst('2027-01-15T06:00') ? RIDE : { ...RIDE, date: '2027-01-18' });
    expect(run(kst('2027-01-10T12:00'), kst('2027-01-20T00:00'), moved).at).toEqual(['eve 01-14T20:00', 'eve 01-17T20:00', 'soon 01-18T07:00']);
  });
  it('시간을 모르는 운행(공연 뒤)은 전날에만, 점검이 늦어 창이 지나면 보내지 않는다', () => {
    expect(run(kst('2027-01-10T12:00'), kst('2027-01-17T00:00'), () => ({ ...RIDE, time: '', afterShow: true })).at).toEqual(['eve 01-14T20:00']);
    expect(rideReminder({ summary: RIDE, acceptedAtMs: 0, nowMs: kst('2027-01-15T08:45') }).due).toBe('');
  });
  it('잠금 화면 글에는 지역까지만 있다', () => {
    expect(reminderText('eve', RIDE)).toEqual({ title: '내일 운행이 있어요', body: '1월 15일 오전 9시\n서울역에서 강릉 안목까지' });
    expect(reminderText('soon', RIDE).body).toBe('오늘 오전 9시\n서울역에서 강릉 안목까지');
  });
});

describe('상황 단추', () => {
  it('시작 6시간 전부터 마지막 날까지 누를 수 있다', () => {
    expect([stepsOpen(RIDE, kst('2027-01-15T02:59')), stepsOpen(RIDE, kst('2027-01-15T03:00')), stepsOpen(RIDE, kst('2027-01-15T23:59')), stepsOpen(RIDE, kst('2027-01-16T00:00'))]).toEqual([false, true, true, false]);
    expect(stepsOpen({ ...RIDE, lastDay: '2027-01-17' }, kst('2027-01-17T22:00'))).toBe(true);
    expect(stepsOpen({ ...RIDE, time: '' }, kst('2027-01-15T00:00'))).toBe(true);
  });
  it('건너뛸 수는 있어도 두 번 누르거나 거꾸로 갈 수 없다', () => {
    const go = takeStep(undefined, 'go', 1);
    expect(go).toEqual({ go: 1 });
    expect(takeStep(go, 'go', 2)).toBeNull();
    const aboard = takeStep(go, 'aboard', 3);
    expect(aboard).toEqual({ go: 1, aboard: 3 });
    expect(takeStep(aboard, 'here', 4)).toBeNull();
    expect(takeStep(aboard, 'toString', 4)).toBeNull();
  });
});

const ON = { 'admin_config/runtime_flags': { dispatch_app_enabled: true, partner_dispatch_enabled: true } };
const MEMBER = 'c'.repeat(64);
const NOW = kst('2027-01-10T12:00');
const DAY = kst('2027-01-15T08:00');

describe('우리 예약의 배차', () => {
  const BOOKING = { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2027-01-15', tourTime: '09:00', paxCount: 4, pickupLocation: '서울역 앞', dropoffLocation: '강릉 가짜호텔' };
  /** via = 바로가기로 수락했는지, 카톡 링크로 수락했는지 */
  const setup = async (memberId = MEMBER, via: 'app' | 'link' = memberId ? 'app' : 'link') => {
    const db = fakeDb({ ...ON, 'bookings/O1': BOOKING, [`dispatch_members/${MEMBER}`]: { email: 'a@example.com', name: '김가짜', uid: 'u', ...SIGNED_IN } });
    const made = await createDriverOffers({ db, FieldValue, orderID: 'O1', drivers: [{ name: '김가짜', phone: '010-0000-1111', memberId }], payKrw: 77_000, shown: [], origin: 'https://x.test', nowMs: NOW });
    const link = made.offers[0].url.split('#t=')[1];
    const ask = (action: string, token: string, nowMs: number, extra: any = {}) => handleDriverOffer({ db, FieldValue, action, token, device: DEVICE, session: PHONE, nowMs, ...extra });
    const key = via === 'app' ? await makeOfferPass({ db, offerId: made.offers[0].id, memberId, nowMs: NOW }) : link;
    const { result } = await ask('view', key, NOW);
    await ask('accept', key, NOW + MIN, { seen: result.seen, phone: '010-0000-1111' });
    return { db, id: made.offers[0].id, link, ask, offer: () => db.docs.get(`driver_offers/${made.offers[0].id}`)!.data };
  };

  it('바로가기로 연 화면에서만 단추가 있고, 누른 때가 적히고 운영자에게 알릴 거리가 된다. 카톡 링크 화면은 예전 그대로다', async () => {
    const w = await setup();
    const kakao = await setup('');
    expect((await kakao.ask('guest', kakao.link, DAY)).result).toMatchObject({ state: 'accepted' });
    expect((await kakao.ask('guest', kakao.link, DAY)).result).not.toHaveProperty('day');
    expect((await kakao.ask('step', kakao.link, DAY, { step: 'go' })).changed).toBe('');
    const pass = await makeOfferPass({ db: w.db, offerId: w.id, memberId: MEMBER, nowMs: DAY });
    expect((await w.ask('step', pass, NOW + MIN, { step: 'go' })).changed).toBe(''); // 닷새 전에는 누를 수 없다
    const done = await w.ask('step', pass, DAY, { step: 'go' });
    expect([done.changed, done.result.day, !!done.result.details]).toEqual(['step', { open: true, steps: { go: DAY } }, true]);
    expect((await w.ask('step', pass, DAY + MIN, { step: 'go' })).changed).toBe('');
    expect(w.offer().steps).toEqual({ go: DAY });
  });

  it('카톡 링크로 수락한 배차도 미리 알리지만, 바로가기에서는 손님 정보도 단추도 나오지 않는다', async () => {
    const w = await setup(MEMBER, 'link'); const remind = vi.fn(async () => {});
    await sweepRideReminders({ db: w.db, FieldValue, remind, nowMs: kst('2027-01-14T20:00') });
    expect(remind).toHaveBeenCalledTimes(1);
    const pass = await makeOfferPass({ db: w.db, offerId: w.id, memberId: MEMBER, nowMs: DAY });
    for (const action of ['guest', 'step']) expect(await w.ask(action, pass, DAY, { step: 'go' })).toMatchObject({ changed: '', result: { state: 'other_device', known: true } });
    expect(w.offer()).not.toHaveProperty('steps');
  });

  it('배차가 풀리거나 취소되면 미리 알리지 않는다', async () => {
    for (const patch of [{ status: 'CANCELED' }, { dispatchStatus: 'sent', dispatchOfferId: 'other' }]) {
      const w = await setup(); const remind = vi.fn(async () => {});
      await w.db.collection('bookings').doc('O1').update(patch);
      await sweepRideReminders({ db: w.db, FieldValue, remind, nowMs: kst('2027-01-14T20:00') });
      expect(remind).not.toHaveBeenCalled();
      expect(w.offer()).not.toHaveProperty('remindAtMs');
    }
  });

  it('5분마다 돌아도 전날 알림은 한 번이고, 보내다 틀어져도 되풀이하지 않는다', async () => {
    const w = await setup(); const remind = vi.fn(async () => { throw new Error('down'); });
    for (let now = NOW; now < kst('2027-01-14T22:00'); now += 5 * MIN) await sweepRideReminders({ db: w.db, FieldValue, remind, nowMs: now });
    expect(remind).toHaveBeenCalledTimes(1);
    expect((remind.mock.calls as any)[0].slice(0, 1)).toEqual(['eve']);
  });

  it('바로가기를 쓰지 않는 기사님의 배차에는 알림 자리를 두지 않는다', async () => {
    expect((await setup('')).offer()).not.toHaveProperty('remindAtMs');
  });
});

describe('사장님 배차', () => {
  it('누른 단추가 사장님 목록에 시각으로 보이고, 받은 기사님께만 미리 알린다', async () => {
    const owner = { id: 'd'.repeat(64), company: '가짜관광' };
    const db = fakeDb({ ...ON, [`dispatch_members/${owner.id}`]: { company: '가짜관광', name: '나사장' }, [`dispatch_members/${MEMBER}`]: { name: '김가짜', from: [owner.id], uid: 'u' } });
    const made = await sendPartnerDispatch({ db, owner, key: 'k'.repeat(43), origin: 'https://x.test', nowMs: NOW, driver: { name: '김가짜', phone: '01000001111', memberId: MEMBER },
      form: { to: '강릉 안목', from: '서울역', pickup: '서울역 앞', dropoff: '가짜호텔', date: '2027-01-15', time: '09:00', pax: 4, payKrw: 77_000, payWhen: 'day', carrier: 'taxi', confirmed: 'taxi' } });
    const token = made.text.split('#t=')[1];
    const ask = (action: string, nowMs: number, extra: any = {}) => handlePartnerOffer({ db, action, token, device: DEVICE, nowMs, ...extra });
    await ask('accept', NOW + MIN, { seen: (await ask('view', NOW)).result.seen, phone: '01000001111' });
    const remind = vi.fn(async () => {});
    for (let now = NOW + 5 * MIN; now < DAY; now += 5 * MIN) await sweepPartnerReminders({ db, remind, nowMs: now });
    expect(remind.mock.calls.map((args: any) => [args[0], args[1].title, args[1].partner])).toEqual([[MEMBER, '내일 운행이 있어요', true], [MEMBER, '2시간 안에 운행이에요', true]]);
    const step = await ask('step', DAY, { step: 'go' });
    expect([step.changed, step.result.day.steps]).toEqual(['go', { go: DAY }]);
    expect((await listPartnerDispatches({ db, ownerId: owner.id, nowMs: DAY }))[0].steps).toEqual({ go: DAY });
    await db.collection(PARTNER_DISPATCHES).doc(made.id).update({ status: 'cancelled' });
    expect((await ask('step', DAY + MIN, { step: 'here' })).changed).toBe('');
  });
});
