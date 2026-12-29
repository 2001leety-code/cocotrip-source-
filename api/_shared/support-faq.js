/**
 * 자주 묻는 질문: AI 를 부르지 않고 정해 둔 답을 바로 보낸다 (운영자 2026-12-29 "프로그래밍 > ai > 나", "채팅으로 물어봐도 나가는걸").
 * 단추를 누르든 같은 말을 직접 쓰든 똑같다: 단추도 글을 보내고, 여기서는 글만 본다. 그래서 옛 화면과 앱의 단추도 그대로 된다.
 *
 * 말투를 늘릴 때 고치는 곳은 아래 FAQ 하나다. 매주 모은 손님 질문에서 자주 나온 말을 words 에 한 줄씩 더하고
 * tests/unit/support-faq-20261229.test.ts 의 예문에도 더한다.
 *
 * 지키는 것
 *   - 글의 처음부터 끝까지가 그 질문 하나일 때만 맞는다. 인사말, 물음표, 띄어쓰기, 높임말만 다르게 본다.
 *     "공항 픽업"처럼 이름만 쓴 글은 앞의 물음에 대한 대답일 수 있어 맞지 않는다: 묻거나 부탁하는 말이 있어야 한다.
 *     words 에 말투를 더할 때도 그 말이 빠지면 맞지 않게 적는다.
 *     날짜, 이름, 사람, 다른 물음이 한마디라도 더 있으면 null = 전처럼 AI 가 본다. 낱말이 들어 있는지로 정하지 않는다.
 *   - 앞에서 급한 일이나 기사님을 기다리는 말이 나온 대화는 여기서 답하지 않는다(faqAnswer 의 earlier, signs).
 *   - 답 글은 여기에 적지 않는다. ids 의 매뉴얼 문장을 그대로 읽으므로 매뉴얼을 고치면 여기도 바뀐다.
 *   - 담당자가 봐야 하는 답(단체 견적, 할랄, 보험, 환불, 픽업 장소)은 AI 가 같은 번호를 골랐을 때처럼 담당자에게도 알림이 간다.
 */
import { composeChatReply, loadChatEntries, soundsHurt } from './support-chat.js';
import { driverMissing, plain, realTrouble, surelyUrgent } from './support-urgent.js';

// ── 말투 조각 ── 한국어, 일본어, 중국어는 띄어쓰기를 모두 지우고 견준다.
const TOUR = '(?:(?:your|the|a|one|day|private) )*tours?';
const KOREA = '(?: (?:for|in|to (?:visit|enter|go to|travel to)) (?:south )?korea)?';
const KO_IS = '(?:인가요|이에요|예요|에요|입니까|이죠|죠|인지요)';
const KO_CAN = '(?:되나요|돼요|되죠|될까요|됩니까|가능한가요|가능해요|가능할까요|가능합니까|있나요|있어요|있을까요|있습니까)';
const KO_DO = '(?:하나요|해요|하죠|할까요|합니까|하면되나요|하면돼요|할수있나요|할수있어요)';
const KO_TELL = '(?:알려주세요|알려줘요|알려주실수있나요|알려주실래요|알려주시겠어요|안내해주세요|안내해주시나요|안내해주나요|궁금해요|궁금합니다)';
const KO_HOW = '(?:어떻게(?:되나요|돼요|되죠|됩니까)|뭐예요|뭔가요|무엇인가요)';
const JA_TELL = '(?:教えてください|教えてもらえますか|教えていただけますか|知りたいです)';
const JA_IS = '(?:いくらですか|おいくらですか|はいくらですか)';
const ZH_ASK = '(?:请问|想问一下)?';
const ZH_YOU = '(?:你们|您们)?';

/**
 * ids = 매뉴얼 번호(이 차례로 나간다) · asks = 담당자가 보는 한국어 뜻 · onlyText = 가격 화면을 알려 주는 답이라 담당자를 부르지 않는다
 * beforeTrip = 예약 손님 메신저에서, 여행 날 전에만 (그날 묻는 손님은 지금 기다리는 중일 수 있다)
 */
export const FAQ = [
  { id: 'price', ids: ['TOUR-1', 'QUOTE-1'], onlyText: true, asks: '투어 가격 알려주세요', words: {
    ko: [`투어(?:의)?(?:가격|요금|비용)(?:은|이|을|좀)?(?:${KO_TELL}|얼마${KO_IS}|${KO_HOW})`, `투어(?:는|가)?얼마${KO_IS}`],
    en: [`how much (?:is|are|does|do|for) ${TOUR}(?: cost)?`, `(?:what (?:is|are) )?the (?:price|prices|cost) (?:of|for) ${TOUR}`, `what (?:is|are) (?:the |your )?tour (?:price|prices)`, '(?:can|could) you tell me (?:the |your )?tour prices?'],
    ja: [`ツアー(?:の)?(?:料金|値段|価格)(?:を|は|が)?(?:${JA_TELL}|${JA_IS})`, `ツアー${JA_IS}`],
    zh: [`(?:请告诉我|请介绍(?:一下)?|想了解|想知道)${ZH_YOU}(?:的)?(?:旅游|行程|一日游|旅行)(?:的)?(?:价格|费用|报价)`, `${ZH_ASK}${ZH_YOU}(?:的)?(?:旅游|行程|一日游|旅行)(?:的)?(?:价格|费用|报价)(?:是多少|多少钱|多少)`, `${ZH_ASK}${ZH_YOU}(?:的)?(?:旅游|行程|一日游)多少钱`] } },
  { id: 'airport', ids: ['AIR-1'], onlyText: true, asks: '공항 픽업 가능한가요?', words: {
    ko: [`공항(?:픽업|이동|송영)(?:서비스)?(?:도|이|은)?(?:${KO_CAN}|하나요|해주나요|해주시나요)`],
    en: ['(?:do|can|could) you (?:offer|provide|do|have|arrange) (?:an? )?airport (?:pick ?-?ups?|transfers?)(?: services?)?', 'is (?:an )?airport (?:pick ?-?up|transfer) (?:available|possible)'],
    ja: ['空港(?:送迎|ピックアップ|お迎え)(?:サービス)?(?:は|も)?(?:可能ですか|できますか|ありますか|お願いできますか)'],
    zh: [`${ZH_YOU}(?:可以|能|能否|是否)?(?:提供|有|安排)?(?:机场(?:接送|接机|送机)|接机|送机|接送机)(?:服务)?吗`] } },
  { id: 'kpop', ids: ['SHOW-1'], onlyText: true, asks: '공연 전용 밴은 얼마이고 어떻게 예약하나요?', words: {
    ko: [`(?:공연|콘서트)(?:전용)?밴(?:은|이)?(?:얼마(?:${KO_IS}|이고어떻게예약${KO_DO})|어떻게예약${KO_DO})`, `(?:공연|콘서트)(?:전용)?밴(?:가격|요금)(?:은|이|을)?(?:${KO_TELL}|얼마${KO_IS}|${KO_HOW})`],
    en: ['how much is (?:the |a |your )?concert (?:private )?van(?:,? and how (?:do|can) (?:i|we) book(?: it)?)?', 'how (?:do|can) (?:i|we) book (?:the |a |your )?concert (?:private )?van'],
    ja: [`コンサート(?:貸切|専用)?バン(?:の)?(?:料金(?:と予約方法)?|予約方法)(?:を|は)?(?:${JA_TELL}|${JA_IS})`],
    zh: ['演唱会(?:专车|包车)多少钱(?:[?,，]?(?:怎么|如何)(?:预订|预约))?', '(?:怎么|如何)(?:预订|预约)演唱会(?:专车|包车)'] } },
  { id: 'refund', ids: ['CXL-1'], asks: '환불 정책이 어떻게 되나요?', words: {
    ko: [`환불(?:정책|규정)(?:은|이|을|좀)?(?:${KO_HOW}|${KO_TELL})`],
    en: ["what(?:'s| is| are) (?:your|the) refund (?:policy|policies|rules?)", '(?:can|could) you tell me (?:the|your) refund policy'],
    ja: [`返金(?:規定|ポリシー)(?:は|を|について)?(?:どうなっていますか|どうなりますか|何ですか|${JA_TELL})`],
    zh: [`${ZH_ASK}${ZH_YOU}(?:的)?退款(?:政策|规定|规则)(?:是什么|是怎样的|是怎么样的|怎么样)`] } },
  { id: 'planner', ids: ['PLAN-1'], asks: 'AI 플래너 무엇이고 가격이 얼마인가요?', words: {
    ko: [`ai플래너(?:가|는|란|이)?(?:무엇|뭐|뭔)(?:${KO_IS}|가요|이고가격이얼마${KO_IS}|이고얼마${KO_IS})`, `ai플래너(?:는|가격은|가격이|요금은)?얼마${KO_IS}`],
    en: ["what(?:'s| is) (?:the |your )?ai (?:trip |travel )?planner(?:,? and how much(?: is it| does it cost)?)?", 'how much (?:is|does) (?:the |your )?ai (?:trip |travel )?planner(?: cost)?'],
    ja: ['aiプランナー(?:とは|って)(?:何ですか|なんですか)?[?、。]?(?:料金は(?:いくらですか)?)?', 'aiプランナーは(?:何ですか|なんですか)', `aiプランナー(?:の)?料金(?:は|を)?(?:${JA_TELL}|${JA_IS})`],
    zh: ['ai(?:规划师|行程规划)是什么(?:[?,，]?(?:价格)?(?:多少|多少钱|是多少))?', 'ai(?:规划师|行程规划)(?:价格)?多少钱'] } },
  { id: 'food', ids: ['FOOD-2'], asks: '할랄/비건 식당 안내해 주시나요?', words: {
    ko: [`(?:할랄|비건|채식)(?:(?:/|,|이나|나|또는|과|하고|이랑)(?:할랄|비건|채식))?(?:식당|음식|식사|메뉴)?(?:도|을|를|이|은)?(?:${KO_CAN}|${KO_TELL}|추천해주세요|추천해주시나요)`],
    en: ['(?:do|can) you (?:support|offer|have|provide|recommend) (?:halal|vegan|vegetarian)(?: ?(?:or|and|/) ?(?:halal|vegan|vegetarian))?(?: (?:options?|food|meals?|restaurants?))?'],
    ja: ['(?:ハラール|ハラル|ビーガン|ベジタリアン)(?:(?:や|と|・|/)(?:ハラール|ハラル|ビーガン|ベジタリアン))?(?:の(?:食事|レストラン|お店))?(?:に対応していますか|は対応していますか|はありますか|は可能ですか)'],
    zh: ['(?:清真|素食)(?:(?:或|和|/|、)(?:清真|素食))?(?:餐厅|餐|选项)?'].flatMap(food => [`${ZH_YOU}是否(?:支持|提供|有)${food}(?:吗)?`, `${ZH_YOU}(?:支持|提供|有)${food}吗`]) } },
  { id: 'tip', ids: ['PAY-3'], asks: '한국에서 팁 줘야 하나요?', words: {
    ko: ['(?:한국에서(?:는|도)?|한국은|기사님께|기사님한테|기사님에게)?팁(?:을|은|도)?(?:(?:꼭)?(?:줘야|드려야|내야|주어야)(?:하나요|해요|되나요|돼요|합니까|할까요)|필요한가요|있나요)'],
    en: [`(?:should|must) (?:i|we) tip(?: (?:the|my|our|your) driver| drivers)?${KOREA}`, `do (?:i|we) (?:need to|have to) tip(?: (?:the|my|our|your) driver| drivers)?${KOREA}`, `is tipping (?:expected|customary|required|necessary)${KOREA}`, `do people tip${KOREA}`],
    ja: ['(?:韓国で(?:は)?|ドライバーに)?チップは?(?:必要ですか|いりますか|要りますか|渡すべきですか|払うべきですか)'],
    zh: ['(?:在韩国|韩国)?(?:需要|要|用)(?:给|付)?(?:司机)?小费吗', '(?:在韩国|韩国)?(?:需要|要)给(?:司机)?小费吗'] } },
  { id: 'visa', ids: ['INFO-4'], asks: '한국 입국 비자 필요한가요?', words: {
    ko: ['(?:한국(?:에)?(?:입국|여행|방문)?(?:에|시|하려면|할때|가려면|갈때)?)?(?:비자|k-?eta)(?:가|는)?(?:필요한가요|필요해요|필요합니까|필요하나요|있어야하나요|있어야해요|있어야되나요|있어야돼요)'],
    en: [`do (?:i|we) need (?:a |an )?(?:visa|k-?eta)${KOREA}`, `is (?:a |an )?(?:visa|k-?eta) (?:required|needed|necessary)${KOREA}`],
    ja: ['(?:韓国(?:への)?(?:入国|旅行)?(?:に|には|は)?)?(?:ビザ|k-?eta)(?:は|が)?(?:必要ですか|いりますか|要りますか)'],
    zh: ['(?:入境|去|来)?(?:韩国)?(?:需要|要)(?:办)?(?:签证|k-?eta)吗'] } },
  { id: 'esim', ids: ['INFO-8'], asks: 'eSIM 추천해 주세요', words: {
    ko: ['(?:e-?sim|이심)(?:을|를|은|도|좀)?(?:추천해주세요|추천해주실수있나요|추천해주시나요|파나요|팔아요|판매하나요|살수있나요)'],
    en: [`(?:can|could|do) you (?:recommend|sell|have|offer) (?:an? |any )?e-?sims?${KOREA}`, `which e-?sim (?:do you recommend|should (?:i|we) (?:buy|get|use)|is (?:the )?best)${KOREA}`],
    ja: ['e-?sim(?:の)?おすすめ(?:を|は)?(?:教えてください|ありますか|何ですか)', 'おすすめのe-?sim(?:を|は)?(?:教えてください|ありますか|何ですか)', 'e-?simは?(?:販売していますか|買えますか)'],
    zh: [`(?:请|能|可以)?推荐(?:一下|一个|一款)?e-?sim(?:卡)?(?:吗)?`, `${ZH_YOU}(?:有|卖|出售)e-?sim(?:卡)?吗`] } },
  { id: 'group', ids: ['INFO-2'], asks: '단체 견적 부탁드려요', words: {
    ko: ['(?:\\d{1,3}(?:명|인))?단체(?:여행|투어)?견적(?:을|좀)?(?:부탁드려요|부탁드립니다|부탁해요|부탁합니다|받고싶어요|받고싶습니다|받을수있나요|주세요|내주세요)'],
    en: ['(?:can|could|may) (?:i|we) (?:get|have) (?:a )?quote for (?:a |our )?group(?: of \\d{1,3}(?: people| persons| guests| pax)?)?', '(?:a )?quote for (?:a |our )?group(?: of \\d{1,3}(?: people| persons| guests| pax)?)?,? please'],
    ja: ['(?:\\d{1,3}(?:名|人)の?)?(?:グループ|団体)(?:旅行|ツアー)?(?:の)?(?:お)?見積(?:も)?り?(?:を)?(?:お願いします|お願いできますか|いただけますか)'],
    zh: ['请(?:给(?:我|我们)?)?(?:\\d{1,3}(?:人|位)(?:的)?)?团体报价', '(?:\\d{1,3}(?:人|位)(?:的)?)?团体报价请', '(?:可以|能)(?:给|提供)?(?:\\d{1,3}(?:人|位)(?:的)?)?团体报价吗'] } },
  { id: 'book', ids: ['QUOTE-1', 'PAY-1'], onlyText: true, asks: '어디서 예약하나요?', words: {
    ko: [`(?:투어)?예약(?:은|을)?(?:어디서|어디에서|어떻게)${KO_DO}`, `(?:투어(?:는|를|을)?)?(?:어디서|어디에서|어떻게)예약${KO_DO}`, `(?:투어)?예약(?:하는)?방법(?:은|을|이|좀)?(?:${KO_TELL}|${KO_HOW})`],
    en: [`(?:how|where) (?:do|can|should) (?:i|we) (?:book|reserve)(?: ${TOUR})?`, `how to book(?: ${TOUR})?`],
    ja: ['(?:ツアーは?)?(?:どうやって|どこで|どのように)予約(?:しますか|できますか|すればいいですか)', `(?:ツアーの)?予約方法(?:を|は)?${JA_TELL}`],
    zh: [`(?:请问)?(?:如何|怎么|怎样|在哪里|在哪)(?:预订|预约)(?:旅游|行程|一日游)?`] } },
  { id: 'safe', ids: ['CAR-9'], asks: '여행자 보험·안전 안내해 주세요', words: {
    ko: [`(?:여행자)?보험(?:[·,/]|과|이랑|및)안전(?:을|에대해|도|좀)?${KO_TELL}`],
    en: ['(?:(?:can|could) you )?tell me about (?:your )?(?:travel )?insurance and safety'],
    ja: [`保険と安全(?:について|を)?${JA_TELL}`],
    zh: ['(?:请告诉我|请介绍(?:一下)?|想了解)(?:旅行)?保险(?:和|与)安全(?:的)?(?:相关)?(?:信息|情况)?'] } },
  // ── 예약 손님 메신저의 준비된 질문 셋 ──
  { id: 'meet', ids: ['MEET-1', 'AIR-2'], onlyText: true, beforeTrip: true, asks: '기사님은 어디서 만나요?', words: {
    ko: ['(?:기사님?|운전기사님?)(?:은|을|를|과|이랑|하고)?어디(?:서|에서)만나(?:나요|요|죠|면되나요|면돼요)'],
    en: ['where (?:do|will|should) (?:i|we) meet (?:my|our|the|your) driver', 'where (?:will|does) (?:my|our|the|your) driver meet (?:me|us)'],
    ja: ['(?:ドライバー|運転手)(?:さん)?(?:とは|には|と)?どこで会(?:いますか|えますか|えばいいですか)'],
    zh: ['(?:我|我们)?(?:在哪里|在哪儿|在哪)(?:和|跟|与)?司机(?:见面|会面|碰面)', '(?:和|跟|与)?司机(?:在哪里|在哪儿|在哪)(?:见面|会面|碰面)'] } },
  { id: 'pickup', ids: ['CHG-3'], asks: '픽업 장소를 바꾸고 싶어요', words: {
    ko: ['(?:픽업|타는|만나는)(?:장소|위치|곳)(?:를|을)?(?:바꾸고싶어요|바꾸고싶습니다|변경하고싶어요|변경하고싶습니다|바꿀수있나요|바꿀수있을까요|변경할수있나요|변경가능한가요|변경되나요|바꿔주세요|변경해주세요)'],
    en: ["(?:i|we)(?: want to|'d like to| would like to| need to) change (?:my|our|the) (?:pick ?-?up|meeting) (?:place|location|point)", '(?:can|could|may) (?:i|we) change (?:my|our|the) (?:pick ?-?up|meeting) (?:place|location|point)'],
    ja: ['(?:ピックアップ|お迎え|集合)(?:の)?場所(?:を|の)?(?:変更したいです|変えたいです|変更できますか|変えられますか|変更は可能ですか)'],
    zh: ['(?:我|我们)?(?:想|要|需要|想要)(?:更改|变更|换|修改)(?:一下)?(?:上车|接送|接)(?:地点|位置)', '(?:可以|能|能否)(?:更改|变更|换|修改)(?:上车|接送|接)(?:地点|位置)吗?'] } },
  { id: 'bring', ids: ['TOUR-38'], asks: '무엇을 가져가면 되나요?', words: {
    ko: ['(?:투어(?:에|날|때)?)?(?:무엇을|뭘|뭐를|뭐)(?:준비|(?:가져|챙겨|입고)가)(?:면되나요|면돼요|면될까요|야하나요|야해요|야되나요|야돼요|하면되나요|하면돼요|해야하나요)', `준비물(?:은|이)?(?:뭐예요|뭔가요|무엇인가요|있나요|${KO_TELL})`],
    en: ['what (?:should|do) (?:i|we) (?:need to )?(?:bring|wear|pack)(?: (?:for|on|to) (?:the|our|my) tour)?', 'what to (?:bring|wear)'],
    ja: ['(?:ツアーに(?:は)?)?何を(?:持っていけばいいですか|持って行けばいいですか|持参すればいいですか|着ていけばいいですか)', '持ち物は(?:何ですか|ありますか)'],
    zh: ['(?:我|我们)?(?:需要|要|该|应该)(?:带|准备|穿)(?:些)?(?:什么|哪些东西)(?:东西)?'] } },
];

const LANGUAGES = ['ko', 'en', 'ja', 'zh'];
const COMPILED = FAQ.flatMap(faq => LANGUAGES.map(language => ({ faq, language, words: new RegExp(`^(?:${faq.words[language].join('|')})$`, 'iu') })));
const HELLO = /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|안녕하세요|안녕하십니까|こんにちは|はじめまして|你好|您好)(?: there)?(?:[\s,.!、，。！~]+|$)/iu;
const END = /[\s.?!~。？！…\p{Extended_Pictographic}\uFE0F]+$/u;
const POLITE_EN = /^(?:please |excuse me,? )|(?:,? please|[,.]? (?:thanks|thank you))$/giu;
const SPACELESS = /[\s\u200B]+/gu;

/** @returns {null | { faq: typeof FAQ[number], language: string }} 글 전체가 자주 묻는 질문 하나인가 */
export function faqQuestion(text) {
  const own = plain(text).replace(/\s+/g, ' ').trim().replace(HELLO, '').replace(END, '');
  if (!own || own.length > 90) return null;
  const spoken = own.replace(POLITE_EN, '').replace(END, '');
  const joined = own.replace(SPACELESS, '');
  const hit = COMPILED.find(({ language, words }) => (language === 'en' ? [spoken, own] : [joined]).some(one => words.test(one)));
  return hit ? { faq: hit.faq, language: hit.language } : null;
}

/** 앞에서 누가 다쳤거나, 없어졌거나, 기사님이 안 왔거나, 급한 일이 있었다. 그 대화는 AI 와 담당자가 본다. */
const troubled = text => surelyUrgent(text) || realTrouble(text) || Boolean(driverMissing(text)) || soundsHurt(text);

/**
 * AI 를 부르지 않은 답. null 이면 전처럼 AI 가 답한다.
 * @param {{ text: string, earlier?: string[], signs?: Record<string, boolean>, beforeTrip?: boolean }} input
 *   earlier = 이 손님이 앞에서 쓴 글 · signs = 지금 글에서 읽은 급한 표시(하나라도 있으면 null) · beforeTrip = 예약 손님이고 아직 여행 날 전인가
 * @returns {null | (ReturnType<typeof composeChatReply> & { faq: string, asks: string })}
 */
export function faqAnswer({ text, earlier = [], signs = {}, beforeTrip = false }) {
  const asked = faqQuestion(text);
  if (!asked || (asked.faq.beforeTrip && !beforeTrip)) return null;
  // "我在哪里和司机见面？"는 기다리는 말로도 읽힌다. 글 전체가 만나는 곳을 묻는 말이고 여행 날 전이면 지금 기다리는 손님이 아니다.
  const calm = asked.faq.beforeTrip ? { ...signs, onTheSpot: false, maybeWaiting: false } : signs;
  if (Object.values(calm).some(Boolean) || soundsHurt(text) || earlier.some(one => typeof one === 'string' && troubled(one))) return null;
  const { faq, language } = asked;
  const entries = loadChatEntries();
  const own = faq.ids.map(id => entries.find(item => item.id === id));
  if (own.some(item => !item)) return null; // 매뉴얼에서 번호가 사라졌다: 빈 답을 보내지 않는다
  const base = { faq: faq.id, asks: faq.asks };
  if (faq.onlyText) {
    const write = lang => own.map(item => item[lang]).join('\n\n');
    return { reply: write(language), korean: write('ko'), undelivered: '', undeliveredKorean: '', escalate: false, urgent: false, language, note: '', entries: faq.ids, gap: false, ...base };
  }
  // 같은 번호를 AI 가 골랐을 때와 같은 글, 같은 담당자 알림. 앞 대화는 넘기지 않는다: 이 물음 하나의 답이다.
  return { ...composeChatReply({ raw: `CHECK | status=answer | lang=${language} | money=no | urgent=no | entries=${faq.ids.join(',')}`, entries, customerText: text, brief: true, language }), gap: false, ...base };
}
