/**
 * 시작 글 없이 온 WhatsApp 글에 바로 보내는 안내 (운영자가 2026-12-27 14:14 에 직접 보낸 첫 글에 답이 없었다).
 *
 * 상담이 열려 있지 않을 때 온 글은 저장하지 않는다(처리방침 제1조). 그래서 그 글에는 봇도 사람도 답할 수 없고, 손님은 왜 답이 없는지 모른다.
 * 여기서는 정해진 글 하나와 단추 하나를 바로 보낸다. 손님이 단추를 누르면 시작 글을 보낸 것과 같고, 질문을 다시 적지 않아도 답이 나간다.
 *
 * 질문은 어디에도 저장하지 않는다: 단추의 id(Meta 문서: 256자까지)에 담아 손님의 대화로 돌려보내고, 손님이 누를 때 그 id 가 돌아온다.
 * 담기지 않는 긴 글, 사진, 음성은 단추를 누른 뒤 글로 한 번 더 보내 달라고 한다. AI 는 쓰지 않는다.
 * 보내는 조건은 자동 답장과 같다(스위치, 시행일, 보내기 설정). 꺼져 있으면 예전처럼 건수만 알린다.
 * 기록에 남는 것은 하루와 한 달에 보낸 수뿐이다. 같은 손님에게 몇 번 보냈는지는 이 서버의 메모리에만 잠깐 있다.
 */
import { AUTO_CHANNELS, AUTO_REPLY_COUNTERS, counterIds, inTrouble, mayWaitForTheDriver, receiptStatus } from './auto-reply-center.js';
import { customerLanguage } from './support-manual-draft.js';
import { soundsHurt } from './support-chat.js';
import { startButton } from './whatsapp-start-button.js';
import { sessionDocId } from './whatsapp-support-sessions.js';

// ── 손님에게 가는 글 ──
const POLICY_URL = 'https://cocotripkr.com/privacy';
/** Titles: 20 characters at most (Meta). */
export const GUIDE = {
  en: {
    hello: '🤖 Hi, this is CocoTrip\'s automatic assistant.',
    urgent: 'If you are in danger, call 119 or 112 first. Our team cannot see your message yet. Tap the button and we will alert them right away.',
    carried: 'Tap the button below and we will reply to this message. You don\'t need to type it again.',
    again: 'Tap the button below, then send your question once more as text.',
    agree: 'By tapping, you agree that we receive this message and what you send in the next 24 hours, and that AI may read it to reply.',
    agreeAgain: 'By tapping, you agree that we receive what you send in the next 24 hours, and that AI may read it to reply.',
    answer: 'Agree & get a reply', start: 'Agree & start', footer: 'Emergency in Korea: 119 or 112',
    started: '🤖 Your chat with CocoTrip is open. What would you like to know? Please type your question.',
  },
  ko: {
    hello: '🤖 안녕하세요. CocoTrip 자동 안내입니다.',
    urgent: '위험하시면 먼저 119나 112에 전화해 주세요. 담당자는 아직 이 글을 볼 수 없습니다. 단추를 누르시면 바로 담당자에게 알리겠습니다.',
    carried: '아래 단추를 누르시면 이 글에 답해 드립니다. 다시 적지 않으셔도 됩니다.',
    again: '아래 단추를 누른 다음, 궁금한 것을 글로 한 번 더 보내 주세요.',
    agree: '누르시면 이 글과 앞으로 24시간 동안 보내시는 글을 저희가 받고, AI가 읽고 답할 수 있다는 데 동의하시는 것입니다.',
    agreeAgain: '누르시면 앞으로 24시간 동안 보내시는 글을 저희가 받고, AI가 읽고 답할 수 있다는 데 동의하시는 것입니다.',
    answer: '동의하고 답 받기', start: '동의하고 시작하기', footer: '한국에서 급할 때: 119, 112',
    started: '🤖 CocoTrip 상담이 시작됐습니다. 궁금한 것을 적어 보내 주세요.',
  },
  ja: {
    hello: '🤖 こんにちは。CocoTripの自動案内です。',
    urgent: '危険な場合は、まず119または112にお電話ください。担当者はまだこのメッセージを見ることができません。ボタンを押していただければ、すぐに担当者に知らせます。',
    carried: '下のボタンを押していただければ、このメッセージにお答えします。もう一度入力する必要はありません。',
    again: '下のボタンを押してから、ご質問を文字でもう一度お送りください。',
    agree: 'ボタンを押すと、このメッセージと今後24時間に送られるメッセージを当社が受け取り、AIが読んで返信する場合があることに同意したものとみなします。',
    agreeAgain: 'ボタンを押すと、今後24時間に送られるメッセージを当社が受け取り、AIが読んで返信する場合があることに同意したものとみなします。',
    answer: '同意して回答をもらう', start: '同意して始める', footer: '韓国での緊急時: 119・112',
    started: '🤖 CocoTripの相談を開始しました。ご質問を入力してお送りください。',
  },
  zh: {
    hello: '🤖 您好，这里是CocoTrip的自动助手。',
    urgent: '如有危险，请先拨打119或112。工作人员现在还看不到您的消息。点一下按钮，我们会立即通知他们。',
    carried: '点一下下面的按钮，我们就会回复这条消息，不用重新输入。',
    again: '请先点一下下面的按钮，再用文字发送一次您的问题。',
    agree: '点击即表示您同意我们接收这条消息以及您在接下来24小时内发送的消息，并同意AI可能会阅读后回复。',
    agreeAgain: '点击即表示您同意我们接收您在接下来24小时内发送的消息，并同意AI可能会阅读后回复。',
    answer: '同意并获取回复', start: '同意并开始', footer: '在韩国遇到紧急情况：119或112',
    started: '🤖 CocoTrip咨询已开始。请输入您想了解的问题。',
  },
};

// Only for a message without words: the country of the number, or of the user ID.
const languageOfSender = sender => (/^(?:82|KR\.)/.test(sender) ? 'ko' : /^(?:81|JP\.)/.test(sender) ? 'ja' : /^(?:86|852|853|886|(?:CN|HK|MO|TW)\.)/.test(sender) ? 'zh' : 'en');

export function buildStartGuide({ sender, text }) {
  const question = typeof text === 'string' ? text.trim() : '';
  const words = GUIDE[(question && customerLanguage(question)) || languageOfSender(sender)] || GUIDE.en;
  const { id, carried } = startButton(question);
  // Nobody else is told what stands in the message, so the guest hears it first: whom to call, and that our team does not know yet.
  const urgent = Boolean(question) && (inTrouble(question) || soundsHurt(question) || mayWaitForTheDriver(question));
  return { urgent, carried, text: [[words.hello, ...(urgent ? [words.urgent] : []), carried ? words.carried : words.again].join('\n'),
    `${carried ? words.agree : words.agreeAgain}\n${POLICY_URL}`].join('\n\n'),
  button: { id, title: carried ? words.answer : words.start }, footer: words.footer };
}

// ── 운영자 알림 ──
/** Fixed sentences and a count, and what to do about it. discord-safe-text.js lists the same label and sentences: change both together. */
export const GUIDE_ALERT = Object.freeze({
  urgent: ['손님께 119·112 안내와 시작 단추를 보냈습니다. 손님이 단추를 누르면 글이 관리 화면에 보이고 다시 알려 드립니다.', '오늘 픽업이 있으면 기사님께 먼저 확인해 주세요.'],
  urgentUnsent: ['손님께 시작 안내를 보내지 못했습니다. 글과 번호는 저장하지 않아서 볼 수 없습니다.', '오늘 픽업이 있으면 기사님께 먼저 확인해 주세요.'],
  unsent: ['손님께 시작 안내를 보내지 못했습니다. 글과 번호는 저장하지 않아서 볼 수 없습니다.', '클로드에게 "왓츠앱 시작 안내가 안 나가요"라고 알려 주세요.'],
});
export const buildStartGuideAlert = kind => [`WhatsApp ${kind === 'unsent' ? '답하지 못한 글' : '급해 보이는 글'} 1건`, ...GUIDE_ALERT[kind]].join('\n');

// ── 보내기 ──
const GUIDES_A_DAY = 60; // apart from the replies of the bot (100 a day), so that a flood of strangers cannot silence it for guests
const FRESH_MS = 60 * 60_000;
const SAME_GUEST_MS = 10 * 60_000;
const SAME_GUEST_MAX = 4; // the greeting, the question and two more. After that it may be another machine that answers us.
// ponytail: per-instance memory, so another warm instance may send a few more. The day's count in Firestore is the hard stop.
const recent = new Map();

function mayGuideGuest(key, nowMs) {
  const times = (recent.get(key) || []).filter(at => nowMs - at < SAME_GUEST_MS);
  if (times.length >= SAME_GUEST_MAX) return false;
  recent.delete(key);
  recent.set(key, [...times, nowMs]);
  while (recent.size > 500) recent.delete(recent.keys().next().value);
  return true;
}

// Meta delivers the same message again when it did not hear our answer in time: one guide is enough. The ids stay in this memory only.
const guided = new Set();
function guidedBefore(messages) {
  const fresh = messages.filter(message => !guided.has(message.providerMessageId));
  for (const message of fresh) guided.add(message.providerMessageId);
  while (guided.size > 500) guided.delete(guided.values().next().value);
  return !fresh.length;
}

/** Counts one more message, unless the day or the month is full. The month is the bot's own: Meta delivers 1,000 free messages a month. */
async function takeOne(db, nowMs) {
  const [day, month] = counterIds('whatsapp', nowMs);
  const refs = [`start-${day}`, month].map(id => db.collection(AUTO_REPLY_COUNTERS).doc(id));
  return db.runTransaction(async tx => {
    const used = [];
    for (const ref of refs) {
      const snapshot = await tx.get(ref);
      used.push(snapshot.exists && Number.isSafeInteger(snapshot.data().count) ? snapshot.data().count : 0);
    }
    if (used[0] >= GUIDES_A_DAY || used[1] >= AUTO_CHANNELS.whatsapp.limits.month) return false;
    refs.forEach((ref, index) => tx.set(ref, { count: used[index] + 1, updatedAtMs: nowMs }));
    return true;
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
  const one = async (sender, messages) => {
    const nowMs = now();
    const last = messages.at(-1);
    if (guidedBefore(messages)) return;
    // One delivery can hold several messages of one guest: one button for all of them.
    const guide = buildStartGuide({ sender, text: messages.map(message => (message.kind === 'text' ? message.text : '')).filter(Boolean).join('\n') });
    // Whoever ended the chat in the same moment wants no answer. And the fifth message in ten minutes may be a machine's. But nothing urgent is held back
    // by either of them: the operator hears of it, and the guest reads whom to call.
    const mayGuide = mayGuideGuest(sessionDocId(last.accountId, sender), nowMs);
    if (!guide.urgent && (!mayGuide || messages.every(message => message.ended === true))) return;
    const allowed = nowMs - last.sourceAtMs <= FRESH_MS && await takeOne(db, nowMs).catch(() => false);
    const status = allowed ? await attempt(() => send({ recipient: sender, providerMessageId: last.providerMessageId, ...guide })) : 'failed';
    console.log(`[WA_START] guide=${status} carried=${guide.carried} urgent=${guide.urgent}`);
    if (guide.urgent) await tell(status === 'sent' ? 'urgent' : 'urgentUnsent');
    else if (status !== 'sent') await tell('unsent');
  };
  const confirm = async message => {
    const nowMs = now();
    if (guests.has(message.sender) || !mayGuideGuest(sessionDocId(message.accountId, message.sender), nowMs) || !await takeOne(db, nowMs).catch(() => false)) return;
    // Nothing is lost without it: the chat is open and the guest's next message is answered.
    await attempt(() => send({ recipient: message.sender, providerMessageId: message.providerMessageId, text: GUIDE[languageOfSender(message.sender)].started }));
  };
  await Promise.all([...[...guests].map(([sender, messages]) => one(sender, messages)), ...started.map(confirm)]);
}
