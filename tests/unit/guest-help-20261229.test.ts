/**
 * 운영자 2026-12-29: "디테일하게 메뉴얼은 많아도되는데 답하는 답에 구멍이 없었으면" / "쓸데없이 말하는거말고" /
 * "이모티콘안쓰고 마무리 웃는얼굴정돈 괜찮아" / "응대의 베스트는 사고수습".
 * AI 가 아무 번호도 못 골랐을 때(가장 나쁜 경우)에도 네 언어에서 맞는 첫 말이 나가는지 본다. 질문은 모두 지어낸 것이다.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HELP_TEXT, MANUAL_HELP, helpByWords } from '../../api/_shared/support-manual-help.js';
import { MANUAL_NEW, MANUAL_SHORT } from '../../api/_shared/support-manual-short.js';
import { inTrouble, mayWaitForTheDriver, waitsForTheDriver } from '../../api/_shared/auto-reply-center.js';
import { CHANGE, HANDOFF_REPLY, SHORT_DEADLINE, STILL_FREE, WHERE, chatFailureReply, composeChatReply, isUrgentNote, loadChatEntries } from '../../api/_shared/support-chat.js';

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
      expect(open.reply).toBe([HANDOFF_REPLY[lang], byId.get('CHG-1')![lang], STILL_FREE[lang]].join('\n\n'));
      expect(answer).toMatchObject({ escalate: true }); expect(answer.note).toMatch(/^취소·변경/);
    }
    expect(brief('en', 'I typed the wrong flight number, can I change it?', 'CHG-4').reply).toContain(byId.get('CHG-4')!.en);
    expect(brief('en', 'Can we change the places on the tour?', 'TOUR-21').reply).toBe(byId.get('TOUR-21')!.en);
  });
  it('money, a reason or a cancellation beside it still brings the whole rule', () => {
    for (const text of ['I paid already, can I change the date?', 'There is a typhoon, can I change the date?', 'Can I change the date or cancel?', 'Change my date or give me a refund']) {
      expect(brief('en', text, 'CHG-1').reply, text).toContain(byId.get('CXL-1')!.en);
    }
    expect(brief('en', 'Can I change the date?', 'CHG-1', 'answer', 'yes').reply).toContain(byId.get('CXL-1')!.en);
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
    expect(source).toMatch(/maybeUrgent: inTrouble\(message\), brief: true,/);
    expect(source).toContain('chatFailureReply(language, message, earlier, true)');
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
