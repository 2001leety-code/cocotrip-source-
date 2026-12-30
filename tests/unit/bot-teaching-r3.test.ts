import { describe, expect, it } from 'vitest';
import { checkInput, checkTaught, notForLearned } from '../../api/_shared/teach-checks.js';

const ask = '어떻게 되나요?';
const yes = { ko: '네.', en: 'Yes.', ja: 'はい。', zh: '是的。' };
const midnight = { ko: '밤 12시', en: '12 at night', ja: '夜12時', zh: '晚上12点' };
const noon = { ko: '오후 12시', en: '12 PM', ja: '午後12時', zh: '中午12点' };
const opening = { ko: '아침 7시부터 저녁 7시까지', en: '7 AM – 7 PM', ja: '朝7時から夜7時まで', zh: '早上7点到晚上7点' };
const reversed = { ko: '저녁 7시부터 아침 7시까지', en: '7 PM – 7 AM', ja: '夜7時から朝7時まで', zh: '晚上7点到早上7点' };
const hasCode = (code: string) => expect.objectContaining({ code });

it.each(['있어요', '없어요', '가능해요', '아니요', '맞아요', '그럼요', '돼요', '괜찮아요', '있습니다', '맞죠', '됩니까',
  '물론', '그럼', '당연히', '보통', '아쉽게도', '죄송하지만', '다만', '대신'])('첫말을 이름으로 막지 않는다 — %s', word => {
  for (const text of [word, word + ', 차에 우산이 준비되어 있습니다.'])
    expect(checkInput([text]).blocks, text).not.toContainEqual(hasCode('NAME'));
});

it.each(['민수, 우산 있어요', '김하나,', '안나', '김민수입니다'])('이름은 계속 막는다 — %s', text => {
  expect(checkInput([text]).blocks).toContainEqual(hasCode('NAME'));
});

describe.each(['ko', 'en', 'ja', 'zh'] as const)('봇 가르치기 세 번째 검토 — %s', lang => {
  it('A. 손님 이름이 장소처럼 보여도 AI에 보내지 않는다', () => {
    const name = { ko: 'A Park 이름으로 짐을 맡겼어요.', en: 'The bags are under the name A Park.', ja: 'A Parkの名前で荷物を預けました。', zh: '用A Park的名字寄存了行李。' };
    expect(checkInput([name[lang]]).blocks).toContainEqual(hasCode('NAME'));
    expect(checkInput([name[lang].replace('A Park', 'Zorvia Park')], ['Zorvia Park']).blocks).toContainEqual(hasCode('NAME'));
  });

  it.each([
    ['12.15 인천공항에서 만나요.', 'Meet at Incheon Airport on 12.15.', '12.15 仁川空港で会います。', '12.15 仁川机场见。'],
    ['12.15 명동에서 만나요.', 'Meet in Myeongdong on 12.15.', '12.15 明洞で会います。', '12.15 明洞见。'],
    ['15일 일정을 잡았어요.', 'The schedule for the 15th.', '15日の予定です。', '15号的日程。'],
  ])('A. 장소나 일정 앞의 날짜를 수량으로 보지 않는다 — %s', (ko, en, ja, zh) => {
    const text = { ko, en, ja, zh }[lang];
    expect(checkInput([text]).blocks).toContainEqual(hasCode('DATE'));
    expect(checkTaught({ ask, answer: { ...yes, [lang]: text } }).blocks).toContainEqual(hasCode('DATE'));
  });

  it('B. 한 언어만 한낮이거나 시작과 끝이 바뀌면 거절한다', () => {
    for (const answer of [{ ...midnight, [lang]: noon[lang] }, { ...opening, [lang]: reversed[lang] }]) {
      expect(checkTaught({ ask, answer }).blocks).toContainEqual(hasCode('NUMBERS'));
    }
  });

  it.each([
    ['박물관까지 가는 요금에 입장료도 포함되나요?', 'Is the ticket included in the fare to the museum?', '博物館までの料金に入場料も含まれますか？', '到博物馆的费用包括门票吗？'],
    ['인천공항에서 명동까지 짐이 많아도 요금표 그대로인가요?', 'Is the price list the same to Myeongdong from Incheon Airport?', '仁川空港から明洞までの料金表は同じですか？', '从仁川机场到明洞的价目表一样吗？'],
    ['요금표는 3,000원이에요.', 'The price list says 3,000 won.', '料金表では3,000ウォンです。', '价目表是3,000韩元。'],
  ])('C. 이동 요금과 요금표만 근거로 든 금액은 거절한다 — %s', (ko, en, ja, zh) => {
    const text = { ko, en, ja, zh }[lang];
    expect(checkInput([text]).blocks).toContainEqual(hasCode('OUR_PRICE'));
    expect(notForLearned(text)).toBe(true);
  });

  it('C. 경로와 입장권이 질문과 답에 나뉘어도 거절한다', () => {
    const route = { ko: '공항에서 명동까지요?', en: 'To Myeongdong from the airport?', ja: '空港から明洞までですか？', zh: '机场到明洞吗？' };
    const ticket = { ko: '입장권도 있어요.', en: 'There are tickets.', ja: 'チケットもあります。', zh: '还有门票。' };
    expect(checkTaught({ ask: route[lang], answer: { ...yes, [lang]: ticket[lang] } }).blocks).toContainEqual(hasCode('OUR_PRICE'));
  });

  it.each([
    ['입장권도 있어요.', 'There are tickets.', 'チケットもあります。', '还有门票。'],
    ['포함돼요.', 'It is included.', '含まれています。', '已包含。'],
    ['가격표를 보세요.', 'See the price list.', '料金表をご覧ください。', '请看价目表。'],
    ['요금은 게시판에 있어요.', 'Fees are posted.', '料金は掲示しています。', '费用已公布。'],
    ['오디오 안내는 추가예요.', 'Audio is extra.', '音声案内は追加です。', '语音讲解是额外的。'],
    ['박물관 입장권은 추가예요.', 'The museum ticket is extra.', '博物館のチケットは追加です。', '博物馆门票需额外购买。'],
    ['박물관 입장료는 요금표에 있어요.', 'The museum entry fee is on the price list.', '博物館の入場料は料金表にあります。', '博物馆门票价格在价目表上。'],
  ])('C. 금액 없이 질문이나 답에만 나와도 값 확인은 한 번이다 — %s', (ko, en, ja, zh) => {
    const text = { ko, en, ja, zh }[lang];
    for (const item of [{ ask: text, answer: yes }, { ask, answer: { ...yes, [lang]: text } }]) {
      const { blocks, ticks } = checkTaught(item);
      expect(blocks, text).toEqual([]);
      expect(ticks.filter(tick => tick.code === 'MONEY')).toEqual([{ code: 'MONEY', say: '우리 요금 이야기가 아니고, 다른 곳의 값이 맞아요' }]);
    }
  });
});

it.each([
  midnight, noon, { ...noon, en: 'noon' }, opening,
  { ko: '가방 2개와 우산 3개', en: '2 bags and 3 umbrellas', ja: 'かばん2個と傘3本', zh: '2个包和3把雨伞' },
])('B. 값이 같아도 시각이나 두 수가 있으면 네 언어를 한 번 확인한다 — $ko, $en', answer => {
  const meaning = { en: answer.ko, ja: answer.ko, zh: answer.ko };
  const { blocks, ticks } = checkTaught({ ask, answer, meaning });
  expect(blocks).toEqual([]);
  const numbers = ticks.filter(tick => tick.code === 'NUMBER_CHECK');
  expect(numbers).toHaveLength(1);
  for (const text of Object.values(answer)) expect(numbers[0].say).toContain(text);
});

it('B. 영어가 noon이거나 되짚은 뜻만 정오여도 밤 12시와 다르다', () => {
  expect(checkTaught({ ask, answer: { ...midnight, en: 'noon' } }).blocks).toContainEqual(hasCode('NUMBERS'));
  const meaning = { en: midnight.ko, ja: midnight.ko, zh: noon.ko };
  expect(checkTaught({ ask, answer: midnight, meaning }).blocks).toContainEqual(hasCode('NUMBERS'));
});

it('B. 연달아 쓴 시각과 터미널별 시각도 순서대로 비교한다', () => {
  const answer = { ko: '오전 7시 오후 7시', en: '7 AM 7 PM', ja: '午前7時 午後7時', zh: '早上7点 晚上7点' };
  expect(checkTaught({ ask, answer }).blocks).toEqual([]);
  expect(checkTaught({ ask, answer: { ...answer, en: '7 PM 7 AM' } }).blocks).toContainEqual(hasCode('NUMBERS'));
  const terminals = { ko: 'T1 오전 7시, T2 오후 7시', en: 'T1 7 AM, T2 7 PM', ja: 'T1 午前7時、T2 午後7時', zh: 'T1 早上7点，T2 晚上7点' };
  expect(checkTaught({ ask, answer: terminals }).blocks).toEqual([]);
  expect(checkTaught({ ask, answer: { ...terminals, en: 'T1 7 PM, T2 7 AM' } }).blocks).toContainEqual(hasCode('NUMBERS'));
});

it('C. 원문에만 남은 값 표현도 확인하고 요금표가 숫자의 출처를 대신하지 않는다', () => {
  expect(checkTaught({ ask, answer: yes }, { originalQuestion: '입장권도 포함되나요?' }).ticks).toContainEqual(hasCode('MONEY'));
  expect(checkTaught({ ask, answer: yes }, { said: '입장권이 포함돼요.' }).ticks).toContainEqual(hasCode('MONEY'));
  for (const text of ['요금표에 50이라고 적혀 있어요.', 'Our fees include tickets.', '当社の料金です。', '我们的价格。']) {
    expect(checkInput([text]).blocks, text).toContainEqual(hasCode('OUR_PRICE'));
  }
});

it.each([
  ['박물관까지 왕복 요금은 어떻게 되나요?', '박물관 입장권은 포함되나요?', '편도'],
  ['What is the round trip price?', 'Is museum admission included?', 'One way'],
  ['博物館の往復料金はいくらですか？', '博物館の入場券は含まれますか？', '片道'],
  ['博物馆往返费用是多少？', '包括博物馆门票吗？', '单程'],
])('C. 입장권만 허용하고 이동 요금은 앞뒤 질문까지 확인한다 — %s', (fare, ticket, oneWay) => {
  expect(notForLearned(ticket)).toBe(false);
  expect(notForLearned(fare)).toBe(true);
  expect(notForLearned(ticket, [fare])).toBe(true);
  expect(notForLearned(ticket, [oneWay])).toBe(true);
  expect(checkInput([fare, ticket]).blocks).toContainEqual(hasCode('OUR_PRICE'));
  expect(checkInput([fare + ' ' + ticket]).blocks).toContainEqual(hasCode('OUR_PRICE'));
});

it.each(['편도 요금은요?', '박물관까지 요금은요?', '공항에서 요금은요?', 'Return fare?', 'Price to the museum?', '單程費用？'])('C. 이동 요금은 거절한다 — %s', text => {
  expect(notForLearned(text)).toBe(true);
  expect(checkInput([text, '박물관 입장권은 포함되나요?']).blocks).toContainEqual(hasCode('OUR_PRICE'));
});

it('C. 목적지와 요금을 나눠 물어도 거절한다', () => {
  expect(notForLearned('요금은요?', ['박물관까지요?'])).toBe(true);
});

it.each(['차에 가방을 추가로 실어도 되나요?', 'Can I bring an extra bag?', 'Can I bring an additional person?'])('C. 짐이나 인원 추가만으로 요금을 묻지는 않는다 — %s', text => {
  expect(notForLearned(text)).toBe(false);
  expect(checkTaught({ ask: text, answer: yes }).ticks).not.toContainEqual(hasCode('MONEY'));
  expect(notForLearned('요금은요?', [text])).toBe(true);
});

it('D. 낯선 말 하나에 네 언어에서 그 말이 나온 문장만 붙인다', () => {
  const answer = { ko: '좋아요. Zorvia Park에서 만나요.', en: 'Yes. Meet at Zorvia Park.', ja: 'はい。Zorvia Parkで会います。', zh: '好的。在Zorvia Park见面。' };
  const { blocks, ticks } = checkTaught({ ask, answer });
  expect(blocks).toEqual([]);
  expect(ticks).toMatchObject([{
    code: 'NAME_CHECK',
    sentences: ['Zorvia Park에서 만나요.', 'Meet at Zorvia Park.', 'Zorvia Parkで会います。', '在Zorvia Park见面。'],
  }]);
});
