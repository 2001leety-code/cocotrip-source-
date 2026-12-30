import { describe, expect, it } from 'vitest';
import { checkTaught, notForLearned } from '../../api/_shared/teach-checks.js';

const ask = '어떻게 되나요?';
const neutral = { ko: '네.', en: 'Yes.', ja: 'はい。', zh: '是的。' };
const admission = {
  ko: '박물관 입장료는 2,000원이에요.', en: 'Museum admission is 2,000 won.',
  ja: '博物館の入場料は2,000ウォンです。', zh: '博物馆门票是2,000韩元。',
};
const hours = { ko: '오후 2시', en: '2 PM', ja: '午後2時', zh: '下午2点' };
const bags = { ko: '가방 2개', en: '2 bags', ja: 'かばん2個', zh: '2个包' };
const blocks = (answer: typeof neutral) => checkTaught({ ask, answer }).blocks;

describe.each(['ko', 'en', 'ja', 'zh'] as const)('%s 한 언어만 달라도 검사한다', lang => {
  it.each([
    ['보상', 'compensation', '補償', '赔偿'],
    ['보험', 'insurance', '保険', '保险'],
    ['환불', 'refund', '返金', '退款'],
    ['취소', 'cancel', 'キャンセル', '取消'],
    ['사고', 'accident', '事故', '事故'],
    ['아파요', 'I feel sick', '体調が悪い', '我生病了'],
    ['알레르기', 'allergy', 'アレルギー', '过敏'],
    ['종교', 'religion', '宗教', '宗教'],
    ['돼지고기를 못 먹어요', 'I cannot eat pork', '豚肉は食べられません', '我不能吃猪肉'],
  ])('%s 관련 답을 저장하거나 배운 답으로 응대하지 않는다', (ko, en, ja, zh) => {
    const text = { ko, en, ja, zh }[lang];
    expect(blocks({ ...neutral, [lang]: text })).toContainEqual(expect.objectContaining({ code: expect.stringMatching(/^TOPIC_/) }));
    expect(notForLearned(text)).toBe(true);
  });

  it.each([
    ['기사님 급여', 'driver pay', '運転手の給料', '司机工资'],
    ['가이드 급여', 'guide pay', 'ガイドの給料', '导游工资'],
  ])('%s는 금액이 없어도 막는다', (ko, en, ja, zh) => {
    const text = { ko, en, ja, zh }[lang];
    expect(blocks({ ...neutral, [lang]: text })).toContainEqual(expect.objectContaining({ code: 'DRIVER_MONEY' }));
    expect(notForLearned(text + '?')).toBe(true);
  });

  it('서비스 가격 질문과 답을 막는다', () => {
    const question = { ko: '투어 요금은 얼마예요?', en: 'How much is the tour?', ja: 'ツアー料金はいくらですか？', zh: '包车多少钱？' };
    const price = { ko: '투어 요금은 2,000원', en: 'The tour costs 2,000 won', ja: 'ツアー料金は2,000ウォン', zh: '包车费用是2,000韩元' };
    expect(notForLearned(question[lang])).toBe(true);
    expect(blocks({ ...admission, [lang]: price[lang] })).toContainEqual(expect.objectContaining({ code: 'OUR_PRICE' }));
  });

  it('오후 2시는 14:00과 같고 오전 2시와 다르다', () => {
    const morning = { ko: '오전 2시', en: '2 AM', ja: '午前2時', zh: '上午2点' };
    expect(blocks({ ...hours, [lang]: '14:00' })).toEqual([]);
    expect(blocks({ ...hours, [lang]: morning[lang] })).toContainEqual(expect.objectContaining({ code: 'NUMBERS' }));
  });

  it.each(['14', '2000', '20000'])('가방 2개를 %s개로 바꾸면 막는다', count => {
    expect(blocks({ ...bags, [lang]: bags[lang].replace('2', count) })).toContainEqual(expect.objectContaining({ code: 'NUMBERS' }));
  });

  it('통화만 바뀌거나 금액만 바뀌어도 막는다', () => {
    const dollars = { ko: '2,000달러', en: '2,000 dollars', ja: '2,000ドル', zh: '2,000美元' };
    expect(blocks({ ...admission, [lang]: dollars[lang] })).toContainEqual(expect.objectContaining({ code: 'NUMBERS' }));
    expect(blocks({ ...admission, [lang]: admission[lang].replace('2,000', '3,000') })).toContainEqual(expect.objectContaining({ code: 'NUMBERS' }));
  });
});

it('박물관 입장료는 금액 확인 후 저장할 수 있다', () => {
  const result = checkTaught({ ask: '박물관 입장료가 얼마예요?', answer: admission });
  expect(result.blocks).toEqual([]);
  expect(result.ticks).toContainEqual(expect.objectContaining({ code: 'MONEY' }));
});

it('시각은 분까지 비교하고 자정과 정오, 오전과 오후를 바꾸지 않는다', () => {
  expect(blocks({ ko: '오후 3시 30분', en: '3:30 PM', ja: '午後3時30分', zh: '下午3点30分' })).toEqual([]);
  expect(blocks({ ko: '00:00', en: '12 AM', ja: '午前12時', zh: '凌晨12点' })).toEqual([]);
  for (const en of ['3:00 AM', '3:00', '3:30 PM', '12 PM']) {
    expect(blocks({ ko: '15:00', en, ja: '午後3時', zh: '下午3点' })).toContainEqual(expect.objectContaining({ code: 'NUMBERS' }));
  }
});

it('천·만 단위는 원화 금액에서만 환산하고 질문과 뜻도 비교한다', () => {
  const answer = { ko: '입장료 1만 원', en: '10,000 won', ja: '10,000ウォン', zh: '10,000韩元' };
  expect(blocks(answer)).toEqual([]);
  expect(checkTaught({ ask: '가방 2개?', askEn: '14 bags?', answer: bags }).blocks).toContainEqual(expect.objectContaining({ code: 'NUMBERS' }));
  expect(checkTaught({ ask, answer: hours, meaning: { en: '오전 2시', ja: hours.ko, zh: hours.ko } }).blocks).toContainEqual(expect.objectContaining({ code: 'NUMBERS' }));
});

it('출처가 모호한 금액과 기사·가이드가 함께 나오는 금액에는 확인도 허용하지 않는다', () => {
  for (const text of ['2,000원', '기사님께 20,000 드려요', '가이드에게 2만 원', '심야 할증은 2,000원', 'A driver at the museum', '夜間料金', '导游在博物馆']) {
    const result = checkTaught({ ask: text, answer: text === '2,000원' ? neutral : admission });
    expect(result.blocks, text).toContainEqual(expect.objectContaining({ code: 'OUR_PRICE' }));
    expect(result.ticks.map(tick => tick.code)).not.toContain('MONEY');
  }
});
