import { describe, expect, it } from 'vitest';
import { decideAnswer } from '../../api/_shared/auto-reply-center.js';
import { loadInquiryPricingSpec } from '../../api/_shared/inquiry-quote.js';
import { ASK_ROUTE, CANCEL_SHORT, DATE_SHORT, plainAnswer, REFUND_SHORT } from '../../api/_shared/support-chat-short.js';
import { ASK_BACK, ON_THE_SPOT_REST, SHORT_DEADLINE, loadChatEntries, STILL_FREE, WHILE_WAITING } from '../../api/_shared/support-chat.js';
import { HELD_PRICES } from '../../api/_shared/support-manual-prices.js';
import { buildWhatsAppDraftFacts } from '../../api/_shared/whatsapp-draft-facts.js';
import { leavesContact } from '../../api/_shared/whatsapp-message-korean.js';

const entries = new Map(loadChatEntries().map(item => [item.id, item]));
const ask = (question: string, ids: string, { status = 'answer', lang = 'en', money = 'no', short = true, earlier = [] as string[] } = {}) => decideAnswer(
  { question, personal: false, earlier, earlierForAi: [] } as never,
  { short, recordUsage: () => undefined, createModel: async () => ({ modelId: 'fake', generateContent: async () => ({ response: { candidates: [{ finishReason: 'STOP' }],
    text: () => `CHECK | status=${status} | lang=${lang} | money=${money} | entries=${ids}` } }) }) } as never);
const won = (key: string) => `₩${buildWhatsAppDraftFacts().find((row: { key: string }) => row.key === key)!.amountKRW.toLocaleString('en-US')}`;

describe('the only short answers', () => {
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
  it.each([
    ['How much is airport pickup?', 'en'], ['How much is airport pickup from Incheon?', 'en'], ['How much from Incheon airport to Seoul for 4 people?', 'en'], ['공항 픽업 얼마예요?', 'ko'], ['인천공항에서 서울까지 얼마인가요?', 'ko'],
    ['空港送迎はいくらですか？', 'ja'], ['仁川空港からソウルまでいくらですか', 'ja'], ['机场接机多少钱？', 'zh'], ['从仁川机场到首尔多少钱', 'zh'],
  ] as const)('the price of an airport pickup without a place: central Seoul as the example, and which airport and where to: %s', async (question, lang) => {
    const answer = await ask(question, 'AIR-1,QUOTE-1', { lang });
    expect(answer.reply).toContain(won('seoul-central'));
    expect(answer.reply).toContain(ASK_ROUTE[lang]);
    const { night_surcharge_from: from, night_surcharge_last: last } = loadInquiryPricingSpec().extra_charges;
    expect(answer.reply).toContain(from); expect(answer.reply).toContain(last); // the night hours come from the price table
    expect(answer).toMatchObject({ escalate: true, reason: 'quote', undelivered: '' });
  });
  it.each(['Can I change the date of my tour for free?', 'How do I change the date of my booking?', '날짜를 무료로 바꿀 수 있나요?', '날짜 변경은 무료인가요?', 'Is it free to change the date?', '日程変更は可能ですか？', '日程変更は無料ですか', '可以免费改日期吗？', '改日期免费吗'])('whether a date can be changed: %s', async question => {
    expect(plainAnswer(question)).toEqual([DATE_SHORT]);
    // Our team is told as before, and when that fails the guest is not told that somebody checks.
    const answer = await ask(question, 'CHG-1');
    expect(answer).toMatchObject({ escalate: true, reason: 'change' });
    expect(answer.undelivered).not.toBe('');
  });
  it.each(['When will I get my refund?', 'How long does a refund take?', '환불금 언제 받나요?', '환불금은 언제 받아요?', '환불 얼마나 걸리나요?', '返金はいつですか？', '退款多久到账？'])('when a refund arrives: %s', async question => {
    expect(plainAnswer(question)).toEqual([REFUND_SHORT]);
    expect((await ask(question, 'none', { status: 'handoff' })).escalate).toBe(true);
  });
  it('they say what the manual says', () => {
    for (const part of ['free of charge 24 hours or more before the start', 'available', 'Concert Private Van']) { expect(entries.get('CHG-1')!.en).toContain(part); expect(DATE_SHORT.en).toContain(part); }
    expect(REFUND_SHORT.en).toContain(entries.get('CXL-3')!.en);
    expect(REFUND_SHORT.ko).toContain(entries.get('CXL-3')!.ko);
  });
  it.each([
    'How much is airport pickup from Gimpo?', 'How much is airport pickup to Itaewon?', 'How much is airport pickup at 2am?', 'How much from Seoul to Incheon airport?', '서울에서 인천공항까지 얼마예요?', '从首尔到仁川机场多少钱', 'How much is a taxi from Incheon airport to Seoul?',
    // The same words in another order are another question (the PC's check of 2026-12-27).
    '환불금은 얼마나 받을 수 있나요?', '환불 얼마나 되나요?', '可以退款吗，多久能收到？', '退款能退多少', 'How much refund will I get?', 'When can I get a refund?', '환불 언제까지 되나요?', '返金はいくらですか',
    '투어 날짜를 무료로 예약할 수 있나요?', 'Can I change my day tour to a charter?', 'Can I change my tour?', 'Can I book the tour date for free?', 'Is there a fee to change the date?', '날짜 변경 수수료 있나요?',
    '서울 → 인천공항 얼마예요?', '서울 인천공항 얼마예요?', 'Seoul - Incheon airport price?', 'How much is airport pickup from Seoul?', 'How much is airport transfer to Incheon airport?', 'ソウルから仁川空港までいくらですか', '首尔 仁川机场 多少钱', '공항 픽업 언제 와요?',
    '仁川空港からソウルまでの車を教えてください', '空港送迎サービスを教えてください', '공항 픽업 알려주세요', '机场接送多少人',
    'How much is airport pickup for 9 people?', 'How much is the airport pickup and the DMZ tour?', 'Can I change the date of my concert van?', 'Can I change the date because of the typhoon?', 'I want to change the date to January 5', 'Can I change the date and add 2 people?',
    'I was charged twice, when will I get my refund?', 'When will I get my tax refund?', '환불 언제 되나요 안 들어왔어요',
  ])('and one word more keeps the long answer here too: %s', question => { expect(plainAnswer(question)).toBeNull(); });
  it('the rule comes with every case that a person decides', () => {
    expect(CANCEL_SHORT.en).toMatch(/weather.*flight.*strike.*disaster.*illness.*show.*wrong charge.*our side/s);
    for (const lang of ['en', 'ko', 'ja', 'zh'] as const) expect(CANCEL_SHORT[lang]).toContain('24');
  });
  it.each([
    'How much from Myeongdong to Incheon airport?', 'How much is it from Incheon airport to Itaewon?', 'How much from Incheon airport to Myeongdong for 9 people?',
    'How much from Incheon Airport to Yongsan for 4 people 5 people', 'How much from Incheon airport to Myeongdong at 2am?', 'How much from Gimpo airport to Myeongdong?', 'How much from Incheon airport to Sokcho?',
    'How much from Jeju airport to Jeju city?', 'How much from Incheon airport to Myeongdong round trip?', 'How much from Incheon airport to Myeongdong and Gangnam?', 'How much is a taxi from Incheon airport to Myeongdong?',
    'How much from Incheon airport to Myeongdong with 8 bags', 'What car for 4 people from ICN to Hongdae?', 'How much from Incheon Airport to Busan Airport?', 'How much from Incheon airport to Myeongdong per person?', 'How much from Incheon airport to Busan Haeundae',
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
    for (const question of ['I booked a tour. Is there a guide who speaks Thai?', 'Can our driver speak Thai?', 'There is a typhoon, is there a guide?']) {
      expect((await ask(question, 'none', { status: 'handoff' })).reply, question).toContain(WHILE_WAITING.en);
    }
    expect((await ask('And in Thai?', 'none', { status: 'handoff', earlier: ['I booked a tour'] })).reply).toContain(WHILE_WAITING.en);
    expect((await ask('Is there a guide who speaks Thai?', 'none', { status: 'handoff', short: false })).reply).toContain(WHILE_WAITING.en);
  });
  it('a new date without a word about money reads how to change it and until when it is free to cancel, not the wrong charge and the tax of a shop', async () => {
    const plain = await ask('Can we move our tour from the 14th to the 16th?', 'CHG-1');
    expect(plain.reply).toContain(entries.get('CHG-1')!.en);
    expect(plain.reply).toContain(STILL_FREE.en);
    expect(plain.reply).toContain('My Page');
    expect(plain.escalate).toBe(true);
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
    expect(reply.split('\n\n')[0]).toMatch(/119.*112|112.*119/);
    expect(escalate).toBe(true);
  });
  it('the same people are told, with or without the brief words', async () => {
    for (const [question, ids] of [['Is there WiFi?', 'CAR-8'], ['Can you add a stop?', 'CHAR-6'], ['How much is the van?', 'QUOTE-1'], ['Can we cancel?', 'CXL-1'], ['Do you know a dentist?', 'none']]) {
      const [a, b] = [await ask(question, ids), await ask(question, ids, { short: false })];
      expect([a.escalate, a.reason, a.pause], question).toEqual([b.escalate, b.reason, b.pause]);
    }
  });
});

it('a phone charger is a thing in the van; a phone number beside it is still a number', () => {
  for (const text of ['Do you have a phone charger?', 'Can I charge my phone in the car?', '폰 충전 되나요', '車でスマホを充電できますか']) expect(leavesContact(text), text).toBe(false);
  for (const text of ['my phone charger is 010 2222 3333', 'Do you have a phone charger? Call my phone', '폰 충전 되나요? 제 폰은 공일공']) expect(leavesContact(text), text).toBe(true);
});

describe('a person is asked for together with something that has its own words', () => {
  it.each([
    ['기사님이 안 와요. 담당자랑 말할래요', '기사 연락처', 'now'], ['The driver is not here, I want to talk to a person', 'contact the driver directly', 'now'],
    ['저는 땅콩 알레르기가 있어요. 담당자랑 말하고 싶어요', '식당에 직접 확인', 'person'], ['I have a peanut allergy, can I talk to a person?', 'confirm directly with the restaurant', 'person'],
    ['차 안 오는데요. 상담원 연결해 주세요', '기사 연락처', 'now'], ['기사님이 아직 도착하지 않았어요. 상담원 불러 주세요', '기사 연락처', 'now'],
    ['로비에 있어요. 땅콩 알레르기가 있는데 상담원 연결해 주세요', '식당에 직접 확인', 'now'],
    ['로비에 있어요. 태풍 때문에 오늘 참석이 어려워요. 상담원 연결해 주세요', '이 규칙으로 정하지 않으니', 'now'], // the weather stays a person's decision
    ['我们中有人对花生过敏，请转人工', '请直接向餐厅确认', 'person'], // 有人 = "somebody" here, not the Japanese word for a person at the desk
    ['차 안에 와이파이 있어요? 상담원 연결', '담당자가 직접 확인', 'person'],
  ])('%s', async (question, words, reason) => {
    const answer = await ask(question, 'none', { status: 'handoff' });
    expect(answer.reply).toContain(words);
    expect(answer.reply).toContain('119');
    expect(answer).toMatchObject({ reason, escalate: true, pause: true });
  });
  it('a person alone gets the usual hand-over', async () => {
    const answer = await ask('담당자랑 말하고 싶어요', 'none', { status: 'handoff' });
    expect(answer.reply).not.toMatch(/기사|식당/);
    expect(answer).toMatchObject({ reason: 'person', pause: true });
  });
});

describe('four small gaps of the PC check (2026-12-27, night)', () => {
  it.each([['환불 언제 받아요?', REFUND_SHORT], ['환불은 언제 되나요?', REFUND_SHORT], ['환불 언제쯤 입금돼요?', REFUND_SHORT], ['예약일 변경은 무료인가요?', DATE_SHORT], ['투어일을 바꿀 수 있나요?', DATE_SHORT], ['예약 일자 변경 가능한가요?', DATE_SHORT]])('one more way to ask it: %s', (question, block) => {
    expect(plainAnswer(question)).toEqual([block]);
  });
  // Until when and whether are other questions than when the money comes.
  it.each(['환불 언제까지 되나요?', '환불 되나요?', '환불은 언제부터 안 되나요?', '예약 변경은 무료인가요?', '예약일이 언제인가요?', '예약일 변경 수수료는 얼마인가요?'])('no short answer: %s', question => {
    expect(plainAnswer(question)).toBeNull();
  });
  it.each([
    ['Our driver is late and there is a typhoon warning. What happens to our tour?', 'en'], ['태풍이 온다는데 기사님이 아직 안 오셨어요. 투어 하나요?', 'ko'],
    ['台風なのにドライバーがまだ来ません。ツアーはありますか？', 'ja'], ['台风来了，司机还没到，行程还照常吗？', 'zh'],
  ] as const)('a late driver and the weather in one message: a person decides it, and until when a cancellation is free: %s', async (question, lang) => {
    const { reply, reason } = await ask(question, 'none', { status: 'handoff', lang });
    expect(reply).toContain(`${ON_THE_SPOT_REST[lang]}\n\n${ASK_BACK[lang]}\n\n${SHORT_DEADLINE[lang]}`);
    expect(reason).toBe('now');
  });
  it.each(['눈 때문에 차 도착이 30분 늦어졌어요. 오늘 투어는 어떻게 되나요?', '비 때문에 기사님이 30분 늦으신대요. 오늘 투어 어떻게 하죠?', '비가 와서 차 도착이 늦어요. 투어 하나요?', '빙판길이라 기사님이 늦어요. 투어 하나요?', '눈이 쌓여서 기사님이 30분 늦는대요. 오늘 투어는 어떻게 되나요?', '비가 세차게 와서 기사님이 30분 늦으신대요. 오늘 투어 하나요?'])('snow, rain and ice too: %s', async question => {
    expect((await ask(question, 'none', { status: 'handoff', lang: 'ko' })).korean).toContain(ASK_BACK.ko);
  });
  it.each(['열차 도착이 30분 지연됐어요. 오늘 투어 참석이 어려워요.', '기차 도착이 30분 지연됐어요. 오늘 투어 참석이 어려워요.', '막차 도착이 늦어요. 오늘 투어 참석이 어려워요.', '열차가 30분 지연됐어요. 오늘 투어 참석이 어려워요.', '열차도착이 30분 지연됐어요. 오늘 투어 참석이 어려워요.'])('the train of the guest is not our car: %s', async question => {
    const { korean } = await ask(question, 'none', { status: 'handoff', lang: 'ko' });
    expect(korean).not.toContain('기사 연락처');
    expect(korean).toContain('이 규칙으로 정하지 않으니');
  });
  it.each(['공항 픽업 환불금이 아직 들어오지 않았어요. 상담원 연결해 주세요.', '공항 픽업 확인 메일이 오지 않았어요. 상담원 연결해 주세요.', '차량 예약 문자가 아직 오지 않았어요. 상담원 연결해 주세요.'])('money or a mail that has not come is no driver: %s', async question => {
    const answer = await ask(question, 'none', { status: 'handoff' });
    expect(answer.reason).toBe('person');
    expect(answer.korean).not.toContain('기사 연락처');
  });
  it('an answer that names our team tells our team, also when the model heard a greeting', async () => {
    const answer = await ask('예약일을 옮길 수 있나요?', 'none', { status: 'hello', lang: 'ko' });
    expect(answer.reply).toBe(DATE_SHORT.ko);
    expect(answer).toMatchObject({ escalate: true, reason: 'change' });
  });
  it('a late driver alone keeps the short line', async () => {
    expect((await ask('기사님이 아직 안 오셨어요', 'none', { status: 'handoff', lang: 'ko' })).reply).not.toContain(WHILE_WAITING.ko);
  });
  it.each(['차 도착 안 했어요. 상담원 연결해 주세요', '기사님이 아직 오지 않았어요. 상담원 연결해 주세요', '기사님이 안 오고 계세요. 상담원 연결해 주세요'])('a driver who has not come rings as something for now, also beside a request for a person: %s', async question => {
    const answer = await ask(question, 'none', { status: 'handoff' });
    expect(answer).toMatchObject({ reason: 'now', everyTime: true, pause: true });
    expect(answer.reply).toContain('기사 연락처');
  });
  it('"HUMAN" and the Korean name of a place, in two messages: a Japanese guest still reads Japanese', async () => {
    const answer = await decideAnswer({ question: 'HUMAN\n명동역', wantsPerson: true, personal: false, lastLanguage: 'ja', earlier: [], earlierForAi: [] } as never, { short: true } as never);
    expect(answer).toMatchObject({ language: 'ja', pause: true });
    for (const [question, words] of [['HUMAN\n다쳤어요', '119'], ['HUMAN\n땅콩알레르기예요', '식당에 직접 확인'], ['HUMAN\n기사님이 안 와요', '기사 연락처']]) { // whoever writes a sentence in Korean reads Korean
      const own = await decideAnswer({ question, wantsPerson: true, personal: false, lastLanguage: 'en', earlier: [], earlierForAi: [] } as never, { short: true } as never);
      expect(own.language, question).toBe('ko');
      expect(own.reply).toContain(words);
    }
  });
  const person = (question: string, lastLanguage: string) => decideAnswer({ question, personal: false, lastLanguage, earlier: [], earlierForAi: [] } as never, { short: true } as never);
  it.each([
    ['花生过敏，转人工', 'en', 'zh', '请直接向餐厅确认'], ['땅콩알레르기요. 상담원연결', 'en', 'ko', '식당에 직접 확인'], ['ピーナッツアレルギーです。担当者につないでください', 'en', 'ja', 'お店に直接ご確認'],
    ['HUMAN', 'ko', 'ko', '담당자가 직접 확인'], ['人工', 'en', 'zh', '工作人员'], ['人工', 'ja', 'ja', '担当者'], ['allergy,human agent', 'ko', 'ko', '식당에 직접 확인'],
  ])('the words of the message decide the language, and nothing of the answer is lost: %s after %s', async (question, before, lang, words) => {
    const answer = await person(question, before);
    expect(answer.language).toBe(lang);
    expect(answer.reply).toContain(words);
    expect(answer.pause).toBe(true);
  });
});
