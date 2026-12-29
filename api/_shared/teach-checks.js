/**
 * 봇에게 가르치는 답의 검사 (운영자 2026-12-29 "응대 학습은 무조건있어야해"). AI 를 부르지 않고 저장도 하지 않는다: 글만 보고 정한다.
 *
 * 한 손님께 드린 답이 모든 손님께 나가게 되는 일이라, 다른 손님께 가면 안 되는 것은 AI 의 말만 믿지 않고 여기서 막는다.
 *   blocks = 저장할 수 없다. 이름, 연락처, 날짜, 예약 번호, 기사님 비용과 마진, 정해진 답이 있는 일(취소, 사고, 보험, 건강), 우리 가격.
 *   ticks  = 낯선 단어는 사람 이름이 아닌지, 다른 곳의 금액과 약속은 모두에게 맞는지 확인해야 한다.
 * 화면이 부를 때와 저장할 때 똑같이 돈다(admin-teach.js). 말을 더할 때는 tests/unit/bot-teaching-20261230.test.ts 의 예문에도 더한다.
 */
import { asksForChange, inTrouble, isOnTheDay, namesCare } from './auto-reply-center.js';
import { soundsHurt } from './support-chat.js';

import { readFileSync } from 'node:fs';
import { STATION_OVERRIDES } from '../_transit_localization.js';
import { TOUR_NAMES } from './booking-details.js';
import { PLAIN_WORDS } from './plain-words.js';
import { hasMoney, unclearMoney, withoutMoney, withoutMeasurements, numbersIn, compareNumbers, needsNumberCheck } from './teach-numbers.js';
export { newNumbers, numbersIn } from './teach-numbers.js';

export const TEACH_LANGUAGES = ['ko', 'en', 'ja', 'zh'];
export const MAX_ASK = 120;
export const MAX_ANSWER = 700;

const flat = value => String(value || '').normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ');
const sentenceBreaks = new Intl.Segmenter('ko', { granularity: 'sentence' });

// ── 정해진 답이 있는 일 ── 물음이든 답이든 이 말이 있으면 배우지 않는다. 매뉴얼과 정해 둔 답이 언제나 이긴다.
const CHANGE = /취소|환불|위약금|(?:날짜|일정|시간|예약) ?(?:을|를)? ?(?:변경|바꾸|바꿀|미루|연기)|\bcancel|\brefund|\breschedul|キャンセル|取り消|返金|払い戻|取消|退款|退订|退訂|改期|解約|解约|キャンセル|取り止め|払戻|返還|返金|退費|退费|退钱|退錢|撤销|撤銷/iu;
const HURT = /사고(?!방식)|다치|다쳤|부상|응급|구급|병원|119|112|실종|미아|\baccident|\binjur|\bhurt\b|\bemergenc|\bhospital|\bambulance|事故|怪我|けが|救急|病院|受伤|受傷|医院|醫院|急救|車禍|车祸|負傷|交通意外|意外事故/iu;
const INSURED = /보험|보상|배상|\binsur|\bcompensat|\bliabilit|保険|補償|保险|保險|赔偿|賠償|补偿|補偿|理赔|理賠|保障|保单|保單|弁償|赔付|賠付|保険金/iu;
const CARE = /건강|아프|아파|아팠|아픈|질병|지병|감기|발열|복통|당뇨|임신|진단|장애|알레르|알러지|종교|할랄|채식|돼지고기|\b(?:ill(?:ness)?|sick\w*|unwell|disease|pain|fever|health\w*|medic\w*|diabet\w*|pregnan\w*|allerg\w*|religi\w*|halal|kosher|muslim|pork|vegan|vegetarian)\b|病気|病院|疾病|生病|患病|不舒服|不適|不适|体調|体调|具合が|健康|发烧|發燒|発熱|痛|妊娠|怀孕|懷孕|糖尿|アレルギ|過敏|过敏|宗教|豚肉|猪肉|豬肉|ハラ[ー]?ル|ハラール|ムスリム|イスラム|清真|穆斯林|素食|菜食|忌口|食事制限|飲食限制|饮食限制/iu;

// 취식 규칙과 간식 냄새 설명만 문장 전체로 확인한다. 앞뒤에 다른 말이 붙으면 예외가 아니다.
const vehicleSnackRule = text =>
  /^(?:(?:are (?:light )?snacks|is food|is eating) allowed|(?:snacks|food|eating) (?:(?:are|is) )?(?:not )?allowed|(?:are we|am i) allowed to eat|no (?:snacks|food|eating)) (?:in|on) (?:the |a )?(?:car|van|bus)[.?!]?$/iu.test(text)
  || /^(?:차|밴) 안 (?:음식|간식)을? 먹어도 되나요[?]?$/u.test(text)
  || /^可以吃(?:味道|气味|氣味)不重的零食[。.]?$/u.test(text);

/** 이 일은 배운 답이 답하지 않는다. 가르칠 때와, 손님 물음에 쓸 때 모두 본다. */
export const PROTECTED = [
  { key: 'change', say: '취소, 환불, 날짜 변경은 정해 둔 답이 먼저예요', test: text => CHANGE.test(text) || asksForChange(text) },
  { key: 'hurt', say: '다치거나 급한 일은 정해 둔 답이 먼저예요', test: text => HURT.test(text) || soundsHurt(text) || inTrouble(text) },
  { key: 'insurance', say: '보험과 보상은 정해 둔 답이 먼저예요', test: text => INSURED.test(text) },
  { key: 'care', say: '건강, 음식 제한, 종교 이야기는 늘 태윤 님께 넘어가요', test: text => CARE.test(text) || (namesCare(text) && !vehicleSnackRule(text.trim())) },
];
export const protectedTopic = value => PROTECTED.find(topic => topic.test(flat(value))) || null;

// ── 한 손님의 것 ──
const LINK = /(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?/giu;
const OWN_LINK = /^(?:https:\/\/)?(?:www\.)?cocotripkr\.com(?:\/(?:mypage|privacy|terms|faq|support|tours)?\/?)?$/i;
function unsafeLink(text) {
  return /\/(?:messages|booking)(?:\/|[?#]|$)|\/[\w/-]*[?#]|(?:https?:|www\.|cocotripkr\.com)\S*[%#?]/iu.test(text)
    || (text.match(LINK) || []).some(link => !OWN_LINK.test(link.replace(/[.。]+$/, '')));
}
const REACH = /@|(?:\d[ ()+.-]*){7,}|카톡|카카오톡|텔레그램|위챗|아이디|이메일|전화번호|微信|連絡先|联系方式|聯絡方式|携帯番号|電話番号|手机号|手機號|電郵|邮箱|メールアドレス|\b(?:whatsapp|wechat|kakao(?:talk)?|instagram|e-?mail|line id|phone number)\b|(?:전화|연락처|라인|ライン|電話|手机|手機|tel|phone|line)\s*[:=]\s*\S/iu;
const BOOKING = /\b(?!\d+(?:am|pm|mins?|hours?|kg|km)\b)(?=[a-z\d_-]{5,}\b)(?=[a-z\d_-]*[a-z])(?=[a-z\d_-]*\d{2})[a-z\d_-]+(?![a-z\d_-])|(?:예약|주문|항공편|편명|予約|注文|便|预订|預訂|订单|訂單|航班)\s*(?:번호|番号|编号|編號|号|號|码|碼)|\b(?:booking|reservation|order|flight|confirmation|reference)\s*(?:#|id|number|no\.?|code|ref|\d)|\b(?:sess_|wamid\.)|#\w*\d|\b[A-Z]{2,}[-_ ]?\d{3,}\b|\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9]{2,}-[A-Z0-9-]{3,}\b|(?:예약|주문|항공편|편명) ?번호 ?(?:는|:)? ?[A-Z0-9]/iu;
const LONG_NUMBER = /(?<![\d,])\d{5,}(?![\d,]|\s*(?:원|won|krw|ウォン|韩元|韓元))/iu;
const DATE = new RegExp([
  '\\d{1,4}\\s*[-./]\\s*\\d{1,2}(?:\\s*[-./]\\s*\\d{1,4})?(?!\\d)',
  '\\d{4}\\s*[년年]|\\d{1,2}\\s*(?:월|月)\\s*\\d{1,2}',
  '\\d{1,2}\\s*(?:일(?!\\s*(?:간|동안|투어|여행|코스|소요))|日(?!\\s*(?:間|间|ツアー|旅行|游|遊))|号|號)',
  '\\b\\d{1,2}(?:st|nd|rd|th)\\b(?!\\s*(?:floors?|levels?|days?|nights?|weeks?|exits?|gates?|stops?)\\b)',
  '\\b\\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)',
  '\\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.? ?\\d{1,2}',
  '오늘|내일(?!로)|모레|어제|그날|이번 ?(?:주|달|연휴)|다음 ?(?:주|달)(?! ?날)', '\\b(?:today|tomorrow|tonight|yesterday|this (?:week|weekend|month)|next (?:week|month))\\b',
  '今日|明日|昨日|明後日|今週|来週|今月|来月|今晩|今夜', '今天|明天|后天|後天|昨天|今晚|本周|这周|下周|本月|下个月',
].join('|'), 'iu');
/** "손님", "기사님"처럼 누구에게나 쓰는 말은 이름이 아니다. */
const ANYBODY = /(?:손|고객|기사|가이드|담당자|사장|대표|부모|선생|이용자|탑승자|일행|동행|아이|아기|어린이|어르신|운전자|직원|매니저|팀장|외국인|관광객|여행객|회원|작가|스님|해)$/u;
const KO_NAME = /([가-힣A-Za-z]{1,20}) ?님/gu;
const KO_CALLED = /(?:[가-힣]{2,4}|\p{Script=Latin}+) ?씨(?![가-힣])/u;
const TITLED = /\b(?:mr|mrs|ms|miss|dr|prof)(?:\.\s*|\s+)\p{L}|\b(?:my name is|i am called|dear)[, ]+\p{L}/iu;
const GREETING = /\b(?:hi|hello)[, ]+(?!there\b|can\b|could\b|do\b|does\b|is\b|are\b|how\b|what\b|where\b|when\b|we\b|i\b)(?:\p{Script=Latin}+|[가-힣]{2,4}|\p{Script=Han}{2,4})/iu;
const JA_NAME = /([ぁ-ゖ\p{Script=Han}\p{Script=Katakana}ーA-Za-z]{1,12})(?:さん|様|さま)/gu;
const JA_ANYBODY = /(?:お客|客|皆|お子|子|運転手|ドライバー|ガイド|担当者|スタッフ|各位|同行者|お連れ|連れ)$/u;
const ZH_NAME = /\p{Script=Han}(?:先生|女士|小姐)/u;

// 등록된 이름을 구 단위로 먼저 구분한다. 이름을 부르는 말과 상담에 적힌 손님 이름은 그보다 먼저 검사한다.
const places = JSON.parse(readFileSync(new URL('./place-name-map.json', import.meta.url), 'utf8'));
const locations = new Set([...Object.keys(places), ...Object.keys(STATION_OVERRIDES), ...Object.values(places).flatMap(place => [place.ja, place.zh])]);
const stations = Object.values(STATION_OVERRIDES);
const labels = [...Object.values(places).map(place => place.en), ...stations, ...stations.map(label => label.replace(/\bUniv\./g, 'University')), ...TOUR_NAMES, 'N Seoul Tower'];
const registered = labels.sort((a, b) => b.length - a.length).map(label => label.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('|');
const suffix = '(?:station|airport|palace|island|hotel|market|tower|park|village|beach|temple|street|mall|university|line|card)';
const KNOWN_LABEL = new RegExp('\\b(?:' + registered + ')(?: ' + suffix + ')*(?![a-z0-9])', 'giu');
const FACILITY = new RegExp("(?<![\\p{Script=Latin}0-9])([\\p{Script=Latin}][\\p{Script=Latin}0-9'’-]*) (?:"
  + suffix + ')(?: ' + suffix + ')*(?![a-z0-9])', 'giu');
const stores = new Set(['GS25', 'CU']);
const PRODUCT = new RegExp('\\b(?:wi[-‐‑ ]?fi|t[-‐‑ ]?money|' + [...stores].join('|') + ')\\b', 'giu');
// 어느 가게든 된다는 설명 뒤의 선택 예시만 구분한다. 특정 매장이나 번호를 지정한 문장은 그대로 대조한다.
function withoutStoreExamples(text) {
  return text.replace(/\b(any (?:convenience )?(?:store|shop)) (?:like|such as) ([\w ]+)(?=[.!?]?$)/i, (phrase, category, examples) => {
    const choices = new Set(examples.split(/ or /i));
    return choices.size > 1 && [...choices].every(name => stores.has(name)) ? category : phrase;
  });
}
const COMMON = /^(?:a|i|am|pm|krw|usd|jpy|cny|rmb|eur|gbp|won|yen|cocotrip|cocotripkr|ok|k|english|korean|chinese|japanese|korea|seoul)$/i;

function knownGuest(text, names) {
  const lower = text.toLowerCase();
  return names.flatMap(name => flat(name).toLowerCase().split(/[\s,.]+/)).filter(part => part.length > 1 || /[가-힣\p{Script=Han}]/u.test(part))
    .some(part => (/^[a-z'’-]+$/.test(part) ? new RegExp('\\b' + part.replace(/[^a-z]/g, '.') + '\\b').test(lower) : lower.includes(part)));
}

function namesSomebody(text, names, uncertain) {
  // 이니셜과 성을 공원 이름으로 지워 버리기 전에 검사한다.
  if (/\b[A-Z]\.? +Park\b/u.test(text) || /\ba\.? park\b ?(?:이름|명의|の名前|名義|的名字|的姓名)/iu.test(text)) return true;
  if (knownGuest(text, names) || TITLED.test(text) || GREETING.test(text) || KO_CALLED.test(text) || ZH_NAME.test(text)) return true;
  if ([...text.matchAll(KO_NAME)].some(found => !ANYBODY.test(found[1]))) return true;
  if ([...text.matchAll(JA_NAME)].some(found => !JA_ANYBODY.test(found[1]))) return true;
  if (/(?:제|내) ?이름|(?:저는|저희는) ?[가-힣]{2,5}(?:입니다|예요|이에요)|我叫|我的名字|私の名前|と申します/u.test(text)) return true;
  if (!locations.has(text.trim()) && /^(?:[가-힣]{2,4}(?:입니다|라고 합니다|이라 해요)(?:[.!,。]|$)|(?!(?:물론|그럼|당연히|보통|아쉽게도|죄송하지만|다만|대신)(?:,|$))[가-힣]{2,4}(?<![요다죠까])(?:,|$)|\p{Script=Han}{2,5}$)/u.test(text.trim())) return true;
  const rest = text.replace(LINK, ' ').replace(/(?<=\d)\s*[ap]\.m\b\.?/giu, ' ').replace(KNOWN_LABEL, ' ').replace(FACILITY, (phrase, word) => {
    if (!PLAIN_WORDS.has(word.toLowerCase()) && !/^a$/i.test(word) && !/^t[-‐‑]money card$/iu.test(phrase)) uncertain.add(phrase);
    return ' ';
  }).replace(PRODUCT, ' ');
  if (/\b[A-Z][a-z]+ [A-Z][a-z]+\b|\b(?:I am|I'm|I’m|[Tt]his is|Thanks|Thank you)[, ]+\p{Lu}\p{Ll}+/u.test(rest)) return true;
  for (const match of rest.matchAll(/\p{Script=Latin}+(?:['’\-]\p{Script=Latin}+)*\d*/gu)) {
    const word = match[0];
    const lower = word.toLowerCase().replace(/['’]/g, '');
    if (COMMON.test(word) || (/\d/.test(rest[match.index - 1]) && /^(?:st|nd|rd|th)$/i.test(word))) continue;
    const capital = /^\p{Lu}/u.test(word) && !/(?:^|[.!?。！？])\s*$/u.test(rest.slice(0, match.index));
    if (capital || (!PLAIN_WORDS.has(lower) && !PLAIN_WORDS.has(lower.replace(/s$/, '')))) uncertain.add(word);
  }
  return false;
}

// ── 돈 ──
const DRIVER_MONEY = /(?:기사|가이드|운전).{0,12}(?:돈|비용|지급|급여|수당|임금|정산|월급|일당|얼마|팁)|(?:driver|guide|chauffeur).{0,15}(?:pay|wage|salary|income|earn|paid|tip|fee|rate|cost)|(?:運転手|ドライバー|ガイド|司机|司機|导游|導遊).{0,8}(?:給料|給与|報酬|工资|工資|薪水|费用|費用|賃金|小费|小費|チップ|报酬)|기사(?:님)?(?:께|한테|에게|의)? ?(?:드리는|주는|나가는|지급하는)? ?(?:돈|비용|수당|급여|일당|월급|인건비|단가|정산|몫)|마진|원가|수수료|커미션|이윤|남는 ?(?:돈|금액)|남기는|\bdriver(?:'s|s)? (?:pay|fee|wage|cost|rate|salary)|\bmargin\b|\bcommission\b|\bour cost\b|運転手(?:の)?(?:給料|報酬|費用)|手数料|利益率|司机(?:的)?(?:工资|费用|报酬)|佣金|利润/iu;
const OUR_SERVICE = /차[도와]|새벽|시트|운임|運賃|包租|加費|付加|加班|観光|观光|遊覽|游览|向导|嚮導|师傅|師傅|\b(?:minivans?|buses?|rental|parking|journey|outing|waiting|bus|transport(?:ation)?|taxis?|mileage|carseats?)\b|코코\s*트립|coco\s*trip|코코|기사|운전|가이드|차량|자동차|차(?:에|는|를|가|로|값|비|안|내|종|$|\s)|밴|승합|시간|심야|밤|야간|대기|기다|할증|추가금|좌석|카시트|자리|여행|일정|운행|이동|차비|\b(?:cars?|vans?|vehicles?|drivers?|chauffeurs?|guides?|hours?|hrs?|hourly|overnight|midnight|night\w*|wait\w*|surcharges?|seats?|trips?|rides?|journeys?|travel|itinerary|overtime|late|after.hours|child.?seat|booster)\b|ココトリップ|車|车|運転|司机|司機|ドライバー|ガイド|导游|導遊|時間|小时|小時|夜|晚|待|等候|加算|割増|加价|加價|加收|超时|超時|座|席|シート|旅|行程|ツアー|包车|包車|接送|送迎|観光|旅游|투어|차터|픽업|송영|대절|렌트|공연 ?밴|콘서트 ?밴|저희 ?(?:차|밴|요금|가격)|우리 ?(?:차|밴|요금|가격)|연장 ?(?:요금|비용)|시간당|추가 ?(?:요금|비용)|\btours?\b|\bcharters?\b|\bpick-?ups?\b|\btransfers?\b|\bour (?:van|price|rate)/iu;
const DISCOUNT = /할인|깎아|깎을|쿠폰|프로모션|특가|\d ?%|\bdiscount|\bcoupon|\bpromo|割引|値引|クーポン|折扣|优惠|優惠/iu;
const PROMISE = /무료|공짜|서비스로|그냥 ?드|덤으로|보장|약속|틀림없이|무조건|언제나 가능|(?<!\bfeel )\bfree\b(?! to\b)|\bguarantee|\bpromise|無料|保証|免费|免費|保证|保證/iu;

const found = (pattern, texts) => texts.some(text => pattern.test(text));
const PRICE = /얼마(?!나)|임금|월급|급여|일당|정산|돈|얼만|내야|드려야|報酬|報价|報價|报价|賃金|给多少|給多少|要付|工資|工资|薪水|薪资|薪資|給料|給与|支給|運賃|\b(?:money|salary|earn\w*|tipping|gratuity|gratuities|payable|payments?)\b|가격|요금|금액|비용|지불|지급|드리면|팁|할증|견적|유료|싸게|비싸|\b(?:how much|prices?|pricing|charges?|pay\w*|paid|fare|fees?|cost\w*|rates?|quote|tips?|wages?|salary|surcharges?)\b|料金|価格|いくら|代金|値段|支払|割増|費用|费用|收费|收費|多少錢|多少钱|价格|價格|价钱|價錢|付钱|付錢|小费|小費|チップ/iu;
const EXTERNAL_FEE = /입장(?:료|권|비)|관람(?:료|권)|티켓|(?:^|\s)표(?=$|[는가를도값이은을\s?!.,])|\b(?:admission|entry fees?|entrance fees?|tickets?)\b|入[場场館馆](?:料|券|費|费)|チケット|門票|门票|票价|票價/iu;
const TRANSPORT = /차(?:은|도|만|랑|와|는|를|가|로|[.!?])|데려|모셔|모시|태워|태우|가져|실어|싣고|바래다|마중|픽[ -]?업|드롭|(?:우리|저희) ?서비스|\b(?:tak(?:e|es|ing|en)|took|bring(?:s|ing)?|brought|driv(?:e|es|ing|en)|drove|pick(?:s|ed|ing)?[ -]?up|pick(?:s|ed|ing)? .{1,30} up|drop[ -]?off|our services?)\b|送|迎|連れ|乗せ|載せ|お連れ|ピックアップ|接|带|帶|开车|開車|服务|服務|サービス/iu;
const FREE = /무료|공짜|무상|(?<!\bfeel )\bfree\b|\b(?:complimentary|no charge)\b|無料|免费|免費/iu;
const moneyIn = texts => texts.some(hasMoney);
const PRICE_TERMS = /값|운임|포함|별도|추가|별매|\b(?:fares|tickets?|price[ -]?lists?|rate charts?|includ(?:e[ds]?|ing)|inclusion|extras?|additional)\b|切符|有料|込み|別途|追加|加算|价目表|價目表|票|付费|付費|包括|含|额外|額外|另付|另收|附加|加收/iu;
// 금액 없는 가격·요금표 안내는 사람이 확인할 수 있다. 금액의 출처를 입증하지는 않는다.
const PRICE_LABEL = /가격|요금|금액|비용|\b(?:prices?|pricing|fees?|costs?|rates?)\b|料金|価格|値段|費用|费用|收费|收費|价格|價格|价钱|價錢/giu;
const ROUTE = /왕복|편도|(?:에서|부터).+까지|까지 ?(?:가|오|이동|모시|갈)|(?:까지|에서)[의는]? ?(?:요금|운임|가격|비용|금액|견적|얼마|요?(?:[?!.]|$))|\b(?:from\b.+\bto|to\b.+\bfrom|(?:fare|ride|transfer|trip)s? to|to the|round[ -]?trips?|one[ -]?way|return fares?)\b|まで|到|往復|片道|往返|单程|單程/iu;
const OWN_PRICE = /(?:우리|저희|당사) ?(?:비용|금액|요금|가격)|\b(?:our|your) (?:fees?|charges?|costs?|prices?|rates?)\b|(?:当社|弊社|我们|我們|你们|你們)(?:の|的)?(?:料金|価格|价格|費用|费用|收费|收費)/iu;
// 충전 동사와 케이블 명칭만 제외한다. 같은 문장의 별도 요금 표현은 그대로 검사한다.
const DEVICE = '(?:(?:cell ?|mobile |smart|i)?phones?|batter(?:y|ies))';
const DEVICE_CHARGE = new RegExp([
  '\\bcharges? (?:(?:it )?(?:with|via|using) )?(?:(?:my|your|our|the|a|this) )?(?:' + DEVICE + '|cables?)\\b(?! (?:bill|account|deposit|rental)\\b)',
  '\\b(?:can|will|does) (?:my |your |our |the |this )?' + DEVICE + ' charge\\b',
  '\\b' + DEVICE + ' (?:can|will) charge\\b',
].join('|'), 'giu');
function priceWord(text) {
  return PRICE.test(text.replace(DEVICE_CHARGE, ' ').replace(/\bt[-‐‑ ]?money\b/giu, ' ').replace(/\bhow much (?=(?:luggage|baggage)\b)/giu, ' '));
}
const EXTRA_COUNT = /(?:가방|짐|수하물|캐리어|인원|사람|승객)[을를]? ?추가(?!금|비|료)|추가 ?(?:가방|짐|수하물|캐리어|인원|사람|승객)|\b(?:extra|additional) (?:bags?|luggage|baggage|suitcases?|people|persons?|passengers?|guests?)\b/giu;
const moneyTopic = texts => moneyIn(texts) || texts.some(priceWord) || found(EXTERNAL_FEE, texts) || texts.some(text => PRICE_TERMS.test(text.replace(EXTRA_COUNT, ' ')));
export function unsafePrice(texts) {
  if (found(DRIVER_MONEY, texts) || found(DISCOUNT, texts) || found(OWN_PRICE, texts) || texts.some(unclearMoney)) return true;
  const service = found(OUR_SERVICE, texts) || found(TRANSPORT, texts);
  // '픽업은요? / 무료예요'처럼 주어가 빠지면 앞 문장의 서비스를 가리킬 수 있다.
  // 별도 주어를 밝힌 약속(예: '물은 무료예요')은 그 문장 자체에 서비스가 있는지 본다.
  if (service && texts.some(text => FREE.test(text) && (OUR_SERVICE.test(text) || TRANSPORT.test(text)
    || !/^(?:[가-힣]+[은는이가] (?:무료|공짜)|(?!(?:it|this|that|they)\b)[a-z]+ (?:is|are) free\b|[\p{Script=Han}ァ-ヶ]+(?:は|是)(?:無料|免费|免費))/iu.test(text)))) return true;
  if ((service || found(ROUTE, texts)) && moneyTopic(texts)) return true;
  if (found(EXTERNAL_FEE, texts)) return false;
  return moneyIn(texts) || texts.some(text => priceWord(text.replace(PRICE_LABEL, ' ')))
    || (moneyTopic(texts) && found(/\d|충전|充電|充电|\b(?:cables?|charg\w*)\b/iu, texts));
}

/** 원문과 직접 쓴 글, 번역, 되짚은 뜻과 이미 저장된 글 모두 같은 기준으로 본다. */
export function checkInput(values, names = []) {
  const all = values.map(flat);
  const blocks = [];
  const block = (code, say) => blocks.push({ code, say });
  const uncertain = new Set();
  if (all.some(text => namesSomebody(text, names, uncertain))) block('NAME', '사람 이름을 빼 주세요.');
  const plain = all.map(withoutMoney);
  if (found(REACH, plain) || all.some(unsafeLink)) block('CONTACT', '연락처나 개인 주소를 빼 주세요.');
  if (found(BOOKING, plain) || found(LONG_NUMBER, plain)) block('BOOKING', '예약 번호나 항공편 번호를 빼 주세요.');
  if (found(DATE, plain.map(text => withoutMeasurements(text.replace(/\d{1,2}:\d{2}/g, ' '))))) block('DATE', '날짜를 빼 주세요. 언제 물어도 맞는 말만 배워요.');
  if (found(DRIVER_MONEY, all)) block('DRIVER_MONEY', '기사님과 가이드의 급여나 마진 이야기를 빼 주세요.');
  for (const topic of PROTECTED) if (all.some(text => topic.test(text))) block('TOPIC_' + topic.key.toUpperCase(), topic.say + '. 이 내용은 빼 주세요.');
  if (unsafePrice(all)) block('OUR_PRICE', '우리 요금이나 출처가 불분명한 금액은 빼 주세요.');
  const sentences = !blocks.length && uncertain.size
    ? [...new Set(all.flatMap(text => [...sentenceBreaks.segment(text)].map(part => part.segment.trim())))] : [];
  const ticks = blocks.length ? [] : [...uncertain].map(word => ({
    sentences: sentences.filter(sentence => sentence.includes(word)),
    code: 'NAME_CHECK', key: 'NAME_CHECK:' + word, say: `'${word}'는 사람 이름이 아니에요`,
  }));
  return { blocks, ticks };
}

export const inputBlocks = (values, names = []) => checkInput(values, names).blocks;

export function notForLearned(question, earlier = [], names = []) {
  return !question || question.length > 2000 || isOnTheDay(question) || soundsHurt(question, earlier)
    || [question, ...earlier].some(text => inputBlocks([text], names).length > 0)
    || unsafePrice([question, ...earlier].map(flat));
}

/**
 * @param {{ ask: string, askEn?: string, answer: { ko: string, en: string, ja: string, zh: string }, meaning?: { en: string, ja: string, zh: string } }} item
 * @param {{ names?: string[], originalQuestion?: string, said?: string, oneGuest?: boolean }} context said = 태윤 님이 손님께 쓴 답(가르칠 때만)
 * @returns {{ blocks: Array<{ code: string, say: string }>, ticks: Array<{ code: string, key?: string, say: string }> }}
 */
export function checkTaught({ ask, askEn, answer, meaning }, { names = [], originalQuestion = '', said = '', oneGuest = false } = {}) {
  const add = (list, code, say, when) => { if (when) list.push({ code, say }); };
  const question = flat(ask);
  const texts = TEACH_LANGUAGES.map(lang => flat(answer?.[lang]));
  const backTranslations = meaning ? ['en', 'ja', 'zh'].map(lang => flat(meaning[lang])) : [];
  const all = [question, flat(askEn), ...texts, ...backTranslations];
  const { blocks, ticks } = checkInput(all, names);
  // 초안에서 사라진 값 표현이나 원문과 초안에 나뉜 이동 요금도 놓치지 않는다.
  const pricing = [...all, flat(originalQuestion), flat(said)];
  if ((originalQuestion || said) && !blocks.length && unsafePrice(pricing)) {
    blocks.push({ code: 'OUR_PRICE', say: '우리 요금이나 출처가 불분명한 금액은 빼 주세요.' });
  }
  add(blocks, 'EMPTY', '빠진 글이 있어요. 다시 만들어 주세요', !question.trim() || texts.some(text => !text.trim()) || backTranslations.some(text => !text.trim()));
  add(blocks, 'LONG', '글이 너무 길어요. 짧게 줄여 주세요', question.length > MAX_ASK || flat(askEn).length > MAX_ASK || all.some(text => text.length > MAX_ANSWER));
  // 한국어 자체가 모호해도 다른 두 언어끼리 명백히 다르면 거절한다.
  const labels = ['한국어', '영어', '일본어', '중국어'];
  const answers = [...texts, ...backTranslations];
  if (said) answers.push(flat(said));
  const tokens = answers.map(text => numbersIn(withoutStoreExamples(text)));
  const askResult = askEn ? compareNumbers(numbersIn(question), numbersIn(flat(askEn))) : 'same';
  const results = [askResult];
  for (const [i, row] of tokens.entries()) {
    for (const other of tokens.slice(i + 1)) results.push(compareNumbers(row, other));
  }
  add(blocks, 'NUMBERS', '언어마다 시간, 금액, 숫자나 표기가 달라요. 번호와 단위, 오전·오후와 통화를 확인해 주세요.', results.includes('different'));
  if (!blocks.length && (results.includes('unclear') || tokens.some((row, i) => needsNumberCheck(row, answers[i])))) {
    const original = texts.map((text, index) => labels[index] + ' ‘' + text + '’');
    if (askResult === 'unclear') original.unshift('질문 ‘' + question + '’', '영어 질문 ‘' + askEn + '’');
    for (const [index, back] of backTranslations.entries()) {
      original.push(labels[index + 1] + ' 뜻 ‘' + back + '’');
    }
    if (said && compareNumbers(tokens[0], tokens.at(-1)) === 'unclear') original.push('직접 쓴 답 ‘' + said + '’');
    ticks.push({ code: 'NUMBER_CHECK', say: original.join(' / ') + ' — 숫자의 단위와 오전·오후가 모두 같아요' });
  }
  add(ticks, 'MONEY', '우리 요금 이야기가 아니고, 다른 곳의 값이 맞아요', !blocks.some(block => block.code === 'OUR_PRICE') && moneyTopic(pricing));
  add(ticks, 'PROMISE', '이 약속은 모든 손님께 드려도 돼요', !blocks.some(block => block.code === 'OUR_PRICE') && (found(PROMISE, all) || found(FREE, all)));
  add(ticks, 'ONE_GUEST', '한 손님만이 아니라 모든 손님께 맞는 답이에요', oneGuest === true);
  return { blocks, ticks };
}
