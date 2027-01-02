// 세 번째 검수에 보내기 전에 스스로 해 본 시험(2027-01-02): 아는 말만으로도 뜻이 달라지는 글은 저절로 나가지 않는다. 지어낸 글만 쓴다.
import { describe, expect, it } from 'vitest';
import pricing from '../../src/data/pricing_spec.json';
import { judgeQuote } from '../../api/_shared/auto-quote.js';
import { parseReading, readFacts } from '../../api/_shared/auto-quote-read.js';
import { NOW, TODAY, reading } from '../helpers/auto-quote-inquiries';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const n = (count: number, words: string) => [{ count, words }];
const F = 'Incheon airport', G = 'Myeongdong', C = 'January 20, 2027', P4 = '4 people, 4 suitcases';
const BASE: Record<string, Any> = {
  en: { d: C, tm: ['10:00', 'pickup', '10:00'], f: F, t: G, p: n(4, '4 people'), b: n(4, '4 suitcases') },
  ja: { d: '1月20日', tm: ['10:00', 'pickup', '午前10時'], f: '仁川空港', t: '明洞', a: n(4, '大人4名'), b: n(4, 'スーツケース4個') },
  zh: { d: '1月20日', tm: ['10:00', 'pickup', '上午10点'], f: '仁川机场', t: '明洞', p: n(4, '4个人'), b: n(4, '4个行李箱') },
};
/** AI 가 글의 낱말을 그럴듯하게 옮겨 적은 것. 틀리게 옮긴 것도 일부러 넣는다. */
function judge(language: string, text: string, patch: Any = {}): Any {
  const o = { ...BASE[language], ...patch };
  const read = reading({ service: o.tour ? 'tour' : 'transfer', tour: o.tour ? { words: o.tour } : null,
    trips: [{ date: { value: o.day || '2027-01-20', words: o.d }, time: { value: o.tm[0], kind: o.tm[1], words: o.tm[2] }, from: { words: o.f }, to: { words: o.t }, stops: [] }],
    people: { adults: o.a || [], children: o.c || [], total: o.p || [] }, bags: o.b || [], childSeats: o.s || [], asks: [] });
  return judgeQuote(readFacts(parseReading(JSON.stringify(read)), text, TODAY, { names: patch.names || [], subject: patch.subject ?? true }), { nowMs: NOW, language, spec: pricing, flags: { transferEnabled: true, discountV2: true }, days: { blocked: [], busy: [] }, routes: [] } as Any);
}
const BACK = { f: G, t: F };
const ROAD = `From ${F} to ${G} on ${C}, pickup at 10:00. ${P4}.`;
const TWO = { p: [], a: n(2, '2 adults'), c: n(2, '2 children') };
const ASK = `How much is a van from ${F} to ${G} on ${C}? Pickup at 10:00.`;
const cell = (to: string, from = F) => `Pickup: ${from}\nDrop-off: ${to}\nDate: ${C}\nPickup time: 10:00\n${P4}`;
const tour = (words: string, patch: Any = {}) => ({ tour: words, f: G, t: '', tm: ['', '', ''], day: '2027-01-27', d: 'January 27, 2027', b: [], ...patch });
const held = (cases: [string, Any?][], language = 'en') => it.each(cases.map(([text, patch]) => [text.replace(/\n/g, ' / '), text, patch] as const))('%s', (_, text, patch) => { for (const subject of [true, false]) expect(judge(language, text, { ...patch, subject }).act).toBe('press'); });

describe('차 두 대는 한 대 값으로 나가지 않는다', () => {
  held([
    [`Hi, we need a van and a car from ${F} to ${G}\n${C}, pickup at 10:00\n${P4}`], [`Van and car\n${ROAD}`], [`- Van\n- Car\n${ROAD}`],
    [`Airport transfer and private car with driver\n${ROAD} How much?`], [`We need a Staria and a van from ${F} to ${G} on ${C}. Pickup at 10:00, ${P4}.`],
    [`We need a Staria for 4 people and a car for 4 suitcases from ${F} to ${G} on ${C}. Pickup at 10:00.`], [`We need a 9-seater and a van from ${F} to ${G} on ${C}. Pickup at 10:00, ${P4}.`],
    [`Vehicle: Staria\nVehicle: van\n${ROAD}`], [`Private van from ${F} to ${G}\n${C}, pickup at 10:00\n${P4}\nAnd an airport transfer please.`],
    [`We need a Van and a car from ${F} to ${G} on ${C}. Pickup at 10:00, ${P4}.\nVan Testson`, { names: ['Van Testson'] }],
  ]);
  held([['専用車、送迎\n1月20日午前10時、仁川空港から明洞まで。大人4名、スーツケース4個です。'], ['スタリア、専用車をお願いします。1月20日午前10時、仁川空港から明洞まで。大人4名、スーツケース4個です。']], 'ja');
  held([['接机、包车\n1月20日上午10点从仁川机场到明洞，4个人，4个行李箱，多少钱？']], 'zh');
});

describe('아이와 사람 수가 글보다 적게 나가지 않는다', () => {
  held([
    ...['We need a child seat for our 3 and 5 year old.', 'We need a child seat for our 2-year-old and a child seat for our 4-year-old.', 'A child seat and a child seat please.', 'We need a child seat, ages 3 and 5.', 'We need child seat for 3-year-old, 5-year-old.']
      .map((more): [string, Any] => [`${ASK} 2 adults and 2 children, 4 suitcases. ${more}`, { ...TWO, s: n(1, 'child seat') }]),
    [`${ASK} 2 adults and 1 child (ages 5, 5), 4 suitcases.`, { p: [], a: n(2, '2 adults'), c: n(1, '1 child') }], [`${ASK} 2 adults, 1 child (5 years old), 5 years old, 4 suitcases.`, { p: [], a: n(2, '2 adults'), c: n(1, '1 child') }],
    [`From ${F} to ${G} on ${C}, pickup at 10:00.\n1. 4 people\n2. 4 people\n4 suitcases`], [`From ${F} to ${G} on ${C}, pickup at 10:00.\n- 4 people\n- 4 people\n4 suitcases`],
    [`1) ${C}, pickup at 10:00 from ${F} to ${G}, 4 people\n2) ${C}, pickup at 10:00 from ${F} to ${G}, 4 people\n4 suitcases`], [`${ASK} 4 people, 4 suitcases (28 inch), 20 inch.`],
  ]);
  held([['1月20日午前10時に仁川空港から明洞まで、4名、スーツケース4個です。チャイルドシートをお願いします。', { a: n(4, '4名'), s: n(1, 'チャイルドシート') }]], 'ja');
  held([['您好，1月20日上午10点从仁川机场到明洞，4个人，4个行李箱，需要儿童座椅，多少钱？', { s: n(1, '儿童座椅') }], ['1月20日上午10点从仁川机场到明洞\n1. 4个人\n2. 4个人\n4个行李箱，多少钱？']], 'zh');
});

describe('두 곳이 한 칸에 있으면 한 곳으로 나가지 않는다', () => {
  held([
    ...['Myeongdong - Hongdae', 'Myeongdong (Hongdae)', 'Myeongdong Hongdae', 'Myeongdong\nHongdae', 'Hotel A Myeongdong\nHotel B Myeongdong', 'MYEONGDONG LATER HONGDAE', 'Myeongdong 3 Hours', 'Myeongdong Hotel Baby', 'Myeongdong Hotel +1', 'Myeongdong Sunday', 'Myeongdong Round'].map((to): [string, Any] => [cell(to), { t: to }]),
    ...['Incheon Airport Terminal 1 - Terminal 2', 'Incheon Airport T1 T2', 'Incheon Airport Hotel', 'Grand Hyatt Incheon Airport'].map((from): [string, Any] => [cell(G, from), { f: from }]),
    [`Van from ${F} to our hotel in ${G} and to our airbnb in ${G} on ${C}. Pickup at 10:00, ${P4}.`], [`Pickup: ${F}\nDrop-off: hotel in ${G}\nDrop-off: airbnb in ${G}\nDate: ${C}\nPickup time: 10:00\n${P4}`],
    [`Van from ${F} to our hotel and to our airbnb on ${C}. Our hotel is in ${G}. Pickup at 10:00, ${P4}.`], [`Van from our hotel to ${G} on ${C}. Our hotel is at ${F}. Pickup at 10:00, ${P4}.`],
  ]);
  held([['1月20日午前10時、仁川空港から明洞 弘大まで、大人4名、スーツケース4個です。', { t: '明洞 弘大' }], ['1月20日午前10時、仁川空港から明洞弘大まで、大人4名、スーツケース4個です。', { t: '明洞弘大' }]], 'ja');
  held([['1月20日上午10点从仁川机场到明洞（弘大），4个人，4个行李箱，多少钱？', { t: '明洞（弘大）' }], ['1月20日上午10点从仁川机场到明洞的酒店，到明洞的民宿，4个人，4个行李箱，多少钱？']], 'zh');
});

describe('비행기 시각이나 도착할 시각을 태우러 갈 시각으로 내보내지 않는다', () => {
  it.each([
    `Airport departure\nDate: ${C}\nTime: 10:00\nFrom ${G} to ${F}\n${P4}`, `Airport departure\n${C} 10:00\nFrom ${G} to ${F}\n${P4}`, `From ${G} to ${F}\nDate: ${C}\nTime: 10:00\nPassengers: 4\nLuggage: 4 suitcases\nFlight: ZZ642`,
    `Flight: ZZ642\nFrom our hotel in ${G}, Seoul to ${F}\n4 people and 4 suitcases, please\nDate: ${C}\nTime: 10:00`, `Drop-off: ${F}\nTime: 10:00\nPickup: ${G}\nDate: ${C}\n${P4}`,
  ])('%s', (text) => expect(judge('en', text, { ...BACK, ...(text.includes('Passengers') ? { p: n(4, 'Passengers: 4') } : {}) }).act).not.toBe('auto'));
});

describe('편도 차와 투어를 바꾸지 않고, 타는 곳을 지어내지 않는다', () => {
  held([
    [`Gyeongju transfer\nFrom ${G} on January 27, 2027 for 4 people. How much?`, tour('Gyeongju')], [`DMZ private car\nFrom ${G} on January 27, 2027 for 4 people. How much?`, tour('DMZ')],
    [`DMZ tour and private car\nJanuary 27, 2027, 4 people, from ${G}. How much?`, tour('DMZ tour')], [`We need the DMZ tour and a Staria on January 27, 2027. We are staying in ${G}. 4 people.`, tour('DMZ tour')],
    ['How much is the Busan city tour for 4 people on January 27, 2027?', tour('Busan city tour', { f: 'Busan' })], ['How much is the Seoul city tour for 4 people on January 27, 2027?', tour('Seoul city tour', { f: 'Seoul' })],
    [`Chartered van with driver from ${G} to Nami island on ${C}, pickup at 10:00. ${P4}. How much?`, { f: G, t: 'Nami island' }],
  ]);
  held([['庆州接送\n1月27日从明洞出发，4个人，多少钱？', tour('庆州', { f: '明洞', d: '1月27日' })], ['您好，1月27日釜山一日游多少钱？4个人。', tour('釜山一日游', { f: '釜山', d: '1月27日' })], ['您好，1月20日上午10点从明洞包车去南怡岛，4个人，4个行李箱，多少钱？', { f: '明洞', t: '南怡岛' }]], 'zh');
});

describe('이름이 비슷한 다른 곳을 표의 값으로 내보내지 않는다', () => {
  const to = (place: string, from = F): [string, Any] => [`How much is a van from ${from} to ${place} on ${C}? Pickup at 10:00. ${P4}.`, { f: from, t: place }];
  held([to('Pyeongchang-dong, Seoul'), to('Seomyeon, Hongcheon'), to('Hongik University Sejong Campus'), to('Hilton Busan', 'Gimhae airport'), to('Lotte World Adventure Busan', 'Gimhae airport'), to('Nami Island Petite France'), to('Lotte Hotel Myeongdong Shilla Stay'), to('Grand Hyatt Seoul'), to('Lotte Hotel Seoul')]);
  held([['How much is the Busan tour for 4 people on January 27, 2027? We are staying at Hilton Busan.', tour('Busan tour', { f: 'Hilton Busan' })]]);
  held([['1月20日午前10時に仁川空港から平昌洞まで、大人4名、スーツケース4個です。', { t: '平昌洞' }], ['1月20日午前10時に仁川空港からロッテホテルソウルまで、大人4名、スーツケース4個です。', { t: 'ロッテホテルソウル' }]], 'ja');
  held([['您好，1月20日上午10点从仁川机场到洪川西面，4个人，4个行李箱，多少钱？', { t: '洪川西面' }], ['您好，1月20日上午10点从仁川机场到首尔君悦酒店，4个人，4个行李箱，多少钱？', { t: '首尔君悦酒店' }]], 'zh');
});

describe('세 번째로 스스로 해 본 시험에서 나온 것', () => {
  it.each([`Private car to ${F} for 10:00 on ${C}, from our hotel in ${G}. ${P4}. How much?`, `Airport drop-off\n${C} at 10:00\nFrom ${G} to ${F}\n${P4}`, `How much is a van to ${F}, ${C} at 10:00, from ${G}? ${P4}.`])('공항에 닿을 시각일 수 있으면 값을 내보내지 않는다: %s', (text) => expect(judge('en', text, BACK).act).not.toBe('auto'));
  held([
    [`Private car with driver for our trip to Nami Island on ${C}. Please pick us up at 10:00 from our hotel in ${G}. 4 people, 4 suitcases. How much?`, { f: G, t: 'Nami Island' }], [`Family trip to Nami Island\nVan from ${G} to Nami Island on ${C}, pickup at 10:00. ${P4}.`, { f: G, t: 'Nami Island' }],
    [`Van for the day from ${G} to Nami Island on ${C}, pickup at 10:00. ${P4}.\nSam Day`, { f: G, t: 'Nami Island', names: ['Sam Day'] }],
    [`We need a van\nWe need a car\n${ROAD}`], [`Van\nCar\n${ROAD}`], [`Private van\nPrivate car\n\n${cell(G)}`], [`From ${F} to ${G} on ${C}, pickup at 10:00. 4 people/van, 4 suitcases.`], [`From ${F} to ${G} on ${C}, pickup at 10:00. 4 people a car, 4 suitcases.`],
    [`${ROAD} Is a child seat available?`, { s: n(1, 'child seat') }], [`${ROAD} Could you quote in USD?`], [`Is there a shuttle service from ${F} to ${G} on ${C}? Pickup at 10:00. ${P4}.`],
    [`Pickup: ${F}\nDrop-off: ${G}\nDate: ${C}\nArrival time: 10:00\n${P4}`, { tm: ['10:00', 'arrival', '10:00'] }],
  ]);
  it('밤 12시인지 낮 12시인지 모르면 값을 내보내지 않는다', () => { for (const words of ['12:00 AM', '12 am']) expect(judge('en', `How much is a van from ${F} to ${G} on ${C}? Pickup at ${words}. ${P4}.`, { tm: ['00:00', 'pickup', words] }).act).not.toBe('auto'); });
  it('명동에서 공항으로 보내 달라는 중국어의 시각은 타는 때다', () => expect(judge('zh', '您好，1月20日上午10点从明洞送到仁川机场多少钱？4个人，4个行李箱。', { f: '明洞', t: '仁川机场' })).toMatchObject({ act: 'auto', totalKRW: 131_000 }));
});

describe('또렷한 보통 문의는 그대로 저절로 나간다', () => {
  it.each<[string, string, Any, Any]>([
    ['en', `Hi,\n\nWe are arriving at ${F} on ${C} at 10:00 and need a transfer to our hotel in ${G}. We are 4 people with 4 suitcases. How much would it cost?\n\nThanks`, { tm: ['10:00', 'arrival', '10:00'] }, { totalKRW: 131_000 }],
    ['en', `Private van request\n${ROAD} Please quote a private car.`, {}, { totalKRW: 131_000 }],
    ['en', `${ROAD} We need a child seat for our 5-year-old.`, { s: n(1, 'child seat') }, { totalKRW: 151_000, childSeats: 1 }],
    ['en', 'How much is the DMZ tour for 4 people on January 27, 2027? Please pick us up from our hotel in Myeongdong.', tour('DMZ tour'), { totalKRW: 403_000 }],
    ['en', `Dear Sir/Madam,\n\nCan I get a quote for a private van from ${F} to our hotel in ${G} on ${C}? Flight KE123, arrival time: 10:00. We are 4 people with 4 suitcases.\n\nBest regards`, { tm: ['10:00', 'arrival', '10:00'] }, { totalKRW: 131_000 }],
    ['en', `Inquiry\nHi Cocotrip, could you please give me a quote for an airport pick up? We arrive at ${F} on ${C} at 10:00 (flight SQ600) and are staying at Lotte Hotel in ${G}. 2 adults and 2 kids, 4 suitcases. Thanks!`, { tm: ['10:00', 'arrival', '10:00'], t: 'Lotte Hotel in Myeongdong', p: [], a: n(2, '2 adults'), c: n(2, '2 kids') }, { totalKRW: 131_000, pax: 4 }],
    ['en', 'hi, how much from incheon airport to myeongdong? 20 jan 2027, landing 10:00, 4pax 4 luggage', { d: '20 jan 2027', f: 'incheon airport', t: 'myeongdong', tm: ['10:00', 'arrival', '10:00'], p: n(4, '4pax'), b: n(4, '4 luggage') }, { totalKRW: 131_000 }],
    ['en', `Airport drop off\nHi, we need a van from our hotel in ${G} to ${F} on ${C}. Please pick us up at 10:00. We have 4 people and 4 suitcases. How much will it cost? Thank you.`, BACK, { totalKRW: 131_000 }],
    ['ja', 'お世話になります。仁川空港から明洞のホテルまでの車の料金を教えてください。\n日時：1月20日 10:00到着（KE706便）\n人数：大人4名\n荷物：スーツケース4個', { tm: ['10:00', 'arrival', '10:00'] }, { totalKRW: 131_000 }],
    ['ja', '1月20日に明洞のホテルから仁川空港まで送迎をお願いしたいです。朝10時にホテルを出発したいです。大人4名、スーツケース4個です。おいくらですか？', { f: '明洞', t: '仁川空港', tm: ['10:00', 'pickup', '朝10時'] }, { totalKRW: 131_000 }],
    ['zh', '接机报价\n您好，我们1月20日上午10点到达仁川机场，想预订接机到明洞的酒店，一共4个人，4个行李箱，请问多少钱？谢谢', { tm: ['10:00', 'arrival', '上午10点'] }, { totalKRW: 131_000 }],
    ['zh', '您好，请问DMZ一日游的价格是多少？1月27日，4个人，我们住在明洞的酒店。', tour('DMZ一日游', { f: '明洞', d: '1月27日' }), { totalKRW: 403_000 }],
    ['en', `How much is a van from our hotel in ${G} to ${F} on ${C}? Please pick us up at 10:00. ${P4}.`, BACK, { totalKRW: 131_000 }],
    ['ja', '以下の通りです。\n1月20日午前10時に明洞から仁川空港まで\n人数：大人4名\nスーツケース4個\n料金を教えてください。', { f: '明洞', t: '仁川空港' }, { totalKRW: 131_000 }],
    ['zh', '您好，日期：1月20日\n从：仁川机场\n到：明洞\n航班KE123，上午10点落地\n人数：4个人\n4个行李箱\n请问多少钱？', { tm: ['10:00', 'arrival', '上午10点'] }, { totalKRW: 131_000 }],
    ['ja', '1月20日午前10時に仁川空港から明洞まで、送迎をお願いします。大人4名、スーツケース4個です。', {}, { totalKRW: 131_000 }],
    ['zh', '您好，1月20日上午10点从仁川机场到明洞，4个人，4个行李箱，接送多少钱？', {}, { totalKRW: 131_000 }],
  ])('%s %s', (language, text, patch, want) => expect(judge(language, text, patch)).toMatchObject({ act: 'auto', ...want }));
});
