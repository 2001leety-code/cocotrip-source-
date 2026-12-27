/**
 * The few words of the WhatsApp bot (operator 2026-12-27: "How much is airport pickup?" got six paragraphs and no price).
 * The judgement stays that of composeChatReply; here only what the guest reads. No model, no network.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chatFailureReply, composeChatReply, EMERGENCY_BLOCK, loadChatEntries, personalMatterReply } from '../../api/_shared/support-chat.js';
import { decideAnswer } from '../../api/_shared/auto-reply-center.js';
import { ASK_ROUTE, BACK, CANCEL_SHORT, CHANGE_SHORT, HAND, HAND_REST, IF_UNWELL, peopleIn, SEE_CHARTER, SEE_TOURS, TOLD, URGENT, WAITING, wordsOf } from '../../api/_shared/support-chat-short.js';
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
  it('every price is the one of its own road in api/_pricing_spec.json, and none is typed into the file of the words', () => {
    const table = spec.airport_transfer_prices as Record<string, { staria?: number } | number>;
    const inTable = (key: string) => JSON.stringify(table[key]).match(/\d{5,6}/g)!.map(Number);
    for (const [question, lang, key] of [
      ['How much from Incheon airport to Hongdae?', 'en', 'seoul-central'], ['How much from Incheon Airport to Lotte Hotel in Seoul?', 'en', 'seoul-central'], ['Price from Busan airport to Haeundae?', 'en', 'busan-metro'],
      ['How much from Incheon airport to Suwon?', 'en', 'suwon-yongin'], ['인천공항에서 강남까지 얼마예요?', 'ko', 'seoul-gangnam'], ['仁川空港から明洞までいくらですか', 'ja', 'seoul-central'], ['仁川机场到明洞多少钱', 'zh', 'seoul-central'],
    ]) {
      const text = reply(question, 'QUOTE-1', { lang }).reply;
      const shown = Number(text.match(/₩([\d,]+)/)?.[1].replaceAll(',', ''));
      expect(inTable(key), `${question}\n${text}`).toContain(shown);
      expect(text, question).toMatch(/20%/);
    }
    expect(readFileSync('api/_shared/support-chat-short.js', 'utf8')).not.toMatch(/₩\d|\d{2,3},\d{3}|US\$\d/);
  });
  it('a road whose price on the booking page is another one shows no number (HELD_PRICES)', () => {
    for (const [question, lang] of [['Gimpo airport to Gangnam price?', 'en'], ['How much from Gimpo airport to Myeongdong?', 'en'], ['How much from Jeju airport to Jeju city?', 'en'], ['How much from Incheon airport to Sokcho?', 'en'], ['김포공항에서 홍대까지 얼마예요?', 'ko'], ['金浦空港から明洞までいくらですか', 'ja'], ['仁川机场到束草多少钱', 'zh']]) {
      const text = reply(question, 'QUOTE-1', { lang }).reply;
      expect(text, question).not.toMatch(/₩/);
      expect(text, question).toContain('cocotripkr.com/charter');
    }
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
    expect(reply('Hongdae, 4 people', 'none', { status: 'handoff', earlier: ['How much is a pickup from Incheon airport?'] }).reply).toMatch(/Incheon Airport to central Seoul/);
    expect(reply('Hongdae, 4 people', 'none', { status: 'handoff', earlier: ['How much is a pickup from Gimpo airport?'] }).reply).toBe(SEE_CHARTER.en);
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
  it('one entry alone stays under 110 words in English', () => {
    for (const item of entries) {
      const text = reply('Could you tell me?', item.id).reply;
      expect(wordsOf({ en: text, ko: text, ja: text, zh: text }), item.id).toBeLessThanOrEqual(110); // CXL-4 stands above the whole rule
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

// Every message of the first review of this file (2026-12-27), through the code that WhatsApp uses: the words of the guest decide, and the model only says a number.
describe('the messages that the review found', () => {
  const ask = async (question: string, ids = 'none', status = 'answer', earlier: string[] = []) => {
    const lang = /[가-힣]/.test(question) ? 'ko' : /[ぁ-んァ-ン]/.test(question) ? 'ja' : /\p{Script=Han}/u.test(question) ? 'zh' : 'en';
    return decideAnswer({ question, personal: false, earlier, earlierForAi: earlier }, { short: true, recordUsage: () => undefined,
      createModel: async () => ({ generateContent: async () => ({ response: { text: () => `CHECK | status=${status} | lang=${lang} | money=no | entries=${ids}`, candidates: [{ finishReason: 'STOP' }] } }) }) });
  };
  const BOTH = /119[^]*112/;

  it.each([
    ["I can't find my driver or my daughter.", 'none', 'handoff'], ['我找不到孩子，司机也没到', 'none', 'handoff'], ['기사님도 안 보이고 딸도 안 보여요', 'none', 'handoff'], ['ドライバーも娘も見つかりません', 'none', 'handoff'],
    ["We can't find our driver. A man is threatening us.", 'none', 'handoff'], ["We can't find our driver. A man is threatening us.", 'AIR-2', 'answer'], ['Our son is missing at the airport', 'AIR-2', 'answer'],
    ['I need a human. Someone is threatening us.'], ['담당자 연결해 주세요. 어떤 사람이 위협해요'],
  ])('119 and 112 stand first: %s [%s]', async (question, ids, status) => {
    const { reply: text, reason, escalate } = await ask(question, ids, status);
    expect(text.split('\n\n')[0]).toMatch(BOTH);
    expect(text).not.toContain('stay at the meeting place');
    expect(escalate).toBe(true);
    expect(['now', 'danger']).toContain(reason);
  });
  it('only the driver is missing: no 119, and the guest reads to stay there', async () => {
    const { reply: text } = await ask("We can't find our driver", 'none', 'handoff');
    expect(text).not.toMatch(/119/);
    expect(text).toContain('stay at the meeting place');
  });
  it.each(['아이가 40도 열나요. 어떻게 해야 하나요?', '孩子39度了，怎么办？', '子供が熱っぽいです', 'My daughter has a temperature', '담당자 연결해 주세요. 아이가 열이 나요'])('no AI reads words about a body, so 119 stands there: %s', async question => {
    expect((await ask(question)).reply).toMatch(BOTH);
  });
  it('a diet is no emergency', async () => {
    expect((await ask("I'm vegetarian, is there food for me?")).reply).not.toMatch(/119/);
  });
  it('an allergy after a price question reads that nobody can promise a restaurant, and no price', async () => {
    const { reply: text } = await ask('I have a peanut allergy. Is there a safe restaurant in Seoul?', 'none', 'answer', ['How much is a pickup from Incheon Airport?']);
    expect(text).toContain('confirm directly with the restaurant');
    expect(text).not.toMatch(/₩|charter/);
  });
  it.each([
    ['What is the price from Seoul to Incheon Airport?'], ['How much from Hongdae to Incheon Airport?'], ['서울에서 인천공항까지 얼마예요?'], ['ソウルから仁川空港までいくらですか'], ['从首尔到仁川机场多少钱'],
    ['How much is a pickup from Incheon Airport to Goyang?'], ['How much is a pickup from Incheon Airport to Hwacheon?'], ['인천공항에서 고양까지 얼마예요?'], ['인천공항에서 화천까지 얼마예요?'], ['How much is a pickup from Daegu Airport to Seoul?'],
    ['How much is a Sprinter from Incheon Airport to Seoul for 6 adults and 2 kids?'], ['How much from Incheon Airport to Seoul for 6 adults and 2 kids?'], ['How much from Incheon Airport to Seoul for nine people?'], ['인천공항에서 명동까지 어른 6명 아이 2명 얼마예요?'],
    ['How much from Incheon Airport to Seoul for 20 people?'], ['How much is a pickup with captain seats from Incheon airport to Seoul?'], ['仁川机场到明洞，6个大人2个小孩多少钱？'],
  ])('no price of another road, another vehicle or another number of guests: %s', async question => {
    const { reply: text } = await ask(question, 'QUOTE-1');
    expect(text).not.toMatch(/₩/);
  });
  it('children count, a bus is quoted by a person, and nobody is asked what they have written', async () => {
    expect((await ask('How much from Incheon Airport to Seoul for 6 adults and 2 kids?', 'QUOTE-1')).reply).toMatch(/^More than 7 guests/);
    expect((await ask('How much from Incheon Airport to Seoul for 20 people?', 'QUOTE-1')).reply).toMatch(/^For more than 15 guests we quote a bus/);
    expect((await ask('How much from Incheon Airport to Hongdae for 4 people?', 'QUOTE-1')).reply).toMatch(/How many bags/);
    expect((await ask('How much from Incheon Airport to Hongdae for 4 people and 3 suitcases?', 'QUOTE-1')).reply).toMatch(/charter\.$/);
    for (const [text, people] of [['six adults and two kids', 8], ['8 people (6 adults, 2 children)', 8], ['어른 둘, 아이 3명', 3], ['성인 2명 아이 3명', 5], ['大人6人、子供2人', 8], ['两个人', 2], ['Terminal 2 at 10 am', 0], ['a family of 5', 5], ['30분 뒤', 0]] as Array<[string, number]>) expect(peopleIn(text), text).toBe(people);
  });
  it('the concert van in Incheon is no airport pickup', async () => {
    const { reply: text } = await ask('인천 인스파이어 아레나 공연 끝나고 서울 호텔까지 콘서트 전용 밴 얼마예요?', 'SHOW-1,QUOTE-1');
    expect(text).toMatch(/^콘서트 전용 밴은/);
    expect(text).not.toMatch(/공항 픽업/);
  });
  it('no driver found = the full refund stands first; a cancelled flight reads the exceptions, also when nobody was told', async () => {
    expect((await ask('You cannot assign a driver for my tour tonight. Will I get a refund?', 'CXL-4')).reply).toMatch(/^If we cannot assign a vehicle or driver, we cancel the booking and refund it in full/);
    const flight = await ask("My flight was cancelled. Can I cancel today's tour?", 'CXL-1');
    for (const text of [flight.reply, flight.undelivered]) for (const reason of ['weather', 'cancelled flight', 'strike', 'disaster', 'illness', 'show', 'wrong charge', 'our side']) expect(text, reason).toContain(reason);
    expect(flight.undelivered.replace(/^.*?wa\.me\/\d+/s, '')).not.toMatch(/\bteam\b/);
  });
  it('the free change names the new date too', async () => {
    const { reply: text } = await ask('My tour is in three days. Can I move it to tomorrow morning, 12 hours from now, for free?', 'CHG-1');
    expect(text).toContain('the new date is also 24 hours or more away and available');
    expect(text).toContain('product, time and party size stay the same');
  });
  it('who will not come reads the deadline beside any other answer; who cannot pay does not', async () => {
    expect((await ask('아이가 아파서 내일 투어에 못 가요.')).reply).toContain(CANCEL_SHORT.ko);
    expect((await ask("Our flight is delayed and we can't make it to the tour tomorrow.", 'AIR-3', 'partial')).reply).toContain(CANCEL_SHORT.en);
    for (const question of ["I can't make a payment.", "I can't make a booking on your site"]) expect((await ask(question, 'none', 'handoff')).reply).not.toMatch(/refund/);
  });
  it.each([
    ["I'm at Gimpo domestic arrivals. Which exit for my driver?", 'AIR-2', ['Gimpo domestic terminal', 'contact the driver directly']],
    ['Which places do we visit on the Nami tour and how much is the ferry ticket?', 'TOUR-11', ['not included', 'still included in your booking']],
    ['인천공항에서 명동까지 카시트 2개 포함 얼마예요?', 'CAR-4,QUOTE-1', ['₩131,000', '₩20,000', '2개 이상']],
    ['What are the stops on the DMZ tour, which days is it closed, and do I need my passport?', 'TOUR-8,TOUR-9,TOUR-10', ['Imjingak', 'Mondays', 'passport']],
    ['How much is a licensed guide on a day tour?', 'TOUR-3,QUOTE-1', ['₩300,000']],
    ['How much is pickup from Incheon Airport to Seoul, and can I cancel?', 'QUOTE-1,CXL-1', ['₩131,000', 'full refund']],
  ])('nothing that belongs to the answer is missing: %s', async (question, ids, parts) => {
    const { reply: text } = await ask(question, ids);
    for (const part of parts) expect(text).toContain(part);
  });
  it.each([['강화 투어는 어디를 가나요?', '전등사', '도담삼봉'], ['Where does the Ganghwa tour go?', 'Jeondeungsa', 'Dodamsambong'], ['江華ツアーはどこに行きますか', '伝灯寺', '嶋潭三峰'], ['단양 투어는 어디를 가나요?', '도담삼봉', '전등사'], ['경주 투어는 어디를 가나요?', '불국사', '전등사']])('the tour that was asked about: %s', async (question, place, other) => {
    const { reply: text } = await ask(question, 'TOUR-12');
    expect(text).not.toContain(other);
    if (!/[ぁ-ん]/.test(question)) expect(text).toContain(place);
  });
  it('an answer that had no room is told to a person', () => {
    const { escalate, gap, reply: text } = reply('Is there WiFi in the van?', 'CAR-8,TOUR-8,TOUR-9,MEET-4');
    expect([escalate, gap]).toEqual([true, true]);
    expect(text).toMatch(/Our team will answer the rest/);
  });
});
