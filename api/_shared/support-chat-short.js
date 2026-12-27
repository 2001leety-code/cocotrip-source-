/**
 * 짧은 답 (2026-12-27, 태윤 님이 보낸 화면: "How much is airport pickup?"에 값 없이 여섯 문단이 갔다).
 *
 * 무엇을 답할지(담당자를 부를지, 취소 문의인지, 위험한지)는 support-chat.js 의 composeChatReply 가 그대로 정한다. 이 파일은 그 판단을 글로 옮기는 방법만 다르다:
 *   1. 첫 줄이 물은 것에 답한다.
 *   2. 모두 60단어쯤. 긴 매뉴얼 항목은 물은 것에 맞는 덩어리만 보낸다(support-manual-parts.js).
 *   3. 취소 규칙은 취소·변경·환불을 물을 때만, 119·112 는 위험할 때와 아무도(AI 도) 읽지 않은 글, 몸 이야기에만, 근무 시간은 사람이 답해야 할 때만.
 *   4. 값을 물으면 값을 말한다. 공항 값은 가격표(api/_pricing_spec.json)에서 읽고, 여기에 숫자를 적지 않는다. 길을 모르면 하나만 되묻는다.
 * 손님 안내 사실은 매뉴얼과 가격표에만 있다. 여기 있는 것은 이어 주는 말과, 취소 규칙을 줄인 한 문단이다.
 */
import { loadInquiryPricingSpec } from './inquiry-quote.js';
import { fillManualText } from './support-manual.js';
import { partsOf } from './support-manual-parts.js';
import { AIRPORTS, AREAS, CHAT_PRICE_TOURS, HELD_PRICES } from './support-manual-prices.js';
import { buildWhatsAppDraftFacts } from './whatsapp-draft-facts.js';

export const SHORT_WORDS = 60;
/** The bot's words and one more thought. A guest who asked three things gets no more than this either. */
const ENOUGH_WORDS = 45;

// ── 이어 주는 말 ──
/** A person has to answer, and the message has no other answer. The hours stand only in these two. */
export const HAND = {
  en: 'Our team will check this and answer you here, on weekdays between 10:00 and 18:00 (Korea time).',
  ko: '담당자가 확인하고 여기로 답변드리겠습니다. 담당자는 평일 10:00~18:00(한국 시각)에 답합니다.',
  ja: '担当者が確認し、こちらでお答えします。対応時間は平日10:00～18:00（韓国時間）です。',
  zh: '工作人员确认后会在这里回复您，回复时间为工作日10:00至18:00（韩国时间）。',
};
export const HAND_REST = {
  en: 'Our team will answer the rest here, on weekdays between 10:00 and 18:00 (Korea time).',
  ko: '나머지는 담당자가 여기로 답변드리겠습니다. 담당자는 평일 10:00~18:00(한국 시각)에 답합니다.',
  ja: '残りは担当者がこちらでお答えします。対応時間は平日10:00～18:00（韓国時間）です。',
  zh: '其余内容由工作人员在这里回复您，回复时间为工作日10:00至18:00（韩国时间）。',
};
/** The same for a question about today or about the driver: the alert has gone out, and "weekdays" would sound like nobody until Monday. */
export const TOLD = {
  en: 'I have just told our team, and they will answer you here.',
  ko: '방금 담당자에게 알렸습니다. 담당자가 여기로 답변드리겠습니다.',
  ja: 'ただいま担当者に知らせました。担当者がこちらでお答えします。',
  zh: '我刚刚通知了工作人员，他们会在这里回复您。',
};
/** For a message that no AI read or that the AI could not judge: nobody knows yet whether it is urgent. */
export const IF_UNWELL = {
  en: 'If anyone is unwell or in danger right now, please call 119 (ambulance, fire) or 112 (police) first.',
  ko: '지금 아프시거나 위험한 상황이면 먼저 119(구급·화재)나 112(경찰)에 전화해 주세요.',
  ja: '今、体調が悪い方や危険がある場合は、まず119（救急・消防）または112（警察）にお電話ください。',
  zh: '如果现在有人不舒服或有危险，请先拨打119（急救、消防）或112（警察）。',
};
// Softer than the words that put 119 first (UNWELL in support-chat.js), for a message that no AI read.
const ILL_NOW = /diarrh|stomach ?ache|upset stomach|temperature|\bfever|threw up|feel(?:s|ing)? (?:very )?hot|nause|\bchills\b|not (?:feeling|doing) (?:so |too |very )?well|dehydrat|설사|배탈|체온|(?:^|[^가-힣])열이 |고열|미열|몸살|오한|메스꺼|탈진|탈수|쏘였|下痢|お腹が痛|熱が|発熱|寒気|気分が悪|ぐったり|拉肚子|腹泻|腹瀉|发热|發熱|吐了|想吐|恶心|噁心|没精神|沒精神/iu;
/** A fire, a missing child, a threat. */
export const URGENT = {
  en: 'If anyone is in danger, please call 119 (ambulance, fire) or 112 (police) now. I have just told our team.',
  ko: '위험한 상황이면 지금 바로 119(구급·화재)나 112(경찰)에 전화해 주세요. 방금 담당자에게도 알렸습니다.',
  ja: '危険な場合は、今すぐ119（救急・消防）または112（警察）にお電話ください。担当者にもただいま知らせました。',
  zh: '如有危险，请立即拨打119（急救、消防）或112（警察）。我也刚刚通知了工作人员。',
};
/** The guest most likely stands there now. "We want to keep the van two more hours" has the same words, so the part about waiting begins with "if". */
export const WAITING = {
  en: 'I have just told our team. If you are waiting for your driver, please also contact the driver directly with the contact details you were given, and stay at the meeting place.',
  ko: '방금 담당자에게 알렸습니다. 기사를 기다리고 계신다면 안내받으신 기사 연락처로도 바로 연락해 주시고, 만나기로 한 곳에 계셔 주세요.',
  ja: 'ただいま担当者に知らせました。ドライバーをお待ちの場合は、ご案内済みのドライバーの連絡先にも直接ご連絡のうえ、待ち合わせ場所でお待ちください。',
  zh: '我刚刚通知了工作人员。如果您正在等司机，也请直接通过已告知您的联系方式联系司机，并在约定地点等候。',
};
/**
 * CXL-1 and CXL-2 in one paragraph: both halves of the rule, where to do it, and the cases that a person decides. It stands under every message that
 * names a cancellation or a refund, whatever the model picked, so nobody reads "no refund" without the exceptions.
 */
export const CANCEL_SHORT = {
  en: 'Cancel a tour or vehicle booking 24 hours or more before the start (Korea time) and you get a full refund. After that there is no refund. You can cancel in My Page or with the link in your confirmation email.\n\nThat rule does not decide cases caused by the weather, a cancelled flight, a strike, a disaster, an emergency such as illness, a cancelled or moved show, a wrong charge or a problem on our side. If that is your reason, please write it here. Our team decides each case.',
  ko: '투어와 차량 예약은 시작 24시간 이상 전(한국 시각)에 취소하시면 전액 환불되고, 그 뒤에는 환불되지 않습니다. 마이페이지나 예약 확인 메일의 링크에서 취소하실 수 있습니다.\n\n날씨, 항공편 취소, 파업, 재해, 질병 같은 긴급한 사정, 공연 취소나 날짜 변경, 잘못된 결제, 저희 쪽 문제가 이유라면 이 규칙으로 정하지 않습니다. 그런 이유라면 여기에 적어 주세요. 담당자가 하나씩 보고 정합니다.',
  ja: 'ツアーと車のご予約は、開始の24時間以上前（韓国時間）のキャンセルで全額返金します。それ以降は返金できません。マイページ、または予約確認メールのリンクからキャンセルできます。\n\n天候、飛行機の欠航、ストライキ、災害、病気などの緊急の事情、公演の中止や日程変更、誤った決済、当社側の問題が理由の場合は、この規定では決めません。その場合は理由をこちらにお書きください。担当者が個別に判断します。',
  zh: '行程和用车预订在开始前24小时或更早（韩国时间）取消，可全额退款；之后不予退款。您可以在“我的页面”或预订确认邮件中的链接取消。\n\n如果原因是天气、航班取消、罢工、灾害、生病等紧急情况、演出取消或改期、错误扣款，或我们方面的问题，则不按此规则决定。请在这里写明原因。工作人员会逐一判断。',
};
/** CHG-1 to CHG-3 in one paragraph. */
export const CHANGE_SHORT = {
  en: 'You can move a tour, charter or airport transfer to another date free of charge 24 hours or more before the start (Korea time), if the new date is also 24 hours or more away and available, and the product, time and party size stay the same. Use My Page or the link in your confirmation email.\n\nFor anything else (a later change, the weather, a cancelled flight, an emergency, a show that moved, the concert van, the number of guests, the pickup place), write it here and our team will check it.',
  ko: '투어, 차터, 공항 이동은 시작 24시간 이상 전(한국 시각)이면 날짜를 무료로 바꾸실 수 있습니다. 새 날짜도 24시간 이상 남아 있고 자리가 있어야 하며, 상품, 시간, 인원은 같아야 합니다. 마이페이지나 예약 확인 메일의 링크에서 하시면 됩니다.\n\n그 밖의 변경(24시간 안쪽, 날씨, 항공편 취소, 긴급한 사정, 공연 날짜 변경, 콘서트 전용 밴, 인원, 픽업 장소)은 여기에 적어 주시면 담당자가 확인하겠습니다.',
  ja: 'ツアー、チャーター、空港送迎は、開始の24時間以上前（韓国時間）なら日付を無料で変更できます。新しい日付も24時間以上先で空きがあり、商品、時間、人数が同じであることが条件です。マイページ、または予約確認メールのリンクから変更してください。\n\nそのほかの変更（24時間以内、天候、欠航、緊急の事情、公演の日程変更、コンサート専用バン、人数、お迎え場所）は、こちらにお書きいただければ担当者が確認します。',
  zh: '行程、包车和机场接送在开始前24小时或更早（韩国时间），可以免费改日期。新日期也须在24小时之后且有空位，并且产品、时间和人数不变。请在“我的页面”或预订确认邮件中的链接操作。\n\n其他变更（不足24小时、天气、航班取消、紧急情况、演出改期、演唱会专车、人数、上车地点）请写在这里，由工作人员确认。',
};
/** Under CXL-3, for a guest who waits for the money. The deadline stands there too: the model can pick CXL-3 for somebody who has not cancelled yet. */
const REFUND_LATE = {
  en: 'If it takes longer, write the date you cancelled here and our team will check. A cancellation until 24 hours before the start (Korea time) is refunded in full.',
  ko: '그보다 늦어지면 취소하신 날짜를 여기에 적어 주세요. 담당자가 확인하겠습니다. 시작 24시간 전(한국 시각)까지 취소하신 예약은 전액 환불됩니다.',
  ja: 'それより遅い場合は、キャンセルされた日付をこちらにお書きください。担当者が確認します。開始の24時間前（韓国時間）までのキャンセルは全額返金です。',
  zh: '如果超过这个时间，请在这里写下取消日期，工作人员会确认。开始前24小时（韩国时间）之前取消的预订可全额退款。',
};
/** Money that was paid, and nothing says cancel. */
export const MONEY = {
  en: 'If you were charged by mistake or twice, or paid but have no booking, our team checks that payment separately. Please write the date and the amount of the payment here.',
  ko: '잘못 결제되었거나 두 번 결제되었거나, 결제했는데 예약이 없다면 담당자가 그 결제를 따로 확인합니다. 결제하신 날짜와 금액을 여기에 적어 주세요.',
  ja: '誤った決済や二重の決済、または決済したのに予約がない場合は、担当者がその決済を個別に確認します。お支払いの日付と金額をこちらにお書きください。',
  zh: '如果是错误扣款、重复扣款，或已付款却没有预订，工作人员会单独核实该笔付款。请在这里写下付款日期和金额。',
};
/** Money back from us, and no word about a cancellation: a complaint, a deposit. The deadline stands there for the guest who means a cancellation. */
export const MONEY_BACK = {
  en: 'I am sorry about this. Please write the date of the booking and what went wrong here, and our team will look into it and answer you.\n\nA booking cancelled until 24 hours before the start (Korea time) is refunded in full.',
  ko: '불편을 드려 죄송합니다. 예약 날짜와 어떤 점이 잘못되었는지 여기에 적어 주시면 담당자가 살펴보고 답변드리겠습니다.\n\n시작 24시간 전(한국 시각)까지 취소하신 예약은 전액 환불됩니다.',
  ja: 'ご不便をおかけし申し訳ありません。ご予約の日付と問題の内容をこちらにお書きください。担当者が確認し、お答えします。\n\n開始の24時間前（韓国時間）までにキャンセルされたご予約は全額返金です。',
  zh: '很抱歉给您带来不便。请在这里写下预订日期和问题所在，工作人员会核实并回复您。\n\n开始前24小时（韩国时间）之前取消的预订可全额退款。',
};
const NAMES_MONEY = /\b(?:money|deposit|paid|payment|charged?|refund)\b|돈|금액|예약금|결제|환불|お金|代金|返金|予約金|钱|錢|款|定金|订金/iu;
/** "Give it back", and nothing says what. */
export const BACK = {
  en: 'What would you like to get back: something you left in our vehicle, or money you paid us? Tell me the date and what it is, and our team will check.\n\nThe tax on things you bought in Korean shops is not paid back by us, but at the refund counters at the airport or in the city.',
  ko: '무엇을 돌려받고 싶으신가요? 차에 두고 내린 물건인지, 저희에게 내신 돈인지 날짜와 함께 적어 주시면 담당자가 확인하겠습니다.\n\n한국 가게에서 산 물건의 세금은 저희가 아니라 공항이나 시내의 환급 창구에서 돌려받으십니다.',
  ja: '何の返却をご希望ですか。車へのお忘れ物か、当社にお支払いのお金か、日付と一緒にお書きいただければ担当者が確認します。\n\n韓国のお店で買った品物の税金は、当社ではなく空港や市内の還付カウンターで返金されます。',
  zh: '您想要回的是什么？是落在我们车上的物品，还是付给我们的钱款？请写下日期和具体内容，工作人员会确认。\n\n在韩国商店购物的税款不由我们退还，请到机场或市内的退税柜台办理。',
};

// Nobody says "cancel", but the guest will not be there: who waits for a person must not lose the free cancellation unread.
// "I can't make a payment" and "we can't go to the next page" are no such message.
const CANNOT_COME = /(?:can ?not|can['’]?t|won['’]?t|unable to|not able to|not going to) (?:\w+ )?(?:make (?:it\b|(?:the|our|my|this|that|today|tomorrow|tonight)\b(?! ?(?:\w+ )?(?:payment|booking|reservation)))|come|join|attend|go\b(?! (?:to|on|back|through) (?:the |my |your )?(?:next|page|site|website|link|payment|checkout|step))|be there)|못 ?(?:가|갈|갑|올|옵|와요|타|탈|탑|참)|行けな|行けませ|間に合わな|間に合いませ|参加できな|参加できませ|去不了|来不了|來不了|赶不上|趕不上|参加不了/iu;
/** Fewer wordings, for a message that has another answer already: "Can't we go earlier?" must not read about refunds. */
const WILL_NOT_BE_THERE = /(?:can ?not|can['’]?t|won['’]?t|unable to|not able to|not going to) (?:\w+ )?(?:make (?:it\b|(?:the|our|my) (?:tour|trip|pick|ride|booking time))|come\b|join (?:the|our|your|you)|attend|be there)|못 ?(?:가요|가게|갈 것|갈 거|갑니다|올 것|옵니다|참)|行けな|行けませ|参加できな|参加できませ|間に合わな|間に合いませ|去不了|来不了|來不了|参加不了/iu;
// The same for a late flight with a ride or a tour tomorrow.
const LATE = /\bdelay|연착|지연|遅延|遅れ|晚点|晚點|延误|延誤/iu;
const TOMORROW = /\btomorrow\b|내일|明日|明天/iu;

// ── 값 ──
const wide = parts => new RegExp(parts.join('|'), 'iu');
export const ASKS_PRICE = wide([
  '\\bhow much(?: (?:is|are|does|do|did|for|would|will|to|extra|per|it|the|a|you)\\b|\\s*(?:[?.!,]|$))|\\bprices?\\b|\\bpricing\\b|\\bcosts?\\b|\\brates?\\b|\\bfares?\\b|\\bfees?\\b|\\bquot(?:e|ation)\\b|\\bcheap|\\bexpensive|\\bbudget\\b',
  '얼마|가격|요금|비용|견적|값(?!진)|금액', 'いくら|料金|値段|価格|費用|見積', '多少钱|多少錢|价格|價格|价钱|費用|费用|收费|收費|报价|報價|怎么收|几钱',
]);
const AIRPORT = wide(['\\bairports?\\b|\\b(?:ICN|GMP|PUS|CJU)\\b|\\b(?:incheon|gimpo|gimhae)\\b', '공항|인천|김포(?! ?시)|김해', '空港|仁川|金浦|金海', '机场|機場']);
const WHICH_AIRPORT = [
  ['GMP', wide(['\\b(?:gimpo|GMP)\\b', '김포', '金浦'])],
  ['PUS', wide(['\\b(?:gimhae|PUS)\\b|\\bbusan (?:international )?airport', '김해|부산 ?공항', '金海|釜山(?:国際|國際|国际)?(?:空港|机场|機場)'])],
  ['CJU', wide(['\\bCJU\\b|\\bjeju\\b', '제주', '済州|济州|濟州'])],
  ['ICN', wide(['\\b(?:incheon|ICN)\\b', '인천', '仁川'])],
];
// The areas of the price table, by the names that guests write. Nothing here is a price or a fact about a route: AREAS holds which airport a row belongs to.
const WHICH_AREA = [
  ['gapyeong-nami', wide(['\\b(?:gapyeong|nami)\\b', '가평|남이섬', '加平|南怡'])],
  ['suwon-yongin', wide(['\\b(?:suwon|yongin)\\b', '수원|용인', '水原|龍仁|龙仁'])],
  ['chuncheon', wide(['\\bchuncheon\\b', '춘천', '春川'])],
  ['pyeongchang-yongpyong', wide(['\\b(?:pyeong ?chang|yongpyong|alpensia)\\b', '평창|용평|알펜시아', '平昌|龍平|龙平|アルペンシア'])],
  ['sokcho', wide(['\\bsokcho\\b', '속초', '束草'])],
  ['gangneung', wide(['\\bgangneung\\b', '강릉', '江陵'])],
  ['gangnam', wide(['\\b(?:gangnam|jamsil|songpa)\\b', '강남|잠실|송파', '江南|蚕室|蠶室|松坡'])],
  ['busan', wide(['\\b(?:busan|haeundae|seomyeon|gwangalli)\\b', '부산|해운대|서면|광안리', '釜山|海雲台|海云台|西面'])],
  ['jeju', wide(['\\bjeju (?:city|si)\\b', '제주 ?시', '済州市|济州市'])],
  ['seoul', wide(['\\b(?:seoul|myeong-?dong|hong-?dae|hongik|itaewon|jongno|insadong|yongsan|gwanghwamun)\\b', '서울|명동|홍대|이태원|종로|인사동|용산|광화문', 'ソウル|明洞|弘大|梨泰院|鍾路|仁寺洞|龍山', '首尔|首爾|钟路|鐘路|龙山'])],
];
const ROW = {
  ICN: { seoul: 'seoul-central', gangnam: 'seoul-gangnam', 'suwon-yongin': 'suwon-yongin', 'gapyeong-nami': 'gapyeong-nami', chuncheon: 'chuncheon', 'pyeongchang-yongpyong': 'pyeongchang-yongpyong', sokcho: 'sokcho', gangneung: 'gangneung', busan: 'busan' },
  GMP: { seoul: 'gimpo-seoul-central', gangnam: 'gimpo-seoul-gangnam' }, PUS: { busan: 'busan-metro' }, CJU: { jeju: 'jeju-metro' },
};
const FIRST_ROW = { ICN: 'seoul-central', GMP: 'gimpo-seoul-central', PUS: 'busan-metro', CJU: 'jeju-metro' };
// A place that no row of the table covers. Its price depends on the road, so only the booking page knows it.
const ELSEWHERE = wide([
  '\\b(?:daegu|daejeon|gyeongju|jeonju|gwangju|yeosu|andong|danyang|ulsan|pohang|mokpo|cheongju|wonju|paju|dmz|songdo|ilsan|bundang|seogwipo|jungmun|high ?1|vivaldi|cheonan|gunsan|suncheon|tongyeong|geoje|jinju|changwon|everland|osan|pyeongtaek|cruise|port|goyang|kintex|muan|yangyang|sacheon|seongnam|pangyo|hanam|namyangju|uijeongbu|gimpo city|bucheon|anyang|ansan|hwaseong|gwangmyeong|gunpo|uiwang|icheon|yeoju|yangpyeong|pocheon|dongducheon|yeoncheon|anseong|siheung|sejong|asan|gongju|buyeo|boryeong|taean|seosan|chungju|jecheon|hongcheon|donghae|samcheok|taebaek|jeongseon|yeongwol|wonsan|iksan|namwon|damyang|boseong|haenam|gimcheon|gumi|yeongju|mungyeong|uljin|cheongsong|namhae|hadong|miryang|yangsan|ulleung|udo|ganghwa|yeongjong|inspire|paradise city|incheon city|seorak\\w*|humphreys|camp)\\b',
  '대구|대전|경주|전주|광주|여수|안동|단양|울산|포항|목포|청주|원주|파주|송도|일산|분당|서귀포|중문|하이원|비발디|천안|군산|순천|통영|거제|진주|창원|에버랜드|오산|평택|항구|크루즈|고양|킨텍스|무안|양양|사천|성남|판교|하남|남양주|의정부|김포 ?시|부천|안양|안산|화성(?! ?(?:행궁|성곽))|광명|군포|의왕|이천(?!\\d)|여주|양평|포천|동두천|연천|안성|시흥|세종 ?시|아산|공주|부여|보령|태안|서산|충주|제천|홍천|동해|삼척|태백|정선|영월|익산|남원|담양|보성|해남|김천|구미|영주|문경|울진|청송|남해|하동|밀양|양산|울릉|우도|강화|영종|인스파이어|파라다이스시티|인천 ?시내|설악',
  '大邱|大田|慶州|庆州|全州|光州|麗水|丽水|安東|安东|丹陽|丹阳|蔚山|浦項|浦项|木浦|坡州|松島|松岛|西帰浦|西归浦|中文(?:観光|旅游)|高陽|高阳|一山|務安|务安|襄陽|襄阳|城南|板橋|板桥|議政府|议政府|富川|安養|安养|安山|華城市|华城市|平澤|平泽|利川|驪州|骊州|楊平|杨平|抱川|始興|始兴|世宗市|公州|扶餘|扶余|忠州|堤川|洪川|東海市|东海市|三陟|太白|旌善|寧越|宁越|群山|順天|顺天|統営|统营|巨済|巨济|晋州|昌原|密陽|密阳|江華|江华|永宗|インスパイア|仁川市内|仁川市区|雪岳|雪嶽',
]);
// No list has every town and hotel. Where the message names no area of the table, a place that it does name and that we do not know is one that the table cannot price.
const ANYWHERE = {
  en: /^(?:Hotels?|Airbnb|Hostel|City|Downtown|Airport|Terminal|T[12]|Korea|South|Seoul|I|English|USD|KRW|Won|Dollars?|WhatsApp|PayPal|CocoTrip|Mr|Ms)\b/i,
  ko: /(?:호텔|숙소|시내|집|얼마|어디|언제|몇|여기|거기|공항|비앤비|목적지|도심|시간|시|분|명|개|터미널|내일|오늘|모레|아침|저녁|오전|오후|새벽|밤|역)$/u,
  ja: /^(?:ホテル|宿|市内|何|空港|駅|目的地|場所|都心|ターミナル|明日|今日|人|名|時)|(?:ホテル|駅|時|名|人)$/u,
  zh: /^(?:了|达|達|酒店|市区|市區|市内|市內|市中心|机场|機場|哪|多少|民宿|目的地|宾馆|賓館|旅馆|旅館|的|时|時|我|你|韩国|韓國|\d)/u,
};
const namesArea = value => WHICH_AREA.concat(WHICH_AIRPORT).some(([, words]) => words.test(value));
function unknownPlace(text, areaNamed) {
  const named = [
    ...[...text.matchAll(/\b(?:to|into|To|for) (?:the |my |our )?([A-Z][\w'’-]*(?: [A-Z][\w'’-]*)*)/g)].map(([, place]) => !ANYWHERE.en.test(place) && place),
    ...[...text.matchAll(/([가-힣]{2,}) ?까지/gu)].map(([, place]) => !ANYWHERE.ko.test(place) && place),
    ...[...text.matchAll(/([\p{Script=Han}\p{Script=Katakana}ー]{2,})まで/gu)].map(([, place]) => !ANYWHERE.ja.test(place) && place),
    ...[...text.matchAll(/(?:到|去|至)([\p{Script=Han}]{2,8})/gu)].map(([, place]) => !ANYWHERE.zh.test(place) && place),
  ].filter(Boolean);
  const airport = [...text.matchAll(/\b([A-Z][a-z]+) (?:International )?Airport/g)].some(([, name]) => !namesArea(name) && !/^(?:The|An?|Any|Your|Which|From|At|To|Is|Does|International|Korea|Free|Private|About)$/.test(name));
  return airport || (!areaNamed && named.some(place => !namesArea(place)));
}
// The table holds rides from the airport. A ride to the airport is priced on the page.
const TO_AIRPORT = wide([
  '\\bto (?:the )?(?:\\w+ ){0,3}(?:airport|ICN|GMP|T[12]\\b|terminal)|\\bairport drop|\\bdrop(?:ped)?[ -]?off at .{0,20}airport|\\bto (?:incheon|gimpo|gimhae)\\b(?! (?:city|hotel))',
  '공항(?:으로|까지|에) ?(?:가|데려|모셔|이동|얼마|태워)|공항(?:까지|행)|샌딩|(?:인천|김포|김해)(?:으로|까지)', '空港(?:まで|へ|行き)|(?:仁川|金浦|金海)(?:まで|へ)', '(?:去|到|送|至).{0,6}(?:机场|機場)|送机|送機',
]);
// A ride that begins at the airport. "Pick us up at the hotel and take us to the airport" is none.
const FROM_AIRPORT = wide([
  '\\bfrom (?:the )?(?:(?!to\\b|and\\b|until\\b|till\\b)\\w+ ){0,3}(?:airport|ICN|GMP|incheon|gimpo|gimhae|T[12]\\b|terminal)|\\bpick(?:ed|ing)?[ -]?(?:us |me )?up (?:at|from|in) (?:the )?(?:\\w+ ){0,2}(?:airport|ICN|GMP|T[12]\\b|terminal)|\\bairport pick',
  '(?:공항|인천|김포|김해|제주|터미널)에서|공항 ?픽업', '(?:空港|仁川|金浦|金海)(?:から|で|(?:まで|に|へ)お?迎え)|空港お?迎え', '(?:从|從)[^到去至]{0,6}(?:机场|機場)|(?:机场|機場)接|接机|接機',
]);

const PRICE = {
  en: 'Airport pickup from {airport} to {area} starts at {won} (about US${usd}) per van, one way, for up to 7 guests. A pickup between 18:00 and 05:59 costs {num:extra_charges.night_surcharge_percent}% more.',
  ko: '{airport}에서 {area}까지 공항 픽업은 차량 1대(최대 7명) 편도 {won}(약 US${usd})부터입니다. 18:00부터 05:59 사이에 타시면 {num:extra_charges.night_surcharge_percent}%가 더해집니다.',
  ja: '{airport}から{area}までの空港送迎は、車1台（最大7名）片道{won}（約US${usd}）からです。18:00から05:59までのご乗車は{num:extra_charges.night_surcharge_percent}%加算されます。',
  zh: '从{airport}到{area}的机场接机，每辆车（最多7人）单程{won}（约US${usd}）起。18:00至05:59之间上车加收{num:extra_charges.night_surcharge_percent}%。',
};
export const ASK_ROUTE = {
  en: 'Which airport do you arrive at, where are you going, and how many people and bags do you have?',
  ko: '어느 공항에 도착하시고, 어디로 가시고, 몇 분과 짐 몇 개인지 알려 주시겠어요?',
  ja: 'ご到着の空港、行き先、人数とお荷物の数を教えていただけますか。',
  zh: '请问您到达哪个机场、要去哪里、有几位客人和几件行李？',
};
export const BOOK_CHARTER = {
  en: 'You can book it at cocotripkr.com/charter. How many people and bags do you have?',
  ko: '예약은 cocotripkr.com/charter 에서 하실 수 있습니다. 몇 분이고 짐은 몇 개인가요?',
  ja: 'ご予約は cocotripkr.com/charter で承ります。人数とお荷物の数を教えていただけますか。',
  zh: '您可以在 cocotripkr.com/charter 预订。请问有几位客人、几件行李？',
};
const BOOK_ONLY = {
  en: 'You can book it at cocotripkr.com/charter.', ko: '예약은 cocotripkr.com/charter 에서 하실 수 있습니다.',
  ja: 'ご予約は cocotripkr.com/charter で承ります。', zh: '您可以在 cocotripkr.com/charter 预订。',
};
const LARGER = {
  en: 'More than 7 guests need a larger vehicle at a higher price. You can choose it and book at cocotripkr.com/charter.',
  ko: '7명이 넘으면 더 큰 차량이 필요하고 요금도 올라갑니다. cocotripkr.com/charter 에서 차량을 골라 예약하실 수 있습니다.',
  ja: '7名を超える場合は大きい車両が必要で、料金も上がります。cocotripkr.com/charter で車両を選んでご予約いただけます。',
  zh: '超过7人需要更大的车型，价格也更高。您可以在 cocotripkr.com/charter 选择车型并预订。',
};
/** More than the largest vehicle with a price of its own takes (CAR-1): a bus, and a person quotes it. */
const BUS = {
  en: 'For more than 15 guests we quote a bus individually. Please write the date, time, route, and the number of guests and bags here, and our team will quote it for you.',
  ko: '15명이 넘으면 버스로 따로 견적해 드립니다. 날짜, 시간, 경로, 인원, 짐 개수를 여기에 적어 주세요. 담당자가 견적해 드리겠습니다.',
  ja: '15名を超える場合は、バスを個別にお見積もりします。日付、時間、ルート、人数、お荷物の数をこちらにお書きください。担当者がお見積もりします。',
  zh: '超过15人时，我们会为大巴单独报价。请在这里写下日期、时间、路线、人数和行李件数，由工作人员为您报价。',
};
const HOW_MANY_BAGS = {
  en: 'You can book it at cocotripkr.com/charter. How many bags do you have, and how large are they?', ko: '예약은 cocotripkr.com/charter 에서 하실 수 있습니다. 짐은 몇 개이고 얼마나 큰가요?',
  ja: 'ご予約は cocotripkr.com/charter で承ります。お荷物の数と大きさを教えていただけますか。', zh: '您可以在 cocotripkr.com/charter 预订。请问有几件行李、多大？',
};
const HOW_MANY_PEOPLE = {
  en: 'You can book it at cocotripkr.com/charter. How many people are you, children included?', ko: '예약은 cocotripkr.com/charter 에서 하실 수 있습니다. 아이까지 모두 몇 분이신가요?',
  ja: 'ご予約は cocotripkr.com/charter で承ります。お子様も含めて何名様ですか。', zh: '您可以在 cocotripkr.com/charter 预订。请问包括小孩一共几位？',
};
const EN_NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const KO_NUMBERS = ['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두', '열세', '열네', '열다섯', '열여섯'];
const HAN_NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六'];
const inDigits = text => text.normalize('NFKC')
  .replace(new RegExp(`\\b(?:${[...EN_NUMBERS].reverse().join('|')})\\b`, 'giu'), word => String(EN_NUMBERS.indexOf(word.toLowerCase()) + 1))
  .replace(new RegExp(`(?<![가-힣])(${[...KO_NUMBERS].reverse().join('|')}) ?(?=명|분(?!쯤|\\s?(?:후|뒤|전|정도|동안|거리))|사람|개)`, 'gu'), (_all, word) => String(KO_NUMBERS.indexOf(word) + 1))
  .replace(/两|兩/gu, '二').replace(/(十[一二三四五六]?|[一二三四五六七八九])(?= ?(?:名|人|位|个|個|件))/gu, word => String(HAN_NUMBERS.indexOf(word) + 1));
const GROWN = /(\d{1,3}) ?(?:adults?|grown[- ]?ups?|(?:个|個|位|名)?(?:大人|成人))|(?:어른|성인|대인|大人|成人)[은는이가は ]*(\d{1,3})/giu;
const YOUNG = /(\d{1,3}) ?(?:(?:small |young |little )?(?:kids?|child(?:ren)?|infants?|bab(?:y|ies)|toddlers?|teen(?:ager)?s?)|(?:个|個|位|名)?(?:小孩|孩子|儿童|兒童|婴儿|嬰兒))|(?:아이|어린이|소아|아기|유아|청소년|초등학생|子供|子ども|こども|幼児|小孩|孩子|儿童)[은는이가は ]*(\d{1,3})/giu;
const ALL = /(\d{1,3}) ?(?:people|persons?|pax|guests?|passengers?|travell?ers?|of us|명|인(?!천|치|승)|名|(?:个|個)?人(?!乗)|位)|(?:group|family|party) of (\d{1,3})/giu;
/** How many come along, children included; 0 = the message does not say. */
export function peopleIn(value) {
  const text = inDigits(value);
  const count = words => [...text.matchAll(words)].reduce((sum, [, before, after]) => sum + Number(before || after), 0);
  const all = Math.max(0, ...[...text.matchAll(ALL)].map(([, before, after]) => Number(before || after)));
  return Math.max(all, count(GROWN) + count(YOUNG));
}
const SAYS_BAGS = /\d ?(?:x ?)?(?:\w+ ){0,2}(?:bags?|suitcases?|luggages?|cases)\b|\b(?:no|without) (?:bags?|luggage)\b|(?:짐|캐리어|가방)(?:은|는|이|가)? ?(?:\d|없)|\d ?개|荷物(?:は|が)?(?:\d|な)|\d ?(?:個|件)|没有?行李|行李\d/iu;
// The table holds the price of the van for 7. A guest who names another vehicle must not read it as the price of that one.
const OTHER_VEHICLE = wide(['\\b(?:sprinter|solati|bus(?!iness)|buses|minibus|coach|captain|limo\\w*|sedan|vip van)\\b', '스프린터|쏠라티|솔라티|버스|캡틴|리무진|세단|7인승', 'スプリンター|バス(?!ターミナル)|キャプテン|リムジン|セダン', '斯宾特|斯賓特|奔驰|奔馳|大巴|中巴|巴士|商务座|航空座椅|轿车']);
/** The lowest price of the concert van, from the zone of Seoul. The venue decides the rest. */
const CONCERT = {
  en: 'The Concert Private Van costs from {krw:concert_van.zones.seoul.price_return} for the ride back after the show, or from {krw:concert_van.zones.seoul.price_roundtrip} for the round trip, per van for 1 to 7 people. The price depends on the venue: choose your concert at cocotripkr.com/charter to see it.',
  ko: '콘서트 전용 밴은 차량 1대(1~7명)에 공연 뒤 귀가만 {krw:concert_van.zones.seoul.price_return}부터, 왕복은 {krw:concert_van.zones.seoul.price_roundtrip}부터입니다. 공연장에 따라 값이 다르니 cocotripkr.com/charter 에서 공연을 고르시면 보입니다.',
  ja: 'コンサート専用バンは車1台（1～7名）で、公演後のお帰りのみ{krw:concert_van.zones.seoul.price_return}から、往復{krw:concert_van.zones.seoul.price_roundtrip}からです。料金は会場により異なり、cocotripkr.com/charter でコンサートを選ぶと表示されます。',
  zh: '演唱会专车每辆车（1至7人），散场后单程{krw:concert_van.zones.seoul.price_return}起，往返{krw:concert_van.zones.seoul.price_roundtrip}起。价格因场馆而异，在 cocotripkr.com/charter 选择演唱会即可查看。',
};
export const SEE_CHARTER = {
  en: 'You see the price and can book at cocotripkr.com/charter. If no price appears, write the date, time, route, and the number of guests and bags here, and our team will quote it for you.',
  ko: '가격은 cocotripkr.com/charter 에서 바로 보시고 예약하실 수 있습니다. 가격이 나오지 않으면 날짜, 시간, 경로, 인원, 짐 개수를 여기에 적어 주세요. 담당자가 견적해 드리겠습니다.',
  ja: '料金は cocotripkr.com/charter ですぐにご確認いただけ、ご予約もできます。料金が出ない場合は、日付、時間、ルート、人数、お荷物の数をこちらにお書きください。担当者がお見積もりします。',
  zh: '价格可在 cocotripkr.com/charter 直接查看并预订。如果没有显示价格，请在这里写下日期、时间、路线、人数和行李件数，由工作人员为您报价。',
};
export const SEE_TOURS = {
  en: 'You see the open dates and can book at cocotripkr.com/tours. If your date or group does not fit, write the date and the number of guests here, and our team will check.',
  ko: '가능한 날짜는 cocotripkr.com/tours 에서 보시고 바로 예약하실 수 있습니다. 날짜나 인원이 맞지 않으면 여기에 적어 주세요. 담당자가 확인하겠습니다.',
  ja: '空いている日は cocotripkr.com/tours でご確認のうえ、そのままご予約いただけます。日付や人数が合わない場合は、こちらにお書きください。担当者が確認します。',
  zh: '可选日期可在 cocotripkr.com/tours 查看并直接预订。如果日期或人数不合适，请写在这里，由工作人员确认。',
};
const TOURS_FROM = {
  en: 'Our day tours start at {won} (about US${usd}) per van, for up to 7 guests.',
  ko: '당일 투어는 차량 1대(최대 7명) {won}(약 US${usd})부터입니다.',
  ja: '日帰りツアーは車1台（最大7名）{won}（約US${usd}）からです。',
  zh: '一日游每辆车（最多7人）{won}（约US${usd}）起。',
};
const PICK_DATE = {
  en: 'You can pick a date at cocotripkr.com/tours.', ko: '날짜는 cocotripkr.com/tours 에서 고르실 수 있습니다.',
  ja: '日付は cocotripkr.com/tours でお選びいただけます。', zh: '日期可在 cocotripkr.com/tours 选择。',
};
/** Under AIR-1, which says where we pick up and not when. */
const NIGHT = {
  en: 'We also drive at night: pickups between 18:00 and 05:59 cost {num:extra_charges.night_surcharge_percent}% more.',
  ko: '밤에도 운행합니다. 18:00부터 05:59 사이에 타시면 {num:extra_charges.night_surcharge_percent}%가 더해집니다.',
  ja: '夜間も運行しています。18:00から05:59までのご乗車は{num:extra_charges.night_surcharge_percent}%加算されます。',
  zh: '夜间也提供服务，18:00至05:59之间上车加收{num:extra_charges.night_surcharge_percent}%。',
};
const SHOW_WORDS = wide(['\\b(?:concerts?|inspire|kspo|gocheok|kintex|fan ?meet\\w*)\\b', '콘서트|공연|인스파이어|팬미팅|고척|체조경기장', 'コンサート|ライブ|公演|ファンミ', '演唱会|演唱會|演出|见面会|見面會']);
const CHARTER_WORDS = wide(['\\b(?:charter|private (?:van|car)|van with (?:a )?driver)\\b', '차터|대절|렌트|차량 ?(?:이용|예약|견적|가격|요금)', 'チャーター|貸切|貸し切り', '包车|包車']);
const TOUR_WORDS = wide(['\\b(?:tours?|day ?trips?)\\b', '투어', 'ツアー', '一日游|一日遊|行程|夜游|夜遊']);

// A tour that the guest names, for a message that no AI read. Gyeongju is missing on purpose: two tours go there.
const NAMED_TOUR = [
  ['PRICE-DMZ', wide(['\\bdmz\\b', '비무장'])], ['PRICE-NAMI-CHUNCHEON', wide(['\\bnami\\b', '남이섬', '南怡'])], ['PRICE-DANYANG-DAY', wide(['\\bdanyang\\b', '단양', '丹陽|丹阳'])], ['PRICE-SEOUL-SUBURB', wide(['\\bganghwa\\b', '강화', '江華|江华'])],
  ['PRICE-SEORAKSAN-SOKCHO', wide(['\\b(?:seorak\\w*|sokcho)\\b', '설악|속초', '雪岳|雪嶽|束草'])], ['PRICE-SUWON-FOLK-VILLAGE', wide(['\\bfolk village\\b|\\bsuwon\\b', '민속촌|수원', '民俗村|水原'])],
];

/**
 * The alert did not go out, so no sentence may speak of our team (withoutPromises in support-chat.js). What is true with nobody there stays:
 * whole paragraphs of these, and single sentences of those.
 */
export const PARAGRAPHS_ALONE = new Set([CHANGE_SHORT, MONEY_BACK, BACK]);
export const SENTENCES_ALONE = new Set([CANCEL_SHORT, SEE_CHARTER, SEE_TOURS, REFUND_LATE]);

const LANGS = ['en', 'ko', 'ja', 'zh'];
const AT = { en: 0, ko: 1, ja: 2, zh: 3 };
/** @returns {{ en: string, ko: string, ja: string, zh: string }|null} null when the price table has no such value: then no sentence about it goes out */
function filled(texts, values = {}) {
  const spec = loadInquiryPricingSpec();
  const block = {};
  for (const lang of LANGS) {
    const own = Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, Array.isArray(value) ? value[AT[lang]] : value), texts[lang]);
    block[lang] = fillManualText(own, spec);
    if (!block[lang]) return null;
  }
  return block;
}
const money = row => ({ won: `₩${row.amountKRW.toLocaleString('en-US')}`, usd: String(row.amountUSD) });

/**
 * The price of an airport pickup, out of the one price table. known = the message names a route of the table.
 * @returns {{ block: object, known: boolean }|null} null = the table cannot answer it (another town, a ride to the airport)
 */
export function airportPrice(text) {
  if (ELSEWHERE.test(text) || (TO_AIRPORT.test(text) && !FROM_AIRPORT.test(text))) return null;
  const rows = new Map(buildWhatsAppDraftFacts().filter(row => row.kind === 'airport').map(row => [row.key, row]));
  // "Busan airport to Busan": the name of the airport is no destination.
  const airport = WHICH_AIRPORT.find(([, words]) => words.test(text))?.[0];
  const place = text.replace(wide(['\\bbusan (?:international )?airport', '부산 ?공항', '釜山(?:国際|國際|国际)?(?:空港|机场|機場)']), ' ');
  const area = WHICH_AREA.find(([, words]) => words.test(place))?.[0];
  if (unknownPlace(text, Boolean(area))) return null;
  const key = area ? ROW[airport || 'ICN'][area] : FIRST_ROW[airport || 'ICN'];
  // HELD_PRICES: the booking page counts these roads in another way, so nobody reads a number until the two are the same.
  const row = key && !HELD_PRICES.includes(key) && rows.get(key);
  if (!row) return null;
  const known = Boolean(area && airport);
  const block = filled(PRICE, { airport: AIRPORTS[AREAS[key][0]], area: AREAS[key][1], ...money(row) });
  return block && { block, known };
}
function toursFrom() {
  const [lowest] = buildWhatsAppDraftFacts().filter(row => row.kind === 'tour' && CHAT_PRICE_TOURS.includes(row.key)).sort((a, b) => a.amountKRW - b.amountKRW);
  return lowest ? filled(TOURS_FROM, money(lowest)) : null;
}

// ── 물은 것에 맞는 덩어리 ──
const COMMON = new Set(['about', 'after', 'also', 'before', 'booking', 'could', 'does', 'from', 'have', 'here', 'just', 'like', 'many', 'much', 'need', 'please', 'that', 'their', 'there', 'they', 'this', 'tour', 'tours', 'want', 'what', 'when', 'where', 'which', 'will', 'with', 'would', 'your', 'ours', 'then', 'than', 'some', 'take', 'time', 'know', 'guest', 'guests', 'the', 'and', 'for', 'are', 'you', 'our', 'can', 'not', 'was', 'has', 'had', 'how', 'who', 'any', 'all', 'per', 'but', 'its', 'van', 'day', 'way', 'get', 'one', 'out', 'too', 'she', 'his', 'her', 'did', 'got', 'price'].map(word => word.slice(0, 5)));
/** Endings and words that stand in nearly every sentence of ours. */
const COMMON_PAIRS = new Set(['습니', '니다', '합니', '입니', '됩니', '있습', '없습', '으시', '시면', '에서', '까지', '부터', '있나', '나요', '세요', '해요', '어요', '하실', '하시', '투어', '예약', '차량', '가격', 'ツア', 'アー', '予約', '料金', '预订', '行程', '价格']);
/** Word stems of a text: the first letters of a Latin word, pairs of letters in Korean, Japanese and Chinese. */
function stems(text) {
  const found = new Set();
  for (const [word] of String(text).toLowerCase().matchAll(/[a-z0-9]{3,}|\d{1,2}(?=:)/g)) if (!COMMON.has(word.slice(0, 5))) found.add(word.slice(0, 5));
  for (const [run] of String(text).matchAll(/[\p{Script=Hangul}\p{Script=Han}\p{Script=Katakana}ー]{2,}/gu)) for (let at = 0; at + 2 <= run.length; at += 1) if (!COMMON_PAIRS.has(run.slice(at, at + 2))) found.add(run.slice(at, at + 2));
  return found;
}
/** The chunks that share the most words with the question, a rare word more than one that stands in every chunk. No word in common: as the manual has them. */
function ranked(parts, question, language) {
  const asked = stems(question);
  const own = parts.map(part => stems(part[language]));
  const spread = word => own.filter(set => set.has(word)).length;
  return parts.map((part, at) => ({ part, at, score: [...own[at]].filter(word => asked.has(word)).reduce((sum, word) => sum + 1 / spread(word) ** 2, 0) }))
    .sort((a, b) => b.score - a.score || a.at - b.at);
}
export const wordsOf = block => block.en.split(/\s+/).filter(Boolean).length;
const together = parts => Object.fromEntries(LANGS.map(lang => [lang, parts.map(part => part[lang]).join(lang === 'ja' || lang === 'zh' ? '' : ' ')]));

/**
 * AIR-6 and AIR-9 name the driving time to every area in one sentence. Whoever names one area reads the time to that one: the head of the sentence, the item
 * and the rest (the rush hour). The manual's own words, only fewer.
 */
const TIMES = new Set(['AIR-6', 'AIR-9']);
function onlyMyArea(item, question) {
  if (!TIMES.has(item.id)) return item;
  const asked = WHICH_AREA.filter(([, words]) => words.test(question)).map(([area]) => area);
  if (!asked.length) return item;
  const cut = {};
  let wanted;
  for (const lang of LANGS) {
    const [, head, list, tail] = /^(.+?[:：])\s*(.+?)([.。](?:\s|(?=[^\d])).*)$/su.exec(item[lang]) || [];
    if (!list) return item;
    const items = list.split(/(?<=minutes|분쯤|分|分钟)[,、，]\s*/u);
    wanted ||= items.map((text, at) => (asked.some(area => WHICH_AREA.find(([name]) => name === area)[1].test(text)) ? at : -1)).filter(at => at !== -1);
    if (!wanted.length || wanted.length > 2 || items.length <= Math.max(...wanted)) return item;
    cut[lang] = `${head}${lang === 'en' || lang === 'ko' ? ' ' : ''}${wanted.map(at => items[at]).join(lang === 'ja' ? '、' : lang === 'zh' ? '，' : ', ')}${tail}`;
    cut[`${lang}Count`] = items.length;
  }
  return LANGS.every(lang => cut[`${lang}Count`] === cut.enCount) ? { ...item, ...Object.fromEntries(LANGS.map(lang => [lang, cut[lang]])) } : item;
}
/** Entries whose chunks are a list of different tours or seasons: there the chunk that was asked about goes, not the first one. */
const LISTS = new Set(['TOUR-12', 'TOUR-18', 'TOUR-19', 'INFO-16']);
/** Which chunk of a list is which tour, by its name: the first chunk can name all of them in its opening words (TOUR-12 in Korean). */
const SEORAK = wide(['\\b(?:seorak\\w*|sokcho)\\b', '설악|속초', '雪岳|雪嶽|束草']);
const GYEONGJU = wide(['\\bgyeongju\\b', '경주', '慶州|庆州']);
const SUWON = wide(['\\b(?:suwon|folk village|hwaseong)\\b', '수원|민속촌', '水原|民俗村']);
const LIST_NAMES = {
  'TOUR-12': [wide(['\\bdanyang\\b', '단양', '丹陽|丹阳']), wide(['\\bganghwa\\b', '강화', '江華|江华']), GYEONGJU],
  'TOUR-18': [SEORAK, GYEONGJU, SUWON, wide(['\\b(?:snow|sled\\w*|starlight|winter)\\b', '눈썰매|별빛|겨울|스노위', '雪遊び|雪あそび|そり|冬|星明かり', '玩雪|雪橇|星光|冬'])],
  'TOUR-19': [SEORAK, wide(['\\b(?:dmz|paju)\\b', '비무장|파주', '坡州']), SUWON, GYEONGJU],
};
/** A chunk that belongs to the answer whenever the message has these words, whatever the room: the meeting place at another airport, a second child seat, what a guide costs. */
const CHUNK_TOO = {
  'AIR-2': [[1, wide(['\\b(?:domestic|gimpo|gimhae|busan|jeju|name ?(?:board|sign|plate))\\b', '국내선|김포|김해|부산|제주|팻말|피켓', '国内線|金浦|金海|釜山|済州|ネームボード|プラカード', '国内(?:航站|航班|线)|济州|接机牌|举牌'])]],
  'CAR-4': [[2, wide(['\\b(?:[2-9]|two|three|both|twins?|seats|tours?|concert)\\b', '[2-9] ?개|두 ?개|둘|투어|콘서트', '[2-9二两兩] ?[つ台個个]|2つ|ツアー|コンサート', '行程|一日游|演唱会'])]],
  'TOUR-3': [[1, ASKS_PRICE]],
};
/** What a guest must not miss: the food that nobody can promise, the passport for the DMZ, the full refund when we find no driver. Such an entry goes in any room. */
const ALWAYS = new Set(['FOOD-2', 'TOUR-10', 'CAR-6', 'CXL-4']);
/**
 * One paragraph for each entry. The first chunk of an entry is its answer and always goes; what else of it shares words with the question goes while there is
 * room. The model puts the most important entry first, so the first one always answers and a later one only when the reply stays short.
 */
const ROUTE_WORDS = new RegExp(`${AIRPORT.source}|\\bpick\\w*|\\bairport|픽업|이동|送迎|迎え|接机|接機|${WHICH_AREA.map(([, words]) => words.source).join('|')}`, 'giu');
function answersOf(items, question, language, room, { extra = false, over = 35, dropped = [] } = {}) {
  // Under a price the words of the ride itself ("airport pickup") ask for nothing more: where the driver waits goes only to whoever asks for that.
  const words = extra ? question.replace(ROUTE_WORDS, ' ') : question;
  const all = items.map(item => {
    // The closing days of the DMZ stand in both entries.
    const list = ranked(partsOf(onlyMyArea(item, question)), words, language).filter(one => !(item.id === 'TOUR-8' && one.at === 3 && items.some(other => other.id === 'TOUR-9')));
    const at = (LIST_NAMES[item.id] || []).flatMap((words, index) => (words.test(question) && list.length > index ? [index] : []));
    const named = at.map(index => list.find(one => one.at === index));
    if (named.length) return { item, first: named[0], must: named.slice(1), more: [] };
    if (LISTS.has(item.id)) return { item, first: list[0], must: [], more: list.slice(1).filter(one => one.score > 0 && one.score >= list[0].score / 2) };
    const must = (CHUNK_TOO[item.id] || []).flatMap(([index, words]) => (words.test(question) ? list.filter(one => one.at === index) : []));
    return { item, first: list.find(one => one.at === 0), must, more: list.filter(one => one.at !== 0 && !must.includes(one)) };
  });
  let left = room;
  const taken = [];
  all.forEach(({ item, first, must, more }, at) => {
    const own = { item, chunks: [first, ...must], more };
    // A guest who asks three things reads three answers. What the model picked beside them goes only while there is room, and staff hears of what was left out.
    const asked = [first, ...must, ...more].some(one => one.score > 0) || must.length > 0;
    const fits = wordsOf(first.part) <= left + (at === 1 && !extra ? over : 0);
    if (!ALWAYS.has(item.id) && (at > 0 || extra) && !asked && !(fits && !extra)) { dropped.push(item.id); return; }
    taken.push(own);
    left -= own.chunks.reduce((sum, one) => sum + wordsOf(one.part), 0);
    // What the guest asked about in the first entry goes before the second entry.
    if (at === 0) for (const next of more) if (next.score >= 1 && wordsOf(next.part) <= left + 10) { own.chunks.push(next); left -= wordsOf(next.part); }
  });
  for (const one of taken) for (const next of one.more) {
    if (!one.chunks.includes(next) && (next.score > 0 || taken.length === 1) && wordsOf(next.part) <= left) { one.chunks.push(next); left -= wordsOf(next.part); }
  }
  return taken.map(({ item, chunks: [first, ...rest] }) => ({ ...together([first, ...rest.sort((a, b) => a.at - b.at)].map(one => one.part)), id: item.id }));
}

/**
 * The judgement of composeChatReply as few blocks.
 * @param {{ text: string, earlier: string[], language: string, kept: object[], ids: string[], danger: object|null, unwell: boolean, urgent: boolean, waiting: boolean, here: boolean,
 *   changes: boolean, back: boolean, givenMoney: boolean, tax: object|null, lost: object|null, refundDays: object|null, quote: boolean, partial: boolean, unread: boolean, unjudged: boolean, personal: boolean, ill: boolean, inDanger: boolean, dropped: string[], entry: (id: string) => object, told: ''|'now'|'quiet', driver: object, driverIfSafe: object, team: (block: object) => boolean }} turn
 */
export function shortBlocks(turn) {
  const { text, earlier, language, ids, danger, urgent, waiting, here, changes, back, givenMoney, tax, lost, quote, team } = turn;
  let kept = turn.kept;
  // Words that can also mean a lost umbrella or a page that does not open, and the model found an answer: the answer, and 119 and 112 below it.
  const unsure = urgent && !danger && !turn.inDanger && !turn.unread && kept.length > 0;
  if (danger || (urgent && !unsure)) {
    // Whoever is threatened is not asked to stay where they are: the driver stands there only under "if everyone is safe".
    return [danger || URGENT, ...answersOf(kept.slice(0, 1), text, language, 25), ...(turn.cancels || WILL_NOT_BE_THERE.test(text) ? [CANCEL_SHORT] : []),
      ...(here ? [turn.unwell ? turn.driver : turn.driverIfSafe] : [])];
  }
  const cancels = changes && (turn.cancels || !turn.moves);
  const blocks = [];
  const after = [];

  // Prices. The guest's last message can be the answer to our own question ("Incheon to Hongdae, 4 people"), so then the one before says what it is about.
  const before = earlier.at(-1) || '';
  // Not for words about a body or a diet: "a safe restaurant in Seoul?" after a price is no answer to our question.
  const answersUs = !turn.personal && !ASKS_PRICE.test(text) && ASKS_PRICE.test(before) && AIRPORT.test(before) && WHICH_AREA.concat(WHICH_AIRPORT).some(([, words]) => words.test(text));
  const about = answersUs ? `${text}\n${WHICH_AIRPORT.some(([, words]) => words.test(text)) ? '' : before}` : text;
  // "How much is the pickup, and can I cancel?" asks both.
  const both = changes && ids.includes('QUOTE-1') && ASKS_PRICE.test(text);
  const wantsPrice = (!changes || both) && !back && !tax && (answersUs || ids.includes('QUOTE-1') || (ASKS_PRICE.test(text) && (quote || !kept.length)));
  const priced = kept.some(item => item.id.startsWith('PRICE-'));
  // "Incheon" is a city with a concert hall too: whoever asks about the concert van reads no price of the airport.
  const show = SHOW_WORDS.test(text) || kept[0]?.id.startsWith('SHOW-');
  const people = peopleIn(about);
  const otherVehicle = people > 7 || OTHER_VEHICLE.test(about);
  const route = !priced && !show && (!changes || both) && !back && AIRPORT.test(about) ? airportPrice(about) : null;
  // "I land at Incheon at 21:00, can you take us to Myeongdong?" asks for a ride on a route of the table: the price is the answer to that as well.
  const pickup = route && (wantsPrice ? ASKS_PRICE.test(about) || !kept.some(item => item.id === 'AIR-13') : route.known && quote && ids.some(id => id.startsWith('AIR-'))) && !otherVehicle ? route : null;
  // The price of the table is the one of the van for 7.
  const larger = !pickup && route && otherVehicle && wantsPrice ? (people > 15 ? BUS : people > 7 ? LARGER : null) : null;
  const concert = !pickup && wantsPrice && ASKS_PRICE.test(text) && (show || kept.some(item => item.id.startsWith('SHOW-'))) ? filled(CONCERT) : null;
  if (!kept.length && turn.unread && ASKS_PRICE.test(text) && TOUR_WORDS.test(text) && !changes && !back) {
    const named = NAMED_TOUR.filter(([, words]) => words.test(text));
    if (named.length === 1 && turn.entry(named[0][0])) kept = [turn.entry(named[0][0])];
  }
  if (pickup) {
    blocks.push(pickup.block);
    after.push(!pickup.known ? ASK_ROUTE : people && SAYS_BAGS.test(about) ? BOOK_ONLY : people ? HOW_MANY_BAGS : SAYS_BAGS.test(about) ? HOW_MANY_PEOPLE : BOOK_CHARTER);
    // What the price already says, or what only a booking needs.
    kept = kept.filter(item => !['AIR-1', 'AIR-5', 'AIR-10', 'AIR-11', 'CHAR-3', 'CHAR-4', 'CHAR-7'].includes(item.id));
  } else if (larger) {
    after.push(larger);
  } else if (concert) {
    blocks.push(concert);
    kept = kept.filter(item => item.id !== 'SHOW-1');
  } else if (answersUs || ids.includes('QUOTE-1') || (quote && ASKS_PRICE.test(text)) || (turn.unread && ASKS_PRICE.test(text) && !kept.length && CHARTER_WORDS.test(text) && !TOUR_WORDS.test(text) && !changes && !back)) {
    const tour = !kept.some(item => /^(?:AIR|CHAR|SHOW)-/.test(item.id)) && (TOUR_WORDS.test(text) || kept.some(item => /^(?:TOUR|PRICE)-/.test(item.id)));
    const from = tour && ASKS_PRICE.test(text) && !kept.length ? toursFrom() : null;
    if (from) blocks.push(from);
    after.push(tour ? SEE_TOURS : SEE_CHARTER);
  } else if (kept.some(item => item.id.startsWith('PRICE-'))) after.push(PICK_DATE);
  if (!pickup && kept.some(item => item.id === 'AIR-1')) {
    kept = kept.filter(item => item.id !== 'AIR-11');
    const night = filled(NIGHT);
    if (night) after.unshift(night);
  }

  // "You found no driver, do I get my money back?": the entry with the full refund stands above the usual rule.
  if (changes && ids.includes('CXL-4') && turn.entry('CXL-4')) kept = [turn.entry('CXL-4'), ...kept];
  if (changes) after.push(...(turn.refundDays ? [turn.refundDays, REFUND_LATE] : [cancels ? CANCEL_SHORT : CHANGE_SHORT]));
  else if (kept.length ? WILL_NOT_BE_THERE.test(text) : CANNOT_COME.test(text) || (LATE.test(text) && TOMORROW.test(text))) after.push(CANCEL_SHORT);
  else if (back) after.push(lost ? answersOf([lost], text, language, 0)[0] : NAMES_MONEY.test(text) ? MONEY_BACK : BACK);
  else if (givenMoney && !kept.length && !blocks.length && !after.length) after.push(MONEY);
  // "Two more hours with the van tonight" has the words of a guest who stands there, and waits for nobody.
  if (waiting && kept.some(item => ['CHAR-2', 'TOUR-15'].includes(item.id))) after.push(TOLD);
  else if (waiting) { after.push(unsure ? turn.driver : WAITING); kept = kept.filter(item => item.id !== 'MEET-5'); }
  else if (here) after.push(turn.driver);

  const used = [...blocks, ...after].reduce((sum, block) => sum + wordsOf(block), 0);
  const answers = answersOf([...(tax ? [tax] : []), ...kept], text, language, Math.max(25, Math.min(ENOUGH_WORDS, SHORT_WORDS - used)), { extra: Boolean(pickup || concert), over: after.includes(WAITING) ? 0 : 35, dropped: turn.dropped });
  // A link stands there once.
  const linked = block => ['cocotripkr.com/charter', 'cocotripkr.com/tours'].some(link => block.en.includes(link) && answers.some(answer => answer.en.includes(link)));
  blocks.push(...answers, ...after.filter(block => ![SEE_CHARTER, SEE_TOURS, PICK_DATE].includes(block) || !linked(block)));

  // A person answers, and nothing above says so yet.
  if (!blocks.length) blocks.push(turn.told === 'now' ? TOLD : HAND);
  else if ((turn.partial || unsure || turn.dropped.length) && turn.told !== 'quiet' && !pickup && !blocks.some(team)) blocks.push(turn.told === 'now' ? TOLD : HAND_REST);
  if (unsure) blocks.push(IF_UNWELL);
  if (turn.unread && (turn.unjudged || turn.ill || ILL_NOW.test(text))) blocks.push(IF_UNWELL);
  return blocks;
}
