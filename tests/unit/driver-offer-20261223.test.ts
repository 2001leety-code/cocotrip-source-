/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore. */
/**
 * 기사님 배차 링크 (2026-12-23). 지키는 것 여섯 가지:
 *   1) 링크를 여는 것만으로는 아무것도 바뀌지 않는다  2) 여러 명이 동시에 눌러도 한 분만 확정된다
 *   3) 수락 전에는 호텔·이름·연락처·메모가 응답에 없다  4) 수락 뒤에도 수락한 폰에서만 보인다
 *   5) 기사님이 받는 금액은 처음부터 보이고, 손님이 낸 금액은 어떤 응답에도 없다 (금액은 모두 시험용 가짜 숫자)
 *   6) 그 기사님(본인 휴대폰 번호)만 답할 수 있고, 손님이 적은 자유 글은 기사님께 가지 않는다
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { HOTEL_NAME, RETURN, ROUND, vanBooking } from './helpers/concert-van-fixture';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { createDriverOffers, dispatchKey, handleDriverOffer, offerDetails, offerGuestTexts, offerSummary, sweepDriverOffers, tripKey } from '../../api/_shared/driver-offer.js';
// @ts-expect-error — ESM .js
import { shiftedTourEnd } from '../../api/_shared/calendar-date.js';
// @ts-expect-error — ESM .js
import { cleanDriverPayRates, readDriverPayRates, saveDriverPayRates, suggestDriverPay } from '../../api/_shared/driver-pay.js';
// @ts-expect-error — ESM .js
import { demoOffer } from '../../api/_shared/driver-offer-demo.js';
// @ts-expect-error — ESM .js
import { driverOfferPage } from '../../api/_shared/driver-offer-page.js';

const NOW = Date.parse('2027-01-10T03:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;
const DELETE = Symbol('delete');
const FieldValue = { delete: () => DELETE, serverTimestamp: () => 'TS' };
const secret = () => randomBytes(32).toString('base64url');

const BOOKING = {
  status: 'CONFIRMED', productType: 'charter_day', tourDate: '2027-01-15', tourTime: '09:30', paxCount: 4,
  pickupLocation: 'Secret Hotel Myeongdong, 77 Toegye-ro, Jung-gu, Seoul', dropoffLocation: 'Hidden Resort, Pyeongchang',
  bookerName: 'HONG GILDONG', customerPhone: '+82 10-0000-0000', payerEmail: 'guest@example.com', amountKRW: 654321, amountUSD: 451.26, priceUSD: 451.26,
  memo: 'Vehicle: staria | Messenger: KakaoTalk: hong_id | Notes: wheelchair, Room-1203Z, 결제금액 654,321 | Slot: am @ 09:00 (+₩20,000) | Terms agreed: 2027-01-01',
};
const PRIVATE_WORDS = ['Secret Hotel', 'Toegye', 'Hidden Resort', 'HONG', '10-0000', 'hong_id', 'wheelchair', 'Room-1203Z', 'example.com'];
const GUEST_PRICE = ['654321', '654,321', '451.26', '20,000'];
const PAY = 77_000;
// 김기사와 이기사는 뒤 4자리가 같다
const PHONE: Record<string, string> = { 김기사: '010-0000-1111', 이기사: '010-0001-1111', 박기사: '010-0000-3333', 최기사: '010-0000-4444' };

/** 버전이 바뀌면 다시 도는 트랜잭션 — 진짜 Firestore 처럼 동시에 들어온 두 요청이 같은 문서를 읽고 부딪친다. */
function fakeDb(seed: Record<string, any> = {}) {
  const docs = new Map<string, { v: number; data: any }>(Object.entries(seed).map(([k, data]) => [k, { v: 1, data }]));
  let writes = 0;
  const write = (path: string, patch: any, merge: boolean) => {
    const old = docs.get(path);
    const data = { ...(merge && old ? old.data : {}), ...patch };
    for (const key of Object.keys(data)) if (data[key] === DELETE) delete data[key];
    docs.set(path, { v: (old ? old.v : 0) + 1, data });
    writes++;
  };
  const snap = (path: string) => ({ id: path.split('/')[1], exists: docs.has(path), data: () => ({ ...docs.get(path)?.data }), ref: ref(path) });
  const ref = (path: string): any => ({
    path, get: async () => snap(path),
    set: async (data: any) => write(path, data, false),
    update: async (patch: any) => write(path, patch, true),
    delete: async () => { docs.delete(path); writes++; },
  });
  const query = (name: string, tests: ((d: any) => boolean)[] = [], max = Infinity): any => ({
    doc: (id: string) => ref(`${name}/${id}`),
    where: (field: string, op: string, value: any) => query(name, [...tests, (d) => (op === '==' ? d[field] === value : field in d && d[field] <= value)], max),
    limit: (n: number) => query(name, tests, n),
    get: async () => ({ docs: [...docs.keys()].filter((p) => p.startsWith(`${name}/`) && tests.every((t) => t(docs.get(p)!.data))).slice(0, max).map(snap) }),
  });
  return {
    docs, writes: () => writes, collection: (name: string) => query(name),
    async runTransaction(fn: any) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const read = new Map<string, number>();
        const queued: (() => void)[] = [];
        const result = await fn({
          get: async (r: any) => {
            if (!r.path) return r.get(); // 질의
            read.set(r.path, docs.get(r.path)?.v || 0);
            const seen = snap(r.path);
            await new Promise((resolve) => setTimeout(resolve, 1)); // 다른 요청이 끼어들 틈
            return seen;
          },
          set: (r: any, data: any, opt?: any) => queued.push(() => write(r.path, data, !!opt?.merge)),
          update: (r: any, patch: any) => {
            if (Object.values(patch).includes(undefined)) throw new Error('undefined value'); // Firestore 도 거절한다
            queued.push(() => write(r.path, patch, true));
          },
        });
        if ([...read].every(([path, v]) => (docs.get(path)?.v || 0) === v)) { queued.forEach((w) => w()); return result; }
      }
      throw new Error('too much contention');
    },
  };
}

/** 운영자가 손님 글을 모두 확인한 것 */
const okays = (booking: any): string[] => (booking ? offerGuestTexts(booking).map((item: any) => item.key) : []);
const seenAll = (booking: any) => offerDetails(booking, okays(booking));

async function setup(booking: any = BOOKING, names = ['김기사', '이기사', '박기사', '최기사'], payKrw: any = PAY, extra: any = {}) {
  const db = fakeDb(booking ? { 'bookings/ORD-1': booking } : {});
  const made = await createDriverOffers({ db, FieldValue, payKrw, orderID: 'ORD-1', drivers: names.map((name) => ({ name, phone: PHONE[name], vehicle: '스타리아' })), shown: okays(booking), ...(extra.lastDay ? { trip: tripKey(booking) } : {}), ...extra, origin: 'https://x.test', nowMs: NOW });
  const tokens = (made.offers || []).map((o: any) => o.url.split('#t=')[1]);
  const own = (token: string) => PHONE[names[tokens.indexOf(token)]] || PHONE.김기사;
  const raw = (action: string, token: string, device: string, seen = '', nowMs = NOW + MIN, phone = own(token)) => handleDriverOffer({ db, FieldValue, action, token, device, seen, phone, nowMs });
  /** 화면처럼: 수락된 답에는 손님 정보가 없어야 하고, guest 로 한 번 더 물어 채운다 */
  const call = async (...args: Parameters<typeof raw>) => {
    const first = await raw(...args);
    if (first.result.state !== 'accepted' || args[0] === 'guest') return first;
    expect(first.result).toEqual({ state: 'accepted', driverName: expect.any(String) });
    return { ...first, result: (await raw('guest', args[1], args[2], '', args[4])).result };
  };
  const accept = async (token: string, device: string, nowMs = NOW + MIN) => call('accept', token, device, (await call('view', token, device, '', nowMs)).result.seen, nowMs);
  return { db, made, tokens, raw, call, accept, booking: () => db.docs.get('bookings/ORD-1')!.data };
}

describe('링크 만들기', () => {
  it('기사님마다 다른 링크를 만들고 예약 문서에는 마지막 날만 적는다', async () => {
    const w = await setup();
    expect(w.made.ok).toBe(true);
    expect(new Set(w.tokens).size).toBe(4);
    expect(w.booking()).toEqual({ ...BOOKING, tourEndDate: BOOKING.tourDate });
  });

  it('보낼 글과 저장한 기록에 손님 정보와 열쇠가 없다', async () => {
    const w = await setup();
    const stored = JSON.stringify([...w.db.docs].filter(([k]) => k.startsWith('driver_offers/')));
    const message = w.made.offers[0].message;
    expect(message).toContain('2027-01-15 09:30\n서울 명동 → 평창\n받는 금액 77,000원');
    for (const word of PRIVATE_WORDS) { expect(message.replace(w.made.offers[0].url, '')).not.toContain(word); expect(stored).not.toContain(word); }
    for (const token of w.tokens) expect(stored).not.toContain(token);
  });

  it('보내면 안 되는 예약은 거절한다', async () => {
    for (const patch of [{ status: 'CANCELED' }, { status: 'CANCELING' }, { status: 'REFUND_UNKNOWN' }, { status: 'AWAITING_VERIFICATION' }, { adminStatus: 'cancelled' }, { tourDate: '2027-01-01' }, { tourDate: '' }, { productType: 'ai_planner_basic' }]) {
      expect((await setup({ ...BOOKING, ...patch })).made.code).toBe('NOT_DISPATCHABLE');
    }
    expect((await setup({ ...BOOKING, dispatchStatus: 'accepted' })).made.code).toBe('ALREADY_ACCEPTED');
    expect((await setup(null)).made.code).toBe('NOT_FOUND');
    expect((await setup(BOOKING, [])).made.code).toBe('INVALID_DRIVERS');
    expect((await setup(BOOKING, ['김기사', '김기사'])).made.code).toBe('DUPLICATE_DRIVERS');
  });

  it('운영자가 직접 넣어 확정한 예약은 보낼 수 있다', async () => {
    expect((await setup({ ...BOOKING, status: 'pending', createdBy: 'admin', adminStatus: 'confirmed' })).made.ok).toBe(true);
  });
});

describe('수락 전', () => {
  it('여러 번 열어도 아무것도 바뀌지 않는다', async () => {
    const w = await setup();
    const before = w.db.writes();
    for (let i = 0; i < 5; i++) expect((await w.call('view', w.tokens[0], secret())).result.state).toBe('open');
    expect(w.db.writes()).toBe(before);
  });

  it('날짜·시간·인원·지역과 기사님 금액만 보인다', async () => {
    const w = await setup();
    const { result } = await w.call('view', w.tokens[0], secret());
    expect(result.summary).toEqual({ date: '2027-01-15', lastDay: '', time: '09:30', afterShow: false, ask: [], pax: 4, from: '서울 명동', to: '평창' });
    expect(Object.keys(result).sort()).toEqual(['driverName', 'msLeft', 'payKrw', 'seen', 'state', 'summary']);
    expect(result.payKrw).toBe(PAY);
    for (const word of [...PRIVATE_WORDS, ...GUEST_PRICE]) expect(JSON.stringify(result)).not.toContain(word);
  });

  it('지역을 못 찾으면 적힌 글을 내보내지 않고 비운다', async () => {
    const w = await setup({ ...BOOKING, pickupLocation: 'Mystery Lodge 5F' });
    const { result } = await w.call('view', w.tokens[0], secret());
    expect(result.summary.from).toBe('');
    expect(JSON.stringify(result)).not.toContain('Mystery');
  });
});

/** 기사님께는 손님이 적은 글의 숫자가 나가지 않는다(driver-guest-text.js) */

describe('수락', () => {
  it('네 분이 동시에 눌러도 한 분만 확정된다', async () => {
    for (let round = 0; round < 10; round++) {
      const w = await setup();
      const devices = w.tokens.map(secret);
      // 네 분 모두 자기 화면을 보고 누른 정상 요청이다(확인값은 링크마다 다르다)
      const seen = await Promise.all(w.tokens.map(async (t: string, i: number) => (await w.call('view', t, devices[i])).result.seen));
      const answers = await Promise.all(w.tokens.map((t: string, i: number) => w.call('accept', t, devices[i], seen[i])));
      const winners = answers.filter((a) => a.changed === 'accepted');
      expect(winners.length).toBe(1);
      expect(answers.filter((a) => a.result.state === 'taken').length).toBe(3);
      expect(w.booking().driver).toBe(winners[0].offer.driverName);
      for (const loser of answers.filter((a) => a.changed === '')) for (const word of PRIVATE_WORDS) expect(JSON.stringify(loser.result)).not.toContain(word);
    }
  });

  it('정해진 기사님이 못 가게 되면 운영자가 풀고 다른 기사님께 보낼 수 있다', async () => {
    const w = await setup();
    const phone = secret();
    await w.accept(w.tokens[0], phone);
    const send = (extra: any) => createDriverOffers({ db: w.db, FieldValue, payKrw: 88_000, orderID: 'ORD-1', drivers: [{ name: '이기사', phone: PHONE.이기사 }], origin: 'https://x.test', nowMs: NOW + MIN, ...extra });
    expect((await send({})).code).toBe('ALREADY_ACCEPTED');
    const replace = dispatchKey(w.booking());
    const again = await send({ replace });
    expect([w.booking().driver, 'dispatchStatus' in w.booking()]).toEqual(['', false]);
    expect((await w.call('view', w.tokens[0], phone)).result).toEqual({ state: 'reassigned' }); // 앞 기사님은 손님 정보를 더 못 본다
    const token = again.offers[0].url.split('#t=')[1];
    const mine = secret();
    const { seen } = (await w.call('view', token, mine)).result;
    expect((await w.call('accept', token, mine, seen, NOW + 2 * MIN, PHONE.이기사)).result.state).toBe('accepted');
    // 같은 요청이 다시 와도(두 번 누름, 통신 재시도) 새로 확정된 기사님은 그대로다
    for (const old of [replace, 'x', true]) expect((await send({ replace: old })).code).toBe('DISPATCH_CHANGED');
    expect(w.booking().driver).toBe('이기사');
    const paid = [...w.db.docs].filter(([k]) => k.startsWith('driver_pay_records/')).map(([, d]) => [d.data.driverName, d.data.payKrw, d.data.releasedAtMs || 0]);
    expect(paid).toEqual([['김기사', PAY, NOW + MIN], ['이기사', 88_000, 0]]);
  });

  it('배차를 풀면 앞 차수에 보낸 링크와 텔레그램 요청이 모두 닫힌다', async () => {
    const w = await setup(BOOKING, ['이기사', '최기사']);
    const late = secret();
    const { seen } = (await w.call('view', w.tokens[0], late)).result;
    // 김기사가 텔레그램으로 먼저 수락. 이기사 링크 기록은 아직 sent 다
    w.db.docs.set('bookings/ORD-1', { v: 9, data: { ...BOOKING, dispatchStatus: 'accepted', driver: '김기사', dispatchedDriverId: 111, acceptedAt: { toMillis: () => NOW } } });
    w.db.docs.set('dispatch_messages/ORD-1_111', { v: 1, data: { orderID: 'ORD-1', status: 'accepted', telegramMessageId: 7, extraMessageIds: [8] } });
    w.db.docs.set('dispatch_messages/ORD-1_222', { v: 1, data: { orderID: 'ORD-1', status: 'sent' } });
    const again = await createDriverOffers({ db: w.db, FieldValue, payKrw: 88_000, orderID: 'ORD-1', drivers: [{ name: '박기사', phone: PHONE.박기사 }], replace: dispatchKey(w.booking()), origin: 'https://x.test', nowMs: NOW + MIN });
    expect(again.ok).toBe(true);
    const answer = await w.call('accept', w.tokens[0], late, seen, NOW + 2 * MIN);
    expect([answer.result, answer.changed]).toEqual([{ state: 'taken' }, '']);
    // 수락했던 기사 글의 손님 정보도 dispatch-sweep 이 지운다(dispatch-wipe-20261223.test.ts)
    expect(['ORD-1_111', 'ORD-1_222'].map((id) => w.db.docs.get(`dispatch_messages/${id}`)!.data)).toEqual([
      { orderID: 'ORD-1', telegramMessageId: 7, status: 'expired', closedReason: 'REPLACED', extraMessageIds: [], wipePending: true, wipeIds: [7, 8], wipeSinceMs: NOW + MIN },
      { orderID: 'ORD-1', status: 'expired', closedReason: 'REPLACED', extraMessageIds: [] },
    ]);
    // 기록이 어떤 까닭으로 sent 로 남아 있어도 앞 차수의 링크는 수락되지 않는다
    for (const [path, doc] of w.db.docs) if (path.startsWith('driver_offers/') && doc.data.driverName === '최기사') doc.data.status = 'sent';
    expect((await w.call('view', w.tokens[1], secret(), '', NOW + 2 * MIN)).result).toEqual({ state: 'taken' });
    expect((await w.call('view', again.offers[0].url.split('#t=')[1], secret(), '', NOW + 2 * MIN)).result.state).toBe('open');
  });

  it('텔레그램으로 먼저 수락한 예약은 링크로 덮지 못한다', async () => {
    const w = await setup();
    const { seen } = (await w.call('view', w.tokens[0], secret())).result;
    w.db.docs.set('bookings/ORD-1', { v: 9, data: { ...BOOKING, dispatchStatus: 'accepted', driver: '텔레그램기사', dispatchedDriverId: 111 } });
    const answer = await w.call('accept', w.tokens[0], secret(), seen);
    expect(answer.result).toEqual({ state: 'taken' });
    expect(w.booking().driver).toBe('텔레그램기사');
  });

  it('수락하면 전부 보이고, 텔레그램 길이 보는 칸도 채워진다', async () => {
    const w = await setup({ ...BOOKING, driverChatId: 999, driverName: '앞기사' });
    const { result, changed } = await w.accept(w.tokens[0], secret());
    expect(changed).toBe('accepted');
    expect(result.details).toEqual({
      product: '전용 차량 차터', missing: [], van: false, guest: 'HONG GILDONG', phone: '+82 10-0000-0000', tel: '+821000000000', messenger: 'KakaoTalk: hong_id',
      pickup: BOOKING.pickupLocation, dropoff: BOOKING.dropoffLocation, flight: '', notes: ['차: 스타리아', '손님 요청이나 메모가 있어요. 내용은 운영자에게 확인해 주세요.'],
    });
    expect(w.booking().dispatchStatus).toBe('accepted');
    expect(w.booking().driverName).toBe('김기사');
    expect('driverChatId' in w.booking()).toBe(false); // 앞 기사에게 글이 가지 않는다
  });

  it('가는 곳 안내는 수락한 폰이 손님 정보를 물은 답에만 있고, 투어로 정해진 곳을 우리 표의 글자로만 보인다', async () => {
    const memo = 'Tour: Seoul City Full-Day Tour | Notes: 나만아는식당 room 1203 | Stops: 남이섬 [춘천]';
    const w = await setup({ ...BOOKING, productType: 'tour_seoul_city', memo });
    const phone = secret();
    const open = (await w.raw('view', w.tokens[0], phone)).result;
    const accepted = (await w.raw('accept', w.tokens[0], phone, open.seen)).result;
    expect([open.state, accepted.state]).toEqual(['open', 'accepted']);
    const again = (await w.raw('view', w.tokens[0], phone)).result;
    const otherPhone = (await w.raw('guest', w.tokens[0], secret())).result;
    for (const result of [open, accepted, again, otherPhone]) expect(result).not.toHaveProperty('stops');
    const { stops } = (await w.call('guest', w.tokens[0], phone)).result;
    expect(stops.map((stop: any) => stop.name)).toContain('경복궁');
    expect(stops.map((stop: any) => stop.name)).not.toContain('남이섬');
    expect(stops.every((stop: any) => stop.lines.length && stop.lines.every(([head, says]: string[]) => head && says))).toBe(true);
    for (const word of [...PRIVATE_WORDS, '나만아는식당', String(PAY)]) expect(JSON.stringify(stops)).not.toContain(word);
  });

  it('투어가 아니면 가는 곳 안내가 비어 있다', async () => {
    const w = await setup();
    const phone = secret();
    await w.accept(w.tokens[0], phone);
    expect((await w.call('guest', w.tokens[0], phone)).result.stops).toEqual([]);
  });

  it('응답이 끊겨 다시 눌러도 같은 폰이면 그대로 확정 화면이다', async () => {
    const w = await setup();
    const phone = secret();
    await w.accept(w.tokens[0], phone);
    const before = w.db.writes();
    const again = await w.call('accept', w.tokens[0], phone, 'old');
    expect(again.changed).toBe('');
    expect(again.result.state).toBe('accepted');
    expect(w.db.writes()).toBe(before);
  });

  it('링크가 다른 사람에게 넘어가도 손님 정보는 수락한 폰에서만 보인다', async () => {
    const w = await setup();
    await w.accept(w.tokens[0], secret());
    for (const device of [secret(), '', undefined]) expect((await w.call('view', w.tokens[0], device as any)).result).toEqual({ state: 'other_device' });
  });

  it('보는 사이 날짜가 바뀌면 옛 내용으로 수락되지 않는다', async () => {
    const w = await setup();
    const phone = secret();
    const { seen } = (await w.call('view', w.tokens[0], phone)).result;
    w.db.docs.set('bookings/ORD-1', { v: 2, data: { ...BOOKING, tourDate: '2027-01-16', tourEndDate: '2027-01-16' } });
    const answer = await w.call('accept', w.tokens[0], phone, seen);
    expect(answer.changed).toBe('');
    expect(answer.result.notice).toBe('changed');
    expect(answer.result.summary.date).toBe('2027-01-16');
    expect(w.booking().dispatchStatus).toBe(undefined);
  });

  it('폰을 알아볼 열쇠가 없으면 수락하지 않는다', async () => {
    const w = await setup();
    const { seen } = (await w.call('view', w.tokens[0], '')).result;
    expect((await w.call('accept', w.tokens[0], '', seen)).result.notice).toBe('device');
    expect(w.booking().dispatchStatus).toBe(undefined);
  });

  it('수락 뒤에 바뀐 것: 날짜 변경은 알리고, 취소·다른 기사·운행 끝은 손님 정보를 닫는다', async () => {
    const w = await setup();
    const phone = secret();
    await w.accept(w.tokens[0], phone);
    const accepted = { ...w.booking() };
    const view = async (patch: any, nowMs = NOW + 2 * MIN) => {
      w.db.docs.set('bookings/ORD-1', { v: 50, data: { ...accepted, ...patch } });
      return (await w.call('view', w.tokens[0], phone, '', nowMs)).result;
    };
    expect((await view({})).changedAfter).toBe(false);
    expect((await view({ tourDate: '2027-01-17' })).changedAfter).toBe(true);
    expect(await view({ status: 'CANCELED' })).toEqual({ state: 'cancelled' });
    // 일부만 환불하고 그대로 가는 예약에 '취소됐다'고 하지 않는다
    expect(await view({ status: 'PARTIALLY_REFUNDED' })).toEqual({ state: 'check' });
    expect(await view({ driver: '다른기사' })).toEqual({ state: 'reassigned' });
    const late = await view({}, NOW + 10 * DAY);
    expect([late.state, late.closesInMs > 0, late.closesInMs < 3 * DAY]).toEqual(['accepted', true, true]); // 화면도 이 기한을 지킨다
    expect(await view({}, NOW + 13 * DAY)).toEqual({ state: 'ended' });
    // 메모에 적힌 날짜는 열람 기한을 늘리지 못한다
    expect(await view({ memo: 'Last day: 2027-02-28' }, NOW + 13 * DAY)).toEqual({ state: 'ended' });
  });
});

describe('기사님이 받는 금액', () => {
  it('금액이 비었거나 이상하면 링크를 만들지 않는다', async () => {
    for (const pay of [undefined, null, 0, 8_000, -80_000, 80_000.5, '80000', NaN, 80_000_000]) {
      const w = await setup(BOOKING, ['김기사'], pay === undefined ? null : pay);
      expect(w.made.code).toBe('PAY_REQUIRED');
      expect([...w.db.docs.keys()]).toEqual(['bookings/ORD-1']);
    }
  });

  it('보낼 글, 수락 전, 수락 뒤에 같은 금액이 보이고 손님이 낸 금액은 없다', async () => {
    const w = await setup();
    const phone = secret();
    expect(w.made.offers[0].message).toContain('받는 금액 77,000원 (기름값·통행료 포함)');
    const before = (await w.call('view', w.tokens[0], phone)).result;
    const after = (await w.accept(w.tokens[0], phone)).result;
    expect([before.payKrw, after.payKrw]).toEqual([PAY, PAY]);
    const lost = (await w.call('view', w.tokens[1], secret())).result;
    for (const price of GUEST_PRICE) for (const seen of [w.made, before, after, lost]) expect(JSON.stringify(seen)).not.toContain(price);
  });

  it('수락한 금액은 따로 남고, 손님이 읽을 수 있는 예약 문서에는 적지 않는다', async () => {
    const w = await setup();
    await w.accept(w.tokens[0], secret());
    const records = [...w.db.docs].filter(([k]) => k.startsWith('driver_pay_records/')).map(([, d]) => d.data);
    expect(records).toEqual([{ orderID: 'ORD-1', driverName: '김기사', tourDate: '2027-01-15', payKrw: PAY, acceptedAtMs: NOW + MIN }]);
    expect(JSON.stringify(w.booking())).not.toContain(String(PAY));
    await sweepDriverOffers({ db: w.db, FieldValue, nowMs: NOW + 30 * DAY, onNobody: async () => {} });
    expect([...w.db.docs.keys()].filter((k) => k.startsWith('driver_offers/')).length).toBe(0);
    expect([...w.db.docs.keys()].filter((k) => k.startsWith('driver_pay_records/')).length).toBe(1);
  });

  it('금액을 고쳐 다시 보내면 그 기사님의 옛 링크로는 수락되지 않는다', async () => {
    const w = await setup();
    const phone = secret();
    const { seen } = (await w.call('view', w.tokens[0], phone)).result;
    const again = await createDriverOffers({ db: w.db, FieldValue, payKrw: 88_000, orderID: 'ORD-1', drivers: [{ name: '김기사', phone: PHONE.김기사 }], origin: 'https://x.test', nowMs: NOW + MIN });
    expect((await w.call('accept', w.tokens[0], phone, seen)).result).toEqual({ state: 'replaced' });
    expect((await w.call('view', w.tokens[1], phone)).result.payKrw).toBe(PAY); // 다른 기사님 링크는 그대로
    expect((await w.call('view', again.offers[0].url.split('#t=')[1], phone)).result.payKrw).toBe(88_000);
  });

  it('금액표: 인천공항에서 가는 편도이고 표에 있는 지역일 때만 채운다', () => {
    const { rates } = cleanDriverPayRates([{ area: '명동', krw: 11_000 }, { area: '서울 잠실', krw: 12_000 }]);
    expect(rates).toEqual([{ area: '서울 명동', krw: 11_000 }, { area: '서울 잠실', krw: 12_000 }]);
    const ride = { productType: 'airport_seoul_central', pickupLocation: 'ICN', dropoffLocation: 'Fake Hotel, Myeongdong, Seoul' };
    expect(suggestDriverPay(rates, ride)).toBe(11_000);
    expect(suggestDriverPay(rates, { ...ride, pickupLocation: 'Incheon Airport Terminal 2', dropoffLocation: '가짜호텔, 서울 송파구 잠실동' })).toBe(12_000);
    for (const patch of [
      { dropoffLocation: 'Fake Hotel, Hongdae, Seoul' }, { dropoffLocation: 'Mystery Lodge' }, { dropoffLocation: '' }, // 표에 없거나 모르는 곳
      { pickupLocation: 'GMP' }, { pickupLocation: ride.dropoffLocation, dropoffLocation: 'ICN' }, // 다른 공항, 공항으로 가는 길
      { productType: 'charter_seoul_city' }, { productType: 'combo_airport_seoul' }, { productType: '' }, // 종일·묶음·모르는 상품
    ]) expect(suggestDriverPay(rates, { ...ride, ...patch })).toBe(null);
    expect(suggestDriverPay([], ride)).toBe(null);
  });

  it('금액표는 틀린 줄이 하나라도 있으면 저장하지 않는다', async () => {
    const db = fakeDb();
    expect(await readDriverPayRates(db)).toEqual([]);
    expect((await saveDriverPayRates(db, [{ area: '명동', krw: 11_000 }], NOW)).ok).toBe(true);
    for (const [bad, code] of [[[{ area: '명동', krw: 1100 }], 'INVALID_RATE'], [[{ area: '없는동네', krw: 11_000 }], 'INVALID_RATE'], [[{ area: '명동', krw: 11_000 }, { area: 'Myeongdong', krw: 12_000 }], 'DUPLICATE_RATE'], ['x', 'INVALID_RATES']] as any[]) {
      expect((await saveDriverPayRates(db, bad, NOW)).code).toBe(code);
    }
    expect(await readDriverPayRates(db)).toEqual([{ area: '서울 명동', krw: 11_000 }]);
  });

});

describe('그 기사님만 답할 수 있다', () => {
  it('뒤 4자리가 같은 이기사가 김기사 링크를 열어도 수락도 거절도 못 하고 손님 정보를 못 본다', async () => {
    const w = await setup();
    const phone = secret();
    const { seen } = (await w.call('view', w.tokens[0], phone)).result;
    for (const action of ['accept', 'reject']) {
      const { result, changed } = await w.call(action, w.tokens[0], phone, seen, NOW + MIN, PHONE.이기사);
      expect([result.state, result.notice, changed]).toEqual(['open', 'wrong_phone', '']);
      for (const word of PRIVATE_WORDS) expect(JSON.stringify(result)).not.toContain(word);
    }
    expect(w.booking()).toEqual({ ...BOOKING, tourEndDate: BOOKING.tourDate });
    expect((await w.accept(w.tokens[0], secret())).result.state).toBe('accepted'); // 본인은 그 뒤에도 수락할 수 있다
  });

  it('번호를 안 적으면 묻기만 하고, 다섯 번 틀리면 잠근다', async () => {
    const w = await setup(BOOKING, ['김기사']);
    const phone = secret();
    const { seen } = (await w.call('view', w.tokens[0], phone)).result;
    const guess = (number: any) => w.call('accept', w.tokens[0], phone, seen, NOW + MIN, number);
    for (const number of ['', '1111', 'abcd', '02-000-0000', null]) expect((await guess(number)).result.notice).toBe('phone');
    for (let i = 0; i < 4; i++) expect((await guess('010-9999-9999')).result.notice).toBe('wrong_phone');
    const last = await guess('010-9999-9999');
    expect([last.result, last.changed, last.nobody]).toEqual([{ state: 'locked' }, 'locked', true]);
    expect((await guess(PHONE.김기사)).result).toEqual({ state: 'locked' });
  });

  it('번호를 그대로 저장하지 않고, 번호 없는 기사님께는 링크를 만들지 않는다', async () => {
    const w = await setup();
    for (const number of ['010-0000-1111', '01000001111']) expect(JSON.stringify([...w.db.docs])).not.toContain(number);
    expect(w.db.docs.get([...w.db.docs.keys()].find((k) => k.startsWith('driver_offers/'))!)!.data.phoneHash.length).toBe(64);
    const send = (...drivers: any[]) => createDriverOffers({ db: w.db, FieldValue, payKrw: PAY, orderID: 'ORD-1', drivers, origin: 'https://x.test', nowMs: NOW });
    expect((await send({ name: '김기사' })).code).toBe('DRIVER_PHONE_REQUIRED');
    expect((await send({ name: '김기사', phone: '1111' })).code).toBe('DRIVER_PHONE_REQUIRED');
    expect((await send({ name: '김기사', phone: PHONE.김기사 }, { name: '이기사', phone: '+82 10-0000-1111' })).code).toBe('DUPLICATE_PHONES');
  });

  it('번호를 어떤 꼴로 적어도 같은 번호면 맞다', async () => {
    for (const number of ['01000001111', '010 0000 1111', '+82 10-0000-1111', '82 010-0000-1111']) {
      const w = await setup(BOOKING, ['김기사']);
      const phone = secret();
      const { seen } = (await w.call('view', w.tokens[0], phone)).result;
      expect((await w.call('accept', w.tokens[0], phone, seen, NOW + MIN, number)).result.state).toBe('accepted');
    }
  });
});

describe('기사님께 가는 운행 정보', () => {
  const NOTE = '손님 요청이나 메모가 있어요. 내용은 운영자에게 확인해 주세요.';
  const details = (patch: any) => seenAll({ ...BOOKING, ...patch });
  /** 운영자가 하나도 확인하지 않은 채 */
  const blind = (patch: any) => offerDetails({ ...BOOKING, ...patch });

  it('자유 글은 어떤 꼴이어도 나가지 않고, 있다는 것만 알린다', () => {
    for (const memo of ['결제금액 654,321', 'Notes: 결제금액 654,321', 'Notes: paid 654321, call my wife', 'Messenger: paid 654321 | Notes: x', '654,321 받음', 'Vehicle: 654321']) {
      const seen = JSON.stringify(blind({ memo }));
      expect(seen).not.toContain('654');
      expect(seen).not.toContain('wife');
    }
    expect(details({ memo: '결제금액 654,321' }).notes).toEqual([NOTE]);
    expect(details({ memo: 'Tour: x | 4 pax | EN driver | Phone: 1 | Add-ons: none | Hanbok: 0 pax | Notes: ' }).notes).toEqual(['손님 언어: 영어']);
  });

  it('편명 칸에 적힌 결제금액은 편명으로 나가지 않고, 진짜 편명은 나간다', () => {
    const flight = (flightNumber: string) => details({ memo: '', airport: { flightNumber } });
    for (const money of ['654321', '6543', 'USD 451', 'KRW6543', 'THB 1200', 'AED 451', 'USD451.26', 'W6543']) {
      expect(flight(money).flight).toBe('');
      expect(flight(money).notes).toEqual([NOTE]);
    }
    for (const code of ['KE123', 'ke 85', '7C 1102', '5J188', 'OZ521', 'KAL 85', 'D7506', 'NH867', 'CA 123', 'EK322', 'TW 9101A']) expect(flight(code).flight).toBe(code.toUpperCase());
  });

  it('손님이 적은 글은 운영자가 확인한 것만 나간다. 확인하지 않으면 무엇을 어떻게 적었어도 한 글자도 안 나간다', () => {
    const written = ['USD451.26', '₩654,321', '65만원', '오천원짜리', '구십이불이래요', '+49 1512 3456 92', '010-1234-5678 92', 'ninety-two', '九十二美元', 'zorro'];
    for (const word of written) {
      const everywhere = {
        memo: `Name: ${word} | Messenger: LINE: ${word} | Pickup address: Fake Hotel ${word} | Drop-off address: ${word} | Flight: ${word} | Terminal: ${word} | Phone: ${word}`,
        bookerName: word, customerPhone: word, pickupLocation: `Fake Hotel (${word})`, dropoffLocation: `Fake Resort ${word}`, hotelAddress: `Fake ${word}`,
        flightNumber: word, terminal: word, airport: { flightNumber: word, terminal: word }, options: [word], dispatchMemo: word,
      };
      for (const productType of ['airport_transfer', 'charter_day', 'charter_transfer', 'multi_day']) {
        const seen = JSON.stringify([blind({ ...everywhere, productType }), offerSummary({ ...BOOKING, ...everywhere, productType })]);
        expect([word, productType, seen.includes(word), seen.includes('Fake')]).toEqual([word, productType, false, false]);
      }
    }
    // 가린 칸은 말없이 비지 않고, 장소는 지역 이름이 남는다
    const d = blind({ memo: 'Messenger: LINE: hong.id | Vehicle: staria', hotelAddress: 'Fake Stay' });
    expect(d).toMatchObject({ guest: '', phone: '', tel: '', messenger: 'LINE', pickup: '서울 명동', dropoff: '평창', missing: [] });
    expect(d.notes).toEqual(['차: 스타리아', '손님 이름, 손님 전화번호, 메신저, 타는 곳, 내리는 곳, 숙소: 자세한 내용은 운영자에게 확인해 주세요.']);
  });

  it('고른 칸만 적힌 그대로 나가고, 그 뒤에 손님이 바꾼 글은 저절로 가려진다', async () => {
    const texts = offerGuestTexts({ ...BOOKING, customerPhone: '+1 202 555 0100 / 92 USD' });
    expect(texts.map((item: any) => [item.field, item.price])).toEqual([['guest', false], ['phone', true], ['messenger', false], ['pickup', false], ['dropoff', false]]);
    const pick = (field: string) => offerGuestTexts(BOOKING).find((item: any) => item.field === field).key;
    const w = await setup(BOOKING, ['김기사'], PAY, { shown: [pick('pickup'), pick('phone'), 'x', 7] });
    const phone = secret();
    const d = (await w.accept(w.tokens[0], phone)).result.details;
    expect([d.pickup, d.phone, d.tel, d.guest, d.dropoff]).toEqual([BOOKING.pickupLocation, BOOKING.customerPhone, '+821000000000', '', '평창']);
    expect(JSON.stringify([...w.db.docs].filter(([path]) => path.startsWith('driver_offers/')))).not.toMatch(/Secret Hotel|0000-0000/);
    w.db.docs.set('bookings/ORD-1', { v: 50, data: { ...w.booking(), pickupLocation: 'Fake Hotel Myeongdong 92 USD' } });
    const after = (await w.call('view', w.tokens[0], phone)).result;
    expect([after.changedAfter, after.details.pickup, after.details.phone]).toEqual([true, '서울 명동', BOOKING.customerPhone]);
  });

  it('운행에 필요한 것은 정해진 꼴로 보인다', () => {
    const d = details({
      memo: 'Phone: +82 10-0000-0000 | Messenger: LINE: hong.id | Drop-off address: Fake Hotel, 1 Fake-ro, Seoul | Add-ons: child_seat, airport_picket | Hanbok: 2 pax | Flight arrives: 14:05 | Luggage: M2',
      customerPhone: '', dropoffLocation: 'seoul-central', airport: { terminal: 'T1', flightNumber: 'ke123', luggage: { medium: 2 } },
    });
    expect([d.phone, d.messenger, d.flight]).toEqual(['+82 10-0000-0000', 'LINE: hong.id', '1터미널 · KE123 · 짐 2개']);
    expect(d.dropoff).toContain('Fake Hotel, 1 Fake-ro, Seoul'); // 차터 바로 결제는 호텔이 메모에만 있다
    expect(d.notes).toEqual(['추가: 카시트, 이름 팻말', '한복: 2명', '비행기 도착: 14:05']);
    expect(details({ memo: '', airport: { terminal: '결제 654', flightNumber: '654,321' } }).flight).toBe('');
  });

  it('투어와 장바구니 차터는 장소 칸이 비어도 가는 지역이 보인다', () => {
    const trip = (productType: string, memo: string) => offerSummary({ ...BOOKING, productType, memo, dropoffLocation: '' }).to;
    expect(trip('charter_dmz', 'Tour: DMZ & Paju Day Tour | 3 pax | EN driver')).toBe('파주 DMZ');
    expect(trip('charter_seoul_suburb', 'Tour: Danyang Nature Day Tour | 3 pax | EN driver')).toBe('단양');
    expect(trip('charter_gyeongju', 'Tour: Gyeongju History Day Tour | 3 pax | EN driver')).toBe('경주');
    expect(trip('charter_gangwon', 'Charter: seoul-central → GANGNEUNG | 3 pax')).toBe('강릉');
    expect(trip('charter_gangwon', 'Charter: seoul-central → 결제 654,321 | 3 pax')).toBe('강원');
    expect(trip('airport_transfer', '')).toBe(''); // 공항 이동은 추측하지 않는다
    expect(details({ product: '결제금액 654,321 상품' }).product).toBe('');
    expect(details({ productType: 'charter_dmz', memo: 'Tour: DMZ & Paju Day Tour | 3 pax | EN driver' }).product).toBe('DMZ 파주 투어 (1일)');
  });

  it('텔레그램 빠른 예약의 터미널·편명·짐·숙소·옵션이 보인다', () => {
    const quick = { productType: 'airport_transfer', pickupLocation: '인천공항', dropoffLocation: '명동', terminal: 'T2', flightNumber: 'KE123', luggageLarge: 2, hotelAddress: '가짜호텔, 서울 중구 가짜로 30', options: ['childseat', 'picket'], memo: null };
    const d = details(quick);
    expect([d.flight, d.dropoff, d.notes]).toEqual(['2터미널 · KE123 · 짐 2개', '명동', ['숙소: 가짜호텔, 서울 중구 가짜로 30', '준비: 카시트, 이름 팻말']]);
    expect(details({ ...quick, flightNumber: 'Korean Air 123' }).notes).toContain(NOTE); // 못 읽은 편명은 말없이 버리지 않는다
  });

  it('숙소가 어느 쪽 주소인지 추측하지 않고 따로 적는다', () => {
    const rides = [['day_tour', '명동', '남이섬'], ['airport_transfer', '서울 강서구 공항대로', '강남'], ['airport_transfer', '인천공항 네스트호텔', '명동'], ['airport_transfer', '대구공항', '대구 시내']];
    for (const [productType, pickupLocation, dropoffLocation] of rides) {
      const d = details({ productType, pickupLocation, dropoffLocation, hotelAddress: '가짜호텔', memo: null });
      expect([d.pickup, d.dropoff, d.notes]).toEqual([pickupLocation, dropoffLocation, ['숙소: 가짜호텔']]);
    }
    const missing = (pickupLocation: string) => details({ productType: 'airport_transfer', pickupLocation }).missing;
    for (const road of ['서울 강서구 공항대로 247', '서울 강서구 공항동 12', '인천공항 네스트호텔', '김포 공항로 25']) expect(missing(road)).not.toContain('편명');
    for (const airport of ['ICN', 'TAE', '대구공항', '청주국제공항 국내선', '인천공항 동편 3번 출구', 'Incheon Airport T1']) expect(missing(airport)).toContain('편명');
  });

  it('손님이 예약을 고쳐 메모가 바뀌어도 처음 정보로 읽고, 고친 글은 요청이 있다고만 알린다', () => {
    const memo = 'Inline booking from plan p1 — x | Time: 14:30 | Phone: 010-1234-5678 | Messenger: LINE: fakeguest | Terminal: T2';
    const plan = { productType: 'airport_seoul_central', pickupLocation: 'Seoul City Center (Myeongdong)', dropoffLocation: '', customerPhone: '', airport: { terminal: 'T1', flightNumber: 'KE123' } };
    const edited = { ...plan, memo: '비행기를 바꿨어요', modifications: [{ changes: { airport: {} } }, { changes: { memo: { from: memo, to: 'a' } } }, { changes: { memo: { from: 'a', to: '비행기를 바꿨어요' } } }] };
    const d = details(edited);
    expect([d.pickup, d.flight, d.phone, d.messenger]).toEqual(['인천국제공항', '1터미널 · KE123', '010-1234-5678', 'LINE: fakeguest']);
    expect(d.notes).toContain(NOTE);
    expect(JSON.stringify(d)).not.toContain('바꿨어요');
    const tour = { ...BOOKING, productType: 'charter_seoul_suburb', dropoffLocation: '', memo: '늦어요', modifications: [{ changes: { memo: { from: 'Tour: Danyang Nature Day Tour | 2 pax | EN driver', to: '늦어요' } } }] };
    expect(offerSummary(tour).to).toBe('단양');
    // 김해 픽업 상품은 고침 창에서 T1 을 골라도 인천이 되지 않는다
    expect(details({ ...plan, productType: 'airport_busan_metro', memo }).pickup).toBe('김해국제공항');
  });

  it('전화 걸기 단추는 번호만 적혀 있을 때만 나온다', () => {
    const tel = (customerPhone: string) => details({ customerPhone }).tel;
    expect(['010-1234-5678', '+82 10-1234-5678', '+44 (0)20 7946 0958', '+49 1512 3456789'].map(tel)).toEqual(['01012345678', '+821012345678', '+442079460958', '+4915123456789']);
    for (const typed of ['010-1234-5678 2명', '+1 202 555 0100 / 92 USD', '010-0000-0000 (카톡)', '12만원', '92']) expect(tel(typed)).toBe('');
    expect(details({ customerPhone: '010-1234-5678 2명' }).phone).toBe('010-1234-5678 2명');
    expect(details({ pickupLocation: 'Myeongdong' }).missing).toContain('타는 곳 주소');
  });

  it('플랜 화면의 공항 픽업은 공항에서 타서 적힌 지역에 내리는 것으로 보인다', () => {
    const plan = { ...BOOKING, productType: 'airport_seoul_central', pickupLocation: 'Seoul City Center (Myeongdong)', dropoffLocation: '', memo: 'Inline booking from plan p1 — x | Time: 14:30 | Terminal: T2 | Flight: KE123', airport: { terminal: 'T2', flightNumber: 'KE123' } };
    expect([offerSummary(plan).from, offerSummary(plan).to]).toEqual(['인천국제공항', '서울 명동']);
    const d = seenAll(plan);
    expect([d.pickup, d.dropoff, d.flight, d.notes, d.missing]).toEqual(['인천국제공항', 'Seoul City Center (Myeongdong)', '2터미널 · KE123', [], ['내리는 곳 주소']]);
    expect(offerSummary({ ...plan, airport: null, memo: 'Inline booking from plan p1 — x' }).from).toBe(''); // 공항을 모르면 묻게 한다
  });

  it('터미널과 전화는 흔한 꼴을 읽고, 없으면 무엇이 없는지 알린다', () => {
    const ride = { productType: 'airport_transfer', pickupLocation: '인천공항', dropoffLocation: '명동', memo: null, flightNumber: 'KE123' };
    for (const terminal of ['T2', '2', '2터미널', '제2터미널', '제2 여객터미널', 'Terminal 2']) expect(details({ ...ride, terminal }).flight).toBe('2터미널 · KE123');
    expect(details({ ...ride, pickupLocation: '김포공항', terminal: 'GMP_DOM' }).flight).toBe('국내선 · KE123');
    expect(details({ ...ride, terminal: 'T1', customerPhone: '010-0000-0000 (카톡)' }).phone).toBe('010-0000-0000 (카톡)');
    expect(details({ ...ride, terminal: 'T1', customerPhone: '+1 202.555.0100' }).phone).toBe('+1 202.555.0100');
    expect(details({ ...ride, flightNumber: '', customerPhone: '', bookerName: '' }).missing).toEqual(['손님 이름', '손님 전화번호', '내리는 곳 주소', '터미널', '편명']);
    expect(details({ ...ride, flightNumber: '', terminal: '', memo: 'Terminal: T1 | Flight: KE123' }).flight).toBe('1터미널 · KE123');
  });

  it('손님 요청 글이나 이동을 적은 상품 이름에서 가는 곳을 추측하지 않는다', () => {
    const to = (patch: any) => offerSummary({ ...BOOKING, dropoffLocation: '', ...patch }).to;
    expect(to({ productType: 'airport_seoul_central', memo: 'Charter: ICN → seoul-central | 3 pax | Notes: After this we go Seoul → Busan by KTX' })).toContain('서울');
    expect(to({ productType: 'charter_dmz', memo: 'Charter: Hotel → DMZ | Notes: DMZ → Suwon' })).toContain('DMZ');
    for (const productType of ['서울 → 인천공항 샌딩', '부산 → 서울 이동', '서울 공항 픽업', '서울 출발 강릉 당일 투어', '서울-속초 당일투어', '서울에서 전주 한옥마을']) expect(to({ productType, memo: '' })).toBe('');
  });

  it('왕복 여부와 콤보의 공항 픽업은 예약에 안 남아 수락 전부터 물어보게 한다', () => {
    const ask = (productType: string) => offerSummary({ ...BOOKING, productType }).ask.join(' ');
    expect(ask('charter_transfer')).toContain('왕복인지 편도인지');
    expect(ask('combo_airport_seoul')).toContain('공항 픽업이 들어 있는');
    expect(ask('charter_dmz')).toBe('');
  });

  it('플랜 화면의 차터는 주소를 안 적었으면 상품 이름을 타는 곳으로 보이지 않는다', () => {
    const card = (memo: string, pickupLocation: string) => ({ ...BOOKING, productType: 'charter_seoul_suburb', dropoffLocation: '', pickupLocation, memo: `Inline booking from plan p1 — x | Time: 09:00${memo} | Driver lang: EN` });
    const blank = card('', 'Seoul Suburb (Nami Island, etc.)');
    expect([offerSummary(blank).from, seenAll(blank).pickup, seenAll(blank).missing]).toEqual(['', '', ['타는 곳 주소']]);
    expect(seenAll(blank).notes).toEqual(['손님 언어: 영어']);
    expect(seenAll(card(' | Pickup: Fake Hotel, 1 Fake-ro', 'Fake Hotel, 1 Fake-ro')).pickup).toBe('Fake Hotel, 1 Fake-ro');
  });

  it('장소가 지역 이름뿐이면 주소가 없다고 알린다', () => {
    for (const pickupLocation of ['seoul-central', '명동', '서울 명동', '']) expect(details({ pickupLocation }).missing).toEqual(['타는 곳 주소']);
    expect(details({ productType: 'airport_seoul_central', pickupLocation: 'ICN', dropoffLocation: 'seoul-central', airport: { terminal: 'T1', flightNumber: 'KE123' } }).missing).toEqual(['내리는 곳 주소']);
    expect(details({ pickupLocation: 'Secret Hotel Myeongdong' }).missing).toEqual([]);
    expect(details({ productType: 'tour_seoul_night', pickupLocation: '' }).missing).toEqual([]); // 집합 장소가 정해져 있다
  });

  it('공항에서 타면 어떤 상품이어도 터미널·편명이 없다고 알린다', () => {
    for (const productType of ['charter_dmz', 'tour_hourly', 'charter_transfer', '인천공항 픽업']) {
      expect(details({ productType, pickupLocation: 'ICN' }).missing.join()).toContain('터미널,편명');
    }
  });

  it('여러 날 일정의 숙소는 타는 곳이 아니라 묵는 곳으로 따로 보인다', () => {
    const d = details({ productType: 'multi_day', pickupLocation: '명동', dropoffLocation: '부산', hotelAddress: '가짜호텔 부산', memo: null });
    expect([d.pickup, d.dropoff, d.notes, d.missing]).toEqual(['명동', '부산', ['숙소: 가짜호텔 부산'], ['타는 곳 주소']]);
  });

  it('공연 전용 밴: 귀가는 공연장에서 공연이 끝난 뒤, 왕복은 호텔에서 공연장으로', () => {
    const back = offerSummary(vanBooking(RETURN));
    const round = offerSummary(vanBooking(ROUND));
    expect([back.afterShow, back.time, round.afterShow]).toEqual([true, '', false]);
    expect(back.from).toBe(round.to); // 공연장
    expect(back.from.length > 0 && back.to.startsWith('서울') && round.from.startsWith('서울')).toBe(true);
    for (const summary of [back, round]) expect(JSON.stringify(summary)).not.toContain(HOTEL_NAME);
    expect(seenAll(vanBooking(RETURN)).notes.join(' ')).toContain(HOTEL_NAME);
    expect(JSON.stringify(offerDetails(vanBooking(RETURN)))).not.toContain(HOTEL_NAME);
    expect(offerDetails(vanBooking(RETURN)).notes.join(' ')).toContain('호텔: 운영자에게 확인해 주세요');
  });

  it('여러 날 운행은 운영자가 마지막 날을 적어야 하고, 그날까지 열린다', async () => {
    const multi = { ...BOOKING, productType: 'charter_multiday', memo: 'Last day: 2027-01-17' };
    expect((await setup(multi)).made.code).toBe('LAST_DAY_REQUIRED');
    for (const lastDay of ['2027-01-14', '2027-03-01', '2027-02-30', 'x']) expect((await setup(multi, ['김기사'], PAY, { lastDay })).made.code).toBe('INVALID_LAST_DAY');
    const w = await setup(multi, ['김기사'], PAY, { lastDay: '2027-01-17' });
    const phone = secret();
    expect((await w.accept(w.tokens[0], phone)).result.summary.lastDay).toBe('2027-01-17');
    expect((await w.call('view', w.tokens[0], phone, '', NOW + 13 * DAY)).result.state).toBe('accepted');
    expect((await w.call('view', w.tokens[0], phone, '', NOW + 15 * DAY)).result.state).toBe('ended');
  });

  describe('링크를 만든 뒤 여행 날짜가 바뀌면 지금 예약의 날짜를 따른다', () => {
    const multi = { ...BOOKING, productType: 'charter_multiday', memo: 'Last day: 2027-01-17' };
    const sweepAt = (w: any, nowMs: number) => sweepDriverOffers({ db: w.db, FieldValue, onNobody: async () => {}, nowMs });
    const start = async (booking: any = multi, lastDay = '2027-01-17') => {
      const w = await setup(booking, ['김기사'], PAY, lastDay ? { lastDay } : {});
      const set = (dates: Record<string, unknown>) => w.db.docs.set('bookings/ORD-1', { v: 50, data: { ...w.booking(), ...dates } });
      return { ...w, token: w.tokens[0], phone: secret(), set };
    };
    /** 마지막 날 7일 뒤 밤 12시 직전과 직후 */
    const edge = (last: string) => [-1, 1].map((side) => Date.parse(`${last}T14:59:00Z`) + 7 * DAY + side * MIN);

    it('링크에는 날짜를 적어 두지 않고, 운영자가 확인한 마지막 날은 예약에 적는다', async () => {
      const w = await start();
      expect(w.booking().tourEndDate).toBe('2027-01-17');
      const offer = [...w.db.docs.entries()].find(([key]: any) => key.startsWith('driver_offers/'))![1].data;
      expect(Object.keys(offer).filter((key) => /day|date/i.test(key))).toEqual([]);
      expect(JSON.stringify(offer)).not.toContain('2027-01');
      expect((await start(BOOKING, '')).booking().tourEndDate).toBe('2027-01-15'); // 하루 운행은 첫날이 마지막 날
    });

    // 첫날 × 마지막 날의 모든 조합: 앞당김, 미룸, 앞을 줄임, 뒤를 줄임, 늘림, 둘 다 바뀜, 하루로 줄임, 달이 넘어감
    const firsts = ['2027-01-10', '2027-01-15', '2027-01-16', '2027-01-20', '2027-01-30'];
    const cases = firsts.flatMap((first) => [0, 1, 2, 4, 9, 30].map((days) => [first, new Date(Date.parse(first) + days * DAY).toISOString().slice(0, 10)]));
    it.each(cases)('수락한 뒤 %s ~ %s 로 바뀜: 그 마지막 날 7일 뒤까지만 보이고 기록도 그때 지운다', async (tourDate, tourEndDate) => {
      const w = await start();
      await w.accept(w.token, w.phone);
      w.set({ tourDate, tourEndDate });
      const [before, after] = edge(tourEndDate);
      const { result } = await w.call('view', w.token, w.phone, '', before);
      expect([result.state, result.summary.date, result.summary.lastDay, result.summary.ask]).toEqual(['accepted', tourDate, tourEndDate === tourDate ? '' : tourEndDate, []]);
      expect(result.closesInMs).toBe(MIN);
      expect((await sweepAt(w, before)).deleted).toBe(0);
      expect((await w.raw('guest', w.token, w.phone, '', after)).result).toEqual({ state: 'ended' });
      expect((await sweepAt(w, after)).deleted).toBe(1);
    });

    it.each(cases)('답하기 전 %s ~ %s 로 바뀜: 옛 화면으로는 수락되지 않고, 새 날짜를 본 뒤에 수락된다', async (tourDate, tourEndDate) => {
      const w = await start();
      const { seen } = (await w.raw('view', w.token, w.phone)).result;
      w.set({ tourDate, tourEndDate });
      const same = tourDate === '2027-01-15' && tourEndDate === '2027-01-17';
      const old = await w.raw('accept', w.token, w.phone, seen);
      expect(old.changed).toBe(same ? 'accepted' : '');
      if (same) return;
      expect(old.result).toMatchObject({ state: 'open', notice: 'changed', summary: { date: tourDate } });
      expect((await w.raw('accept', w.token, w.phone, old.result.seen)).changed).toBe('accepted');
    });

    it('여러 번 바뀌어도 늘 마지막으로 바뀐 날짜로 센다. 길어졌다가 줄면 다시 짧아진다', async () => {
      const w = await start();
      await w.accept(w.token, w.phone);
      for (const [tourDate, tourEndDate] of [['2027-01-15', '2027-02-10'], ['2027-01-20', '2027-01-25'], ['2027-01-10', '2027-01-11']]) {
        w.set({ tourDate, tourEndDate });
        await sweepAt(w, NOW + DAY);
        const [before, after] = edge(tourEndDate);
        expect((await w.raw('guest', w.token, w.phone, '', before)).result.state).toBe('accepted');
        expect((await w.raw('guest', w.token, w.phone, '', after)).result.state).toBe('ended');
      }
      expect((await sweepAt(w, edge('2027-01-11')[1])).deleted).toBe(1); // 하루마다 다시 보므로 앞당겨져도 제때 지운다
    });

    it('손님이 날짜를 바꾸면 여행이 통째로 옮겨진다: 마지막 날도 같은 만큼', () => {
      const trip = { tourDate: '2027-01-15', tourEndDate: '2027-01-17' };
      expect([shiftedTourEnd(trip, '2027-01-10'), shiftedTourEnd(trip, '2027-01-30')]).toEqual(['2027-01-12', '2027-02-01']);
      expect(shiftedTourEnd({ tourDate: '2027-01-15', tourEndDate: '2027-01-15' }, '2027-02-28')).toBe('2027-02-28');
      for (const bad of [{}, { tourDate: '2027-01-15' }, { tourDate: '2027-01-15', tourEndDate: '' }, { tourDate: '2027-01-15', tourEndDate: '2027-01-14' }, { tourDate: '2027-01-15', tourEndDate: 'x' }]) expect(shiftedTourEnd(bad as any, '2027-01-20')).toBe('');
    });

    it.each([['첫날보다 앞', '2027-01-14'], ['없음', undefined], ['날짜가 아님', '17일'], ['너무 멂', '2027-05-01']])('마지막 날을 알 수 없으면(%s) 수락하지 못하고, 수락한 화면은 첫날 기준으로 닫힌다', async (_name, tourEndDate) => {
      const open = await start();
      open.set({ tourEndDate });
      expect((await open.raw('view', open.token, open.phone)).result).toEqual({ state: 'check' });
      const w = await start();
      await w.accept(w.token, w.phone);
      w.set({ tourEndDate });
      const [before, after] = edge('2027-01-15');
      expect((await w.raw('guest', w.token, w.phone, '', before)).result.summary.lastDay).toBe('');
      expect((await w.raw('guest', w.token, w.phone, '', after)).result).toEqual({ state: 'ended' });
      // 링크 기록(손님 정보 없음)은 운행 중에 지워지지 않게 가장 긴 여행(30일)만큼 둔다
      expect((await sweepAt(w, after)).deleted).toBe(0);
      expect((await sweepAt(w, Date.parse('2027-02-14T14:58:00Z'))).deleted).toBe(0);
      expect((await sweepAt(w, Date.parse('2027-02-14T15:00:00Z'))).deleted).toBe(1);
    });

    it.each([['예약이 없음', null], ['첫날이 비었음', { tourDate: '' }], ['첫날이 날짜가 아님', { tourDate: '미정' }]])('예약을 읽을 수 없으면(%s) 손님 정보를 닫고 링크 기록을 지운다', async (_name, dates) => {
      const w = await start();
      await w.accept(w.token, w.phone);
      if (dates) w.set(dates); else w.db.docs.delete('bookings/ORD-1');
      const { result } = await w.raw('guest', w.token, w.phone);
      expect([dates ? 'ended' : 'cancelled', undefined, undefined]).toEqual([result.state, result.details, result.summary]);
      expect((await sweepAt(w, NOW + 2 * DAY)).deleted).toBe(1);
    });

    it('날짜가 바뀐 뒤에 취소하거나 다시 배차해도 앞 기사님께는 손님 정보가 없다', async () => {
      const w = await start();
      await w.accept(w.token, w.phone);
      w.set({ tourDate: '2027-01-10', tourEndDate: '2027-01-14' });
      const again = await createDriverOffers({ db: w.db, FieldValue, orderID: 'ORD-1', drivers: [{ name: '이기사', phone: PHONE.이기사 }], payKrw: PAY, lastDay: '2027-01-13', trip: tripKey(w.booking()), replace: dispatchKey(w.booking()), origin: 'https://x.test', nowMs: NOW + 2 * MIN });
      expect(again.ok).toBe(true);
      expect(w.booking().tourEndDate).toBe('2027-01-13'); // 새로 확인한 날
      expect((await w.raw('guest', w.token, w.phone, '', NOW + 3 * MIN)).result).toEqual({ state: 'reassigned' });
      w.set({ status: 'REFUNDED' });
      expect((await w.raw('guest', w.token, w.phone, '', NOW + 3 * MIN)).result).toEqual({ state: 'cancelled' });
    });

    /** 운영자가 창을 연 때의 날짜(trip)로 늦게 보낸 요청 */
    const send = (w: any, extra: any, nowMs = NOW + 2 * MIN) => createDriverOffers({ db: w.db, FieldValue, orderID: 'ORD-1', drivers: [{ name: '이기사', phone: PHONE.이기사 }], payKrw: PAY, origin: 'https://x.test', nowMs, ...extra });

    it.each(cases.filter(([first, last]) => first !== '2027-01-15' || last !== '2027-01-17'))('운영자가 창을 열어 둔 사이 %s ~ %s 로 바뀌면, 늦게 온 요청은 아무것도 쓰지 않고 지금 날짜로 다시 묻는다', async (tourDate, tourEndDate) => {
      for (const accepted of [false, true]) {
        const w = await start();
        if (accepted) await w.accept(w.token, w.phone);
        const seen = { trip: tripKey(w.booking()), ...(accepted ? { replace: dispatchKey(w.booking()) } : {}) };
        w.set({ tourDate, tourEndDate });
        const before = JSON.stringify([...w.db.docs]);
        for (const lastDay of ['2027-01-17', '2027-01-18', tourEndDate]) expect(await send(w, { ...seen, lastDay })).toEqual({ ok: false, code: 'LAST_DAY_REQUIRED', firstDay: tourDate, trip: `${tourDate}~${tourEndDate}` });
        for (const trip of [undefined, '', `${tourDate}~`, '~', 'x']) expect((await send(w, { ...seen, trip, lastDay: '2027-01-31' })).code).toBe('LAST_DAY_REQUIRED');
        expect(JSON.stringify([...w.db.docs])).toBe(before);
        // 지금 날짜를 본 뒤에 다시 적으면 된다
        const again = await send(w, { ...seen, trip: `${tourDate}~${tourEndDate}`, lastDay: tourEndDate });
        expect([again.ok, again.trip, w.booking().tourEndDate]).toEqual([true, `${tourDate}~${tourEndDate}`, tourEndDate]);
      }
    });

    it('마지막 날을 적지 않은 늦은 요청도 여러 날 여행을 하루로 줄이지 못한다', async () => {
      const w = await start(BOOKING, ''); // 하루 상품
      w.set({ tourEndDate: '2027-01-18' });
      expect((await send(w, {})).code).toBe('LAST_DAY_REQUIRED');
      expect(w.booking().tourEndDate).toBe('2027-01-18');
    });

    it('날짜 변경, 늦은 요청, 수락, 다시 배차, 취소를 아무 차례로 섞어도 화면과 기록은 늘 지금 예약의 날짜를 따른다', async () => {
      let dice = 20261224;
      const roll = (n: number) => { dice = (dice * 1103515245 + 12345) % 2147483648; return Math.floor((dice / 2147483648) * n); };
      const day = (n: number) => new Date(Date.parse('2027-01-11') + n * DAY).toISOString().slice(0, 10);
      const people = ['김기사', '이기사', '박기사'];
      for (let round = 0; round < 25; round++) {
        const w = await start();
        const windows = [tripKey(w.booking())]; // 운영자가 열어 둔 창들이 본 날짜
        const links = [{ token: w.token, phone: w.phone, name: '김기사' }];
        let truth = { tourDate: '2027-01-15', tourEndDate: '2027-01-17' };
        for (let step = 0; step < 12; step++) {
          const nowMs = NOW + (step + 1) * 2 * MIN;
          const what = roll(5);
          if (what === 0) { // 손님이 날짜를 바꾼다(modifyBooking 과 같은 셈)
            const tourDate = day(roll(20));
            truth = { tourDate, tourEndDate: shiftedTourEnd(truth, tourDate) };
            w.set(truth);
          } else if (what === 1) windows.push(tripKey(w.booking()));
          else if (what === 2) { // 창 하나에서 보낸다. 옛 창이면 막혀야 한다
            const trip = windows[roll(windows.length)];
            const lastDay = new Date(Date.parse(truth.tourDate) + roll(5) * DAY).toISOString().slice(0, 10);
            const name = people[roll(3)];
            const made = await send(w, { trip, lastDay, drivers: [{ name, phone: PHONE[name] }], ...(w.booking().dispatchStatus === 'accepted' ? { replace: dispatchKey(w.booking()) } : {}) }, nowMs);
            expect(made.ok).toBe(trip === `${truth.tourDate}~${truth.tourEndDate}`);
            if (made.ok) { truth = { ...truth, tourEndDate: lastDay }; links.push({ token: made.offers[0].url.split('#t=')[1], phone: secret(), name }); }
          } else {
            const link = links[roll(links.length)];
            const view = (await w.raw('view', link.token, link.phone, '', nowMs, PHONE[link.name])).result;
            if (view.state === 'open') {
              expect([view.summary.date, view.summary.lastDay || view.summary.date]).toEqual([truth.tourDate, truth.tourEndDate]);
              if (what === 3) expect((await w.raw('accept', link.token, link.phone, view.seen, nowMs, PHONE[link.name])).changed).toBe('accepted');
            }
          }
          expect(w.booking()).toMatchObject(truth);
          const [before, after] = edge(truth.tourEndDate);
          let shown = 0;
          for (const link of links) {
            const now = (await w.raw('guest', link.token, link.phone, '', before)).result;
            if (now.details) { shown++; expect([now.summary.date, now.summary.lastDay || now.summary.date, now.closesInMs]).toEqual([truth.tourDate, truth.tourEndDate, MIN]); }
            expect((await w.raw('guest', link.token, link.phone, '', after)).result.details).toBeUndefined();
          }
          expect(shown).toBe(w.booking().dispatchStatus === 'accepted' ? 1 : 0); // 지금 배차된 한 분만
        }
        w.set({ status: 'CANCELLED' });
        for (const link of links) expect((await w.raw('guest', link.token, link.phone)).result.details).toBeUndefined();
        w.set({ status: 'CONFIRMED' });
        expect((await sweepAt(w, edge(truth.tourEndDate)[1])).deleted).toBe(links.length);
      }
    });

    it('개발 중의 옛 꼴(여행 날짜를 링크에 적음)로 남은 링크는 닫힌 것으로 본다. 기록은 운행 중에 지우지 않는다', async () => {
      const w = await start();
      await w.accept(w.token, w.phone);
      const [key, doc]: any = [...w.db.docs.entries()].find(([id]: any) => id.startsWith('driver_offers/'));
      for (const old of [{ extraDays: 2 }, { lastDay: '2027-01-17' }, { lastDay: '2027-01-17', firstDay: '2027-01-15' }]) {
        for (const status of ['sent', 'accepted']) {
          const data = { ...doc.data, ...old, status };
          delete data.v;
          w.db.docs.set(key, { v: 60, data });
          w.set({ tourEndDate: undefined });
          for (const action of ['view', 'guest', 'accept', 'reject']) expect(await w.raw(action, w.token, w.phone)).toEqual({ result: { state: 'check' }, changed: '' });
          expect((await sweepAt(w, Date.parse('2027-01-30T00:00:00Z'))).deleted).toBe(0);
        }
      }
    });

    it('예약에 남은 끝날이 첫날보다 뒤면 하루 상품이어도 마지막 날을 다시 묻는다', async () => {
      const stale = { ...BOOKING, tourEndDate: '2027-01-18' };
      expect((await setup(stale)).made.code).toBe('LAST_DAY_REQUIRED');
      const w = await start(stale, '2027-01-15');
      expect([w.made.ok, w.booking().tourEndDate]).toEqual([true, '2027-01-15']);
    });
  });

  it('손님 정보는 guest 로 물은 그 순간의 배차로만 나간다: 다시 배차하기 전의 수락 답에도 없고, 그 뒤에 물으면 바뀌었다고만 한다', async () => {
    const w = await setup();
    const phone = secret();
    const { seen } = (await w.raw('view', w.tokens[0], phone)).result;
    const answer = await w.raw('accept', w.tokens[0], phone, seen); // 이 답이 아무리 늦게 도착해도
    expect(answer.result).toEqual({ state: 'accepted', driverName: '김기사' });
    expect((await w.raw('guest', w.tokens[0], phone)).result.details.phone).toBeTruthy();
    w.db.docs.set('bookings/ORD-1', { v: 50, data: { ...w.booking(), dispatchOfferId: 'other', driver: '이기사' } });
    expect((await w.raw('guest', w.tokens[0], phone)).result).toEqual({ state: 'reassigned' });
    expect((await w.raw('guest', w.tokens[1], phone)).result.details).toBeUndefined(); // 수락하지 않은 링크로는 물어도 없다
  });

  it('수락한 뒤 같은 지역의 다른 호텔로 바뀌어도 알린다', async () => {
    const w = await setup();
    const phone = secret();
    await w.accept(w.tokens[0], phone);
    w.db.docs.set('bookings/ORD-1', { v: 50, data: { ...w.booking(), pickupLocation: 'Other Hotel Myeongdong, Seoul' } });
    expect((await w.call('view', w.tokens[0], phone)).result.changedAfter).toBe(true);
  });
});

describe('거절·만료·점검', () => {
  it('거절한 링크로는 다시 수락할 수 없고 다른 기사님은 수락할 수 있다', async () => {
    const w = await setup();
    const phone = secret();
    const { seen } = (await w.call('view', w.tokens[0], phone)).result;
    expect((await w.call('reject', w.tokens[0], phone)).changed).toBe('rejected');
    expect((await w.call('accept', w.tokens[0], phone, seen)).result).toEqual({ state: 'rejected' });
    expect((await w.accept(w.tokens[1], secret())).changed).toBe('accepted');
  });

  it('시간이 지나면 점검 전이라도 수락되지 않는다', async () => {
    const w = await setup();
    const phone = secret();
    const { seen } = (await w.call('view', w.tokens[0], phone)).result;
    expect((await w.call('accept', w.tokens[0], phone, seen, NOW + 30 * MIN)).result).toEqual({ state: 'expired' });
  });

  it('모르는 열쇠는 데이터베이스를 읽기 전에, 없는 열쇠는 읽은 뒤에 막는다', async () => {
    const w = await setup();
    for (const token of ['', 'short', '../bookings/ORD-1', secret(), null as any]) expect((await w.call('view', token, secret())).result).toEqual({ state: 'invalid' });
  });

  it('아무도 수락하지 않으면 운영자에게 한 번만 알리고, 끝난 기록은 지운다', async () => {
    const w = await setup();
    const told: string[] = [];
    const sweep = (nowMs: number) => sweepDriverOffers({ db: w.db, FieldValue, nowMs, onNobody: async (id: string) => { told.push(id); } });
    await sweep(NOW + 29 * MIN);
    expect(told).toEqual([]);
    expect(await sweep(NOW + 31 * MIN)).toEqual({ expired: 4, unanswered: 1, deleted: 0 });
    await sweep(NOW + 36 * MIN);
    expect(told).toEqual(['ORD-1']);
    expect((await sweep(NOW + 11 * DAY)).deleted).toBe(0);
    expect((await sweep(NOW + 14 * DAY)).deleted).toBe(4);
  });

  it('예약 날짜를 앞당기면 하루 안에 다시 세어 7일 기한을 지킨다', async () => {
    const w = await setup({ ...BOOKING, tourDate: '2027-02-28' });
    w.db.docs.set('bookings/ORD-1', { v: 9, data: { ...BOOKING, tourDate: '2027-01-11', tourEndDate: '2027-01-11' } });
    const sweep = (nowMs: number) => sweepDriverOffers({ db: w.db, FieldValue, nowMs, onNobody: async () => {} });
    for (let day = 1; day <= 8; day++) expect((await sweep(NOW + day * DAY)).deleted).toBe(0);
    expect((await sweep(NOW + 9 * DAY)).deleted).toBe(4); // 1월 11일 끝 + 7일 = 1월 18일 밤
  });

  it('마지막 한 분까지 거절하면 그때 알 수 있다', async () => {
    const w = await setup();
    const told = [];
    for (const token of w.tokens) told.push((await w.call('reject', token, secret())).nobody);
    expect(told).toEqual([false, false, false, true]);
  });

  it('한 분이 수락하면 나머지 링크는 닫혀, 배정이 풀려도 다시 수락되지 않는다', async () => {
    const w = await setup();
    await w.accept(w.tokens[0], secret());
    w.db.docs.set('bookings/ORD-1', { v: 50, data: BOOKING });
    expect((await w.accept(w.tokens[1], secret())).result).toEqual({ state: 'taken' });
  });

  it('누군가 수락했으면 알리지 않고 그 배차를 건드리지 않는다', async () => {
    const w = await setup();
    const phone = secret();
    await w.accept(w.tokens[0], phone);
    const told: string[] = [];
    await sweepDriverOffers({ db: w.db, FieldValue, nowMs: NOW + 31 * MIN, onNobody: async (id: string) => { told.push(id); } });
    expect(told).toEqual([]);
    expect((await w.call('view', w.tokens[0], phone, '', NOW + 32 * MIN)).result.state).toBe('accepted');
  });
});

describe('화면', () => {
  it('껍데기에는 예약도 열쇠도 없고, 열자마자 보내는 것은 view 뿐이다', () => {
    const html = driverOfferPage('NONCE');
    expect(html).not.toContain('innerHTML');
    const auto = [...html.matchAll(/^send\('(\w+)'\);$/gm)].map((m) => m[1]);
    expect(auto).toEqual(['view']);
  });

  it('주소는 진짜 404 보다 먼저 이어지고, 가짜 화면은 미리보기에서만 열린다', () => {
    const { rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const at = (source: string) => rewrites.findIndex((r: any) => r.source === source);
    expect(rewrites[at('/driver/offer')].destination).toBe('/api/driver-offer');
    expect(at('/driver/offer')).toBeLessThan(at('/((?!api/).*)'));
    expect(readFileSync('api/driver-offer.js', 'utf8')).toMatch(/VERCEL_ENV === 'preview'\) \{\s*const demo = demoOffer/);
    expect(demoOffer('demo-open', 'view').state).toBe('open');
    expect(demoOffer('demo-open', 'guest').details.phone).toBe('+82 10-0000-0000');
    expect(demoOffer('demo-open', 'guest').stops.length).toBeGreaterThan(3);
    expect(demoOffer('demo-open', 'accept')).not.toHaveProperty('stops');
    expect(demoOffer(secret(), 'view')).toBe(null);
  });
});
