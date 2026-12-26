/* eslint-disable @typescript-eslint/no-explicit-any -- 작은 가짜 Firestore. */
/**
 * 운행하는 날의 도구 (2026-12-25): 전날 저녁과 2시간 전 알림, 출발·도착·태움·끝 단추. 시험용 가짜 값만 쓴다.
 */
import { describe, expect, it, vi } from 'vitest';
import { FieldValue, fakeDb } from './helpers/fake-firestore';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { CONSENT_TEXT, sessionHash } from '../../api/_shared/dispatch-member-keys.js';
// @ts-expect-error — ESM .js
import { mapQuery, reminderText, rideReminder, stepsOpen, takeStep } from '../../api/_shared/ride-day.js';
// @ts-expect-error — ESM .js
import { createDriverOffers, handleDriverOffer, makeOfferPass, sweepRideReminders } from '../../api/_shared/driver-offer.js';
// @ts-expect-error — ESM .js
import { handlePartnerOffer, listPartnerDispatches, PARTNER_DISPATCHES, sendPartnerDispatch, sweepPartnerReminders } from '../../api/_shared/partner-dispatch.js';

const kst = (text: string) => Date.parse(`${text}:00+09:00`);
const RIDE = { date: '2027-01-15', lastDay: '', time: '09:00', afterShow: false, pax: 4, from: '서울역', to: '강릉 안목', ask: [] };
const MIN = 60_000;
const DEVICE = 'a'.repeat(43);
const PHONE = 's'.repeat(43); // 기사님이 로그인한 폰
const SIGNED_IN = { agreedText: CONSENT_TEXT.driver, sessions: [{ hash: sessionHash(PHONE), untilMs: Number.MAX_SAFE_INTEGER }] };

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
    expect(reminderText('eve', RIDE, kst('2027-01-14T20:00'))).toEqual({ title: '내일 운행이 있어요', body: '1월 15일 오전 9시\n서울역에서 강릉 안목까지' });
    expect(reminderText('soon', RIDE, kst('2027-01-15T07:00')).body).toBe('오늘 오전 9시\n서울역에서 강릉 안목까지');
    expect(reminderText('soon', { ...RIDE, time: '01:00' }, kst('2027-01-14T23:00')).body).toBe('1월 15일 오전 1시\n서울역에서 강릉 안목까지'); // 아직 전날이다
  });
});

describe('길찾기 칸에 미리 적어 둘 말', () => {
  it.each([
    ['인천공항 제2터미널 3층 도착장', '인천공항 제2터미널'], ['인천공항 T2', '인천공항 T2'], ['서울역 1번 출구 앞', '서울역 1번 출구'],
    ['종로3가역 5번 출구', '종로3가역 5번 출구'], ['제주 서귀포시 가짜로 95번길 12', '제주 서귀포시 가짜로 95번길 12'], ['서울 종로구 종로 1', '서울 종로구 종로 1'],
    ['강원특별자치도 강릉시 창해로14번길 20-1', '강원특별자치도 강릉시 창해로14번길 20-1'], ['서울역 앞', '서울역'], ['강릉 가짜호텔 정문', '강릉 가짜호텔'],
    ['인천국제공항 제1여객터미널', '인천국제공항 제1여객터미널'], ['강릉역', '강릉역'], ['김해공항', '김해공항'],
    ['경남 창원시 마산합포구 3·15대로 210', '경남 창원시 마산합포구 3·15대로 210'], ['강원 강릉시 창해로14번길 20-1', '강원 강릉시 창해로14번길 20-1'], ['명동 가짜호텔', '명동 가짜호텔'],
    ['제주시 가짜로 5', '제주시 가짜로 5'], ['속초 고속버스터미널', '속초 고속버스터미널'], ['경기 수원시 팔달구 정조로 825', '경기 수원시 팔달구 정조로 825'],
    ['서울 성동구 왕십리로 1', '서울 성동구 왕십리로 1'], ['인천 중구 공항로 271', '인천 중구 공항로 271'], ['서울 중구 퇴계로 77', '서울 중구 퇴계로 77'],
    ['제주 서귀포시 가짜로95번길 12', '제주 서귀포시 가짜로95번길 12'], ['부산 해운대구 가짜대로 12-3', '부산 해운대구 가짜대로 12-3'], ['강남역', '강남역'],
    ['가짜리조트', '가짜리조트'], ['가짜호텔 로비', '가짜호텔'], ['서울 강남구 테헤란로12길 34-5', '서울 강남구 테헤란로12길 34-5'],
  ])('글 전체가 도로명, 호텔, 역 꼴일 때만: %s', (address, query) => { expect(mapQuery(address)).toBe(query); });

  it.each([
    '101동 703 가짜아파트', '가짜아파트 101동 703 비번 1234', '가짜빌라 302호 도어락 123456', '가짜아파트101동 703',
    '3·15대로 210', '가짜아파트 입구에서 오른쪽으로 703', '서울 강남구 가동 101', '가짜호텔 B302',
    '가짜호텔 제3동 5', '가짜빌라 302호, 서울 중구 퇴계로 77', '공동현관 1234* 서울 중구 퇴계로 77', '서울 중구 퇴계로 77, 101동 703호 (공동현관 #1234)',
    '서울특별시 강남구 테헤란로12길 34-5 가짜빌딩 3층', '서울 중구 봉래동2가 122-11 가짜빌딩', '가짜아파트 101-703', '가짜아파트 가동 101',
    '가짜오피스텔 A동 1502호', '가짜오피스텔 1502', '302호 가짜빌라', '경기 양평군 양서면 가짜리 12-3 101호',
    '부산 해운대구 우동 123', 'Room 302, Fake Hotel, 30 Eulji-ro', 'Fake Hotel Room 1203', 'Lotte Fake Hotel, 30 Eulji-ro, Jung-gu, Seoul 04533',
    '가짜로 110', '703호', '서울 중구 을지로 30 가짜호텔 12층', '가짜 게스트하우스 B1',
    '홍대입구역 9번출구 앞 편의점', '을지로3가 12-3', '2호선 강남역 11번 출구', '가짜로 1203호',
    '가짜오피스텔 에이동 1502', '가짜아파트 상가동 302', '가짜빌라 공동현관 비밀번호로 2468 입력', '김가짜님 서울 양천구 목동서로 225',
    '김가짜군 서울 중구 퇴계로 77', '서울 강남구 상가동 302', '서울 중구 비밀번호로 2468', '김가짜님 가짜호텔 1203호',
    '김가짜님호텔', '서울역 근처 가짜빌라 302', '서울 중구 퇴계로 77호', '부산 기장군 기장읍 가짜로 12',
    '서울 강남구 역삼동 가짜빌라 302', '서울 강남구 역삼동 123-4 302호', '강남구 테헤란로 12', '서울, 중구, 퇴계로 77, 12층',
    '서울 중구 명동 가짜호텔 1203', '가짜아파트 302 서울역', '오른쪽으로 302 서울 강남구 테헤란로 5', 'Fake Hotel Seoul',
    '충청남도 공주시 가짜읍 가짜리 5-1', '주차구역', '경기 정자동 (가짜아파트 101동) 703 호', '경기 정자동 (가짜빌라) [공동현관 비번] 2468',
    '경기 [손님] 김유리, 판교역로 235', '김가짜님서울역 1번 출구', '경기 성남시 분당구 정자동 판교역로 235', '경기 김진구 판교로 235',
    '경기 성남시 김진구 판교로 235', '서울 중구 퇴계로 703 호', '경기 김유리 판교로 235', '경기 양평군 김유리 703',
    '서울 중구 퇴계로77 703', '서울 마포구 양화로 45, 1203호', '경기 김영길 01000001111, 판교로 235', '서울역 1번 출구 (변경 전 - 경기 판교로 235 앞)',
    '서울 중구 김영길 703', '서울 중구 퇴계로 01000001111', '경기 판교로 235', '',
  ])('다른 말이 섞이면 비워 둔다: %s', (address) => { expect(mapQuery(address)).toBe(''); });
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
    expect([done.changed, done.result]).toEqual(['step', { state: 'accepted', driverName: '김가짜', known: true, day: { open: true, steps: { go: DAY } } }]); // 손님 정보는 없다
    expect((await w.ask('guest', pass, DAY)).result.day).toEqual({ open: true, steps: { go: DAY }, map: { pickup: '서울역', dropoff: '' } });
    expect((await w.ask('step', pass, DAY + MIN, { step: 'go' })).changed).toBe('');
    expect(w.offer().steps).toEqual({ go: DAY });
    // 시간이 지나 단추가 닫힌 뒤에도, 카톡 링크에서도 단추의 답에는 손님 정보가 없다
    const late = DAY + 3 * 86_400_000; const old = await makeOfferPass({ db: w.db, offerId: w.id, memberId: MEMBER, nowMs: late });
    expect((await w.ask('step', old, late, { step: 'here' })).result).toEqual({ state: 'accepted', driverName: '김가짜', known: true, day: { open: false, steps: { go: DAY } } });
    // 여행 날짜가 바뀌면 처음부터 다시 누른다
    await w.db.collection('bookings').doc('O1').update({ tourDate: '2027-01-16', tourEndDate: '2027-01-16' });
    const next = DAY + 86_400_000; const again = await makeOfferPass({ db: w.db, offerId: w.id, memberId: MEMBER, nowMs: next });
    expect((await w.ask('step', again, next, { step: 'go' })).result.day.steps).toEqual({ go: next });
  });

  it('카톡 링크로 수락한 배차는 명단의 기사님께 미리 알리지 않고, 바로가기에서 손님 정보도 단추도 나오지 않는다', async () => {
    const w = await setup(MEMBER, 'link'); const remind = vi.fn(async () => {});
    await sweepRideReminders({ db: w.db, FieldValue, remind, nowMs: kst('2027-01-14T20:00') });
    expect(remind).not.toHaveBeenCalled();
    expect(w.offer()).not.toHaveProperty('remindAtMs');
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

  it('점검 두 개가 겹쳐도 알림은 한 번만 간다', async () => {
    const w = await setup(); const remind = vi.fn(async () => {}); const nowMs = kst('2027-01-14T20:00');
    await Promise.all([1, 2].map(() => sweepRideReminders({ db: w.db, FieldValue, remind, nowMs })));
    expect(remind).toHaveBeenCalledTimes(1);
  });

  it('바로가기를 쓰지 않는 기사님의 배차에는 알림 자리를 두지 않는다', async () => {
    expect((await setup('')).offer()).not.toHaveProperty('remindAtMs');
  });
});

describe('사장님 배차', () => {
  it('누른 단추가 사장님 목록에 시각으로 보이고, 받은 기사님께만 미리 알린다', async () => {
    const owner = { id: 'd'.repeat(64), company: '가짜관광' };
    const db = fakeDb({ ...ON, [`dispatch_members/${owner.id}`]: { company: '가짜관광', name: '나사장' }, [`dispatch_members/${MEMBER}`]: { name: '김가짜', from: [owner.id], uid: 'u', ...SIGNED_IN } });
    const made = await sendPartnerDispatch({ db, owner, key: 'k'.repeat(43), origin: 'https://x.test', nowMs: NOW, driver: { memberId: MEMBER },
      form: { to: '강릉 가짜호텔 1203호', from: '서울역', pickup: '서울역 앞', dropoff: '가짜호텔', date: '2027-01-15', time: '09:00', pax: 4, payKrw: 77_000, payWhen: 'day', carrier: 'taxi', confirmed: 'taxi' } });
    const pass = await makeOfferPass({ db, offerId: made.id, memberId: MEMBER, partner: true, nowMs: NOW });
    const later = await makeOfferPass({ db, offerId: made.id, memberId: MEMBER, partner: true, nowMs: DAY });
    const ask = (action: string, nowMs: number, extra: any = {}) => handlePartnerOffer({ db, action, token: nowMs < DAY ? pass : later, device: DEVICE, session: PHONE, nowMs, ...extra });
    await ask('accept', NOW + MIN, { seen: (await ask('view', NOW)).result.seen, phone: '01000001111' });
    const remind = vi.fn(async () => {});
    for (let now = NOW + 5 * MIN; now < DAY; now += 5 * MIN) await sweepPartnerReminders({ db, remind, nowMs: now });
    expect(remind.mock.calls.map((args: any) => [args[0], args[1].title, args[1].partner])).toEqual([[MEMBER, '내일 운행이 있어요', true], [MEMBER, '2시간 안에 운행이에요', true]]);
    expect(remind.mock.calls.map((args: any) => args[1].body.split('\n')[1])).toEqual(['서울역에서 강릉까지', '서울역에서 강릉까지']); // 호텔 이름과 호수는 나가지 않는다
    const step = await ask('step', DAY, { step: 'go' });
    expect([step.changed, step.result.day.steps]).toEqual(['go', { go: DAY }]);
    expect((await listPartnerDispatches({ db, ownerId: owner.id, nowMs: DAY }))[0].steps).toEqual({ go: DAY });
    await db.collection(PARTNER_DISPATCHES).doc(made.id).update({ status: 'cancelled' });
    expect((await ask('step', DAY + MIN, { step: 'here' })).changed).toBe('');
  });
});
