/**
 * 시작 글 없이 온 WhatsApp 글에 바로 보내는 안내 (운영자가 2026-12-27 14:14 에 직접 보낸 첫 글에 답이 없었다).
 *
 * 상담이 열려 있지 않을 때 온 글은 저장하지 않는다(처리방침 제1조). 그래서 그 글에는 봇도 사람도 답할 수 없고, 손님은 왜 답이 없는지 모른다.
 * 여기서는 정해진 글 하나와 단추 하나를 바로 보낸다. 손님이 단추를 누르면 시작 글을 보낸 것과 같고, 질문을 다시 적지 않아도 답이 나간다.
 *
 * 질문은 어디에도 저장하지 않는다: 단추의 id(Meta 문서: 256자까지)에 담아 손님의 대화로 돌려보내고, 손님이 누를 때 그 id 가 돌아온다.
 * 담기지 않는 긴 글, 사진, 음성은 단추를 누른 뒤 글로 한 번 더 보내 달라고 한다. AI 는 쓰지 않는다.
 * 보내는 조건은 자동 답장과 같다(스위치, 시행일, 보내기 설정). 꺼져 있으면 예전처럼 건수만 알린다.
 * 기록에 남는 것은 하루와 한 달에 보낸 수, 그리고 같은 글에 두 번 보내지 않으려고 한 시간 동안만 두는 글 번호의 해시뿐이다(글, 전화번호는 없다).
 * 같은 손님에게 몇 번 보냈는지는 이 서버의 메모리에만 잠깐 있다.
 */
import { createHash } from 'node:crypto';
import { AUTO_CHANNELS, AUTO_REPLY_COUNTERS, counterIds, inTrouble, mayWaitForTheDriver, receiptStatus, wantsPerson } from './auto-reply-center.js';
import { customerLanguage } from './support-manual-draft.js';
import { soundsHurt } from './support-chat.js';
import { startButton } from './whatsapp-start-button.js';
import { sessionDocId } from './whatsapp-support-sessions.js';

// ── 손님에게 가는 글 ──
const POLICY_URL = 'https://cocotripkr.com/privacy';
/**
 * hello says once that this is an AI and how to reach a person (operator 2026-12-27 16:06): the answers after it carry no label. Before the tap nobody can be
 * told of a HUMAN, so it says "after you tap", and whoever asks for a person here reads what the tap does (person).
 * agree names the chat, not "the next 24 hours": a second button tapped in an open chat only adds its message, and the end of the chat stays.
 * ended = whom to call, for somebody who sounds urgent and has just ended the chat: no button, because they want no new one.
 * Titles: 20 characters at most (Meta).
 */
export const GUIDE = {
  en: {
    hello: 'Hi, this is CocoTrip\'s AI chat. To talk to a person, tap the button and then send HUMAN.',
    person: 'Hi, this is CocoTrip\'s AI chat. Tap the button below and we will tell our team that you want to talk to a person. They reply on weekdays, 10:00 to 18:00 Korea time.',
    ended: 'If you are in danger, call 119 (ambulance, fire) or 112 (police) first. This chat has ended, so our team cannot see your message. To talk to us again, just write here.',
    urgent: 'If you are in danger, call 119 or 112 first. Our team cannot see your message yet. Tap the button and we will alert them right away.',
    carried: 'Tap the button below and we will reply to this message. You don\'t need to type it again.',
    again: 'Tap the button below, then send your question once more as text.',
    agree: 'By tapping, you agree that we receive this message and what you send until this chat ends (24 hours after it starts, or when you send STOP), and that AI may read it to reply.',
    agreeAgain: 'By tapping, you agree that we receive what you send until this chat ends (24 hours after it starts, or when you send STOP), and that AI may read it to reply.',
    answer: 'Agree & get a reply', start: 'Agree & start', footer: 'Emergency in Korea: 119 or 112',
    started: 'Your chat with CocoTrip is open. What would you like to know? Please type your question.',
  },
  ko: {
    hello: '안녕하세요. CocoTrip AI 상담이에요. 사람과 말하려면 단추를 누른 다음 HUMAN이라고 보내 주세요.',
    person: '안녕하세요. CocoTrip AI 상담이에요. 아래 단추를 누르시면 사람과 말하고 싶어 하신다고 담당자에게 알리겠습니다. 담당자는 한국 시각 평일 10:00~18:00에 답해 드립니다.',
    ended: '위험하시면 먼저 119(구급·화재)나 112(경찰)에 전화해 주세요. 상담이 끝나서 담당자는 이 글을 볼 수 없습니다. 다시 상담하시려면 여기에 글을 보내 주세요.',
    urgent: '위험하시면 먼저 119나 112에 전화해 주세요. 담당자는 아직 이 글을 볼 수 없습니다. 단추를 누르시면 바로 담당자에게 알리겠습니다.',
    carried: '아래 단추를 누르시면 이 글에 답해 드립니다. 다시 적지 않으셔도 됩니다.',
    again: '아래 단추를 누른 다음, 궁금한 것을 글로 한 번 더 보내 주세요.',
    agree: '누르시면 이 글과 상담이 끝날 때까지(시작하고 24시간, 또는 STOP이라고 보내실 때) 보내시는 글을 저희가 받고, AI가 읽고 답할 수 있다는 데 동의하시는 것입니다.',
    agreeAgain: '누르시면 상담이 끝날 때까지(시작하고 24시간, 또는 STOP이라고 보내실 때) 보내시는 글을 저희가 받고, AI가 읽고 답할 수 있다는 데 동의하시는 것입니다.',
    answer: '동의하고 답 받기', start: '동의하고 시작하기', footer: '한국에서 급할 때: 119, 112',
    started: 'CocoTrip 상담이 시작됐습니다. 궁금한 것을 적어 보내 주세요.',
  },
  ja: {
    hello: 'こんにちは。CocoTripのAI相談です。担当者とお話しになりたい場合は、ボタンを押してから HUMAN と送ってください。',
    person: 'こんにちは。CocoTripのAI相談です。下のボタンを押していただければ、担当者との会話をご希望であることを担当者に知らせます。担当者の対応時間は、平日10:00～18:00（韓国時間）です。',
    ended: '危険な場合は、まず119（救急・消防）または112（警察）にお電話ください。相談が終了しているため、担当者はこのメッセージを見ることができません。もう一度相談するには、こちらにメッセージをお送りください。',
    urgent: '危険な場合は、まず119または112にお電話ください。担当者はまだこのメッセージを見ることができません。ボタンを押していただければ、すぐに担当者に知らせます。',
    carried: '下のボタンを押していただければ、このメッセージにお答えします。もう一度入力する必要はありません。',
    again: '下のボタンを押してから、ご質問を文字でもう一度お送りください。',
    agree: 'ボタンを押すと、このメッセージと、相談が終わるまで（開始から24時間、または STOP と送られるまで）に送られるメッセージを当社が受け取り、AIが読んで返信する場合があることに同意したものとみなします。',
    agreeAgain: 'ボタンを押すと、相談が終わるまで（開始から24時間、または STOP と送られるまで）に送られるメッセージを当社が受け取り、AIが読んで返信する場合があることに同意したものとみなします。',
    answer: '同意して回答をもらう', start: '同意して始める', footer: '韓国での緊急時: 119・112',
    started: 'CocoTripの相談を開始しました。ご質問を入力してお送りください。',
  },
  zh: {
    hello: '您好，这里是CocoTrip AI咨询。需要人工服务请先点一下按钮，再发送 HUMAN。',
    person: '您好，这里是CocoTrip AI咨询。点一下下面的按钮，我们就会通知工作人员您需要人工服务。人工回复时间为工作日10:00至18:00（韩国时间）。',
    ended: '如有危险，请先拨打119（急救、消防）或112（警察）。咨询已结束，工作人员看不到您的消息。如需再次咨询，请在这里发消息。',
    urgent: '如有危险，请先拨打119或112。工作人员现在还看不到您的消息。点一下按钮，我们会立即通知他们。',
    carried: '点一下下面的按钮，我们就会回复这条消息，不用重新输入。',
    again: '请先点一下下面的按钮，再用文字发送一次您的问题。',
    agree: '点击即表示您同意我们接收这条消息以及您在咨询结束前（开始后24小时内，或发送 STOP 之前）发送的消息，并同意AI可能会阅读后回复。',
    agreeAgain: '点击即表示您同意我们接收您在咨询结束前（开始后24小时内，或发送 STOP 之前）发送的消息，并同意AI可能会阅读后回复。',
    answer: '同意并获取回复', start: '同意并开始', footer: '在韩国遇到紧急情况：119或112',
    started: 'CocoTrip咨询已开始。请输入您想了解的问题。',
  },
};

// Only for a message without words: the country of the number, or of the user ID.
export const languageOfSender = sender => (/^(?:82|KR\.)/.test(sender) ? 'ko' : /^(?:81|JP\.)/.test(sender) ? 'ja' : /^(?:86|852|853|886|(?:CN|HK|MO|TW)\.)/.test(sender) ? 'zh' : 'en');

/** HUMAN is our own word, in no language: the guest's number tells it. With any other word beside it, those words do. */
export const onlyHuman = text => /^[^\p{L}\p{N}]*human[^\p{L}\p{N}]*$/iu.test(text || '');
// "担当者" alone has no kana, so it would pass for Chinese.
const wordsFor = (sender, asked) => {
  const question = onlyHuman(asked) ? '' : asked;
  return GUIDE[(/^[^\p{L}]*担当者[^\p{L}]*$/u.test(question || '') ? 'ja' : question && customerLanguage(question)) || languageOfSender(sender)] || GUIDE.en;
};
const soundsUrgent = question => Boolean(question.trim()) && (inTrouble(question) || soundsHurt(question) || mayWaitForTheDriver(question));
/** Of several messages the one that asks for something: somebody hurt or in trouble, another urgent one, a request for a person, else the longest text. */
const oneOf = messages => {
  const texts = messages.filter(message => message.kind === 'text' && message.text.trim());
  return texts.find(message => inTrouble(message.text) || soundsHurt(message.text)) || texts.find(message => soundsUrgent(message.text)) || texts.find(message => wantsPerson(message.text))
    || texts.sort((a, b) => b.text.length - a.text.length)[0] || messages.at(-1);
};

/** urgent = judged by the caller over everything that the guest has just written. */
export function buildStartGuide({ sender, text, urgent = soundsUrgent(typeof text === 'string' ? text : '') }) {
  const question = typeof text === 'string' ? text.trim() : '';
  const words = wordsFor(sender, question);
  const { id, carried } = startButton(question);
  // Nobody else is told what stands in the message, so the guest hears it first: whom to call, and that our team does not know yet.
  const person = carried && !urgent && wantsPerson(question);
  return { urgent, carried, text: [(person ? [words.person] : [words.hello, ...(urgent ? [words.urgent] : []), carried ? words.carried : words.again]).join('\n'),
    `${carried ? words.agree : words.agreeAgain}\n${POLICY_URL}`].join('\n\n'),
  button: { id, title: carried ? words.answer : words.start }, footer: words.footer };
}

// ── 운영자 알림 ──
/** Fixed sentences and a count, and what to do about it. discord-safe-text.js lists the same label and sentences: change both together. */
export const GUIDE_ALERT = Object.freeze({
  urgent: ['손님께 119·112 안내와 시작 단추를 보냈습니다. 손님이 단추를 누르면 글이 관리 화면에 보이고 다시 알려 드립니다.', '오늘 픽업이 있으면 기사님께 먼저 확인해 주세요.'],
  urgentUnsent: ['손님께 시작 안내를 보내지 못했습니다. 글과 번호는 저장하지 않아서 볼 수 없습니다.', '오늘 픽업이 있으면 기사님께 먼저 확인해 주세요.'],
  urgentAgain: ['같은 손님이 10분 안에 급한 글을 여러 번 보냈습니다. 119·112 안내와 시작 단추는 이미 보냈습니다.', '오늘 픽업이 있으면 기사님께 먼저 확인해 주세요.'],
  urgentEnded: ['손님께 119·112 안내를 보냈습니다. 손님이 상담을 끝내서 글과 번호는 저장하지 않았고 볼 수 없습니다.', '오늘 픽업이 있으면 기사님께 먼저 확인해 주세요.'],
  unsent: ['손님께 시작 안내를 보내지 못했습니다. 글과 번호는 저장하지 않아서 볼 수 없습니다.', '클로드에게 "왓츠앱 시작 안내가 안 나가요"라고 알려 주세요.'],
});
export const buildStartGuideAlert = kind => [`WhatsApp ${kind === 'unsent' ? '답하지 못한 글' : '급해 보이는 글'} 1건`, ...GUIDE_ALERT[kind]].join('\n');

// ── 보내기 ──
const GUIDES_A_DAY = 60; // apart from the replies of the bot (100 a day), so that a flood of strangers cannot silence it for guests
const URGENT_A_DAY = 80; // the last 20 are kept for messages that look urgent
const URGENT_OVER_THE_MONTH = 50; // whoever sounds urgent reads 119 and 112 also in a month that is full. Meta's 1,000 free messages leave room.
const FRESH_MS = 60 * 60_000;
const SAME_GUEST_MS = 10 * 60_000;
const SAME_GUEST_MAX = 4; // the greeting, the question and two more. After that it may be another machine that answers us.
const SAME_GUEST_URGENT = 6; // two more when it looks urgent. The operator hears of every one of them.
// ponytail: per-instance memory, so another warm instance may send a few more. The day's count in Firestore is the hard stop.
const recent = new Map();

function mayGuideGuest(key, nowMs, max = SAME_GUEST_MAX) {
  const times = (recent.get(key) || []).filter(at => nowMs - at < SAME_GUEST_MS);
  if (times.length >= max) return false;
  recent.delete(key);
  recent.set(key, [...times, nowMs]);
  while (recent.size > 500) recent.delete(recent.keys().next().value);
  return true;
}

// Meta delivers the same message again when it did not hear our answer in time, also to another instance. One small document tells them apart: a hash of the
// message's own number and the hour, nothing of the guest. An entry leaves it with the first guide after an hour (older messages get none, FRESH_MS).
export const GUIDED_DOC = 'start-guided';
const mark = message => createHash('sha256').update(`whatsapp-start-guide.v1:${message.providerMessageId}`).digest('hex').slice(0, 24);

/**
 * Takes the messages that nobody has guided yet, and counts one more message to a guest unless the day or the month is full.
 * The month is the bot's own: Meta delivers 1,000 free messages a month.
 * @returns {Promise<{ fresh: object[], allowed: boolean }>}
 */
async function takeOne(db, nowMs, messages, { count, urgent }) {
  const [day, month] = counterIds('whatsapp', nowMs);
  const refs = [`start-${day}`, month, GUIDED_DOC].map(id => db.collection(AUTO_REPLY_COUNTERS).doc(id));
  return db.runTransaction(async tx => {
    const [today, thisMonth, guided] = [await tx.get(refs[0]), await tx.get(refs[1]), await tx.get(refs[2])];
    const used = [today, thisMonth].map(snapshot => (snapshot.exists && Number.isSafeInteger(snapshot.data().count) ? snapshot.data().count : 0));
    const kept = Object.entries((guided.exists && guided.data().seen) || {}).filter(([, at]) => nowMs - at < FRESH_MS).slice(-500);
    const seen = new Set(kept.map(([id]) => id));
    const fresh = messages.filter(message => !seen.has(mark(message)));
    if (!fresh.length) return { fresh, allowed: false };
    tx.set(refs[2], { seen: Object.fromEntries([...kept, ...fresh.map(message => [mark(message), nowMs])]), updatedAtMs: nowMs });
    const allowed = count && used[0] < (urgent ? URGENT_A_DAY : GUIDES_A_DAY) && used[1] < AUTO_CHANNELS.whatsapp.limits.month + (urgent ? URGENT_OVER_THE_MONTH : 0);
    if (allowed) refs.slice(0, 2).forEach((ref, index) => tx.set(ref, { count: used[index] + 1, updatedAtMs: nowMs }));
    return { fresh, allowed };
  });
}

const attempt = async work => { try { return receiptStatus(await work()); } catch { return 'unknown'; } };

/**
 * unstarted = messages that came while no consultation was open (in memory only), started = START messages that opened one and carried no question.
 * notify(text) goes to the operator only when there is something to do: it looks urgent, or the guide did not go out.
 */
export async function sendStartGuides({ db, unstarted, started, now, send, notify }) {
  const guests = new Map();
  for (const message of [...unstarted].sort((a, b) => a.sourceAtMs - b.sourceAtMs)) guests.set(message.sender, [...(guests.get(message.sender) || []), message]);
  const tell = async kind => {
    try { if ((await notify(buildStartGuideAlert(kind)))?.ok !== true) throw new Error('GUIDE_ALERT_FAILED'); } catch { console.warn('[WA_START] alert failed'); }
  };
  const one = async (sender, all) => {
    const nowMs = now();
    const textOf = messages => messages.map(message => (message.kind === 'text' ? message.text : '')).filter(Boolean).join('\n');
    // One sentence can come in two messages, so what is urgent is judged over all of them.
    const urgent = soundsUrgent(textOf(all));
    // Whoever has ended the chat wants no new one. Only what sounds urgent is answered: whom to call, and no button.
    const live = all.filter(message => message.ended !== true);
    if (!live.length && !urgent) return;
    // The fifth message in ten minutes may be a machine's.
    const mayGuide = mayGuideGuest(sessionDocId(all[0].accountId, sender), nowMs, urgent ? SAME_GUEST_URGENT : SAME_GUEST_MAX);
    if (!mayGuide && !urgent) return;
    // Without the database nobody knows whether another instance has sent it: then nothing goes out and the operator hears of it.
    const { fresh, allowed } = await takeOne(db, nowMs, all, { count: mayGuide && nowMs - all.at(-1).sourceAtMs <= FRESH_MS, urgent }).catch(() => ({ fresh: all, allowed: false }));
    if (!fresh.length) return;
    const open = fresh.filter(message => message.ended !== true);
    // One button for one message: the guide is a reply to it and says "this message", so nothing else may stand in the button.
    const chosen = open.length ? oneOf(open) : fresh.at(-1);
    const guide = open.length ? buildStartGuide({ sender, text: chosen.kind === 'text' ? chosen.text : '', urgent }) : { text: wordsFor(sender, textOf(fresh)).ended, carried: false };
    const status = allowed ? await attempt(() => send({ recipient: sender, providerMessageId: chosen.providerMessageId, ...guide })) : 'failed';
    console.log(`[WA_START] guide=${status} carried=${guide.carried} urgent=${urgent} ended=${!open.length}`);
    if (urgent) await tell(status !== 'sent' ? (mayGuide ? 'urgentUnsent' : 'urgentAgain') : open.length ? 'urgent' : 'urgentEnded');
    else if (status !== 'sent') await tell('unsent');
  };
  const confirm = async message => {
    const nowMs = now();
    if (guests.has(message.sender) || !mayGuideGuest(sessionDocId(message.accountId, message.sender), nowMs)
      || !(await takeOne(db, nowMs, [message], { count: true, urgent: false }).catch(() => ({ allowed: false }))).allowed) return;
    // Nothing is lost without it: the chat is open and the guest's next message is answered.
    await attempt(() => send({ recipient: message.sender, providerMessageId: message.providerMessageId, text: GUIDE[languageOfSender(message.sender)].started }));
  };
  await Promise.all([...[...guests].map(([sender, messages]) => one(sender, messages)), ...started.map(confirm)]);
}
