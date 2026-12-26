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
    const { reply } = answer(question, 'INFO-6');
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

describe('a pickup at night', () => {
  it.each([
    ['ja', '深夜2時に仁川に着きますが、迎えに来てもらえますか？', 'AIR-1,AIR-2'],
    ['en', 'We land at Incheon at 2 am, can you pick us up?', 'AIR-1'],
    ['en', 'Our flight arrives 00:40, do you have airport pickup', 'AIR-1'],
    ['ko', '새벽 3시에 인천공항 도착인데 픽업 되나요?', 'AIR-1,AIR-2'],
    ['zh', '凌晨一点到仁川机场，可以接机吗？', 'AIR-1'],
  ] as const)('%s: %s', (lang, question, ids) => {
    const { reply } = answer(question, ids, { lang });
    expect(reply).toContain(text('AIR-11', lang));
    expect(reply.indexOf(text('AIR-11', lang))).toBeLessThan(reply.indexOf(text('AIR-1', lang)));
  });

  it.each([
    ['We land at Incheon at 2 pm, can you pick us up?', 'AIR-1'],
    ['We land at 3:30, can you pick us up at Incheon?', 'AIR-1'],
    ['Do you pick up from Gimpo at 10:20 am?', 'AIR-1'],
    ['Can you pick us up at Incheon at 10:05 am?', 'AIR-1'],
    ['Can you pick us up at Gimpo at 2:10 pm?', 'AIR-1'],
    ['We arrive at 11.12 am. Do you offer pickup?', 'AIR-1'],
    ['Which exit at Incheon T1? We land at 2 am', 'AIR-2'],
  ])('adds nothing: %s', (question, ids) => {
    expect(answer(question, ids).reply).not.toContain(text('AIR-11', 'en'));
  });

  it('stands once when the model picked it itself, and takes no other answer away', () => {
    const once = answer('We land at Incheon at 2 am, can you pick us up?', 'AIR-11,AIR-1').reply;
    expect(once.split(text('AIR-11', 'en'))).toHaveLength(2);
    const { reply } = answer('We land at Incheon at 2:15 am, can you pick us up? Where do we meet, do big bags fit, and I left my passport in the van yesterday', 'AIR-1,AIR-2,CAR-8,CAR-12');
    for (const id of ['AIR-11', 'AIR-2', 'CAR-8', 'CAR-12']) expect(reply).toContain(text(id, 'en'));
    expect(reply).not.toContain(text('AIR-1', 'en'));
  });
});
