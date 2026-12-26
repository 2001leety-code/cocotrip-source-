// 2026-12-27 운영 채팅에서 만든 질문 12개를 Claude 로 물어본 결과 두 답이 빗나갔다.
//   "호텔 앞인데 차가 없어요" → INFO-6 만 골라 119·112 와 넘김 글만 나갔다: 기사에게 연락하라는 말이 빠졌다.
//   "새벽 2시 인천 도착, 데리러 오나요" → AIR-1, AIR-2 를 골랐다: 심야에도 간다는 답(AIR-11)과 할증이 빠졌다.
// 어떤 번호를 고르든 두 안내가 나가는지, 다친 손님 글은 그대로인지 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { waitsForTheDriver } from '../../api/_shared/auto-reply-center.js';
import { composeChatReply, DRIVER_IF_SAFE, EMERGENCY_BLOCK, HANDOFF_REPLY, loadChatEntries, ON_THE_SPOT_REST, WHILE_WAITING } from '../../api/_shared/support-chat.js';

const entries = loadChatEntries();
const text = (id: string, lang: 'en' | 'ko' | 'ja' | 'zh') => String(entries.find(item => item.id === id)?.[lang]);
const answer = (customerText: string, ids: string, { lang = 'en', status = 'answer' } = {}) => composeChatReply({
  raw: `CHECK | status=${status} | lang=${lang} | money=no | entries=${ids}`, entries, customerText, earlier: [], onTheSpot: waitsForTheDriver(customerText) });

const NO_VAN = 'hi we are at the hotel entrance since 8:50 and theres no van here. where is the driver?';

describe('a guest who waits for the driver', () => {
  it.each(['answer', 'partial', 'handoff'])('reads to contact the driver also when the model picked only the emergency numbers (%s)', status => {
    const { reply, escalate } = answer(NO_VAN, 'INFO-6', { status });
    expect(reply).toBe([EMERGENCY_BLOCK.en, HANDOFF_REPLY.en, DRIVER_IF_SAFE.en, WHILE_WAITING.en].join('\n\n'));
    expect(escalate).toBe(true);
  });

  it('keeps the usual hand-over when somebody is hurt', () => {
    const { reply } = answer('We are waiting for the driver at the hotel and my mother fell, she is bleeding', 'INFO-6');
    expect(reply.startsWith(EMERGENCY_BLOCK.en)).toBe(true);
    expect(reply).toContain(HANDOFF_REPLY.en);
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
    expect(reply.startsWith(EMERGENCY_BLOCK.en)).toBe(true);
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
    expect(readFileSync('api/chat.js', 'utf8')).toContain('onTheSpot: waitsForTheDriver(message)');
  });
});

describe('a question about airport pickup', () => {
  it.each([
    ['ja', '深夜2時に仁川に着きますが、迎えに来てもらえますか？', 'AIR-1,AIR-2'],
    ['en', 'We land at Incheon at 2 am, can you pick us up?', 'AIR-1'],
    ['ko', '새벽 3시에 인천공항 도착인데 픽업 되나요?', 'AIR-1,AIR-2'],
    ['zh', '凌晨一点到仁川机场，可以接机吗？', 'AIR-1'],
    ['en', 'Can you pick us up at Incheon at 2:10 pm?', 'AIR-1'],
  ] as const)('gets the hours and the surcharge right after the airports (%s: %s)', (lang, question, ids) => {
    const { reply } = answer(question, ids, { lang });
    expect(reply).toContain(`${text('AIR-1', lang)}\n\n${text('AIR-11', lang)}`);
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
    ['en', "If we're at Incheon at 2 am, is airport pickup available?"],
    ['ja', '深夜2時に仁川空港に着いたら、迎えに来てもらえますか？'],
    ['zh', '我们在凌晨两点抵达仁川机场，可以接机吗？'],
  ] as const)('a plan is no waiting guest (%s)', (lang, question) => {
    expect(answer(question, 'AIR-1', { lang }).reply).toContain(text('AIR-11', lang));
  });

  it.each([
    ['en', 'We are waiting for the driver at Incheon for our pickup. Where is he?'],
    ['en', 'I booked a pickup at Incheon at 2 am and my flight landed. Where is the driver?'],
    ['ko', '새벽 2시 인천공항 픽업을 예약했는데 30분째 기다리고 있어요. 기사님 어디세요?'],
    ['ja', '深夜2時の仁川空港の迎えを予約しましたが、30分待っています。ドライバーさんがまだ来ません'],
    ['zh', '我预订了凌晨2点仁川机场接机，已经等了30分钟，司机在哪？'],
  ] as const)('is not what a guest reads who waits for the driver now, booked or not (%s: %s)', (lang, question) => {
    const { reply, escalate } = answer(question, 'AIR-1', { lang, status: 'partial' });
    expect(reply).not.toContain(text('AIR-11', lang));
    expect(reply).toContain(DRIVER_IF_SAFE[lang]);
    expect(escalate).toBe(true);
  });

  it.each(['Where is the driver contact in my booking for Friday?', '내일 픽업 예약했는데 기사님 연락처가 안 왔어요', 'We booked for tomorrow. What if the driver is not there?'])('another day keeps the usual words: %s', question => {
    expect(waitsForTheDriver(question)).toBe(false);
  });
});

describe('a fire', () => {
  it.each([['en', 'We are waiting for the driver in the lobby. The lobby is on fire'], ['ko', '기사님 기다리는 중인데 호텔 로비에 불이 났어요'], ['ja', 'ロビーで火事が起きています。ドライバーさんはどこですか'], ['zh', '我们在大堂等司机，酒店着火了']] as const)('puts the emergency numbers first whatever the model picked (%s)', (lang, question) => {
    const { reply, escalate } = answer(question, 'none', { lang, status: 'handoff' });
    expect(reply.startsWith(EMERGENCY_BLOCK[lang])).toBe(true);
    expect(reply).not.toContain(ON_THE_SPOT_REST[lang]);
    expect(escalate).toBe(true);
  });

  it.each(['Is there a fire show in Busan?', 'Where can we see fireworks?', '불꽃놀이 투어도 있나요?'])('is not heard in: %s', question => {
    expect(answer(question, 'none', { status: 'handoff' }).reply).not.toContain(EMERGENCY_BLOCK.en);
  });
});
