// 문의에서 견적까지 저절로: 글 읽기(auto-quote-read.js)와 나누기·셈(auto-quote.js). 지어낸 글만 쓴다.
import { describe, expect, it } from 'vitest';
import pricing from '../../src/data/pricing_spec.json';
import { AUTO_QUOTE, AUTO_QUOTE_REASONS, AUTO_TOURS, judgeQuote, payByMs, placeOf, priceTrip } from '../../api/_shared/auto-quote.js';
import { findBags, findDates, findPeople, findTimes, parseReading, readFacts, signsOf } from '../../api/_shared/auto-quote-read.js';
import { readQuote } from '../../api/_shared/deposit-quote.js';
import { resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import { TOURS, getTourProductType } from '../../src/data/tours';
import { INQUIRIES, NOW, TODAY, reading } from '../helpers/auto-quote-inquiries';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const flags = { transferEnabled: true, discountV2: true };
const judge = (text: string, read: Any, more: Any = {}): Any => judgeQuote(readFacts(parseReading(JSON.stringify(read)), text, TODAY, { subject: true }), { nowMs: NOW, language: 'en', spec: pricing, flags, days: { blocked: [], busy: [] }, ...more });
const base = INQUIRIES.find((item) => item.id.startsWith('2 '))!;

describe('지어낸 문의 열일곱 가지', () => {
  it.each(INQUIRIES.map((item) => [item.id, item] as const))('%s', (_id, item) => {
    const result = judge(item.text, item.read, { language: item.language || 'en', ...item.context });
    expect(result.reasons.slice().sort()).toEqual((item.reasons || []).slice().sort());
    expect(result.act).toBe(item.act);
    if (item.missing) expect(result.missing.map((row: Any) => row.what)).toEqual(item.missing);
    if (item.money === null) expect(result.totalKRW).toBeNull();
    if (item.money) expect([result.totalKRW, result.depositKRW, result.days.map((day: Any) => day.balanceKRW)]).toEqual(item.money);
    if (result.act === 'auto') {
      // 저절로 나가는 것은 모두 지금의 견적 틀에 그대로 들어간다.
      expect(readQuote({ guestName: 'Mina Test', language: item.language || 'en', pax: result.pax, totalKRW: result.totalKRW, depositKRW: result.depositKRW, days: result.days }, { today: TODAY })).toMatchObject({ ok: true });
      expect(result.payByMs).toBeGreaterThan(NOW);
    }
  });

  it('되물을 때 이동이 여럿이면 어느 날 것인지 안다', () => {
    const item = INQUIRIES.find((row) => row.id.startsWith('4 '))!;
    expect(judge(item.text, item.read, item.context).missing).toEqual([{ what: 'time', date: '2027-02-23' }, { what: 'bags', date: '' }]);
  });

  it('까닭마다 한국어 글이 있다', () => {
    const used = new Set(INQUIRIES.flatMap((item) => item.reasons || []));
    for (const code of [...used, 'KOREAN', 'CALENDAR', 'PLACE', 'CHILD_SEAT', 'TOUR_CLOSED']) expect(AUTO_QUOTE_REASONS).toHaveProperty(code);
  });
});

describe('AI 가 틀리게 옮기면 저절로 나가지 않는다', () => {
  const change = (patch: (read: Any) => void, text = base.text) => { const read = structuredClone(base.read); patch(read); return judge(text, read); };
  it.each([
    ['날짜를 하루 틀림', (r: Any) => { r.trips[0].date.value = '2027-01-23'; }],
    ['시각을 지어냄', (r: Any) => { r.trips[0].time = { value: '10:00', kind: 'pickup', words: '10:00 am' }; }],
    ['글에 없는 도착지', (r: Any) => { r.trips[0].to = { words: 'Gyeongju', korean: '경주' }; }],
    ['인원을 줄임', (r: Any) => { r.people.total = [{ count: 3, words: '4 people' }]; }],
    ['인원을 빠뜨림', (r: Any) => { r.people.total = []; }],
    ['짐을 줄임', (r: Any) => { r.bags = [{ count: 2, words: '4 large suitcases' }]; }],
    ['짐을 빠뜨림', (r: Any) => { r.bags = []; }],
    ['떠나는 곳과 가는 곳을 바꿈', (r: Any) => { [r.trips[0].from, r.trips[0].to] = [r.trips[0].to, r.trips[0].from]; }],
    ['글에 없는 카시트', (r: Any) => { r.childSeats = [{ count: 1, words: 'child seat' }]; }],
  ])('%s', (_name, patch) => { expect(change(patch).act).not.toBe('auto'); });

  it.each([
    ['다른 날짜', 'We fly home on January 30.'], ['다른 시각', 'We must be there by 15:00.'], ['아이가 더 있음', 'Also 2 kids will join us.'], ['가방이 더 있음', 'And 3 carry-on bags.'],
    ['카시트 부탁', 'We need a child seat.'], ['가이드', 'We also want an English guide.'], ['왕복', 'Is a round trip possible?'], ['며칠', 'We need the car for 3 days.'], ['강아지', 'Our dog comes too.'],
    ['스키 장비', 'We carry skis.'], ['할인', 'Any discount?'], ['들르는 곳', 'We want to see Gyeongju too.'], ['가는 길에 잠깐', 'Can we stop for lunch?'], ['금액', 'Our budget is $200.'], ['버스', 'Or is a bus better?'],
  ])('AI 가 말하지 않은 것도 코드가 찾는다: %s', (_name, extra) => { expect(judge(`${base.text} ${extra}`, base.read).act).toBe('press'); });

  it('모르는 꼴의 답은 읽지 않는다', () => {
    for (const raw of ['', 'sorry', '[]', '{"isQuote":"yes","service":"transfer"}', '{"isQuote":true,"service":"bus"}']) expect(parseReading(raw)).toBeNull();
    expect(parseReading('```json\n{"isQuote":false,"service":"unclear"}\n```')).toMatchObject({ isQuote: false, trips: [] });
  });
});

describe('막는 날과 달력', () => {
  const on = (context: Any) => judge(base.text, base.read, context);
  it('막은 날, 다른 예약이 있는 날, 읽지 못한 달력', () => {
    expect(on({ days: { blocked: ['2027-01-22'], busy: [] } })).toMatchObject({ act: 'press', reasons: ['BLOCKED'] });
    expect(on({ days: null })).toMatchObject({ act: 'press', reasons: ['CALENDAR'] });
    expect(on({ language: 'ko' })).toMatchObject({ act: 'press', reasons: ['KOREAN'] });
  });
  it('설 연휴와 투어가 쉬는 날', () => {
    const text = 'Van from Myeongdong to Haeundae on 8 February 2027 at 9:00 am, 4 people, 4 suitcases.';
    const read = reading({ trips: [{ date: { value: '2027-02-08', words: '8 February 2027' }, time: { value: '09:00', kind: 'pickup', words: '9:00 am' }, from: { words: 'Myeongdong' }, to: { words: 'Haeundae' }, stops: [] }], people: { adults: [], children: [], total: [{ count: 4, words: '4 people' }] }, bags: [{ count: 4, words: '4 suitcases' }] });
    expect(judge(text, read).reasons).toEqual(['HOLIDAY']);
    const dmz = INQUIRIES.find((item) => item.id.startsWith('5-2'))!;
    const monday = structuredClone(dmz.read); monday.trips[0].date = { value: '2027-01-25', words: 'January 25' };
    expect(judge(dmz.text.replace('January 27', 'January 25'), monday).reasons).toEqual(['TOUR_CLOSED']);
  });
  it('낼 수 있는 기한: 48시간과 첫 픽업 72시간 전 가운데 이른 때', () => {
    expect(payByMs(NOW, '2027-01-22', '09:00')).toBe(NOW + 48 * 3_600_000);
    expect(payByMs(NOW, '2027-01-15', '09:00')).toBe(Date.parse('2027-01-12T09:00:00+09:00'));
    // 나흘 뒤라도 새벽 출발이면 낼 시간이 12시간이 안 된다.
    const text = base.text.replace('Friday 22 January 2027, pickup 9:00 am', '15 January 2027, pickup 1:00 am');
    const read = structuredClone(base.read); read.trips[0].date = { value: '2027-01-15', words: '15 January 2027' }; read.trips[0].time = { value: '01:00', kind: 'pickup', words: '1:00 am' };
    expect(judge(text, read, { nowMs: NOW + 12 * 3_600_000 }).reasons).toEqual(['SOON']);
  });
});

describe('값은 사이트와 같다', () => {
  const ride = (from: string, to: string, more: Any = {}) => (priceTrip(pricing, { from: placeOf(from), to: placeOf(to), stops: 0, time: '10:00', childSeats: 0, ...more }, flags) as Any)?.totalKRW;
  it('공항 구역 열둘은 가격표의 공항 값 그대로이고, 거꾸로 가도 같다', () => {
    const zones: Array<[string, string, string]> = [['ICN', 'Myeongdong', 'seoul-central'], ['ICN', 'Jamsil', 'seoul-gangnam'], ['ICN', 'Suwon', 'suwon-yongin'], ['ICN', 'Nami Island', 'gapyeong-nami'], ['ICN', 'Chuncheon', 'chuncheon'],
      ['ICN', 'Yongpyong', 'pyeongchang-yongpyong'], ['ICN', 'Sokcho', 'sokcho'], ['ICN', 'Gangneung', 'gangneung'], ['ICN', 'Haeundae', 'busan'], ['Gimhae airport', 'Haeundae', 'busan-metro'], ['GMP', 'Hongdae', 'gimpo-seoul-central'], ['GMP', 'Gangnam', 'gimpo-seoul-gangnam']];
    for (const [airport, city, zone] of zones) {
      const price = (pricing.airport_transfer_prices as Any)[zone].priceKRW;
      expect([zone, ride(airport, city), ride(city, airport)]).toEqual([zone, price, price]);
    }
  });
  it('두 도시 사이는 사이트 결제와 같은 함수의 값이다', () => {
    const site = (originKey: string, destKey: string) => resolveLineItemKrw(pricing, { productType: 'charter_transfer', originKey, destKey, tripType: 'oneway', vehicle: 'staria_9' }, flags);
    expect(ride('Seoul', 'Busan')).toBe(site('SEL_METRO', 'BUSAN'));
    expect(ride('Busan', 'hotel in Seoul')).toBe(site('BUS_METRO', 'SEL_METRO'));
    expect(ride('Gangnam', 'Sokcho')).toBe(site('SEL_METRO', 'SOKCHO'));
    expect(ride('Gyeongju', 'Busan')).toBe(site('BUS_METRO', 'GYEONGJU'));
  });
  it('표에 없는 길과 들르는 길은 재야만 값이 나온다', () => {
    expect(ride('Sokcho', 'Jeonju')).toBeUndefined();
    expect(ride('Seoul', 'Busan', { stops: 1 })).toBeUndefined();
    const ends = { origin: { lat: 37.56, lng: 126.98 }, dest: { lat: 35.16, lng: 129.16 } };
    expect(ride('Seoul', 'Busan', { stops: 1, route: { km: 420, ends } })).toBe(589_000);
  });
  it('카시트와 밤은 사이트처럼 더한다', () => {
    expect(ride('ICN', 'Myeongdong', { childSeats: 1 })).toBe(151_000);
    expect(ride('ICN', 'Myeongdong', { time: '21:00' })).toBe(157_200);
    expect(ride('ICN', 'Myeongdong', { time: '20:59' })).toBe(131_000);
  });
  it('투어는 안내에 있는 상품과 출발 시각이다', () => {
    for (const { type, id, start } of AUTO_TOURS) {
      const tour = (TOURS as Any[]).find((item) => item.id === id);
      expect([id, getTourProductType(id)]).toEqual([id, type]);
      if (tour?.startTime) expect([id, start]).toEqual([id, tour.startTime]);
      expect(resolveLineItemKrw(pricing, { productType: type, vehicle: AUTO_QUOTE.vehicle }, flags)).toBeGreaterThan(0);
    }
  });
});

describe('글 읽기', () => {
  const days = (text: string) => findDates(text, TODAY).map((item) => `${item.value}${item.unclear ? '?' : ''}${item.range ? '~' : ''}`);
  it.each([
    ['January 20, 2027 at 17:30', ['2027-01-20']], ['FEB/23', ['2027-02-23']], ['1월 25일(월)', ['2027-01-25']], ['1月25日（月）', ['2027-01-25']], ['25/1/2027', ['2027-01-25']], ['2/15', ['2027-02-15']],
    ['03/04/2027', ['2027-03-04?']], ['Thursday January 20', ['2027-01-20?']], ['Jan 20-25', ['2027-01-20~']], ['January 5', ['2028-01-05']], ['open 24/7', []], ['in January 2027', []], ['February 30', ['2027-02-30?']],
  ])('날짜 %s', (text, want) => { expect(days(text)).toEqual(want); });
  it.each([
    ['5:30 pm', ['17:30']], ['12:10 am', ['00:10']], ['9am', ['09:00']], ['9:30', ['09:30?']], ['09:30', ['09:30']], ['下午3点半', ['15:30']], ['20時', ['20:00']], ['8点', ['08:00?']], ['오후 3시', ['15:00']], ['1730 hrs', ['17:30']], ['about 5 hours', []], ['20時間', []], ['around 30 mins', []],
  ])('시각 %s', (text, want) => { expect(findTimes(text).map((item) => item.value + (item.unclear ? '?' : ''))).toEqual(want); });
  it('사람과 짐을 섞지 않는다', () => {
    expect([findPeople('3 adults 2 suitcases'), findBags('3 adults 2 suitcases')]).toEqual([[3], [2]]);
    expect(findPeople('大人2人、子供1人、スーツケース3個')).toEqual([2, 1]);
    expect(findBags('2 large and 3 carry-on bags')).toEqual([2, 3]);
    expect(findBags('two of us, no luggage')).toEqual([0]);
    expect(findPeople('Staria 9-seat, ages 12 and 4')).toEqual([]);
  });
  it('이름은 비슷해도 다른 곳은 값이 정해진 곳으로 읽지 않는다', () => {
    for (const words of ['Vivaldi Park', 'Muju resort', 'Jeju', 'Gijang, Busan', 'Hotel in Incheon', 'Gimpo city', 'Jeju airport']) expect(placeOf(words)).toEqual({});
    for (const words of ['our hotel', 'airport', 'ski rental shop', '', '호텔']) expect(placeOf(words)).toEqual({ none: true });
    expect(placeOf('hotel in Seoul')).toEqual({ key: 'SEL_METRO', area: true });
  });
  it('보통 견적 문의에는 사람이 볼 말이 없다', () => {
    for (const item of INQUIRIES.filter((row) => row.act === 'auto')) expect(signsOf(item.text).filter((name) => name !== 'CHILD_SEAT')).toEqual([]);
  });
});
