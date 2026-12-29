/**
 * 봇에게 가르치는 답의 검사 (운영자 2026-12-29 "응대 학습은 무조건있어야해"). AI 를 부르지 않고 저장도 하지 않는다: 글만 보고 정한다.
 *
 * 한 손님께 드린 답이 모든 손님께 나가게 되는 일이라, 다른 손님께 가면 안 되는 것은 AI 의 말만 믿지 않고 여기서 막는다.
 *   blocks = 저장할 수 없다. 이름, 연락처, 날짜, 예약 번호, 기사님 비용과 마진, 정해진 답이 있는 일(취소, 사고, 보험, 건강), 우리 가격.
 *   ticks  = 태윤 님이 "모든 손님께 맞다"고 눌러야 저장된다. 다른 곳의 금액, 무료나 약속.
 * 화면이 부를 때와 저장할 때 똑같이 돈다(admin-teach.js). 말을 더할 때는 tests/unit/bot-teaching-20261230.test.ts 의 예문에도 더한다.
 */
import { asksForChange, inTrouble, isOnTheDay, namesCare } from './auto-reply-center.js';
import { soundsHurt } from './support-chat.js';

export const TEACH_LANGUAGES = ['ko', 'en', 'ja', 'zh'];
export const MAX_ASK = 120;
export const MAX_ANSWER = 700;

const flat = value => String(value || '').normalize('NFKC');

// ── 정해진 답이 있는 일 ── 물음이든 답이든 이 말이 있으면 배우지 않는다. 매뉴얼과 정해 둔 답이 언제나 이긴다.
const CHANGE = /취소|환불|위약금|(?:날짜|일정|시간|예약) ?(?:을|를)? ?(?:변경|바꾸|바꿀|미루|연기)|\bcancel|\brefund|\breschedul|キャンセル|取り消|返金|払い戻|取消|退款|退订|退訂|改期/iu;
const HURT = /사고(?!방식)|다치|다쳤|부상|응급|구급|병원|119|112|실종|미아|\baccident|\binjur|\bhurt\b|\bemergenc|\bhospital|\bambulance|事故|怪我|けが|救急|病院|受伤|受傷|医院|醫院|急救/iu;
const INSURED = /보험|보상|배상|\binsur|\bcompensat|\bliabilit|保険|補償|保险|保險|赔偿|賠償/iu;

/** 이 일은 배운 답이 답하지 않는다. 가르칠 때와, 손님 물음에 쓸 때 모두 본다. */
export const PROTECTED = [
  { key: 'change', say: '취소, 환불, 날짜 변경은 정해 둔 답이 먼저예요', test: text => CHANGE.test(text) || asksForChange(text) },
  { key: 'hurt', say: '다치거나 급한 일은 정해 둔 답이 먼저예요', test: text => HURT.test(text) || soundsHurt(text) || inTrouble(text) },
  { key: 'insurance', say: '보험과 보상은 정해 둔 답이 먼저예요', test: text => INSURED.test(text) },
  { key: 'care', say: '건강, 음식 제한, 종교 이야기는 늘 태윤 님께 넘어가요', test: text => namesCare(text) },
];
export const protectedTopic = value => PROTECTED.find(topic => topic.test(flat(value))) || null;

/** 손님의 이 물음에는 배운 답을 찾지 않는다: 정해진 일, 그리고 오늘 일이거나 기다리는 손님. */
export const notForLearned = (question, earlier = []) => Boolean(protectedTopic(question)) || isOnTheDay(question)
  || soundsHurt(question, earlier) || earlier.some(text => inTrouble(text) || soundsHurt(text));

// ── 한 손님의 것 ──
const LINK = /https?:\/\/\S+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|me|co|kr|jp|cn|tw|hk|io|link|page|app|be|ly|info|biz|tv)\b(?:\/[^\s)）」】,、。]*)?/giu;
const OWN_LINK = /^(?:https:\/\/)?(?:www\.)?cocotripkr\.com(?:\/[a-z0-9/_-]*)?$/i;
const REACH = /[^\s@]+@[^\s@]+|\+\d[\d ()-]{6,}|\b0\d{1,2}[- .)]?\d{3,4}[- .]?\d{4}\b|카카오톡 ?아이디|카톡 ?아이디|\b(?:whatsapp|kakao(?:talk)?|line|wechat) ?id\b/iu;
const BOOKING = /\b[A-Z]{2,}[-_ ]?\d{3,}\b|\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9]{2,}-[A-Z0-9-]{3,}\b|(?:예약|주문|항공편|편명) ?번호 ?(?:는|:)? ?[A-Z0-9]/u;
const LONG_NUMBER = /(?<![\d,])\d{5,}(?![\d,]|\s*(?:원|won|krw|ウォン|韩元|韓元))/iu;
const DATE = new RegExp([
  '\\d{1,2}월 ?\\d{1,2}일', '\\d{4}[-./년] ?\\d{1,2}(?:[-./월]|$)', '(?<![\\d/])(?:0?[1-9]|1[0-2])/(?:0?[1-9]|[12]\\d|3[01])(?![\\d/])', '\\d{1,2}月 ?\\d{1,2}[日号號]',
  '\\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.? \\d{1,2}\\b', '\\b\\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\b',
  '오늘|내일(?!로)|모레|어제|그날|이번 ?(?:주|달|연휴)|다음 ?(?:주|달)(?! ?날)', '\\b(?:today|tomorrow|tonight|yesterday|this (?:week|weekend|month)|next (?:week|month))\\b',
  '今日|明日|昨日|今週|来週|今月|来月', '今天|明天|后天|後天|昨天|今晚|本周|这周|下周|本月|下个月',
].join('|'), 'iu');
/** "손님", "기사님"처럼 누구에게나 쓰는 말은 이름이 아니다. */
const ANYBODY = /(?:손|고객|기사|가이드|담당자|사장|대표|부모|선생|이용자|탑승자|일행|동행|아이|아기|어린이|어르신|운전자|직원|매니저|팀장|외국인|관광객|여행객|회원|작가|스님|해)$/u;
const KO_NAME = /([가-힣A-Za-z]{1,20}) ?님/gu;
const KO_CALLED = /(?<![가-힣])[가-힣]{2,4} ?씨(?![가-힣])/u;
const TITLED = /\b(?:Mr|Mrs|Ms|Miss|Dr)\.? ?[A-Z][a-z]+/u;
const JA_NAME = /([\p{Script=Han}\p{Script=Katakana}ーA-Za-z]{1,12})(?:さん|様)/gu;
const JA_ANYBODY = /(?:お客|客|皆|お子|子|運転手|ドライバー|ガイド|担当者|スタッフ|各位|同行者|お連れ|連れ)$/u;
const ZH_NAME = /(?<!\p{Script=Han})\p{Script=Han}(?:先生|女士|小姐)/u;

/** 물음이나 답에 사람을 가리키는 이름이 있는가. names = 그 상담에 적힌 손님 이름. */
function namesSomebody(text, names) {
  if ([...text.matchAll(KO_NAME)].some(found => !ANYBODY.test(found[1])) || KO_CALLED.test(text) || TITLED.test(text) || ZH_NAME.test(text)) return true;
  if ([...text.matchAll(JA_NAME)].some(found => !JA_ANYBODY.test(found[1]))) return true;
  const lower = text.toLowerCase();
  return names.flatMap(name => flat(name).toLowerCase().split(/[\s,.]+/)).filter(part => part.length > 1)
    .some(part => (/^[a-z'’-]+$/.test(part) ? new RegExp(`\\b${part.replace(/[^a-z]/g, '.')}\\b`).test(lower) : lower.includes(part)));
}

// ── 돈 ──
const DRIVER_MONEY = /기사(?:님)?(?:께|한테|에게|의)? ?(?:드리는|주는|나가는|지급하는)? ?(?:돈|비용|수당|급여|일당|월급|인건비|단가|정산|몫)|마진|원가|수수료|커미션|이윤|남는 ?(?:돈|금액)|남기는|\bdriver(?:'s|s)? (?:pay|fee|wage|cost|rate|salary)|\bmargin\b|\bcommission\b|\bour cost\b|運転手(?:の)?(?:給料|報酬|費用)|手数料|利益率|司机(?:的)?(?:工资|费用|报酬)|佣金|利润/iu;
const MONEY = /\d[\d,.]* ?(?:만|천|백)? ?(?:원|won\b|krw\b|usd\b|달러|dollars?\b|円|엔|ウォン|韩元|韓元|美元|元)|[₩$¥€] ?\d|(?:몇|[일이삼사오육칠팔구십백천만]+) ?(?:천|만) ?원/iu;
const OUR_SERVICE = /투어|차터|픽업|송영|대절|렌트|공연 ?밴|콘서트 ?밴|저희 ?(?:차|밴|요금|가격)|우리 ?(?:차|밴|요금|가격)|연장 ?(?:요금|비용)|시간당|추가 ?(?:요금|비용)|\btours?\b|\bcharters?\b|\bpick-?ups?\b|\btransfers?\b|\bour (?:van|price|rate)/iu;
const DISCOUNT = /할인|깎아|깎을|쿠폰|프로모션|특가|\d ?%|\bdiscount|\bcoupon|\bpromo|割引|値引|クーポン|折扣|优惠|優惠/iu;
const PROMISE = /무료|공짜|서비스로|그냥 ?드|덤으로|보장|약속|틀림없이|무조건|언제나 가능|(?<!\bfeel )\bfree\b(?! to\b)|\bguarantee|\bpromise|無料|保証|免费|免費|保证|保證/iu;

const found = (pattern, texts) => texts.some(text => pattern.test(text));
/** 숫자를 말로 쓴 것("두 개", "two", "三")까지 같은 숫자로 센다. */
const WORDS = [[1, '한|하나', 'one|an?', '一|1つ'], [2, '두|둘', 'two|both|twice', '二|两|兩|2つ'], [3, '세|셋', 'three', '三'], [4, '네|넷', 'four', '四'], [5, '다섯', 'five', '五'], [6, '여섯', 'six', '六'], [7, '일곱', 'seven', '七'], [8, '여덟', 'eight', '八'], [9, '아홉', 'nine', '九'], [10, '열', 'ten', '十'], [12, '열두', 'twelve', '十二'], [30, '반|삼십', 'half', '半']];
const KO_COUNT = '(?= ?(?:개|명|분|대|시|시간|번|장|곳|살|잔|병|권|가지|사람|자리|달|주))';
export const numbersIn = value => [...new Set((flat(value).match(/\d[\d,]*(?:[.:]\d+)?/g) || []).map(one => one.replace(/,/g, '').replace(/^0+(?=\d)/, '').replace(/:00$/, '')))];
const spoken = value => {
  const text = flat(value).toLowerCase();
  return WORDS.filter(([, ko, en, han]) => new RegExp(`(?:${ko})${KO_COUNT}|\\b(?:${en})\\b|(?:${han})`, 'u').test(text)).map(([number]) => String(number));
};
/** 15시와 3 PM, 1만 원과 10,000 won 은 같은 숫자다. */
const kin = number => {
  const value = Number(number);
  return [number, ...(Number.isInteger(value) ? [String(value + 12), String(value - 12), String(value * 10_000), String(value / 10_000), String(value * 1000), String(value / 1000)] : [])];
};
/** 앞의 글에 없는 숫자가 뒤의 글에 있는가. */
export const newNumbers = (from, to) => {
  const there = new Set([...numbersIn(from), ...spoken(from)].flatMap(kin));
  return numbersIn(to).filter(number => !there.has(number));
};

/**
 * @param {{ ask: string, answer: { ko: string, en: string, ja: string, zh: string }, meaning?: { en: string, ja: string, zh: string } }} item
 * @param {{ names?: string[], said?: string, oneGuest?: boolean }} context said = 태윤 님이 손님께 쓴 답(가르칠 때만)
 * @returns {{ blocks: Array<{ code: string, say: string }>, ticks: Array<{ code: string, say: string }> }}
 */
export function checkTaught({ ask, answer, meaning }, { names = [], said = '', oneGuest = false } = {}) {
  const blocks = [];
  const ticks = [];
  const add = (list, code, say, when) => { if (when) list.push({ code, say }); };
  const question = flat(ask);
  const texts = TEACH_LANGUAGES.map(lang => flat(answer?.[lang]));
  const all = [question, ...texts];
  add(blocks, 'EMPTY', '빠진 글이 있어요. 다시 만들어 주세요', !question.trim() || texts.some(text => !text.trim()) || (meaning && ['en', 'ja', 'zh'].some(lang => !flat(meaning[lang]).trim())));
  add(blocks, 'LONG', '글이 너무 길어요. 짧게 줄여 주세요', question.length > MAX_ASK || texts.some(text => text.length > MAX_ANSWER));
  add(blocks, 'NAME', '사람 이름이 들어 있어요', all.some(text => namesSomebody(text, names)));
  add(blocks, 'CONTACT', '연락처나 다른 곳의 주소가 들어 있어요', found(REACH, all) || all.some(text => (text.match(LINK) || []).some(link => !OWN_LINK.test(link.replace(/[.]+$/, '')))));
  add(blocks, 'BOOKING', '예약 번호나 편명 같은 번호가 들어 있어요', found(BOOKING, all) || found(LONG_NUMBER, all));
  const dated = found(DATE, all);
  add(blocks, 'DATE', '날짜가 들어 있어요. 언제 물어도 맞는 말만 배워요', dated);
  add(blocks, 'DRIVER_MONEY', '기사님 비용이나 마진 이야기는 손님께 나가면 안 돼요', found(DRIVER_MONEY, all));
  for (const topic of PROTECTED) add(blocks, `TOPIC_${topic.key.toUpperCase()}`, topic.say, topic.test(question) || topic.test(texts[0]) || topic.test(texts[1]));
  const money = found(MONEY, all);
  add(blocks, 'OUR_PRICE', '우리 가격과 할인은 가격 설정에서만 나가요', found(DISCOUNT, all) || (money && found(OUR_SERVICE, all)));
  const strange = [...(said ? newNumbers(said, texts[0]) : []), ...texts.slice(1).flatMap(text => [...newNumbers(texts[0], text), ...newNumbers(text, texts[0])]),
    ...(meaning ? ['en', 'ja', 'zh'].flatMap(lang => [...newNumbers(texts[0], meaning[lang]), ...newNumbers(meaning[lang], texts[0])]) : [])];
  add(blocks, 'NUMBERS', `언어마다 숫자가 달라요 (${[...new Set(strange)].slice(0, 3).join(', ')})`, strange.length > 0 && !dated); // 날짜는 언어마다 적는 법이 달라 숫자도 달라 보인다
  add(ticks, 'MONEY', '적힌 금액은 모든 손님께 같아요', money);
  add(ticks, 'PROMISE', '이 약속은 모든 손님께 드려도 돼요', found(PROMISE, texts));
  add(ticks, 'ONE_GUEST', '한 손님만이 아니라 모든 손님께 맞는 답이에요', oneGuest === true);
  return { blocks, ticks };
}
