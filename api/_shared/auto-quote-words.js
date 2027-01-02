/**
 * 이 글을 한 마디도 빠짐없이 알아들었는가 (2027-01-02 두 번째 검수 뒤).
 *
 * 위험한 말을 하나씩 막으면 말을 조금만 바꿔도 새로 샌다. 그래서 거꾸로 본다: 확인한 값(날짜, 시각, 사람, 짐, 곳)을 표로 바꾸고,
 * 아래에 적힌 틀과 인사와 값 묻는 말을 지운다. 글자가 하나라도 남으면 모르는 말이다. 그 글은 저절로 나가지 않고 사람이 눌러 보낸다.
 * 모르는 말을 고치려고 여기에 말을 더할 때: 사람, 짐, 날, 시각, 곳, 차를 바꿀 수 있는 말(another, or, not, without, by, again, も, 再 …)은 넣지 않는다.
 */

/** 표. F=떠나는 곳 G=가는 곳 D=날짜 P=타는 시각 A=내리는 시각 X=비행기가 뜨는 시각 N=사람 B=짐 C=카시트 Y=투어 K=편명, 나이처럼 값과 상관없는 것 */
export const MARK = Object.freeze({ F: '\uE000', G: '\uE001', D: '\uE002', P: '\uE003', A: '\uE004', X: '\uE005', N: '\uE006', B: '\uE007', C: '\uE008', Y: '\uE009', K: '\uE00A' });
const form = (source, flags = 'gi') => new RegExp(source.replace(/«([A-Z])»/g, (_all, key) => MARK[key]).replace(/ /g, '[ \\n]*'), flags);
/** 영어는 낱말이 끊기는 자리를 지킨다. 글 안의 빈칸은 꼭 하나 넘게 있어야 한다. */
const en = (source) => new RegExp(`(?<![\\p{L}\\p{N}'])(?:${source.replace(/«([A-Z])»/g, (_all, key) => MARK[key]).replace(/ \??/g, (gap) => (gap === ' ' ? '[ \\n]+' : '[ \\n]*'))})(?![\\p{L}\\p{N}'])`, 'giu');

const HOTEL = '(?:hotel|airbnb|guest ?house|hostel|accommodation|apartment)';
const AT = `(?:(?:the|our|my) )?(?:${HOTEL} (?:in|at|near) )?`; // "our hotel in «G»"
const ABOUT = '(?:(?:at|around|about|approximately|is|time|from)(?: |:)? ?){0,3}';
const LABEL_END = '(?: ?[:=-] ?|\\s+(?:is |at |in |from )?)';

/** 방향이 맞는 자리에 있을 때만 지운다. */
const PLACES_EN = [
  `(?:from )?${AT}«F» to ${AT}«G»`, `(?:the )?«F» pick ?-?up to ${AT}«G»`, `from ${AT}«F»`, `(?:to|into) ${AT}«G»`, `(?:pick ?-?up|origin|departure|start(?:ing)?)(?: (?:point|place|location|address|from|at))?${LABEL_END}${AT}«F»`,
  `(?:drop ?-?off|destination)(?: (?:point|place|location|address|at))?${LABEL_END}${AT}«G»`, `(?:the )?«F» pick ?-?up`, `(?:the )?«G» drop ?-?off`, `pick (?:us|me) up (?:at|from|in) ${AT}«F»`, `drop (?:us|me) off (?:at|in) ${AT}«G»`,
];
const TIMES_EN = [
  `(?:(?:our|my|the|flight|«K») ){0,3}(?:arriv(?:e|es|ing|al)|land(?:s|ing)?)(?: (?:in|at) «F»)?(?: (?:on )?«D»)?,? ?${ABOUT}«A»`, `pick ?-?up(?: time)?(?: ?[:=-])? ?${ABOUT}«P»`, `pick (?:us|me) up (?:at|around|about) «P»`, `time ?[:=]? ?«P»`, `(?:at|around|about) «P»`, `«P»`,
  `(?:our|my|the) flight(?: «K»)? (?:departs|leaves|takes off|is) (?:at )?«X»`,
];
// 저절로 나가는 글은 이 말로만 되어 있다.
const TALK_EN = [
  '(?:(?:south )?korea|(?:we are |i am |travell?ing )?travell?ing|holiday|vacation) with (?:my|our) family',
  'dear (?:cocotrip(?: team)?|sir(?:s)?(?: (?:or|and|/) madam)?|team)', 'hello(?: there| cocotrip)?', 'hi(?: there| cocotrip)?', 'hey', 'good (?:morning|afternoon|evening|day)', 'greetings', '(?:i )?hope (?:you are|this (?:email )?finds you) (?:doing )?well',
  '(?:many )?thanks(?: a lot| so much| in advance)?', 'thank you(?: very much| so much| in advance)?', '(?:best|kind|warm) (?:regards|wishes)', 'regards', 'sincerely', 'cheers', 'looking forward to (?:hearing from you|your (?:reply|response|quote))',
  'how much (?:is|are|does|do|would|will)(?: (?:it|this|that|the))?(?: (?:cost|be))?', 'how much(?: for)?', "what(?:'s| is| would be| will be) (?:the |your )?(?:total )?(?:price|cost|rate|fare)", '(?:could|can|would) you (?:please |kindly )?(?:let (?:me|us) know|tell (?:me|us)|give (?:me|us)|send (?:me|us)|quote(?: me| us)?|provide|confirm|share)',
  'quote only', '(?:a |the |your |firm |total |final |estimated )*(?:price|quote|quotation|cost|rate|fare|estimate)s?(?: (?:request|inquiry|enquiry))?(?: (?:of|for))?(?! (?:me|us)\\b)',
  '(?:please |kindly )?(?:let (?:me|us) know|tell (?:me|us)|give (?:me|us)|send (?:me|us)|quote(?: me| us)?|provide|confirm|advise)', "(?:i|we)(?: would|'d) (?:like|love)(?: to (?:know|get|have|book|reserve|arrange|request|ask(?: for| about)?|hire))?", "(?:i|we)(?: am| are|'m|'re) (?:looking for|interested in|planning(?: to (?:book|visit|take))?|inquiring about|travell?ing|visiting|coming)",
  '(?:i|we) (?:need|want|have|require)(?: to (?:book|get|know|take))?', '(?:we|there) (?:are|will be)', '(?:is|are) there', 'visiting', 'travell?ing to', 'coming to', '(?:south )?korea', '(?:on|for) (?:our|my) (?:trip|holiday|vacation)', 'for (?:my|our) family', 'a family', 'family trip',
  'do not book(?: yet)?', 'in (?:krw|usd|won)', '(?:in )?total', '(?:request|inquiry|enquiry|question)(?: (?:about|for))?',
  '(?:private |charter(?:ed)? |airport |one ?-?way |chauffeured )*(?:van|car|vehicle|transfer|transport|transportation|ride|pick ?-?up service|shuttle service|hire|service)(?: with (?:a |the |an english-speaking )?driver)?', 'with (?:a )?driver', 'vehicle ?: ?', '(?:a )?staria(?: «K»)?(?: (?:or similar|is fine|is ok(?:ay)?))?',
  '(?:our |my |the )?flight(?: (?:number|no\\.?|info(?:rmation)?|is))?(?: ?[:#])? ?«K»', '(?:date|people|passengers?|guests?|pax|persons?|luggage|bags|baggage|suitcases|pick ?-?up time|flight)(?: ?[:=])', '(?:passengers|guests|people)',
  'exact (?:hotel )?address (?:is )?to be confirmed', "(?:my |full )?name(?: is)? ?:? ?\\[name\\]", '(?:my |our )?(?:phone|mobile|whatsapp|wechat|line|kakao ?talk|kakao|telegram|instagram|email|e-mail|contact|tel)(?: (?:number|no\\.?|id|is))*(?: ?[:=])? ?\\[(?:phone|contact|email)\\]', '\\[(?:name|phone|contact|email)\\]',
  'price of a private tour or a private car',
];
const GLUE_EN = ['a|an|the|and|is|are|am|be|we|i|us|me|our|my|you|your|it|this|that|for|of|in|on|at|with|please|just|so|quick|private'];
/** 값 말고 물은 것. AI 도 그렇게 읽었을 때만 지운다(견적 글이 그 답을 싣는다). */
const ASKS = {
  included: ["what(?:'s| is) included", "(?:is|are) (?:tolls?|fuel|parking|taxe?s?|gas)(?:,? (?:and |or )?(?:tolls?|fuel|parking|taxe?s?|gas))* included"], payment: ['(?:payment|payment terms)', 'how (?:do|can|should) (?:we|i) pay'], cancel_terms: ['(?:payment and )?cancell?ation (?:terms|policy)'],
  drive_time: ['(?:drive|driving|travel) time', 'how long (?:does it take|is the (?:drive|ride|trip))'], vehicle: ['(?:what|which) (?:car|vehicle|van)(?: (?:is it|will it be|do you use))?'],
};

const PLACES_JA = ['«F»(?:の?ホテル)?(?:から|発|より|を出発(?:し|して)?)', '(?:から)?«G»(?:の?ホテル)?(?:まで|へ|行き)', '«F»(?:→|->)«G»', '(?:お?迎え|出発|乗車|ピックアップ)(?:場所|地)? [:：]?«F»', '(?:目的地|行き先|到着地|降車(?:場所|地)?) [:：]?«G»', '«F»(?:で|に)?お?迎え', '«F»(?:に)?(?=«A»)'];
const TIMES_JA = ['(?:便名?|フライト)?(?:は|が)? «K»?(?:は|が|で)? «A»(?:に|頃|ごろ)*(?:到着|着|着陸)(?:予定|便|し|します|する)*', '(?:到着時[刻間]|フライト到着)(?:は)? [:：]?«A»', '(?:お?迎え|出発|ピックアップ)(?:時[刻間])?(?:は)? [:：]?«P»', '«P»(?:に|頃|ごろ)*(?:お?迎え|出発|ピックアップ)?'];
const TALK_JA = ['こんにちは|こんばんは|おはようございます|はじめまして|初めまして|お世話になっ?(?:ております|ています|ります)|(?:どうぞ)?(?:よろしく|宜しく)お願い(?:いた|致)?します|お願い(?:いた|致)?します|お願いできますか|の?お願い(?!し|い|致|で|申)|ありがとうございます|有難うございます|すみません',
  '(?:お?見積もり?|お?見積り?|料金|値段|お値段|価格|費用|金額)(?:の件|について)?', '(?:を|も)?(?:教えて|おしえて)(?:ください|下さい|いただけますか|頂けますか|いただけますでしょうか|ほしいです)', 'を?知りたいです|(?:は|が)?(?:お)?いくら(?:です|でしょう|になります)?か?|を?予約したい(?:です)?|を?(?:希望|お願い)(?:です|します)|を?利用したい(?:です)?|を?探しています',
  '(?:専用|貸切|チャーター|送迎|空港|ドライバー付きの?)*(?:車|送迎|タクシーではなく専用車)', '片道|韓国旅行|韓国|家族旅行|家族|旅行', '(?:日付|日時|日程|利用日|人数|荷物|スーツケース|便名|フライト) ?[:：は]?', '(?:お)?(?:名前|電話|メール|連絡先) ?[:：は]? ?\\[(?:name|phone|contact|email)\\]|\\[(?:name|phone|contact|email)\\]', '合計|全員で?|私たち|私達', '大人|名様?|個|つ|件'];
const GLUE_JA = ['です|ます|で|に|を|は|が|の|と'];

const PLACES_ZH = ['(?:从|從|由|自)«F»(?:的?酒店)?(?:出发|出發)?', '(?:到|去|至|前往|送到|送至)«G»(?:的?酒店|的?民宿)?', '«F»(?:到|去|至|->|→)«G»', '(?:上车|上車|出发|出發|起点|接车|接機|接机)(?:地点|地點|地)? [:：]?«F»', '(?:下车|下車|到达|到達|目的)(?:地点|地點|地)? [:：]?«G»', '«F»(?:接机|接機|接车|接車)', '在«F»(?:接机|接機|上车|上車)'];
const TIMES_ZH = ['(?:航班|飞机|飛機)?(?:号|號)? [:：]?«K»?,? ?«A»(?:左右)?(?:到达|到達|抵达|抵達|落地|降落|到)', '(?:到达|到達|抵达|落地)(?:时间|時間)? [:：]?«A»', '(?:上车|上車|出发|出發|接车|接車|接机|接機)(?:时间|時間)? [:：]?«P»', '«P»(?:出发|出發|接|上车|上車)?'];
const TALK_ZH = ['您好|你好|早上好|下午好|晚上好|请问|請問|谢谢您?|謝謝您?|麻烦(?:您|你)?了?|麻煩(?:您|你)?了?|感谢|感謝|期待(?:您的)?回复', '(?:一共|总共|總共)?(?:是|要|需要)?多少(?:钱|錢)|(?:怎么|怎麼)收(?:费|費)|(?:价格|價格|费用|費用|价钱|價錢|报价|報價)(?:是多少)?', '(?:请|請)?(?:告诉|告訴|发|發|给|給)(?:我们?|我們)|(?:咨询|諮詢|询问|詢問|了解)(?:一下)?', '(?:想|想要|需要|要|打算)(?:预订|預訂|预约|預約|订|訂|包|租)?', '(?:一辆|一輛)?(?:专车|專車|包车|包車|商务车|商務車|车|車)|接送|司机|司機|单程|單程|服务|服務', '韩国|韓國|旅行|旅游|旅遊|一家人|家人', '(?:日期|时间|時間|人数|人數|行李|航班) ?[:：]?', '(?:姓名|电话|電話|微信|邮箱|郵箱|联系方式|聯繫方式) ?[:：]? ?\\[(?:name|phone|contact|email)\\]|\\[(?:name|phone|contact|email)\\]', '一共|总共|總共|共', '大人|成人|个|個|件|位'];
const GLUE_ZH = ['我们|我們|我|有|是|在|的|和|请|請|您|你'];

/** 카시트. 부탁한 글과 필요 없다는 글은 서로 다른 틀이라, 반대로 읽으면 남는다. */
const SEAT_YES = [en('(?:and |with |need |want |like |plus )?(?:a |one |1 )?«C»(?: for (?:the |our |a )?«K»)?'), form('«C»(?:を|が|も)?(?:1|一)?(?:台|つ|個)?(?:必要です|お願いします|希望です)?'), form('(?:需要|要)?(?:1|一)?(?:个|個)?«C»')];
const SEAT_NO = [en("(?:(?:we |i )?(?:do not|don't|will not|won't) (?:need|require|want) (?:a |any )?|no |no need for (?:a |any )?|without (?:a |any )?)«C»(?: (?:is |are )?(?:needed|required|necessary))?|«C»(?: (?:is|are))? not (?:needed|required|necessary)|«C» ?: ?(?:no|none|not needed)"), form('«C»(?:は)?(?:不要|要りません|いりません|必要ありません|必要ないです)(?:です)?'), form('(?:不需要|不用|不要)«C»')];

/** 손님이 사는 곳. 떠나는 곳과 헷갈리지 않는 나라와 도시만. */
TALK_EN.push('from (?:the )?(?:singapore|malaysia|usa|us|united states|america|canada|australia|new zealand|uk|united kingdom|england|ireland|germany|france|netherlands|philippines|indonesia|thailand|vietnam|india|hong kong|taiwan|japan|china|israel|uae|dubai|south africa|brazil|mexico)');

const words = (list, build) => list.map((source) => build(source));
const SETS = [
  [PLACES_EN, en], [TIMES_EN, en], [PLACES_JA, form], [TIMES_JA, form], [PLACES_ZH, form], [TIMES_ZH, form],
].flatMap(([list, build]) => words(list, build));
const ARROW = form('«F» ?(?:→|->|=>|➡|➔|⇒) ?«G»');
const TALK = { en: [...words(TALK_EN, en)], ja: words(TALK_JA.map((item) => `(?:${item})`), form), zh: words(TALK_ZH.map((item) => `(?:${item})`), form) };
const GLUE = { en: words(GLUE_EN, en), ja: words(GLUE_JA.map((item) => `(?:${item})`), form), zh: words(GLUE_ZH.map((item) => `(?:${item})`), form) };
/** 크기는 짐에 붙은 것만. "a large van" 은 다른 차다. */
const SIZE = '(?:large|big|medium|small|checked|check-?in|carry-?on|cabin|hand|medium-sized|standard|regular|size|sized)';
const BAGS = en(`(?:${SIZE} )*«B»(?: ?[(]?${SIZE}[)]?)*`);
const BARE = form('«D»|«N»|«B»|«Y»|«K»');
const HOTEL_LATER = { G: [en(`to (?:the|our|my) ${HOTEL}`), en(`(?:our|my|the) ${HOTEL} is (?:in|at|near)? ?«G»`)], F: [en(`from (?:the|our|my) ${HOTEL}`), en(`(?:our|my|the) ${HOTEL} is (?:in|at|near)? ?«F»`)] };
const TOUR_ONLY = [en(`(?:our|my|the) ${HOTEL}(?: is)? (?:in|at|near)? ?«F»`), en(`(?:we are |we're |i am |i'm )?staying (?:in|at|near) ${AT}«F»`), en('(?:private |day |full ?-?day )*tour'), form('«F»(?:の?ホテル)?(?:に泊まります|に宿泊します)'), form('(?:住在|酒店在)«F»')];
const AIRPORT_PICKUP = [en('airport (?:pick ?-?up|arrival)'), form('空港(?:へ|まで)?(?:の)?お?迎え'), form('接机|接機')];
const AIRPORT_DROP = [en('airport (?:drop ?-?off|departure)'), form('送机|送機')];
const NO_DATE = [en('(?:in )?next (?:month|week)')];
const WITH_FAMILY = [form('«N»[.]?,? (?:and|with|plus|\\+|&) (?:my|our|the|a)? family', 'i'), form('«N»(?:と|和|跟|及|與|与)(?:我的|私の)?(?:家族|家人|一家人)', 'i')];
/** "a van and a car" 는 차가 두 대다. */
const TWO_CARS = [/\b(?:van|car|vehicle|staria)\b[^.!?\n\uE000-\uE00A]{0,12}(?:\band\b|&|\+|,|\bplus\b)[^.!?\n\uE000-\uE00A]{0,16}\b(?:van|car|vehicle|staria)\b/i, /[车車][^。，,\n\uE000-\uE00A]{0,3}(?:和|与|與|と|、|\+)[^。，,\n\uE000-\uE00A]{0,8}[车車]/];
/** 글자, 숫자, 그림, 값을 바꿀 수 있는 부호. */
const LEFT = /[\p{L}\p{N}\uE000-\uE00A~≈±<>%×*#^=$€£¥₩]|(?![😊🙂😀😄🙏👋❤])\p{Extended_Pictographic}/u;

/**
 * @param {string} marked 확인한 값을 MARK 로 바꾼 글
 * @param {{ language: 'en'|'ja'|'zh', tour: boolean, asks: string[], seats: number, fromAirport: boolean, toAirport: boolean, hasDate: boolean, names: string[] }} known
 * @returns {string} 알아듣지 못하고 남은 말. 빈 글이면 다 알아들었다
 */
export function unknownWords(marked, { language, tour = false, asks = [], seats = 0, fromAirport = false, toAirport = false, hasDate = true, names = [] }) {
  if (!TALK[language]) return marked.trim();
  let left = ` ${marked.replace(/^[ \t]*[*•·-][ \t]+/gm, '')} `;
  if (language !== 'en') left = left.replace(/[ \t]+/g, '').replace(/\n/g, ' \n');
  const cut = (forms) => { for (const one of forms) left = left.replace(one, ' ; '); }; // 지운 자리의 앞뒤가 새 말로 이어지지 않게
  // "4 people and my family" 는 네 명이 아닐 수 있다.
  if (WITH_FAMILY.some((one) => one.test(left))) return 'family';
  if (TWO_CARS.some((one) => one.test(left))) return 'two cars';
  for (const side of ['G', 'F']) if (HOTEL_LATER[side].every((one) => { one.lastIndex = 0; return one.test(left); })) cut(HOTEL_LATER[side]);
  cut([ARROW, BAGS, ...(seats > 0 ? SEAT_YES : SEAT_NO), ...(tour ? TOUR_ONLY : []), ...SETS, ...(fromAirport ? AIRPORT_PICKUP : []), ...(toAirport ? AIRPORT_DROP : []), ...(hasDate ? [] : NO_DATE)]);
  for (const topic of asks) cut((ASKS[topic] || []).map(en));
  // 이름은 보낸 사람의 것과 같을 때만.
  const own = names.flatMap((name) => name.split(/\s+/)).filter((part) => /^\p{L}[\p{L}'-]+$/u.test(part));
  if (own.length) { const part = `(?:${own.join('|')})`; cut([en(`(?:my name is |this is |i am |i'm |name ?: ?)?${part}(?: ${part}){0,3}`)]); }
  cut(TALK[language]);
  if (language !== 'en') cut(TALK.en.slice(0, 2)); // 인사말만 영어인 글
  cut([BARE]);
  cut(GLUE[language]);
  const rest = left.replace(/ ; /g, ' ').replace(/\s+/g, ' ').trim();
  return LEFT.test(rest) ? rest : '';
}
