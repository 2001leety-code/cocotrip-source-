/**
 * 이 글을 한 마디도 빠짐없이 알아들었는가 (2027-01-02 두 번째 검수 뒤).
 *
 * 위험한 말을 하나씩 막으면 말을 조금만 바꿔도 새로 샌다. 그래서 거꾸로 본다: 확인한 값(날짜, 시각, 사람, 짐, 곳)을 표로 바꾸고,
 * 그 표가 아는 틀 안에 있을 때만("from «F» to «G»", "«A»에 내리는 비행기") 틀째로 지운다. 인사와 값 묻는 말도 지운다.
 * 글자나 표가 하나라도 남으면 모르는 말이다. 그 글은 저절로 나가지 않고 사람이 눌러 보낸다.
 *
 * 여기에 말을 더할 때
 *   - 사람, 짐, 날, 시각, 곳, 차를 바꿀 수 있는 말(another, or, not, by, again, and me, も, 再 …)은 넣지 않는다.
 *   - 차나 탈것을 부르는 말은 세어 본다(carsIn). 두 번 나오면 두 대이거나 두 번 타는 것일 수 있다.
 *   - 가족, 일행, 짐을 숫자 없이 부르는 말은 숫자에 들어 있는지 모르니 넣지 않는다.
 */

/** 표. F=떠나는 곳 G=가는 곳 D=날짜 P=타는 시각 A=내리는 시각 X=비행기가 뜨는 시각 N=사람 B=짐 C=카시트 Y=투어 K=편명 J=나이, 가방 크기 S=9인승 */
export const MARK = Object.freeze({ F: '\uE000', G: '\uE001', D: '\uE002', P: '\uE003', A: '\uE004', X: '\uE005', N: '\uE006', B: '\uE007', C: '\uE008', Y: '\uE009', K: '\uE00A', J: '\uE00B', S: '\uE00C' });
const marks = (source) => source.replace(/«([A-Z])»/g, (_all, key) => MARK[key]);
/** 일본어와 중국어: 글에서 빈칸을 먼저 없앤다. */
const cjk = (source) => new RegExp(`(?:${marks(source)})`, 'gu');
/** 영어: 낱말이 끊기는 자리를 지킨다. " " 는 빈칸 하나 넘게, " ?" 는 있어도 없어도. 줄은 넘어가지 않는다("\n" 은 표의 이름과 값 사이에만). */
const en = (source) => new RegExp(`(?<![\\p{L}\\p{N}'])(?:${marks(source).replace(/ \??/g, (gap) => (gap === ' ' ? '[ ]+' : '[ ]*'))})(?![\\p{L}\\p{N}'])`, 'giu');
const list = (items, build) => items.map(build);

const LODGING = '(?:hotel|airbnb|guest ?house|hostel|accommodation|apartment)';
const AT = `(?:(?:the|our|my|a) )?(?:${LODGING} (?:in|at) )?`; // "our hotel in «G»"
const TO_LABEL = ' ?[:=\n] ?'; // "Pickup: «F»", "Pickup\n«F»"
const ABOUT = '(?:(?:at|around|about|approximately) )?';
const SIZE = '(?:large|big|medium|small|checked|check-?in|carry-?on|cabin|hand|medium-sized)';

/** 곳: 방향이 맞는 자리에 있을 때만. */
const PLACES_EN = [
  '«F» ?(?:→|->|=>|➡|➔|⇒) ?«G»',
  `(?:from )?${AT}«F» to ${AT}«G»`, `(?:the )?«F» pick ?-?up to ${AT}«G»`, `(?:pick ?-?up|origin|from|departure|start)(?: (?:point|place|location|address|from))?${TO_LABEL}${AT}«F»`, `(?:drop ?-?off|destination|to)(?: (?:point|place|location|address))?${TO_LABEL}${AT}«G»`,
  `pick (?:us|me) up (?:at|from|in) ${AT}«F»`, `(?:to be )?picked up (?:at|from|in) ${AT}«F»`, `pick ?-?up (?:at|from|in|is) ${AT}«F»`, `drop (?:us|me) off (?:at|in) ${AT}«G»`, `(?:the )?«F» pick ?-?up`, `(?:the )?«G» drop ?-?off`, `from ${AT}«F»`, `(?:to|into) ${AT}«G»`, `(?:and )?(?:take|bring|drive) (?:us|me) to ${AT}«G»`, `start(?:ing)? (?:at|from|in) ${AT}«F»`,
];
/** 시각: 타는 때는 타는 말이나 날짜 옆에 있을 때만, 내리는 때는 비행기나 떠나는 공항과 함께 있을 때만. */
const FLIGHT = '(?:(?:our|my|the) )?flight(?: «K»)?(?: from [a-z]+)?';
const LANDS = '(?:arriv(?:es|ing|al)|lands|landing)';
const TIMES_EN = [
  `(?:${FLIGHT}|«K»)(?: (?:is|will be))? ${LANDS}(?: (?:in|at) «F»)?(?: (?:on )?«D»,?)? ${ABOUT}«A»(?: (?:on )?«D»)?`, `(?:we are |we're )?(?:arriving|landing) (?:in|at) «F»,?(?: (?:on )?«D»,?)? ${ABOUT}«A»(?: (?:on )?«D»)?`, `we (?:arrive|land) (?:in|at) «F»,?(?: (?:on )?«D»,?)? ${ABOUT}«A»(?: (?:on )?«D»)?`,
  `we land ${ABOUT}«A»`, `flight (?:arrival|landing)(?: time)?${TO_LABEL}«A»`,
  `pick ?-?up(?: time)?(?: is)?(?:${TO_LABEL}| )${ABOUT}«P»`, `pick (?:us|me) up ${ABOUT}«P»`, `(?:on )?«D»,?(?: |${TO_LABEL})${ABOUT}«P»`, `(?:at )?«P»,? (?:on )?«D»`, `time${TO_LABEL}«P»`, `start(?:ing)? ${ABOUT}«P»`,
  `${FLIGHT} (?:departs|leaves|takes off) ${ABOUT}«X»`,
];
/** 사람: 앞에 다른 사람이 이어지지 않는 자리에서만. "me and 4 people" 의 앞은 여기 걸리지 않는다. */
const EDGE = '(?<=(?:^|[.,;:!?()\\n\\uE000-\\uE00C]) ?)';
const PARTY = '«N»(?: ?(?:and|\\+|&|,|[(]) ?«N»)*'; // "4 people (2 adults and 2 children)": 셈은 auto-quote-read.js 가 맞춘다
const PEOPLE_EN = [`(?:date|people|passengers?|guests?|pax|persons?|adults|travell?ers)${TO_LABEL}${PARTY}`, `(?:we are|we're|we have|there are|there will be|for) (?:a )?${PARTY}(?: (?:in total|total))?`, `${EDGE}(?:total )?${PARTY}(?: (?:in total|total))?`];
const BAGS_EN = [`(?:luggage|bags|baggage|suitcases)${TO_LABEL}«B»(?: ?(?:and|,|\\+|&) ?«B»)*`, `(?:(?:and|with|plus) )?(?:(?:we|i) (?:have|will have|bring) )?(?:total )?(?:${SIZE} )*«B»(?: ?[(]?${SIZE}[)]?)*(?: (?:in total|total(?! price)))?(?: bags?)?`];

const RIDE = '(?:van|car|vehicle|transfer|transport|transportation|ride|hire|pick ?-?up service)';
/** 탈것을 부르는 말 하나. "private car transfer with driver" 는 하나다. */
const CARS_EN = [`(?:a |the |an |your )?(?:(?:private|CHARTER|one ?-?way|chauffeured|quick|AIRPORT) )*(?:«S» )?${RIDE}(?: (?:transfer|hire|service|ride))?(?: with (?:a |the )?driver)?`, '(?:a |the )?staria(?: «S»)?', '(?:a |the )?«S»'];
/** 우리 차가 좋다는 말은 한 대를 더 부르는 말이 아니다. */
const OUR_CAR = ['vehicle ?: ?(?:a |the )?staria(?: «S»)?(?: or similar)?', '(?:a |the )?staria(?: «S»)? (?:or similar|is fine|is ok(?:ay)?)'];

const TALK_EN = [
  "and(?= (?:how|what|please|would|the (?:price|total)|our|we|i|i'm|i'd|we're|we'd|;))",
  'dear (?:cocotrip(?: team)?|sirs?(?: ?(?:or|and|/) ?madams?)?|madam|team)', 'hello(?: there| cocotrip)?', 'hi(?: there| cocotrip)?', 'hey', 'good (?:morning|afternoon|evening|day)', 'greetings', '(?:i )?hope (?:you are|this (?:email )?finds you) (?:doing )?well',
  '(?:many )?thanks(?: a lot| so much| in advance)?', 'thank you(?: very much| so much| in advance)?', '(?:best|kind|warm) (?:regards|wishes)', 'regards', 'sincerely', 'cheers', '(?:i |we )?(?:am |are )?look(?:ing)? forward to (?:hearing from you|your (?:reply|response|quote))',
  '(?:(?:i am|i\'m|we are|we\'re) )?(?:visiting|travell?ing to|coming to) (?:south )?korea(?: with (?:my|our) family)?(?: from (?:the )?(?:singapore|malaysia|usa|us|united states|america|canada|australia|new zealand|uk|united kingdom|england|ireland|germany|france|netherlands|philippines|indonesia|thailand|vietnam|india|hong kong|taiwan|japan|china|israel|uae|dubai|south africa|brazil|mexico))?', 'in (?:south )?korea',
  'how much (?:is|are|does|do|would|will)(?: (?:it|this|that|the))?(?: (?:cost|be))?(?: for)?', 'how much(?: for)?', 'quick question ?:?', 'do not book(?: yet)?', 'quote only', 'do you (?:have|offer)', 'is there', 'available', '(?:can|could|may) (?:i|we) (?:get|have)',
  "what(?:'s| is| would be| will be) (?:the |your )?(?:total )?(?:price|cost|rate|fare)(?: (?:of|for))?", '(?:could|can|would) you (?:please |kindly )?(?:let (?:me|us) know|tell (?:me|us)|give (?:me|us)|send (?:me|us)|quote(?: me| us)?|provide|share)(?: (?:the|your))?', '(?:could|can|would) you(?: please)?(?= (?:pick|drop) )',
  '(?:a |the |your |firm |total |final |estimated )*(?:price|quote|quotation|cost|rate|fare|estimate)(?: (?:request|inquiry|enquiry))?(?: (?:of|for))?(?! (?:me|us)\\b)', '(?:please |kindly |just )*(?:let (?:me|us) know|tell (?:me|us)|give (?:me|us)|send (?:me|us)|quote(?: me| us)?|provide|confirm|advise)',
  "(?:i|we)(?: would|'d) (?:like|love)(?: to (?:know|get|have|book|reserve|arrange|request|ask(?: for| about)?|hire))?", "(?:i|we)(?: am| are|'m|'re) (?:looking for|interested in|planning to (?:book|visit|take)|inquiring about)", '(?:and )?(?:(?:i|we) )?(?:need|want|require)(?: to (?:book|get|know|take))?',
  'in (?:krw|won)', 'in total(?= ?[?])', '(?:request|inquiry|enquiry|question)(?: (?:about|for))?', 'exact (?:hotel )?address (?:is )?to be confirmed', 'with (?:a )?driver',
  "(?:my |full )?name(?: is)? ?:? ?\\[name\\]", '(?:my |our )?(?:phone|mobile|whatsapp|wechat|line|kakao ?talk|kakao|telegram|instagram|email|e-mail|contact|tel)(?: (?:number|no\\.?|id|is))*(?: ?[:=])? ?\\[(?:phone|contact|email)\\]', '\\[(?:name|phone|contact|email)\\]',
  `(?:${FLIGHT}|flight (?:number|no\\.?|info(?:rmation)?))(?: is)?(?: ?[:#\\n])? ?«K»`, `(?:with |by )?${FLIGHT.replace('(?: «K»)?', ' «K»')}`, '(?:with |by )(?:flight )?«K»', '[(](?:flight )?«K»[)]', 'is it possible to (?:get|have|book|arrange)', 'what would (?:it|this|that) cost', `date${TO_LABEL}(?=«D»)`, '(?:on )?«D»', '[(]?(?:ages )?«J»[)]?', 'price of a private tour or a private car',
];
const GLUE_EN = ['a|an|the|is|are|am|be|we|i|it|this|that|for|of|in|on|at|please|just|you|your'];

const PLACES_JA = ['«F»(?:の?ホテル)?(?:から|より)(?=[^。]*«G»)', '«F»(?:の?ホテル)?(?:から|発|より|を出発(?:して|し)?)', '«G»(?:の?ホテル)?(?:まで|へ|行き)', '«F»(?:→|->)«G»', '(?:お?迎え|出発|乗車|ピックアップ)(?:場所|地)?[:：\\n]?«F»', '(?:目的地|行き先|到着地|降車(?:場所|地)?)[:：\\n]?«G»', '«F»(?:で|に|の)?お?迎え', '«G»(?:で|に)?降車'];
const TIMES_JA = ['(?:便名?|フライト|飛行機)(?:は|が)?[:：]?(?:«K»)?(?:は|が|で|、|,)*(?:«D»の?)?«A»(?:に|頃|ごろ)*(?:到着|着|着陸)(?:予定|便|し|します|する|です)*', '«K»(?:は|が|で)?«A»(?:に|頃|ごろ)*(?:到着|着|着陸)(?:予定|便|し|します|する|です)*', '«A»(?:に|頃|ごろ)*«F»(?:に)?(?:到着|着)(?:予定|し|します|する|です)*', 
  '(?:お?迎え|出発|ピックアップ)(?:時[刻間])?(?:は)?[:：\\n]?«P»', '«D»の?、?«P»(?:に|頃|ごろ)*(?:お?迎え|出発|ピックアップ)?', '«P»(?:に|頃|ごろ)*(?:ホテルを?)?(?:お?迎え|出発|ピックアップ)(?:したい(?:です)?|希望(?:です)?|します|です)?'];
const PEOPLE_JA = ['人数は?[:：]?(?:大人|合計)?«N»(?:です)?', '(?<=^|[。、,.!?:：;()（）\\n\\uE000-\\uE00B]|人数は|から|まで|家族|合計|全員で)(?:大人|家族|合計|全員で)?«N»(?:(?:と|、|,)?«N»)*(?:様|家族|で|です)*', '人数は?[:：]?(?=(?:大人)?«N»)'];
const BAGS_JA = ['(?:と|、)?(?:荷物|手荷物)?(?:は|が|[:：])?(?:大型|大|中|小)?«B»(?:個|つ|件)*(?:です|と(?=«B»|«C»))?'];
const CARS_JA = ['(?:スタリアの?)?(?:専用|CHARTER|送迎用?|AIRPORT|ドライバー付きの?|片道の?)*(?:車|送迎)', 'スタリア'];
const TALK_JA = ['こんにちは|こんばんは|おはようございます|はじめまして|初めまして|お世話になっ?(?:ております|ています|ります)|(?:どうぞ)?(?:よろしく|宜しく)お願い(?:いた|致)?します|(?:を)?お願い(?:(?:いた|致)?します|できますか|したい(?:のですが|です)?)|ありがとうございます|有難うございます|すみません',
  '(?:お?見積もり?|お?見積り?|料金|値段|お値段|価格|費用|金額)(?:の件|について|のお願い)?', '(?:を|も)?(?:教えて|おしえて)(?:ください|下さい|いただけますか|頂けますか|いただけますでしょうか|ほしいです)', 'を?知りたいです|(?:は|が)?(?:お)?いくら(?:です|でしょう|になります)?か?|を?予約したい(?:です)?|を?希望(?:です|します)|を?利用したい(?:です)?|を?探しています',
  '片道|(?:以下|下記)の通り(?:です)?|に?ついて|に?参加(?:したい|希望)(?:です)?', '[(（]«K»便?[)）]', '(?:日付|日時|日程|利用日)[:：は\\n]?(?=«D»)', '(?:便名|フライト|航空便)[:：は]?«K»(?:です)?', '(?:お)?(?:名前|電話|メール|連絡先)[:：は]?\\[(?:name|phone|contact|email)\\]|\\[(?:name|phone|contact|email)\\]', '«D»', '[(（]?«J»[)）]?'];
const GLUE_JA = ['です|ます|で|に|を|は|が|の'];

const PLACES_ZH = ['(?:从|從|由|自)?«F»(?:到|去|至|->|→)«G»', '(?:从|從|由|自)[:：]?«F»(?:的?酒店)?(?:出发|出發)?', '(?:到|去|至|前往|送到|送至|接送到)[:：]?«G»(?:的?酒店|的?民宿)?', '«F»(?:到|去|至|->|→)«G»', '(?:上车|上車|出发|出發|起点|接车|接機|接机)(?:地点|地點|地)?[:：\\n]?«F»', '(?:下车|下車|到达|到達|目的)(?:地点|地點|地)?[:：\\n]?«G»', '«F»(?:接机|接機|接车|接車|上车|上車)', '«G»(?:下车|下車)', '在«F»(?:接机|接機|上车|上車)'];
const TIMES_ZH = ['(?:(?:航班|飞机|飛機)(?:号|號)?[:：]?(?:«K»)?|«K»)[,，]?(?:«D»)?«A»(?:左右)?(?:到达|到達|抵达|抵達|落地|降落)', '(?:航班|飞机|飛機)(?:到达|到達|抵达|抵達|落地)(?:时间|時間)?[:：]?«A»', '«A»(?:左右)?(?:到达|到達|抵达|抵達|落地|降落)«F»', '(?:时间|時間)[:：]?«P»', '(?:上车|上車|出发|出發|接车|接車|接机|接機)(?:时间|時間)?[:：\\n]?«P»', '«D»[,，]?«P»(?:出发|出發|上车|上車)?', '«P»(?:(?:从|從)(?:酒店|民宿))?(?:出发|出發|上车|上車|接(?:我们|我們|我|机|機))'];
const PEOPLE_ZH = ['(?:人数|人數)[:：]?(?:大人|成人)?«N»(?:大人|成人)?', '(?<=^|[。、,，.!?？！:：;()（）\\n\\uE000-\\uE00C])(?:我们|我們)?(?:一共|总共|總共|共|有|是|一家)?(?:大人|成人)?«N»(?:大人|成人)?(?:(?:和|、|,|，)?«N»)*', '(?:人数|人數)[:：]?(?=(?:大人|成人)?«N»)'];
const BAGS_ZH = ['(?:和|有|带|帶|行李[:：]?)?«B»(?:和(?=«B»|«C»))?'];
const CARS_ZH = ['(?:一辆|一輛)?(?:的)?(?:AIRPORT)?(?:专车|專車|CHARTER|商务车|商務車|接送|车|車)(?:服务|服務)?'];
const TALK_ZH = ['您好|你好|早上好|下午好|晚上好|请问|請問|谢谢您?|謝謝您?|麻烦(?:您|你)?了?|麻煩(?:您|你)?了?|感谢|感謝|期待(?:您的)?回复', '(?:一共|总共|總共)?(?:是|要|需要)?多少(?:钱|錢)?|(?:怎么|怎麼)收(?:费|費)|(?:价格|價格|费用|費用|价钱|價錢|报价|報價)(?:是多少)?', '(?:请|請)?(?:告诉|告訴|发|發|给|給)(?:我们?|我們)|(?:咨询|諮詢|询问|詢問|了解)(?:一下)?', '(?:我们|我們|我)?(?:想要|想|需要|要|打算)(?:预订|預訂|预约|預約|订|訂|包|租)?', '单程|單程|(?:我们|我們)(?=[«D»«P»«A»想]|要(?!不))', '(?:日期|时间|時間)[:：]?(?=«D»)', '(?:航班|班机)(?:号|號)?[:：]?«K»', '(?:姓名|电话|電話|微信|邮箱|郵箱|联系方式|聯繫方式)[:：]?\\[(?:name|phone|contact|email)\\]|\\[(?:name|phone|contact|email)\\]', '«D»', '[(（]?«J»[)）]?'];
const GLUE_ZH = ['是|在|的|请|請|您|你'];

/** 값 말고 물은 것. AI 도 그렇게 읽었을 때만 지운다(견적 글이 그 답을 싣는다). */
const ASKS = {
  included: ["what(?:'s| is) included", "(?:is|are) (?:tolls?|fuel|parking|taxe?s?|gas)(?:,? (?:and |or )?(?:tolls?|fuel|parking|taxe?s?|gas))* included"], payment: ['(?:payment|payment terms)', 'how (?:do|can|should) (?:we|i) pay'], cancel_terms: ['(?:payment and )?cancell?ation (?:terms|policy)'],
  drive_time: ['(?:drive|driving|travel) time', 'how long (?:does it take|is the (?:drive|ride|trip))'], vehicle: ['(?:what|which) (?:car|vehicle|van)(?: (?:is it|will it be|do you use))?'],
};
/** 카시트. 부탁한 글과 필요 없다는 글은 서로 다른 틀이라, 반대로 읽으면 남는다. */
const SEAT_YES = [en('(?:(?:and|with|plus) )?(?:(?:we|i) (?:need|want|would like) )?(?:a |one |1 )?«C»(?: for (?:the |our |a )?«J»)?'), cjk('(?:と|、)?«C»(?:を|が)?(?:1|一)?(?:台|つ|個)?(?:必要です|お願いします|希望です)?'), cjk('(?:需要|要|和)?(?:1|一)?(?:个|個)?«C»')];
const SEAT_NO = [en("(?:(?:we |i )?(?:do not|don't|will not|won't) (?:need|require|want) (?:a |any )?|no need for (?:a |any )?|no |without (?:a |any )?)«C»(?: (?:is |are )?(?:needed|required|necessary))?|«C»(?: (?:is|are))? not (?:needed|required|necessary)|«C» ?: ?(?:no|none|not needed)"), cjk('«C»(?:は)?(?:不要|要りません|いりません|必要ありません|必要ないです)(?:です)?'), cjk('(?:不需要|不用|不要)«C»')];

const TONGUES = {
  en: { build: en, frames: [...TIMES_EN, ...PLACES_EN, ...PEOPLE_EN, ...BAGS_EN], cars: CARS_EN, talk: TALK_EN, glue: GLUE_EN, pickup: 'airport (?:pick ?-?up|arrival)', drop: 'airport drop ?-?off', airport: 'airport', charter: 'charter(?:ed)?' },
  ja: { build: cjk, frames: [...TIMES_JA, ...PLACES_JA, ...PEOPLE_JA, ...BAGS_JA], cars: CARS_JA, talk: TALK_JA, glue: GLUE_JA, pickup: '空港お?迎え', drop: '空港(?:へ|まで)?(?:の)?お?送り', airport: '空港', charter: '貸切|チャーター' },
  zh: { build: cjk, frames: [...TIMES_ZH, ...PLACES_ZH, ...PEOPLE_ZH, ...BAGS_ZH], cars: CARS_ZH, talk: TALK_ZH, glue: GLUE_ZH, pickup: '(?:接机|接機)(?:服务|服務)?', drop: '(?:送机|送機)(?:服务|服務)?', airport: '(?:机场|機場)', charter: '包车|包車' },
};
for (const tongue of Object.values(TONGUES)) {
  const { build } = tongue;
  // 공항이라는 말은 이 길이 공항 길일 때만 차에 붙는다. 전세(包车)는 하루 쓰는 차일 수도 있어 공항 길에서만 안다.
  tongue.carsAt = list(tongue.cars.map((item) => item.replace('AIRPORT', tongue.airport).replace('CHARTER', tongue.charter)), build);
  tongue.carsNo = list(tongue.cars.map((item) => item.replace('|AIRPORT', '').replace('(?:AIRPORT)?', '').replace('|CHARTER', '')), build);
  for (const key of ['frames', 'talk', 'glue', 'pickup', 'drop']) tongue[key] = list([tongue[key]].flat(), build);
}
const OURS = list(OUR_CAR, en);
/** "우리 가족 여행". 공항 길이나 투어일 때만: 관광지에 가는 여행이면 하루 쓰고 돌아오는 차일 수 있다. */
const TRIP = [en('(?:for )?(?:our|my) (?:korea |family )?(?:trip|holiday|vacation)(?: (?:to|in) (?:south )?korea)?'), en("(?:(?:i am|i'm|we are|we're) )?(?:a )?family trip"), cjk('韓国旅行|家族旅行|(?:去|来|來)?(?:韩国|韓國)(?:旅行|旅游|旅遊)')];
/** 무엇이 도착하는지 말이 없는 도착 시각. 편명이나 비행기를 적은 글에서만 비행기의 시각이다. 없으면 가는 곳에 닿을 때일 수 있다. */
const BARE_ARRIVAL = [en(`(?:arrival|landing|arriving)(?: time)?(?:${TO_LABEL}| (?:at )?)«A»(?:,? ?[(]?«K»[)]?)?`), en('«A» (?:arrival|landing)'), cjk('到着(?:時[刻間])?(?:は|[:：\\n])?«A»(?:です)?|[(（]?«A»(?:に|頃|ごろ)*(?:到着|着)(?:予定|です)*[)）]?|«A»(?:左右)?(?:到达|到達|抵达|抵達|落地|降落|到(?!«G»))')];
/** 떠나는 공항에 내린다는 말. 떠나는 곳이 공항일 때만. */
const LANDS_AT = [cjk('«F»(?:に|へ)?(?:«A»(?:に|頃|ごろ)*)?(?:到着|着)(?:予定|し|します|する|です)*'), cjk('(?:抵达|抵達|到达|到達)«F»'), cjk('«A»的?(?:航班|飞机|飛機)?(?:到达|到達|抵达|抵達|落地|降落)'), en(`(?:we|i) (?:arrive|land) ${ABOUT}«A»`), en(`(?:and )?(?:(?:we|i) )?(?:are |am |will be |'re |'m )?stay(?:ing)? (?:in|at) ${AT}«G»`)];
const FLIES = new RegExp(`${MARK.K}|\\bland(?:s|ing)?\\b|\\bflight\\b|フライト|飛行機|便名|航班|飞机|飛機`, 'i');
const TOUR = [en(`(?:we are |we're |i am |i'm )?staying (?:in|at) ${AT}«F»`), en(`(?:our|my|the) ${LODGING} is (?:in|at) «F»`), en('(?:full ?-?day |private )*tour (?:inquiry|enquiry|request|price|quote)'), en('(?:(?:for|about) )?(?:the |a |your |our )?(?:private )?«Y»(?: (?:inquiry|enquiry|request|price|quote))?'), cjk('«F»の?ホテルに(?:泊まります|宿泊します)|(?:我们|我們|我)?(?:住在|酒店在)«F»(?:的?(?:酒店|民宿))?|«Y»'), en(`(?:and )?(?:(?:we|i) )?(?:will be |will )?stay(?:ing)? (?:in|at) ${AT}«F»`)];
const HOTEL_LATER = { G: [en(`to (?:the|our|my) ${LODGING}`), en(`(?:our|my|the) ${LODGING} is (?:in|at) «G»`)], F: [en(`from (?:the|our|my) ${LODGING}`), en(`(?:our|my|the) ${LODGING} is (?:in|at) «F»`)] };
const NO_DATE = [en('(?:in )?next (?:month|week)'), en('a family')];
/** "a hotel near the airport" 는 공항이 아니다. */
const LODGED = (mark) => new RegExp(`${LODGING}(?: is)? (?:in|at|near|by|close to) (?:the )?${MARK[mark]}|${MARK[mark]}(?:の|の近くの|附近的?|的)?(?:ホテル|酒店|宾馆|賓館|民宿)`, 'i');
/** "4 people+", "January 20 (?)", "Time: 10:00?" */
const SPLIT = /[\uE006\uE007][ ]*\+(?![ ]*[\uE006\uE007])|[(（][ ]*[?？][ ]*[)）]|[:=：][ ]*[\uE000-\uE00C][ ]*[?？]|[\uE008][ ]*[?？]|-[ ]*[?？]/;
/** "4 people/van", "4 people a car": 차마다 몇 명이라는 말일 수 있다. */
const PER_CAR = new RegExp(`[\\uE006\\uE007] ?(?:/|per|each|a|an)(?: |/)?${RIDE}`, 'i');
/** 카시트가 있는지만 물은 것은 부탁한 것이 아닐 수 있다. */
const SEAT_ASKED = new RegExp(`(?:\\b(?:is|are)(?: there)?|do you (?:have|offer|provide))(?: an?| any)? ?${MARK.C}|${MARK.C} ?(?:is |are )?available`, 'i');
/** 글자, 숫자, 그림, 표, 값을 바꿀 수 있는 부호. */
const LEFT = /[\p{L}\p{N}\uE000-\uE00C~≈±<>%×*#^=$€£¥₩←→↔⇄⇆⇋⇔]|(?![😊🙂😀😄🙏👋❤])\p{Extended_Pictographic}/u;

const hit = (one, text) => { one.lastIndex = 0; return one.test(text); };
/**
 * @param {string} marked 확인한 값을 MARK 로 바꾼 글
 * @param {{ language: 'en'|'ja'|'zh', tour: boolean, asks: string[], seats: number, fromAirport: boolean, toAirport: boolean, hasDate: boolean, names: string[] }} known
 * @returns {string} 알아듣지 못하고 남은 말. 빈 글이면 다 알아들었다
 */
export function unknownWords(marked, { language, tour = false, asks = [], seats = 0, fromAirport = false, toAirport = false, hasDate = true, names = [] }) {
  const tongue = TONGUES[language];
  if (!tongue) return marked.trim();
  let left = marked.replace(/^[ \t]*[*•·-][ \t]+/gm, '').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  // 영어 글에 섞인 CJK 나 그 반대는 남는다. 빈칸은 영어에만 뜻이 있다.
  if (language !== 'en') left = left.replace(/ /g, '');
  if (SPLIT.test(left)) return left.match(SPLIT)[0];
  if (toAirport && /\uE001(?:,? ?(?:at |around )?|\ntime ?[:\n] ?)\uE003/i.test(left)) return 'time'; // "to the airport 10:00" 는 닿을 시각일 수 있다
  if (fromAirport && LODGED('F').test(left) || toAirport && LODGED('G').test(left)) return 'hotel';
  let cars = 0;
  const cut = (forms, each) => { for (const one of forms) left = left.replace(one, (...found) => { each?.(found.at(-2)); return ' ; '; }); }; // 지운 자리의 앞뒤가 새 말로 이어지지 않게
  for (const side of ['G', 'F']) if (HOTEL_LATER[side].every((one) => hit(one, left))) cut(HOTEL_LATER[side].map((one) => new RegExp(one.source, 'iu')));
  if (SEAT_ASKED.test(left)) return 'seat?';
  cut(seats > 0 ? SEAT_YES : SEAT_NO);
  for (const topic of asks) cut((ASKS[topic] || []).map((one) => en(`(?:and )?(?:${one})`)));
  const flies = fromAirport && FLIES.test(left);
  const carForms = fromAirport || toAirport ? tongue.carsAt : tongue.carsNo;
  // 한 번만 말한다: 제목(첫 줄)에 한 번, 본문에 한 번. 사람이나 짐이 적힌 첫 줄은 제목이 아니다.
  const first = left.includes('\n') ? left.slice(0, left.indexOf('\n')) : '';
  const title = first.length < 90 && !/[\uE006\uE007]|^\d+ ?[.)]|\b(?:we|i|i'd|need|want|like|require)\b/i.test(first) && !/^\s*[-*\u2022\u00b7\u30fb]/.test(marked) ? first : '';
  // "We need a van" 처럼 문장인 첫 줄은 제목이 아니다.
  const body = left.slice(title.length);
  const count = (text, one) => (text.match(one) || []).length;
  if (['F', 'G'].some((key) => count(title, new RegExp(MARK[key], 'g')) > 1 || count(body, new RegExp(MARK[key], 'g')) > 1)) return 'places';
  let named = 0;
  { let head = title; for (const one of [...carForms, ...(fromAirport ? tongue.pickup : []), ...(toAirport ? tongue.drop : [])]) head = head.replace(one, () => { named += 1; return ' ; '; }); }
  if (named > 1) return 'two rides';
  // 제목 다음에 차 이름만 적은 줄이 또 있으면 두 대를 적은 목록일 수 있다.
  if (named && body.split('\n').some((line) => line.trim() && carForms.some((one) => line.replace(new RegExp(one.source, one.flags), '').replace(/[.,!;: ]/g, '') === ''))) return 'two rides';
  // 제목의 차에 "and also" 로 더한 차는 되풀이가 아니라 또 한 대다.
  if (named && carForms.some((one) => new RegExp(`(?:\\b(?:and|also|plus)|&|\\+) ?(?:please )?(?:quote )?(?:${one.source})`, one.flags).test(body))) return 'two rides';
  if (PER_CAR.test(left)) return 'per car';
  cut(OURS);
  if (tour || fromAirport || toAirport) cut(TRIP);
  cut([...tongue.frames, ...(tour ? TOUR : [])]);
  if (fromAirport) cut(LANDS_AT);
  if (flies) cut(BARE_ARRIVAL);
  // 이름은 보낸 사람의 것과 같을 때만.
  const own = names.flatMap((name) => String(name || '').split(/\s+/)).filter((part) => /^\p{L}[\p{L}'-]+$/u.test(part) && ![...carForms, ...tongue.glue, ...tongue.talk].some((one) => hit(one, part)));
  if (own.length) { const part = `(?:${own.join('|')})`; const whole = `${part}(?: ${part}){0,3}`; cut([en(`(?:my name is|this is|i am|i'm|name ?:) ?${whole}`), new RegExp(`(?<=^|[\\n.,!;] ?)${whole}(?= ?(?:$|[\\n.,!;]))`, 'giu')]); }
  // 공항 마중은 이 길이 공항에서 떠날 때만 맞는 말이다.
  if (fromAirport) cut(tongue.pickup, () => { cars += 1; });
  if (toAirport) cut(tongue.drop, () => { cars += 1; });
  if (!hasDate) cut(NO_DATE);
  cut(carForms, () => { cars += 1; });
  if (cars - named > 1 || (tour && cars)) return 'two rides';
  cut(tongue.talk);
  if (language !== 'en') cut(TONGUES.en.talk.slice(0, 3)); // 인사말만 영어인 글
  cut(tongue.glue);
  const rest = left.replace(/ ; /g, ' ').replace(/\s+/g, ' ').trim();
  return LEFT.test(rest) ? rest : '';
}
