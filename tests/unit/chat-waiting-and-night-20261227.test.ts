// 2026-12-27 운영 채팅에서 만든 질문 12개를 Claude 로 물어본 결과 두 답이 빗나갔다.
//   "호텔 앞인데 차가 없어요" → INFO-6 만 골라 119·112 와 넘김 글만 나갔다: 기사에게 연락하라는 말이 빠졌다.
//   "새벽 2시 인천 도착, 데리러 오나요" → AIR-1, AIR-2 를 골랐다: 심야에도 간다는 답(AIR-11)과 할증이 빠졌다.
// 어떤 번호를 고르든 두 안내가 나가는지, 다친 손님 글은 그대로인지 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mayWaitForTheDriver, waitsForTheDriver } from '../../api/_shared/auto-reply-center.js';
import { helpBlock } from '../../api/_shared/support-manual-help.js';
import { composeChatReply, DRIVER_IF_SAFE, DRIVER_IF_WAITING, EMERGENCY_BLOCK, HANDOFF_REPLY, loadChatEntries, ON_THE_SPOT_REST, WHILE_WAITING } from '../../api/_shared/support-chat.js';

const entries = loadChatEntries();
const text = (id: string, lang: 'en' | 'ko' | 'ja' | 'zh') => String(entries.find(item => item.id === id)?.[lang]);
const answer = (customerText: string, ids: string, { lang = 'en', status = 'answer' } = {}) => composeChatReply({
  raw: `CHECK | status=${status} | lang=${lang} | money=no | entries=${ids}`, entries, customerText, earlier: [], onTheSpot: waitsForTheDriver(customerText), maybeWaiting: mayWaitForTheDriver(customerText) });

const NO_VAN = 'hi we are at the hotel entrance since 8:50 and theres no van here. where is the driver?';

describe('a guest who waits for the driver', () => {
  it.each(['answer', 'partial', 'handoff'])('reads to contact the driver also when the model picked only the emergency numbers (%s)', status => {
    const { reply, escalate } = answer(NO_VAN, 'INFO-6', { status });
    expect(reply).toBe([EMERGENCY_BLOCK.en, DRIVER_IF_SAFE.en].join('\n\n'));
    expect(escalate).toBe(true);
  });

  it('keeps the usual hand-over when somebody is hurt', () => {
    const { reply } = answer('We are waiting for the driver at the hotel and my mother fell, she is bleeding', 'INFO-6');
    expect(reply.startsWith(EMERGENCY_BLOCK.en)).toBe(true);
    expect(reply).not.toContain(ON_THE_SPOT_REST.en);
    expect(reply).not.toContain(DRIVER_IF_SAFE.en);
  });

  it.each([
    'We are waiting for the driver in the hotel lobby. The lobby is on fire.',
    'We are waiting for the driver. Someone is threatening us with a knife.',
    'Still waiting for our van and now my son is gone, we cannot find him',
  ])('is never told to stay there when the model hears an emergency: %s', question => {
    const { reply, escalate } = answer(question, 'INFO-6');
    expect(escalate).toBe(true);
    expect([EMERGENCY_BLOCK.en, helpBlock('HELP-4')?.en, helpBlock('HELP-9')?.en].some(text => reply.startsWith(String(text)))).toBe(true);
    expect(reply).not.toMatch(/stay at|wait (?:in|at) the/i);
  });

  it('reads the usual hand-over when somebody was ill a message ago', () => {
    const { reply } = composeChatReply({ raw: 'CHECK | status=handoff | lang=en | money=no | entries=none', entries, customerText: 'We are still waiting for the driver',
      earlier: ['My mother has collapsed'], onTheSpot: true });
    expect(reply).toContain(HANDOFF_REPLY.en);
    expect(reply).not.toContain(ON_THE_SPOT_REST.en);
  });

  it('reads the usual words for a waiting guest when the model picks nothing', () => {
    expect(answer(NO_VAN, 'none', { status: 'handoff' }).reply).toContain(ON_THE_SPOT_REST.en);
  });

  it('gets the same words in the chat of the site', () => {
    expect(readFileSync('api/chat.js', 'utf8')).toContain('onTheSpot: waitsForTheDriver(message), maybeWaiting: mayWaitForTheDriver(message)');
  });
});

describe('a question about airport pickup', () => {
  it.each([
    ['ja', '深夜2時に仁川に着きますが、迎えに来てもらえますか？', 'AIR-1,AIR-2'],
    ['en', 'We land at Incheon at 2 am, can you pick us up?', 'AIR-1'],
    ['ko', '새벽 3시에 인천공항 도착인데 픽업 되나요?', 'AIR-1,AIR-2'],
    ['zh', '凌晨一点到仁川机场，可以接机吗？', 'AIR-1'],
    ['en', 'Can you pick us up at Incheon at 2:10 pm?', 'AIR-1'],
  ] as const)('gets the hours and the surcharge after the other answers (%s: %s)', (lang, question, ids) => {
    const { reply } = answer(question, ids, { lang });
    expect(reply).toContain([...ids.split(','), 'AIR-11'].map(id => text(id, lang)).join('\n\n'));
  });

  it('gets them once when the model picked them itself, and only beside AIR-1', () => {
    expect(answer('We land at Incheon at 2 am, can you pick us up?', 'AIR-11,AIR-1').reply.split(text('AIR-11', 'en'))).toHaveLength(2);
    expect(answer('Which exit at Incheon T1?', 'AIR-2').reply).not.toContain(text('AIR-11', 'en'));
  });

  it.each([
    ['en', 'We land at Incheon at 2 am, can you pick us up? Where do we meet, how long do you wait if we are late, and do big bags fit?', 'AIR-1,AIR-2,AIR-3,CAR-8'],
    ['ko', '새벽 2시 인천 도착인데 픽업 되나요? 어디서 만나고, 비행기가 늦으면 얼마나 기다려 주시나요? 큰 캐리어도 들어가나요?', 'AIR-1,AIR-2,AIR-3,CAR-8'],
  ] as const)('takes no other answer away when there are four already (%s)', (lang, question, ids) => {
    const { reply } = answer(question, ids, { lang });
    for (const id of [...ids.split(','), 'AIR-11']) expect(reply).toContain(text(id, lang));
  });

  it.each([
    ['ko', '새벽 2시에 인천공항에 도착했을 때도 픽업 가능한가요?'],
    ['ko', '내일 새벽 2시에는 공항버스가 없어요. 인천공항 픽업 가능한가요?'],
    ['ko', '새벽 2시 인천공항 픽업 예약 가능한가요? 혹시 기사님이 안 오시면 어디로 연락해요?'],
    ['en', "If we're at Incheon at 2 am, is airport pickup available?"],
    ['ja', '深夜2時に仁川空港に着いたら、迎えに来てもらえますか？'],
    ['zh', '明天凌晨2点仁川机场可以接机吗？司机在哪里等我？'],
  ] as const)('gets them for a plan too, whatever other words stand there (%s: %s)', (lang, question) => {
    expect(answer(question, 'AIR-1', { lang }).reply).toContain(text('AIR-11', lang));
  });

  it.each([
    ['en', 'We are waiting for the driver at Incheon for our pickup. Where is he?'],
    ['en', "I booked a pickup. My flight just landed at Incheon, but I can't find my driver."],
    ['en', "We just landed at Incheon and can't find our driver."],
    ['ko', '새벽 2시 인천공항 픽업을 예약했는데 30분째 기다리고 있어요. 기사님 어디세요?'],
    ['ko', '인천공항 픽업 예약했는데 30분째 기다리고 있어요. 기사님을 못 찾겠어요.'],
    ['ja', '深夜2時の仁川空港の迎えを予約しましたが、30分待っています。ドライバーさんがまだ来ません'],
    ['zh', '我预订了凌晨2点仁川机场接机，已经等了30分钟，司机在哪？'],
  ] as const)('a guest who waits now reads first to contact the driver, booked or not (%s: %s)', (lang, question) => {
    const { reply, escalate } = answer(question, 'AIR-1', { lang, status: 'partial' });
    expect(reply.startsWith(`${HANDOFF_REPLY[lang]}\n\n${DRIVER_IF_WAITING[lang]}`) || reply.startsWith(ON_THE_SPOT_REST[lang])).toBe(true);
    expect(escalate).toBe(true);
    expect(answer(question, 'INFO-6', { lang }).reply).toContain(DRIVER_IF_SAFE[lang]);
    const nothing = answer(question, 'none', { lang, status: 'handoff' }).reply;
    expect(nothing.startsWith(ON_THE_SPOT_REST[lang]) || nothing.startsWith(`${HANDOFF_REPLY[lang]}\n\n${DRIVER_IF_WAITING[lang]}`)).toBe(true);
  });

  it('a question from home reads nothing about a driver', () => {
    expect(answer('Can you pick us up at Incheon at 2 am?', 'AIR-1').reply).not.toContain(DRIVER_IF_WAITING.en);
  });
});

describe('119 and 112', () => {
  // No list knows every wording, so it does not depend on one: in each reply they stand before any word about the driver or the meeting place.
  it.each([
    ['en', 'We are waiting for the driver in the lobby. The lobby is on fire'], ['en', 'We are waiting for the driver. I can\u2019t find my daughter.'],
    ['en', 'Our driver is not here. A man with a knife is threatening us'], ['ko', '호텔 로비에서 기사님 기다리고 있어요. 차에 불이 붙었어요.'],
    ['ko', '기사님 기다리는 중인데 아이가 로비에서 사라졌어요. 도와주세요.'], ['ko', '예약한 기사님이 아직 안 왔어요. 로비에서 아이가 사라졌어요. 도와주세요.'],
    ['ja', '車が燃えています。ドライバーはどこですか？'], ['zh', '我在大堂等司机，酒店起火了。'],
  ] as const)('come before the driver whatever the model picked (%s: %s)', (lang, question) => {
    for (const [ids, status] of [['none', 'handoff'], ['INFO-6', 'answer'], ['AIR-1', 'partial'], ['QUOTE-1', 'answer']]) {
      const { reply, escalate } = answer(question, ids, { lang, status });
      const aboutDriver = reply.search(/contact the driver directly|기사 연락처로도|ドライバーの連絡先にも|司机联系方式/);
      // A missing child or a threat or a fire reads nothing about the driver at all.
      expect(aboutDriver > -1 || [EMERGENCY_BLOCK[lang], helpBlock('HELP-4')?.[lang], helpBlock('HELP-9')?.[lang]].includes(reply)).toBe(true);
      expect(reply.indexOf('119')).toBeGreaterThan(-1);
      if (aboutDriver > -1) expect(reply.indexOf('119')).toBeLessThan(aboutDriver);
      expect(escalate).toBe(true);
    }
  });

  it.each(['문화재가 많은 경주로 하루 차량을 대절하면 얼마인가요?', '이 투어 가격이 119,000원 맞나요?', 'KE119편으로 도착해요. 픽업 되나요?', 'Where can we see fireworks?'])('do not push an ordinary answer aside: %s', question => {
    expect(answer(question, 'QUOTE-1', { lang: 'ko' }).reply).not.toContain(EMERGENCY_BLOCK.ko);
  });

  it.each(['119 좀 불러 주세요', '기사님 기다리고 있어요.119에 전화해 주세요.'])('are heard when the guest asks for 119: %s', question => {
    expect(answer(question, 'none', { lang: 'ko', status: 'handoff' }).reply.startsWith(EMERGENCY_BLOCK.ko)).toBe(true);
  });

  it.each(['我妈妈找不到司机，已经在大堂等了30分钟。', 'My mother has gone through customs. Where is the driver?'])('a relative who looks for the driver is no emergency: %s', question => {
    const lang = /妈/.test(question) ? 'zh' : 'en';
    expect(answer(question, 'none', { lang, status: 'handoff' }).reply).toContain(ON_THE_SPOT_REST[lang]);
  });
});
