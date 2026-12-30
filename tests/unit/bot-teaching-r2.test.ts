import { describe, expect, it } from 'vitest';
import { checkInput, checkTaught } from '../../api/_shared/teach-checks.js';
import { listTeachQuestions } from '../../api/_shared/teach-questions.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

type Words = readonly [string, string, string, string];
const inspect = ([ko, en, ja, zh]: Words) => checkTaught({ ask: '어떻게 되나요?', answer: { ko, en, ja, zh } });
const hasCode = (code: string) => expect.objectContaining({ code });

describe('봇 가르치기 두 번째 검토 — 네 언어와 가상 손님', () => {
  it.each([
    ['Zorvia Park', 'Zorvia Park 이름으로 짐을 맡겼어요.', 'central park'],
    ['Nuvella Station', 'Can Nuvella Station leave bags?', 'subway station'],
    ['Ruvino Hotel', 'Ruvino Hotelで荷物を預けます。', 'Myeongdong Station'],
    ['Velora Market', '在Velora Market见面。', 'Incheon International Airport'],
  ])('1. 등록된 장소나 보통 말이 아니면 전체를 확인한다 — %s', (phrase, text, place) => {
    expect(checkInput([text])).toMatchObject({
      blocks: [],
      ticks: [{ code: 'NAME_CHECK', key: 'NAME_CHECK:' + phrase, say: "'" + phrase + "'는 사람 이름이 아니에요" }],
    });
    expect(checkInput([place])).toEqual({ blocks: [], ticks: [] });
    expect(checkInput([text], [phrase]).blocks).toContainEqual(hasCode('NAME'));
  });

  it.each([
    ['15일 오후에 만나요.', '2일 동안'],
    ['15일 3시에 만나요.', '3일 투어'],
    ['Meet on the 15th.', '2 days'],
    ['Meet on the 23rd.', '2-3 bags'],
    ['2-3 bags on the 15th', '3-day tour'],
    ['15日に会います。', '2日間'],
    ['15号见。', '3天'],
  ])('2. 월을 생략한 날짜를 거절하고 기간과 수량은 허용한다 — %s', (date, length) => {
    expect(checkInput([date]).blocks).toContainEqual(hasCode('DATE'));
    expect(checkInput([length]).blocks).toEqual([]);
  });

  it.each([
    ['박물관 입장료는 3,000원이에요.', '박물관은 3,000원이에요.', '박물관까지 데려다드려요.', '픽업은 무료예요.', '물은 공짜예요.', '짐을 얼마나 가져갈 수 있나요?'],
    ['Museum tickets cost 3,000 won.', 'The museum is 3,000 won.', 'We can take you to the museum.', 'The guide is free.', 'Water is free.', 'How much luggage can we bring?'],
    ['入場料は3,000ウォンです。', '博物館は3,000ウォンです。', '博物館までお連れします。', '車は無料です。', '水は無料です。', '荷物はどれだけ持ち込めますか？'],
    ['门票是3,000韩元。', '博物馆是3,000韩元。', '我们带您去博物馆。', '司机免费。', '水是免费的。', '可以带多少行李？'],
  ])('3. 입장료 근거가 있어도 이동이나 우리 서비스가 섞이면 거절한다 — %s', (ticket, amount, service, free, promise, luggage) => {
    const check = (ask: string) => checkTaught({ ask, answer: { ko: '네.', en: 'Yes.', ja: 'はい。', zh: '是的。' } });
    expect(check(ticket).blocks).toEqual([]);
    expect(check(ticket).ticks).toContainEqual(hasCode('MONEY'));
    expect(check(amount).blocks).toContainEqual(hasCode('OUR_PRICE'));
    expect(checkInput([service, ticket]).blocks).toContainEqual(hasCode('OUR_PRICE'));
    expect(check(free).blocks).toContainEqual(hasCode('OUR_PRICE'));
    expect(check(promise).blocks).toEqual([]);
    expect(check(promise).ticks).toContainEqual(hasCode('PROMISE'));
    expect(checkInput([luggage]).blocks).toEqual([]);
  });

  it.each([
    ['짐을 맡길 수 있나요?', '젖어 있어도 되나요?', '네.', 250, 200, true],
    ['Can we leave bags?', 'Even wet bags?', 'Yes.', 150, 200, false],
    ['荷物を預けられますか？', '濡れていても？', 'はい。', 200, 200, true],
    ['可以寄存行李吗？', '湿的也可以吗？', '可以。', 250, undefined, false],
    ['可以寄存行李吗？', '湿的也可以吗？', '可以。', 350, undefined, true],
  ] as const)('4. 답을 쓰기 시작할 때 열려 있던 질문이 하나일 때만 붙인다 — %s %s %s (두 번째 질문 %i ms)', async (first, second, reply, next, start, single) => {
    const sessionId = 'sess_' + 'v'.repeat(24);
    const session = 'chat_sessions/' + sessionId;
    const db = createFakeFirestore({
      [session]: { trip: { name: 'Zorvia Park' } },
      [session + '/messages/q1']: { from: 'customer', text: first, ts: new Date(100) },
      [session + '/messages/q2']: { from: 'customer', text: second, ts: new Date(next) },
      [session + '/messages/a']: { from: 'admin', text: reply, ts: new Date(300), ...(start ? { replyStartedAtMs: start } : {}) },
      'manual_gaps/q1': { sessionId, entries: [], createdAtMs: 100 },
      'manual_gaps/q2': { sessionId, entries: [], createdAtMs: next },
    });
    const { items } = await listTeachQuestions(db);
    expect(Object.fromEntries(items.map(item => [item.key, item.reply]))).toEqual({
      'chat:q1': single ? reply : '', 'chat:q2': '',
    });
  });

  it.each([
    ['T1', 'T2'], ['GS25', 'GS26'], ['KTX', 'KTY'], ['A3', 'A4'],
  ])('5. 네 언어 중 하나라도 표기가 달라지거나 빠지면 거절한다 — %s', (label, other) => {
    const texts = [label + '에서 만나요.', 'Meet at ' + label + '.', label + 'で会います。', '在' + label + '见。'] as const;
    expect(inspect(texts).blocks).toEqual([]);
    for (const i of texts.keys()) {
      for (const replacement of ['', other]) {
        const changed: [string, string, string, string] = [...texts];
        changed[i] = changed[i].replace(label, replacement);
        expect(inspect(changed).blocks, changed[i]).toContainEqual(hasCode('NUMBERS'));
      }
    }
  });

  it.each([
    ['확인', ['아침 7시', '7 in the morning', '朝7時', '早上7点']],
    ['확인', ['저녁 7시', '7 in the evening', '夕方7時', '晚上7点']],
    ['확인', ['밤 9시', '9 PM', '夜9時', '晚上9点']],
    ['확인', ['밤 9시', '9 at night', '夜9時', '晚上9点']],
    ['확인', ['새벽 5시', '5 AM', '朝5時', '早上5点']],
    ['같음', ['2일 동안', '2 days', '2日間', '2天']],
    ['같음', ['2명', '2 people', '2人', '2人']],
    ['같음', ['2개', '2 pieces', '2個', '2件']],
    ['같음', ['1.5km', '1.5 km', '1.5キロメートル', '1.5公里']],
    ['같음', ['2시간', '2-hour', '2時間', '2小时']],
    ['같음', ['2km', '2 km', '2キロメートル', '2公里']],
    ['거절', ['아침 7시', '7 AM', '夜7時', '早上7点']],
    ['거절', ['2시간', '2 minutes', '2時間', '2小时']],
    ['거절', ['2명', '2 people', '2人', '2件']],
    ['거절', ['2km', '2 km', '2キロメートル', '2分钟']],
    ['거절', ['2일 동안', '2 hours', '2日間', '2天']],
    ['거절', ['2', '2 hours', '2分', '2小时']],
    ['확인', ['오전 7시', '7 AM', '7時', '早上7点']],
    ['확인', ['2시 10분', '2:10 PM', '午後2時10分', '下午2点10分']],
    ['확인', ['2시간', '2 hours', '2時間', '2']],
  ] as const)('6. 시각과 길이, 단위를 함께 비교한다 — %s %j', (want, texts) => {
    const { blocks, ticks } = inspect(texts);
    if (want === '거절') {
      expect(blocks).toContainEqual(hasCode('NUMBERS'));
      return;
    }
    expect(blocks).toEqual([]);
    const tick = ticks.find(item => item.code === 'NUMBER_CHECK');
    if (want === '같음') expect(tick).toBeUndefined();
    else for (const text of texts) expect(tick?.say).toContain(text);
  });
});
