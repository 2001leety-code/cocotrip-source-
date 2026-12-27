/**
 * The few words of the WhatsApp bot (operator 2026-12-27: "How much is airport pickup?" got six paragraphs and no price).
 * The judgement stays that of composeChatReply; here only what the guest reads. No model, no network.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chatFailureReply, composeChatReply, EMERGENCY_BLOCK, loadChatEntries, personalMatterReply } from '../../api/_shared/support-chat.js';
import { ASK_ROUTE, BACK, CANCEL_SHORT, CHANGE_SHORT, HAND, HAND_REST, IF_UNWELL, SEE_CHARTER, SEE_TOURS, TOLD, URGENT, WAITING, wordsOf } from '../../api/_shared/support-chat-short.js';
import { MANUAL_PARTS, partsOf, sentencesOf } from '../../api/_shared/support-manual-parts.js';

const entries = loadChatEntries();
const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
const spec = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8')) as { airport_transfer_prices: Record<string, unknown> };
const won = (value: number) => `₩${value.toLocaleString('en-US')}`;

type Extra = { status?: string; lang?: string; money?: string; earlier?: string[]; onTheSpot?: boolean; maybeWaiting?: boolean; maybeUrgent?: boolean; told?: string };
const reply = (question: string, ids: string, { status = 'answer', lang = 'en', money = 'no', ...more }: Extra = {}) => composeChatReply({
  raw: `CHECK | status=${status} | lang=${lang} | money=${money} | entries=${ids}`, entries, customerText: question, short: true, ...more,
} as Parameters<typeof composeChatReply>[0]);
const NUMBERS = /119|112/;
const HOURS = /10:00/;

describe('the first line answers', () => {
  it('the question that the operator saw: a real price of the one table, the route it is for, and one question back', () => {
    const { reply: text, korean } = reply('How much is airport pickup?', 'AIR-1,AIR-2,QUOTE-1');
    const [first, ...rest] = text.split('\n\n');
    expect(first).toMatch(/^Airport pickup from Incheon Airport to central Seoul .* starts at ₩[\d,]+ \(about US\$\d+\) per van/);
    expect(rest.at(-1)).toBe(ASK_ROUTE.en);
    expect(korean).toContain(ASK_ROUTE.ko);
    expect(text.split(/\s+/).length).toBeLessThanOrEqual(75);
    for (const gone of [NUMBERS, HOURS, /refund|cancel/i]) expect(text).not.toMatch(gone);
  });
  it('every price is the one of api/_pricing_spec.json, and none is typed into the file of the words', () => {
    const amounts = new Set(JSON.stringify(spec.airport_transfer_prices).match(/\d{5,6}/g));
    for (const [question, lang] of [
      ['How much from Incheon airport to Hongdae?', 'en'], ['Gimpo airport to Gangnam price?', 'en'], ['Price from Busan airport to Haeundae?', 'en'], ['How much from Jeju airport to Jeju city?', 'en'],
      ['How much from Incheon airport to Sokcho?', 'en'], ['인천공항에서 강남까지 얼마예요?', 'ko'], ['仁川空港から明洞までいくらですか', 'ja'], ['仁川机场到明洞多少钱', 'zh'],
    ]) {
      const text = reply(question, 'QUOTE-1', { lang }).reply;
      const shown = text.match(/₩([\d,]+)/)?.[1].replaceAll(',', '');
      expect(shown, `${question}\n${text}`).toBeTruthy();
      expect(amounts.has(shown!), question).toBe(true);
    }
    expect(readFileSync('api/_shared/support-chat-short.js', 'utf8')).not.toMatch(/₩\d|\d{2,3},\d{3}|US\$\d/);
  });
  it('another airport or another town gets its own price or none, never the one of Seoul', () => {
    const seoul = reply('How much from Incheon airport to Myeongdong?', 'QUOTE-1').reply.match(/₩[\d,]+/)![0];
    expect(reply('How much is a pickup from Gimhae airport?', 'QUOTE-1').reply).not.toContain(seoul);
    for (const question of ['How much from Incheon airport to Gyeongju?', 'How much from Jeju airport to Jungmun?', 'How much is a ride from my hotel in Myeongdong to Incheon airport?', '명동 호텔에서 인천공항까지 얼마예요?', '去仁川机场多少钱？', '从酒店到仁川机场多少钱', 'Can you pick us up at our hotel and take us to Incheon airport, how much?']) {
      const text = reply(question, 'QUOTE-1').reply;
      expect(text, question).not.toMatch(/₩/);
      expect(text, question).toContain(SEE_CHARTER.en);
    }
  });
  it('the answer to our own question is read with the question before it', () => {
    const text = reply('Incheon to Hongdae, 4 people 4 bags', 'QUOTE-1', { earlier: ['How much is airport pickup?'] }).reply;
    expect(text).toContain(won(131000));
    expect(text).toContain('cocotripkr.com/charter');
    expect(text).not.toContain(ASK_ROUTE.en);
    expect(reply('Hongdae, 4 people', 'none', { status: 'handoff', earlier: ['How much is a pickup from Gimpo airport?'] }).reply).toMatch(/Gimpo Airport to central Seoul/);
  });
  it('more than 7 guests do not read a price for 7 as theirs', () => {
    expect(reply('How much from Incheon airport to Seoul for 10 people?', 'QUOTE-1').reply).toMatch(/More than 7 guests need a larger vehicle/);
  });
  it('a price question about tours: from the lowest price of a tour that is on sale', () => {
    const text = reply('How much are your day tours?', 'QUOTE-1').reply;
    expect(text).toMatch(/^Our day tours start at ₩/);
    expect(text).toContain(SEE_TOURS.en);
  });
  it('one entry of the manual: its answer, in the words of the manual, and nothing under it', () => {
    const wifi = entries.find(item => item.id === 'CAR-8')!;
    expect(reply('Is there WiFi in the van?', 'CAR-8').reply).toBe(wifi.en);
    const time = reply('how long from incheon airport to myeongdong', 'AIR-6').reply;
    expect(time).toMatch(/60 minutes/);
    expect(time).not.toMatch(/Sokcho|Gangnam/);
    expect(reply("what's included in the Nami tour? entrance tickets and lunch too?", 'TOUR-2,TOUR-11').reply).toMatch(/Meals, attraction tickets, drinks and shopping are not included/);
  });
});

describe('119, the cancellation rule and the hours stand only where they belong', () => {
  const ordinary: [string, string][] = [['Is there WiFi in the van?', 'CAR-8'], ['How much is airport pickup?', 'QUOTE-1'], ['Does the driver speak English?', 'TOUR-4'], ['How long does the driver wait at the airport?', 'AIR-3'], ['Is lunch included?', 'TOUR-2']];
  it.each(ordinary)('%s', (question, ids) => {
    for (const lang of LANGS) {
      const text = reply(question, ids, { lang }).reply;
      expect(text).not.toMatch(NUMBERS);
      expect(text).not.toMatch(HOURS);
      expect(text).not.toContain(CANCEL_SHORT[lang]);
    }
  });
  it('a person has to answer: the hours, once, and nothing about cancelling', () => {
    for (const lang of LANGS) expect(reply('Can you give me a discount?', 'none', { status: 'handoff', lang }).reply).toBe(HAND[lang]);
    expect(reply('Is there WiFi and can I bring a snake?', 'CAR-8', { status: 'partial' }).reply.endsWith(HAND_REST.en)).toBe(true);
    // About today: the alert has gone out, and "weekdays" would sound like nobody until Monday.
    expect(reply('Is our guide coming today?', 'none', { status: 'handoff', told: 'now' }).reply).toBe(TOLD.en);
  });
  it('a cancellation, a refund or a change: the rule with its exceptions, whatever the model picked', () => {
    for (const [question, ids] of [['I want to cancel my tour', 'CXL-1'], ['refund please', 'none'], ['my flight is cancelled, what about my tour', 'CXL-2'], ['Can I get a refund?', 'CAR-8']]) {
      const { reply: text, escalate } = reply(question, ids);
      expect(text, question).toContain(CANCEL_SHORT.en);
      expect(escalate).toBe(true);
    }
    expect(reply('Can I move my tour to another day?', 'CHG-1').reply).toContain(CHANGE_SHORT.en);
    for (const lang of LANGS) {
      expect(CANCEL_SHORT[lang]).toMatch(/24/);
      expect(CANCEL_SHORT[lang]).toMatch({ en: /weather.*flight.*illness.*wrong charge/, ko: /날씨.*항공편.*질병.*잘못된 결제/, ja: /天候.*欠航.*病気.*誤った決済/, zh: /天气.*航班.*生病.*错误扣款/ }[lang]);
    }
  });
  it('who will not make it reads the deadline although nobody said "cancel"', () => {
    for (const [question, lang] of [["We can't make it to the tour tomorrow", 'en'], ['비행기가 연착돼서 내일 투어에 못 갈 것 같아요', 'ko'], ['飞机晚点了，明天的车怎么办？', 'zh'], ['明日のツアーに行けません', 'ja']] as const) {
      expect(reply(question, 'none', { status: 'handoff', lang }).reply, question).toContain(CANCEL_SHORT[lang]);
    }
  });
  it('"give it back" alone asks what, and never says that a refund is possible', () => {
    expect(reply('Can I have it back?', 'none', { status: 'handoff', money: 'yes' }).reply).toContain(BACK.en);
  });
});

describe('danger is never made shorter away', () => {
  it('somebody hurt: 119 and 112 are the first line', () => {
    for (const [question, lang] of [['my friend fell and cannot breathe', 'en'], ['아이가 다쳐서 피가 나요', 'ko'], ['友達が倒れました、息ができません', 'ja'], ['我朋友晕倒了，呼吸困难', 'zh']] as const) {
      const text = reply(question, 'none', { status: 'handoff', lang }).reply;
      expect(text.startsWith(EMERGENCY_BLOCK[lang]), question).toBe(true);
    }
  });
  it('a fire, a missing child, a threat', () => {
    for (const question of ['There is a fire in the hotel', 'We lost our daughter at the market', 'A man is following us']) {
      const [first] = reply(question, 'none', { status: 'handoff', maybeUrgent: true }).reply.split('\n\n');
      expect([URGENT.en, EMERGENCY_BLOCK.en], question).toContain(first);
    }
    // The model found an ordinary answer: the answer first, and 119 is there all the same.
    expect(reply('My child disappeared', 'CAR-8', { maybeUrgent: true }).reply).toContain(IF_UNWELL.en);
  });
  it('a guest who waits for the driver is told to contact the driver, also when nobody could be alerted', () => {
    for (const lang of LANGS) {
      const { reply: text, undelivered } = reply("We can't find our driver", 'none', { status: 'handoff', lang, onTheSpot: true, maybeWaiting: true, told: 'now' });
      expect(text).toContain(WAITING[lang]);
      expect(undelivered).not.toContain(WAITING[lang]);
      expect(undelivered).toMatch({ en: /contact the driver directly/, ko: /기사 연락처로도 바로 연락/, ja: /ドライバーの連絡先にも直接/, zh: /联系司机/ }[lang]);
    }
  });
  it('a message that no AI read: 119 when it may be about somebody ill', () => {
    expect(personalMatterReply({ customerText: 'My son has a fever, is lunch included?', short: true }).reply).toMatch(NUMBERS);
    expect(chatFailureReply('en', 'Is there WiFi?', [], { short: true }).reply).toContain(IF_UNWELL.en);
  });
});

describe('the alert did not go out: no sentence promises our team, and what is true without it stays', () => {
  const PROMISE = { en: /our team (?:will|decides)|have just told/i, ko: /담당자가|담당자에게 알렸/, ja: /担当者が|担当者に(?:も)?ただいま/, zh: /工作人员(?:会|逐|将|确认|为)|通知了工作人员/ };
  it.each([['I want to cancel my tour', 'CXL-1', /24 hours/], ['Can I move my tour to another day?', 'CHG-1', /24 hours/], ['How much is a van with a driver in Daegu?', 'QUOTE-1', /cocotripkr\.com\/charter/], ['How much are your day tours?', 'QUOTE-1', /cocotripkr\.com\/tours/], ['Can you give me a discount?', 'none', /wa\.me/]] as const)('%s', (question, ids, kept) => {
    for (const lang of LANGS) {
      const { undelivered } = reply(question, ids, { lang, status: ids === 'none' ? 'handoff' : 'answer' });
      expect(undelivered, lang).not.toMatch(PROMISE[lang]);
      if (lang === 'en') expect(undelivered).toMatch(kept);
    }
  });
});

describe('short is the same judgement in fewer words', () => {
  it('whatever the entry, our team is told exactly when the full words tell it', () => {
    for (const item of entries) for (const status of ['answer', 'partial', 'handoff']) {
      const raw = `CHECK | status=${status} | lang=en | money=no | entries=${item.id}`;
      const [long, short] = [false, true].map(value => composeChatReply({ raw, entries, customerText: 'Could you tell me?', short: value } as Parameters<typeof composeChatReply>[0]));
      expect([short.escalate, short.note, short.gap, short.entries], `${item.id} ${status}`).toEqual([long.escalate, long.note, long.gap, long.entries]);
    }
  });
  it('one entry alone stays under 100 words in English', () => {
    for (const item of entries) {
      const text = reply('Could you tell me?', item.id).reply;
      expect(wordsOf({ en: text, ko: text, ja: text, zh: text }), item.id).toBeLessThanOrEqual(100);
    }
  });
  it('the full words are untouched where they still go out', () => {
    const text = composeChatReply({ raw: 'CHECK | status=handoff | lang=en | money=no | entries=none', entries, customerText: 'Can you give me a discount?' } as Parameters<typeof composeChatReply>[0]).reply;
    expect(text).toMatch(NUMBERS);
    expect(text).not.toContain(HAND.en);
  });
});

describe('the table of the parts fits the manual', () => {
  it('names only entries of the manual, counts every sentence and has as many parts in each language', () => {
    for (const [id, table] of Object.entries(MANUAL_PARTS as Record<string, string>)) {
      const item = entries.find(one => one.id === id);
      expect(item, id).toBeTruthy();
      const groups = table.split(' ');
      expect([1, 4], id).toContain(groups.length);
      LANGS.forEach((lang, at) => {
        const digits = [...(groups[at] || groups[0])].map(Number);
        expect(digits.length, `${id} ${lang}`).toBe(groups[0].length);
        expect(digits.reduce((sum, one) => sum + one, 0), `${id} ${lang}`).toBe(sentencesOf(item![lang]).length);
      });
    }
  });
  it('the parts of an entry are its own words, whole', () => {
    const plain = (text: string) => text.replace(/\s+/g, '');
    for (const item of entries) for (const lang of LANGS) {
      expect(plain((partsOf(item) as Record<string, string>[]).map(part => part[lang]).join('')), `${item.id} ${lang}`).toBe(plain(item[lang]));
    }
  });
});
