// 글에서 견적에 쓸 것 찾기(auto-quote-local.js). AI 를 부르지 않는다: 손님 글은 우리 서버를 떠나지 않는다. 이름과 번호는 모두 지어낸 것이다.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import spec from '../../src/data/pricing_spec.json';
import { hideContacts } from '../../api/_shared/auto-quote-hide.js';
import { readLocally } from '../../api/_shared/auto-quote-local.js';
import { koreanPlace, mapName } from '../../api/_shared/auto-quote-map-names.js';
import { readFacts } from '../../api/_shared/auto-quote-read.js';
import { judgeQuote } from '../../api/_shared/auto-quote.js';
import { workOut } from '../../api/_shared/auto-quote-run.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { asReading, INQUIRIES, NOW, TODAY } from '../helpers/auto-quote-inquiries';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const FLAGS = { transferEnabled: true, discountV2: true };
beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => { throw new Error('REAL_NETWORK_FORBIDDEN'); })); });
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

/** 글 → 화면에 채워질 것. */
function fill(text: string) {
  const shown = hideContacts(text, TODAY);
  const { reading, language } = readLocally(shown, TODAY) as Any;
  const got = judgeQuote(readFacts(reading, shown, TODAY), { nowMs: NOW, language, spec, flags: FLAGS, days: { blocked: [], busy: [] } } as Any) as Any;
  return { ...got, language, service: reading.service, road: got.rides.map((ride: Any) => [ride.date, ride.time, ride.from, ride.to].join(' | ')), what: got.missing.map((item: Any) => item.what).join() };
}

describe('지어낸 문의 모음에서 손으로 적은 답과 똑같이 찾는다', () => {
  const bare = (read: Any) => JSON.parse(JSON.stringify({ ...read, asks: [...read.asks].sort() }, (key, value) => (key === 'words' || key === 'korean' ? undefined : value)));
  const places = (read: Any) => read.trips.map((trip: Any) => [trip.from.words, trip.to.words, ...trip.stops.map((stop: Any) => stop.words)]);
  it.each(INQUIRIES.map((item) => [item.id, item]))('%s', (_id, item: Any) => {
    const { reading, language } = readLocally(item.text, TODAY) as Any;
    const want = asReading(item.read);
    for (const read of [reading, want]) for (const trip of read.trips) if (!trip.time.value) trip.time.kind = '';
    expect(bare(reading)).toEqual(bare(want));
    expect(places(reading)).toEqual(places(want));
    expect(language).toBe(item.language || 'en');
  });
});

describe('손님이 흔히 쓰는 글', () => {
  it.each([
    ["Hi! Do you have a van available Feb 3rd? We're 5 adults and need to get from ICN to our airbnb in Hongdae. Flight lands 4:45pm. We have 5 big suitcases. Cheers, Dave", ['2027-02-03 | 16:45 | ICN | airbnb in Hongdae'], 5, 5, 131_000, ''],
    ['hello i want to ask price for incheon airport to myeongdong, 6 pax with 6 luggage, 2 feb 2027. thanks', ['2027-02-02 |  | incheon airport | myeongdong'], 6, 6, 131_000, 'time'],
    ['Good day, may I know the cost for private transfer from Gimpo Airport to Lotte Hotel Seoul for 3 pax on 15 Feb 2027? Our flight KE1234 arrives at 11:20. 3 luggages.', ['2027-02-15 | 11:20 | Gimpo Airport | Lotte Hotel Seoul'], 3, 3, null, ''],
    ["Dear CocoTrip, I'd like to book a car from Busan station to Gyeongju on 20 March, 9am, 4 persons, 3 bags. Regards, Will Parker", ['2027-03-20 | 09:00 | Busan station | Gyeongju'], 4, 3, 184_300, ''],
    ['Looking for van: Date 2027-02-14; From: Four Seasons Hotel Seoul; To: Hongdae; Time: 06:00; Pax: 5; Luggage: 5', ['2027-02-14 | 06:00 | Four Seasons Hotel Seoul | Hongdae'], 5, 5, null, ''],
    ['quote for van from Myeongdong to Everland jan 27 9am 5 people no luggage', ['2027-01-27 | 09:00 | Myeongdong | Everland'], 5, 0, null, ''],
    ['Kindly send the price for Incheon airport - Hotel Nine Tree Insadong. Arrival 21 Jan 2027 KE094 @ 16.50. 2 adults. 2 check in luggages.', ['2027-01-21 |  | Incheon airport | Hotel Nine Tree Insadong'], 2, 2, 131_000, 'time'],
    ['こんにちは。2月3日に金浦空港から新村のホテルまで、大人3人子供1人です。到着は14時20分、荷物はスーツケース3つ。いくらですか？', ['2027-02-03 | 14:20 | 金浦空港 | 新村のホテル'], 4, 3, null, ''],
    ['想问一下从首尔江南的酒店到龙平滑雪场，2月10日早上8点，5个人，3件行李，价格多少？', ['2027-02-10 | 08:00 | 首尔江南的酒店 | 龙平'], 5, 3, 266_000, ''],
    ['1) Jan 20 ICN to Myeongdong, landing 17:30\n2) Jan 23 Myeongdong to Sokcho\n3) Jan 25 Sokcho to ICN\n4 adults, 4 suitcases. Total price?', ['2027-01-20 | 17:30 | ICN | Myeongdong', '2027-01-23 |  | Myeongdong | Sokcho', '2027-01-25 |  | Sokcho | ICN'], 4, 4, 786_500, 'time,time'],
  ])('%s', (text, road, pax, bags, total, what) => {
    const got = fill(text);
    expect([got.road, got.pax, got.bags, got.totalKRW, got.what]).toEqual([road, pax, bags, total, what]);
  });

  it('두 시각 가운데 타는 때를 고른다', () => expect(fill('I need a transfer from Hongdae to Incheon Airport on Jan 29. Our flight is at 20:00 so pickup around 16:00. 2 pax 2 bags').rides[0].time).toBe('16:00'));
});

describe('다 읽지 못하면 틀린 값을 채우지 않고 비워 둔다', () => {
  it.each([
    ['오는 날과 가는 날이 한 글에', 'We arrive on Jan 20 at 5pm at Incheon and leave on Jan 25 at 10am from our hotel in Jamsil. 4 people, 4 suitcases. How much for both transfers?'],
    ['들르는 곳', 'How much from Seoul to Jeonju then Gwangju on 12 Feb 08:00, 4 pax 4 bags'],
    ['왕복', 'How much is a van from Myeongdong to Sokcho on 12 Feb 08:00, returning the same day? 4 people 4 bags'],
    ['시간으로 빌리는 차', 'Need a driver for 8 hours on March 2 from Seoul to Nami Island. 4 people. Price?'],
    ['며칠', 'Price for a van from Incheon airport to Myeongdong on 12 Feb 08:00 and then 3 days in Seoul? 4 people 4 bags'],
  ])('%s: 금액이 없다', (_name, text) => expect(fill(text)).toMatchObject({ act: 'press', totalKRW: null }));
  it('내릴 곳에 적힌 시각은 타는 때로 채우지 않는다', () => {
    for (const text of ['Pickup: Incheon airport\nDate: January 20, 2027\nDestination: Myeongdong\nArrival: 22:30\n4 people, 4 suitcases. Price?', '航班：KE706\n日期：1月20日\n上车地点：仁川机场\n下车地点：明洞（22:30抵达）\n4个人，4个行李箱，多少钱？']) expect(fill(text).rides[0].time).toBe('');
  });
  it('공항에 가는 글에 적힌 한국에 오는 날은 타는 날로 채우지 않는다', () => expect(fill('We are coming to Korea on January 20, 2027. How much is a van from our hotel in Myeongdong to Incheon airport? Pickup at 10:00. 4 people, 4 suitcases.').rides[0].date).toBe(''));
  it.each(['Hello, we booked a van for tomorrow, booking number 12345. Where do we meet the driver?', 'We are a travel agency in Singapore. Do you offer commission? Please send prices.', 'What time does the DMZ tour start?', 'Our driver is not here. Van from Incheon airport to Myeongdong today, 4 people.', 'Bonjour, combien pour un transfert de Incheon à Myeongdong ? Nous sommes 4 personnes.'])('견적 문의가 아니면 사람이 읽는다: %s', (text) => expect(fill(text).act).toBe('person'));
});

describe('네 번째 검수에 덧붙인 네 건: 이름, 계정, 번호는 어디로도 나가지 않는다', () => {
  const RUN = readFileSync('api/_shared/auto-quote-run.js', 'utf8') + readFileSync('api/_shared/auto-quote-live.js', 'utf8') + readFileSync('api/_shared/auto-quote-local.js', 'utf8') + readFileSync('api/_shared/auto-quote-read.js', 'utf8');
  it('글을 AI 로 보낼 길이 없다', () => expect(RUN).not.toMatch(/llm\/|gemini|createModel|createLlm|generateContent|openai|anthropic/i));

  const asked = async (from: string, to: string, tail = '') => {
    const sent: string[] = [];
    await workOut({ db: createFakeFirestore({}), text: `How much is a van from ${from} to ${to} on January 20, 2027? Pickup at 10:00. 4 people, 4 suitcases.${tail}`, quoteId: 'q', spec, flags: FLAGS, nowMs: NOW,
      searchPlaces: async (query: string) => { sent.push(query); return [{ title: query, lat: 37.5 + sent.length / 10, lng: 127 }]; }, drive: async () => ({ km: 30, minutes: 40 }) } as Any);
    return sent;
  };
  it.each(["Will Parker's Airbnb", "Mina's Airbnb", 'Hope Paris House', 'Kim Minji Guesthouse', 'Will Parker Hotel', 'May Park residence', '010-1234-5678', 'mina88', 'June Long Hotel Sokcho'])('지도에는 표에 있는 이름만 간다: %s', async (place) => {
    for (const sent of [await asked(place, 'Vivaldi Park'), await asked('Vivaldi Park', place)]) expect(sent.filter((query) => query !== '비발디파크')).toEqual([]);
  });
  it('아는 곳은 한국어 이름으로 찾는다', async () => {
    expect(await asked('Lotte Hotel Seoul', 'Vivaldi Park, Hongcheon', '\n06.12.34.56.78\nLINE ID: 90\nTravelling with Will Parker, 박가은, 北村はな, 周小雪')).toEqual(['서울 롯데 호텔', '비발디파크 홍천']);
  });
  it('지도에 가는 글자는 표의 오른쪽에 있는 한국어뿐이다', () => {
    for (const words of ['our hotel in Myeongdong, Seoul', 'Lotte Hotel Seoul', 'L7 Hongdae', 'Haeundae Beach', 'Gangneung Station', '明洞のホテル', 'Muju resort welcome center', 'Park Hyatt Busan']) expect(mapName(words)).toMatch(/^[가-힣L7 ]+$/);
    for (const words of ['our hotel', 'Seoul', 'Incheon', 'the airport', '', 'Parker', '周小雪のホテル', '박가은']) expect(mapName(words)).toBe('');
    expect(koreanPlace('our hotel in Myeongdong')).toBe('명동 호텔');
  });
});

it('4천 자짜리 이상한 글도 빨리 읽는다', () => {
  for (const unit of ['a', 'A ', 'Seoul, ', 'hotel in ', 'から x', '从', '+8', '01/', 'Jan 20 ', 'Name: A ', 'our hotel in Seoul ', '仁川空港から', 'stop\n1. ']) {
    const text = unit.repeat(4000).slice(0, 4000);
    const start = performance.now();
    fill(text);
    expect(performance.now() - start).toBeLessThan(3000);
  }
});
