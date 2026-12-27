import { describe, expect, it } from 'vitest';
import { decideAnswer } from '../../api/_shared/auto-reply-center.js';
import { loadInquiryPricingSpec } from '../../api/_shared/inquiry-quote.js';
import { CANCEL_SHORT, plainAnswer } from '../../api/_shared/support-chat-short.js';
import { loadChatEntries, STILL_FREE, WHILE_WAITING } from '../../api/_shared/support-chat.js';
import { HELD_PRICES } from '../../api/_shared/support-manual-prices.js';
import { buildWhatsAppDraftFacts } from '../../api/_shared/whatsapp-draft-facts.js';

const entries = new Map(loadChatEntries().map(item => [item.id, item]));
const ask = (question: string, ids: string, { status = 'answer', lang = 'en', money = 'no', short = true, earlier = [] as string[] } = {}) => decideAnswer(
  { question, personal: false, earlier, earlierForAi: [] } as never,
  { short, recordUsage: () => undefined, createModel: async () => ({ modelId: 'fake', generateContent: async () => ({ response: { candidates: [{ finishReason: 'STOP' }],
    text: () => `CHECK | status=${status} | lang=${lang} | money=${money} | entries=${ids}` } }) }) } as never);
const won = (key: string) => `₩${buildWhatsAppDraftFacts().find((row: { key: string }) => row.key === key)!.amountKRW.toLocaleString('en-US')}`;

describe('the only two short answers', () => {
  it.each([
    ['How much is it from Incheon Airport to Myeongdong?', 'seoul-central', 'en'], ['Hi! How much from ICN to Hongdae for 4 people?', 'seoul-central', 'en'],
    ["What's the price from Incheon airport terminal 2 to Gangnam, please?", 'seoul-gangnam', 'en'], ['How much is a private transfer from Incheon Airport to Busan?', 'busan', 'en'],
    ['인천공항에서 명동까지 4명 얼마인가요?', 'seoul-central', 'ko'], ['김해공항에서 부산까지 얼마예요?', 'busan-metro', 'ko'],
    ['仁川空港から明洞までいくらですか？', 'seoul-central', 'ja'], ['仁川机场到弘大，4个人多少钱', 'seoul-central', 'zh'],
  ])('a named airport and a place that stands in the row of the table: %s', async (question, key, lang) => {
    const answer = await ask(question, 'AIR-1,QUOTE-1', { lang });
    expect(answer.reply).toContain(won(key));
    expect(answer.reply).toContain('7');
    expect(answer.reply).toContain(`${loadInquiryPricingSpec().extra_charges.night_surcharge_percent}%`);
    expect(answer.korean).toContain(won(key));
    expect(answer.reply.length).toBeLessThan(420);
    expect(answer.undelivered).toBe('');
    expect(answer).toMatchObject({ escalate: true, reason: 'quote' });
  });
  it.each(["What's your cancellation policy?", '취소 규정이 어떻게 되나요?', 'キャンセルポリシーを教えてください', '取消政策是什么？'])('what the rule is: %s', question => {
    expect(plainAnswer(question)).toEqual([CANCEL_SHORT]);
  });
  it('the rule comes with every case that a person decides', () => {
    expect(CANCEL_SHORT.en).toMatch(/weather.*flight.*strike.*disaster.*illness.*show.*wrong charge.*our side/s);
    for (const lang of ['en', 'ko', 'ja', 'zh'] as const) expect(CANCEL_SHORT[lang]).toContain('24');
  });
  it.each([
    'How much from Incheon airport to Seoul?', 'How much from Myeongdong to Incheon airport?', 'How much is it from Incheon airport to Itaewon?', 'How much from Incheon airport to Myeongdong for 9 people?',
    'How much from Incheon Airport to Yongsan for 4 people 5 people', 'How much from Incheon airport to Myeongdong at 2am?', 'How much from Gimpo airport to Myeongdong?', 'How much from Incheon airport to Sokcho?',
    'How much from Jeju airport to Jeju city?', 'How much from Incheon airport to Myeongdong round trip?', 'How much from Incheon airport to Myeongdong and Gangnam?', 'How much is a taxi from Incheon airport to Myeongdong?',
    'How much from Incheon airport to Myeongdong with 8 bags', 'How much is the airport pickup?', 'What car for 4 people from ICN to Hongdae?', 'How much from Incheon Airport to Busan Airport?', 'How much from Incheon airport to Myeongdong per person?', 'How much from Incheon airport to Busan Haeundae',
    'How much from Incheon airport to Myeongdong? My son is missing', 'How much from Incheon airport to Myeongdong\nand to Sokcho?', '인천공항에서 명동까지 버스 얼마예요?', '인천공항에서 강남역까지 얼마예요?', '仁川空港から明洞まで21時でいくら',
    'What is your cancellation policy if my flight is cancelled', "What's your cancellation policy? My mom is ill", "what's your cancellation policy? if I cancel 2 days before do I get the full refund", 'Can I cancel?', 'Refund policy for tax free shopping', '환불해 주세요', '',
  ])('one word more and the long answer stays: %s', question => { expect(plainAnswer(question)).toBeNull(); });
  it('a price that the booking page counts in another way is never said', () => { expect(HELD_PRICES).toEqual(expect.arrayContaining(['sokcho', 'gimpo-seoul-central', 'gimpo-seoul-gangnam', 'jeju-metro'])); });
  it('a message after another one keeps the long answer, and so does every channel but WhatsApp', async () => {
    const question = 'How much is it from Incheon Airport to Myeongdong?';
    for (const answer of [await ask(question, 'AIR-1,QUOTE-1', { earlier: ['We are 9 people'] }), await ask(question, 'AIR-1,QUOTE-1', { short: false })]) {
      expect(answer.reply).not.toContain(won('seoul-central'));
      expect(answer.reply).toContain(entries.get('QUOTE-1')!.en);
    }
  });
});

describe('every other answer keeps its words, without what nobody asked for', () => {
  it.each([['내일 투어에 못 갑니다', 'ko'], ['내일 투어 참석이 어려울 것 같아요', 'ko'], ["I can't attend tomorrow's tour.", 'en'], ['明日のツアーに参加できません', 'ja'], ['明天不能参加了', 'zh'], ['Something came up', 'en']] as const)(
    'whoever waits for a person reads until when a cancellation is free, whatever the words: %s', async (question, lang) => {
      const { reply } = await ask(question, 'none', { status: 'handoff', lang });
      expect(reply.includes(STILL_FREE[lang]) || reply.includes(WHILE_WAITING[lang]), reply).toBe(true);
    });
  it('the whole rule with its exceptions is for a guest who may have a booking or may not come, one sentence for the rest', async () => {
    const none = await ask('Is there a guide who speaks Thai?', 'none', { status: 'handoff' });
    expect(none.reply).not.toContain(WHILE_WAITING.en);
    expect(none.reply).toContain(STILL_FREE.en);
    expect(none.reply).toMatch(/119.*112/);
    expect(none.escalate).toBe(true);
    for (const question of ['I booked a tour. Is there a guide who speaks Thai?', 'We may be late, is there a guide who speaks Thai?', 'Can our driver speak Thai?', 'There is a typhoon, is there a guide?']) {
      expect((await ask(question, 'none', { status: 'handoff' })).reply, question).toContain(WHILE_WAITING.en);
    }
    expect((await ask('And in Thai?', 'none', { status: 'handoff', earlier: ['I booked a tour'] })).reply).toContain(WHILE_WAITING.en);
    expect((await ask('Is there a guide who speaks Thai?', 'none', { status: 'handoff', short: false })).reply).toContain(WHILE_WAITING.en);
  });
  it('a change without a word about money reads the rule and where to do it, not the wrong charge and the tax of a shop', async () => {
    const plain = await ask('Can we move our tour from the 14th to the 16th?', 'CHG-1');
    expect(plain.reply).toContain(entries.get('CXL-1')!.en);
    expect(plain.reply).toContain('My Page');
    expect(plain.reply).not.toMatch(/by mistake or twice|Korean shops/);
    expect((await ask('I cancelled and want my refund', 'CXL-3')).reply).toMatch(/by mistake or twice[\s\S]*Korean shops/);
  });
  it('an entry that names the booking page needs no second list of pages, unless a price was asked', async () => {
    const own = [...entries.values()].find(item => /cocotripkr\.com\/charter/.test(item.en) && item.id !== 'QUOTE-1' && !item.id.startsWith('PRICE'))!;
    const other = await ask('Which one do you have?', own.id);
    expect(other.reply).toContain(own.en);
    expect(other.reply).not.toContain(entries.get('QUOTE-1')!.en);
    expect(other).toMatchObject({ escalate: true });
    expect((await ask('How much is that one?', own.id)).reply).toContain(entries.get('QUOTE-1')!.en);
  });
  it.each(['There is a fire on the hotel floor', 'My son is missing', 'A man is threatening us', 'My husband fell and cannot move his leg'])('119 and 112 stand first: %s', async question => {
    const { reply, escalate } = await ask(question, 'none', { status: 'handoff' });
    expect(reply.split('\n\n')[0]).toMatch(/119.*112/);
    expect(escalate).toBe(true);
  });
  it('the same people are told, with or without the brief words', async () => {
    for (const [question, ids] of [['Is there WiFi?', 'CAR-8'], ['Can you add a stop?', 'CHAR-6'], ['How much is the van?', 'QUOTE-1'], ['Can we cancel?', 'CXL-1'], ['Do you know a dentist?', 'none']]) {
      const [a, b] = [await ask(question, ids), await ask(question, ids, { short: false })];
      expect([a.escalate, a.reason, a.pause], question).toEqual([b.escalate, b.reason, b.pause]);
    }
  });
});
