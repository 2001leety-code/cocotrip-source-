// 2026-12-27 사이트의 Claude 로 164개를 물어본 뒤의 고침. 홈페이지 채팅의 글은 늘 텔레그램으로 가지만, "긴급" 표시와 119 안내는 모델이 고른 번호에 달려 있었다.
// 그리고 두 질문은 반만 답했다: "eSIM 과 유심 중 무엇이 나은가", "중국 여권으로 DMZ 에 갈 수 있는가".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inTrouble, isOnTheDay, mayWaitForTheDriver, waitsForTheDriver } from '../../api/_shared/auto-reply-center.js';
import { composeChatReply, EMERGENCY_BLOCK, HANDOFF_REPLY, loadChatEntries } from '../../api/_shared/support-chat.js';

const entries = loadChatEntries();
const picks = ['status=answer | lang=en | money=no | entries=TOUR-1', 'status=partial | lang=en | money=no | entries=AIR-1', 'status=handoff | lang=en | money=no | entries=none',
  'status=hello | lang=en | money=no | entries=none', 'status=thanks | lang=en | money=no | entries=none', 'status=answer | lang=en | money=no | entries=QUOTE-1', 'status=partial | lang=en | money=no | entries=INFO-6'];
const chat = (customerText: string, pick: string) => composeChatReply({ raw: `CHECK | ${pick}`, entries, customerText, earlier: [],
  onTheSpot: waitsForTheDriver(customerText), maybeWaiting: mayWaitForTheDriver(customerText), maybeUrgent: inTrouble(customerText) });

describe('a fire, a missing person or a threat in the chat of the site', () => {
  it.each([
    'There is a fire on the hotel floor, what do we do', '호텔에 불이 났어요 연기가 나요', 'my son is missing, we lost him in Myeongdong 20 minutes ago', '아이가 갑자기 사라졌어요 어떡해요',
    '明洞で娘とはぐれました。どうすればいいですか', '我妈妈走散了，电话也打不通，怎么办', 'A man with a knife is following us', 'someone in the car behind us is threatening us, help',
    '술 취한 사람이 저희를 위협해요 무서워요', 'ナイフを持った人がいます、助けて', '有人拿刀威胁我们', 'there are sparks and smoke from the van',
  ])('calls staff and puts 119 first, whatever the model picked: %s', question => {
    for (const pick of picks) {
      const { reply, escalate } = chat(question, pick);
      expect(escalate, pick).toBe(true);
      const [first] = reply.split('\n\n');
      expect([EMERGENCY_BLOCK.en, HANDOFF_REPLY.en], pick).toContain(first);
      expect(first).toMatch(/119/);
      expect(reply.split(HANDOFF_REPLY.en).length, pick).toBeLessThan(3);
    }
  });

  it('takes no answer away', () => {
    const { reply } = chat('Is the night tour with strangers? I am scared of the dark', picks[0]);
    expect(reply).toContain(String(entries.find(item => item.id === 'TOUR-1')?.en));
  });

  it.each(['How much is the DMZ tour?', 'Is lunch included?', 'Thank you!', '怎么付款？', 'Do you drive to the fireworks?'])('leaves an ordinary message as it was: %s', question => {
    expect(inTrouble(question)).toBe(false);
  });

  it('is asked in the chat of the site', () => {
    expect(readFileSync('api/chat.js', 'utf8')).toContain('maybeUrgent: inTrouble(message)');
  });
});

describe('thanks from a guest who still waits', () => {
  it.each(['Thanks, waiting', 'ok thanks, still waiting', "Thank you. We're waiting"])('rings: %s', question => expect(isOnTheDay(question)).toBe(true));
  it.each(['Thanks for waiting for us yesterday!', 'Thank you so much'])('does not ring: %s', question => expect(isOnTheDay(question)).toBe(false));
});

describe('the two half answers', () => {
  const entry = (id: string) => entries.find(item => item.id === id) as Record<string, string>;
  it('says which one is easier, eSIM or a SIM card, in every language', () => {
    for (const [lang, words] of Object.entries({ en: /easier choice[\s\S]*roaming center/, ko: /eSIM이 간편[\s\S]*로밍센터/, ja: /手軽[\s\S]*ローミングセンター/, zh: /更方便[\s\S]*漫游中心/ })) expect(entry('INFO-8')[lang]).toMatch(words);
  });
  it('says what is known about nationality at the gondola, and promises no entry', () => {
    for (const [lang, words] of Object.entries({ en: /names no limit by nationality, and the military checks/, ko: /국적 제한이 나와 있지 않으며/, ja: /国籍の制限は書かれておらず/, zh: /没有写国籍限制/ })) expect(entry('TOUR-10')[lang]).toMatch(words);
  });
});
