/**
 * WhatsApp 자동 답장 (운영자 2026-12-25 "바로보낼수있는건 바로보내야지 왜 봇을쓰냐").
 *
 * 답이 매뉴얼에 있는 질문에는 봇이 바로 답하고, 사람이 정할 일만 운영자에게 알린다.
 * 손님에게 가는 글은 support-chat.js 가 만든다: AI 는 매뉴얼 번호만 고르고, 글은 매뉴얼 문장 그대로다. 여기서 새로 쓰는 글은
 * "AI 가 답한다"는 안내, 사람 부르는 법, "글만 읽을 수 있다"뿐이다.
 *
 * 켜는 조건 = 관리 화면 스위치(whatsapp_auto_reply_enabled, 기본 꺼짐) + 시행일(AUTO_REPLY_OPEN_DATE) + 받기·보내기 설정.
 * 시행일 0시 전에 시작한 상담에는 켜져 있어도 답하지 않는다: 그 손님은 새 안내를 보기 전에 동의했다.
 *
 * 한 글의 길: waiting(받자마자 저장) → answering(이 답이 맡음) → sending → sent | unknown | failed. 답하지 않으면 handed(운영자에게 알림).
 * 건강·장애·식사·종교 이야기가 있을 수 있는 글은 AI 에 보내지 않는다(따로 받은 동의가 없다): 낱말 목록이 가려내고, 정해진 안내만 보낸 뒤 사람이 답한다.
 * 연락처 낌새 때문에 AI 에 보내지 않는 글은, 답을 짐작하지 않고 우리 코드가 떠올린 제목을 번호로 보여 준다(whatsapp-local-answer.js). 이때도 담당자에게 알린다.
 * 나가지 못한 답은 바로 지우고, 나갔는지 모르는 답은 7일 뒤에 지운다(처리방침 제3조 "보내지 않은 답장 초안 7일").
 * 결과를 모르는 발송은 다시 보내지 않는다. 멈춘 글은 alertStuckAutoReplies 가 5분마다 찾아 운영자에게 알린다.
 * 사람 답장 장부(external_inbox_reply_workflows)는 읽기만 한다: 봇이 답한 글에도 운영자가 따로 답장할 수 있다.
 * 이 기록에는 손님 글·전화번호·이름이 없다. 봇이 보낸 매뉴얼 문장만 있고, 손님 글과 함께 지운다(external-inbox-retention-sweep.js).
 */
import { randomUUID } from 'node:crypto';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS } from './external-inbox-reply-workflow.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { finishedModelText } from './support-manual-draft.js';
import { buildChatInput, buildChatInstruction, chatFailureReply, composeChatReply, joined, loadChatEntries, namesPersonalMatter, personalMatterReply, soundsHurt } from './support-chat.js';
import { localReply, menuChoice, menuReply, onlyKnownWords } from './whatsapp-local-answer.js';
import { keepFromAi, withoutContacts } from './whatsapp-message-korean.js';
import { readWhatsAppReplyConfig } from './whatsapp-reply-sender.js';
import { createWhatsAppReplyResolver } from './whatsapp-reply-source.js';
import { WHATSAPP_SESSIONS_COLLECTION, validateSupportSession } from './whatsapp-support-sessions.js';

export const AUTO_REPLIES = 'whatsapp_auto_replies';
export const AUTO_REPLY_COUNTERS = 'whatsapp_auto_reply_counters';
export const AUTO_REPLY_FLAG = 'whatsapp_auto_reply_enabled';
/**
 * The day the privacy policy and the support page say that replies can be automatic (operator 2026-12-25 "12월 27일로 준비해"). Written out,
 * not taken from PRIVACY_EFFECTIVE_DATE: that date moves with the next revision. Pair: WHATSAPP_AUTO_REPLY_OPEN_DATE in
 * src/lib/whatsappSupportCopy.ts (a test keeps them equal).
 */
export const AUTO_REPLY_OPEN_DATE = '2026-12-27';
export const AUTO_REPLY_OPEN_MS = Date.parse(`${AUTO_REPLY_OPEN_DATE}T00:00:00+09:00`);

// Meta delivers 1,000 free service messages a month to a number without a payment method and drops the rest, staff replies included
// (developers.facebook.com pricing page, read 2026-12-25). The bot stops well before that, so staff can always answer.
export const AUTO_REPLY_LIMITS = Object.freeze({ session: 20, day: 100, month: 800 });
const DEBOUNCE_MS = 3000;
const SEND_TIMEOUT_MS = 8000;
const STUCK_AFTER_MS = 3 * 60_000;
const UNSENT_TEXT_MS = 7 * 86_400_000;
// What a guest writes this soon after a message that no AI may read (health, a diet, a belief, an account, a word we do not know) is taken as more of the same.
const CONTINUES_MS = 2 * 60_000;
// A number that comes this soon after a numbered list is the guest's choice from it.
const MENU_MS = 30 * 60_000;
const SESSION_ROWS = 200;
const MAX_REPLY = 3500; // + the footer and TEXT_ONLY
const CONTEXT_REPLIES = 3;
const MAX_QUESTION_ROWS = 6;
// Wider than namesPersonalMatter, and only for this bot: a hit costs no more than a person's answer (the website chat puts 119 first on such words).
const ROW = '(?:(?:^|[^\\d.])[1-5]|몇) ?';
const CARE_MORE = new RegExp([
  "\\b(?:can ?not|can'?t|must ?n[o']?t|should ?n[o']?t|not allowed to) have\\b|\\b(?:can ?not|can'?t|could ?n[o']?t|must ?n[o']?t|should ?n[o']?t|do(?:es)? ?n[o']?t|unable to|not able to|not allowed to|never|avoids?) (?:to )?(?:drink|digest|tolerate|touch)\\b|diarrh|upset stomach|stomach ?ache|temperature of \\d|(?:my|our|body|friend'?s) temperature|temperature (?:is|was|at|now|reads?|shows?|says?)? ?(?:about |over |around |at |now )?(?:3[6-9]|4[0-3]|9[89]|10[0-6])|(?:running|has|have|got) a (?:high )?temperature|(?<![\\d.])(?:3[789]|4[01])(?:\\.\\d| ?(?:도(?!선)|度(?!線|线)|° ?c?|c\\b|degrees))|(?:threw|throw(?:s|ing)?) up|feel(?:s|ing)? (?:very )?hot|(?:caught|has|have|got) a (?:bad )?cold|\\billn|\\btummy|\\bmilk\\b|\\bdairy\\b|\\bnuts?\\b",
  // Every "열" is a fever, unless it is a row of seats ("2열", "몇 열"), a number ("열 명", "열두 명") or another word ("열차", "문을 열어요").
  `(?<!${ROW}|문을? ?|[배정진나계서])열(?! ?나란| ?(?:명|시(?!작)|개|살|번|분|사람|곳|대|쪽)|차|쇠|흘|선|띠|어|려|리|린|렸|었|고 |면|지 |람|심|정|매|기구|한|두|세|네|다섯|여[섯덟]|일곱|아홉)`,
  '고열|미열|발열|(?<!해)설사|배탈|탈이? ?(?:나|났)|못 ?(?:마|드[세시셔십실])|(?:마실|먹을|드실) 수 ?(?:가|는)? ?없|(?:먹으|마시|드시)면 ?(?:안|탈|배|속)|안 ?(?:맞는|받는) ?음식|우유|유당|견과|체온|이마가|몸살|감기',
  '下痢|お腹(?:を|が|に)|飲めな|飲めませ|飲むと|食べると|食べては|熱(?:が|を|っぽ|あり|ある|出)|発熱|風邪|苦手|牛乳|乳製品',
  '拉肚子|腹泻|腹瀉|不耐|感冒|着凉|吐了|不能喝|喝不了|不能碰|忌口|戒口|发热|發熱|发高烧|牛奶|乳制品|乳製品|坚果|堅果',
  // More of the same in each language: illnesses, injuries, medicine, a body that needs help.
  "\\bcough|\\brash(?:es)?\\b|heart (?:condition|problem|disease)|\\b(?:my|his|her|a) (?:bad )?(?:knee|leg|hip|ankle)\\b|(?:bad|sore) (?:knee|leg|hip|back|throat|foot|feet)|(?:knee|leg|hip|back) (?:is|are) (?:bad|sore)|migraine|(?:car|motion|sea|travel) ?sick|\\bflu\\b|\\bcovid|tested positive|burning up|\\bchills\\b|not (?:feeling|doing) (?:so |too |very )?well|under the weather|infect|chicken ?pox|measles|\\badhd\\b|\\b(?:cane|walker|crutch(?:es)?)\\b|(?:can ?not|can'?t|unable to) (?:walk|stand|climb)|breast ?feed|nause|cramps|\\bchemo|blood pressure|panic attack|\\banxiety|depress(?:ed|ion)|\\bfasting\\b",
  '기침|코피|천식|치매|심장|무릎(?! ?(?:위|에) ?(?:에 ?)?(?:안고|안아|안으|앉|올리고|올려))|발진|두통|멀미|독감|코로나|확진|오한|컨디션|(?<![가-힣])속이 |메스꺼|울렁|감염|수두|자폐|지팡이|목발|못 ?걸|걷기 ?(?:힘|어려|불편)|거동|(?:다리|몸|허리)(?:가|이)? ?불편|수유|생리|항암|혈압|우울|금식|입덧|탈수(?! ?(?:있|없)(?:나요|을까|습니까|는지))|(?<!(?:명|명이|명도|까지|까지는|다|모두|같이|함께) ?)탈수|쏘였|처졌|아픈|아프|탈진',
  '咳|発疹|湿疹|捻挫|捻った|鼻血|認知症|心臓|膝(?!の上)|酔い|酔う|酔っ|インフル|コロナ|陽性|寒気|気分が|感染|水疱瘡|水ぼうそう|自閉|目が見え|耳が聞こえ|杖|歩けな|歩くのが|不自由|授乳|癌|がん(?:患者|治療)|抗がん|血圧|うつ|断食|つわり|ぐったり',
  '咳|疹|鼻血|痴呆|心脏|心臟|膝盖|膝蓋|晕车|晕船|暈車|暈船|流感|新冠|阳性|发冷|發冷|恶心|噁心|想吐|急诊|急診|水痘|自闭|自閉|眼睛看不|视障|視障|听不见|聽不見|听障|聽障|拐杖|走不远|走不遠|走不动|走不動|腿脚|腿腳|哺乳|母乳|化疗|化療|血压|血壓|焦虑|焦慮|抑郁|憂鬱|孕吐|没精神|沒精神',
].join('|'), 'iu');
// Somebody of the guest's own party. Our word lists will never know every way to say that a child or a mother is ill. So a message that no AI may read gets no
// numbered list when it, or what we read with it, names such a person: our team answers, and the list stays for questions about places, cars and papers.
const FAMILY = /\b(?:kids?|child(?:ren)?|bab(?:y|ies)|toddlers?|infants?|sons?|daughters?|wife|husband|mom|mum|mother|father|dad|parents?|grand(?:ma|pa|mother|father|parents?)|sister|brother|aunt|uncle|niece|nephew|he|she|him|her)\b|아이(?!폰|패드|디|스)|애가|애들|애기|아기|아들|딸|엄마|어머니|아빠|아버지|부모|할머니|할아버지|남편|아내|와이프|子供|子ども|こども|の子|赤ちゃん|息子|娘|妻|(?<!丈)夫|母|父|両親|祖母|祖父|おばあ|おじい|유아|영아|신생아|乳児|幼児|婴儿(?!车)|嬰兒(?!車)|宝贝|寶貝|孩子|小孩|宝宝|寶寶|儿子|兒子|女儿|女兒|老婆|老公|(?<!大)丈夫|妈|媽|爸|爷爷|爺爺|奶奶|外婆|外公|老人/iu;
// Food beside a "no", a "without" or an "only" can be a diet or an allergy, in whichever order or wording it comes, also in different messages that we read
// together. We do not try to tell: a person answers, from then on for the whole consultation. A plain question about food ("Is lunch included?") has no such word.
const EATING = /\b(?:foods?|eat(?:s|ing)?|drinks?|meals?|lunch(?:es)?|dinner|breakfast|snacks?|menu|restaurants?|bbq|juice|alcohol|meat|beef|pork|chicken|fish|seafood|shellfish|eggs?|rice|noodles?|bread|spicy|soy|kimchi)\b|먹|마시|마실|드시|드실|음식|식사|점심|아침밥|저녁밥|밥|식당|메뉴|고기|돼지|닭|생선|해산물|계란|달걀|주스|(?<![미예기])술|매운|김치|食|飲|ご飯|ごはん|ランチ|お昼|肉|魚|卵|辛い|ジュース|酒|餐|饭|飯|吃|喝|鱼|海鲜|海鮮|鸡蛋|辣|果汁/iu;
const LIMIT = /n't\b|\b(?:not|can ?not|cant|dont|never|no|without|avoid|only|except|instead|free|allowed|limit|special|restrict\w*)\b|못|안 |않|없|빼|말고|제외|금지|조심|제한|ない|なし|ませ|ぬき|抜き|以外|だけ|禁|不|没|沒|无|無|别|別|除了|只/iu;
const plain = text => String(text || '').normalize('NFKC').replace(/[\u2018\u2019\u0060]/g, "'");
const namesCare = text => namesPersonalMatter(text) || (EATING.test(plain(text)) && LIMIT.test(plain(text))) || CARE_MORE.test(plain(`${text || ''}\n${joined(text)}`));
const NOT_A_QUESTION = new Set(['system', 'reaction']);
const DONE = new Set(['sent', 'unknown', 'sending', 'answering']);
const LANGUAGES = ['en', 'ko', 'ja', 'zh'];

// ── 손님에게 붙이는 글 ──
/** On the first reply of a consultation: who answers, how to reach a person, how to stop. */
export const AUTO_INTRO = {
  en: '🤖 This is an automatic reply from CocoTrip\'s AI assistant. To talk to a person, send HUMAN. To end this chat, send STOP.',
  ko: '🤖 CocoTrip AI 상담 도우미가 자동으로 보낸 답장입니다. 사람과 이야기하시려면 "담당자"라고, 상담을 끝내시려면 STOP이라고 보내 주세요.',
  ja: '🤖 CocoTripのAIアシスタントによる自動返信です。担当者とお話しになりたい場合は「担当者」、相談を終える場合は STOP と送ってください。',
  zh: '🤖 这是CocoTrip的AI助手自动发送的回复。如需人工服务，请发送“人工”；如需结束咨询，请发送 STOP。',
};
/** On every later reply. */
export const AUTO_LABEL = {
  en: '🤖 CocoTrip AI · Send HUMAN for a person',
  ko: '🤖 CocoTrip AI · 사람과 이야기하려면 "담당자"',
  ja: '🤖 CocoTrip AI · 担当者をご希望の場合は「担当者」',
  zh: '🤖 CocoTrip AI · 需要人工服务请发送“人工”',
};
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
  '^\\s*(?:담당자|상담원|상담사|직원|사람)(?:님|분)?(?:요|이요)?[^\\p{L}\\p{N}]*$|(?:담당자|상담원|상담사|직원)(?:님|분)?(?:이랑|랑|하고|과|와|에게|한테|을|를|으로|로)? ?.{0,8}(?:연결|바꿔|불러|통화|얘기|이야기|대화|상담|부탁|계신|계시|계세)|(?<![\\d몇한두세네섯곱덟홉열] ?)사람(?:(?:이랑|랑|하고|과|와|에게|한테|을|를|으로|로) ?.{0,8}| ?(?:좀 ?)?)(?:연결|바꿔|불러|통화|얘기|이야기|대화|상담|부탁)|(?:봇|로봇|ai|에이아이) ?말고',
  '^\\s*(?:担当者|オペレーター|スタッフ|人間|有人)[^\\p{L}\\p{N}]*$|(?:担当者|オペレーター|スタッフ|人間|人)(?:と|に|へ)(?:直接)?(?:話|つな|繋|代わ|替わ|かわ|連絡|相談)|ボットではなく|AIではなく',
  '^\\s*(?:人工|人工客服|客服|真人)[^\\p{L}\\p{N}]*$|(?:转|轉|找|要|联系|聯繫|接)(?:一下)?(?:人工|真人|客服)|(?:和|跟|与)(?:真人|客服|工作人员|工作人員)|(?:不要|不想).{0,4}(?:机器人|機器人)',
].join('|'), 'iu');

const withFooter = (text, language, first) => `${text}\n\n${(first ? AUTO_INTRO : AUTO_LABEL)[language]}`;

// ── 켜짐 ──
/** Every gate but the switch: no database read. */
export function autoReplyConfigured({ env, inboxConfig, nowMs }) {
  return Number.isSafeInteger(nowMs) && nowMs >= AUTO_REPLY_OPEN_MS && Boolean(inboxConfig?.ready)
    && readWhatsAppReplyConfig(env, inboxConfig).dispatchEnabled === true;
}
export async function autoReplyOpen({ db, env, inboxConfig, nowMs }) {
  return autoReplyConfigured({ env, inboxConfig, nowMs }) && await getFailClosedRuntimeFlag(db, AUTO_REPLY_FLAG);
}

const kstDay = ms => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);

/**
 * Before the webhook answers Meta: one waiting row for each stored message the bot may answer, so that nothing is lost when the
 * instance stops. created = stats.createdMessages of writeExternalInboxMessages.
 * An emoji reaction gets a row too ("ignored"): nobody has to look at it.
 * @returns {Promise<Array<{ sessionId: string, messageId: string }>|null>} the last question of each consultation; null = the bot takes none of them
 */
export async function queueAutoReplies({ db, created, accountId, nowMs }) {
  const sessionIds = [...new Set(created.map(item => item.data.whatsappSessionId))];
  const sessions = new Map(await Promise.all(sessionIds.map(async id => {
    const snapshot = await db.collection(WHATSAPP_SESSIONS_COLLECTION).doc(id).get();
    const sender = created.find(item => item.data.whatsappSessionId === id).data.sender;
    return [id, snapshot.exists ? validateSupportSession(snapshot.data(), { accountId, sender, sessionId: id }) : null];
  })));
  // All or nothing: the caller sends one alert for the whole delivery, or none.
  if (sessionIds.some(id => !(sessions.get(id)?.startedAtMs >= AUTO_REPLY_OPEN_MS))) return null;
  await db.runTransaction(async tx => {
    for (const { docId, data } of created) {
      tx.set(db.collection(AUTO_REPLIES).doc(docId), { schemaVersion: 1, sessionId: data.whatsappSessionId, caseId: data.caseId,
        sessionStartedAtMs: sessions.get(data.whatsappSessionId).startedAtMs, sourceAtMs: data.sourceAtMs,
        createdAtMs: nowMs, updatedAtMs: nowMs, status: NOT_A_QUESTION.has(data.kind) ? 'ignored' : 'waiting', answeredBy: '', text: '', textKo: '', language: '', entries: [],
        reason: '', needsStaff: false, pause: false, gap: false });
    }
  });
  const asked = created.filter(item => !NOT_A_QUESTION.has(item.data.kind));
  const order = (a, b) => a.data.sourceAtMs - b.data.sourceAtMs || (a.docId < b.docId ? -1 : 1);
  const last = new Map(asked.sort(order).map(item => [item.data.whatsappSessionId, item.docId]));
  return [...last].map(([sessionId, messageId]) => ({ sessionId, messageId }));
}

// WhatsApp counts in whole seconds: two messages of one second stand in the order in which they reached us.
const byTime = (a, b) => a.data.sourceAtMs - b.data.sourceAtMs || a.data.createdAtMs - b.data.createdAtMs || (a.id < b.id ? -1 : 1);

/** Reads only. Everything that decides whether the bot may still answer, inside the caller's transaction. */
async function readTurn(tx, { db, resolve, sessionId, messageId }) {
  const rowsSnapshot = await tx.get(db.collection(AUTO_REPLIES).where('sessionId', '==', sessionId).limit(SESSION_ROWS));
  const staff = await tx.get(db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS)
    .where('envelope.policy.whatsapp.sessionId', '==', sessionId).limit(50));
  const envelope = await resolve(tx, { channel: 'whatsapp', messageId });
  const rows = rowsSnapshot.docs.map(doc => ({ id: doc.id, data: doc.data() })).sort(byTime);
  const startedAtMs = envelope ? envelope.policy.whatsapp.session.startedAtMs : 0;
  const mine = rows.filter(row => row.data.sessionStartedAtMs === startedAtMs);
  return { envelope, rows, mine, own: rows.find(row => row.id === messageId),
    full: rowsSnapshot.docs.length >= SESSION_ROWS,
    // Any record, a saved draft too: a person has taken this consultation over.
    staffActive: staff.docs.some(doc => doc.data().envelope.sourceAtMs > startedAtMs),
    paused: mine.some(row => row.data.pause === true) };
}

/** Takes every waiting message of the consultation. null = a newer message arrived and its own run answers this one too. */
async function claim(input) {
  const { db, messageId, now, limits, open } = input;
  return db.runTransaction(async tx => {
    const turn = await readTurn(tx, input);
    const nowMs = now();
    if (!turn.own || turn.own.data.status !== 'waiting') return null;
    const waiting = turn.rows.filter(row => row.data.status === 'waiting' && row.data.sessionStartedAtMs === turn.own.data.sessionStartedAtMs);
    if (waiting.at(-1).id !== messageId) return null;
    const refs = ['day', 'month'].map(name => ({ name,
      ref: db.collection(AUTO_REPLY_COUNTERS).doc(`${name}-${name === 'day' ? kstDay(nowMs) : kstDay(nowMs).slice(0, 7)}`) }));
    const counts = [];
    for (const { ref } of refs) counts.push(await tx.get(ref));
    const used = counts.map(snapshot => (snapshot.exists && Number.isSafeInteger(snapshot.data().count) ? snapshot.data().count : 0));
    const inSession = turn.mine.filter(row => row.data.text && DONE.has(row.data.status)).length;
    const stop = !turn.envelope ? 'NOT_ALLOWED' : !open ? 'OFF' : turn.staffActive ? 'STAFF_ACTIVE' : turn.paused ? 'PERSON_ASKED'
      : turn.full || inSession >= limits.session || used[0] >= limits.day || used[1] >= limits.month ? 'LIMIT' : '';
    const question = waiting.slice(-MAX_QUESTION_ROWS);
    const before = turn.mine.filter(row => row.data.text && DONE.has(row.data.status)).slice(-CONTEXT_REPLIES);
    // What the guest wrote in the last two minutes and no AI was allowed to read belongs to this question as well.
    const near = turn.mine.filter(row => row.data.named === true && row.data.status !== 'waiting' && waiting[0].data.sourceAtMs - row.data.sourceAtMs <= CONTINUES_MS);
    // One reply can answer several messages, and the reply is kept only with the last of them: the others count as well.
    const answered = turn.mine.filter(row => row.data.status !== 'waiting' && before.some(item => item.id === (row.data.answeredBy || row.id)));
    // A run that stopped before it judged its message left no mark: it is judged now.
    const unjudged = turn.mine.filter(row => row.data.care === undefined && row.data.status !== 'waiting' && row.data.status !== 'ignored');
    const texts = new Map();
    // Also when a person answers: whether somebody may be hurt decides how the operator is told. No AI reads it then.
    if (turn.envelope) {
      const ids = [...waiting.map(row => row.id), ...[...before, ...answered, ...near, ...unjudged].map(row => row.id)];
      for (const id of new Set(ids)) {
        const snapshot = await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(id));
        texts.set(id, snapshot.exists && snapshot.data().kind === 'text' ? snapshot.data().text : '');
      }
    }
    const textOf = rows => rows.map(row => texts.get(row.id) || '').filter(text => text.trim()).join('\n');
    // Even that order can be wrong within one second, so there every two messages are judged both ways round.
    const inAnyOrder = (rows, judge) => judge(textOf(rows)) || rows.some(a => rows.some(b => a !== b && a.data.sourceAtMs === b.data.sourceAtMs && judge(textOf([a, b]))));
    const asked = textOf(question);
    // All of the waiting messages are judged as one, also those that are too many for the question itself.
    const named = inAnyOrder(waiting, keepFromAi);
    // Judged over all of it: the word about health can stand in a message that is too old for the question itself.
    const told = [...turn.mine.filter(row => near.includes(row) || before.includes(row) || answered.includes(row) || unjudged.includes(row)), ...waiting];
    // Kept on the row, so it holds for the whole consultation, also when a person was asked for, a reply did not go out or its text is gone.
    const care = turn.mine.some(row => row.data.care === true) || inAnyOrder(told, namesCare);
    // Whoever told us about an illness, a diet or a belief goes on about it in words that name nothing ("牛肉，午餐包括吗？"). We cannot tell from
    // the wording, so from then on every question in this consultation is a person's, and no AI reads it.
    const personal = named || near.length > 0 || care;
    // Only the list that just went out, for 30 minutes. After a choice it is used up: the next "1" can be a number of bags.
    // A 👍 on the list is no answer and no question: it does not use the list up.
    const listed = turn.mine.filter(row => row.data.status !== 'waiting' && row.data.status !== 'ignored').at(-1)?.data;
    const listedFor = listed?.status === 'sent' && listed.menuAtMs ? waiting[0].data.sourceAtMs - listed.menuAtMs : -1;
    const menu = listed?.menu && listedFor >= 0 && listedFor <= MENU_MS ? listed.menu : [];
    for (const row of waiting) {
      tx.set(db.collection(AUTO_REPLIES).doc(row.id), { status: stop ? 'handed' : 'answering', answeredBy: messageId,
        reason: stop, needsStaff: Boolean(stop), named, care, personal, updatedAtMs: nowMs }, { merge: true });
    }
    // For the Korean translation: only from a consultation that may be read, with the switch on, and never a part of a sensitive question.
    const translatable = !turn.envelope || !open || turn.full || personal ? [] : waiting.map(row => ({ messageId: row.id, text: texts.get(row.id) || '' })).filter(item => item.text.trim());
    const ids = waiting.map(row => row.id);
    if (stop) return { stop, ids, waiting: waiting.length, question: textOf(waiting), translatable };
    refs.forEach(({ ref }, index) => tx.set(ref, { count: used[index] + 1, updatedAtMs: nowMs }));
    return { stop: '', translatable, waiting: waiting.length, ids, personal, care, list: !FAMILY.test(textOf(told)) && onlyKnownWords(textOf(told)), first: inSession === 0, lastLanguage: before.length ? before.at(-1).data.language : '',
      question: asked, chosen: menuChoice(asked, menu), wantsPerson: waiting.some(row => WANTS_PERSON.test(texts.get(row.id) || '')),
      nonText: question.some(row => !texts.get(row.id).trim()),
      earlier: before.map(row => texts.get(row.id)),
      // A question can name an illness in one message and go on in the next: only the whole one was judged, so its parts stay out as well.
      earlierForAi: before.filter(row => row.data.personal !== true).map(row => texts.get(row.id)) };
  });
}

async function askManual({ question, personal, care, list, chosen, lastLanguage, earlier, earlierForAi, createModel, recordUsage }) {
  try {
    if (chosen && !care) return { ...menuReply({ id: chosen, language: lastLanguage, earlier }), menu: [] };
    // Without a separate consent no AI reads words about health, a diet or a belief: not now, and not as an earlier turn.
    // The same once the guest has told about it in this consultation (care).
    if (care) return { ...personalMatterReply({ customerText: question, earlier }), personal: true, gap: false };
    // Any other message that no AI may read: our own code offers a numbered list, and our team is told in any case.
    if (personal || keepFromAi(question)) return localReply({ question, earlier, list });
    // The bot's own earlier replies stay out altogether: one of them can tell about such words too ("call 119", the entry about food).
    const safe = earlierForAi.filter(text => !keepFromAi(text));
    const past = (keepFromAi([...safe, question].join('\n')) ? [] : safe).map(text => ({ role: 'user', text: withoutContacts(text) }));
    const entries = loadChatEntries();
    const model = await createModel({ model: 'gemini-2.5-flash', systemInstruction: buildChatInstruction(entries),
      generationConfig: { temperature: 0, maxOutputTokens: 200, thinkingConfig: { thinkingBudget: 0 } } });
    const result = await model.generateContent(buildChatInput(withoutContacts(question), past));
    recordUsage(model, result);
    const fromChoice = raw => composeChatReply({ raw, entries, customerText: question, earlier });
    let answer = fromChoice(finishedModelText(result));
    // WhatsApp takes 4,000 characters. The model puts the most important entry first, so the last one goes and staff is told.
    while (answer.reply.length > MAX_REPLY && answer.entries.length > 1) {
      answer = fromChoice(`CHECK | status=partial | lang=${answer.language} | entries=${answer.entries.slice(0, -1).join(',')}`);
    }
    return answer;
  } catch (error) {
    // The code only: an SDK error can quote the request, which holds the customer's text.
    console.warn(`[WA_AUTO] model failed code=${/^[A-Z_]{1,40}$/.test(error?.code || '') ? error.code : 'unknown'}`);
    return chatFailureReply('en', question, earlier);
  }
}

/** composeChatReply's note is Korean with entry ids. The alert carries one of these fixed sentences instead. */
export const AUTO_ALERT_REASONS = Object.freeze({
  person: '손님이 사람과 이야기하고 싶어 합니다. 이 상담에는 봇이 더 답하지 않습니다.',
  danger: '손님이 아프거나 다쳤을 수 있습니다. 먼저 봐 주세요.',
  change: '취소·변경·환불 문의입니다. 봇은 규칙만 안내했습니다.',
  quote: '가격이나 예약 문의입니다. 봇은 예약 화면을 안내했습니다.',
  missing: '봇의 안내에 답이 없는 질문입니다.',
  staff: '담당자 확인이 필요한 답입니다. 봇은 확인하겠다고 답했습니다.',
  personal: 'AI에 맡기지 않은 글입니다. 직접 읽고 답장해 주세요.',
  unread: '글이 아닌 메시지(사진·음성 등)입니다. 봇은 글로 적어 달라고 답했습니다.',
  handed: '봇이 답하지 않은 글입니다. 직접 답장해 주세요.',
  unknown: '봇의 답장이 나갔는지 확인하지 못했습니다. 대화를 보고 직접 답장해 주세요.',
  stuck: '봇이 답하다가 멈춘 글입니다. 직접 답장해 주세요.',
});
const reasonOf = note => (note.startsWith('아프거나') ? 'danger' : note.startsWith('취소') ? 'change' : note.startsWith('가격') ? 'quote'
  : note.startsWith('담당자') ? 'staff' : 'missing');

/** Fixed sentences, a count, a deadline and the admin link: never the customer's text, number or name (it is mirrored to Discord). */
export function buildAutoReplyAlert({ reason, count, deadline, adminUrl }) {
  return [`WhatsApp 답이 필요한 글 ${count}건`, AUTO_ALERT_REASONS[reason],
    ...(deadline ? [`답할 수 있는 마감: ${deadline}`] : []), `관리 화면: ${adminUrl} (AI 센터 → 회사 메일 · WhatsApp)`].join('\n');
}

const handover = language => {
  const { reply, korean, undelivered, undeliveredKorean } = chatFailureReply(language);
  return { reply, korean, undelivered, undeliveredKorean };
};

/** The words of the reply, before the footer. */
async function compose(turn, input) {
  if (turn.wantsPerson || WANTS_PERSON.test(turn.question)) {
    // No model: the hand-over, with 119 and 112 or the cancellation rule on top when the words call for them.
    const base = composeChatReply({ raw: '', entries: [], customerText: turn.question });
    const short = turn.question.trim().split(/\s+/).length < 3;
    const language = /担当者|オペレーター|スタッフ|有人/.test(turn.question) ? 'ja' : short && turn.lastLanguage ? turn.lastLanguage : base.language;
    const answer = language === base.language ? base : { ...base, ...handover(language) };
    return { ...answer, language, reason: soundsHurt(turn.question, turn.earlier) ? 'danger' : 'person', escalate: true, pause: true };
  }
  if (!turn.question) {
    return { reply: TEXT_ONLY[turn.lastLanguage || 'en'], korean: TEXT_ONLY.ko, undelivered: '', language: turn.lastLanguage || 'en', entries: [],
      escalate: true, reason: 'unread', pause: false };
  }
  const answer = await askManual({ ...turn, createModel: input.createModel, recordUsage: input.recordUsage });
  return { ...answer, ...(turn.nonText ? { reply: `${answer.reply}\n\n${TEXT_ONLY[answer.language]}`, korean: `${answer.korean}\n\n${TEXT_ONLY.ko}` } : {}),
    reason: !answer.escalate ? '' : !/^(?:아프거나|취소)/.test(answer.note) && answer.personal ? 'personal' : reasonOf(answer.note), pause: false };
}

async function sendOnce(send, envelope, text, now) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    return await send({ envelope, text, attemptId: randomUUID(), authorizationExpiresAtMs: now() + 60_000, signal: controller.signal });
  } catch { return { status: 'outcome_unknown' }; } finally { clearTimeout(timer); }
}

/**
 * Answers one consultation. alert(reason, { count, deadlineMs }) → true only when the operator's alert really went out.
 * Every path that leaves a question without an answer calls alert.
 */
export async function runAutoReply({ db, sessionId, messageId, inboxConfig, now = Date.now, send, alert, createModel, recordUsage = () => {},
  translate = async () => {}, isOpen, wait = ms => new Promise(resolve => { setTimeout(resolve, ms); }), limits = AUTO_REPLY_LIMITS }) {
  const input = { db, sessionId, messageId, now, limits, createModel, recordUsage,
    resolve: createWhatsAppReplyResolver({ db, inboxConfig, now }) };
  // Quick messages in a row are one question: the last one answers for all of them.
  await wait(DEBOUNCE_MS);
  // The switch once more: it may have gone off while the messages were gathered, and then no AI reads them.
  const turn = await claim({ ...input, open: await isOpen() });
  if (!turn) return { code: 'SUPERSEDED' };
  // Beside the reply, never in its way.
  const translating = Promise.all(turn.translatable.map(item => translate(item))).catch(() => {});
  try {
    return await answerTurn(turn, { ...input, send, alert, isOpen });
  } finally { await translating; }
}

async function answerTurn(turn, input) {
  const { db, messageId, now, send, alert, isOpen } = input;
  const update = (patch, ids = turn.ids) => db.runTransaction(async tx => {
    for (const id of ids) tx.set(db.collection(AUTO_REPLIES).doc(id), { ...patch, updatedAtMs: now() }, { merge: true });
  });
  // An alert that did not get out leaves the rows in an unfinished state: alertStuckAutoReplies tries again every 5 minutes.
  const tell = async reason => {
    if (await alert(reason, { count: turn.waiting }) === true) return;
    await update({ status: reason === 'unknown' ? 'sending' : 'answering', ...(reason === 'danger' ? { reason } : {}) });
  };
  if (turn.stop) {
    await tell(soundsHurt(turn.question) ? 'danger' : 'handed');
    return { code: turn.stop };
  }
  const answer = await compose(turn, input);
  const language = LANGUAGES.includes(answer.language) ? answer.language : 'en';
  // The promise "our team will answer" goes out only after the team has really been told.
  // Words that no AI read: the policy says that our team reads them, so each of them rings, whatever the reason is called.
  const ring = { count: turn.waiting, always: Boolean(answer.personal) };
  const told = answer.escalate ? await alert(answer.reason, ring) === true : false;
  const alone = answer.escalate && !told && Boolean(answer.undelivered);
  const text = withFooter(alone ? answer.undelivered : answer.reply, language, turn.first);
  // The same manual sentences in Korean, for the admin screen: not a machine translation.
  const textKo = withFooter(alone ? answer.undeliveredKorean : answer.korean, 'ko', turn.first);

  const open = await isOpen();
  const envelope = await db.runTransaction(async tx => {
    const latest = await readTurn(tx, input);
    const allowed = open && latest.envelope && latest.own?.data.status === 'answering' && latest.own.data.answeredBy === messageId
      && !latest.staffActive && !latest.paused;
    tx.set(db.collection(AUTO_REPLIES).doc(messageId), allowed
      ? { status: 'sending', text, textKo, language, entries: answer.entries, menu: alone ? [] : answer.menu || [], menuAtMs: now(), reason: answer.reason, needsStaff: answer.escalate, pause: answer.pause, gap: answer.gap === true, unsentUntilMs: now() + UNSENT_TEXT_MS, updatedAtMs: now() }
      : { status: 'handed', reason: 'CHANGED', needsStaff: true, updatedAtMs: now() }, { merge: true });
    return allowed ? latest.envelope : null;
  });
  const others = turn.ids.filter(id => id !== messageId);
  if (!envelope) {
    await update({ status: 'handed', needsStaff: true }, others);
    if (!told) await tell('handed');
    return { code: 'CHANGED' };
  }
  const receipt = await sendOnce(send, envelope, text, now);
  const status = receipt?.status === 'provider_accepted' ? 'sent' : receipt?.status === 'failed_pre_send' ? 'failed' : 'unknown';
  const needsStaff = answer.escalate || status !== 'sent';
  // A reply that did not go out is not kept.
  // alertOwed: answered, but the team was not told that the rest is theirs. It is asked once more now, and then every 5 minutes.
  const owed = status === 'sent' && answer.escalate && !told;
  await update({ status, needsStaff, alertOwed: owed, ...(status === 'failed' ? { text: '', textKo: '', menu: [] } : {}), ...(status === 'unknown' ? {} : { unsentUntilMs: null }) });
  if (status !== 'sent') await tell(status === 'failed' ? 'handed' : 'unknown');
  else if (owed && await alert(answer.reason, ring) === true) await update({ alertOwed: false });
  return { code: status === 'sent' ? 'SENT' : status === 'failed' ? 'FAILED' : 'UNKNOWN', escalated: answer.escalate };
}

/** Every 5 minutes: a run that stopped half way left its question without an answer. Counts and codes only. */
export async function alertStuckAutoReplies({ db, now = Date.now, alert }) {
  const nowMs = now();
  const snapshot = await db.collection(AUTO_REPLIES).where('status', 'in', ['waiting', 'answering', 'sending']).limit(50).get();
  const owed = await db.collection(AUTO_REPLIES).where('alertOwed', '==', true).limit(50).get();
  const stuck = [...snapshot.docs.filter(doc => doc.data().updatedAtMs <= nowMs - STUCK_AFTER_MS), ...owed.docs];
  if (!stuck.length) return { stuck: 0 };
  // Somebody hurt and a reply that may not have gone out are two things to look at, so neither hides the other.
  const reasons = [['danger', doc => doc.data().reason === 'danger'], ['unknown', doc => doc.data().status === 'sending'],
    [owed.docs.length ? 'handed' : 'stuck', doc => doc.data().reason !== 'danger' && doc.data().status !== 'sending']];
  let alerted = true;
  for (const [reason, belongs] of reasons) {
    const count = stuck.filter(belongs).length;
    if (count && await alert(reason, { count }) !== true) alerted = false;
  }
  if (!alerted) return { stuck: stuck.length, alerted: false };
  await db.runTransaction(async tx => {
    const rows = [];
    for (const doc of stuck) rows.push(await tx.get(doc.ref));
    rows.forEach((row, index) => {
      if (!row.exists || row.data().updatedAtMs !== stuck[index].data().updatedAtMs) return;
      // The guest has the reply: only the alert was missing.
      if (row.data().alertOwed === true) { tx.set(stuck[index].ref, { alertOwed: false, updatedAtMs: nowMs }, { merge: true }); return; }
      tx.set(stuck[index].ref, { status: row.data().status === 'sending' ? 'unknown' : 'handed', reason: 'STUCK', needsStaff: true, updatedAtMs: nowMs }, { merge: true });
    });
  });
  return { stuck: stuck.length, alerted: true };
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
      tx.set(doc.ref, { text: '', textKo: '', menu: [], unsentUntilMs: null }, { merge: true });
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
    language: LANGUAGES.includes(row.language) ? row.language : 'en', needsStaff: row.needsStaff === true, personal: own.personal === true,
    atMs: Number.isSafeInteger(row.updatedAtMs) ? row.updatedAtMs : 0 };
}
