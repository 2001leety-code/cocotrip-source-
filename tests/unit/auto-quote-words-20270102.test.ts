// 두 번째 PC 검수(2027-01-02) 뒤: 글의 모든 말을 알아들었을 때만 저절로 나간다. 모르는 말이 한 마디라도 있으면 눌러 보낸다. 지어낸 글만 쓴다.
import { describe, expect, it } from 'vitest';
import pricing from '../../src/data/pricing_spec.json';
import { AUTO_QUOTE_REASONS, judgeQuote } from '../../api/_shared/auto-quote.js';
import { parseReading, readFacts } from '../../api/_shared/auto-quote-read.js';
import { NOW, TODAY, reading } from '../helpers/auto-quote-inquiries';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const judge = (text: string, read: Any, { names = [], ...more }: Any = {}): Any => judgeQuote(readFacts(parseReading(JSON.stringify(read)), text, TODAY, { names, subject: true }), { nowMs: NOW, language: 'en', spec: pricing, flags: { transferEnabled: true, discountV2: true }, days: { blocked: [], busy: [] }, ...more });
const n = (count: number, words: string) => [{ count, words }];
const all = (count: number, words: string) => ({ adults: [], children: [], total: n(count, words) });
const grown = (count: number, words: string) => ({ adults: n(count, words), children: [], total: [] });
const trip = (date: [string, string], time: [string, string, string], from: string, to: string) => ({ date: { value: date[0], words: date[1] }, time: { value: time[0], kind: time[1], words: time[2] }, from: { words: from }, to: { words: to }, stops: [] });

const EN = 'Hello, how much is a van from Incheon airport to Myeongdong on January 20, 2027? Pickup at 10:00, 4 people, 4 suitcases.';
const EN_READ = () => reading({ trips: [trip(['2027-01-20', 'January 20, 2027'], ['10:00', 'pickup', '10:00'], 'Incheon airport', 'Myeongdong')], people: all(4, '4 people'), bags: n(4, '4 suitcases') });
const JA = '1月20日午前10時に仁川空港から明洞まで、大人4名、スーツケース4個です。料金を教えてください。';
const JA_READ = () => reading({ trips: [trip(['2027-01-20', '1月20日'], ['10:00', 'pickup', '午前10時'], '仁川空港', '明洞')], people: grown(4, '大人4名'), bags: n(4, 'スーツケース4個') });
const ZH = '您好，1月20日上午10点从仁川机场到明洞，4个人，4个行李箱，多少钱？';
const ZH_READ = () => reading({ trips: [trip(['2027-01-20', '1月20日'], ['10:00', 'pickup', '上午10点'], '仁川机场', '明洞')], people: all(4, '4个人'), bags: n(4, '4个行李箱') });
const BASES = { en: [EN, EN_READ], ja: [JA, JA_READ], zh: [ZH, ZH_READ] } as const;
type Tongue = keyof typeof BASES;
function said(tongue: Tongue, change: string | ((text: string) => string), patch: (read: Any) => void = () => {}) {
  const [text, read] = BASES[tongue];
  const copy = read();
  patch(copy);
  return judge(typeof change === 'string' ? `${text} ${change}` : change(text), copy, { language: tongue });
}
const swap = (from: string, to: string) => (text: string) => { expect(text).toContain(from); return text.replace(from, to); };

describe('두 번째 검수의 열 가지가 다시 나가지 않는다', () => {
  it('1 번체로 쓴 다른 차', () => { for (const more of ['只要斯賓特。', '我們要賓士。']) expect(said('zh', more)).toMatchObject({ act: 'press', totalKRW: null, reasons: ['VEHICLE'] }); });
  it.each<[Tongue, string, string]>([['en', "We won't need a car seat.", 'car seat'], ['en', 'We will not need a car seat.', 'car seat'], ['ja', 'チャイルドシートは要りません。', 'チャイルドシート'], ['zh', '不必準備兒童座椅。', '兒童座椅']])('2 카시트가 필요 없다는 말에 더하지 않는다: %s %s', (tongue, more, words) => {
    for (const seats of [[], n(0, words), n(1, words)]) {
      const got = said(tongue, more, (read) => { read.childSeats = seats; });
      expect([got.childSeats, got.totalKRW]).toEqual([0, 131_000]);
      if (seats[0]?.count) expect(got.act).toBe('press');
    }
  });
  it.each(['We bring our own car seat.', 'A car seat is not really important.', 'Car seat optional.'])('2 가져오거나 애매한 카시트: %s', (more) => {
    expect(said('en', more, (read) => { read.childSeats = n(1, 'seat'); })).toMatchObject({ act: 'press', childSeats: 0, totalKRW: 131_000 });
  });
  it('3 한쪽을 전체로 옮기면', () => {
    const both = swap('4 people', '4 adults + 4 children');
    for (const people of [{ adults: [], children: n(4, '4 children'), total: n(4, '4 adults') }, { adults: n(4, '4 adults'), children: [], total: n(4, '4 adults') }, all(4, '4 adults + 4 children')]) expect(said('en', both, (read) => { read.people = people; }).act).toBe('press');
    const bags = said('en', swap('4 suitcases', '2 large suitcases, 2 small suitcases, 4 backpacks'), (read) => { read.bags = [...n(2, '2 large suitcases'), ...n(2, '2 small suitcases')]; });
    expect([bags.act, bags.reasons]).toEqual(['press', ['BAGS']]);
    expect(said('en', swap('4 suitcases', '2 large suitcases, 2 small suitcases, total 4 bags'), (read) => { read.bags = [...n(2, '2 large suitcases'), ...n(2, '2 small suitcases')]; }).act).toBe('auto');
  });
  it.each<[Tongue, string]>([['en', 'Another child will join.'], ['en', 'One more person is coming.'], ['ja', '友人も乗ります。'], ['ja', '母も一緒です。'], ['zh', '还有一位朋友。'], ['zh', '朋友也去。']])('4 더 온다는 말: %s %s', (tongue, more) => {
    const got = said(tongue, more);
    expect(got.act).toBe('press');
    expect(got.reasons).toContain('PEOPLE');
  });
  it.each<[Tongue, string, string, [string, string]]>([['en', 'January 20, 2027', '5 March or the following Friday', ['2027-03-05', '5 March']], ['en', 'January 20, 2027', '5 March or Saturday', ['2027-03-05', '5 March']], ['ja', '1月20日', '3月5日か翌日の', ['2027-03-05', '3月5日']], ['zh', '1月20日', '3月5日或第二天', ['2027-03-05', '3月5日']]])('5 "또는" 뒤가 요일이어도 되묻는다: %s %s', (tongue, from, to, date) => {
    const got = said(tongue, swap(from, to), (read) => { read.trips[0].date = { value: date[0], words: date[1] }; });
    expect(got.act).toBe('press');
    expect(got.missing).toContainEqual({ what: 'date', date: '' });
    expect(got.reasons).toContain('DATE_OR');
  });
  it.each<[Tongue, string]>([['ja', '前日の同じ時間でお願いします。'], ['ja', '一日早めてください。'], ['ja', '翌日でも大丈夫です。'], ['zh', '提前一天也行。'], ['zh', '改前一天。'], ['en', 'The day before would be better.'], ['en', 'One day later is fine too.']])('6 전날과 앞당김: %s %s', (tongue, more) => { expect(said(tongue, more).act).toBe('press'); });
  it.each<[Tongue, string, string, string]>([['en', 'Van from Incheon airport to our hotel in Myeongdong on January 20, 2027. We arrive at our hotel at 22:30. 4 people, 4 suitcases.', '22:30', 'our hotel in Myeongdong'], ['en', 'Van from Incheon airport to Myeongdong on January 20, 2027, arriving at Myeongdong at 22:30. 4 people, 4 suitcases.', '22:30', 'Myeongdong'],
    ['ja', '1月20日に仁川空港から明洞まで。22時30分にホテルに到着したいです。大人4名、スーツケース4個です。', '22時30分', '明洞'], ['zh', '1月20日从仁川机场到明洞，22:30到达酒店，4个人，4个行李箱。', '22:30', '明洞']])('7 숙소에 닿을 시각은 비행기가 내리는 시각이 아니다: %s %s', (tongue, text, words, to) => {
    const read = BASES[tongue][1]();
    read.trips = [trip([read.trips[0].date.value, read.trips[0].date.words], ['22:30', 'arrival', words], read.trips[0].from.words, to)];
    const got = judge(text, read, { language: tongue });
    expect(got.act).not.toBe('auto');
    expect(got.rides[0].time).toBe('');
    expect(got.totalKRW).toBe(131_000);
  });
  it('8 장소 뒤에 쓴 타는 곳과 내리는 곳', () => {
    for (const [text, tongue, from, to] of [['January 20, 2027 at 10:00, airport pickup and Myeongdong drop-off, 4 people, 4 suitcases.', 'en', 'airport', 'Myeongdong'], ['1月20日午前10時、仁川空港お迎え、明洞降車、大人4名、スーツケース4個', 'ja', '仁川空港', '明洞'], ['1月20日上午10点，仁川机场接机，明洞下车，4个人，4个行李箱', 'zh', '仁川机场', '明洞']] as Array<[string, Tongue, string, string]>) {
      const at = (a: string, b: string) => { const read = BASES[tongue][1](); read.trips[0].from = { words: a }; read.trips[0].to = { words: b }; return judge(text, read, { language: tongue }); };
      expect(at(to, from).reasons).toContain('PLACE');
      expect(at(from, to).reasons).not.toContain('PLACE');
    }
  });
  it.each<[Tongue, string, string]>([['en', 'Myeongdong', 'Hongdae and Myeongdong'], ['en', 'Myeongdong', 'Hongdae & Myeongdong'], ['ja', '明洞', '弘大と明洞'], ['zh', '明洞', '弘大和明洞']])('9 한 칸에 두 곳이면: %s %s → %s', (tongue, from, to) => {
    const got = said(tongue, (text) => `${text.replace(from, to)}`, (read) => { read.trips[0].to = { words: to }; });
    expect(got).toMatchObject({ act: 'press' });
    expect(got.reasons).toContain('PLACE');
  });
  it('10 투어에 쓰지 못한 시각이 있으면', () => {
    for (const kind of ['departure', 'pickup', 'arrival', '']) {
      const read = reading({ service: 'tour', tour: { words: 'DMZ tour' }, trips: [trip(['2027-01-27', 'January 27'], kind ? ['10:00', kind, '10:00'] : ['', '', ''], 'Myeongdong', '')], people: all(4, '4 people') });
      const got = judge('How much is the DMZ tour on January 27? We would like to depart at 10:00 from Myeongdong. 4 people.', read);
      expect(got.act).toBe('press');
      expect(got.reasons).toContain('TOUR_TIME');
    }
  });
});

describe('모르는 말이 한 마디라도 있으면 눌러 보낸다', () => {
  it.each<[Tongue, string]>([
    ['en', 'My cousin rides along.'], ['en', 'Make it a party of five if possible.'], ['en', 'Only if it is free.'], ['en', 'Unless it snows.'], ['en', 'We carry a surfboard box.'], ['en', 'Somebody will meet you.'], ['en', 'Our plans changed since.'], ['en', 'Ideally a roomy vehicle.'], ['en', 'Same again the next morning.'], ['en', 'Except the kids.'],
    ['en', 'We need a van and a car.'], ['en', 'With my family.'], ['en', 'Large van please.'], ['en', 'A small car is enough.'],
    ['en', 'Hmm.'], ['en', 'No.'], ['en', 'Xyzzy'], ['en', '👶'], ['en', '+ 1'], ['en', '~'], ['en', 'And then home.'], ['en', 'Merci beaucoup'], ['en', 'Cancel that.'], ['en', 'Not that day.'],
    ['ja', '犬用ケージもあります。'], ['ja', '少し増えるかもしれません。'], ['ja', '帰りも。'], ['ja', '後で変わります。'], ['ja', '大きめの車で。'], ['ja', 'やっぱりやめます。'], ['zh', '回程也要。'], ['zh', '可能多几个人。'], ['zh', '车要大一点。'], ['zh', '先不订。'], ['zh', '路上想吃饭。'],
  ])('%s %s', (tongue, more) => {
    const got = said(tongue, more);
    expect(got.act).toBe('press');
    expect(got.totalKRW === null || got.totalKRW === 131_000).toBe(true);
  });
  it('되묻는 글도 마찬가지다', () => {
    const read = () => { const r = EN_READ(); r.bags = []; return r; };
    const text = EN.replace(', 4 suitcases', '');
    expect(judge(text, read())).toMatchObject({ act: 'ask', missing: [{ what: 'bags', date: '' }] });
    expect(judge(`${text} Our cat sitter says hi.`, read()).act).toBe('press');
    expect(judge(`${text} Somebody else decides.`, read())).toMatchObject({ act: 'press', reasons: ['UNSURE'] });
  });
  it('값 안에 묻힌 말도 본다', () => {
    expect(said('en', swap('4 people', '4 noisy people'), (read) => { read.people = all(4, '4 noisy people'); }).reasons).toEqual(['UNSURE']);
    expect(said('en', swap('4 suitcases', '4 oversized suitcases'), (read) => { read.bags = n(4, '4 oversized suitcases'); }).reasons).toEqual(['UNSURE']);
    expect(said('en', swap('Myeongdong', 'Myeongdong without my wife'), (read) => { read.trips[0].to = { words: 'Myeongdong without my wife' }; }).act).toBe('press');
  });
  it('바탕 글의 낱말 하나를 모르는 말로 바꿔도 나가지 않는다', () => {
    const parts = EN.split(' ');
    for (let i = 0; i <= parts.length; i += 1) {
      const text = [...parts.slice(0, i), 'blorp', ...parts.slice(i)].join(' ');
      expect([text, judge(text, EN_READ()).act]).toEqual([text, 'press']);
    }
  });
  it('수를 다시 적은 것은 똑같은 말일 때만 같은 사람들이다', () => {
    expect(said('en', (text) => `Price for 4 people\n${text}`).act).toBe('auto');
    expect(said('en', (text) => `${text}\n4 guests`).reasons).toEqual(['PEOPLE']);
    expect(said('en', swap('4 people', '4 people and a family')).act).toBe('press');
  });
  it('편명 옆의 시각을 타는 시각으로 쓰지 않는다', () => { expect(said('en', swap('Pickup at 10:00', 'ZZ642 10:00')).missing).toEqual([{ what: 'time', date: '' }]); });
  it('어느 쪽으로 가는지 모르는 말', () => { expect(said('en', swap('from Incheon airport to Myeongdong', 'between Incheon airport and Myeongdong')).act).toBe('press'); });
  it('까닭에 한국어 글이 있다', () => { expect(AUTO_QUOTE_REASONS).toHaveProperty('UNSURE'); });
});

describe('아는 말만으로 뜻을 바꿔도 나가지 않는다', () => {
  const H = 'How much is a van from Incheon airport to Myeongdong on January 20, 2027?';
  const party = (rest: string) => `${H} Pickup at 10:00. ${rest}, 4 suitcases.`;
  const two = grown(2, '2 adults');
  it.each<[string, Any]>([['2 adults and a 4-year-old', two], ['2 adults and our 3-year-old and 5-year-old', two], ['For me and 4 people', all(4, '4 people')], ['I am travelling with 4 people', all(4, '4 people')], ['My 4 guests and I', all(4, '4 guests')], ['For my family and 4 guests', all(4, '4 guests')], ['4 people and our guests', all(4, '4 people')], ['4 people+', all(4, '4 people')], ['We need a van for 4 people and a car', all(4, '4 people')]])('사람: %s', (rest, people) => { expect(judge(party(rest), { ...EN_READ(), people }).act).toBe('press'); });
  it.each<[Tongue, string, string, Any]>([['ja', '大人4名', '大人2名と3歳', grown(2, '大人2名')], ['ja', '大人4名', '私たちと大人4名', grown(4, '大人4名')], ['ja', '大人4名', '家族と大人4名', grown(4, '大人4名')], ['zh', '4个人', '我和4个人', all(4, '4个人')], ['zh', '4个人', '2位大人，3岁和5岁', all(2, '2位大人')], ['zh', '4个人', '我们一家人和4位大人', all(4, '4位大人')]])('사람: %s %s → %s', (tongue, from, to, people) => { expect(said(tongue, swap(from, to), (read) => { read.people = people; }).act).toBe('press'); });
  it.each<[string, string, string, string, Tongue]>([
    ['Pickup: Myeongdong\nDrop-off: Incheon airport 10:00\nDate: January 20, 2027\n4 people, 4 suitcases', 'Myeongdong', 'Incheon airport', '10:00', 'en'], ['January 20, 2027. Incheon airport pickup, Myeongdong drop-off at 10:00. 4 people, 4 suitcases.', 'Incheon airport', 'Myeongdong', '10:00', 'en'],
    ['Van from Myeongdong to Incheon airport on January 20, 2027, 10:00 (ZZ642). 4 people, 4 suitcases.', 'Myeongdong', 'Incheon airport', '10:00', 'en'], ['From Incheon airport to Myeongdong\nDate: January 20, 2027\nFlight: ZZ642\nTime: 10:00\n4 people, 4 suitcases', 'Incheon airport', 'Myeongdong', '10:00', 'en'],
    ['From Myeongdong to Incheon airport 10:00 on January 20, 2027. 4 people, 4 suitcases.', 'Myeongdong', 'Incheon airport', '10:00', 'en'],
    ['Pickup: Incheon airport\nDrop-off: Myeongdong, arrival time 10:00\nDate: January 20, 2027\n4 people, 4 suitcases', 'Incheon airport', 'Myeongdong', '10:00', 'en'], ['Van from Incheon airport to Myeongdong on January 20, 2027, arriving at 10:00 into Myeongdong. 4 people, 4 suitcases.', 'Incheon airport', 'Myeongdong', '10:00', 'en'],
    ['1月20日从明洞出发，上午10点到仁川机场，4个人，4个行李箱，多少钱？', '明洞', '仁川机场', '上午10点', 'zh'], ['1月20日、お迎え：明洞\n目的地：仁川空港 午前10時\n大人4名、スーツケース4個', '明洞', '仁川空港', '午前10時', 'ja'],
  ])('닿을 시각과 비행기의 시각: %s', (text, from, to, words, tongue) => {
    for (const kind of ['pickup', 'arrival']) {
      const read = BASES[tongue][1]();
      read.trips = [trip([read.trips[0].date.value, read.trips[0].date.words], ['10:00', kind, words], from, to)];
      expect(judge(text, read, { language: tongue }).act).not.toBe('auto');
    }
  });
  it.each([`From Incheon airport to Myeongdong, January 20, 2027, pickup at 10:00.\n- Van for 4 people\n- Car for 4 people\n4 suitcases`, `We need a van for 4 people and a car for 4 suitcases from Incheon airport to Myeongdong on January 20, 2027. Pickup at 10:00.`, `${EN} And an airport transfer.`, `${EN} Private transfer please.`])('차와 이동은 한 번만 말한다: %s', (text) => { expect(judge(text, EN_READ()).act).toBe('press'); });
  it.each<[Tongue, string]>([['ja', '空港送迎もお願いします。'], ['ja', '専用車をお願いします。送迎をお願いします。'], ['zh', '要接送。要包车。']])('차와 이동은 한 번만 말한다: %s %s', (tongue, more) => { expect(said(tongue, more).act).toBe('press'); });
  it.each(['DMZ and Bukchon tour', 'half-day DMZ tour', 'DMZ afternoon tour', 'DMZ tour and airport drop-off', 'DMZ overnight tour', 'DMZ tour and a private tour', 'DMZ tour and an airport transfer'])('투어 이름에 묻힌 말: %s', (words) => {
    const text = `How much is the ${words} for 4 people on January 27, 2027? We are staying in Myeongdong.`;
    for (const copied of [words, 'DMZ', 'DMZ tour'].filter((item) => text.includes(item))) expect(judge(text, reading({ service: 'tour', tour: { words: copied }, trips: [trip(['2027-01-27', 'January 27, 2027'], ['', '', ''], 'Myeongdong', '')], people: all(4, '4 people') })).act).toBe('press');
  });
  it('투어의 비행기 시각은 출발 시각과 같아도 사람이 본다', () => {
    const read = reading({ service: 'tour', tour: { words: 'DMZ tour' }, trips: [trip(['2027-01-27', 'January 27, 2027'], ['09:00', 'arrival', '09:00'], 'Myeongdong', '')], people: all(4, '4 people') });
    expect(judge('How much is the DMZ tour for 4 people on January 27, 2027? We are staying in Myeongdong. Our flight arrives at 09:00.', read).reasons).toContain('TOUR_TIME');
  });
  it.each(['Hongdae, Myeongdong', 'Hongdae / Myeongdong', 'our hotels in Myeongdong', 'Myeongdong again', 'Myeongdong late evening', 'Myeongdong to Hongdae'])('한 칸에 묻힌 말: %s', (words) => { expect(said('en', swap('Myeongdong', words), (read) => { read.trips[0].to = { words }; }).act).toBe('press'); });
  it('시를 덧붙인 곳은 한 곳이다', () => { expect(said('en', swap('Myeongdong', 'our hotel in Myeongdong, Seoul'), (read) => { read.trips[0].to = { words: 'our hotel in Myeongdong, Seoul' }; }).act).toBe('auto'); });
  it('공항 옆의 호텔은 공항이 아니다', () => {
    expect(said('en', swap('from Incheon airport', 'from our hotel near Incheon airport')).act).toBe('press');
    expect(said('en', swap('from Incheon airport', 'from our hotel at Incheon airport')).act).toBe('press');
    expect(said('ja', swap('仁川空港から', '仁川空港のホテルから')).act).toBe('press');
  });
  it.each(['We need a baby seat and a booster seat.', 'A child seat and boosters please.', 'Child seat?', 'Child seats please.'])('카시트가 하나인지 모르는 말: %s', (more) => { expect(said('en', more, (read) => { read.childSeats = n(1, 'seat'); }).act).toBe('press'); });
  it.each<[string, Any[]]>([['4 checked and two carry-ons', n(4, '4 checked')], ['4 suitcases and luggage', n(4, '4 suitcases')], ['2 large suitcases, 2 small suitcases and 4 backpacks total price please', [...n(2, '2 large suitcases'), ...n(2, '2 small suitcases')]]])('짐: %s', (words, bags) => { expect(said('en', swap('4 suitcases', words), (read) => { read.bags = bags; }).act).toBe('press'); });
  it.each<[Tongue, string]>([['en', 'Our flights are ZZ642 and ZZ700.'], ['en', 'Date: January 20, 2027?'], ['ja', '荷物もあります。'], ['zh', '还有行李。']])('그 밖: %s %s', (tongue, more) => { expect(said(tongue, more).act).toBe('press'); });
});

describe('사람이 쓰는 보통 글은 그대로 나간다', () => {
  const arrive = (date: [string, string], time: [string, string], from: string, to: string, people: Any, bags: Any[], more: Any = {}) => reading({ trips: [trip(date, [time[0], 'arrival', time[1]], from, to)], people, bags, ...more });
  const MAILS: Array<[string, Any, Any?]> = [
    [EN, EN_READ()], [JA, JA_READ(), { language: 'ja' }], [ZH, ZH_READ(), { language: 'zh' }],
    ['Airport pickup\nHi, could you please let me know the price for a private transfer from Incheon Airport Terminal 1 to Hongdae on 20 January 2027? Our flight ZZ642 arrives at 15:30. We are 2 adults with 2 large suitcases. Thank you!', arrive(['2027-01-20', '20 January 2027'], ['15:30', '15:30'], 'Incheon Airport Terminal 1', 'Hongdae', grown(2, '2 adults'), n(2, '2 large suitcases'))],
    ['Dear CocoTrip team,\n\nI would like to book a private van with driver from Myeongdong to Incheon airport on January 20, 2027. Please pick us up at 10:00. We are a family of 4 and we have 4 suitcases.\n\nBest regards,\nMina Test', reading({ trips: [trip(['2027-01-20', 'January 20, 2027'], ['10:00', 'pickup', '10:00'], 'Myeongdong', 'Incheon airport')], people: all(4, 'family of 4'), bags: n(4, '4 suitcases') }), { names: ['Mina Test'] }],
    ['Quote request\nDate: January 20, 2027\nPickup time: 10:00\nPickup: Incheon airport\nDrop-off: Myeongdong\nPassengers: 4\nLuggage: 4 suitcases', reading({ trips: [trip(['2027-01-20', 'January 20, 2027'], ['10:00', 'pickup', '10:00'], 'Incheon airport', 'Myeongdong')], people: all(4, 'Passengers: 4'), bags: n(4, '4 suitcases') })],
    ['お見積もりのお願い\nこんにちは。1月20日、フライトZZ702が15時30分に到着します。仁川空港から明洞のホテルまで、大人2名、スーツケース2個です。料金はいくらですか？よろしくお願いします。', arrive(['2027-01-20', '1月20日'], ['15:30', '15時30分'], '仁川空港', '明洞のホテル', grown(2, '大人2名'), n(2, 'スーツケース2個')), { language: 'ja' }],
    ['你好，請問1月20日從仁川機場到弘大的接送費用是多少？航班ZZ162，15:30抵達。我們2位大人，2個行李箱。謝謝！', arrive(['2027-01-20', '1月20日'], ['15:30', '15:30'], '仁川機場', '弘大', all(2, '2位大人'), n(2, '2個行李箱')), { language: 'zh' }],
    ['DMZ tour\nHello! How much is the DMZ tour for 4 people on January 27, 2027? We are staying in Myeongdong. Thanks!', reading({ service: 'tour', tour: { words: 'DMZ tour' }, trips: [trip(['2027-01-27', 'January 27, 2027'], ['', '', ''], 'Myeongdong', '')], people: all(4, '4 people') })],
    [EN.replace('suitcases.', 'suitcases. What is included and how can we pay?'), { ...EN_READ(), asks: ['included', 'payment'] }],
  ];
  it.each(MAILS)('%s', (text, read, more = {}) => {
    const facts = readFacts(parseReading(JSON.stringify(read)), text, TODAY, { names: more.names, subject: true });
    expect([facts.unknown, facts.odd]).toEqual(['', []]);
    expect(judge(text, read, more)).toMatchObject({ act: 'auto', reasons: [] });
  });
  it('물은 것을 AI 가 옮기지 않았으면 눌러 보낸다', () => { expect(judge(EN.replace('suitcases.', 'suitcases. What is included?'), EN_READ()).act).toBe('press'); });
});
