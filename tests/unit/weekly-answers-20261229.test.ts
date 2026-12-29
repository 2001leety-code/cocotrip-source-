/** 매주 모아 고치기의 첫 묶음 (2026-12-29). 글은 모두 지어낸 것이다. */
import { describe, expect, it } from 'vitest';
import { composeChatReply, loadChatEntries, namesPersonalMatter } from '../../api/_shared/support-chat.js';
import { inThePast, tookTaxiThen } from '../../api/_shared/support-urgent.js';

const entries = loadChatEntries() as Array<Record<string, string>>;
const ask = (customerText: string, lang: string, { ids = 'none', status = 'answer', urgent = 'no', money = 'no', earlier = [] as string[] } = {}) => composeChatReply({
  raw: `CHECK | status=${status} | lang=${lang} | money=${money} | urgent=${urgent} | entries=${ids}`, entries, customerText, earlier, brief: true });
const thanks = (lang: string, before: string) => {
  const text = { ko: '감사합니다', en: 'Thank you!', ja: 'ありがとうございます', zh: '谢谢' }[lang] as string;
  return ask(text, lang, { status: 'thanks', earlier: [before] });
};

describe('매주 모아 고치기, 첫 묶음', () => {
  it.each([['투어 중에 사고가 나면 어떻게 되나요?', 'ko'], ['What happens if there is an accident during the tour?', 'en'], ['もしツアー中に事故があったらどうなりますか？', 'ja'], ['如果路上出了事故，你们怎么处理？', 'zh'],
    ['I get car sick easily. Is that ok?', 'en'], ['차멀미가 심한데 괜찮을까요?', 'ko'], ['車酔いしやすいです', 'ja'], ['我容易晕车', 'zh']])('"%s" 뒤의 감사 인사에는 119 이야기를 하지 않는다', (before, lang) => {
    const answer = thanks(lang, before);
    expect([answer.escalate, answer.urgent]).toEqual([false, false]);
    expect(answer.reply).not.toMatch(/119/);
  });
  it.each([['We had an accident', 'en'], ['He is car sick and he fainted', 'en'], ['My son is sick', 'en'], ['투어 중에 사고가 났어요', 'ko'], ['투어 중에 사고가 나면 어떻게 되나요? 방금 사고가 났어요', 'ko']])('정말 일이 있던 "%s" 뒤에는 전처럼 알린다', (before, lang) => {
    const answer = thanks(lang, before);
    expect([answer.escalate, answer.urgent]).toEqual([true, true]);
    expect(answer.reply).toMatch(/119/);
  });

  it('차멀미는 119가 아니라 차멀미 답을 읽는다', () => {
    const entry = entries.find(item => item.id === 'CAR-18')!;
    for (const [text, lang] of [['I get car sick easily. Can I sit in front?', 'en'], ['멀미가 심해요. 쉬어 갈 수 있나요?', 'ko'], ['車酔いしやすいのですが大丈夫ですか？', 'ja'], ['我容易晕车，可以停车休息吗？', 'zh']]) {
      const answer = ask(text, lang, { ids: 'CAR-18' });
      expect(answer.reply, text).toContain(entry[lang]);
      expect(answer.urgent, text).toBe(false);
    }
    expect(ask('He is car sick and cannot breathe', 'en', { ids: 'CAR-18' }).urgent).toBe(true);
    for (const text of ['I am car sick', 'my son gets car-sick', 'motion sickness']) expect(namesPersonalMatter(text), text).toBe(true); // 건강 이야기: 왓츠앱에서는 여전히 AI에 가지 않는다
  });

  it.each([['We took a taxi yesterday because your driver never came. I still have the receipt.', 'en'], ['The driver never came yesterday, we took a taxi. We still want a refund', 'en'], ['Yesterday your driver never came and we paid for a taxi. We are still waiting for your reply', 'en'],
    ['어제 기사님이 안 와서 택시를 탔어요. 영수증은 아직 있어요', 'ko'], ['어제 기사님이 안 와서 택시 탔는데 아직 답장이 없어요', 'ko'], ['昨日ドライバーが来なくてタクシーに乗りました。領収書はまだあります', 'ja'], ['昨天司机没来，我们打了车，现在想要报销', 'zh']])('어제 탄 택시: "%s"', (text, lang) => {
    expect([inThePast(text), tookTaxiThen(text)]).toEqual([true, true]);
    const answer = ask(text, lang, { ids: 'MEET-5,HELP-11', status: 'handoff', urgent: 'yes', money: 'yes' });
    expect(answer.korean).toMatch(/^불편을 드려 죄송합니다/);
    expect(answer.escalate).toBe(true);
  });
  it.each([['We took a taxi yesterday because your driver never came, and today he still is not here', 'en'], ['The driver never came yesterday, we took a taxi. We still have no driver', 'en'], ['We took a taxi yesterday, we still have the receipt. Now the driver is late again', 'en'],
    ['어제도 안 와서 택시 탔는데 오늘도 아직 안 와요', 'ko'], ['昨日もタクシーに乗りました。今日もドライバーがまだ来ません', 'ja'], ['昨天司机没来打了车，今天司机还没来', 'zh']])('지금 기다리는 손님은 기사 안내를 먼저 읽는다: "%s"', (text, lang) => {
    const answer = ask(text, lang, { ids: 'MEET-5,HELP-11', status: 'handoff', urgent: 'yes', money: 'yes' });
    expect(answer.korean).toMatch(/^기다리고 계신데 죄송합니다/);
    expect(answer.urgent).toBe(true);
  });

  it('두 번 결제된 손님께는 취소 기한을 말하지 않고, 아니라는 손님께는 말한다', () => {
    const korean = (text: string) => ask(text, 'ko', { ids: 'HELP-7', status: 'partial', money: 'yes' }).korean;
    for (const text of ['두 번 결제됐는데 이건 아니죠. 환불해 주세요', '두 번 결제됐는데 아니라고 하시네요. 돈 돌려주세요']) expect(korean(text), text).not.toContain('24시간');
    expect(korean('두 번 결제된 건 아니에요. 환불해 주세요')).toContain('24시간');
  });
});
