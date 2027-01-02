/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore. */
/**
 * 카카오톡 링크로 수락한 기사님 번호 (2026-12-27). 손님께 하루 전 안내를 보내려고 운행이 끝날 때까지만 둔다. 이름과 번호는 모두 지어낸 것이다.
 *   1) 스위치가 켜져 있고 화면이 그 말을 보여 준 뒤 수락했을 때만 저장한다  2) 예약 문서와 어떤 응답에도 나가지 않는다
 *   3) 운행이 끝나거나, 취소되거나, 다른 기사님께 넘어가면 지운다
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { FieldValue, fakeDb } from './helpers/fake-firestore';
import { createDriverOffers, dispatchKey, guestDriverPhone, handleDriverOffer, registeredPhone, sweepDriverPhones } from '../../api/_shared/driver-offer.js';
import { driverOfferPage } from '../../api/_shared/driver-offer-page.js';

const NOW = Date.parse('2027-01-10T03:00:00Z');
const [MIN, HOUR] = [60_000, 3_600_000];
const secret = () => randomBytes(32).toString('base64url');
const at = (text: string) => Date.parse(`${text}:00+09:00`);
const PHONE = '010-0000-1111';
const SAVED = '01000001111';
const BOOKING = { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2027-01-15', tourTime: '09:30', paxCount: 4, pickupLocation: 'Made Up Hotel, Myeongdong', bookerName: 'MADE UP' };

async function setup({ on = true, booking = {}, lastDay = '', chatId = '', registered }: { on?: boolean; booking?: any; lastDay?: string; chatId?: string; registered?: string } = {}) {
  const db = fakeDb({ 'bookings/ORD-1': { ...BOOKING, ...booking }, 'admin_config/runtime_flags': { guest_day_before_enabled: on }, ...(registered === undefined ? {} : { 'drivers/7': { name: '김기사', phone: registered } }) });
  const make = (extra: any = {}) => createDriverOffers({ db, FieldValue, payKrw: 77_000, orderID: 'ORD-1', drivers: [{ name: '김기사', phone: PHONE, ...(chatId ? { chatId } : {}) }], origin: 'https://x.test', nowMs: NOW, ...extra });
  const made = await make(lastDay ? { lastDay, trip: `${BOOKING.tourDate}~` } : {});
  const token = made.offers![0].url.split('#t=')[1];
  const id = made.offers![0].id;
  const device = secret();
  const call = (action: string, more: any = {}) => handleDriverOffer({ db, FieldValue, action, token, device, seen: '', phone: PHONE, told: undefined, step: undefined, nowMs: NOW + MIN, ...more } as any);
  const accept = async (told?: any) => call('accept', { seen: ((await call('view')).result as any).seen, told });
  return { db, make, call, accept, id, offer: () => db.docs.get(`driver_offers/${id}`)?.data, booking: () => db.docs.get('bookings/ORD-1')!.data, sweep: (nowMs: number) => sweepDriverPhones({ db, FieldValue, nowMs }) };
}
const everything = (db: any) => JSON.stringify([...db.docs]);

describe('저장하는 때', () => {
  it('스위치가 켜져 있고 화면이 말해 준 뒤 수락하면 링크 기록에만 저장한다', async () => {
    const w = await setup();
    expect((await w.call('view')).result).toMatchObject({ state: 'open', keepsPhone: true });
    expect((await w.accept(true)).changed).toBe('accepted');
    expect(w.offer().driverPhone).toBe(SAVED);
    expect(JSON.stringify(w.booking())).not.toContain('0000'); // 손님은 자기 예약 문서를 읽을 수 있다
    expect(guestDriverPhone(w.booking(), w.offer(), null)).toBe(SAVED);
  });

  it.each([['스위치가 꺼져 있다', false, true], ['그 말을 못 본 화면이다', true, undefined], ['참이 아닌 값이다', true, 'true']])('%s = 수락은 되고 번호는 남지 않는다', async (_n, on, told) => {
    const w = await setup({ on });
    expect('keepsPhone' in (await w.call('view')).result).toBe(on);
    expect((await w.accept(told)).changed).toBe('accepted');
    expect(everything(w.db)).not.toMatch(/01000001111|010-0000-1111/);
  });

  it('거절하거나 번호가 틀리면 저장하지 않는다', async () => {
    const w = await setup();
    await w.call('accept', { phone: '010-9999-9999', told: true });
    await w.call('reject', { told: true });
    expect(w.offer().status).toBe('rejected');
    expect(everything(w.db)).not.toMatch(/01000001111|01099999999/);
  });

  it('어떤 답에도 번호가 없다', async () => {
    const w = await setup();
    const answers = [await w.accept(true), await w.call('view'), await w.call('guest')];
    expect((answers[2].result as any).details).toBeTruthy();
    expect(JSON.stringify(answers)).not.toMatch(/0000-?1111/);
  });
});

/** 텔레그램에 등록한 기사님이 링크로 수락했다. 등록 번호는 봇에서도 콘솔에서도 고칠 수 있고, 고친 때는 남지 않는다. */
describe('등록 번호와 다를 때', () => {
  it.each([
    ['등록 번호가 옛것이다', '010-5555-6666', undefined, SAVED], ['수락한 뒤 등록 번호를 고쳤다', '010-5555-6666', '010-7777-8888', '01077778888'],
    ['같은 번호였고 수락한 뒤 고쳤다', PHONE, '010-7777-8888', '01077778888'], ['등록 번호가 없다가 수락한 뒤 적었다', '', '010-7777-8888', '01077778888'],
    ['적는 꼴만 바꿨다', '010-5555-6666', '+82 10-5555-6666', SAVED], ['수락한 뒤 등록 번호를 지웠다', '010-5555-6666', '', SAVED],
  ])('%s', async (_n, registered, later, want) => {
    const w = await setup({ chatId: '7', registered });
    await w.accept(true);
    if (later !== undefined) w.db.docs.get('drivers/7')!.data.phone = later;
    expect(guestDriverPhone(w.booking(), w.offer(), w.db.docs.get('drivers/7')!.data)).toBe(want);
    expect(JSON.stringify(w.offer())).not.toMatch(/5555-?6666/); // 번호 전체로 본다 — '5555' 만 보면 무작위 해시에 우연히 들어 있을 때 실패한다
  });

  it('봇에서 임시 번호로 바꿨다가 되돌려도 되돌린 번호를 쓴다. 수락하기 전에 고친 것은 상관없다', async () => {
    const w = await setup({ chatId: '7', registered: '010-5555-6666' });
    await w.accept(true);
    const driver = w.db.docs.get('drivers/7')!.data;
    const edit = (phone: string, nowMs: number) => Object.assign(driver, registeredPhone(driver.phone, phone, nowMs));
    edit('010-9999-0000', NOW - HOUR); edit('010-5555-6666', NOW);
    expect(guestDriverPhone(w.booking(), w.offer(), driver)).toBe(SAVED);
    edit(PHONE, NOW + HOUR); edit('010-5555-6666', NOW + 2 * HOUR);
    expect(guestDriverPhone(w.booking(), w.offer(), driver)).toBe('01055556666');
  });

  it('카톡 아이디만 고치며 같은 번호를 다시 적으면 고친 것으로 보지 않는다', async () => {
    const w = await setup({ chatId: '7', registered: '010-5555-6666' });
    await w.accept(true);
    const driver = { ...w.db.docs.get('drivers/7')!.data, ...registeredPhone('010-5555-6666', '+82 10 5555 6666', NOW + HOUR) };
    expect(driver).toMatchObject({ phone: '+82 10 5555 6666' });
    expect('phoneAtMs' in driver).toBe(false);
    expect(guestDriverPhone(w.booking(), w.offer(), driver)).toBe(SAVED);
    expect(registeredPhone(undefined, '02-123-4567', 5)).toEqual({ phone: '02-123-4567', phoneAtMs: 5 });
    expect(registeredPhone('02-123-4567', '021234567', 5)).toEqual({ phone: '021234567' });
    expect(readFileSync('api/telegram-webhook-admin.js', 'utf8')).toContain('const updateData = registeredPhone(driverDoc.data().phone, phone);');
  });

  it('번호를 저장하지 않은 배차는 지금처럼 등록 번호를 쓴다', async () => {
    const w = await setup({ on: false, chatId: '7', registered: '010-5555-6666' });
    await w.accept();
    expect(guestDriverPhone(w.booking(), w.offer(), w.db.docs.get('drivers/7')!.data)).toBe('01055556666');
    expect(guestDriverPhone({ dispatchStatus: 'accepted', driver: '김기사' }, null, { phone: '010-5555-6666' })).toBe('01055556666'); // 텔레그램으로 수락
  });
});

describe('지우는 때', () => {
  it('마지막 운행일이 끝나고 세 시간까지 두고 지운다. 나머지 기록은 그대로다', async () => {
    const w = await setup();
    await w.accept(true);
    for (const now of [NOW + 2 * HOUR, at('2027-01-15T09:30'), at('2027-01-16T02:00')]) { await w.sweep(now); expect(w.offer().driverPhone).toBe(SAVED); }
    expect(await w.sweep(at('2027-01-16T03:00'))).toEqual({ forgotten: 1, failed: 0 }); // 다시 보는 때가 지우는 때를 넘기지 않는다
    expect(w.offer()).toMatchObject({ status: 'accepted', driverName: '김기사' });
    expect(everything(w.db)).not.toContain(SAVED);
    expect(await w.sweep(at('2027-01-17T03:00'))).toEqual({ forgotten: 0, failed: 0 });
  });

  it('여러 날 운행은 마지막 날까지, 날짜를 미루면 미룬 날까지 둔다', async () => {
    const w = await setup({ lastDay: '2027-01-17' });
    await w.accept(true);
    await w.sweep(at('2027-01-17T23:00'));
    expect(w.offer().driverPhone).toBe(SAVED);
    Object.assign(w.booking(), { tourDate: '2027-01-20', tourEndDate: '2027-01-22' });
    await w.sweep(at('2027-01-18T04:00'));
    expect(w.offer().driverPhone).toBe(SAVED);
    await w.sweep(at('2027-01-23T03:00'));
    expect('driverPhone' in w.offer()).toBe(false);
  });

  it.each([
    ['취소', { status: 'CANCELED' }], ['관리자 취소', { adminStatus: 'cancelled' }], ['환불', { status: 'REFUNDED' }],
    ['다른 기사님이 텔레그램으로 수락', { driver: '이기사' }], ['배차를 풂', { dispatchStatus: '' }], ['날짜를 모름', { tourDate: '' }],
  ])('%s = 한 시간 안에 지우고, 그 전에도 손님께 알리지 않는다', async (_n, patch) => {
    const w = await setup();
    await w.accept(true);
    Object.assign(w.booking(), patch);
    if ('driver' in patch || 'dispatchStatus' in patch) expect(guestDriverPhone(w.booking(), w.offer(), null)).toBe('');
    await w.sweep(NOW + 56 * MIN); // 5분 간격 점검이라 늦어도 한 시간 안에 이때가 온다
    expect(everything(w.db)).not.toContain(SAVED);
  });

  it('한 건을 못 읽어도 다른 번호는 지운다', async () => {
    const w = await setup();
    await w.accept(true);
    Object.assign(w.booking(), { status: 'CANCELED' });
    const bad = { orderID: '', driverPhone: '01099999999', phoneCheckAtMs: 1 };
    w.db.docs.set('driver_offers/BAD', { v: 1, data: bad });
    const real = w.db.runTransaction;
    let first = true;
    w.db.runTransaction = async (fn: any) => { if (first) { first = false; throw new Error('down'); } return real.call(w.db, fn); };
    expect(await w.sweep(NOW + HOUR)).toEqual({ forgotten: 1, failed: 1 });
    expect(await w.sweep(NOW + HOUR)).toEqual({ forgotten: 1, failed: 0 }); // 못 지운 것은 다음 점검이 다시 본다
    expect(everything(w.db)).not.toMatch(/"driverPhone"/);
  });

  it('예약이 없어졌거나 스위치를 꺼도 지운다', async () => {
    const w = await setup();
    await w.accept(true);
    w.db.docs.delete('bookings/ORD-1');
    w.db.docs.get('admin_config/runtime_flags')!.data.guest_day_before_enabled = false;
    await w.sweep(NOW + 2 * HOUR);
    expect(everything(w.db)).not.toContain(SAVED);
  });

  it('기사님을 바꾸면 그 순간 지운다', async () => {
    const w = await setup();
    await w.accept(true);
    expect((await w.make({ drivers: [{ name: '이기사', phone: '010-0000-2222' }], replace: dispatchKey(w.booking()), nowMs: NOW + 2 * MIN })).ok).toBe(true);
    expect(everything(w.db)).not.toContain(SAVED);
    for (const key of ['phoneCheckAtMs', 'registeredKey']) expect(key in w.offer()).toBe(false);
  });
});

it('화면은 저장한다고 답이 온 때만 그 말을 보이고, 보였을 때만 told 를 보낸다', () => {
  const page = driverOfferPage('n');
  expect(page).toContain("if(r.keepsPhone)view.appendChild(el('p','fine keep','수락하시면 이 번호를 배차 기록에 저장하고");
  expect(page).toContain("told:what==='accept'&&!!last.keepsPhone||undefined");
  const cron = readFileSync('api/_crons/dispatch-timeout-sweep.js', 'utf8');
  expect(cron).toContain('await sweepPhones()');
});
