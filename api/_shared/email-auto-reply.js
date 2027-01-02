/**
 * 회사 메일 자동 답장 (운영자 2026-12-26 "메일로 문의오는것들도 자동화 되지않아?"). 무엇을 답할지는 중앙(auto-reply-center.js)이 정한다.
 * 이 파일은 메일에만 있는 일을 한다: 답해도 되는 메일인지 가리고, 새 글만 꺼내고, 같은 대화에 답장으로 보낸다.
 *
 * 메일에는 WhatsApp 과 달리 "확인하고 답하겠다"는 안내를 저절로 보내지 않는다. 광고, 거래처, 남의 주소를 쓴 메일에도 나갈 수 있기 때문이다.
 * 그래서 매뉴얼이 물은 것에 모두 답하고 사람이 더 볼 것이 없을 때만 보낸다. 나머지는 지금 그대로다: 폰 알림이 오고, 10분 뒤 다시 알리고, 사람이 답한다.
 *
 * 답하지 않는 메일 (하나라도 맞으면 사람에게)
 *   - 우리 글, 자동 응답, 목록, 광고, 스팸. 답장 고리를 막는 표시(RFC 3834: Auto-Submitted, List-*, Precedence, 빈 Return-Path)
 *   - Gmail 이 보낸 이를 확인하지 못한 메일(맨 위 Authentication-Results 의 dmarc=pass 가 From 주소와 맞아야 한다), Reply-To 가 다른 메일
 *   - 개인 메일 회사 주소가 아닌 곳(여행사, 거래처, 판매 사이트), 받는 사람이나 참조가 더 있는 메일
 *   - 처리방침이 자동 답장을 말하는 날(openDate) 전에 쓴 메일. 본문이 여럿이거나 무엇인지 알 수 없는 조각이 있는 메일
 *   - 이어진 대화: Re/Fwd, References, 인용. 한 대화에 한 번만 답하므로 손님이 다시 쓰면 언제나 사람이 답한다 = 답장이 되풀이되지 않는다
 *   - 첨부가 있거나, 길거나, 30분이 지난 메일. 같은 주소에 24시간 안에 이미 답한 메일
 *   - 일반 글과 HTML 의 말이 서로 다르거나, 서명 표시(--) 아래에 보낸 이 이름과 맺음말 말고 다른 것이 있는 메일(질문이나 연락처일 수 있다)
 *   - 제휴·광고·견적서 말, 건강·장애·식사·종교, 연락처나 이름(guest-names.js), 사람을 찾는 말, 돈·취소·변경, 가격 견적(중앙의 판단)
 * 건강, 취소·변경, 사람을 찾는 말은 아무것도 덜어 내지 않은 메일 전체에서 먼저 본다. 질문에서 덜어 내는 것은 인사말, 맺음말, 보낸 이 자신의 이름뿐이다.
 * 기록은 다른 채널과 같은 AUTO_REPLIES 에 남고 손님 메일과 함께 지운다. 손님 글과 주소는 적지 않는다. 한 주소 24시간 한 번은 접수 메일과 같은
 * inquiry_auto_ack_recipients 에 되돌릴 수 없는 값으로 적고 2일 뒤 지운다(privacy-retention-sweep.js).
 */
import {
  AUTO_CHANNELS, AUTO_REPLIES, AUTO_REPLY_COUNTERS, LANGUAGES, UNSENT_TEXT_MS, WANTS_PERSON, asksForChange, channelOpen, channelOpenMs,
  counterIds, decideAnswer, namesCare, receiptStatus, sendOnce, writtenSinceOpen,
} from './auto-reply-center.js';
import { gmailClient } from './company-gmail-inbox.js';
import { COMPANY_GMAIL_ACCOUNT, NOT_GUEST_LABELS, readCompanyGmailInboxConfig } from './company-gmail-inbox-registry.js';
import { readCompanyGmailMessageText } from './company-gmail-message-text.js';
import { readCompanyGmailReplyConfig } from './company-gmail-reply-sender.js';
import { createCompanyGmailReplyResolver } from './company-gmail-reply-source.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS, externalInboxReplyDocId } from './external-inbox-reply-workflow.js';
import { isOwnName, mayNameSomebody } from './guest-names.js';
import { rollingRecipientRefs, sentWithinADay } from './inquiry-auto-ack.js';
import { soundsHurt } from './support-chat.js';
import { keepFromAi } from './whatsapp-message-korean.js';

const FRESH_MS = 30 * 60_000;
const GMAIL_READ_MS = 8_000;
const PAGE = 50;
const MAX_PAGES = 6;

// ── 손님에게 붙이는 글 ──
export const EMAIL_HELLO = {
  en: 'Hello, thank you for writing to CocoTrip.', ko: '안녕하세요, CocoTrip에 문의해 주셔서 감사합니다.',
  ja: 'CocoTripへお問い合わせいただき、ありがとうございます。', zh: '您好，感谢您联系CocoTrip。',
};
/** Above the answer: who wrote it, and that every reply to it reaches a person. Both must stay true. */
export const EMAIL_NOTICE = {
  en: 'This answer was sent automatically by CocoTrip\'s AI assistant, from our guest guide. If you need anything else, just reply to this email: a member of our team reads it and answers on weekdays, 10:00 to 18:00 Korea time.',
  ko: '이 답장은 CocoTrip AI 상담 도우미가 저희 안내 매뉴얼에 있는 내용으로 자동으로 보냈습니다. 더 필요하신 것이 있으면 이 메일에 답장해 주세요. 담당자가 직접 읽고 한국 시각 평일 10:00~18:00에 답해 드립니다.',
  ja: 'この返信は、CocoTripのAIアシスタントが当社の案内マニュアルをもとに自動でお送りしたものです。ほかにご用件がありましたら、このメールにご返信ください。担当者が直接読み、平日10:00～18:00（韓国時間）にお答えします。',
  zh: '本回复由CocoTrip的AI助手根据我们的服务手册自动发送。如需其他帮助，请直接回复此邮件，工作人员会亲自阅读，并在工作日10:00至18:00（韩国时间）答复您。',
};
export const mailText = (reply, language) => [EMAIL_HELLO[language], EMAIL_NOTICE[language], reply, 'CocoTrip'].join('\n\n');

// ── 답해도 되는 메일인가 ──
/** Addresses that a private person has. A guest who writes from a company's address is answered by a person, and so are agencies, partners and booking sites. */
const PRIVATE_MAIL = new RegExp(`^(?:${[
  'gmail\\.com', 'googlemail\\.com', 'yahoo\\.(?:com|ca|fr|de|it|es|in|co\\.(?:jp|uk|id|in|kr|th|nz)|com\\.(?:tw|hk|sg|my|ph|vn|au|br|mx|ar))', 'ymail\\.com', 'rocketmail\\.com',
  '(?:hotmail|outlook|live)\\.(?:com|fr|de|it|es|nl|be|se|dk|jp|kr|sg|my|ph|co\\.(?:uk|jp|kr|th|id)|com\\.(?:tw|hk|au|br|my|sg))', 'msn\\.com', 'icloud\\.com', 'me\\.com', 'mac\\.com', 'aol\\.com',
  'proton\\.me', 'protonmail\\.com', 'pm\\.me', 'gmx\\.(?:com|net|de|at|ch)', 'web\\.de', 't-online\\.de', 'orange\\.fr', 'free\\.fr', 'wanadoo\\.fr', 'libero\\.it',
  'comcast\\.net', 'btinternet\\.com', 'qq\\.com', 'foxmail\\.com', '163\\.com', '126\\.com', 'yeah\\.net', 'sina\\.(?:com|cn)', 'sohu\\.com',
  'naver\\.com', 'daum\\.net', 'hanmail\\.net', 'kakao\\.com', 'nate\\.com', 'docomo\\.ne\\.jp', 'ezweb\\.ne\\.jp', 'au\\.com', 'softbank\\.ne\\.jp', 'i\\.softbank\\.jp',
].join('|')})$`, 'i');
/** Somebody who wants to work with us or to sell something. A guest who uses one of these words gets a person's answer, which is never wrong. */
const BUSINESS = new RegExp([
  '\\b(?:partner|partners|partnership|collab\\w*|affiliate\\w*|commissions?|b2b|net rates?|wholesale\\w*|resell\\w*|suppl(?:y|ier|iers)|vendors?|distribut\\w*|sponsor\\w*|influencers?|creators?|bloggers?|journalists?|press|invoices?|proposals?|seo|back ?links?|marketing|advertis\\w*|promot\\w*|leads|website design|web design|app development|outsourc\\w*|unsubscribe|newsletter|recruit\\w*|vacanc\\w*|job|resume|cv|internship)\\b',
  '\\b(?:my|our|the) (?:company|agency|clients?|customers?|firm|platform)\\b|\\bon behalf of\\b|\\btravel (?:agent|agency|agencies|company|trade)\\b|\\btour (?:operator|company|agency)\\b|\\bDMC\\b|\\bOTA\\b',
  '제휴|협업|협력|입점|여행사|대리점|거래처|수수료|커미션|견적서|세금 ?계산서|제안서|광고|홍보|마케팅|협찬|체험단|인플루언서|취재|기자|채용|이력서|저희 ?(?:회사|업체|고객)|당사',
  '提携|業務|代理店|旅行会社|取引|手数料|見積書|請求書|広告|宣伝|取材|採用|弊社|当社|御社|貴社|インフルエンサー',
  '合作|旅行社|代理|供应商|供應商|佣金|报价单|報價單|发票|發票|推广|推廣|广告|廣告|营销|行銷|招聘|简历|我司|贵司|貴司|贵公司|貴公司|我们公司|我們公司|网红|網紅',
].join('|'), 'iu');
const REPLY_SUBJECT = /^\s*(?:\[[^\]]*\]\s*)?(?:re|fw|fwd|aw|wg|sv|tr|rv|回复|回覆|答复|转发|轉寄|回信|返信|転送|답장|회신|전달)\s*(?:\[\d+\])?\s*[:：]/i;

const headerValues = (headers, name) => headers.filter(item => item && typeof item.name === 'string' && typeof item.value === 'string' && item.name.toLowerCase() === name).map(item => item.value);
const domainOf = address => address.slice(address.lastIndexOf('@') + 1).toLowerCase();
const addressesIn = value => (value.match(/[^\s<>,;:"'()]+@[^\s<>,;:"'()]+/g) || []).map(item => item.toLowerCase());

/**
 * Gmail's own verdict on who sent the mail. Only the topmost Authentication-Results counts, and only when Gmail wrote it: a sender can add
 * more of them below. DMARC passes when SPF or DKIM belongs to the very domain that From names. Comments and quoted words can hold the sender's
 * own text, so they are no part of the verdict, and a verdict stands only at the start of its own part.
 */
export function senderProven(headers, address) {
  const first = headerValues(headers, 'authentication-results')[0] || '';
  if (!/^\s*mx\.google\.com\s*;/i.test(first)) return false;
  let bare = first.replace(/"[^"]*"/g, ' ');
  for (let before = ''; before !== bare;) { before = bare; bare = bare.replace(/\([^()]*\)/g, ' '); }
  if (/["()]/.test(bare) || (bare.match(/header\.from\s*=/gi) || []).length !== 1) return false;
  const verdicts = [...bare.matchAll(/;\s*dmarc=([a-z]+)\b([^;]*)/gi)];
  const from = verdicts.length === 1 ? verdicts[0][2].match(/\sheader\.from=([^\s;]+)/i) : null;
  return Boolean(from) && verdicts[0][1].toLowerCase() === 'pass' && from[1].toLowerCase() === domainOf(address);
}

/** What the inbox copy alone can tell. '' = go on reading. No provider call. */
export function refusedByCopy(data, nowMs) {
  const mail = data.gmailReply || {};
  if (data.channel !== 'email' || data.accountId !== COMPANY_GMAIL_ACCOUNT || data.kind !== 'email') return 'OTHER_INBOX';
  if (mail.contextVerified !== true) return 'AUTOMATIC_OR_UNCLEAR';
  if (nowMs - data.sourceAtMs > FRESH_MS) return 'OLD';
  if (!writtenSinceOpen('email', data.sourceAtMs)) return 'BEFORE_OPEN_DAY';
  if (!Array.isArray(mail.references) || mail.references.length || REPLY_SUBJECT.test(mail.subject)) return 'CONVERSATION';
  if (mail.recipient.toLowerCase() === COMPANY_GMAIL_ACCOUNT || !PRIVATE_MAIL.test(domainOf(mail.recipient))) return 'NOT_A_PRIVATE_ADDRESS';
  return '';
}

/**
 * What the mail itself tells: its headers, its labels and what stands around the question, every fault, the gravest first. Empty = a guest's own first question.
 * A quote that a person reads before it goes (auto-quote-run.js) may pass over some of them; an automatic answer over none.
 */
export function mailFaults(mail, address) {
  const { headers, labelIds } = mail;
  const values = name => headerValues(headers, name);
  const from = values('from').flatMap(addressesIn);
  const auto = [...values('auto-submitted').filter(value => value.trim().toLowerCase() !== 'no'), ...values('x-auto-response-suppress'), ...values('x-autoreply'), ...values('x-autorespond'),
    ...values('precedence'), ...values('feedback-id'), ...values('return-path').filter(value => /^\s*<\s*>\s*$/.test(value))];
  const to = values('to').flatMap(addressesIn);
  return Object.entries({
    NOT_GUEST_MAIL: !labelIds.includes('INBOX') || labelIds.some(label => NOT_GUEST_LABELS.has(label)),
    OTHER_REPLY_ADDRESS: values('from').length !== 1 || from.length !== 1 || from[0] !== address.toLowerCase()
      || values('reply-to').some(value => { const found = addressesIn(value); return found.length !== 1 || found[0] !== from[0]; }),
    SENDER_NOT_PROVEN: !senderProven(headers, address),
    AUTOMATIC_OR_UNCLEAR: auto.length > 0 || headers.some(item => /^list-/i.test(item?.name || '')),
    MORE_RECIPIENTS: to.length !== 1 || !(to[0] === COMPANY_GMAIL_ACCOUNT || to[0].endsWith('@cocotripkr.com')) || values('cc').length > 0,
    CONVERSATION: values('references').length > 0 || values('in-reply-to').length > 0 || mail.quoted === true,
    ATTACHMENT: mail.hasAttachment === true,
    UNCLEAR_PARTS: mail.unclear === true,
    TEXT_TOO_LONG_OR_EMPTY: !mail.text || mail.cut === true,
    BUSINESS: BUSINESS.test(`${values('subject')[0] || ''}\n${mail.whole}`),
  }).filter(([, found]) => found).map(([code]) => code);
}
export const refusedByMail = (mail, address) => mailFaults(mail, address)[0] || '';

// ── 물은 것만 꺼내기 ──
/** Nothing but a greeting, to us or to nobody. "Hi, please cancel my tour." is not one: it stays, whole. */
const US_CALLED = '(?:the )?(?:coco ?trip(?:kr| korea)?|ココトリップ|코코트립)';
const GREETING = new RegExp(`^(?:${[
  `(?:hi|hello|hey|dear|greetings|good (?:morning|afternoon|evening|day))(?:[ ,]+(?:there|all|team|everyone|sir|madam|sir or madam|sir\\/madam|sirs|${US_CALLED}(?: team| staff| support)?))*`,
  `(?:안녕하세요|안녕하십니까|반갑습니다|안녕)(?:[ ,.]*${US_CALLED})?(?: ?(?:팀|담당자|관계자|여러분))?(?:님)?(?:께)?`, `${US_CALLED} ?(?:팀|담당자|관계자)?(?:님)?(?:께)?`,
  `(?:こんにちは|こんばんは|おはようございます|はじめまして|お世話になっております|お世話になります)(?:[、。, ]*${US_CALLED})?(?: ?(?:の?(?:皆様|皆さま|ご担当者様?|担当者様)|様|さん))?`, `${US_CALLED} ?(?:ご担当者様|御中|様)`,
  `(?:您好|你好|早上好|下午好|晚上好|尊敬的)(?:[，, ]*${US_CALLED})?(?: ?(?:团队|團隊|工作人员|工作人員|客服))?`,
].join('|')})[\\s,.!~。！、，:：]*$`, 'i');
const CLOSING = /^(?:(?:many |with )?thanks?(?: you)?(?: (?:so|very) much| a lot| again| in advance)?|(?:best|kind|warm|many)?(?: |-)?(?:regards|wishes)|best|cheers|sincerely|yours(?: (?:sincerely|truly|faithfully))?|감사합니다|고맙습니다|よろしくお願い(?:いた)?します|ありがとうございます|谢谢|謝謝|祝好|此致)[\s,.!。！~]*$/i;
const SIGN_LINE = /^[-_=~*\s]+$/;
const PHONE_MARK = /^(?:sent from (?:my (?:iphone|ipad|galaxy|samsung(?: galaxy)?(?: smartphone| device)?|android(?: phone| device)?|phone|mobile(?: phone| device)?)|outlook for (?:ios|android)|yahoo mail(?: for iphone| on android)?|mail for windows(?: 1\d)?)|나의 (?:iphone|ipad)에서 보냄|iphoneから送信|发自我的 ?(?:iphone|ipad|手机|小米手机|华为手机)|從我的 ?iphone ?傳送)[.。]?$/i;

/**
 * The mail without "Hi CocoTrip team,", without the closing, and without the writer's own name under it (name = as the mailbox shows it). Whatever is
 * not exactly one of these stays and is judged: "환불요청" under "감사합니다" is no name.
 */
export function guestQuestion(text, name = '') {
  const lines = text.split('\n').map(line => line.trim());
  while (lines.length && (!lines[0] || GREETING.test(lines[0]))) lines.shift();
  while (lines.length && (!lines.at(-1) || PHONE_MARK.test(lines.at(-1)))) lines.pop();
  const closing = lines.findLastIndex(line => CLOSING.test(line));
  const under = closing < 0 ? [] : lines.slice(closing + 1).filter(Boolean);
  if (closing >= 0 && under.length <= 2 && under.every(line => isOwnName(line, name))) lines.length = closing;
  while (lines.length && (!lines.at(-1) || isOwnName(lines.at(-1), name))) lines.pop();
  return lines.join('\n').trim();
}
/** Something under the signature mark that is not the writer's own name, a closing or the phone's own line: a number, or one more question. The question above does not hold it. */
export const writesBelowSignature = (below, name = '') => below.split('\n').map(line => line.trim()).some(line => line && !SIGN_LINE.test(line) && !CLOSING.test(line) && !PHONE_MARK.test(line) && !isOwnName(line, name));
/** "Grace Park" of "Grace Park <grace@…>", '' when the mailbox shows none. */
export const nameOf = from => from.replace(/<[^>]*>/g, ' ').replace(/[^\s]+@[^\s]+/g, ' ').replace(/["']/g, ' ').trim();

// ── 켜짐 ──
/** Every gate but the switches: no database read. */
export function emailAutoReplyConfigured({ env, nowMs }) {
  return Number.isSafeInteger(nowMs) && nowMs >= channelOpenMs('email')
    && readCompanyGmailReplyConfig(env, readCompanyGmailInboxConfig(env, nowMs)).dispatchEnabled === true;
}

/** The row that takes the mail, once: two runs at the same time cannot both answer it. */
async function claim({ db, messageId, data, now }) {
  return db.runTransaction(async tx => {
    const ref = db.collection(AUTO_REPLIES).doc(messageId);
    if ((await tx.get(ref)).exists) return false;
    const nowMs = now();
    tx.set(ref, { schemaVersion: 1, channel: 'email', sessionId: data.caseId, caseId: data.caseId, sessionStartedAtMs: data.sourceAtMs, sourceAtMs: data.sourceAtMs,
      createdAtMs: nowMs, updatedAtMs: nowMs, status: 'answering', answeredBy: messageId, text: '', textKo: '', language: '', entries: [], reason: '', needsStaff: true, pause: false, gap: false });
    return true;
  });
}

const SENDER_KIND = 'email-';
/** The send itself ends a little after its approval, and what is written after it can fail. So the 24 hours count from this much later, in the approval already. */
const SEND_MARGIN_MS = 10 * 60_000;
/** One automatic answer for one address in 24 hours. Kept while it is under way or not known, taken back only when it surely did not go out. */
function markSender(refs, reservedAtMs, set) {
  for (const ref of refs) set([ref, { day: ref.id.slice(0, 10), reservedAtMs }]);
}
async function releaseSender({ db, data, approvedAtMs }) {
  const work = [];
  markSender(rollingRecipientRefs(db, data.gmailReply.recipient.toLowerCase(), approvedAtMs, SENDER_KIND).today, 0, ([ref, row]) => work.push(ref.set(row)));
  await Promise.all(work);
}

/** The last look, in one transaction with the row that says "sending": everything that may have changed while the answer was chosen. */
async function approve({ db, messageId, data, resolve, now, open, answer, language, text }) {
  const { limits } = AUTO_CHANNELS.email;
  return db.runTransaction(async tx => {
    const ref = db.collection(AUTO_REPLIES).doc(messageId);
    const row = await tx.get(ref);
    const envelope = await resolve(tx, { channel: 'email', messageId });
    const staff = await tx.get(db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS).doc(externalInboxReplyDocId({ channel: 'email', messageId })));
    const nowMs = now();
    const sender = rollingRecipientRefs(db, data.gmailReply.recipient.toLowerCase(), nowMs, SENDER_KIND);
    const earlier = [];
    for (const item of [...sender.today, ...sender.yesterday]) earlier.push(await tx.get(item));
    const counters = counterIds('email', nowMs).map(id => db.collection(AUTO_REPLY_COUNTERS).doc(id));
    const used = [];
    for (const counter of counters) { const snapshot = await tx.get(counter); used.push(snapshot.exists && Number.isSafeInteger(snapshot.data().count) ? snapshot.data().count : 0); }
    const stop = !row.exists || row.data().status !== 'answering' || !envelope ? 'CHANGED' : !open ? 'OFF' : staff.exists ? 'STAFF_ACTIVE'
      : sentWithinADay(earlier, nowMs) ? 'SAME_SENDER'
        : used[0] >= limits.day || used[1] >= limits.month ? 'LIMIT' : '';
    if (stop) return { stop };
    tx.set(ref, { status: 'sending', sendingAtMs: nowMs, text, textKo: mailText(answer.korean, 'ko'), language, entries: answer.entries, reason: '', needsStaff: false,
      unsentUntilMs: nowMs + UNSENT_TEXT_MS, updatedAtMs: nowMs }, { merge: true });
    counters.forEach((counter, index) => tx.set(counter, { count: used[index] + 1, updatedAtMs: nowMs }));
    markSender(sender.today, nowMs + SEND_MARGIN_MS, item => tx.set(...item));
    return { stop: '', envelope, approvedAtMs: nowMs };
  });
}

/** Answers one mail or leaves it to a person. Never throws for the mail's sake: a mail without a sent answer keeps today's alerts. */
async function answerMail(input) {
  const { db, messageId, data, env, config, fetchImpl, now, send, alert, createModel, recordUsage, translate, isOpen } = input;
  const update = patch => db.collection(AUTO_REPLIES).doc(messageId).set({ ...patch, updatedAtMs: now() }, { merge: true });
  const hand = async (reason, more = {}) => { await update({ status: 'handed', reason, needsStaff: true, ...more }); return reason; };
  if (!await claim(input)) return 'TAKEN';
  const source = { providerMessageId: data.providerMessageId, providerThreadId: data.providerThreadId, sourceAtMs: data.sourceAtMs };
  const openGmail = () => gmailClient(env, config, fetchImpl, { now, deadline: now() + GMAIL_READ_MS });
  const address = data.gmailReply.recipient;
  let mail;
  try { mail = await readCompanyGmailMessageText({ source, get: await openGmail(), evidence: true }); } catch { return hand('UNREADABLE'); } // Never log the provider error.
  if (!mail) return hand('UNREADABLE');
  const refused = refusedByMail(mail, address);
  if (refused) return hand(refused);
  // The whole mail, the signature too, decides whether a person must read it. Only the question itself may reach the AI.
  const everything = `${data.gmailReply.subject}\n${mail.whole}`;
  if (soundsHurt(everything)) {
    const rang = await alert('danger', { count: 1, channel: 'email' }).catch(() => false);
    // alertOwed: the alert did not get out, so alertStuckAutoReplies tries it again every 5 minutes.
    return hand('PERSONAL', { personal: true, ...(rang === true ? {} : { reason: 'danger', alertOwed: true }) });
  }
  if (namesCare(everything)) return hand('PERSONAL', { personal: true });
  if (WANTS_PERSON.test(everything) || everything.split('\n').some(line => WANTS_PERSON.test(line))) return hand('PERSON_ASKED');
  if (asksForChange(everything)) return hand('CHANGE_ASKED');
  const name = nameOf(headerValues(mail.headers, 'from')[0]);
  // text holds the plain part above the signature mark. What stands only in the HTML or below the mark would get no answer, and nobody would know.
  if (mail.differs) return hand('UNCLEAR_PARTS');
  if (writesBelowSignature(mail.below, name)) return hand('MORE_BELOW');
  const asked = guestQuestion(mail.text, name);
  const question = `${data.gmailReply.subject}\n${asked}`;
  if (!asked || keepFromAi(question) || mayNameSomebody(question, name)) return hand('NOT_FOR_AI');
  // Somebody may have answered in Gmail itself, or the guest wrote again: such a conversation is a person's. Asked before any AI reads the mail, and once more before the send.
  const alone = async () => {
    try {
      const thread = await (await openGmail())(`threads/${encodeURIComponent(data.providerThreadId)}`, [['format', 'minimal'], ['fields', 'messages(id)']], 'thread');
      return Array.isArray(thread?.messages) && thread.messages.length === 1 && thread.messages[0]?.id === data.providerMessageId;
    } catch { return false; } // not known = not alone
  };
  if (!await alone()) return hand('CONVERSATION');
  if (!await isOpen()) return hand('OFF');
  const translating = translate({ messageId, text: asked, storedText: data.text }).catch(() => {});
  try {
    const answer = await decideAnswer({ question, personal: false, earlier: [], earlierForAi: [] }, { createModel, recordUsage });
    // Certain = the manual answers all of it and nobody has to look at it. A half answer or "our team will check" is a person's work here.
    if (answer.escalate || !answer.entries.length || !LANGUAGES.includes(answer.language)) return await hand('NOT_CERTAIN', { gap: answer.gap === true });
    if (!await alone()) return await hand('CONVERSATION');
    const text = mailText(answer.reply, answer.language);
    const { stop, envelope, approvedAtMs } = await approve({ ...input, open: await isOpen(), answer, language: answer.language, text });
    if (stop) return await hand(stop);
    const receipt = await sendOnce(send, envelope, text, now);
    const status = receiptStatus(receipt);
    // sentMessageId, or without it the time of the send: the reminder about waiting guests must not take this mail for a person's answer (inquiry-wait-reminder.js).
    await update({ status, sentMessageId: receipt?.providerMessageId || '', needsStaff: status !== 'sent', ...(status === 'failed' ? { text: '', textKo: '' } : {}), ...(status === 'unknown' ? {} : { unsentUntilMs: null }) });
    if (status === 'failed') await releaseSender({ db, data, approvedAtMs }).catch(() => {}); // Not taken back = one answer less, never one more.
    return status.toUpperCase();
  } finally { await translating; }
}

/**
 * After each sweep of the company inbox: the mails of the last half hour that nobody took yet, the oldest first. Closed = no read at all.
 * @returns {Promise<{ code: string, taken?: number, sent?: number }>} counts only
 */
export async function answerNewMails({ loadDb, env = process.env, now = Date.now, fetchImpl = globalThis.fetch, send, alert, createModel, recordUsage = () => {}, translate = async () => {}, hasTime = () => true }) {
  if (!emailAutoReplyConfigured({ env, nowMs: now() })) return { code: 'CLOSED' };
  const db = await loadDb();
  const isOpen = () => channelOpen(db, 'email', now());
  if (!db || !await isOpen()) return { code: 'CLOSED' };
  const nowMs = now();
  const config = readCompanyGmailInboxConfig(env, nowMs);
  // Page after page: the messages of the other channels stand in the same collection and must not push a mail out.
  const query = db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).where('receivedAtMs', '>=', nowMs - FRESH_MS).orderBy('receivedAtMs', 'asc').limit(PAGE);
  const recent = [];
  for (let page = query, read = 0; page && read < MAX_PAGES; read += 1) {
    const { docs } = await page.get();
    recent.push(...docs);
    page = docs.length === PAGE ? query.startAfter(docs.at(-1)) : null;
  }
  const result = { code: 'DONE', taken: 0, sent: 0 };
  for (const doc of recent) {
    const data = doc.data();
    if (refusedByCopy(data, now())) continue;
    if (!hasTime()) return { ...result, code: 'MORE' };
    const outcome = await answerMail({ db, messageId: doc.id, data, env, config, fetchImpl, now, send, alert, createModel, recordUsage, translate, isOpen,
      resolve: createCompanyGmailReplyResolver({ db, inboxConfig: config, now }) });
    if (outcome !== 'TAKEN') result.taken += 1;
    if (outcome === 'SENT') result.sent += 1;
  }
  return result;
}
