/** 진짜 AI 가상 시험(2026-12-29)에서 AI 가 다른 답을 고른 물음. 글 전체가 그 물음일 때만 정해진 답이 나가고, 한마디라도 더 있으면 전과 같다. 글은 모두 지어낸 것이다. */
import { describe, expect, it } from 'vitest';
import { composeChatReply, loadChatEntries } from '../../api/_shared/support-chat.js';
import { AFTER_TROUBLE, FOUND_AGAIN, IF_ACCIDENT, sureQuestion } from '../../api/_shared/support-sure.js';

const entries = loadChatEntries() as Array<Record<string, string>>;
const byId = new Map(entries.map(item => [item.id, item]));
const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
/** What the real AI wrote for these questions: a wrong entry, and the night bell. */
const wrong = (customerText: string, lang: string, earlier: string[] = []) => composeChatReply({
  raw: `CHECK | status=partial | lang=${lang} | money=yes | urgent=yes | entries=CXL-1`, entries, customerText, earlier, brief: true });

const SAME: Array<[string, Record<string, string>, boolean, Partial<Record<typeof LANGS[number], string[]>>]> = [
  ['사고가 나면', IF_ACCIDENT, false, {
    en: ['What happens if there is an accident during the tour?', 'Hi, what do you do if we have a car accident'], ko: ['투어 중에 사고가 나면 어떻게 되나요?', '만약 이동 중에 교통사고가 나면 어떻게 처리해 주시나요?'],
    ja: ['もしツアー中に事故があったらどうなりますか？'], zh: ['如果路上出了事故，你们怎么处理？'] }],
  ['기사가 안 오면', byId.get('HELP-12')!, true, {
    en: ['If the driver does not show up, do I get my money back?', 'Do we get a refund if our driver doesn’t show up?'], ko: ['당일에 기사님 사정으로 못 가면 얼마나 보상해 주시나요?'], ja: ['もし運転手が来なかったら返金されますか？'] }],
  ['한 사람 더', byId.get('CHG-3')!, true, { en: ['Can one more person join us?', 'One more friend wants to come along, is that ok? We are 5 now'], ko: ['한 사람이 더 따라와도 되나요?'], ja: ['もう一人追加できますか？'], zh: ['可以再加一个人吗？'] }],
  ['잘못 적음', byId.get('CHG-4')!, true, { en: ['I typed the wrong flight number in my booking'], ko: ['예약할 때 편명을 잘못 적었어요'], ja: ['便名を間違えました'], zh: ['航班号写错了'] }],
  ['쉬는 날', byId.get('TOUR-59')!, false, { en: ['Which days are the tours closed?'], ko: ['투어 쉬는 날이 언제인가요?'], ja: ['ツアーの休みはいつですか？'], zh: ['一日游哪天休息？'] }],
  ['단양 화요일', byId.get('TOUR-26')!, false, { en: ['Can I book the Danyang tour on a Tuesday?', 'Is the Danyang tour available on Tuesdays?', 'Is the skywalk open on Tuesday?'], ko: ['단양 투어 화요일에도 예약되나요?', '화요일에 단양 투어 갈 수 있나요?'], ja: ['丹陽ツアーは火曜日も予約できますか？'], zh: ['周二可以预订丹阳一日游吗？'] }],
  ['현금', byId.get('PAY-11')!, false, { en: ['Can I pay the driver in cash on the day?'], ko: ['당일에 기사님께 현금으로 내도 되나요?'], ja: ['当日ドライバーに現金で払えますか？'], zh: ['可以付现金吗？'] }],
  ['찾음', FOUND_AGAIN, true, { en: ['We found him, thank you! He was in the gift shop'], ko: ['아까 못 찾던 아이 찾았어요. 감사합니다'], ja: ['子どもが見つかりました。ありがとうございます'], zh: ['孩子找到了，谢谢'] }],
];

describe('뻔한 한 가지 물음에는 정해진 답', () => {
  it.each(SAME)('%s: 네 언어에서 그 답만 나가고 밤 알림은 울리지 않는다', (_name, block, staff, questions) => {
    for (const lang of LANGS) for (const question of questions[lang] || []) {
      const answer = wrong(question, lang);
      expect(answer.korean, question).toBe(block.ko);
      expect(answer.reply, question).toBe(block[lang]);
      expect([answer.escalate, answer.urgent], question).toEqual([staff, false]);
    }
  });
  it.each([
    'What happens if there is an accident during the tour? We just had one', 'There was an accident during the tour', 'What do we do, we had an accident', '투어 중에 사고가 났어요 어떻게 하나요?', 'ツアー中に事故がありました。どうなりますか？', '路上出了事故，怎么办？',
    'If the driver does not show up in 5 minutes, do I get my money back?', 'The driver did not show up, do I get my money back?', '기사님이 안 오셨는데 환불되나요?', '아이 찾았어요❓', '기사님이 안 오시면 보상해 주나요?', '사정으로 못 가면 환불되나요?', '司机没来，可以退款吗？', '如果司机没来，会赔偿吗？',
    'We found him but he is hurt', 'We found him, he is in the hospital', '아이 찾았는데 다쳤어요', 'A man keeps following us, can one more person join us?', 'Can I pay the driver in cash on the day? He is asking for more money', 'I typed the wrong flight number in my booking and I want to cancel',
  ])('더 있거나 지금 일이면 정하지 않는다: %s', text => { expect(sureQuestion(text)).toBeNull(); });
  it('바로 앞에 급한 일이 있었으면 물음처럼 보여도 전처럼 알린다', () => {
    const answer = wrong('What happens if there is an accident during the tour?', 'en', ['My father was hit by a car']);
    expect(answer.urgent).toBe(true);
    expect(answer.korean).not.toContain(IF_ACCIDENT.ko);
    expect(wrong('We found him, thank you!', 'en', ['He is bleeding']).korean).not.toContain(FOUND_AGAIN.ko);
  });
  const after = (customerText: string, lang: string, earlier: string[], urgent: string, ids: string) => composeChatReply({
    raw: `CHECK | status=answer | lang=${lang} | money=no | urgent=${urgent} | entries=${ids}`, entries, customerText, earlier, brief: true });
  it('아직 찾는 부모의 물음과, 한 명만 찾은 글에는 다행이라고 하지 않는다', () => {
    for (const [text, lang, before] of [['아이 찾았어요?', 'ko', '아이가 안 보여요'], ['孩子找到了？', 'zh', '孩子不见了'], ['we found him?', 'en', 'I lost my son'], ['We found our son.', 'en', 'I lost my son and daughter.'],
      ['아들 찾았어요', 'ko', '아들이랑 딸이 안 보여요'], ['息子が見つかりました', 'ja', '息子と娘がいなくなりました'], ['儿子找到了', 'zh', '儿子和女儿都不见了']]) {
      const answer = after(text, lang, [before], 'yes', 'HELP-4');
      expect(answer.korean, text).toContain('112');
      expect(answer.urgent, text).toBe(true);
      expect(after(text, lang, [before], 'no', 'none').korean, text).not.toContain(FOUND_AGAIN.ko);
    }
    expect(sureQuestion('아이 찾았어요?')).toBeNull();
    expect(after('We found him, thank you!', 'en', ['I lost my son'], 'no', 'none').korean).toBe(FOUND_AGAIN.ko);
    expect(after('아이 찾았어요. 감사합니다', 'ko', ['아이가 안 보여요'], 'no', 'none').korean).toBe(FOUND_AGAIN.ko);
  });
  it('급한 일이 있던 대화는 감사 인사만으로 닫지 않고, 따로 적은 두 사람도 센다', () => {
    const thanks = (text: string, before: string[]) => composeChatReply({ raw: 'CHECK | status=thanks | lang=ko | money=no | urgent=no | entries=none', entries, customerText: text, earlier: before, brief: true });
    expect(thanks('감사합니다', ['미아동 호텔에서 타도 되나요?']).escalate).toBe(false);
    expect(thanks('감사합니다', ['에어프레미아 타고 인천공항에 도착해요. 어디서 만나나요?']).escalate).toBe(false);
    for (const before of [['아들이랑 딸이 안 보여요'], ['아들이 안 보여요', '딸도 안 보여요'], ['아이 둘이 미아가 됐어요']]) for (const text of ['아들 찾았어요. 감사합니다', '아들 찾았어요']) {
      const answer = thanks(text, before);
      expect(answer.korean, text).toBe(AFTER_TROUBLE.ko);
      expect(answer.escalate, text).toBe(true);
      expect(answer.korean).not.toContain('😊');
    }
    expect(thanks('아이 찾았어요. 감사합니다', ['아이가 안 보여요']).korean).toBe(FOUND_AGAIN.ko);
    for (const lang of LANGS) expect(FOUND_AGAIN[lang]).toContain('112');
    expect(thanks('감사합니다', ['DMZ 투어 얼마예요?']).korean).toContain('😊');
    expect(thanks('감사합니다', ['DMZ 투어 얼마예요?']).escalate).toBe(false);
  });
  it('앞 글의 급한 일이 끝나지 않았으면 정해진 답이 덮지 않는다', () => {
    for (const [text, lang, before, ids] of [['I typed the wrong flight number', 'en', "I can't find our driver at the airport.", 'MEET-5'], ['현금으로 내도 되나요?', 'ko', '기사가 현금을 내야 차 문을 열어 준대요', 'HELP-9']]) {
      expect([after(text, lang, [before], 'yes', ids).urgent, after(text, lang, [before], 'yes', ids).escalate], text).toEqual([true, true]);
      const noLine = composeChatReply({ raw: '', entries, customerText: text, earlier: [before], brief: true });
      expect([noLine.urgent, noLine.escalate], text).toEqual([true, true]);
    }
    expect(after('현금으로 내도 되나요?', 'ko', ['DMZ 투어 얼마예요?'], 'no', 'none').korean).toBe(byId.get('PAY-11')!.ko);
  });
  it('어제 택시를 탄 손님께는 기다리라고 하지 않는다', () => {
    const answer = composeChatReply({ raw: 'CHECK | status=handoff | lang=en | money=yes | urgent=yes | entries=MEET-5,HELP-11', entries, customerText: 'We took a taxi yesterday because your driver never came. How do I get that money back?', brief: true });
    expect(answer.reply).toContain('Please keep the taxi receipt');
    expect(answer.reply).not.toContain('stay at the meeting place');
    const now = composeChatReply({ raw: 'CHECK | status=answer | lang=en | money=no | urgent=yes | entries=MEET-5,HELP-11', entries, brief: true,
      customerText: "I booked our airport pickup through your website yesterday. Our driver isn't here. I called a taxi. Should I wait?" });
    expect(now.reply).toContain('stay at the meeting place');
    expect(now.urgent).toBe(true);
    const taxi = (customerText: string, lang: string) => composeChatReply({ raw: `CHECK | status=answer | lang=${lang} | money=no | urgent=yes | entries=MEET-5,HELP-11`, entries, brief: true, customerText });
    expect(taxi('어제 기사님이 안 와서 택시를 탔어요.', 'ko').korean).not.toContain('만나기로 한 곳에 계셔');
    expect(taxi('어제는 택시를 탔어요. 기사님이 안 와요. 30분 기다리고 있어요.', 'ko').korean).toContain('만나기로 한 곳에 계셔');
    expect(taxi('어제는 택시를 탔어요. 기사님이 안 와요. 30분 기다리는 중이에요.', 'ko').korean).toContain('만나기로 한 곳에 계셔');
    expect(taxi('어제 기사님이 안 와서 30분 기다리고 있다가 택시를 탔어요.', 'ko').korean).not.toContain('만나기로 한 곳에 계셔');
    expect(taxi('We took a taxi yesterday. Today our driver is 30 minutes late.', 'en').reply).toContain('stay at the meeting place');
  });
});

describe('단양 항목 둘을 함께 골라도 같은 말을 두 번 하지 않는다 (2027-01-02 진짜 사이트)', () => {
  const both = (customerText: string) => composeChatReply({
    raw: 'CHECK | status=answer | lang=en | money=no | urgent=no | entries=TOUR-12,TOUR-26', entries, customerText, earlier: [], brief: true });
  it('코스 답에 화요일 이야기가 이미 있으면 한 번만 말한다', () => {
    expect(both('What do we see in Danyang, and is everything open on Tuesday?').reply).toBe(byId.get('TOUR-12')!.en);
  });
  it('날씨를 물으면 날씨가 적힌 답도 남는다', () => {
    const { reply } = both('What do we see in Danyang, and what if there is heavy rain?');
    expect(reply).toContain(byId.get('TOUR-26')!.en);
  });
  it.each(['Can I book the Danyang tour on a Tuesday? We are 9 people', 'Can I book the Danyang tour on Tuesday, January 5?', '단양 투어 화요일에 예약했는데 취소되나요?'])('한마디라도 더 있으면 정하지 않는다: %s', text => {
    expect(sureQuestion(text)).toBeNull();
  });
});
