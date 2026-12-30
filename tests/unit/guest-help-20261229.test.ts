/**
 * 운영자 2026-12-29: "디테일하게 메뉴얼은 많아도되는데 답하는 답에 구멍이 없었으면" / "쓸데없이 말하는거말고" /
 * "이모티콘안쓰고 마무리 웃는얼굴정돈 괜찮아" / "응대의 베스트는 사고수습".
 * AI 가 아무 번호도 못 골랐을 때(가장 나쁜 경우)에도 네 언어에서 맞는 첫 말이 나가는지 본다. 질문은 모두 지어낸 것이다.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HELP_TEXT, MANUAL_HELP, helpBlock, helpByWords } from '../../api/_shared/support-manual-help.js';
import { MANUAL_NEW, MANUAL_SHORT } from '../../api/_shared/support-manual-short.js';
import { inTrouble, mayWaitForTheDriver, waitsForTheDriver } from '../../api/_shared/auto-reply-center.js';
import { CHANGE, SHORT_DEADLINE, WHERE, buildChatInstruction, chatFailureReply, composeChatReply, isUrgentNote, loadChatEntries, parseChatChoice } from '../../api/_shared/support-chat.js';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
type Lang = typeof LANGS[number];
const entries = loadChatEntries() as Array<Record<string, string>>;
const byId = new Map(entries.map((item) => [item.id, item]));
const nothing = (lang: Lang, customerText: string) => composeChatReply({ raw: `CHECK | status=handoff | lang=${lang} | money=no | entries=none`, entries, customerText });
const EMOJI = /\p{Extended_Pictographic}/u;

const CASES: [string, Record<Lang, string>][] = [
  ['HELP-1', { ko: '교통사고가 났어요', en: 'We had a car accident', ja: '交通事故に遭いました', zh: '我们出车祸了' }],
  ['HELP-2', { ko: '차가 고장 났어요', en: 'The van broke down', ja: '車が故障しました', zh: '车抛锚了' }],
  ['HELP-3', { ko: '저희가 30분 늦을 것 같아요', en: 'We are running 30 minutes late', ja: '30分遅れそうです', zh: '我们会迟到30分钟' }],
  ['HELP-4', { ko: '아이가 안 보여요', en: 'I lost my son', ja: '子供がいなくなりました', zh: '孩子走丢了' }],
  ['HELP-7', { ko: '두 번 결제됐어요', en: 'I was charged twice', ja: '二重に請求されました', zh: '扣款两次了' }],
  ['HELP-8', { ko: '기사가 너무 불친절했어요', en: 'The driver was rude', ja: '運転手の態度が悪かったです', zh: '司机态度很差' }],
  ['HELP-9', { ko: '기사가 술 냄새가 나요', en: 'The driver smells of alcohol', ja: '運転手がお酒臭いです。飲酒運転です', zh: '司机喝酒了' }],
  ['CAR-12', { ko: '차에 휴대폰을 두고 내렸어요', en: 'I left my phone in the van', ja: '車に携帯を忘れました', zh: '我的手机落在车上了' }],
];

describe('something went wrong', () => {
  it.each(CASES)('%s: the first words fit in every language, although the AI found nothing', (id, texts) => {
    for (const lang of LANGS) {
      const answer = nothing(lang, texts[lang]);
      expect(helpByWords(texts[lang]), `${id} ${lang}`).toBe(id);
      expect(answer.reply.startsWith(byId.get(id)![lang]), `${id} ${lang}: ${answer.reply.slice(0, 80)}`).toBe(true);
      expect(answer.escalate, `${id} ${lang}`).toBe(true);
      expect(answer.reply).not.toMatch(EMOJI);
    }
  });
  it('a danger comes with 119 or 112, and with nothing about prices, tours or the cancellation rule', () => {
    for (const id of ['HELP-1', 'HELP-4', 'HELP-9']) for (const lang of LANGS) {
      const { reply } = nothing(lang, CASES.find(([key]) => key === id)![1][lang]);
      expect(reply).toMatch(/119/); expect(reply).toMatch(/112/);
      expect(reply).not.toMatch(/cocotripkr|US\$|₩|24/);
    }
  });
  it('a plan, a question about the rule or an ordinary question is not taken for an accident', () => {
    for (const text of ['What happens if we are late?', 'Is there a flat fee?', 'Can I smoke in the van?', 'Do you have insurance in case of an accident?', 'Can we leave our luggage in the van?', 'What time does the palace close?',
      '늦으면 어떻게 되나요?', '짐을 차에 두고 다녀도 되나요?', '경복궁은 몇 시에 닫나요?', '遅れたらどうなりますか？', '荷物は車に置いておけますか？', '迟到了怎么办？会取消吗', '行李可以放在车上吗？']) {
      expect(['HELP-1', 'HELP-2', 'HELP-4', 'HELP-5', 'HELP-8', 'HELP-9'], text).not.toContain(helpByWords(text));
    }
  });
  it('no first word admits fault, names an amount or a minute, or promises insurance', () => {
    for (const item of [...MANUAL_HELP, ...Object.values(HELP_TEXT)] as Array<Record<string, string>>) for (const lang of LANGS) {
      expect(item[lang], `${item.id} ${lang}`).not.toMatch(/₩|US\$|%|\d+ ?(?:분|minutes|分钟|分)(?![가-힣])|저희 잘못|our fault|当社の責任|我们的错|보험|insurance|保険|保险/i);
    }
  });
  it('only an accident or a driver problem rings again at night', () => {
    expect(isUrgentNote(nothing('en', 'The van broke down').note)).toBe(true);
    expect(isUrgentNote(nothing('en', 'We had a car accident').note)).toBe(true);
    for (const text of ['I was charged twice', 'The driver was rude', 'I left my phone in the van', 'Do you sell umbrellas?']) expect(isUrgentNote(nothing('en', text).note), text).toBe(false);
  });
});

describe('compensation (operator 2026-12-29)', () => {
  it('a full refund when we cannot run the trip; other costs are checked by a person, with no percentage', () => {
    const full = { ko: '전액 환불', en: 'full refund', ja: '全額返金', zh: '全额退款' };
    for (const lang of LANGS) {
      expect(byId.get('HELP-12')?.[lang]).toContain(full[lang]);
      expect(byId.get('HELP-12')?.[lang]).not.toMatch(/%|\d/);
    }
    expect(composeChatReply({ raw: 'CHECK | status=answer | lang=en | money=no | entries=HELP-12', entries, customerText: 'Do you compensate if the driver does not come?' }).escalate).toBe(true);
  });
  it.each([['ko', '공정거래위원회 기준으로는 20% 배상이라던데요'], ['en', 'The Fair Trade Commission compensation standard says 20%'], ['ja', '公正取引委員会の補償基準では20%ですよね'], ['zh', '根据公平交易委员会的赔偿标准应该是20%']] as [Lang, string][])(
    'a guest who names the official rule gets a person, never a "no" (%s)', (lang, text) => {
      const answer = composeChatReply({ raw: `CHECK | status=answer | lang=${lang} | money=no | entries=CXL-1`, entries, customerText: text });
      expect(answer.escalate).toBe(true);
      expect(answer.note).toContain('보상 기준');
      expect(answer.reply).not.toContain(byId.get('CXL-1')![lang]);
    });
});

describe('a brief answer is about what was asked', () => {
  const brief = (lang: Lang, customerText: string, picked = 'none', status = 'answer', money = 'no') => composeChatReply({ raw: `CHECK | status=${status} | lang=${lang} | money=${money} | entries=${picked}`, entries, customerText, brief: true });
  const DATE = { ko: '투어 날짜를 바꾸고 싶어요', en: 'Can I change the date of my tour?', ja: 'ツアーの日付を変更できますか', zh: '可以改期吗' };
  it('a new date gets the answer about the date and nothing else; a message that the manual did not answer gets the hand-over too', () => {
    for (const lang of LANGS) {
      const answer = brief(lang, DATE[lang], 'CHG-1');
      expect(answer.reply).toBe(byId.get('CHG-1')![lang]);
      const open = brief(lang, DATE[lang], 'none', 'handoff');
      expect(open.reply.split('\n\n')[0]).toBe(byId.get('CHG-1')![lang]);
      expect(open.reply).not.toContain(byId.get('CXL-1')![lang]);
      expect(answer).toMatchObject({ escalate: true }); expect(answer.note).toMatch(/^취소·변경/);
    }
    expect(brief('en', 'I typed the wrong flight number, can I change it?', 'CHG-4').reply).toContain(byId.get('CHG-4')!.en);
    expect(brief('en', 'Can we change the places on the tour?', 'TOUR-21').reply).toBe(byId.get('TOUR-21')!.en);
  });
  it('a cancellation or a refund beside it still brings the whole rule; a payment made or a reason does not', () => {
    for (const text of ['Can I change the date or cancel?', 'Change my date or give me a refund']) {
      expect(brief('en', text, 'CHG-1').reply, text).toContain(byId.get('CXL-1')!.en);
    }
    for (const text of ['I paid already, can I change the date?', 'There is a typhoon, can I change the date?', 'Can I change the date?']) {
      expect(brief('en', text, 'CHG-1', 'answer', 'yes').reply.startsWith(byId.get('CHG-1')!.en), text).toBe(true);
      expect(brief('en', text, 'CHG-1', 'answer', 'yes').reply, text).not.toContain(byId.get('CXL-1')!.en);
    }
  });
  it('a question about the refund policy gets the rule and where to see a booking, and nothing before it', () => {
    const texts = { ko: '환불 규정이 어떻게 되나요?', en: 'What is your refund policy?', ja: '返金規定はどうなっていますか？', zh: '退款政策是什么？' };
    for (const lang of LANGS) {
      expect(brief(lang, texts[lang], 'CXL-1').reply).toBe(`${byId.get('CXL-1')![lang]}\n\n${WHERE[lang]}`);
      expect(brief(lang, texts[lang], 'CXL-1').escalate).toBe(true);
      expect(WHERE[lang].length).toBeLessThan(CHANGE[lang].length);
    }
    expect(brief('en', 'What is the refund policy? I was charged twice and have no booking', 'CXL-1').reply).not.toBe(brief('en', 'What is your refund policy?', 'CXL-1').reply);
  });
  it('the site chat answers in the same short way as WhatsApp', () => {
    const source = readFileSync('api/chat.js', 'utf8');
    expect(source).toMatch(/maybeUrgent: inTrouble\(message\) \};/);
    expect(source).toMatch(/\.\.\.signs, brief: true \}\);/);
    expect(source).toMatch(/chatFailureReply\(language, message, earlier, true, signs\)/);
    expect(source).toContain('chatFailureReply(language, message, earlier, true');
  });
});

describe('short and without emoji', () => {
  it('no entry has an emoji, and one smile stands only at the end of the answer to a thank-you', () => {
    for (const item of entries) for (const lang of LANGS) expect(item[lang], `${item.id} ${lang}`).not.toMatch(EMOJI);
    for (const lang of LANGS) {
      const say = (status: string, customerText: string) => composeChatReply({ raw: `CHECK | status=${status} | lang=${lang} | money=no | entries=none`, entries, customerText }).reply;
      expect(say('hello', 'Hello')).not.toMatch(EMOJI);
      const thanks = say('thanks', 'Thank you');
      expect(thanks.match(new RegExp(EMOJI, 'gu'))).toEqual(['😊']);
      expect(thanks.endsWith('😊')).toBe(true);
      for (const reply of [say('handoff', 'Do you sell umbrellas?'), say('answer', 'How much is it?'), chatFailureReply(lang, 'I want to cancel', []).reply]) expect(reply).not.toMatch(EMOJI);
    }
  });
  it('no answer is longer than 100 English words', () => {
    const long = entries.map((item) => [item.id, item.en.split(/\s+/).length] as const).filter(([, words]) => words > 100);
    expect(long).toEqual([]);
  });
  it('every new or shortened answer has all four languages and reaches the guest', () => {
    for (const [id, text] of [...Object.entries(MANUAL_SHORT), ...MANUAL_NEW.map((item) => [item.id, item])] as [string, Record<Lang, string>][]) for (const lang of LANGS) {
      expect(text[lang]?.length, `${id} ${lang}`).toBeGreaterThan(20);
      expect(byId.has(id), id).toBe(true);
      expect(byId.get(id)![lang]).not.toMatch(/\{|\}/);
    }
  });
});

describe('what the PC check found (2026-12-29)', () => {
  const ask = (lang: string, text: string, ids = 'none', status = 'answer') => composeChatReply({
    raw: `CHECK | status=${ids === 'none' ? 'missing' : status} | lang=${lang} | money=no | entries=${ids}`, entries: loadChatEntries(), customerText: text, brief: true,
    onTheSpot: waitsForTheDriver(text), maybeWaiting: mayWaitForTheDriver(text), maybeUrgent: inTrouble(text),
  }) as { reply: string; korean: string; note: string; escalate: boolean; help?: string };
  it.each([
    ['en', 'My son has lost his passport'], ['ko', '아이가 가방을 잃어버렸어요'], ['ko', '아이가 여권 잃어버렸어요'], ['zh', '孩子的护照丢了'],
    ['en', "I can't find my son's jacket"], ['ja', '息子のパスポートが見つかりません'], ['ko', '아이 폰이 안 보여요'], ['zh', '找不到孩子的护照'],
  ])('%s: a lost thing is no lost child: %s', (lang, text) => { expect(ask(lang, text).help).not.toBe('HELP-4'); });
  it.each([
    ['en', 'My son is missing'], ['en', 'My son has lost his way'], ['ko', '아이가 길을 잃어버렸어요'], ['ko', '아이가 갑자기 안 보여요'], ['ko', '아들을 잃어버렸어요'],
    ['ja', '息子が見つかりません'], ['ja', '娘の姿が見当たりません'], ['zh', '找不到我的孩子'], ['zh', '孩子不见了'],
  ])('%s: a lost child stays one: %s', (lang, text) => { expect(ask(lang, text).help).toBe('HELP-4'); });
  it.each([
    ['en', 'The driver is late. This is unacceptable.'], ['ko', '기사님이 안 왔어요. 최악이에요'], ['ja', 'ドライバーが来ません。最悪です'], ['zh', '司机还没来，太差了'],
    ['en', 'The driver is late, can we take a taxi and will you pay?'], ['ko', '기사가 안 와요. 택시비 주나요?'],
  ])('%s: a missing driver beside a complaint or a taxi rings at night: %s', (lang, text) => {
    const answer = ask(lang, text);
    expect(answer.help).toBe('MEET-5');
    expect(isUrgentNote(answer.note)).toBe(true);
    if (/taxi|택시/.test(text)) expect(answer.korean).toContain('영수증');
  });
  it('a delay of yesterday is a complaint, and a taxi that was taken today still rings', () => {
    for (const [lang, text] of [['en', 'The driver was late yesterday. Unacceptable'], ['ko', '어제 기사님이 늦어서 불만이에요'], ['en', 'The driver was rude']]) {
      expect(ask(lang, text).help).toBe('HELP-8');
      expect(isUrgentNote(ask(lang, text).note)).toBe(false);
    }
    const taken = ask('en', 'The driver never came so we took a taxi. Will you refund it?');
    expect([taken.help, isUrgentNote(taken.note)]).toEqual(['HELP-11', true]);
  });
  it('a refund beside a missing confirmation mail names the free deadline, a double charge does not', () => {
    for (const [lang, text] of [['ko', '확인 메일이 안 와요. 환불해 주세요'], ['en', 'No confirmation email yet. I want a refund.'], ['ja', '確認メールが届きません。返金してください'], ['zh', '没收到确认邮件，我要退款']]) {
      expect(ask(lang, text, 'CXL-1').korean).toContain(SHORT_DEADLINE.ko);
    }
    expect(ask('en', 'I was charged twice, please refund one').korean).not.toContain(SHORT_DEADLINE.ko);
  });
  it('a driver who has come and a question about insurance are no emergency, an accident is', () => {
    for (const [lang, text] of [['en', 'The driver is here. Where do we meet?'], ['ko', '기사님 왔어요, 어디서 만나요?'], ['ko', '교통사고가 나면 보험이 되나요?'], ['en', 'If there is an accident, does the insurance cover us?'], ['ja', '事故が起きたら保険は使えますか'], ['zh', '如果发生事故，保险赔吗？']]) {
      const answer = ask(lang, text, 'CAR-9');
      expect([text, answer.help, isUrgentNote(answer.note)]).toEqual([text, undefined, false]);
    }
    for (const [lang, text] of [['en', 'We had an accident. If we go to hospital does the insurance cover it?'], ['ko', '교통사고가 났어요 보험 되나요']]) expect(ask(lang, text, 'CAR-9').help).toBe('HELP-1');
  });
  it('a long wait at the airport reaches staff although the model picked only the airport answer', () => {
    for (const [lang, text] of [['ko', '공항에서 30분째 기다려요'], ['en', 'We have been waiting at the airport for 30 minutes']]) {
      const answer = ask(lang, text, 'MEET-1');
      expect(answer.escalate && isUrgentNote(answer.note)).toBe(true);
    }
    for (const [lang, text] of [['en', 'Is it free waiting for 90 minutes?'], ['ko', '90분 동안 기다려 주나요?']]) expect(ask(lang, text, 'AIR-14').escalate).toBe(false);
  });
  it('an accident rings at night also when the AI failed', () => {
    expect(isUrgentNote(chatFailureReply('ko', '교통사고가 났어요', [], true).note)).toBe(true);
    expect(chatFailureReply('en', 'Do you sell umbrellas?', [], true).note).toBe('AI 오류로 답하지 못함');
  });
});

// Third PC check (2026-12-29, 05:16): the words were wrong again in 13 new sentences. The AI now marks what is urgent, and the words can only add to it.
describe('the AI marks what is urgent', () => {
  const entries = loadChatEntries();
  const language = (text: string) => (/[가-힣]/.test(text) ? 'ko' : /[ぁ-んァ-ン]/.test(text) ? 'ja' : /[一-龥]/.test(text) ? 'zh' : 'en');
  const ask = (text: string, ids: string, urgent: string | null, status = ids === 'none' ? 'handoff' : 'answer') => composeChatReply({
    raw: `CHECK | status=${status} | lang=${language(text)} | money=no |${urgent === null ? '' : ` urgent=${urgent} |`} entries=${ids}`, entries, customerText: text, brief: true,
    onTheSpot: waitsForTheDriver(text), maybeWaiting: mayWaitForTheDriver(text), maybeUrgent: inTrouble(text),
  }) as { reply: string; korean: string; note: string; escalate: boolean; urgent: boolean; help?: string };

  it('the instruction asks for it, and only a clear no is a no', () => {
    expect(buildChatInstruction(entries)).toContain('| money=<money> | urgent=<urgent> | cancel=<cancel> | entries=<ids>');
    const read = (part: string) => parseChatChoice(`CHECK | status=answer | lang=en | money=no | ${part}entries=CAR-9`)?.urgent;
    expect([read('urgent=no | '), read('urgent=yes | '), read('urgent=maybe | '), read('urgent=not sure | '), read('urgent= | '), read('')]).toEqual(['no', 'yes', 'yes', 'yes', '', '']);
  });
  it.each([
    ['아이와 가방이 없어졌어요', 'HELP-4'], ['We lost our daughter and the bag, but only found the bag', 'HELP-4'], ['누가 계속 따라와요. 가방도 없어졌어요', 'HELP-9'], ['차가 뒤에서 받혔어요. 보험 되나요?', 'HELP-1'], ['얼굴이 자꾸 이상해져요, 아까 새우 먹었어요', 'HELP-10'],
  ])('a danger that the AI named is never replaced, whatever it marks: %s', (text, id) => {
    for (const urgent of ['yes', 'no', null]) expect([ask(text, `${id},CAR-12`, urgent).help, ask(text, `${id},CAR-12`, urgent).urgent]).toEqual([id, true]);
  });
  it.each([
    ['가방이 안 보여요. 누가 계속 따라와요', 'CAR-12'], ['예약은 어제 했어요. 기사님이 안 와요. 택시비 주나요?', 'HELP-11'], ['다른 차는 왔는데 우리 기사님은 안 와요. 택시비 주나요?', 'HELP-11'], ['공항에서 40분째 기다려도 아무도 안 와요. 확인 메일도 안 왔어요.', 'HELP-7'],
    ['방금 추돌당했어요. 사고가 나면 보험 처리되나요?', 'CAR-9'], ['Words that no list knows: we stand here all by ourselves', 'MEET-1'], ['여기 아무도 우리를 데리러 오질 않네요, 환불해 주세요', 'CXL-1'],
  ])('its yes rings beside anything else, and staff is named to the guest: %s', (text, id) => {
    const answer = ask(text, id, 'yes');
    expect([answer.urgent, answer.escalate, isUrgentNote(answer.note)]).toEqual([true, true, true]);
    expect(answer.korean).toMatch(/담당자/);
  });
  it('somebody who is followed reads no plain answer about lost things, and who waits reads about the driver first', () => {
    expect(ask('가방이 안 보여요. 누가 계속 따라와요', 'CAR-12', 'yes').korean).toMatch(/^담당자[^]*112/);
    expect(ask('공항에서 40분째 기다려도 아무도 안 와요. 확인 메일도 안 왔어요.', 'HELP-7', 'yes').korean.startsWith((helpBlock('MEET-5') as { ko: string }).ko)).toBe(true);
  });
  it.each([['Where is the child seat?', 'CAR-5'], ['大人2名、子供はいません', 'none'], ['내일 공항에서 기사님은 몇 분 기다려요?', 'AIR-14'], ["My child's passport is gone", 'CAR-12'], ['子供がいなくなりましたが、見つかりました', 'none'], ['We were lost in the beauty of Seoraksan', 'none'],
    ['Can we find our driver easily at gate 5?', 'MEET-1']])('its no keeps a plain question quiet and away from the police: %s', (text, id) => {
    const answer = ask(text, id, 'no');
    expect([answer.urgent, answer.help === 'HELP-4']).toEqual([false, false]);
  });
  it.each(['아이가 놀다가 사라졌어요', 'My son is missing', '기사님이 안 와요', 'The driver is not here', '공항에서 30분째 기다려요', '사람이 다쳤어요', '교통사고가 났어요'])('a wrong no cannot switch off what the words say for certain: %s', text => {
    expect(ask(text, 'none', 'no').urgent).toBe(true);
  });
  // Fourth PC check (2026-12-29, 08:40)
  it.each(['누가 계속 따라와요. 무서워요', 'Someone keeps following me, I am scared', 'We are being followed', '知らない男がずっとついてきます', '有人一直跟着我们', '가방이 안 보여요. 누가 계속 따라와요', '낯선 사람이 쫓아와요', 'A man threatened us', '救命'])('a clear threat rings although the AI says no: %s', text => {
    const answer = ask(text, 'none', 'no');
    expect([answer.urgent, answer.escalate, /119|112/.test(answer.korean)]).toEqual([true, true, true]);
  });
  it.each(['I am scared of heights. Is the cable car safe?', '고소공포증이 있어서 무서워요. 케이블카 꼭 타야 하나요?', 'Is there a police station near the hotel?', 'Can the van follow our own car?', '日程についてきいてもいいですか'])('fear of a cable car is no threat: %s', text => {
    expect(ask(text, 'INFO-1', 'no').urgent).toBe(false);
  });
  it('the driver that the AI named first stays first, with the receipt under it', () => {
    const answer = ask('예약한 건 어제인데 기사님이 안 와요. 택시비 주나요?', 'MEET-5,HELP-11', 'yes');
    expect(answer.help).toBe('MEET-5');
    expect(answer.korean).toContain('영수증');
  });
  it('a payment that did not go out twice keeps the free deadline', () => {
    for (const text of ['확인 메일이 안 와요. 두 번 결제된 건 아니에요. 내일 투어 환불은 언제까지 되나요?', 'No confirmation email. I was not charged twice. Until when can I get a refund?', '没收到确认邮件，不是重复扣款，我想退款']) expect(ask(text, 'HELP-7,CXL-1', 'no').korean).toContain(SHORT_DEADLINE.ko);
  });
  it('a daughter in a red jacket is no lost jacket when the AI failed', () => {
    for (const text of ['My daughter wearing a red jacket is missing.', 'My son with the blue backpack has disappeared']) expect(chatFailureReply('en', text, [], true).korean).toContain('112');
    expect((chatFailureReply('en', 'My daughter wearing a red jacket is missing.', [], true) as { help?: string }).help).toBe('HELP-4');
  });
  it('somebody hurt who names a consumer agency reads 119, and not our cancellation rule', () => {
    for (const ids of ['HELP-1,CXL-1', 'CXL-1', 'none']) {
      const answer = ask('투어 중 다쳤어요. 소비자원 기준으로 환불액이 얼마인가요?', ids, 'yes');
      expect(answer.korean).toContain('119');
      expect(answer.korean).not.toContain(loadChatEntries().find(item => item.id === 'CXL-1')!.ko.slice(0, 40));
    }
  });
  it('without its mark, or without a line that can be read, whatever goes to our team rings', () => {
    expect(ask('Do you sell umbrellas?', 'none', null).urgent).toBe(true);
    expect(ask('Do you sell umbrellas?', 'none', 'no').urgent).toBe(false);
    expect((composeChatReply({ raw: 'I think it is fine', entries, customerText: 'Do you sell umbrellas?', brief: true }) as { urgent: boolean }).urgent).toBe(true);
    expect((chatFailureReply('en', '혹시 기사님이 왜 안 오시는지', [], true) as { urgent: boolean }).urgent).toBe(true);
    expect((chatFailureReply('en', 'Do you sell umbrellas?', [], true) as { urgent: boolean }).urgent).toBe(true);
    expect(readFileSync('api/chat.js', 'utf8')).toContain('urgent: escalate && answer.urgent === true });');
  });
  it('a refund beside a mail that has not come always names the free deadline, a payment that went out twice does not', () => {
    for (const text of ['결제하고 스팸함을 두 번 봤는데 아무것도 없어요. 환불해 주세요', 'I paid and looked twice in my spam folder, nothing there. I want a refund']) expect(ask(text, 'HELP-7,CXL-1', 'no').korean).toContain(SHORT_DEADLINE.ko);
    for (const text of ['두 번 결제됐어요. 하나 환불해 주세요', 'I was charged twice, please refund one', '二重に請求されました。返金してください', '扣了两次款，请退款']) expect(ask(text, 'HELP-7', 'no').korean).not.toContain(SHORT_DEADLINE.ko);
  });
  it("a consumer agency's rule is weighed by a person, never by our own cancellation rule", () => {
    for (const text of ['소비자원 규정으로는 환불이 얼마예요?', 'What does the consumer agency say about refunds?']) expect(ask(text, 'CXL-1', 'no').korean).not.toContain(loadChatEntries().find(item => item.id === 'CXL-1')!.ko.slice(0, 40));
  });
});

// Second PC check (2026-12-29, 04:00): one more word beside it changed the answer, and the alarm with it. Now the alarm reads the guest's words by itself.
describe('the alarm at night does not hang on the answer', () => {
  const entries = loadChatEntries();
  const signs = (text: string) => ({ onTheSpot: waitsForTheDriver(text), maybeWaiting: mayWaitForTheDriver(text), maybeUrgent: inTrouble(text) });
  const ask = (text: string, ids = 'none', status = ids === 'none' ? 'handoff' : 'answer') => composeChatReply({
    raw: `CHECK | status=${status} | lang=${/[가-힣]/.test(text) ? 'ko' : /[ぁ-んァ-ン]/.test(text) ? 'ja' : /[一-龥]/.test(text) ? 'zh' : 'en'} | money=no | entries=${ids}`, entries, customerText: text, brief: true, ...signs(text),
  }) as { reply: string; korean: string; note: string; escalate: boolean; help?: string };
  const rings = (text: string, ids?: string) => { const answer = ask(text, ids); return answer.escalate && isUrgentNote(answer.note); };

  it.each(["My son's passport is missing", "My daughter's bag is missing", 'The passport of my son is missing', '아이가 공원에서 놀다가 신발을 잃어버렸어요', '아이 카시트가 안 보여요', '息子の時計が見つかりません', '我儿子的手机找不到了',
    'My wife left her purse and it is gone', "We can't find our tickets and my son is hungry"])('a lost thing gets its own entry and waits until the morning: %s', text => {
    expect([ask(text).help, rings(text)]).toEqual(['CAR-12', false]);
  });
  it.each(['아이가 놀다가 사라졌어요', '아이가 저기 뛰어가는 사이 없어졌어요', '駅の前で息子がいなくなりました', '息子が車の前でいなくなりました', '孩子在玩的时候不见了', '孩子在出口不见了', 'My son was playing and then he disappeared',
    'My son lost his bag and now he is missing', "My son's gone missing", '가방을 사는데 아이가 사라졌어요', '아이가 책을 보다가 사라졌어요', '아이가 호텔에서 없어졌어요', '아이가 없어졌어요 보험 되나요', 'My daughter went to get her bag and is missing',
    '아이를 아직 못 찾았어요', 'My son is missing. Have you found him?', '아이가 안 보여요. 가방은 찾았어요', 'We found his bag but my son is still missing', '息子がまだ見つかりません'])('a person who is gone: %s', text => {
    expect([ask(text).help, rings(text)]).toEqual(['HELP-4', true]);
    // the same when the AI failed or its answer cannot be read
    expect(isUrgentNote(chatFailureReply('en', text, [], true, signs(text)).note)).toBe(true);
    expect(chatFailureReply('en', text, [], true).korean).toContain('112');
  });
  it.each(['子供が見つかりました', '아이를 찾았어요, 감사합니다', 'We found our son, thank you', '孩子找到了，谢谢', 'We lost our son but we found him', '迷子の息子が見つかりました'])('a person who is back is not sent to the police: %s', text => {
    expect(ask(text).help).not.toBe('HELP-4');
  });
  it.each(['어제 예약했는데 지금 기사님이 안 와요. 택시비 주나요?', '기사님이 약속 시간 지난 지 30분인데 안 와요. 택시비 주나요?', '약속 시간 지난 지 30분인데 기사님이 안 와요', 'We booked yesterday and the driver is not here. Will you pay for a taxi?',
    '昨日予約しましたが、ドライバーがまだ来ません。タクシー代は出ますか', '昨天预订的，司机现在还没来，打车费你们付吗？', "The driver is late and I don't know if he is coming. I want a refund", '기사님이 안 오면 택시 타도 돼요? 30분째 기다려요', 'No sign of our driver. Cancel my booking and refund me'])('a driver who has not come today: %s', text => {
    expect([ask(text).help, rings(text)]).toEqual(['MEET-5', true]);
  });
  it.each([['공항에서 30분째 기다려요. 확인 메일도 안 왔어요', 'MEET-1'], ['공항에서 30분째 기다리는데 추가 요금이 있나요?', 'AIR-14'], ['We have been waiting at the airport for 30 minutes. Do we pay extra?', 'AIR-14'],
    ["We've been waiting at the airport for 40 minutes and got no confirmation email", 'MEET-1'], ['비행기 내려서 40분 기다렸는데 환불해 주세요', 'CXL-1'], ['空港で30分待っています。追加料金はかかりますか', 'AIR-14'], ['我们在机场等了30分钟，要加钱吗？', 'AIR-14'],
    ['한 시간 넘게 기다리고 있어요 환불해 주세요', 'CXL-1']])('a long wait beside a mail, a price or a refund: %s', (text, ids) => { expect(rings(text, ids)).toBe(true); });
  it.each(['The driver was late yesterday. Unacceptable', '어제 기사님이 늦었어요. 보상해 주세요', '지난주 투어 때 기사님이 늦게 왔어요', 'What if the driver is late?', '기사님이 늦으면 어떻게 하나요?', 'ドライバーが来なかったらどうすればいいですか', '如果司机迟到怎么办？',
    'Where will the driver wait tomorrow at the airport?', '공항에서 기사님은 어디서 기다리나요?', 'How do I find my driver at Incheon when I land?', '아이 카시트 있나요?', '친구가 예약했는데 이름을 바꿀 수 있나요?'])('a day that is over and a plan wake nobody: %s', text => { expect(rings(text)).toBe(false); });
  it.each(['We are in a car accident. Please check if this accident is covered.', '교통사고예요. 보험이 되면 좋겠어요', '사고가 났는데 사고가 나면 보험이 되나요?', '事故です。保険は使えますか', '发生车祸，如果是事故保险赔吗'])('an accident beside the insurance stays one: %s', text => {
    expect(rings(text, 'CAR-9')).toBe(true);
    expect(ask(text, 'CAR-9').korean).toContain('119');
  });
  it('somebody hurt rings also when the AI failed', () => {
    for (const text of ['사람이 다쳤어요', '숨을 못 쉬어요', 'He is not breathing', '怪我をしました', '有人受伤了']) {
      const answer = chatFailureReply('en', text, [], true);
      expect([text, isUrgentNote(answer.note), answer.korean.includes('119')]).toEqual([text, true, true]);
    }
  });
  it('the spam folder that was checked twice is no double payment: the free cancellation is named', () => {
    for (const text of ['확인 메일이 안 와요. 스팸함을 두 번 확인했어요. 환불해 주세요', 'No confirmation email. I checked spam twice. Please refund', '確認メールが届きません。迷惑メールも2回確認しました。返金してください', '没收到确认邮件，垃圾邮件看了两次，我要退款']) {
      expect(ask(text, 'CXL-1').korean).toContain(SHORT_DEADLINE.ko);
    }
  });
});

describe('투어마다 떠나는 시각과 돌아오는 시각 (운영자 결정 2026-12-29)', () => {
  const entries = loadChatEntries('2026-12-30') as Array<{ id: string; en: string; ko: string; ja: string; zh: string }>;
  const of = (id: string) => entries.find(item => item.id === id)!;
  const TIMES: Array<[string, RegExp[]]> = [
    ['TOUR-6', [/9 hours.*9 AM.*about 6 PM/, /9시간.*오전 9시.*오후 6시쯤/, /9時間.*午前9時.*午後6時ごろ/, /9小时.*上午9点.*下午6点左右/]],
    ['TOUR-11', [/8 AM.*about 6 PM.*about 8 PM/, /오전 8시.*오후 6시쯤.*저녁 8시쯤/, /午前8時.*午後6時ごろ.*午後8時ごろ/, /上午8点.*下午6点左右.*晚上8点左右/]],
    ['TOUR-12', [/7 AM.*about 7:30 PM/, /오전 7시.*오후 7시 30분쯤/, /午前7時.*午後7:30ごろ/, /上午7点.*晚上7:30左右/]],
    ['TOUR-13', [/Busan hotel at 9 AM.*about 7 PM/, /부산 호텔에서 오전 9시.*오후 7시쯤/, /釜山のホテルを午前9時.*午後7時ごろ/, /上午9点从釜山酒店.*下午7点左右/]],
    ['TOUR-53', [/9 AM.*about 6 PM/, /오전 9시.*오후 6시쯤/, /午前9時.*午後6時ごろ/, /上午9点.*下午6点左右/]],
    ['TOUR-54', [/6 AM.*about 10 PM/, /오전 6시.*밤 10시쯤/, /午前6時.*午後10時ごろ/, /上午6点.*晚上10点左右/]],
  ];
  it.each(TIMES)('%s 는 네 언어로 두 시각을 말한다', (id, [en, ko, ja, zh]) => {
    expect(of(id).en).toMatch(en); expect(of(id).ko).toMatch(ko); expect(of(id).ja).toMatch(ja); expect(of(id).zh).toMatch(zh);
  });
  it('시각을 묻는 답은 모든 투어를 말하고, 담당자에게 미루지 않는다', () => {
    const all = of('TOUR-19');
    for (const name of ['Seoul City 9 AM to about 6 PM', 'Gyeongju 6 AM', 'Danyang 7 AM', 'Seoraksan & Sokcho 7:30 AM', 'Nami Island & Chuncheon 8 AM', 'Majang Lake 9 AM', 'Busan City and Gyeongju 9 AM to about 7 PM']) expect(all.en).toContain(name);
    for (const id of ['TOUR-19', 'TOUR-54']) {
      const answer = composeChatReply({ raw: `CHECK | status=answer | lang=en | money=no | urgent=no | entries=${id}`, entries, customerText: 'What time does the Gyeongju tour leave?', earlier: [], brief: true });
      expect(answer.escalate).toBe(false);
      expect(answer.reply).toBe(of(id).en);
    }
  });
});
