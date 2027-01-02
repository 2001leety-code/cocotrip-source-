/**
 * 글 전체가 뻔한 한 가지 물음일 때 AI 가 고른 번호 대신 쓰는 답 (2026-12-29, 진짜 AI 가상 시험 뒤).
 *
 * 진짜 AI 가 "기사가 안 오면 환불되나요?"에 취소 규칙을, "편명을 잘못 적었어요"에 환불 규칙을, "투어 중에 사고가 나면?"에 지금 난 사고의 말을 골랐다.
 * 글의 처음부터 끝까지가 이 물음일 때만 맞는다. 한마디라도 더 있으면 (이름, 날짜, 다친 말) 여기서 정하지 않고 전과 똑같이 AI 와 급한 말이 정한다.
 * 지금 기다리는 손님일 수 있는 말은 넣지 않는다: "기사님이 안 오시면 보상해 주나요?", "司机没来，可以退款吗？"에는 전처럼 기다리는 손님의 답이 나가고 알림이 울린다.
 */
import { plain } from './support-urgent.js';

/** 투어 중에 사고가 나면 어떻게 하는지. 보상과 보험금은 약속하지 않는다. */
export const IF_ACCIDENT = { id: 'IF-ACCIDENT',
  ko: '사고가 나면 손님의 안전이 먼저입니다. 다친 분이 있으면 119, 경찰이 필요하면 112에 바로 전화하고 안전한 곳으로 옮겨 주세요. 여기에 적어 주시면 담당자에게 바로 알림이 갑니다. 그 뒤의 일정은 담당자가 상황을 확인하고 손님과 함께 정합니다. 개인 여행자 보험은 포함되지 않으니 필요하시면 따로 준비해 주세요.',
  en: 'If there is an accident, your safety comes first. Call 119 if anyone is hurt or 112 for the police, and move to a safe place. Write to us here and our team is alerted right away. Our team then checks the situation and decides together with you how to go on. Personal travel insurance is not included, so please arrange your own if you would like it.',
  ja: '万一事故が起きたときは、お客様の安全が第一です。けが人がいれば119、警察が必要なら112にすぐ電話し、安全な場所に移動してください。こちらにお書きいただくと、担当者にすぐ通知が届きます。その後の予定は、担当者が状況を確認し、お客様と相談して決めます。個人の旅行保険は含まれませんので、必要な方は別途ご準備ください。',
  zh: '如果发生事故，您的安全最重要。有人受伤请马上拨打119，需要警察请拨打112，并移动到安全的地方。在这里留言，工作人员会马上收到提醒。之后的行程由工作人员确认情况后与您一起决定。不包含个人旅行保险，如有需要请自行准备。' };
/** 찾던 사람을 찾았다는 글. 다른 한 분을 아직 못 찾았을 수도 있으니, 그때 할 일을 함께 말한다. */
export const FOUND_AGAIN = { id: 'FOUND-AGAIN',
  ko: '찾으셨다니 정말 다행입니다. 아직 못 찾은 분이 있으면 지금 바로 112에 전화하고 여기에 적어 주세요. 담당자도 이 대화를 확인하겠습니다.',
  en: 'We are so glad to hear that. If anyone is still missing, please call 112 right now and write to us here. Our team will look at this chat too.',
  ja: '見つかって本当によかったです。まだ見つかっていない方がいれば、今すぐ112に電話し、こちらにお書きください。担当者もこの会話を確認します。',
  zh: '找到了真是太好了。如果还有人没有找到，请马上拨打112，并在这里留言。工作人员也会查看这段对话。' };
/** 급한 일이 있던 대화의 "감사합니다": 끝났는지 알 수 없으니 인사만 하고 닫지 않는다. */
export const AFTER_TROUBLE = { id: 'AFTER-TROUBLE',
  ko: '알려 주셔서 감사합니다. 아직 급한 일이 남아 있으면 먼저 119(구급·화재)나 112(경찰)에 전화하고 여기에 적어 주세요. 담당자도 이 대화를 확인하겠습니다.',
  en: 'Thank you for letting us know. If anything is still urgent, please call 119 (ambulance and fire) or 112 (police) first and write to us here. Our team will look at this chat too.',
  ja: 'お知らせいただきありがとうございます。まだ緊急のことが残っていれば、まず119（救急・消防）または112（警察）に電話し、こちらにお書きください。担当者もこの会話を確認します。',
  zh: '谢谢您告诉我们。如果还有紧急情况，请先拨打119（急救、消防）或112（警察），并在这里留言。工作人员也会查看这段对话。' };

const whole = (...parts) => new RegExp(`^(?:${parts.join('|')})$`, 'iu');
const KO_ASK = '(?:되나요|돼요|되죠|될까요|하나요|해요|있나요|있을까요|받나요|괜찮나요|괜찮을까요|주나요|주시나요)';
const SURE = [
  [IF_ACCIDENT, true, whole(
    "what (?:happens|would happen|do you do|will you do) (?:if|when) (?:there(?:'s| is)|we (?:have|get into)) an? (?:car |traffic )?accident(?: (?:during|on|in) (?:the|our|a|your) (?:day )?(?:tour|trip|way|road|ride))?",
    '(?:만약(?:에)? ?)?(?:투어|여행|이동) ?(?:중|도중|하다가)(?:에)? ?(?:교통 ?)?사고(?:가)? ?(?:나|생기|발생하)면,? ?(?:어떻게|어떡) ?(?:처리 ?|대처 ?|대응 ?)?(?:해 ?)?' + KO_ASK,
    '(?:もし)?(?:ツアー|旅行|移動)(?:中|の途中)に(?:交通)?事故(?:が|に)(?:あった|遭った|起きた|起こった)(?:ら|場合は?)、?(?:どうなりますか|どうしますか|どのように対応しますか|どう対応しますか)',
    '(?:如果|万一|要是)(?:在)?(?:路上|途中|行程中|旅途中|旅行中)(?:出|发生)了?(?:交通)?(?:事故|车祸)[,，]?(?:你们)?(?:会)?(?:怎么|如何)(?:处理|办|解决)')],
  ['HELP-12', true, whole(
    "if (?:the|our|my|your) driver (?:doesn't|does not) (?:show up|come|turn up),? (?:do|will|can|would) (?:i|we) (?:get|receive) (?:(?:my|our|a|any) )?(?:money back|(?:full )?refund|compensation)",
    "(?:do|will|can|would) (?:i|we) (?:get|receive) (?:(?:my|our|a|any) )?(?:money back|(?:full )?refund|compensation) if (?:the|our|my|your) driver (?:doesn't|does not) (?:show up|come|turn up)",
    `(?:당일에? ?)?(?:기사님|기사|회사|업체|코코트립)(?:의|쪽)? ?사정으로 ?(?:투어를 |투어가 )?(?:못 ?가면|취소되면|못 ?하게 ?되면),? ?(?:얼마나 |어떻게 )?(?:보상|환불|배상)(?:을|은|이)? ?(?:해 ?)?${KO_ASK}`,
    '(?:もし)?(?:運転手|ドライバー)(?:さん)?が(?:来なかった|現れなかった)(?:ら|場合は?)、?(?:返金|補償)(?:されますか|してもらえますか|はありますか|してくれますか)')],
  ['CHG-3', false, whole(
    '(?:can|could|may) (?:one|1) more (?:person|friend|guest) (?:join(?: us)?|come(?: along)?)', '(?:can|could|may) (?:i|we) (?:add|bring) (?:one more|another|1 more) (?:person|friend|guest)(?: to (?:my|our|the) (?:booking|tour))?',
    'one more (?:friend|person) wants to (?:come along|come|join|join us),? is (?:that|it) ok(?:ay)?(?:\\? we are \\d+ now)?',
    '(?:한|두|1|2) ?(?:사람|명|분)(?:이|만|을)? ?더 ?(?:따라와도|같이 ?가도|함께 ?가도|가도|와도|추가해도|추가할 수) ?(?:되나요|돼요|될까요|괜찮나요|괜찮을까요|있나요|있을까요)',
    'もう(?:一|1)人(?:追加できますか|(?:追加しても|増えても)(?:いい|大丈夫)ですか)', '(?:可以|能)?再?(?:加|增加)(?:一|1)(?:个|個|位)?(?:人|朋友)(?:可以)?[吗嗎]')],
  ['CHG-4', false, whole(
    "i (?:typed|wrote|entered|put(?: in)?|gave)(?: you)? (?:the |a |my )?wrong (?:flight number|name|phone number|e-?mail(?: address)?)(?: (?:in|on|for|with) (?:my|the|our) (?:booking|reservation))?",
    '(?:예약(?:할 ?때|에|하면서) ?)?(?:편명|항공편|비행기 ?번호|이름|전화번호|메일|이메일)(?:을|를)? ?잘못 ?(?:적었어요|썼어요|입력했어요|적었습니다|썼습니다|입력했습니다)',
    '(?:予約(?:時|の時|の際)に)?(?:便名|名前|電話番号|メール(?:アドレス)?)を(?:間違えました|間違えて(?:予約|入力)しました)', '我?(?:预订时|预约时)?把?(?:航班号|名字|姓名|电话(?:号码)?|邮箱)(?:写|填|输)错了')],
  ['TOUR-59', false, whole(
    '(?:which|what) days? (?:are|is) (?:the |your )?(?:day )?tours? (?:closed|not (?:running|available))', 'when are (?:the |your )?(?:day )?tours closed',
    '투어(?:는|가)? ?(?:무슨 ?요일|언제|며칠)(?:에)? ?(?:쉬나요|쉬어요|안 ?하나요)', '투어 ?(?:쉬는|휴무) ?날(?:이|은)? ?(?:언제|무슨 ?요일)(?:인가요|이에요|예요)',
    'ツアー(?:の|が)?(?:休み|定休日|休みの日)は(?:いつ|何曜日)ですか', '(?:你们的?)?(?:行程|一日游)(?:哪天|哪几天|什么时候|星期几)(?:休息|不开|不出发)')],
  // 2027-01-02 진짜 사이트에서 물어 봄: AI 가 단양 항목 둘과 견적 항목을 함께 골라, 같은 말이 두 번 나오고 담당자에게 넘긴다는 말이 앞에 붙었다.
  ['TOUR-26', false, whole(
    '(?:can|could|may) (?:i|we) (?:still )?(?:book|join|take|do|go on) (?:the |your )?danyang (?:nature )?(?:day )?tour on (?:a )?tuesdays?',
    '(?:is|does) (?:the |your )?danyang (?:nature )?(?:day )?tour (?:available|open|running|run|closed) on (?:a )?tuesdays?', 'is (?:the )?(?:mancheonha |danyang )?sky ?walk (?:open|closed) on (?:a )?tuesdays?',
    '단양 ?(?:투어)?(?:는|를|은)? ?화요일(?:에|에도|도)? ?(?:예약(?:이)? ?(?:되나요|돼요|가능한가요|할 ?수 ?있나요)|갈 ?수 ?있나요|가능한가요|되나요|돼요|하나요|쉬나요)', '화요일(?:에|에도)? ?단양 ?(?:투어)?(?:를|는)? ?(?:예약(?:이)? ?(?:되나요|돼요|가능한가요|할 ?수 ?있나요)|갈 ?수 ?있나요|가능한가요|되나요|돼요|하나요)',
    '丹陽(?:の)?ツアーは火曜日(?:に|でも|も)?(?:予約できますか|参加できますか|行けますか|ありますか|休みですか)', '火曜日(?:に|でも|も)丹陽(?:の)?ツアー(?:は|を|に)(?:予約できますか|参加できますか|行けますか|ありますか)',
    '(?:周二|星期二|礼拜二)(?:也)?(?:可以|能)(?:预订|预约|参加|去)丹阳(?:一日游|行程)?[吗嗎]', '丹阳(?:一日游|行程)?(?:周二|星期二|礼拜二)(?:也)?(?:可以|能)?(?:预订|预约|参加|去|休息|开放)[吗嗎]')],
  ['PAY-11', false, whole(
    '(?:can|could|may) (?:i|we) pay (?:the driver |your driver )?(?:in |by |with )?cash(?: to the driver)?(?: on the day(?: of the tour)?)?',
    '(?:당일에? ?)?(?:기사(?:님)?(?:께|에게|한테) ?)?(?:당일에? ?)?현금(?:으로|도)? ?(?:내도|결제해도|드려도|낼 ?수|결제할 ?수) ?(?:되나요|돼요|있나요|있을까요|될까요)',
    '(?:当日に?)?(?:ドライバーに)?現金で(?:払えますか|支払えますか|支払いできますか|払ってもいいですか)', '(?:当天)?(?:可以|能)(?:当天)?(?:用|付|给司机付?)?现金(?:付款|支付)?(?:给司机)?[吗嗎]')],
  // 매주 모아 고치기(2026-12-29): 손님이 자주 묻는 말인데 AI 가 어떤 날은 사람에게 넘기거나 묻지 않은 취소 이야기를 붙인 물음.
  ['FOOD-1', false, whole(
    '(?:is|are) (?:lunch|dinner|breakfast|food|meals?)(?: (?:and|or) (?:lunch|dinner|drinks))? included(?: (?:in|on|with) (?:the|your|this|a) (?:day )?(?:tours?|price|tour price))?', 'does (?:the|your|this) (?:day )?tour(?: price)? include (?:lunch|dinner|breakfast|food|meals?)',
    '(?:(?:투어|투어 ?값|가격|요금)(?:에|에는)? ?)?(?:점심|저녁|아침|식사|밥)(?:은|는|이|가|도|값도|값은)? ?(?:(?:투어|투어 ?값|가격|요금)(?:에|에는)? ?)?(?:포함(?:인가요|되나요|돼요|되어 ?있나요|돼 ?있나요|이에요|된 ?건가요)|들어 ?있나요|나오나요|주나요)',
    '(?:ツアー(?:料金)?に)?(?:昼食|ランチ|夕食|食事|お食事)は(?:ツアー(?:料金)?に)?(?:含まれていますか|含まれますか|付いていますか|込みですか)', '(?:行程|团费|價格|价格|费用|一日游)?(?:里|中)?(?:包含|包括|包|含)(?:午餐|晚餐|早餐|餐食|餐|吃饭)[吗嗎]', '(?:午餐|晚餐|餐食|餐费)(?:包含|包括)(?:在内|在行程(?:费用)?(?:里|内|中))?[吗嗎]')],
  ['CHG-1', false, whole(
    '(?:can|could|may) (?:i|we) (?:change|move) (?:the|my|our) (?:booking |tour |reservation )?date(?: (?:of|for) (?:my|our|the) (?:booking|tour|reservation))?(?:(?:\\?|,)?(?: and)? is there (?:a|any) (?:change |extra )?(?:fee|charge)(?: for (?:it|that|this))?)?', '(?:can|could|may) (?:i|we) reschedule(?: (?:my|our|the) (?:booking|tour|reservation))?',
    '(?:예약|투어)? ?(?:날짜|예약일)(?:를|을|는)? ?(?:변경할 ?수 ?있나요|바꿀 ?수 ?있나요|변경 ?(?:가능한가요|되나요|돼요)|바꿔도 ?되나요)(?:(?:\\?|,)? ?수수료(?:가|는|도)? ?(?:있나요|드나요|붙나요|얼마인가요))?',
    '(?:予約(?:の)?|ツアーの)?(?:日付|日にち|日程)(?:を|は|の)?変更(?:できますか|は?可能ですか)(?:(?:？|\\?|、)?手数料は(?:かかりますか|ありますか))?', '(?:我)?(?:可以|能)(?:更)?改(?:预订(?:的)?)?日期[吗嗎](?:(?:？|\\?|，|,)?(?:要|需要|有)?手续费[吗嗎])?')],
  ['PAY-8', false, whole(
    '(?:can|could|may) (?:i|we) (?:just |only )?pay (?:just |only )?(?:a|the) deposit(?: (?:first|now|only))?(?:(?: and| then)? (?:pay )?the rest (?:later|on the day))?', '예약금만 ?(?:먼저 ?)?(?:내도 ?되나요|내면 ?되나요|낼 ?수 ?있나요|결제할 ?수 ?있나요)(?:[?,]? ?나머지는 ?(?:당일에|나중에) ?(?:내도 ?되나요|낼 ?수 ?있나요))?',
    '(?:先に)?予約金だけ(?:先に)?(?:払えますか|支払えますか|払ってもいいですか)', '(?:可以|能)(?:先)?只(?:先)?付(?:订金|定金|押金)[吗嗎]')],
  ['TOUR-47', false, whole(
    '(?:do|does|will|is|are) (?:the|your) (?:day )?tours? (?:still )?(?:run(?:ning)?|go(?: ahead)?|happen|on|operate) (?:in the rain|if it rains|when it rains|in rain)', 'what (?:happens )?if it rains(?: on the (?:day|tour day|day of the tour))?', '비가? ?(?:와도|오면|올 ?때도) ?(?:투어(?:는|를|가)? ?)?(?:하나요|해요|가나요|진행하나요|진행되나요|어떻게 ?(?:되나요|하나요))',
    '雨(?:でも|が降っても|の場合も)ツアーは(?:ありますか|行われますか|開催されますか|催行されますか)', '下雨(?:天)?(?:也|还|還)?(?:出发|走|去|有行程|照常(?:出发|进行)?)[吗嗎]')],
  ['CAR-14', false, whole(
    '(?:can|could|may) (?:i|we) (?:leave|keep) (?:my|our|the) (?:big |large )?(?:luggage|suitcases?|bags?|baggage) in the (?:car|van|vehicle)(?: (?:all day|during the (?:day )?tour|while we (?:look around|visit|tour)))?', '(?:큰 ?)?(?:가방|캐리어|짐)(?:을|를|은)? ?(?:(?:하루 ?종일|투어 ?(?:동안|중에)) ?)?차에 ?(?:(?:하루 ?종일|투어 ?(?:동안|중에)) ?)?(?:둬도|두어도|놔둬도|놓아도|실어 ?둬도) ?(?:되나요|돼요|괜찮나요)',
    '(?:大きな)?(?:スーツケース|荷物)を(?:一日中|ツアー中|観光中)?車に(?:置いておけますか|置いておいてもいいですか|置いたままにできますか)', '(?:大)?(?:行李箱?|箱子)(?:可以|能)(?:一整天|全天)?(?:放在|留在)车(?:上|里)[吗嗎]')],
  ['CAR-9', false, whole(
    "(?:are|is) (?:your|the) (?:cars?|vans?|vehicles?) insured", '(?:do|does) (?:you|your (?:cars?|vans?|vehicles?)|the (?:car|van|vehicle)) have (?:car |vehicle )?insurance', 'is there (?:car |vehicle )?insurance(?: (?:on|for) the (?:car|van|vehicle))?',
    '(?:자동차|차량|차) ?보험(?:은|이|도|에)? ?(?:되나요|돼요|있나요|들어 ?있나요|가입(?:되어|돼) ?있나요|들었나요|포함(?:인가요|되나요))', '(?:차|차량|자동차)(?:는|가|은)? ?보험(?:이|에)? ?(?:들어 ?있나요|되나요|돼요|있나요|가입(?:되어|돼) ?있나요)',
    '(?:車|車両)は保険に(?:入っていますか|加入していますか)', '(?:你们的?)?(?:车|车辆)(?:有|上了?|买了?)保险[吗嗎]')],
  ['AIR-3', false, whole(
    "(?:what )?(?:if|when) (?:my|our|the) flight is (?:late|delayed),? (?:does|will|do) (?:the|our|my|your) driver wait(?: for (?:me|us))?(?:\\? ?(?:and )?is there (?:an? )?(?:extra |additional )?(?:charge|fee|cost))?", '(?:does|will) (?:the|our|my|your) driver wait (?:for (?:me|us) )?if (?:my|our|the) flight is (?:late|delayed)(?:\\? ?(?:and )?is there (?:an? )?(?:extra |additional )?(?:charge|fee|cost))?',
    '비행기(?:가)? ?(?:늦으면|연착되면|지연되면) ?(?:기사(?:님)?(?:이|가|은)? ?)?(?:기다려 ?주(?:시)?나요|기다리(?:시)?나요)(?:[?,]? ?추가 ?(?:요금|비용)(?:이|도|은)? ?(?:있나요|드나요|붙나요))?',
    '飛行機が遅れ(?:たら|た場合)、?(?:ドライバーは)?待って(?:くれますか|もらえますか)(?:(?:？|\\?|、)?追加料金は(?:かかりますか|ありますか))?', '(?:如果)?(?:飞机|航班)(?:晚点|延误)(?:了)?[,，]?司机会等(?:我们|我)?[吗嗎](?:(?:？|\\?)?(?:要|需要|有)?(?:额外|另外)?(?:加钱|收费|费用)[吗嗎])?')],
  [FOUND_AGAIN, false, whole(
    "we(?:'ve| have)? found (?:him|her|them|(?:my|our) (?:son|daughter|child|kid|mother|mom|father|dad|friend|husband|wife))(?:[,.! ]+(?:thank you|thanks)(?: so much| very much)?)?(?:[.!, ]+(?:he|she|they) (?:was|were|is|are) (?:in|at) the (?:gift shop|shop|store|restroom|toilet|bathroom|lobby|entrance|cafe|van|car))?",
    '(?:아까 ?)?(?:못 ?찾던 ?|잃어버린 ?)?(?:아이|아들|딸|엄마|어머니|아빠|아버지|일행|남편|아내|친구)(?:를|을)? ?찾았(?:어요|습니다)(?:[.! ]*(?:정말 ?)?(?:감사합니다|고맙습니다|감사해요|고마워요))?',
    '(?:子ども|子供|息子|娘|母|父|連れ|友達)[がは]?見つかりました(?:[。! ]*ありがとうございま(?:す|した))?', '(?:孩子|儿子|女儿|妈妈|爸爸|朋友|他|她)(?:已经)?找到了(?:[,，。!！ ]*(?:谢谢(?:你们)?|感谢))?')],
];
const HELLO = /^(?:hi|hello|hey|안녕하세요|こんにちは|你好|您好)(?: there)?[\s,.!、，。！]+/iu;
const END = /[\s.?!~。？！…\p{Extended_Pictographic}\uFE0F]+$/u;

/** @returns {null | { pick: string | {id: string, en: string, ko: string, ja: string, zh: string}, supposed: boolean }} supposed = "일어나면 어떻게 되나요?"처럼 아직 일어나지 않은 일 */
export function sureQuestion(text) {
  const own = plain(text).replace(/\s+/g, ' ').trim().replace(HELLO, '').replace(END, '');
  if (!own || own.length > 160) return null;
  const hit = SURE.find(([, , words]) => words.test(own));
  if (hit?.[0] === FOUND_AGAIN && /[?？❓❔⁉]/u.test(plain(text))) return null; // "아이 찾았어요?"는 아직 찾는 부모가 묻는 말이다
  return hit ? { pick: hit[0], supposed: hit[1] } : null;
}
