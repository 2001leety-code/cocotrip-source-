/**
 * 짧은 답 (2026-12-27, 태윤 님 "답이 너무 길다"). WhatsApp 봇만 쓴다.
 * 짧게 답하는 것은 아래 다섯 가지뿐이고, 확실할 때만이다. 1과 2는 글에서 아는 말을 모두 지웠을 때 아무것도 남지 않아야 한다. 3~5는 글 전체가 아는 문장 하나와
 * 처음부터 끝까지 같아야 한다: 낱말만 보면 "투어 날짜를 무료로 예약", "환불금은 얼마나", "서울 → 인천공항"처럼 같은 낱말의 다른 질문에 틀린 답이 나간다(PC 검사 12-27).
 * 그 밖의 글(둘째 질문, 시간, 짐, 까닭, 모르는 곳 ...)에는 오늘의 긴 답이 그대로 나간다. 그래서 "이런 말이 있으면 빼기" 목록이 없고, 목록에 빠진 말 때문에 틀릴 일이 없다.
 *   1. 공항 하나에서 가격표의 줄에 이름이 적힌 곳 하나까지의 값. 값은 api/_pricing_spec.json 에서만 읽는다.
 *   2. 취소·환불 규칙이 무엇인지 묻는 글.
 *   3. 공항 픽업이 얼마인지만 묻는 글("How much is airport pickup?", 인천에서 서울까지): 인천공항에서 서울 도심까지의 값을 보기로 말하고 공항과 갈 곳을 되묻는다.
 *   4. 날짜를 (무료로) 바꿀 수 있는지. 매뉴얼 CHG-1, CHG-2.
 *   5. 환불금이 언제 들어오는지. 매뉴얼 CXL-3.
 * 3~5 는 2026-12-27 저녁에 더했다: 태윤 님의 첫 글(3)과 PC 검사가 "자주 물을 만한데 답이 없다"고 적은 것(4, 5). 담당자에게 알리는 것은 그대로다.
 */
import { REFUND_DAYS } from '../../src/lib/refundDays.js';
import { loadInquiryPricingSpec } from './inquiry-quote.js';
import { fillManualText } from './support-manual.js';
import { AIRPORTS, AREAS, HELD_PRICES } from './support-manual-prices.js';
import { buildWhatsAppDraftFacts } from './whatsapp-draft-facts.js';

const LANGS = ['en', 'ko', 'ja', 'zh'];
const AT = { en: 0, ko: 1, ja: 2, zh: 3 };

/** CXL-1 and CXL-2: both halves of the rule, where to do it, and every case that a person decides. */
export const CANCEL_SHORT = {
  en: 'Cancel a tour or vehicle booking 24 hours or more before the start (Korea time) and you get a full refund. After that there is no refund. You can cancel in My Page or with the link in your confirmation email.\n\nThat rule does not decide cases caused by the weather, a cancelled flight, a strike, a disaster, an emergency such as illness, a cancelled or moved show, a wrong charge or a problem on our side. If that is your reason, please write it here. Our team decides each case.',
  ko: '투어와 차량 예약은 시작 24시간 이상 전(한국 시각)에 취소하시면 전액 환불되고, 그 뒤에는 환불되지 않습니다. 마이페이지나 예약 확인 메일의 링크에서 취소하실 수 있습니다.\n\n날씨, 항공편 취소, 파업, 재해, 질병 같은 긴급한 사정, 공연 취소나 날짜 변경, 잘못된 결제, 저희 쪽 문제가 이유라면 이 규칙으로 정하지 않습니다. 그런 이유라면 여기에 적어 주세요. 담당자가 하나씩 보고 정합니다.',
  ja: 'ツアーと車のご予約は、開始の24時間以上前（韓国時間）のキャンセルで全額返金します。それ以降は返金できません。マイページ、または予約確認メールのリンクからキャンセルできます。\n\n天候、飛行機の欠航、ストライキ、災害、病気などの緊急の事情、公演の中止や日程変更、誤った決済、当社側の問題が理由の場合は、この規定では決めません。その場合は理由をこちらにお書きください。担当者が個別に判断します。',
  zh: '行程和用车预订在开始前24小时或更早（韩国时间）取消，可全额退款；之后不予退款。您可以在“我的页面”或预订确认邮件中的链接取消。\n\n如果原因是天气、航班取消、罢工、灾害、生病等紧急情况、演出取消或改期、错误扣款，或我们方面的问题，则不按此规则决定。请在这里写明原因。工作人员会逐一判断。',
};
/** CHG-1 and CHG-2. */
export const DATE_SHORT = {
  en: 'Yes, you can change the date of a tour, a charter or an airport transfer free of charge 24 hours or more before the start (Korea time). The product, time and party size stay the same, and the new date must also be 24 hours or more away and available. Use My Page or the booking management link we emailed you.\n\nThis does not apply to the Concert Private Van. If the reason is the weather, a cancelled flight, a concert that moved or an emergency, or if the page does not let you change it, please write it here and our team will check.',
  ko: '네, 투어, 차터, 공항 이동은 시작 24시간 이상 전(한국 시각)이면 날짜를 무료로 바꾸실 수 있습니다. 상품, 시간, 인원이 같아야 하고, 새 날짜도 24시간 이상 남아 있으며 자리가 있어야 합니다. 마이페이지나 메일로 보내 드린 예약 관리 링크에서 바꾸시면 됩니다.\n\n콘서트 전용 밴은 해당되지 않습니다. 날씨, 항공편 취소, 공연 날짜 변경, 긴급한 사정이 이유이거나 화면에서 바뀌지 않으면 여기에 적어 주세요. 담당자가 확인하겠습니다.',
  ja: 'はい、ツアー、チャーター、空港送迎は、開始の24時間以上前（韓国時間）であれば無料で日付を変更できます。商品、時間、人数は同じで、新しい日付も24時間以上先で空きがある必要があります。マイページ、またはメールでお送りした予約管理リンクから変更してください。\n\nコンサート専用バンは対象外です。天候、飛行機の欠航、公演の日程変更、緊急の事情が理由の場合や、画面で変更できない場合は、こちらにお書きください。担当者が確認いたします。',
  zh: '可以。行程、包车和机场接送在开始前24小时或更早（韩国时间）可免费更改日期。产品、时间和人数须保持不变，新日期也须在24小时之后且有空位。请在“我的页面”或我们通过邮件发送的预订管理链接中更改。\n\n演唱会专车不适用。如果原因是天气、航班取消、演出改期或紧急情况，或页面上无法更改，请写在这里，我们的工作人员会确认。',
};
/** CXL-3, and what to do when it has not come. */
export const REFUND_SHORT = {
  en: `When a booking is refunded, the money goes back through PayPal to your original payment method within ${REFUND_DAYS.min} to ${REFUND_DAYS.max} business days.\n\nIf it has not arrived by then, or you are not sure that your booking was refunded, please write it here and our team will check.`,
  ko: `환불되는 예약은 PayPal로 결제하신 원래 결제 수단으로 ${REFUND_DAYS.min}~${REFUND_DAYS.max}영업일 안에 환불금이 돌아갑니다.\n\n그때까지 들어오지 않았거나 환불이 되었는지 확실하지 않으시면 여기에 적어 주세요. 담당자가 확인하겠습니다.`,
  ja: `返金対象のご予約は、PayPalを通じて元のお支払い方法へ${REFUND_DAYS.min}～${REFUND_DAYS.max}営業日以内に返金されます。\n\nそれまでに届かない場合や、返金されたかどうかご不明な場合は、こちらにお書きください。担当者が確認いたします。`,
  zh: `符合退款条件的预订，款项会通过PayPal在${REFUND_DAYS.min}至${REFUND_DAYS.max}个工作日内退回您原来的付款方式。\n\n如果届时仍未到账，或您不确定是否已退款，请写在这里，我们的工作人员会确认。`,
};
/** These speak of our team, so they are not sent as they are when our team could not be told. */
export const NAMES_OUR_TEAM = [CANCEL_SHORT, DATE_SHORT, REFUND_SHORT];
export const ASK_ROUTE = {
  en: 'Other airports and places, and a ride back to the airport, can cost a different amount: cocotripkr.com/charter shows the price. Which airport and which place is it, are you arriving or leaving, and how many people and bags do you have?',
  ko: '다른 공항이나 다른 곳, 공항으로 가시는 길은 값이 다를 수 있고, cocotripkr.com/charter 에서 보실 수 있습니다. 어느 공항과 어느 곳인가요? 도착하시는 길인가요, 떠나시는 길인가요? 몇 분이고 짐은 몇 개인가요?',
  ja: '他の空港や行き先、空港へ向かう場合は料金が異なることがあり、cocotripkr.com/charter でご確認いただけます。空港と場所、ご到着かご出発か、人数とお荷物の数を教えていただけますか。',
  zh: '其他机场、其他地点或前往机场的价格可能不同，可在 cocotripkr.com/charter 查看。请问是哪个机场、哪个地点？是到达还是离开？有几位客人、几件行李？',
};
export const PRICE = {
  en: 'Airport pickup from {airport} to {area} starts at {won} (about US${usd}) per van, one way, for up to 7 guests. A pickup between {time:extra_charges.night_surcharge_from} and {time:extra_charges.night_surcharge_last} costs {num:extra_charges.night_surcharge_percent}% more.',
  ko: '{airport}에서 {area}까지 공항 픽업은 차량 1대(최대 7명) 편도 {won}(약 US${usd})부터입니다. {time:extra_charges.night_surcharge_from}부터 {time:extra_charges.night_surcharge_last} 사이에 타시면 {num:extra_charges.night_surcharge_percent}%가 더해집니다.',
  ja: '{airport}から{area}までの空港送迎は、車1台（最大7名）片道{won}（約US${usd}）からです。{time:extra_charges.night_surcharge_from}から{time:extra_charges.night_surcharge_last}までのご乗車は{num:extra_charges.night_surcharge_percent}%加算されます。',
  zh: '从{airport}到{area}的机场接机，每辆车（最多7人）单程{won}（约US${usd}）起。{time:extra_charges.night_surcharge_from}至{time:extra_charges.night_surcharge_last}之间上车加收{num:extra_charges.night_surcharge_percent}%。',
};
export const BOOK_CHARTER = {
  en: 'You can book it at cocotripkr.com/charter. How many people and bags do you have?',
  ko: '예약은 cocotripkr.com/charter 에서 하실 수 있습니다. 몇 분이고 짐은 몇 개인가요?',
  ja: 'ご予約は cocotripkr.com/charter で承ります。人数とお荷物の数を教えていただけますか。',
  zh: '您可以在 cocotripkr.com/charter 预订。请问有几位客人、几件行李？',
};

// Only names that stand in the row of the price table itself. "Seoul", a hotel or a part of town next door is no such name.
const AIRPORT = {
  ICN: '(?:incheon(?: international)? airport|\\bICN\\b(?: airport)?|인천 ?(?:국제 ?)?공항|仁川(?:国際|国际|國際)?(?:空港|机场|機場))',
  PUS: '(?:gimhae(?: international)? airport|김해 ?(?:국제 ?)?공항|金海(?:国際|国际|國際)?(?:空港|机场|機場))',
};
const TERMINAL = '(?: ?(?:terminal|t) ?[12]\\b| ?제? ?[12] ?(?:여객 ?)?터미널| ?第?[12](?:ターミナル|航站楼|航廈))?';
const PLACE = {
  'seoul-central': 'myeong-?dong|hong-?dae|jongno|yongsan|명동|홍대|종로|용산|明洞|弘大|鍾路|钟路|鐘路|龍山|龙山',
  'seoul-gangnam': 'gangnam|jamsil|songpa|강남|잠실|송파|江南|蚕室|蠶室|松坡',
  'suwon-yongin': 'suwon|yongin|수원|용인|水原|龍仁|龙仁',
  'gapyeong-nami': 'gapyeong|nami island|가평|남이섬|加平|南怡島|南怡岛',
  chuncheon: 'chuncheon|춘천|春川',
  'pyeongchang-yongpyong': 'pyeongchang|yongpyong|alpensia|평창|용평|알펜시아|平昌|龍平|龙平|アルペンシア',
  gangneung: 'gangneung|강릉|江陵',
  busan: 'busan|부산|釜山',
};
const PEOPLE = /(?<!\d)[1-7] ?(?:people|persons?|adults?|pax|of us)\b|(?<!\d)[1-7] ?(?:명|인|名|个人|個人|位|人)(?:이|で|です)?/iu; // once: the van of this price takes 7
const FROM_TO = Object.keys(PLACE).flatMap(area => (area === 'busan' ? [['ICN', 'busan'], ['PUS', 'busan-metro']] : [['ICN', area]]).map(([airport, key]) => {
  const [from, to] = [`${AIRPORT[airport]}${TERMINAL}`, `(?:${PLACE[area]})`];
  return [key, new RegExp(`(?:\\bfrom )?(?:the )?${from} to ${to}\\b(?: station)?|${from}(?:에서|부터) ?${to}까지|${from}から${to}(?:駅)?まで|(?:从|從)?${from}(?:到|去|至)${to}(?:站)?`, 'iu')];
}));

// What may stand beside it. Every other word makes the message more than this one question.
const PLEASE = "\\b(?:hi|hello|hey|please|thanks?|thank you|there|good (?:morning|afternoon|evening))\\b|안녕하세요|혹시|감사합니다|こんにちは|すみません|ありがとうございます|你好|您好|请问|請問|谢谢|謝謝";
const HOW_MUCH = new RegExp("\\b(?:how much|price|cost|fare|rate)\\b|얼마(?:예요|인가요|에요|입니까|나 하나요|죠)?|가격|요금|いくら(?:ですか|でしょうか)?|料金|値段|多少钱|多少錢|价格|價格|费用|費用", 'iu');
const PRICE_WORDS = new RegExp(`${PLEASE}|${HOW_MUCH.source}`
  + "|\\b(?:is|it|does|do|would|will|be|the|a|an|for|of|you|charge|what(?:'s)?|whats|private|airport (?:transfer|pick-?up)|transfer|pick-?up|van|car|ride|one[- ]way|get)\\b"
  + '|공항 ?(?:픽업|이동)|픽업|편도|차량|[은는이가요]|인가요|궁금합니다|알려 ?주세요|空港送迎|送迎|片道|の|は|です|ですか|を教えてください|接机|接機|单程|單程|包车|包車|的|是|要|呢|吗', 'giu');
const RULE = new RegExp("\\b(?:cancell?ation|refund|cancell?ation and refund)s? (?:policy|policies|rules?|terms)\\b|(?:취소|환불|취소 ?(?:및|와|·|\\/)? ?환불) ?(?:규정|정책|규칙)|(?:キャンセル|返金)(?:ポリシー|規定|ルール)|(?:取消|退款|取消和退款)(?:政策|规则|規則|规定|規定)", 'giu');
const RULE_WORDS = new RegExp(`${PLEASE}|\\b(?:what(?:'s| is| are)?|whats|your|the|tell me|about|can you|could you|explain|do you have|a|and|how does|work|i|want to|know)\\b|어떻게 ?(?:되나요|돼요|되죠)|알려 ?주세요|궁금(?:합니다|해요)|[이은을가]|뭐예요|무엇인가요|を?教えてください|について|は|を|何ですか|どうなって(?:いますか|ますか)|ですか|是什么|是什麼|是怎样的|怎么样|的|你们|您们|貴社|の`, 'giu');
// 3 to 5: the whole message is one of these sentences, from its first word to its last. The order of the words counts: Seoul to the airport is no airport to Seoul.
const COURTESY = new RegExp(`${PLEASE}|혹시|、|。`, 'giu');
const sentence = text => text.replace(COURTESY, ' ').replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
const whole = (...patterns) => new RegExp(`^(?:${patterns.join('|')})$`, 'iu');
const SOME = PEOPLE.source;
const EN_ICN = `(?:the )?(?:incheon(?: international)? airport|ICN(?: airport)?|incheon)${TERMINAL}`;
const EN_RIDE = `(?:(?:an?|the|your) )?(?:private )?airport (?:pick ?up|transfer)s?(?: service)?(?: from (?:${EN_ICN}|the airport))?(?: to seoul(?: city)?)?|(?:(?:an?|the|your) )?(?:private )?(?:pick ?up|transfer|van|car|ride) from (?:${EN_ICN}|the airport) to seoul(?: city)?|(?:an? |the )?pick ?up (?:from|at) ${EN_ICN}`;
const KO_RIDE = `(?:인천 ?(?:국제 ?)?공항${TERMINAL}(?:에서|부터) ?서울(?: ?시내)?(?:까지|로)?(?: ?가는)?(?: ?(?:공항 ?)?(?:픽업|이동|차량|밴))?|(?:인천 ?)?공항 ?(?:픽업|이동)(?: ?서비스)?)`;
const JA_RIDE = `(?:仁川(?:国際)?空港${TERMINAL}からソウル(?:市内)?まで(?:の(?:空港)?(?:送迎|ピックアップ|車))?|(?:仁川)?空港(?:送迎|ピックアップ)(?:サービス)?)`;
const ZH_RIDE = `(?:[从從]?仁川(?:国际|國際)?(?:机场|機場)${TERMINAL}(?:到|去|至)(?:首尔|首爾)(?:市区|市區|市内|市內)?(?:的)?(?:接机|接機|包车|包車)?|(?:仁川)?(?:机场|機場)(?:接机|接機|接送)(?:服务|服務)?)`;
const PICKUP_PRICE = whole(
  `how much (?:is|does|for|are)(?: it)?(?: for)? (?:${EN_RIDE})(?: cost)?(?: for ${SOME})?`,
  `how much (?:is it |does it cost |do you charge )?(?:for (?:an? )?(?:airport )?(?:pick ?up |transfer ))?from ${EN_ICN} to seoul(?: city)?(?: for ${SOME})?`,
  `(?:what(?:'s| is| are) )?(?:the |your )?(?:price|cost|fare|rate)s? (?:of|for) (?:${EN_RIDE})(?: for ${SOME})?`,
  `(?:${EN_RIDE}) (?:price|cost|fare|rate)s?`,
  `(?:${SOME} ?)?${KO_RIDE}(?:은|는|이)? ?(?:(?:가격|요금|비용)(?:은|는|이)? ?)?(?:얼마(?:예요|인가요|에요|입니까|죠|나 하나요)?|가격|요금|비용|(?:가격|요금|비용)(?:을|이)? ?(?:알려 ?주세요|궁금합니다|궁금해요))`,
  `${JA_RIDE}(?:は)?いくら(?:ですか|でしょうか|かかりますか)?`, `${JA_RIDE}(?:の)?(?:料金|値段|価格)(?:(?:は)?いくら(?:ですか|でしょうか)?|を教えてください)?`,
  `${ZH_RIDE}(?:的)?(?:(?:价格|價格|费用|費用)(?:是)?(?:多少(?:钱|錢)?)?|要?多少(?:钱|錢))(?:呢)?`,
);
const EN_BOOKED = '(?:tour|booking|trip|charter|airport transfer|reservation)';
const EN_FREE = '(?: for free| free of charge| free| without (?:an? |any )?(?:fee|charge))?';
const EN_NEW_DATE = `(?:change|move|switch) (?:(?:the|my|our) )?(?:${EN_BOOKED} )?date(?: (?:of|for) (?:the|my|our|a) ${EN_BOOKED})?|reschedule (?:the|my|our|a) ${EN_BOOKED}`;
const KO_DATE = '(?:(?:(?:투어|예약|차량|차터) ?(?:예약 ?)?)?날짜|(?:투어|예약) ?(?:일자|일))';
const KO_CAN = '수 ?있(?:나요|을까요|어요|습니까)';
const DATE_CHANGE = whole(
  `(?:can|could|may|how (?:can|do)) (?:i|we) (?:${EN_NEW_DATE})${EN_FREE}`, `is it (?:possible|free|okay|ok) to (?:${EN_NEW_DATE})${EN_FREE}`, `is (?:changing (?:the|my|our) (?:${EN_BOOKED} )?date|a date change) (?:free|free of charge|possible)`, `can (?:the|my|our) (?:${EN_BOOKED} )?date be (?:changed|moved)${EN_FREE}`,
  `${KO_DATE}(?:를|을|는|도)? ?(?:무료로 ?)?(?:바꿀|변경할|옮길) ?${KO_CAN}`, `${KO_DATE} ?변경(?:은|이|도)? ?(?:무료로? ?)?(?:가능(?:한가요|할까요|해요|합니까)|되나요|돼요|될까요|됩니까)`, `${KO_DATE} ?변경(?:은|이|도)? ?무료(?:인가요|예요|에요|이에요|죠|입니까)`, `${KO_DATE}(?:는|를)? ?(?:어떻게 ?(?:바꾸나요|바꿔요|변경하나요)|변경은? ?어떻게 ?(?:하나요|해요))`, `${KO_DATE}(?:를|을)? ?(?:바꾸는|변경하는) ?(?:것|거|건|게)(?:은|이)? ?(?:무료(?:인가요|예요|에요)|가능(?:한가요|해요)|되나요|돼요)`, `${KO_DATE}(?:를|도)? ?(?:무료로 ?)?(?:바꿔도|변경해도) ?(?:되나요|돼요|될까요)`,
  '(?:(?:ツアー|予約|送迎)の)?(?:日程|日付|日にち)(?:(?:の|を)?(?:無料で)?変更(?:は|が)?(?:無料で)?(?:できますか|可能ですか|することはできますか|無料ですか)|を(?:無料で)?変えられますか)',
  '(?:我)?(?:可以|能|能不能|可不可以|可否)(?:免费|免費)?(?:更改|变更|變更|修改|改)(?:一下)?(?:(?:行程|预订|預訂|订单|訂單)(?:的)?)?日期(?:吗|嗎)?', '(?:(?:行程|预订|預訂)(?:的)?)?日期(?:可以|能)(?:免费|免費)?(?:更改|变更|變更|修改|改)(?:吗|嗎)', '(?:可以|能)(?:免费|免費)?改期(?:吗|嗎)', '(?:(?:更改|变更|變更|修改|改)日期|日期(?:更改|变更|變更|修改)|改期)(?:是)?(?:免费|免費)(?:的)?(?:吗|嗎)',
);
// When, never how much or whether: "환불금은 얼마나 받을 수 있나요?" asks for an amount.
const REFUND_WHEN = whole(
  "(?:when|how soon) (?:will|do|would|should) (?:i|we) (?:get|receive|expect) (?:my|our|the) (?:refund|money back)", 'when (?:will|does) (?:my|our|the) refund (?:arrive|come|show up|reach (?:me|us)|be (?:paid|sent|processed))', 'when do refunds (?:arrive|come)', 'how long (?:until|before) (?:i|we) (?:get|receive) (?:my|our|the) refund',
  'how (?:long|many days) (?:does|will|do) (?:(?:a|the|my|our) )?refunds? take(?: to (?:arrive|come))?', 'how (?:long|many days) (?:does|will) it take to (?:get|receive) (?:a|my|our|the) refund',
  '환불금(?:은|이)? ?(?:언제|며칠 ?(?:만에|안에|뒤에)) ?(?:쯤 ?)?(?:들어오(?:나요|죠)|들어와요|들어올까요|입금(?:되나요|돼요|될까요|됩니까)|받(?:나요|아요|을까요|습니까)|받을 ?수 ?있(?:나요|어요|을까요)|오나요|와요|올까요|나오나요|나와요|돌아오나요|돌아와요)', '환불(?:금)?(?:은|이)? ?(?:받는 ?데 ?)?(?:며칠(?:이나)?|얼마나) ?걸(?:리나요|려요|릴까요|립니까)', '환불(?:은|이)? ?언제(?:쯤)? ?(?:들어오나요|들어와요|입금(?:되나요|돼요)|받(?:나요|아요|을까요)|받을 ?수 ?있(?:나요|어요|을까요)|되나요|돼요|될까요)',
  '返金(?:は)?(?:いつ|何日(?:後に|で|くらいで))(?:頃|ごろ)?(?:に)?(?:ですか|届きますか|戻りますか|入りますか|されますか|なりますか|もらえますか|受け取れますか)', 'いつ(?:頃|ごろ)?返金(?:されますか|してもらえますか)', '返金(?:に|まで|までに)(?:は)?(?:何日|どのくらい|どれくらい)(?:くらい)?かかりますか',
  '(?:我的)?退款(?:要|需要|大概)?(?:什么时候|什麼時候|多久|几天|幾天)(?:能|会|會|可以)?(?:到账|到帳|收到|退回|到)?(?:呢)?', '(?:什么时候|什麼時候|多久)(?:能|会|會|可以)?收到(?:我的)?退款',
);
const nothingLeft = (text, ...known) => !/[\p{L}\p{N}]/u.test(known.reduce((rest, words) => rest.replace(words, ' '), text));

function filled(texts, values) {
  const spec = loadInquiryPricingSpec();
  const entries = LANGS.map(lang => [lang, fillManualText(Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, Array.isArray(value) ? value[AT[lang]] : value), texts[lang]), spec)]);
  return entries.every(([, text]) => text) ? Object.fromEntries(entries) : null;
}

const seoulPrice = () => {
  const row = buildWhatsAppDraftFacts().find(one => one.kind === 'airport' && one.key === 'seoul-central');
  return row && !HELD_PRICES.includes(row.key) ? filled(PRICE, { airport: AIRPORTS.ICN, area: AREAS['seoul-central'][1], won: `₩${row.amountKRW.toLocaleString('en-US')}`, usd: String(row.amountUSD) }) : null;
};

function routePrice(text) {
  const found = FROM_TO.filter(([, route]) => route.test(text));
  if (!found.length && PICKUP_PRICE.test(sentence(text))) {
    const price = seoulPrice();
    return price ? [price, ASK_ROUTE] : null;
  }
  if (found.length !== 1 || !HOW_MUCH.test(text) || HELD_PRICES.includes(found[0][0])) return null;
  const [key, route] = found[0];
  if (!nothingLeft(text, route, PEOPLE, PRICE_WORDS)) return null;
  const row = buildWhatsAppDraftFacts().find(one => one.kind === 'airport' && one.key === key);
  const price = row && filled(PRICE, { airport: AIRPORTS[AREAS[key][0]], area: AREAS[key][1], won: `₩${row.amountKRW.toLocaleString('en-US')}`, usd: String(row.amountUSD) });
  return price ? [price, BOOK_CHARTER] : null;
}

/** @returns {Array<{ en: string, ko: string, ja: string, zh: string }>|null} the whole short answer, or null = this message keeps the long one. NAMES_OUR_TEAM: which of them speak of our team. */
export function plainAnswer(question) {
  const text = String(question || '').normalize('NFKC').replace(/[\u2018\u2019\u0060]/g, "'").trim();
  // Two lines are two messages, and two question marks two questions.
  if (!text || /\n/.test(text) || (text.match(/\?/g) || []).length > 1) return null;
  if (text.search(RULE) !== -1) return nothingLeft(text, RULE, RULE_WORDS) ? [CANCEL_SHORT] : null;
  if (DATE_CHANGE.test(sentence(text))) return [DATE_SHORT];
  if (REFUND_WHEN.test(sentence(text))) return [REFUND_SHORT];
  return routePrice(text);
}
