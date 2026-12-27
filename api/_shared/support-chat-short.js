/**
 * 짧은 답 (2026-12-27, 태윤 님이 보낸 화면: "How much is airport pickup?"에 값 없이 여섯 문단이 갔다).
 *
 * 무엇을 답할지(담당자를 부를지, 취소 문의인지, 위험한지)는 support-chat.js 의 composeChatReply 가 그대로 정한다. 이 파일은 그 판단을 글로 옮기는 방법만 다르다:
 *   1. 첫 줄이 물은 것에 답한다.
 *   2. 모두 60단어쯤. 긴 매뉴얼 항목은 물은 것에 맞는 덩어리만 보낸다(support-manual-parts.js).
 *   3. 취소 규칙은 취소·변경·환불을 물을 때만, 119·112 는 위험할 때와 아무도(AI 도) 읽지 않은 글에만, 근무 시간은 사람이 답해야 할 때만.
 *   4. 값을 물으면 값을 말한다. 공항 값은 가격표(api/_pricing_spec.json)에서 읽고, 여기에 숫자를 적지 않는다. 길을 모르면 하나만 되묻는다.
 * 손님 안내 사실은 매뉴얼과 가격표에만 있다. 여기 있는 것은 이어 주는 말과, 취소 규칙을 줄인 한 문단이다.
 */
import { loadInquiryPricingSpec } from './inquiry-quote.js';
import { fillManualText } from './support-manual.js';
import { partsOf } from './support-manual-parts.js';
import { AIRPORTS, AREAS, CHAT_PRICE_TOURS } from './support-manual-prices.js';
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
  en: 'If anyone is unwell or in danger right now, please call 119 first.',
  ko: '지금 아프시거나 위험한 상황이면 먼저 119에 전화해 주세요.',
  ja: '今、体調が悪い方や危険がある場合は、まず119にお電話ください。',
  zh: '如果现在有人不舒服或有危险，请先拨打119。',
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
  en: 'Cancel a tour or vehicle booking 24 hours or more before the start (Korea time) and you get a full refund. After that there is no refund. You can cancel in My Page or with the link in your confirmation email.\n\nIs the reason the weather, a cancelled flight or show, an illness or a wrong charge? Write it here, and our team decides.',
  ko: '투어와 차량 예약은 시작 24시간 전(한국 시각)까지 취소하시면 전액 환불되고, 그 뒤에는 환불되지 않습니다. 마이페이지나 예약 확인 메일의 링크에서 취소하실 수 있습니다.\n\n날씨, 항공편이나 공연 취소, 질병, 잘못된 결제가 이유라면 여기에 적어 주세요. 담당자가 보고 정합니다.',
  ja: 'ツアーと車のご予約は、開始の24時間前（韓国時間）までのキャンセルで全額返金します。それ以降は返金できません。マイページ、または予約確認メールのリンクからキャンセルできます。\n\n天候、欠航、公演の中止、病気、誤った決済が理由の場合は、こちらにお書きください。担当者が個別に判断します。',
  zh: '行程和用车预订在开始前24小时（韩国时间）之前取消，可全额退款；之后不予退款。您可以在“我的页面”或预订确认邮件中的链接取消。\n\n如果原因是天气、航班或演出取消、生病或错误扣款，请写在这里，由工作人员逐一判断。',
};
/** CHG-1 to CHG-3 in one paragraph. */
export const CHANGE_SHORT = {
  en: 'You can move a tour, charter or airport transfer to another open date free of charge until 24 hours before the start (Korea time), in My Page or with the link in your confirmation email.\n\nFor anything else (a later change, the concert van, the number of guests, the pickup place), write the change here and our team will check it.',
  ko: '투어, 차터, 공항 이동은 시작 24시간 전(한국 시각)까지 비어 있는 다른 날로 무료로 바꾸실 수 있습니다. 마이페이지나 예약 확인 메일의 링크에서 하시면 됩니다.\n\n그 밖의 변경(24시간 안쪽, 콘서트 전용 밴, 인원, 픽업 장소)은 여기에 적어 주시면 담당자가 확인하겠습니다.',
  ja: 'ツアー、チャーター、空港送迎は、開始の24時間前（韓国時間）まで、空いている別の日に無料で変更できます。マイページ、または予約確認メールのリンクから変更してください。\n\nそのほかの変更（24時間以内、コンサート専用バン、人数、お迎え場所）は、こちらにお書きいただければ担当者が確認します。',
  zh: '行程、包车和机场接送在开始前24小时（韩国时间）之前，可以免费改到其他有空位的日期，请在“我的页面”或预订确认邮件中的链接操作。\n\n其他变更（不足24小时、演唱会专车、人数、上车地点）请写在这里，由工作人员确认。',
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
const CANNOT_COME = /(?:can ?not|can['’]?t|won['’]?t|unable to|not able to|not going to) (?:\w+ )?(?:make|come|join|attend|go|be there)\b|못 ?(?:가|갈|갑|올|옵|타|탈|탑|참)|行けな|行けませ|間に合わな|間に合いませ|参加できな|参加できませ|去不了|来不了|來不了|赶不上|趕不上|参加不了/iu;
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
  '\\b(?:daegu|daejeon|gyeongju|jeonju|gwangju|yeosu|andong|danyang|ulsan|pohang|mokpo|cheongju|wonju|paju|dmz|songdo|ilsan|bundang|seogwipo|jungmun|high1|vivaldi|cheonan|gunsan|suncheon|tongyeong|geoje|jinju|changwon|everland|osan|pyeongtaek|cruise|port)\\b',
  '대구|대전|경주|전주|광주|여수|안동|단양|울산|포항|목포|청주|원주|파주|송도|일산|분당|서귀포|중문|하이원|비발디|천안|군산|순천|통영|거제|진주|창원|에버랜드|오산|평택|항구|크루즈',
  '大邱|大田|慶州|庆州|全州|光州|麗水|丽水|安東|安东|丹陽|丹阳|蔚山|浦項|浦项|木浦|坡州|松島|松岛|西帰浦|西归浦|中文(?:観光|旅游)',
]);
// The table holds rides from the airport. A ride to the airport is priced on the page.
const TO_AIRPORT = wide([
  '\\bto (?:the )?(?:\\w+ ){0,3}(?:airport|ICN|GMP|T[12]\\b|terminal)|\\bairport drop|\\bdrop(?:ped)?[ -]?off at .{0,20}airport|\\bto (?:incheon|gimpo|gimhae)\\b(?! (?:city|hotel))',
  '공항(?:으로|까지|에) ?(?:가|데려|모셔|이동|얼마|태워)|공항(?:까지|행)|샌딩|(?:인천|김포|김해)(?:으로|까지)', '空港(?:まで|へ|行き)|(?:仁川|金浦|金海)(?:まで|へ)', '(?:去|到|送|至).{0,6}(?:机场|機場)|送机|送機',
]);
// A ride that begins at the airport. "Pick us up at the hotel and take us to the airport" is none.
const FROM_AIRPORT = wide([
  '\\bfrom (?:the )?(?:\\w+ ){0,3}(?:airport|ICN|GMP|incheon|gimpo|gimhae|T[12]\\b|terminal)|\\bpick(?:ed|ing)?[ -]?(?:us |me )?up (?:at|from|in) (?:the )?(?:\\w+ ){0,2}(?:airport|ICN|GMP|T[12]\\b|terminal)|\\bairport pick',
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
const moreThanSeven = text => [...text.matchAll(/(?<!\d)(\d{1,2}) ?(?:people|persons?|pax|adults?|guests?|passengers?|of us|명|인(?!천|치)|名|人|位)/giu)].some(([, count]) => Number(count) > 7);
const SAYS_HOW_MANY = /\d ?(?:people|persons?|pax|adults?|guests?|kids|children|bags?|suitcases?|luggage|large|big|명|인|분|개|名|個|人|位|件|个)/iu;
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
export const PARAGRAPHS_ALONE = new Set([CANCEL_SHORT, CHANGE_SHORT, MONEY_BACK, BACK]);
export const SENTENCES_ALONE = new Set([SEE_CHARTER, SEE_TOURS, REFUND_LATE]);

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
  const key = area ? ROW[airport || 'ICN'][area] : FIRST_ROW[airport || 'ICN'];
  const row = key && rows.get(key);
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
const COMMON = new Set(['about', 'after', 'also', 'before', 'booking', 'could', 'does', 'from', 'have', 'here', 'just', 'like', 'many', 'much', 'need', 'please', 'that', 'their', 'there', 'they', 'this', 'tour', 'tours', 'want', 'what', 'when', 'where', 'which', 'will', 'with', 'would', 'your', 'ours', 'then', 'than', 'some', 'take', 'time', 'know', 'guest', 'guests'].map(word => word.slice(0, 5)));
/** Word stems of a text: the first letters of a Latin word, pairs of letters in Korean, Japanese and Chinese. */
function stems(text) {
  const found = new Set();
  for (const [word] of String(text).toLowerCase().matchAll(/[a-z0-9]{3,}|\d{1,2}(?=:)/g)) if (!COMMON.has(word.slice(0, 5))) found.add(word.slice(0, 5));
  for (const [run] of String(text).matchAll(/[\p{Script=Hangul}\p{Script=Han}\p{Script=Katakana}ー]{2,}/gu)) for (let at = 0; at + 2 <= run.length; at += 1) found.add(run.slice(at, at + 2));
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
/**
 * One paragraph for each entry. The first chunk of an entry is its answer and always goes; what else of it shares words with the question goes while there is
 * room. The model puts the most important entry first, so the first one always answers and a later one only when the reply stays short.
 */
function answersOf(items, question, language, room, extra = false, over = 35) {
  const all = items.map(item => {
    const list = ranked(partsOf(onlyMyArea(item, question)), question, language);
    return LISTS.has(item.id) ? { item, first: list[0], more: list.slice(1).filter(one => one.score > 0 && one.score >= list[0].score / 2) }
      : { item, first: list.find(one => one.at === 0), more: list.filter(one => one.at !== 0) };
  });
  let left = room;
  const taken = [];
  all.forEach(({ item, first, more }, at) => {
    // The first line is there already: only an entry that shares words with the question.
    if (extra && !first.score) return;
    // Two questions in one message are common, so the second answer may go over the room; extra = the first line is already there.
    if ((at > 0 || extra) && wordsOf(first.part) > left + (at === 1 && !extra ? over : 0)) return;
    const own = { item, chunks: [first], more };
    taken.push(own);
    left -= wordsOf(first.part);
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
 *   changes: boolean, back: boolean, givenMoney: boolean, tax: object|null, lost: object|null, refundDays: object|null, quote: boolean, partial: boolean, unread: boolean, unjudged: boolean, entry: (id: string) => object, told: ''|'now'|'quiet', driver: object, driverIfSafe: object, team: (block: object) => boolean }} turn
 */
export function shortBlocks(turn) {
  const { text, earlier, language, ids, danger, urgent, waiting, here, changes, back, givenMoney, tax, lost, quote, team } = turn;
  let kept = turn.kept;
  // "We can't find our driver" has the words of a missing child too.
  if (urgent && waiting) return [WAITING, IF_UNWELL];
  // The words of danger, and the model found an answer all the same ("my saved plan is missing"): the answer, and 119 below it.
  const unsure = urgent && !danger && !turn.unread && kept.length > 0;
  if (danger || (urgent && !unsure)) {
    return [danger || URGENT, ...answersOf(kept.slice(0, 1), text, language, 25), ...(turn.cancels ? [CANCEL_SHORT] : []),
      ...(here ? [danger && !turn.unwell ? turn.driverIfSafe : turn.driver] : [])];
  }
  const cancels = changes && (turn.cancels || !turn.moves);
  const blocks = [];
  const after = [];

  // Prices. The guest's last message can be the answer to our own question ("Incheon to Hongdae, 4 people"), so then the one before says what it is about.
  const before = earlier.at(-1) || '';
  const answersUs = !ASKS_PRICE.test(text) && ASKS_PRICE.test(before) && AIRPORT.test(before) && WHICH_AREA.concat(WHICH_AIRPORT).some(([, words]) => words.test(text));
  const about = answersUs ? `${text}\n${WHICH_AIRPORT.some(([, words]) => words.test(text)) ? '' : before}` : text;
  const wantsPrice = !changes && !back && !tax && (answersUs || ids.includes('QUOTE-1') || (ASKS_PRICE.test(text) && (quote || !kept.length)));
  const priced = kept.some(item => item.id.startsWith('PRICE-'));
  const route = !priced && !changes && !back && AIRPORT.test(about) ? airportPrice(about) : null;
  // "I land at Incheon at 21:00, can you take us to Myeongdong?" asks for a ride on a route of the table: the price is the answer to that as well.
  const pickup = route && (wantsPrice ? ASKS_PRICE.test(about) || !kept.some(item => item.id === 'AIR-13') : route.known && quote && ids.some(id => id.startsWith('AIR-'))) ? route : null;
  const concert = !pickup && wantsPrice && ASKS_PRICE.test(text) && kept.some(item => item.id.startsWith('SHOW-')) ? filled(CONCERT) : null;
  if (!kept.length && turn.unread && ASKS_PRICE.test(text) && TOUR_WORDS.test(text) && !changes && !back) {
    const named = NAMED_TOUR.filter(([, words]) => words.test(text));
    if (named.length === 1 && turn.entry(named[0][0])) kept = [turn.entry(named[0][0])];
  }
  if (pickup) {
    blocks.push(pickup.block);
    after.push(moreThanSeven(about) ? LARGER : !pickup.known ? ASK_ROUTE : SAYS_HOW_MANY.test(about) ? BOOK_ONLY : BOOK_CHARTER);
    // What the price already says, or what only a booking needs.
    kept = kept.filter(item => !['AIR-1', 'AIR-5', 'AIR-10', 'AIR-11', 'CHAR-3', 'CHAR-4', 'CHAR-7'].includes(item.id));
  } else if (concert) {
    blocks.push(concert);
    kept = kept.filter(item => item.id !== 'SHOW-1');
  } else if (ids.includes('QUOTE-1') || (quote && ASKS_PRICE.test(text)) || (turn.unread && ASKS_PRICE.test(text) && !kept.length && CHARTER_WORDS.test(text) && !TOUR_WORDS.test(text) && !changes && !back)) {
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

  if (changes) after.push(...(turn.refundDays ? [turn.refundDays, REFUND_LATE] : [cancels ? CANCEL_SHORT : CHANGE_SHORT]));
  else if ((CANNOT_COME.test(text) || (LATE.test(text) && TOMORROW.test(text))) && !kept.length) after.push(CANCEL_SHORT);
  else if (back) after.push(lost ? answersOf([lost], text, language, 0)[0] : NAMES_MONEY.test(text) ? MONEY_BACK : BACK);
  else if (givenMoney && !kept.length && !blocks.length && !after.length) after.push(MONEY);
  // "Two more hours with the van tonight" has the words of a guest who stands there, and waits for nobody.
  if (waiting && kept.some(item => ['CHAR-2', 'TOUR-15'].includes(item.id))) after.push(TOLD);
  else if (waiting) { after.push(WAITING); kept = kept.filter(item => item.id !== 'MEET-5'); }
  else if (here && !kept.length) after.push(turn.driver);

  const used = [...blocks, ...after].reduce((sum, block) => sum + wordsOf(block), 0);
  const answers = answersOf([...(tax ? [tax] : []), ...kept], text, language, Math.max(25, Math.min(ENOUGH_WORDS, SHORT_WORDS - used)), Boolean(pickup || concert), after.includes(WAITING) ? 0 : 35);
  // A link stands there once.
  const linked = block => ['cocotripkr.com/charter', 'cocotripkr.com/tours'].some(link => block.en.includes(link) && answers.some(answer => answer.en.includes(link)));
  blocks.push(...answers, ...after.filter(block => ![SEE_CHARTER, SEE_TOURS, PICK_DATE].includes(block) || !linked(block)));

  // A person answers, and nothing above says so yet.
  if (!blocks.length) blocks.push(turn.told === 'now' ? TOLD : HAND);
  else if ((turn.partial || unsure) && turn.told !== 'quiet' && !pickup && !blocks.some(team)) blocks.push(turn.told === 'now' ? TOLD : HAND_REST);
  if (unsure) blocks.push(IF_UNWELL);
  if (turn.unread && (turn.unjudged || ILL_NOW.test(text))) blocks.push(IF_UNWELL);
  return blocks;
}
