// 세 번째 검수(2027-01-02 저녁)에서 나온 글: 아는 말뿐이어도 사실이 제자리에 없으면 저절로 나가지 않는다. 지어낸 글만 쓴다.
import { describe, expect, it } from 'vitest';
import pricing from '../../src/data/pricing_spec.json';
import { judgeQuote } from '../../api/_shared/auto-quote.js';
import { parseReading, readFacts } from '../../api/_shared/auto-quote-read.js';
import { NOW, TODAY, reading } from '../helpers/auto-quote-inquiries';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const n = (count: number, words: string) => ({ count, words });
const F = 'Incheon airport', G = 'Myeongdong', C = 'January 20, 2027', P = ['10:00', 'pickup', '10:00'];
const V = 'Van from Incheon airport to Myeongdong on January 20, 2027.\nPickup at 10:00.', S4 = [n(4, '4 suitcases')], P4 = [n(4, '4 people')], E: Any = { f: F, t: G, tm: P, p: P4, b: S4 };
const JA: Any = { f: '仁川空港', t: '明洞', tm: ['10:00', 'pickup', '午前10時'], a: [n(4, '大人4名')], b: [n(4, 'スーツケース4個')] };
const ZH: Any = { f: '仁川机场', t: '明洞', tm: ['10:00', 'pickup', '上午10点'], p: [n(4, '4个人')], b: [n(4, '4个行李箱')] };
const TOUR: Any = { tour: 'DMZ tour', day: '2027-01-27', d: 'January 27, 2027', f: G, tm: ['', '', ''], p: P4 };
/** o = AI 가 그럴듯하게 옮겨 적은 것. 틀리게 옮긴 것도 일부러 넣는다. */
function judge(language: string, text: string, o: Any, subject = true): Any {
  const read = reading({ service: o.tour ? 'tour' : 'transfer', tour: o.tour ? { words: o.tour } : null,
    trips: [{ date: { value: o.day || '2027-01-20', words: o.d || (language === 'en' ? C : '1月20日') }, time: { value: o.tm[0], kind: o.tm[1], words: o.tm[2] }, from: { words: o.f }, to: { words: o.t || '' }, stops: [] }],
    people: { adults: o.a || [], children: o.c || [], total: o.p || [] }, bags: o.b || [], childSeats: o.s || [], asks: [] });
  return judgeQuote(readFacts(parseReading(JSON.stringify(read)), text, TODAY, { names: o.names || [], subject }), { nowMs: NOW, language, spec: pricing, flags: { transferEnabled: true, discountV2: true }, days: { blocked: [], busy: [] }, routes: [] } as Any);
}
/** 시각의 종류를 어느 쪽으로 옮겼든, 첫 줄이 제목이든 아니든 값이 저절로 나가지 않는다. */
const notSent = (language: string, text: string, o: Any) => {
  for (const kind of o.tm[0] ? ['pickup', 'arrival', 'departure'] : ['']) for (const subject of [true, false]) expect([kind, subject, judge(language, text, { ...o, tm: [o.tm[0], kind, o.tm[2]] }, subject).act]).not.toEqual([kind, subject, 'auto']);
};
const show = (text: string) => text.replace(/\n/g, ' / ');

const CODEX: [string, string, string, Any][] = [
  ['1', 'en', '1. 4pax, 2 suitcases\n2. 4pax, 3 suitcases\nVan from Incheon airport to Myeongdong on January 20, 2027.\nPickup at 10:00. How much?',{...E,p:[n(4,'4pax')],b:[n(2,'2 suitcases'),n(3,'3 suitcases')]}],
  ['2', 'ja', '便名：KE706\n日付：1月20日\nお迎え場所：仁川空港\n降車場所：明洞のホテル（22時30分着を希望します）\n大人4名、スーツケース4個です。料金を教えてください。',{f:'仁川空港',t:'明洞のホテル',tm:['22:30','arrival','22時30分'],a:[n(4,'大人4名')],b:[n(4,'スーツケース4個')]}],
  ['3a', 'en', 'How much for Myeongdong drop-off on January 20, 2027 at 22:30 from Incheon airport?\n4 people, 4 suitcases.',{...E,tm:['22:30','pickup','22:30']}],
  ['3b', 'zh', '1月20日从仁川机场出发，目的地：明洞的酒店（22:30到达）。\n4个人，4个行李箱，请问多少钱？',{f:'仁川机场',t:'明洞的酒店',tm:['22:30','arrival','22:30'],p:[n(4,'4个人')],b:[n(4,'4个行李箱')]}],
  ['4a', 'en', V+'\nPassengers: 7 adults and I.\n4 suitcases. How much?',{...E,p:[],a:[n(7,'7 adults')]}],
  ['4a2', 'en', V+'\nPassengers: 7 adults and I.\n How much?',{...E,p:[],a:[n(7,'7 adults')],b:[]}],
  ['4b', 'en', V+'\n7 adults, 4 suitcases.\nWe need a child seat for our 3-year-old.',{...E,p:[],a:[n(7,'7 adults')],s:[n(1,'child seat')]}],
  ['5a', 'en', V+'\n4 adults + 2 seniors + 2 children.\n4 suitcases. Price?',{...E,p:[n(4,'4 adults')],a:[n(2,'2 seniors')],c:[n(2,'2 children')]}],
  ['5b', 'en', V+' 4 people.\nWe have 2 suitcases and 1 backpack, 3 bags in total.',{...E,b:[n(2,'2 suitcases'),n(1,'1 backpack'),n(3,'3 bags in total')]}],
  ['6', 'en', V+' 4 people.\nWe bring 4 suitcases, 1 backpack and 1 car seat.\nHow much?',{...E,b:[n(4,'4 suitcases'),n(1,'1 backpack')],s:[n(1,'1 car seat')]}],
  ['7', 'en', 'From Incheon airport to Myeongdong on January 20, 2027.\nPickup at 10:00.\n3 adults and 1 child, 4 suitcases.\nChild seat:\nNo\nThank you,\nHana No',{...E,p:[],a:[n(3,'3 adults')],c:[n(1,'1 child')],s:[n(1,'Child seat')],names:['Hana No']}],
  ['8', 'zh', '您好，1月20日上午10点从仁川机场到明洞，4个人，4个行李箱。\n我想预订商务车，请问多少钱？',{f:'仁川机场',t:'明洞',tm:['10:00','pickup','上午10点'],p:[n(4,'4个人')],b:[n(4,'4个行李箱')]}],
  ['9', 'en', 'Please quote a van.\nWe are staying in Myeongdong.\nOur flight KE123 is from Incheon airport on January 20, 2027.\nPlease pick us up at 10:00.\n4 people, 4 suitcases.',E],
  ['10a', 'en', '1. Van from Incheon airport to our hotel in Myeongdong\n2. Car from Incheon airport to our Airbnb in Myeongdong\nDate: January 20, 2027\nPickup time: 10:00\n4 people, 4 suitcases',E],
  ['10b', 'en', 'Please quote a van from Incheon airport to our hotel and to our Airbnb in Myeongdong on January 20, 2027.\nOur hotel is in Myeongdong.\nPickup at 10:00. 4 people, 4 suitcases.',E],
  ['11a', 'zh', '您好，1月20日晚上12点从仁川机场到明洞，4个人，4个行李箱，请问多少钱？',{f:'仁川机场',t:'明洞',tm:['12:00','pickup','晚上12点'],p:[n(4,'4个人')],b:[n(4,'4个行李箱')]}],
  ['11b', 'ja', '1月20日夜の12時に仁川空港から明洞まで、大人4名、スーツケース4個です。料金はいくらですか？',{f:'仁川空港',t:'明洞',tm:['12:00','pickup','夜の12時'],a:[n(4,'大人4名')],b:[n(4,'スーツケース4個')]}],
  ['12', 'ja', '3月4日の送迎\n日付：03/04/2027（土）\n仁川空港から明洞まで\nお迎え時間：午前10時\n大人4名、スーツケース4個です。\n料金を教えてください。',{day:'2027-03-04',d:'3月4日',f:'仁川空港',t:'明洞',tm:['10:00','pickup','午前10時'],a:[n(4,'大人4名')],b:[n(4,'スーツケース4個')]}],
  ['13', 'en', 'How much is the DMZ tour for 4 people?\nWe are staying in Myeongdong.\nOur flight departs at 09:00 on January 27, 2027.',{tour:'DMZ tour',day:'2027-01-27',d:'January 27, 2027',f:G,tm:['09:00','departure','09:00'],p:P4}],
];
describe('세 번째 검수에서 나온 글', () => {
  it.each(CODEX.map(([id, language, text, o]) => [`${id} ${show(text)}`, language, text, o] as const))('%s', (_, language, text, o) => notSent(language, text, o));
});

const held = (language: string, base: Any, rows: [string, Any?][]) => it.each(rows.map(([text, more]) => [show(text), text, { ...base, ...more }] as const))('%s', (_, text, o) => notSent(language, text, o));
const R = `from ${F} to ${G} on ${C}, pickup at 10:00`;
const late = (time: string): Any => ({ tm: [time, '', time] });
const SEVEN = { p: [], a: [n(7, '7 adults')] };
const ONE_CHILD = { p: [], a: [n(3, '3 adults')], c: [n(1, '1 child')], s: [n(1, 'child seat')] };

describe('사람과 짐은 꼭 한 번 적힌 수만 안다', () => {
  held('en', E, [
    ...['4pax\n4pax', '4pax, 4pax', '4ppl\n4ppl', 'Group: 4 people\nGroup: 4 people', '4 people (4 people)'].map((who): [string, Any] => [`Van ${R}.\n${who}\n4 suitcases`, { p: [n(4, /^\w*: /.test(who) ? '4 people' : who.split(/[\n,(]/)[0].trim())] }]),
    ...['7 adults and I.', '7 adults plus I.', '7 adults & me.', '7 adults, and the baby.', '7 adults; I.', '7 adults\nI', '7 adults (I)', '7 adults and we.', '7 adults and your driver.', 'I, 7 adults.', 'Me and 7 adults.'].map((who): [string, Any] => [`Van ${R}. ${who} 4 suitcases.`, SEVEN]),
    [`4 person van ${R}. 4 suitcases.`, { p: [n(4, '4 person')] }], [`Van ${R}. 4 people.\n4 suitcases\n4 suitcases`],
  ]);
  held('zh', ZH, ['4个人和我', '我和4个人', '4个人加我', '4个人，我', '4个人/车', '4个人加一'].map((who): [string] => [`1月20日上午10点从仁川机场到明洞，${who}，4个行李箱，多少钱？`]));
  held('ja', JA, ['大人4名と私', '私と大人4名', '大人4名、自分'].map((who): [string] => [`1月20日午前10時に仁川空港から明洞まで、${who}、スーツケース4個です。`]));
  it('메일의 제목이 같은 수를 한 번 되풀이한 것은 안다. 제목이 없는 글이면 모른다', () => {
    const text = `Van for 4 people\nFrom ${F} to ${G} on ${C}, pickup at 10:00. 4 people, 4 suitcases.`;
    expect([judge('en', text, E).act, judge('en', text, E, false).act]).toEqual(['auto', 'press']);
  });
});

describe('시각은 무엇인지 말한 자리에서만 안다', () => {
  const Q = `How much is a van from ${F} to ${G} on ${C}?`;
  held('en', E, [
    ...['We arrive at our hotel at 22:30.', 'We land in Myeongdong at 22:30.', 'Myeongdong 22:30.', 'To Myeongdong 22:30.', '22:30 to Myeongdong.', 'Dropoff 22:30.', 'Our flight is at 22:30.', 'KE123 22:30.', 'Our flight leaves at 22:30.', 'To be there at 22:30.', '22:30.'].map((when): [string, Any] => [`${Q} ${when} 4 people, 4 suitcases.`, late('22:30')]),
    ...['Drop-off: Myeongdong (22:30)', 'Drop-off: Myeongdong\nTime: 22:30', 'Drop-off: Myeongdong, landing 22:30', 'Destination: Myeongdong\nArrival: 22:30'].flatMap((cell) => ['', '\nFlight: KE123'].map((more): [string, Any] => [`Pickup: ${F}\nDate: ${C}\n${cell}\n4 people, 4 suitcases.${more}`, late('22:30')])),
    [`Van to Gangneung for ${C} at 10:00, from ${G}. 4 people, 4 suitcases.`, { f: G, t: 'Gangneung' }], [`KE706 on ${C}, start 10:00. Van from ${G} to ${F}. 4 people, 4 suitcases.`, { f: G, t: F }],
  ]);
  held('ja', { ...JA, tm: ['22:30', '', '22時30分'] }, ['降車場所：明洞\n到着時間：22時30分', '降車場所：明洞（22時30分着）', '降車場所：明洞\n時間：22時30分'].map((cell): [string] => [`便名：KE706\n日付：1月20日\nお迎え場所：仁川空港\n${cell}\n大人4名、スーツケース4個です。`]));
  held('zh', { ...ZH, tm: ['22:30', '', '22:30'] }, ['目的地：明洞，22:30', '目的地：明洞\n到达时间：22:30', '下车地点：明洞（22:30抵达）'].map((cell): [string] => [`航班：KE706\n日期：1月20日\n上车地点：仁川机场\n${cell}\n4个人，4个行李箱，多少钱？`]));
  held('en', TOUR, [
    ...['We land at 09:00.', 'Our flight departs at 09:00.', 'We leave at 09:00.', '09:00'].map((when): [string, Any] => [`How much is the DMZ tour on January 27, 2027 for 4 people? We stay in ${G}. ${when}`, { tm: ['09:00', '', '09:00'] }]),
    [`How much is the DMZ tour for 4 people? We stay in ${G}. Our flight KE123 is on January 27, 2027.`],
  ]);
  it.each([['zh', '晚上12点', ZH], ['zh', '12点', ZH], ['zh', '凌晨12点', ZH], ['ja', '夜の12時', JA], ['ja', '夜12時', JA], ['ja', '午後12時', JA], ['ja', '0時', JA]] as const)('%s %s 는 언제인지 다시 묻는다', (language, when, base) => {
    const text = language === 'zh' ? `1月20日${when}从仁川机场到明洞，4个人，4个行李箱，多少钱？` : `1月20日${when}に仁川空港から明洞まで、大人4名、スーツケース4個です。いくらですか？`;
    for (const value of ['12:00', '00:00']) { const got = judge(language, text, { ...base, tm: [value, 'pickup', when] }); expect(got.act).not.toBe('auto'); expect(got.missing.map((item: Any) => item.what)).toContain('time'); }
  });
  it('낮 12시라고 적었으면 안다', () => {
    expect(judge('en', `Van from ${F} to ${G} on ${C}, pickup at 12:00 pm. 4 people, 4 suitcases.`, { ...E, tm: ['12:00', 'pickup', '12:00 pm'] }).act).toBe('auto');
    expect(judge('ja', '1月20日正午に仁川空港から明洞まで、大人4名、スーツケース4個です。', { ...JA, tm: ['12:00', 'pickup', '正午'] }).act).toBe('auto');
  });
});

describe('카시트, 차, 곳', () => {
  held('en', E, [
    ...['We have a child seat.', 'We bring a child seat.', 'We travel with a child seat.', 'A child seat.', 'Child seat is ok.', 'We need a child seat? No.', 'Please include a child seat only if it is free.', 'with a child seat of our own', 'Child seat:\nNo', 'With a child seat in it?'].map((seat): [string, Any] => [`Van ${R}. 3 adults and 1 child, 4 suitcases. ${seat}`, { ...ONE_CHILD, s: [n(1, /child seat/i.exec(seat)![0])] }]),
    ...['van hire', 'car hire', 'charter van', 'chartered car', 'van rental', 'vehicle hire with driver'].map((car): [string] => [`How much is a ${car} ${R}? 4 people, 4 suitcases.`]),
    ...['1. Van\n2. Car', '1) Van\n2) Van', 'Van 1\nVan 2', '(1) van (2) car', 'a) van\nb) car', '① van\n② van', 'Van and van', 'Van; car'].flatMap((cars): [string][] => [[`${cars}\n${R}. 4 people, 4 suitcases.`], [`Van ${R}. 4 people, 4 suitcases.\n${cars}`]]),
    ...[`KE123 from ${F}.`, `Our flight: from ${F}.`, `We fly out of ${F}.`, `Our flight leaves ${F}.`].map((flight): [string] => [`Please quote a van. ${flight} We are staying in ${G}. It is on ${C}. Pick us up at 10:00. 4 people, 4 suitcases.`]),
    ...['Hotel Haeundae Ulsan', 'Hotel Gangnam Cheonan', 'Hotel Jongno Gwangju'].map((to): [string, Any] => [`Van from ${F} to ${to} on ${C}, pickup at 10:00. 4 people, 4 suitcases.`, { t: to }]),
    [`Private car with driver from ${G} to Nami Island on ${C}, pickup at 10:00. 4 people, 4 suitcases.`, { f: G, t: 'Nami Island' }],
  ]);
  held('zh', ZH, [...['商务车', '商務車', '包车', '租车', '保姆车'].map((car): [string] => [`1月20日上午10点从仁川机场到明洞，${car}，4个人，4个行李箱，多少钱？`]), ['从金浦机场的航班1月20日上午10点到达，到明洞，4个人，4个行李箱，多少钱？', { f: '金浦机场' }]]);
  held('ja', JA, ['貸切車', 'チャーター車', 'ドライバー付きの車'].map((car): [string] => [`1月20日午前10時、仁川空港から明洞まで${car}をお願いします。大人4名、スーツケース4個です。`]));
  it('가격표에 있는 스프린터의 이름은 어느 나라 말이든 스타리아 값으로 나가지 않는다', () => {
    const { name_en: en, name_ja: ja, name_zh: zh } = (pricing as Any).vehicles.sprinter;
    notSent('en', `${en} ${R}. 4 people, 4 suitcases.`, E);
    notSent('ja', `1月20日午前10時に仁川空港から明洞まで${ja}をお願いします。大人4名、スーツケース4個です。`, JA);
    notSent('zh', `1月20日上午10点从仁川机场到明洞，${zh}，4个人，4个行李箱，多少钱？`, ZH);
  });
});

describe('또렷한 글은 그대로 나간다', () => {
  it.each([
    ['en', `Van ${R}. 4 people, 4 suitcases.`, E], ['en', `How much is a van from ${F} to ${G} on ${C} at 10:00? 4 people, 4 suitcases.`, E],
    ['en', `Airport pickup\nHi, we arrive at 10:00 on flight KE123. Van from ${F} to ${G} on ${C}. We are 4 people and we have 4 suitcases.`, { ...E, tm: ['10:00', 'arrival', '10:00'] }],
    ['en', `Van ${R}. 3 adults and 1 child, 4 suitcases. We need a child seat for our 3-year-old.`, { ...E, ...ONE_CHILD }],
    ['en', `Date: ${C}\nTime: 10:00\nPickup: ${F}\nDrop-off: ${G}\n4 people, 4 suitcases`, E],
    ['ja', '1月20日午前10時に仁川空港から明洞まで、大人4名、スーツケース4個です。いくらですか？', JA], ['zh', '您好，1月20日上午10点从仁川机场到明洞，4个人，4个行李箱，多少钱？', ZH],
    ['en', `How much is the DMZ tour on January 27, 2027 for 4 people? We stay in ${G}.`, TOUR],
  ] as [string, string, Any][])('%s %s', (language, text, o) => { const got = judge(language, text, o); expect([got.act, got.reasons]).toEqual(['auto', []]); });
});

describe('네 번째 검수 전에 직접 찾은 것: 아는 말뿐이지만 뜻이 다른 글', () => {
  const R = 'January 20, 2027', J27 = { ...TOUR };
  const ja: Any = { ...JA, tm: ['10:00', 'pickup', '10時'] };
  const LONG: [string, string, Any][] = [
    // 한국에 오는 날, 여행하는 날은 타는 날이 아니다
    ['en', 'How much is the DMZ tour for 4 people? We are visiting Korea on January 27, 2027. We are staying in Myeongdong.', J27],
    ['en', 'How much is the DMZ tour for 4 people? We are coming to Korea from Singapore on January 27, 2027. We are staying in Myeongdong.', J27],
    ['en', 'How much is the DMZ tour for 4 people? Our trip to Korea: January 27, 2027. We are staying in Myeongdong.', J27],
    ['ja', '韓国旅行は1月27日です。DMZツアーはいくらですか？大人4名、明洞のホテルに泊まります。', { ...J27, tour: 'DMZツアー', d: '1月27日', f: '明洞', p: [], a: [n(4, '大人4名')] }],
    ['zh', '您好，我们1月27日来韩国旅行，DMZ一日游多少钱？4个人，我们住在明洞的酒店。', { ...J27, tour: 'DMZ一日游', d: '1月27日', f: '明洞', p: [n(4, '4个人')] }],
    ['en', `We are coming to Korea on ${R}. How much is a van from our hotel in Myeongdong to Incheon airport? Pickup at 10:00. 4 people, 4 suitcases.`, { ...E, f: G, t: F }],
    // 비행기가 떠나온 날: 밤을 넘기면 다음 날 내린다
    ['en', `Hi, our flight KE082 from New York, ${R}. We land at 17:30. Van from Incheon airport to Myeongdong. 4 people, 4 suitcases.`, { ...E, tm: ['17:30', 'arrival', '17:30'] }],
    ['en', `Travelling to Korea from the USA on ${R}. We land at 17:30. How much is a van from Incheon airport to Myeongdong? 4 people, 4 suitcases.`, { ...E, tm: ['17:30', 'arrival', '17:30'] }],
    // 여행 내내 쓰는 차
    ['en', `How much is a car with driver in Korea? We land at Incheon airport on ${R} at 10:00. We are staying in Myeongdong. 4 people, 4 suitcases.`, { ...E, tm: ['10:00', 'arrival', '10:00'] }],
    ['en', `We need a private van for our vacation in South Korea. We land at Incheon airport on ${R} at 10:00. We are staying in Myeongdong. 4 people, 4 suitcases.`, { ...E, tm: ['10:00', 'arrival', '10:00'] }],
    ['ja', '韓国旅行の専用車を探しています。1月20日午前10時に仁川空港に到着します。明洞のホテルまで。大人4名、スーツケース4個です。', { ...JA, tm: ['10:00', 'arrival', '午前10時'] }],
    ['zh', '请问韩国旅游的专车多少钱？1月20日上午10点到达仁川机场，到明洞的酒店，4个人，4个行李箱。', { ...ZH, tm: ['10:00', 'arrival', '上午10点'] }],
    // 비행기의 시각일 수 있다
    ['en', `Van from Myeongdong to Incheon airport, pickup 10:00 flight KE123, ${R}. 4 people, 4 suitcases. How much?`, { ...E, f: G, t: F }],
    ['en', `Van from Myeongdong to Incheon airport, ${R}. Pickup: 10:00 (flight KE123). 4 people, 4 suitcases. How much?`, { ...E, f: G, t: F }],
    // 모두와 그 안의 사람을 함께 셌다
    ['en', `${V} 5 people (2 children). 4 suitcases.`, { ...E, p: [], a: [n(5, '5 people')], c: [n(2, '2 children')] }],
    ['en', `${V} 4 adults (2 seniors). 4 suitcases.`, { ...E, p: [], a: [n(4, '4 adults'), n(2, '2 seniors')] }],
    ['en', `${V} We are a family of 5, 2 kids. 4 suitcases.`, { ...E, p: [], a: [n(5, 'family of 5')], c: [n(2, '2 kids')] }],
    ['zh', '1月20日上午10点从仁川机场到明洞，一共5个人，2个小孩，4个行李箱，多少钱？', { ...ZH, p: [], a: [n(5, '5个人')], c: [n(2, '2个小孩')] }],
    ['en', `${V} 4 people. 3 bags (2 large, 1 small).`, { ...E, b: [n(3, '3 bags'), n(2, '2 large'), n(1, '1 small')] }],
    ['en', `${V} 4 people. 4 suitcases (2 large).`, { ...E, b: [n(4, '4 suitcases'), n(2, '2 large')] }],
    ['ja', '1月20日午前10時に仁川空港から明洞まで送迎をお願いします。大人4名〜、スーツケース4個です。', JA],
    // 오전인지 오후인지 모르는 시각
    ['ja', '1月20日3時に仁川空港に到着します。明洞まで送迎をお願いします。大人4名、スーツケース4個です。', { ...JA, tm: ['03:00', 'arrival', '3時'] }],
    ['ja', '仁川空港から明洞まで送迎をお願いします。1月20日、お迎え時間：4時。大人4名、スーツケース4個です。', { ...JA, tm: ['04:00', 'pickup', '4時'] }],
    // 다른 도시의 이름을 단 서울의 호텔
    ...['Andong Hotel, Seoul', 'Busan Hotel Seoul', 'Hotel Gyeongju Seoul', 'Nami Guesthouse, Seoul', 'Everland Hotel, Seoul', 'Gyeongju Hotel Busan'].map((t): [string, string, Any] => ['en', `Van from Incheon airport to ${t} on ${R}, pickup at 10:00. 4 people, 4 suitcases.`, { ...E, t }]),
  ];
  for (const [language, text, o] of LONG) it(show(text), () => notSent(language, text, o));

  const STILL: [string, string, Any][] = [
    ['en', `We are visiting Korea with my family. Van from Incheon airport to Myeongdong on ${R}, pickup at 10:00. 4 people, 4 suitcases. How much?`, E],
    ['en', `We are visiting Korea on January 27, 2027. How much is the DMZ tour on January 27, 2027 for 4 people? We are staying in Myeongdong.`, J27],
    ['en', `${V} 2 adults and 2 children. 2 suitcases and 1 backpack.`, { ...E, p: [], a: [n(2, '2 adults')], c: [n(2, '2 children')], b: [n(2, '2 suitcases'), n(1, '1 backpack')] }],
    ['ja', '1月20日10時に仁川空港に到着します。明洞のホテルまで送迎をお願いします。大人4名、スーツケース4個です。', { ...ja, tm: ['10:00', 'arrival', '10時'] }],
  ];
  for (const [language, text, o] of STILL) it(`그래도 저절로: ${show(text)}`, () => expect(judge(language, text, o)).toMatchObject({ act: 'auto' }));
});
