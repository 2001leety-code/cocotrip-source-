// PC 검수(2027-01-02)에서 나온 열 가지: AI 가 글을 잘못 옮겨도, 글에 설명하지 못한 숫자·날·아이·장소가 남으면 저절로 나가지 않는다. 지어낸 글만 쓴다.
import { describe, expect, it } from 'vitest';
import pricing from '../../src/data/pricing_spec.json';
import { AUTO_QUOTE_REASONS, judgeQuote } from '../../api/_shared/auto-quote.js';
import { parseReading, readFacts } from '../../api/_shared/auto-quote-read.js';
import { NOW, TODAY, reading } from '../helpers/auto-quote-inquiries';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const judge = (text: string, read: Any, more: Any = {}): Any => judgeQuote(readFacts(parseReading(JSON.stringify(read)), text, TODAY, { names: more.names, subject: true }), { nowMs: NOW, language: 'en', spec: pricing, flags: { transferEnabled: true, discountV2: true }, days: { blocked: [], busy: [] }, ...more });
const n = (count: number, words: string) => [{ count, words }];
const trip = (date: [string, string], time: [string, string, string], from: string, to: string, stops: Any[] = []) => ({ date: { value: date[0], words: date[1] }, time: { value: time[0], kind: time[1], words: time[2] }, from: { words: from }, to: { words: to }, stops });

const EN = 'Hello, how much is a van from Incheon airport to Myeongdong on January 20, 2027? Pickup at 10:00, 4 people, 4 suitcases.';
const EN_READ = () => reading({ trips: [trip(['2027-01-20', 'January 20, 2027'], ['10:00', 'pickup', '10:00'], 'Incheon airport', 'Myeongdong')], people: { adults: [], children: [], total: n(4, '4 people') }, bags: n(4, '4 suitcases') });
const KO = '안녕하세요. 1월 20일 오전 10시에 인천공항에서 명동까지 얼마인가요? 어른 4명, 캐리어 4개입니다.';
const KO_READ = () => reading({ trips: [trip(['2027-01-20', '1월 20일'], ['10:00', 'pickup', '오전 10시'], '인천공항', '명동')], people: { adults: n(4, '어른 4명'), children: [], total: [] }, bags: n(4, '캐리어 4개') });
const JA = '1月20日午前10時に仁川空港から明洞まで、大人4名、スーツケース4個です。料金を教えてください。';
const JA_READ = () => reading({ trips: [trip(['2027-01-20', '1月20日'], ['10:00', 'pickup', '午前10時'], '仁川空港', '明洞')], people: { adults: n(4, '大人4名'), children: [], total: [] }, bags: n(4, 'スーツケース4個') });
const ZH = '您好，1月20日上午10点从仁川机场到明洞，4个人，4个行李箱，多少钱？';
const ZH_READ = () => reading({ trips: [trip(['2027-01-20', '1月20日'], ['10:00', 'pickup', '上午10点'], '仁川机场', '明洞')], people: { adults: [], children: [], total: n(4, '4个人') }, bags: n(4, '4个行李箱') });
const BASES = { en: [EN, EN_READ], ko: [KO, KO_READ], ja: [JA, JA_READ], zh: [ZH, ZH_READ] } as const;
type Tongue = keyof typeof BASES;
/** 바탕 글에 한마디를 더하거나 바꾼다. AI 는 알아채지 못했다(patch 가 없으면). */
function said(tongue: Tongue, change: string | ((text: string) => string), patch: (read: Any) => void = () => {}) {
  const [text, read] = BASES[tongue];
  const copy = read();
  patch(copy);
  const result = judge(typeof change === 'string' ? `${text} ${change}` : change(text), copy, { language: tongue });
  return { act: result.act as string, reasons: result.reasons.filter((code: string) => code !== 'KOREAN') as string[], missing: result.missing.map((item: Any) => item.what) as string[], total: result.totalKRW as number | null, seats: result.childSeats as number, result };
}

it('바탕 글 넷은 걸리는 것이 없다', () => {
  for (const tongue of Object.keys(BASES) as Tongue[]) expect([tongue, said(tongue, '').reasons, said(tongue, '').total]).toEqual([tongue, [], 131_000]);
  expect([said('en', '').act, said('ja', '').act, said('zh', '').act, said('ko', '').act]).toEqual(['auto', 'auto', 'auto', 'press']);
});

describe('1 다른 차를 말하면 사람에게, 스타리아 값을 넣지 않는다', () => {
  it.each<[Tongue, string]>([['en', 'We want a Sprinter only.'], ['en', 'A 12-seater please.'], ['en', 'Do you have a luxury car?'], ['en', 'We need two vans.'], ['ko', '스프린터만 원해요.'], ['ko', '15인승으로 부탁해요.'], ['ja', 'スプリンターのみ希望です。'], ['ja', '12人乗りでお願いします。'], ['zh', '只要斯宾特。'], ['zh', '需要2辆车。']])('%s %s', (tongue, more) => {
    const got = said(tongue, more);
    expect(got.act).toBe('press');
    expect(got.reasons).toContain('VEHICLE');
    expect(got.total).toBeNull();
  });
  it('우리 차의 이름과 9인승은 괜찮다', () => {
    expect(said('en', 'A Staria 9-seat is fine.').act).toBe('auto');
    expect(said('ko', '스타리아 9인승이면 돼요.').reasons).toEqual([]);
  });
});

describe('2 카시트: 필요 여부와 개수를 글과 맞춘다', () => {
  const one = (words: string, count = 1) => (read: Any) => { read.childSeats = n(count, words); };
  it.each<[Tongue, string, string]>([['en', 'No child seat needed.', 'child seat'], ['en', "We don't need a child seat.", 'child seat'], ['en', 'Child seat: no', 'Child seat'], ['ko', '카시트 필요 없음.', '카시트'], ['ja', 'チャイルドシートは不要です。', 'チャイルドシート'], ['zh', '不需要儿童座椅。', '儿童座椅']])('필요 없다는 말: %s %s', (tongue, more, words) => {
    expect(said(tongue, more)).toMatchObject({ reasons: [], total: 131_000, seats: 0 });
    const wrong = said(tongue, more, one(words)); // AI 가 부탁으로 옮겼다
    expect(wrong.act).toBe('press');
    expect(wrong.total).toBe(131_000);
    expect(wrong.reasons).toContain('CHILD_SEAT');
  });
  it.each<[Tongue, string, string]>([['en', 'We need 2 child seats.', '2 child seats'], ['en', 'We need child seats.', 'child seats'], ['ko', '카시트 2개 부탁해요.', '카시트 2개'], ['ja', 'チャイルドシート2台お願いします。', 'チャイルドシート2台'], ['zh', '需要2个儿童座椅。', '2个儿童座椅']])('둘을 하나로 읽으면: %s %s', (tongue, more, words) => {
    const got = said(tongue, more, one(words));
    expect(got.act).toBe('press');
    expect(got.reasons).toContain('CHILD_SEAT');
  });
  it('하나는 그대로 더한다', () => { expect(said('en', 'We need a child seat.', one('a child seat'))).toMatchObject({ act: 'auto', total: 151_000, seats: 1 }); });
});

describe('3, 4 숫자마다 쓴 자리를 보고, 아이가 남으면 사람에게', () => {
  const swap = (from: string, to: string) => (text: string) => text.replace(from, to);
  const adults = (words: string) => (read: Any) => { read.people = { adults: n(4, words), children: [], total: [] }; };
  it.each<[Tongue, string, string, string]>([['ko', '어른 4명', '어른 4, 아이 4', '어른 4'], ['ko', '어른 4명', '어른 4명, 아이 4명', '어른 4명'], ['en', '4 people', '4 adults and 4 children', '4 adults'], ['ja', '大人4名', '大人4名、子供4名', '大人4名'], ['zh', '4个人', '大人4位，小孩4位', '大人4位']])('어른과 아이의 수가 같아도: %s %s', (tongue, from, to, words) => {
    const got = said(tongue, swap(from, to), adults(words));
    expect(got.act).toBe('press');
    expect(got.reasons).toContain('PEOPLE');
  });
  it('아이의 수를 어른의 수로 옮겨도 걸린다', () => { expect(said('ko', swap('어른 4명', '어른 2명, 아이 4명'), adults('아이 4명')).act).toBe('press'); });
  it('짐도 한 숫자를 한 번만 쓴다', () => {
    const got = said('ko', swap('캐리어 4개', '큰 캐리어 4개, 작은 캐리어 4개'), (read) => { read.bags = n(4, '큰 캐리어 4개'); });
    expect(got.reasons).toContain('BAGS');
    expect(said('en', swap('4 suitcases', '4 suitcases and some backpacks')).reasons).toContain('BAGS');
    expect(said('en', swap('4 suitcases', '4 suitcases each')).reasons).toContain('EACH');
  });
  it.each<[Tongue, string]>([['en', 'We also have a baby.'], ['en', 'Our toddler will sit with us.'], ['en', 'Also my mother and a friend.'], ['ko', '그리고 아기가 있어요.'], ['ja', '赤ちゃんもいます。'], ['zh', '还有一个婴儿。']])('수 없이 적은 아이와 사람: %s %s', (tongue, more) => {
    const got = said(tongue, more);
    expect(got.act).toBe('press');
    expect(got.reasons).toContain('PEOPLE');
  });
  it('모두 옮겼으면 나간다', () => {
    const read = (r: Any) => { r.people = { adults: n(2, '2 adults'), children: n(2, '2 children'), total: n(4, '4 people') }; };
    expect(said('en', swap('4 people', '4 people (2 adults and 2 children, ages 12 and 4)'), read).act).toBe('auto');
    expect(said('en', (text) => `Price for 4 people\n${text}`).act).toBe('auto');
  });
});

describe('5, 6 날짜 후보와 바뀐 날짜', () => {
  const both = (a: [string, string], b: [string, string]) => (read: Any) => { read.trips = [a, b].map((date) => ({ ...read.trips[0], date: { value: date[0], words: date[1] } })); };
  it.each<[Tongue, string, string, Any]>([
    ['ko', '1월 20일', '3월 5일 또는 6일', both(['2027-03-05', '3월 5일'], ['2027-03-06', '6일'])], ['ko', '1월 20일', '3월 5일 또는 3월 6일', both(['2027-03-05', '3월 5일'], ['2027-03-06', '3월 6일'])],
    ['en', 'January 20, 2027', 'March 5 or March 6', both(['2027-03-05', 'March 5'], ['2027-03-06', 'March 6'])], ['en', 'January 20, 2027', 'March 5 or 6', both(['2027-03-05', 'March 5'], ['2027-03-05', 'March 5'])],
    ['ja', '1月20日', '3月5日か6日の', both(['2027-03-05', '3月5日'], ['2027-03-05', '3月5日'])], ['zh', '1月20日', '3月5日或者6日', both(['2027-03-05', '3月5日'], ['2027-03-05', '3月5日'])],
  ])('둘 가운데 하나는 이틀이 아니다: %s %s → %s', (tongue, from, to, patch) => {
    for (const read of [patch, (r: Any) => { patch(r); r.trips = r.trips.slice(0, 1); }]) {
      const got = said(tongue, (text) => text.replace(from, to), read);
      expect(got.act).toBe('press');
      expect(got.reasons).toContain('DATE_OR');
      expect(got.missing).toContain('date'); // 어느 날인지 묻는 글이 된다
      expect(got.result.days).toEqual([]);
    }
  });
  it.each<[Tongue, string]>([['ko', '25일로 바꿔 주세요.'], ['ko', '죄송해요, 다음 날로 할게요.'], ['en', 'Sorry, please make it the 25th.'], ['en', 'Actually the day after is better.'], ['en', 'Friday is better for us.'], ['en', 'Our dates are flexible.'], ['ja', '25日に変更してください。'], ['ja', '翌日でもいいです。'], ['zh', '改成25号。'], ['zh', '第二天也可以。']])('옛 날짜로 나가지 않는다: %s %s', (tongue, more) => {
    const got = said(tongue, more);
    expect(got.act).toBe('press');
    expect(got.reasons.length).toBeGreaterThan(0);
  });
});

describe('7 타는 때와 닿아야 하는 때', () => {
  const late = (tongue: Tongue, text: string, words: string, kind: string, from: string, to: string) => {
    const read = BASES[tongue][1]();
    read.trips = [trip(read.trips[0].date.words ? [read.trips[0].date.value, read.trips[0].date.words] : ['', ''], ['22:30', kind, words], from, to)];
    return judge(text, read, { language: tongue });
  };
  it.each<[Tongue, string, string, string, string]>([
    ['ko', '1월 20일 명동에서 인천공항으로 가요. 22:30까지 공항 도착해야 해요. 어른 4명, 캐리어 4개입니다.', '22:30', '명동', '인천공항'],
    ['en', 'Van from Myeongdong to Incheon airport on January 20, 2027. We must be at the airport by 22:30. 4 people, 4 suitcases.', '22:30', 'Myeongdong', 'Incheon airport'],
    ['en', 'Van from Myeongdong to Incheon airport on January 20, 2027. Our flight is at 22:30. 4 people, 4 suitcases.', '22:30', 'Myeongdong', 'Incheon airport'],
    ['en', 'Van from Myeongdong to Incheon airport on January 20, 2027, arriving at 22:30. 4 people, 4 suitcases.', '22:30', 'Myeongdong', 'Incheon airport'],
    ['ja', '1月20日に明洞から仁川空港まで。22時30分までに空港に着きたいです。大人4名、スーツケース4個です。', '22時30分', '明洞', '仁川空港'],
    ['zh', '1月20日从明洞到仁川机场，22:30前到达机场。4个人，4个行李箱。', '22:30', '明洞', '仁川机场'],
  ])('%s %s', (tongue, text, words, from, to) => {
    for (const kind of ['pickup', 'arrival']) {
      const got = late(tongue, text, words, kind, from, to);
      expect(got.act).not.toBe('auto');
      expect(got.rides[0].time).toBe('');
      expect(got.missing.map((item: Any) => item.what)).toContain('time'); // 몇 시에 타는지 묻는다
      expect(got.totalKRW).toBe(131_000); // 밤 요금을 붙이지 않는다
    }
  });
  it('비행기가 내리는 때와 태우러 갈 때는 그대로 읽는다', () => {
    const text = EN.replace('Pickup at 10:00', 'Our flight lands at 10:00');
    const read = EN_READ(); read.trips[0].time.kind = 'arrival';
    expect(judge(text, read).act).toBe('auto');
    expect(judge(text, EN_READ()).missing).toEqual([{ what: 'time', date: '' }]); // 도착을 픽업으로 옮겼다
    expect(judge(EN, read).missing).toEqual([{ what: 'time', date: '' }]); // 픽업을 도착으로 옮겼다
  });
  it('공항이 아닌 곳의 도착은 사람이 본다', () => {
    const read = EN_READ(); read.trips = [trip(['2027-01-20', 'January 20, 2027'], ['10:00', 'arrival', '10:00'], 'Seoul station', 'Haeundae')];
    const got = judge('Van from Seoul station to Haeundae on January 20, 2027. Our train arrives at 10:00. 4 people, 4 suitcases.', read);
    expect([got.act, got.reasons]).toEqual(['press', ['ARRIVAL']]);
  });
});

describe('8, 9 떠나는 곳, 들르는 곳, 가는 곳', () => {
  const at = (text: string, from: string, to: string, tongue: Tongue = 'en', stops: Any[] = []) => { const read = BASES[tongue][1](); read.trips[0] = { ...read.trips[0], from: { words: from }, to: { words: to }, stops }; return judge(text, read, { language: tongue }); };
  const tail = '\nDate: January 20, 2027\nPickup time 10:00\n4 people, 4 suitcases';
  it.each([
    ['Pickup: Myeongdong\nDrop-off: Incheon airport'], ['Pick-up location: Myeongdong\nDropoff location: Incheon airport'], ['Origin: Myeongdong\nDestination: Incheon airport'], ['Myeongdong → Incheon airport'], ['Myeongdong to Incheon airport'],
  ])('표기가 어떻든 거꾸로 옮기면 걸린다: %s', (head) => {
    expect([at(head + tail, 'Myeongdong', 'Incheon airport').act, at(head + tail, 'Incheon airport', 'Myeongdong').act]).toEqual(['auto', 'press']);
  });
  it('한국어와 일본어, 중국어의 표', () => {
    expect(at('출발: 명동\n도착: 인천공항\n1월 20일 오전 10시, 어른 4명, 캐리어 4개', '명동', '인천공항', 'ko').reasons).toEqual(['KOREAN']);
    expect(at('출발: 명동\n도착: 인천공항\n1월 20일 오전 10시, 어른 4명, 캐리어 4개', '인천공항', '명동', 'ko').reasons).toContain('PLACE');
    expect(at('お迎え場所：明洞\n目的地：仁川空港\n1月20日午前10時、大人4名、スーツケース4個', '仁川空港', '明洞', 'ja').reasons).toContain('PLACE');
    expect(at('上车地点：明洞\n目的地：仁川机场\n1月20日上午10点，4个人，4个行李箱', '仁川机场', '明洞', 'zh').reasons).toContain('PLACE');
  });
  it('어느 쪽인지 말이 전혀 없으면 사람이 본다', () => { expect(at(`Myeongdong, Incheon airport${tail}`, 'Myeongdong', 'Incheon airport').reasons).toContain('PLACE'); });
  it.each([
    ['Incheon airport → Hongdae → Myeongdong'], ['Incheon airport to Myeongdong, and Hongdae too'], ['From Incheon airport to Hongdae then Myeongdong'], ['From Incheon airport to Myeongdong, near Gwangjang Market'], ['From Incheon airport to Myeongdong. We visit Bukhansan.'], ['From Incheon airport to Myeongdong, passing Lotte Tower'],
  ])('빠뜨린 곳이 있으면 같은 요금 구역이라도 걸린다: %s', (head) => {
    expect(at(head + tail, 'Incheon airport', 'Myeongdong').act).toBe('press');
  });
  it('공항 → 홍대 → 명동 (한국어)', () => {
    const got = at('인천공항 → 홍대 → 명동\n1월 20일 오전 10시, 어른 4명, 캐리어 4개', '인천공항', '명동', 'ko');
    expect(got.reasons).toEqual(expect.arrayContaining(['PLACE', 'STOPS']));
  });
});

describe('10 투어도 같은 것을 본다', () => {
  const TOUR = 'How much is the DMZ tour on January 27? Our hotel is in Myeongdong. 4 people.';
  const tour = (more: string, patch: (read: Any) => void = () => {}) => {
    const read = reading({ service: 'tour', tour: { words: 'DMZ tour' }, trips: [trip(['2027-01-27', 'January 27'], ['', '', ''], 'Myeongdong', '')], people: { adults: [], children: [], total: n(4, '4 people') } });
    patch(read);
    return judge(`${TOUR} ${more}`, read);
  };
  it('바탕은 나간다', () => { expect(tour('').act).toBe('auto'); });
  it('짐이 많거나, 짐 이야기를 옮기지 않았으면', () => {
    expect(tour('We have 7 suitcases.', (read) => { read.bags = n(7, '7 suitcases'); }).reasons).toEqual(['BAGS_MANY']);
    expect(tour('We have 7 suitcases.').reasons).toContain('BAGS');
    expect(tour('We bring our luggage.').reasons).toContain('BAGS');
  });
  it('다른 시각에 태워 달라면', () => {
    for (const words of ['9:30', '09:30', '9:30 am']) {
      expect(tour(`Please pick us up at ${words}.`, (read) => { read.trips[0].time = { value: '09:30', kind: 'pickup', words }; }).reasons).toEqual(['TOUR_TIME']);
      expect(tour(`Please pick us up at ${words}.`).act).toBe('press');
    }
  });
  it('다른 곳에서 내려 달라면', () => {
    expect(tour('Please drop us off at Incheon airport.', (read) => { read.trips[0].to = { words: 'Incheon airport' }; }).reasons).toContain('TOUR_DROP');
    expect(tour('Please drop us off at Incheon airport.').reasons).toContain('PLACE');
  });
});

it.each<[Tongue, string]>([['en', 'At least 4 people, maybe more.'], ['en', 'And please bring us back.'], ['en', 'One of us uses a wheelchair.'], ['en', 'It may be 5 with my brother.'], ['ko', '인원은 아직 미정이에요.'], ['ja', '人数は未定です。'], ['zh', '人数还不确定。']])('아직 모른다는 말과 더 바라는 것: %s %s', (tongue, more) => {
  expect(said(tongue, more).act).toBe('press');
  expect(said(tongue, more).reasons.length).toBeGreaterThan(0);
});

it('사람이 쓰는 보통 글은 그대로 나간다', () => {
  const mail = 'Airport transfer inquiry\nHi there,\n\nMy name is Anna and I\'m visiting Korea with my family from Singapore. Could you let me know the price for a private transfer from Incheon Airport to Hongdae on January 20? Our flight ZZ642 lands at 10:00. We are 4 people with 4 suitcases.\n\nThank you!\nAnna';
  const read = EN_READ(); read.trips = [trip(['2027-01-20', 'January 20'], ['10:00', 'arrival', '10:00'], 'Incheon Airport', 'Hongdae')];
  expect(judge(mail, read, { names: ['Anna Test'] })).toMatchObject({ act: 'auto', reasons: [], totalKRW: 131_000 });
  expect(judge(mail, read)).toMatchObject({ act: 'press', reasons: ['UNSURE'] }); // 모르는 이름은 모르는 말이다
  const hotel = EN_READ(); hotel.trips = [trip(['2027-01-20', 'January 20'], ['10:00', 'pickup', '10:00'], 'Hotel Skypark Myeongdong', 'Haeundae Grand Hotel, Busan')];
  expect(judge('Hello! We need a van from Hotel Skypark Myeongdong to Haeundae Grand Hotel, Busan. January 20, pickup 10:00, 4 people, 4 suitcases.', hotel)).toMatchObject({ act: 'auto', totalKRW: 551_000 });
});

it('이동이 둘이면 견적은 눌러 보낸다', () => {
  const read = EN_READ();
  read.trips.push(trip(['2027-01-25', 'January 25'], ['09:00', 'pickup', '09:00'], 'Myeongdong', 'Incheon airport'));
  const got = judge(`${EN} Then from Myeongdong to Incheon airport on January 25, pickup at 09:00.`, read);
  expect(got.act).toBe('press');
  expect(got.reasons).toContain('TWO_RIDES');
  expect(got.totalKRW).toBe(262_000);
});

it('새 까닭에도 한국어 글이 있다', () => {
  for (const code of ['VEHICLE', 'CHANGED', 'EACH', 'VAGUE', 'DATE_OR', 'NUMBER_LEFT', 'TOUR_DROP', 'TWO_RIDES', 'ARRIVAL']) expect(AUTO_QUOTE_REASONS).toHaveProperty(code);
});
