/**
 * 자동 답장의 중앙 (운영자 2026-12-26 "중앙 통제 시스템처럼 중앙에서 하는 게"). WhatsApp, 메일, 인스타그램이 모두 여기를 거친다.
 *
 * 한 곳에 있는 것
 *   - 켜고 끄기: AUTO_CHANNELS(채널마다 스위치와 여는 날) + 한 번에 모두 멈추는 스위치 auto_reply_paused
 *   - 무엇을 답할지: decideAnswer. 매뉴얼(support-manual*.js) 하나, AI 는 번호만 고르고 글은 매뉴얼 문장 그대로다(support-chat.js)
 *   - 보낸 답의 기록: AUTO_REPLIES/{받은 글의 문서 번호}. 관리 화면, 폰 알림, 못 답한 질문 목록, 보관 기한 삭제가 모두 이 기록을 본다
 *   - 멈춘 답 찾기, 나가지 못한 글 지우기, 운영자 알림 글
 * 채널마다 다른 것은 얇은 연결 파일에만 둔다: 글을 어떻게 받아 묶는지, 답해도 되는 글인지, 어떻게 보내는지, 앞뒤에 붙는 안내.
 *   whatsapp-auto-reply.js · email-auto-reply.js · instagram-auto-reply.js · inquiry-auto-answer.js(사이트 견적 문의: 접수 메일 안에 답을 넣는다)
 * 새 채널 = AUTO_CHANNELS 한 줄 + runtime-flags.js 스위치 하나 + 연결 파일 하나. 답을 고르는 규칙을 연결 파일에 새로 쓰지 않는다.
 *
 * 홈페이지 채팅(api/chat.js)도 같은 매뉴얼과 같은 composeChatReply 로 답한다. 스위치와 기록은 전부터 있던 것을 그대로 쓴다.
 */
import { randomUUID } from 'node:crypto';
import { isOnAndNotStopped } from './runtime-flags.js';
import { customerLanguage, finishedModelText } from './support-manual-draft.js';
import { buildChatInput, buildChatInstruction, chatFailureReply, composeChatReply, joined, loadChatEntries, namesPersonalMatter, parseChatChoice, personalMatterReply, soundsHurt } from './support-chat.js';
import { NAMES_OUR_TEAM, plainAnswer } from './support-chat-short.js';
import { keepFromAi, withoutContacts } from './whatsapp-message-korean.js';

/** One record for every channel. The name is from the days when only WhatsApp had a bot; the document id is the inbox message id, which no two channels share. */
export const AUTO_REPLIES = 'whatsapp_auto_replies';
export const AUTO_REPLY_COUNTERS = 'whatsapp_auto_reply_counters';
export const AUTO_REPLY_PAUSE_FLAG = 'auto_reply_paused';

/**
 * openDate = the day (Korea) on which the privacy policy names this channel's automatic replies. '' = the policy does not name them yet: the channel stays
 * closed whatever its switch says. limits: conversation = replies in one consultation, day and month = all replies of the channel.
 */
export const AUTO_CHANNELS = Object.freeze({
  whatsapp: { label: 'WhatsApp', alertCategory: 'whatsapp-inbox', flag: 'whatsapp_auto_reply_enabled', openDate: '2026-12-27', limits: { session: 20, day: 100, month: 800 } },
  email: { label: '메일', alertCategory: 'email-inbox', flag: 'email_auto_reply_enabled', openDate: '', limits: { session: 1, day: 50, month: 500 } },
  instagram: { label: '인스타그램', alertCategory: 'instagram-inbox', flag: 'instagram_auto_reply_enabled', openDate: '', limits: { session: 10, day: 50, month: 500 } },
  // Sends nothing itself: its answer goes inside the receipt mail, under that mail's own limits (inquiry-auto-answer.js).
  inquiry: { label: '견적 문의', alertCategory: 'email-inbox', flag: 'inquiry_auto_answer_enabled', openDate: '', limits: {} },
});
export const channelOpenMs = channel => {
  const day = AUTO_CHANNELS[channel].openDate;
  return day ? Date.parse(`${day}T00:00:00+09:00`) : Infinity;
};
/** The channel's day, its switch, and the switch that stops every channel, both read at once. Not readable = closed. */
export async function channelOpen(db, channel, nowMs) {
  return Number.isSafeInteger(nowMs) && nowMs >= channelOpenMs(channel) && await isOnAndNotStopped(db, AUTO_CHANNELS[channel].flag, AUTO_REPLY_PAUSE_FLAG);
}
/** Written on or after that day. What a guest wrote before it, no AI reads: the policy did not name it yet. */
export const writtenSinceOpen = (channel, writtenAtMs) => Number.isFinite(writtenAtMs) && writtenAtMs >= channelOpenMs(channel);

export const LANGUAGES = ['en', 'ko', 'ja', 'zh'];
const SEND_TIMEOUT_MS = 8000;
const STUCK_AFTER_MS = 3 * 60_000;
export const UNSENT_TEXT_MS = 7 * 86_400_000;
const MAX_REPLY = 3500; // + the words a channel puts around it, and TEXT_ONLY

const kstDay = ms => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
/** The day's and the month's count of a channel. WhatsApp keeps the names it had. */
export const counterIds = (channel, nowMs) => {
  const own = channel === 'whatsapp' ? '' : `${channel}-`;
  return [`${own}day-${kstDay(nowMs)}`, `${own}month-${kstDay(nowMs).slice(0, 7)}`];
};

// ── 무엇을 답할지 ──
export const TEXT_ONLY = {
  en: 'I can only read text here. I cannot open photos, voice messages or files, so please write your question in words.',
  ko: '여기서는 글만 읽을 수 있습니다. 사진, 음성, 파일은 열 수 없으니 궁금한 점을 글로 적어 주세요.',
  ja: 'こちらではテキストのみ読むことができます。写真、音声、ファイルは開けませんので、ご質問を文章でお送りください。',
  zh: '这里只能阅读文字，无法打开照片、语音或文件。请用文字写下您的问题。',
};
/** A request for a person, alone or inside a sentence. After it the bot stays silent in this consultation. */
export const WANTS_PERSON = new RegExp([
  '^\\s*(?:(?:a |real )?(?:human|agent|person|staff|operator)(?:[ ,]*please)?|please[ ,]*(?:human|agent|staff|operator))[^\\p{L}\\p{N}]*$',
  '\\b(?:talk|speak|chat|connect(?: me)?|transfer(?: me)?|get me|contact) (?:to|with|through to) (?:an? |the |your |some)?(?:real |live |actual )?(?:human|person|someone|somebody|agent|staff|operator|representative|team member|one)\\b',
  '\\b(?:need|want|get|give|prefer|like) (?:me )?(?:to (?:talk|speak) (?:to|with) )?(?:an? |the )?(?:human|agent|operator|representative|staff member)\\b(?! (?:guide|driver))|\\b(?:real|live|actual) (?:human|person|agent)\\b|\\bhuman (?:agent|help|support|please)\\b|not (?:a |an )?(?:bot|robot|ai)\\b',
  '^\\s*(?:담당자|상담원|상담사|직원|사람)(?:님|분)?(?:요|이요)?[^\\p{L}\\p{N}]*$|(?:담당자|상담원|상담사|직원|(?<![\\d몇한두세네섯곱덟홉열] ?)사람)(?:님|분)?(?:이랑|랑|하고|과|와) ?(?:직접 ?)?말할(?: ?수|래|게)|(?:담당자|상담원|상담사|직원)(?:님|분)?(?:이랑|랑|하고|과|와|에게|한테|을|를|으로|로)? ?.{0,8}(?:연결|바꿔|불러|통화|얘기|이야기|말씀 ?나|말하고 ?싶|대화|상담|부탁|계신|계시|계세)|(?<![\\d몇한두세네섯곱덟홉열] ?)사람(?:(?:이랑|랑|하고|과|와|에게|한테|을|를|으로|로) ?.{0,8}| ?(?:좀 ?)?)(?:연결|바꿔|불러|통화|얘기|이야기|말씀 ?나|말하고 ?싶|대화|상담|부탁)|(?:봇|로봇|ai|에이아이) ?말고',
  '^\\s*(?:担当者|オペレーター|スタッフ|人間|有人)[^\\p{L}\\p{N}]*$|(?:担当者|オペレーター|スタッフ|人間|人)(?:と|に|へ)(?:直接)?(?:話|つな|繋|代わ|替わ|かわ|連絡|相談)|ボットではなく|AIではなく',
  '^\\s*(?:人工|人工客服|客服|真人)[^\\p{L}\\p{N}]*$|(?:转|轉|找|要|联系|聯繫|接)(?:一下)?(?:人工|真人|客服)|(?:和|跟|与)(?:真人|客服|工作人员|工作人員)|(?:不要|不想).{0,4}(?:机器人|機器人)',
].join('|'), 'iu');

/** "Are you a bot?", "Am I talking to a real person?": a question about who answers, and no request for a person. */
const ASKS_IF_AI = new RegExp([
  "\\b(?:are|r) (?:you|u)(?: (?:an?|the|real|really|just|actually|even|guys))* (?:bots?|chatbots?|robots?|ai|a\\.i\\.|machines?|humans?|person|people|automated|real)(?! (?:guide|driver))\\b(?: or (?:an? )?(?:real |actual |live )?(?:bot|robot|ai|machine|human|person)\\b)?|\\bis (?:this|it|that)(?: (?:an?|the|real|really|just|actually))* (?:bot|chatbot|robot|ai|a\\.i\\.|machine|human|person|automated|automatic)(?! (?:guide|driver))\\b(?: or (?:an? )?(?:real |actual |live )?(?:bot|robot|ai|machine|human|person)\\b)?",
  "\\bam i (?:really |actually )?(?:talking|speaking|chatting|texting|writing)(?: here)? (?:to|with) (?:an? |the )?(?:real |live |actual )?(?:bot|chatbot|robot|ai|machine|human|person|someone real)\\b(?: or (?:an? )?(?:real )?(?:bot|robot|ai|machine|human|person)\\b)?|\\b(?:bot|robot|ai|machine) or (?:an? )?(?:real )?(?:human|person)\\b|\\b(?:human|person) or (?:an? )?(?:bot|robot|ai|machine)\\b",
  '(?:^|[.!?~\\n]) ?(?:(?:안녕하세요|혹시|지금|여기|이거|이건|거기|그쪽|저기요?|답(?:하|해)[가-힣 ]{0,6}(?:분|게|건|거)[은는이]?)[.!~, ]*)*(?:진짜 |실제 )?(?:봇|로봇|ai|에이아이|챗봇|기계|사람|자동 ?답장)(?:이세요|이에요|예요|이신가요|인가요|이야|야|입니까| ?(?:이 ?|게 ?)?맞(?:나요|으신가요|으세요|으시죠|죠|습니까|아요(?= ?[?？])|아(?= ?[?？])))',
  '(?:AI|ボット|ロボット|人間|自動(?:返信|応答)|(?<![\\d何一二三四五六七八九十])人)(?:さん)?(?:です|でしょう|なの|の方です)か?',
  '(?:你|您|这|這)(?:们|們)?(?:是不是|是)(?:一个|一個|个|個)?(?:真人|人工|机器人|機器人|AI|人)(?:客服)?(?:吗|嗎|(?:还是|還是)(?:真人|人工|机器人|機器人|AI|人)|(?=[?？]))',
].join('|'), 'giu');
/** The message without that question: it is answered by a fixed line, so no AI reads it and its words ("bot") hold back nothing else. */
export const withoutAskingWho = text => String(text).replace(ASKS_IF_AI, ' ');
/** A request for a person. "Am I talking to a real person?" alone is none. */
export const wantsPerson = text => WANTS_PERSON.test(withoutAskingWho(text));
export const IS_AI = {
  en: 'You are chatting with CocoTrip\'s AI. To talk to a person, send HUMAN.',
  ko: '지금은 CocoTrip의 AI가 답하고 있어요. 사람과 말하려면 HUMAN이라고 보내 주세요.',
  ja: '現在はCocoTripのAIがお答えしています。担当者とお話しになりたい場合は HUMAN と送ってください。',
  zh: '现在是CocoTrip的AI在回复您。需要人工服务请发送 HUMAN。',
};
const ONLY_A_GREETING = /\b(?:hi|hello|hey|good (?:morning|afternoon|evening)|please|ok(?:ay)?|so|um+|wait|or|and|there|sorry|just|curious|wondering|an?|real|human|person|bot|robot|ai|machine)\b|안녕하세요|안녕|혹시|저기요?|궁금[가-힣]*|こんにちは|こんばんは|すみません|ちなみに|これは|は|你好|您好|请问|請問/giu;

/** The words ask to cancel, to change or for money back: the same judgement as in the answer itself, for text that no AI is asked about. */
export const asksForChange = text => /(?:^|· )취소/.test(composeChatReply({ raw: 'CHECK | status=handoff | lang=en | money=no | entries=none', entries: loadChatEntries(), customerText: text }).note);


// ── 건강·식사 이야기 ──
// Wider than namesPersonalMatter, and only for the bots: a hit costs no more than a person's answer (the website chat puts 119 first on such words).
const ROW = '(?:(?:^|[^\\d.])[1-5]|몇) ?';
const CARE_MORE = new RegExp([
  "\\b(?:can ?not|can'?t|must ?n[o']?t|should ?n[o']?t|not allowed to) have\\b|\\b(?:can ?not|can'?t|could ?n[o']?t|must ?n[o']?t|should ?n[o']?t|do(?:es)? ?n[o']?t|unable to|not able to|not allowed to|never|avoids?) (?:to )?(?:drink|digest|tolerate|touch)\\b|diarrh|upset stomach|stomach ?ache|temperature of \\d|(?:bit of a|slight|mild) (?:temperature|fever)|on a drip|\\biv drip|(?:my|our|body|friend'?s) temperature|temperature (?:is|was|at|now|reads?|shows?|says?)? ?(?:about |over |around |at |now )?(?:3[6-9]|4[0-3]|9[89]|10[0-6])|(?:running|has|have|got) a (?:high )?temperature|(?<![\\d.])(?:3[789]|4[01])(?:\\.\\d| ?(?:도(?!선)|度(?!線|线)|° ?c?|c\\b|degrees))|(?:threw|throw(?:s|ing)?) up|feel(?:s|ing)? (?:very )?hot|(?:caught|has|have|got) a (?:bad )?cold|\\billn|\\btummy|\\bmilk\\b|\\bdairy\\b|\\bnuts?\\b",
  // Every "열" is a fever, unless it is a row of seats ("2열", "몇 열"), a number ("열 명", "열두 명") or another word ("열차", "문을 열어요").
  `(?<!${ROW}|(?:^|[^가-힣]|[창차대앞뒤옆])문을? ?|[배정진나계서])열(?! ?나란| ?(?:명|시(?!작)|개|살|번|분|사람|곳|대|쪽)|차|쇠|흘|선|띠|어|려|리|린|렸|었|고 |면|지 |람|심|정|매|기구|한|두|세|네|다섯|여[섯덟]|일곱|아홉)`,
  '고열|미열|발열|(?<!해)설사|배탈|탈이? ?(?:나|났)|못 ?(?:마|드[세시셔십실])|(?:마실|먹을|드실) 수 ?(?:가|는)? ?없|(?:먹으|마시|드시)면 ?(?:안|탈|배|속)|안 ?(?:맞는|받는) ?음식|우유|유당|견과|체온|이마가|몸살|감기',
  '下痢|お腹(?:を|が|に)|飲めな|飲めませ|飲むと|食べると|食べては|熱(?:が|を|っぽ|あり|ある|出)|発熱|風邪|苦手|牛乳|乳製品',
  '拉肚子|腹泻|腹瀉|不耐|感冒|着凉|吐了|不能喝|喝不了|不能碰|忌口|戒口|发热|發熱|发高烧|牛奶|乳制品|乳製品|坚果|堅果',
  // More of the same in each language: illnesses, injuries, medicine, a body that needs help.
  "\\bcough|\\brash(?:es)?\\b|heart (?:condition|problem|disease)|\\b(?:my|his|her|a) (?:bad )?(?:knee|leg|hip|ankle)\\b|(?:bad|sore) (?:knee|leg|hip|back|throat|foot|feet)|(?:knee|leg|hip|back) (?:is|are) (?:bad|sore)|migraine|(?:car|motion|sea|travel) ?sick|\\bflu\\b|\\bcovid|tested positive|burning up|\\bchills\\b|not (?:feeling|doing) (?:so |too |very )?well|under the weather|infect|chicken ?pox|measles|\\badhd\\b|\\b(?:cane|walker|crutch(?:es)?)\\b|(?:can ?not|can'?t|unable to) (?:walk|stand|climb)|breast ?feed|nause|cramps|\\bchemo|blood pressure|panic attack|\\banxiety|depress(?:ed|ion)|\\bfasting\\b",
  '기침|코피|천식|치매|심장|무릎(?! ?(?:위|에) ?(?:에 ?)?(?:안고|안아|안으|앉|올리고|올려))|발진|두통|멀미|독감|코로나|확진|오한|컨디션|(?<![가-힣])속이 |메스꺼|울렁|감염|수두|자폐|지팡이|목발|못 ?걸|걷기 ?(?:힘|어려|불편)|거동|(?:다리|몸|허리)(?:가|이)? ?불편|수유|생리|항암|혈압|우울|금식|입덧|탈수(?! ?(?:있|없)(?:나요|을까|습니까|는지|어요 ?\\?))|(?<!(?:명|명이|명도|까지|까지는|다|모두|같이|함께) ?)탈수|쏘였|처졌|아픈|아프|탈진|수액|링거',
  '咳|発疹|湿疹|捻挫|捻った|鼻血|認知症|心臓|膝(?!の上)|酔い|酔う|酔っ|インフル|コロナ|陽性|寒気|気分が|感染|水疱瘡|水ぼうそう|自閉|目が見え|耳が聞こえ|杖|歩けな|歩くのが|不自由|授乳|癌|がん(?:患者|治療)|抗がん|血圧|うつ|断食|つわり|ぐったり',
  '咳|疹|鼻血|痴呆|心脏|心臟|膝盖|膝蓋|晕车|晕船|暈車|暈船|流感|新冠|阳性|发冷|發冷|恶心|噁心|想吐|急诊|急診|水痘|自闭|自閉|眼睛看不|视障|視障|听不见|聽不見|听障|聽障|拐杖|走不远|走不遠|走不动|走不動|腿脚|腿腳|哺乳|母乳|化疗|化療|血压|血壓|焦虑|焦慮|抑郁|憂鬱|孕吐|没精神|沒精神',
].join('|'), 'iu');
// Food beside a "no", a "without" or an "only" can be a diet or an allergy, in whichever order or wording it comes, also in different messages that we read
// together. We do not try to tell: a person answers, from then on for the whole consultation. A plain question about food ("Is lunch included?") has no such word.
const EATING = /\b(?:foods?|eat(?:s|ing)?|drinks?|meals?|lunch(?:es)?|dinner|breakfast|snacks?|menu|restaurants?|bbq|juice|alcohol|meat|beef|pork|chicken|fish|seafood|shellfish|eggs?|rice|noodles?|bread|spicy|soy|kimchi)\b|먹|마시|마실|드시|드실|음식|식사|점심|아침밥|저녁밥|밥|식당|메뉴|고기|돼지|닭|생선|해산물|계란|달걀|주스|(?<![미예기])술|매운|김치|食|飲|ご飯|ごはん|ランチ|お昼|肉|魚|卵|辛い|ジュース|酒|餐|饭|飯|吃|喝|鱼|海鲜|海鮮|鸡蛋|辣|果汁/iu;
const LIMIT = /n't\b|\b(?:not|can ?not|cant|dont|never|no|without|avoid|only|except|instead|free|allowed|limit|special|restrict\w*)\b|못|안 |않|없|빼|말고|제외|금지|조심|제한|ない|なし|ませ|ぬき|抜き|以外|だけ|禁|不|没|沒|无|無|别|別|除了|只/iu;
const plain = text => String(text || '').normalize('NFKC').replace(/[\u2018\u2019\u0060]/g, "'");
export const namesCare = text => namesPersonalMatter(text) || (EATING.test(plain(text)) && LIMIT.test(plain(text))) || CARE_MORE.test(plain(`${text || ''}\n${joined(text)}`));

// ── 오늘 일 ──
// Real AI, two runs of 154 invented questions (2026-12-27): "We want to keep the van 2 more hours tonight, is that ok?" and "Has the driver arrived? We are at T2"
// got the right entry, but in one of the two runs the model called that a whole answer, so nobody was told. Whether a person hears of such a message does not
// depend on the model. Two things decide, and a hit costs one alert: the entry that goes out (whoever is told where the driver waits, how long he waits or what more
// hours cost may be standing there now, in words that no list knows), and words about now: today, where the guest or the driver is, a delay, more time with the van.
const ABOUT_THE_DRIVER = new Set(['MEET-1', 'MEET-2', 'MEET-3', 'MEET-4', 'MEET-5', 'AIR-2', 'AIR-3', 'AIR-14', 'SHOW-6', 'CHAR-2', 'TOUR-15']);
const TODAY = /\b(?:today|tonight|now|this (?:morning|afternoon|evening))\b|오늘|지금|방금|아까|今日|本日|今朝|今晩|ただ今|ただいま|今(?![度回年月週後ま頃ご])|今天|今晚|今早|今夜|现在|現在|刚才|剛才/iu;
const ON_THE_SPOT = new RegExp([
  "\\b(?:just (?:landed|arrived)|(?:have|has|we|i|flight) (?:already )?(?:landed|arrived)|(?:we|i)'ve (?:just |already |now )?(?:landed|arrived)|(?:in|for|since) (?:about |the last )?\\d{1,3} ?min(?:ute)?s?|since \\d{1,2}[:.]\\d\\d)\\b",
  "\\b(?:we|i)(?:'re|'m| are| am) (?:now |already |still |all )?(?:here|at|outside|waiting|standing|lost|late|running (?:\\d{1,3} ?min\\w* )?late|in the|on the way)\\b|\\bstill waiting\\b|^[^\\p{L}\\p{N}]*(?:(?:ok(?:ay)?|thanks?|thank you|thx)[ ,.!]+){1,3}(?:and )?(?:(?:we|i)(?:'re|'m| are| am) )?(?:still |just )?waiting\\b|\\bwaiting (?:for (?:the|our|my) (?:driver|van|car)|outside|here|in the)\\b",
  "\\bwhere(?:'s| is| are) (?:the|our|my|your) (?:driver|van|car|guide)|\\b(?:is|has) (?:the|our|my) (?:driver|van|car) (?:here|there|arrived|coming|on)|(?:can ?not|can'?t|could ?n[o']?t|do ?n[o']?t) (?:find|see|reach) (?:him|her|them|you|(?:the|our|my|any) (?:driver|van|car|guide|exit|gate|pick|meeting))|\\b(?:no|not a) (?:van|driver|car) (?:here|there|yet)\\b|(?:driver|van|car) (?:is ?n[o']?t|is not|has ?n[o']?t|has not|did ?n[o']?t) (?:here|there|come|arrived|show|answer|pick)|\\bnobody (?:is |has )?(?:here|there|came|come)|\\bwhere (?:are|r) (?:you|u)\\b(?! (?:located|based|from))|\\bwhere is (?:he|she)\\b|\\bstill no (?:driver|van|car)|\\bno sign of\\b|\\b(?:no ?one is|he(?:'s| is) not|she(?:'s| is) not) here\\b|\\bready to go\\b|\\bjust got (?:here|there)\\b|(?:do ?n'?t|do not|can'?t|cannot) see (?:any ?(?:one|body|driver|van|car)|him|her)\\b|\\b(?:driver|van|car|pick ?up)(?: (?:is )?not here| late)\\b|^[^\\p{L}\\p{N}]*(?:(?:the |our |my )?driver|waiting)[^\\p{L}\\p{N}]*$|(?:missed|left without)|\\bis (?:he|she) (?:here|coming)|\\d{1,3} ?min(?:ute)?s? (?:late|later)\\b|(?<!\\b(?:if|when) (?:the |our |my )?)(?:driver|van|car|guide|pick ?up|flight|plane|train) (?:is|was|has been|got) (?:late|delayed)",
  "\\b(?:want|need|like|can|could|may) (?:we |i |to |us )*(?:keep|extend|stay)\\b.{0,30}\\b(?:hours?|longer|later|time)\\b|\\bextend (?:the|our|my) (?:tour|van|time|booking|charter|car|hours)\\b",
  '전화를? ?안 ?받|아무도 ?(?:없|안)|(?:기사님?|차|버스)(?:은|는|이|가)? ?언제 ?(?:오|와|도착)|(?:분|시간) ?(?:정도 ?|쯤 ?)?(?:늦|지연)|지연됐|연착|놓쳤|도착했|기다리고 ?있|기다리는 ?중|도착(?:하지|을|이)? ?(?:않|못 ?[했하]|안 ?[했하])|안 ?도착|(?:기사|가이드|버스|밴|차량|(?<![열기막첫]|전동)차)(?:님|분)?(?:은|는|이|가|도)? ?(?:(?:아직도?|지금도?|여태|계속|\\d{1,3} ?분째) ?){0,2}(?:(?:오|오시)지 ?(?:않(?:았|으셨|고 ?[있계]|네요|는데|아요)|못 ?했)|안 ?오고 ?[있계])|안 ?보(?:여|이|입)|(?<!(?:가격|요금|홈페이지|사이트|링크|메뉴)[^.\\n]{0,14})못 ?찾|안 ?(?:왔|와|오[셨시세네는])|(?:왔|오셨|도착하셨|계신|계세)(?:나요|어요|는지|가요|죠)|어디(?:세요|쯤|신가|계)|안 ?계[세시]|차가 ?없|(?:로비|호텔 ?앞|공항|출구|정문|입구)(?:에|앞에)? ?(?:있어요|있습니다|나왔|왔)|(?:기사님?|가이드님?|차량?|버스)(?:은|는|이|가)? ?어디(?!서|에서)|연장 ?(?:하|되|할|해|이 ?되|가능)|더 ?(?:쓰|타|이용하)고 ?싶',
  'まだ来|来ない|(?:ドライバー|運転手|ガイド|迎え|車)(?:さん)?(?:の車)?は ?(?:どこ|いつ来|まだ)|(?:分|時間)(?:ほど|くらい|ぐらい)?(?:遅れ(?!たら|る場合|た場合)|遅延)|(?:ロビー|ホテル|空港|出口|到着口)(?:の前)?にいます|誰もい|乗り遅れ|電話に出(?:ない|ませ|てくれ)|到着(?=[^\\p{L}\\p{N}]*$)|着きました|着いた|着いて(?:い)?ます|到着して(?:い)?(?:ない|ませ)|到着しました|到着して(?:い)?ます|まだですか|(?:車|ドライバー|運転手|迎え)(?:さん)?[がはも] ?いませ|待って(?:い)?(?:ます|る(?!間))|(?<!(?:料金|価格|値段|サイト|ページ|リンク)[^。\\n]{0,10})見(?:つか|当た)(?:ら|り)|見えな|来(?:て(?:い)?な|ませ)|今どこ|どこにい|延長(?:でき|し|をお)',
  '^[^\\p{L}\\p{N}]*到了[^\\p{L}\\p{N}]*$|[司师師].{0,2}(?:呢|到哪)|[司师師].{0,2}(?:什么时候|什麼時候)(?:到|来|來)|(?:电话|電話)(?:打不通|没人接|沒人接|不接)|(?:迟到|遲到|晚到)|[晚迟遲].{0,3}(?:分钟|分鐘|小时|小時)|晚点了|晚點了|延误了|延誤了|[你您]们?(?:們)?在哪|没有人|沒有人|没人来|沒人來|错过了|錯過了|刚到|剛到|刚下|剛下|[司师師]机?(?:傅)?.{0,3}(?:到了|在哪|在哪里|在哪裡|来了|來了)|(?:我们|我們|我)(?:已经|已經)?(?:在(?!.{0,8}(?:预|預|网|網|考|想|计|計))|到了)|正在等|在等|等了|找不到|看不到|没看到|沒看到|没来|沒來|没到|沒到|没有(?:来|到)|沒有(?:來|到)|还没到|還沒到|(?:延长|延長|加)(?:\\d|两|兩|一|几|幾)?个?(?:小时|小時|时间|時間)',
].join('|'), 'imu');
// A sentence can come in two messages, so it is read across the line break as well.
const onTheSpot = text => ON_THE_SPOT.test(plain(`${text || ''}\n${joined(text)}`));
// Somebody who is gone, a threat, a fire, a theft: a person hears of the message, whatever the model picked, and the guest reads after the answer that our team
// looks at it and to call 119 or 112 first. No answer is taken away, so it may be generous: a lost umbrella rings once too. A plain "can you help me?" does not.
const IN_TROUBLE = new RegExp([
  "\\b(?:missing|lost|disappeared|vanished|kidnap\\w*|knife|gun|weapon|threat\\w*|attack\\w*|assault\\w*|robbed|robbery|stolen|stole|harass\\w*|stalk\\w*|police|unsafe|in danger|scared|afraid|frightened|terrified|strangers?|evacuat\\w*)\\b|(?<!\\b(?:i|we|you|he|she|they|to|not|no|don't|anyone|people|and|or|husband|wife|father|friends?) )\\bsmoke\\b(?!-| ?free)|\\bsparks?\\b(?=,? (?:and|from|in|under|coming)\\b)|\\bopen (?:my|our) door|(?:^|[.!?,\\n]) ?(?:please )?help(?: me| us)?(?: please)? ?(?:[!.,]|$)|\\bfires?\\b(?! ?(?:works?|place|show|pit))|\\b(?:is|are|keeps?) following (?:us|me)\\b|(?:can ?not|can'?t|could ?n[o']?t) find (?:my|our|him|her|them)\\b",
  '사라졌|사라지[셨시]|없어졌|없어지[셨시]|실종|잃어버|안 ?보여|납치|흉기|칼(?!국수|로리|제비|칼)|위협|협박|무서워|무섭|폭행|낯선|때려|때렸|쫓아|따라(?:와|오[고는])|훔쳐|도둑|소매치기|경찰|(?<!문)화재|불이? ?(?:났|나[고서요]|나는 ?(?:중|것)|붙었|붙어)|연기가 ?(?:나|났|자욱|보|들어|가득)|대피|살려',
  'はぐれ|いなくな|行方不明|迷子|見つから|(?<!(?:料金|価格|値段|サイト|ページ|リンク)[^。\\n]{0,10})見つかりませ|誘拐|ナイフ|刃物|包丁|脅[さしかす迫]|襲われ|殴|盗まれ|スリに|つけられ|ついて(?:くる|きて|きます)|怖[いく]|知らない人|警察|火事|火災|燃えて|煙が|避難|助けて',
  '走散|走丢|走丟|走失|失踪|失蹤|不见了|不見了|找不到|绑架|綁架|(?<!剪)刀|威胁|威脅|抢劫|搶劫|被抢|被搶|被偷|小偷|扒手|跟踪|跟蹤|跟着我们|跟著我們|打人|疏散|害怕|陌生|警察|报警|報警|着火|起火(?!锅|鍋)|失火|火灾|火災|冒烟|冒煙|救命',
].join('|'), 'iu');
/** The chat of the site asks it too (2026-12-27): there every message reaches Telegram, but the urgent mark and 119 hung on the entry that the model picked. */
export const inTrouble = text => IN_TROUBLE.test(plain(`${text || ''}\n${joined(text)}`));
export const isOnTheDay = text => TODAY.test(plain(text)) || onTheSpot(text) || inTrouble(text);
// Names the driver, the van or the place where they meet. Few words and no wording: beside a hand-over or a mere greeting that is enough to ring.
const DRIVER_OR_PLACE = /\b(?:driver|van|minivan|car|bus|guide|pick(?:ed|ing)?[- ]?up|lobby|exit|gate|arrivals?)\b|기사|가이드|차량|(?<![열기막첫]|전동)차(?:[가는를도]|(?= ?(?:안 ?(?:오|와|왔|보)|아직|언제|도착)))|버스|픽업|로비|출구|ドライバー|運転手|ガイド|車|バス|迎え|ロビー|出口|司机|司機|师傅|師傅|导游|導遊|车|車|接机|接機|大堂|大厅|大廳/iu;
export const namesDriverOrPlace = text => DRIVER_OR_PLACE.test(plain(text));
// For the wording only (ON_THE_SPOT_REST). A late flight, another day or a plan: that guest reads the usual hand-over with the whole cancellation rule.
const NOT_YET = /\bbook|\bplan|예약|일정|플래너|予約|预订|預訂|预约|預約|安排|\btomorrow\b|\bday after\b|\bnext (?:day|week|month)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\bflights?\b|\bplane\b|\btrain\b|\bferry\b|\bmiss(?:ed)?\b|make it|내일|모레|다음 ?(?:주|달|날)|[월화수목금토일]요일|비행기|항공|연착|결항|기차|ktx|놓쳤|못 ?(?:가|갈|갑|타|탈)|明日|明後日|あさって|来週|翌日|曜日|飛行機|フライト|便|電車|列車|乗り遅れ|行けな|明天|后天|後天|下周|下週|周[一二三四五六日]|星期|飞机|飛機|航班|火车|火車|高铁|高鐵|错过|錯過|去不了|赶不上|趕不上/iu;
export const mayWaitForTheDriver = text => onTheSpot(text) && namesDriverOrPlace(text);
export const waitsForTheDriver = text => mayWaitForTheDriver(text) && !NOT_YET.test(plain(text));
// Only thanks: nothing is left when the words of thanks are taken out. So whatever stands beside them, in any wording, reaches a person:
// "We need the van for two more hours tonight, thanks".
const THANKS = /\bthank|\bthx\b|감사|고마|고맙|ありがと|感謝|谢|謝/iu;
const WORDS_OF_THANKS = /\bfor (?:(?:the|our|your|this|today's|a|an|such|very|great|good|nice|wonderful|amazing|lovely|perfect|best) )*(?:tour|trip|day|time|help|service)\b|\b(?:great|good|nice|wonderful|amazing|lovely|perfect|best) (?:tour|trip|day|time|night|evening)\b|\b(?:thanks?|thank you|thx|you|so|very|much|a lot|guys|all|for|the|our|your|my|a|an|and|it|was|were|had|we|i|really|great|good|nice|wonderful|amazing|lovely|perfect|best|fun|enjoyed|today|tonight|everything|good ?bye|bye)\b|(?:투어|여행)(?:도|가|는|를)?(?= ?(?:정말 ?|너무 ?|진짜 ?)*(?:감사|고마|고맙|좋았|즐거))|감사(?:합니다|했습니다|해요|했어요|드려요|드립니다)?|고(?:마|맙)[가-힣]*|정말|너무|진짜|많이|오늘|덕분에|즐거웠[가-힣]*|좋았[가-힣]*|좋은 ?(?:하루|밤|저녁)|(?:되|보내|계|가)세요|안녕히|ありがとう?(?:ございま(?:す|した))?|感謝(?:します|いたします)?|どうも|本当|今日|本日|とても|楽しかったです|最高でした|さようなら|[にはをのも]|谢+|謝+|感谢|感謝|多谢|多謝|非常|今天|[你您]们?|[你您]們|再见|再見|开心|開心|[很的了太]/giu;
const onlyThanks = text => THANKS.test(text) && !/[?？]/.test(text) && !/\p{L}|\p{N}/u.test(plain(text).replace(WORDS_OF_THANKS, ' '));

async function askManual({ question, personal, earlier, earlierForAi, today = false, nonText = false, short = false, createModel, recordUsage }) {
  try {
    // Without a separate consent no AI reads words about health, a diet or a belief: not now, and not as an earlier turn. The same for any other
    // message that no AI may read, and for the whole consultation once the guest has told about an illness, a diet or a belief: a person answers.
    if (personal || namesCare(question) || keepFromAi(question)) return { ...personalMatterReply({ customerText: question, earlier, brief: short, maybeWaiting: mayWaitForTheDriver(question) }), personal: true, gap: false };
    // The bot's own earlier replies stay out altogether: one of them can tell about such words too ("call 119", the entry about food).
    const safe = earlierForAi.filter(text => !keepFromAi(text));
    const past = (keepFromAi([...safe, question].join('\n')) ? [] : safe).map(text => ({ role: 'user', text: withoutContacts(text) }));
    const entries = loadChatEntries();
    const model = await createModel({ model: 'gemini-2.5-flash', systemInstruction: buildChatInstruction(entries),
      generationConfig: { temperature: 0, maxOutputTokens: 200, thinkingConfig: { thinkingBudget: 0 } } });
    const result = await model.generateContent(buildChatInput(withoutContacts(question), past));
    recordUsage(model, result);
    const fromChoice = raw => composeChatReply({ raw, entries, customerText: question, earlier, onTheSpot: waitsForTheDriver(question), maybeWaiting: mayWaitForTheDriver(question), brief: short });
    const raw = finishedModelText(result);
    let answer = fromChoice(raw);
    // Without the model's own word on money the answer would tell about wrong charges and the shop's tax as well.
    const again = (status, ids) => fromChoice(['CHECK', `status=${status}`, `lang=${answer.language}`, `money=${parseChatChoice(raw)?.money || ''}`, `entries=${ids.join(',') || 'none'}`].join(' | '));
    const onTheDay = today || isOnTheDay(question);
    const aboutTheDriver = answer.entries.some(id => ABOUT_THE_DRIVER.has(id));
    if (!answer.escalate) {
      // The same entries, with the sentence that the team looks at the rest.
      if (answer.entries.length && (onTheDay || aboutTheDriver)) answer = { ...again('partial', answer.entries), gap: false };
      // The model heard only a greeting. "Thank you for today!" is one; "Hi, we're here. Where is the driver?" is not.
      else if (!answer.entries.length && (onTheDay || namesDriverOrPlace(question)) && !onlyThanks(question)) answer = { ...again('handoff', []), gap: false };
    }
    // A channel takes 4,000 characters or less. The model puts the most important entry first, so the last one goes and staff is told.
    while (answer.reply.length > MAX_REPLY && answer.entries.length > 1) answer = again('partial', answer.entries.slice(0, -1));
    // The plain questions of support-chat-short.js, and only as the first and whole message of a consultation. Who is told stays as it is.
    const plainOne = short && !nonText && !onTheDay && !earlier.length && plainAnswer(question);
    // The team is named in it, so the team is told, also when the model heard only a greeting.
    if (plainOne?.some?.(block => NAMES_OUR_TEAM.includes(block)) && !answer.escalate) answer = { ...answer, escalate: true, note: '취소·변경·환불 문의' };
    if (plainOne) answer = { ...answer, ...Object.fromEntries([['reply', answer.language], ['korean', 'ko']].map(([name, lang]) => [name, plainOne.map(block => block[lang]).join('\n\n')])),
      // A price needs nobody, so it goes out as it is although our team could not be told.
      ...(plainOne.some(block => NAMES_OUR_TEAM.includes(block)) ? {} : { undelivered: '', undeliveredKorean: '' }) };
    return { ...answer, onTheDay, everyTime: onTheDay || aboutTheDriver || namesDriverOrPlace(question) || Boolean(answer.help) };
  } catch (error) {
    // The code only: an SDK error can quote the request, which holds the customer's text.
    console.warn(`[AUTO_REPLY] model failed code=${/^[A-Z_]{1,40}$/.test(error?.code || '') ? error.code : 'unknown'}`);
    return { ...chatFailureReply('en', question, earlier), onTheDay: today || isOnTheDay(question), everyTime: today || isOnTheDay(question) };
  }
}

/** composeChatReply's note is Korean with entry ids. The alert carries one of these fixed sentences instead. */
export const AUTO_ALERT_REASONS = Object.freeze({
  person: '손님이 사람과 이야기하고 싶어 합니다. 이 상담에는 봇이 더 답하지 않습니다.',
  danger: '손님이 아프거나 다쳤을 수 있습니다. 먼저 봐 주세요.',
  now: '오늘 일이나 지금 일을 묻는 글입니다. 먼저 봐 주세요.',
  change: '취소·변경·환불 문의입니다. 봇은 규칙만 안내했습니다.',
  quote: '가격이나 예약 문의입니다. 봇은 가격표의 값이나 예약 화면을 안내했습니다.',
  missing: '봇의 안내에 답이 없는 질문입니다.',
  staff: '담당자 확인이 필요한 답입니다. 봇은 확인하겠다고 답했습니다.',
  personal: 'AI에 맡기지 않은 글입니다. 직접 읽고 답장해 주세요.',
  unread: '글이 아닌 메시지(사진·음성 등)입니다. 봇은 글로 적어 달라고 답했습니다.',
  handed: '봇이 답하지 않은 글입니다. 직접 답장해 주세요.',
  unknown: '봇의 답장이 나갔는지 확인하지 못했습니다. 대화를 보고 직접 답장해 주세요.',
  stuck: '봇이 답하다가 멈춘 글입니다. 직접 답장해 주세요.',
});
const reasonOf = note => (note.startsWith('아프거나') ? 'danger' : note.startsWith('급한') ? 'now' : note.startsWith('취소') ? 'change' : note.startsWith('가격') ? 'quote'
  : note.startsWith('담당자') ? 'staff' : 'missing');

/** Fixed sentences, a count, a deadline and the admin link: never the customer's text, number or name (it is mirrored to Discord). */
export function buildAutoReplyAlert({ reason, count, deadline, adminUrl, channel = 'whatsapp' }) {
  return [`${AUTO_CHANNELS[channel].label} 답이 필요한 글 ${count}건`, AUTO_ALERT_REASONS[reason],
    ...(deadline ? [`답할 수 있는 마감: ${deadline}`] : []), `관리 화면: ${adminUrl} (AI 센터 → 회사 메일 · WhatsApp)`].join('\n');
}

/**
 * The words of the reply, before the footer. The same judgement for every channel.
 * @param {{ question: string, personal: boolean, lastLanguage?: string, earlier: string[], earlierForAi: string[], wantsPerson?: boolean, nonText?: boolean, today?: boolean }} turn
 * @returns {Promise<{ reply: string, korean: string, undelivered: string, undeliveredKorean?: string, language: string, entries: string[], escalate: boolean, reason: string, pause: boolean, gap?: boolean, everyTime?: boolean, saysAi?: boolean }>}
 *   escalate = a person must look at it too, reason = one of AUTO_ALERT_REASONS, everyTime = it rings although the same reason has just rung
 */
export async function decideAnswer(turn, input) {
  const rest = withoutAskingWho(turn.question);
  // Somebody hurt or in trouble comes before the question who answers, whatever else the words may be.
  if (rest === turn.question || soundsHurt(turn.question, turn.earlier) || inTrouble(turn.question)) return answerQuestion(turn, input);
  // Whoever asks gets the truth first, and then the answer to the rest of the message.
  const more = turn.nonText || turn.wantsPerson || turn.today || /\p{L}|\p{N}/u.test(rest.replace(ONLY_A_GREETING, ' ')) ? await answerQuestion({ ...turn, question: rest.trim() || turn.question }, input) : null;
  const own = customerLanguage(turn.question);
  const language = more?.language || (LANGUAGES.includes(own) ? own : 'en');
  const first = (text, lang) => [IS_AI[lang] || IS_AI.en, ...(text ? [text] : [])].join('\n\n');
  if (!more) return { reply: first('', language), korean: IS_AI.ko, undelivered: '', undeliveredKorean: '', language, entries: [], escalate: false, reason: '', pause: false, saysAi: true };
  return { ...more, reply: first(more.reply, language), korean: first(more.korean, 'ko'), saysAi: true,
    ...(more.undelivered ? { undelivered: first(more.undelivered, language), undeliveredKorean: first(more.undeliveredKorean || '', 'ko') } : {}) };
}

async function answerQuestion(turn, input) {
  if (turn.wantsPerson || wantsPerson(turn.question)) {
    // No model: the hand-over, with 119 and 112 or the cancellation rule on top when the words call for them.
    // An allergy or a driver who has not come keeps its own words, although a person is asked for as well. They are added to the usual hand-over and take
    // nothing from it: "In the lobby, but the typhoon ..." still reads that the weather is decided by a person.
    const waiting = Boolean(input.short) && mayWaitForTheDriver(turn.question);
    // "HUMAN" says nothing about the guest's language, so the message before decides. Words in Korean, Japanese or Chinese speak for themselves: "花生过敏，转人工" after
    // an English "Hello" is Chinese. Only Han characters after a Japanese message can be Japanese.
    const own = customerLanguage(turn.question.slice(0, 4000));
    const unclear = turn.question.trim().split(/\s+/).length < 3 && turn.lastLanguage && (own === 'en' || (own === 'zh' && turn.lastLanguage === 'ja')
      || (own === 'ko' && /^[^\p{L}]*human\b/iu.test(turn.question) && !waiting && !soundsHurt(turn.question, turn.earlier) && !namesCare(turn.question))); // "HUMAN 명동역": a guest copies the Korean name of a place
    const language = /担当者|オペレーター|スタッフ|^[^\p{L}]*有人[^\p{L}]*$/u.test(turn.question) ? 'ja' : unclear ? turn.lastLanguage : own;
    const answer = input.short && namesCare(turn.question) ? personalMatterReply({ customerText: turn.question, earlier: turn.earlier, brief: true, maybeWaiting: waiting, language })
      : composeChatReply({ raw: '', entries: [], customerText: turn.question, earlier: input.short ? turn.earlier : [], maybeWaiting: waiting, brief: Boolean(input.short), language });
    return { ...answer, language, // A missing child or a threat rings as "look at it first", although a person is asked for as well.
      reason: soundsHurt(turn.question, turn.earlier) ? 'danger' : inTrouble(turn.question) || waiting ? 'now' : 'person', escalate: true, pause: true, ...(waiting ? { everyTime: true } : {}) };
  }
  if (!turn.question) {
    return { reply: TEXT_ONLY[turn.lastLanguage || 'en'], korean: TEXT_ONLY.ko, undelivered: '', language: turn.lastLanguage || 'en', entries: [],
      escalate: true, reason: 'unread', pause: false };
  }
  const answer = await askManual({ ...turn, createModel: input.createModel, recordUsage: input.recordUsage, short: input.short });
  const found = !answer.escalate ? '' : !/^(?:아프거나|취소|급한)/.test(answer.note) && answer.personal ? 'personal' : reasonOf(answer.note);
  const reason = answer.onTheDay && ['quote', 'staff', 'missing'].includes(found) ? 'now' : found;
  if (!turn.nonText) return { ...answer, reason, pause: false };
  // Nobody has read the photo or the voice message: it can be a question of its own, so a person looks at it although the words got their answer.
  return { ...answer, reply: `${answer.reply}\n\n${TEXT_ONLY[answer.language]}`, korean: `${answer.korean}\n\n${TEXT_ONLY.ko}`, escalate: true, reason: reason || 'unread', pause: false };
}


// ── 보내기와 기록 ──
/** One try, never a second one: a reply whose result is unknown may have gone out. */
export async function sendOnce(send, envelope, text, now) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    return await send({ envelope, text, attemptId: randomUUID(), authorizationExpiresAtMs: now() + 60_000, signal: controller.signal });
  } catch { return { status: 'outcome_unknown' }; } finally { clearTimeout(timer); }
}
export const receiptStatus = receipt => (receipt?.status === 'provider_accepted' ? 'sent' : receipt?.status === 'failed_pre_send' ? 'failed' : 'unknown');

/** Every 5 minutes: a run that stopped half way left its question without an answer. Counts and codes only. */
export async function alertStuckAutoReplies({ db, now = Date.now, alert }) {
  const nowMs = now();
  const snapshot = await db.collection(AUTO_REPLIES).where('status', 'in', ['waiting', 'answering', 'sending']).limit(50).get();
  const owed = await db.collection(AUTO_REPLIES).where('alertOwed', '==', true).limit(50).get();
  const stuck = [...new Map([...snapshot.docs.filter(doc => doc.data().updatedAtMs <= nowMs - STUCK_AFTER_MS), ...owed.docs].map(doc => [doc.id, doc])).values()];
  if (!stuck.length) return { stuck: 0 };
  // Somebody hurt and a reply that may not have gone out are two things to look at, so neither hides the other.
  const reasons = [['danger', doc => doc.data().reason === 'danger'], ['now', doc => doc.data().reason === 'now' && doc.data().status !== 'sending'], ['unknown', doc => doc.data().status === 'sending'],
    [owed.docs.length ? 'handed' : 'stuck', doc => !['danger', 'now'].includes(doc.data().reason) && doc.data().status !== 'sending']];
  // Each group on its own: one alert that fails must not repeat the ones that went out.
  // A row that belongs to two groups is told only when both went out.
  const untold = new Set(stuck.map(doc => doc.id));
  const missed = new Set();
  for (const channel of Object.keys(AUTO_CHANNELS)) {
    const own = stuck.filter(doc => (doc.data().channel || 'whatsapp') === channel);
    for (const [reason, belongs] of reasons) {
      const rows = own.filter(belongs);
      if (!rows.length) continue;
      const rang = await alert(reason, { count: rows.length, channel }) === true;
      for (const doc of rows) { untold.delete(doc.id); if (!rang) missed.add(doc.id); }
    }
  }
  const told = stuck.filter(doc => !untold.has(doc.id) && !missed.has(doc.id));
  if (!told.length) return { stuck: stuck.length, alerted: false };
  await db.runTransaction(async tx => {
    const rows = [];
    for (const doc of told) rows.push(await tx.get(doc.ref));
    rows.forEach((row, index) => {
      if (!row.exists || row.data().updatedAtMs !== told[index].data().updatedAtMs) return;
      // The guest has the reply: only the alert was missing.
      if (row.data().alertOwed === true) { tx.set(told[index].ref, { alertOwed: false, updatedAtMs: nowMs }, { merge: true }); return; }
      tx.set(told[index].ref, { status: row.data().status === 'sending' ? 'unknown' : 'handed', reason: 'STUCK', needsStaff: true, updatedAtMs: nowMs }, { merge: true });
    });
  });
  return { stuck: stuck.length, alerted: told.length === stuck.length };
}

/**
 * A reply that nobody saw delivered may be one that was never sent: its words go after the 7 days of an unsent draft. The state stays.
 * unsentUntilMs is set before the send and is null (which no range finds) once the result is known, so every row that this finds is due, also one that stopped half way.
 */
export async function clearUnsentReplies({ db, now = Date.now }) {
  const nowMs = now();
  const due = await db.collection(AUTO_REPLIES).where('unsentUntilMs', '<=', nowMs).orderBy('unsentUntilMs', 'asc').limit(200).get();
  let cleared = 0;
  for (const doc of due.docs) {
    await db.runTransaction(async tx => {
      const row = await tx.get(doc.ref);
      if (!row.exists || row.data().unsentUntilMs === null) return;
      tx.set(doc.ref, { text: '', textKo: '', language: '', entries: [], unsentUntilMs: null }, { merge: true });
      cleared += 1;
    });
  }
  return { cleared };
}

/** For the phone push: true when the bot answered this message and nobody has to do anything. */
export async function answeredWithoutStaff(db, messageId) {
  const snapshot = await db.collection(AUTO_REPLIES).doc(messageId).get();
  return snapshot.exists && ['sent', 'ignored'].includes(snapshot.data().status) && snapshot.data().needsStaff === false;
}

/** What the admin screen shows under a guest's message. The bot's own words and state; null when the bot did nothing. */
export async function readAutoReply(db, messageId) {
  const snapshot = await db.collection(AUTO_REPLIES).doc(messageId).get();
  if (!snapshot.exists || snapshot.data().status === 'ignored') return null;
  const own = snapshot.data();
  let row = own;
  if (!own.text && own.answeredBy && own.answeredBy !== messageId) {
    const answer = await db.collection(AUTO_REPLIES).doc(own.answeredBy).get();
    if (answer.exists && answer.data().sessionId === own.sessionId) row = answer.data();
  }
  return { status: ['waiting', 'answering', 'sending', 'sent', 'unknown', 'failed', 'handed'].includes(row.status) ? row.status : 'unknown',
    text: typeof row.text === 'string' ? row.text.slice(0, 4000) : '', textKo: typeof row.textKo === 'string' ? row.textKo.slice(0, 8000) : '',
    language: LANGUAGES.includes(row.language) ? row.language : '', needsStaff: row.needsStaff === true, personal: own.personal === true,
    atMs: Number.isSafeInteger(row.updatedAtMs) ? row.updatedAtMs : 0 };
}
