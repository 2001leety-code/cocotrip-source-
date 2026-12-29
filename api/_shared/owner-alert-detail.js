/**
 * 컨트롤 앱이 알림을 그리기 직전에 받아 가는 자세한 글 (2026-12-29, 운영자 "뭐가 왔고, 무슨 내용으로 왔고").
 *
 * 구글(FCM)에는 owner-alert-view.js 의 짧은 글만 간다. 앱은 그 알림을 받은 뒤 우리 서버에 물어 "누가, 무슨 말을" 과 단추를 받는다(/api/owner-app-alert).
 * 못 받으면 짧은 글이 그대로 뜬다: 알림이 늦거나 사라지지 않는다.
 *
 * 증명 = 지금 알림을 받는 폰의 설치 번호 + 그 알림 한 번의 배달 번호(장부의 attemptToken). 배달 번호는 보낼 때마다 새로 만들고 하루가 지나면 쓸 수 없다.
 * 손님 글은 여기서 읽어 답에만 싣는다. 장부, 로그, 다른 어디에도 남기지 않는다.
 *
 * 왓츠앱: 처리방침 제1조가 "그 알림에는 글, 전화번호, 사용자 번호를 넣지 않습니다"라고 약속한다. ALERT_TEXT_OPEN.whatsapp 이 비어 있는 동안 글도 단추도 주지 않는다.
 *   그 문장을 고친 판이 시행되는 날을 여기에 적는다. 이름은 받지 않으므로 그 뒤에도 "왓츠앱 손님"이다.
 */
import { timingSafeEqual } from 'node:crypto';
import { loadExternalInboxDetail } from './adminExternalInboxRead.js';
import { openOwnerView } from './owner-alert-view.js';
import { sealOwnerText, openOwnerText } from './owner-alert-ref.js';
import { OWNER_EVENT_COLLECTION, OWNER_URGENT_EVENT_COLLECTION, ownerEventIds } from './owner-notification-delivery.js';
import { ownerControlRef, ownerNativeRef, validOwnerNativeRecord } from './owner-native-push.js';
import { previousOwnerDevices } from './owner-notification-policy.js';
import { namesPersonalMatter } from './support-chat.js';
import { maskContacts, needsKorean } from './whatsapp-message-korean.js';

/** 한국 날짜. ''= 아직 안 된다. mailKorean = 처리방침 제5·6조가 메일 번역을 말하는 판의 시행일(privacyVersions.ts). */
export const ALERT_TEXT_OPEN = Object.freeze({ whatsapp: '', mailKorean: '2027-01-04' });
const openNow = (day, now) => Boolean(day) && now >= Date.parse(`${day}T00:00:00+09:00`);

const USABLE_MS = 86_400_000;
const NAME_MAX = 24;
const TEXT_MAX = 280;
const EVENT_TAG = /^owner-([a-f0-9]{64})$/;
const same = (known, given) => typeof known === 'string' && typeof given === 'string' && known.length === given.length && given !== ''
  && timingSafeEqual(Buffer.from(known), Buffer.from(given));
const str = (value) => (typeof value === 'string' ? value : '');
const cut = (value, max) => { const all = Array.from(value); return all.length > max ? `${all.slice(0, max - 1).join('')}…` : value; };
/** 화면에서 글의 차례를 뒤집거나 숨는 글자도 뺀다. */
const plain = (value) => str(value).normalize('NFC').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n]/gu, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();

/** "Bruno Silva <b@x.com>" → "Bruno Silva". 주소만 있거나 주소처럼 생긴 이름이면 빈 글. */
export function guestName(value) {
  const raw = plain(value).replace(/\s*<[^<>]*>\s*$/, '').replace(/^["']+|["']+$/g, '').replace(/\s+/g, ' ').trim();
  return raw && !/[@<>]|https?:|www\./i.test(raw) && /\p{L}/u.test(raw) ? cut(raw, NAME_MAX) : '';
}
/** 저장해 둔 메일 글은 앞 200자쯤이다. 앞에 주고받은 글이 붙어 있으면 떼고, 말 가운데서 끊겼으면 끊겼다고 보인다. */
function mailWords(value) {
  const text = plain(value).replace(/\s*(?:On .{5,160}? wrote:|\d{4}년 .{5,120}?(?:작성|님이 작성)|-{2,}\s*(?:Original|Forwarded) Message)[\s\S]*$/i, '').trim();
  return Array.from(text).length >= 170 && !/[.!?。！？…~)]$/.test(text) ? `${text}…` : text;
}
const who = (name, otherwise) => (name ? `${name} 님` : otherwise);

/** 이 알림을 지금 이 폰이 받았는가. 아니면 null. 읽기만 한다. */
async function findAlert({ db }, config, { installationId, tag, send }, now) {
  const eventKey = EVENT_TAG.exec(tag)?.[1];
  if (!eventKey || !send) return null;
  const [native, control] = await Promise.all([ownerNativeRef(db).get(), ownerControlRef(db).get()]);
  const record = native.data();
  if (!validOwnerNativeRecord(record, config) || record.status !== 'on' || !same(record.installationId, installationId)) return null;
  const state = control.data();
  const previous = state?.version === 1 && state.scope === config.scope ? previousOwnerDevices(state, config, now) : null;
  if (!previous) return null;
  const ids = ownerEventIds({ eventKey }, config, { deviceHash: state.deviceHash, previous });
  const refs = [OWNER_EVENT_COLLECTION, OWNER_URGENT_EVENT_COLLECTION].flatMap((name) => ids.map((id) => ({ id, ref: db.collection(name).doc(id) })));
  const rows = await Promise.all(refs.map(async (item) => ({ ...item, row: (await item.ref.get()).data() })));
  return rows.find(({ row }) => row && same(row.attemptToken, send) && ['sending', 'accepted', 'unknown'].includes(row.status)
    && row.queuedAtMs + USABLE_MS > now) || null;
}

/** 손님 글 → 한국어. 건강·장애·식사·종교 이야기가 있거나 못 옮기면 원문 그대로. 번호·링크·주소는 가리고 옮긴 뒤 되돌린다. */
export async function alertKorean(text, translate) {
  if (!needsKorean(text) || namesPersonalMatter(text)) return text;
  try {
    const { masked, found } = maskContacts(text);
    const korean = str(await translate(masked)).trim();
    if ((korean.match(/⟦\d+⟧/g) || []).sort().join() !== found.map((_, index) => `⟦${index + 1}⟧`).sort().join()) return text;
    return korean ? korean.replace(/⟦(\d+)⟧/g, (_, index) => found[index - 1]) : text;
  } catch { return text; }
}

const openButton = (label, path) => ({ kind: 'open', label, path });
/** 한국어로 적으면 손님 말로 바꿔 보여 주는 기능이 꺼져 있으면, 알림에서 적게 하지 않고 답장 화면을 연다. */
const replyButton = (on, path) => (on ? { kind: 'reply', label: '답장하기', path } : openButton('답장하기', path));

async function inbox({ db, id, path, configs, now, translate, flag }) {
  const message = await loadExternalInboxDetail({ db, id, configs, nowMs: now });
  if (!message) return null;
  if (message.channel === 'email') {
    if (message.about) return null; // 손님이 아닌 메일은 우리가 지은 짧은 글이 이미 다 말한다(mail-sort.js).
    const text = mailWords(message.text);
    const reply = /^\s*(?:re|답장|回复|返信)\s*:/i.test(message.subject);
    const body = str(message.textKo) || (openNow(ALERT_TEXT_OPEN.mailKorean, now) ? await alertKorean(text, translate) : text);
    if (!body) return null;
    const canReply = message.replySupported === true;
    return { title: `${who(guestName(message.sender), '손님')} ${reply ? '메일 답장' : '메일 문의'}`, body,
      actions: canReply ? [replyButton(await flag('reply_korean_enabled'), path), ...(await flag('email_ai_draft_enabled') ? [openButton('AI 초안', `${path}&draft=1`)] : [])] : [] };
  }
  if (message.kind !== 'text') return null;
  // 라인 글은 이 일까지 적은 처리방침이 시행된 뒤에만 저장된다(line-inbox.js LINE_OPEN). 저장된 글이면 보여도 된다.
  if (message.channel === 'line') return { title: '라인 손님', body: str(message.textKo) || plain(message.text), actions: [replyButton(await flag('reply_korean_enabled'), path)] };
  if (message.channel !== 'whatsapp' || !openNow(ALERT_TEXT_OPEN.whatsapp, now)) return null;
  // 이미 저장해 둔 번역만 쓴다. 왓츠앱 글을 AI 에 보내도 되는지는 받을 때 따로 따진다(whatsapp-message-korean.js).
  const body = str(message.textKo) || plain(message.text);
  return body ? { title: '왓츠앱 손님', body, actions: [replyButton(await flag('reply_korean_enabled'), path), openButton('AI 초안', `${path}&draft=1`)] } : null;
}

async function chat({ db, id, path, translate, flag }) {
  const snap = await db.collection('chat_sessions').doc(id).collection('messages').orderBy('ts', 'desc').select('from', 'text', 'ts').limit(5).get();
  const text = plain(snap.docs.map((doc) => doc.data()).find((row) => row.from === 'customer')?.text);
  return text ? { title: '사이트 채팅 손님', body: await alertKorean(text, translate), actions: [replyButton(await flag('reply_korean_enabled'), path)] } : null;
}

async function quote({ db, id, view, path, translate, flag }) {
  const snap = await db.collection('charter_inquiries').doc(id).get();
  if (!snap.exists) return null;
  const row = snap.data();
  // 날짜 · 어디까지 · 몇 명: 짧은 글의 첫 줄을 그대로 쓴다. 날짜 칸이 비었으면 그 줄은 다른 말이라 뺀다.
  const first = view.body.split('\n')[0];
  const facts = /^물은 것:|보내 주세요\.$/.test(first) ? '' : first;
  const said = plain(row.details);
  const body = [facts, said ? await alertKorean(said, translate) : ''].filter(Boolean).join('\n');
  return { title: `${who(guestName(row.name), '손님')} ${view.title}`, body: body || view.body,
    actions: [openButton(await flag('deposit_quote_enabled') ? '견적 만들기' : '문의 열기', path)] };
}

/**
 * 앱에 줄 답. null = 모르는 요청(그런 알림이 없거나 이 폰이 받은 것이 아님).
 * open 은 알림을 눌렀을 때 열 화면이라 자세한 글이 없어도 준다.
 */
export async function ownerAlertDetail({ db }, config, input, now, { translate, configs, flag }) {
  const found = await findAlert({ db }, config, input, now);
  if (!found) return null;
  const view = openOwnerView(found.row.view, config.cursorSecret);
  if (!view) return {};
  const target = /^(\/admin\/[a-z-]+)\?(inbox|chat|focus)=([\w.%-]{1,200})$/.exec(view.path);
  const base = { open: view.path };
  if (!target) return base;
  const [, screen, kind, raw] = target;
  let rich = null;
  try {
    const id = decodeURIComponent(raw);
    const about = { db, id, view, path: view.path, configs, now, translate, flag };
    if (kind === 'inbox' && /^[a-f0-9]{64}$/.test(id)) rich = await inbox(about);
    else if (kind === 'chat' && /^[\w-]{1,160}$/.test(id)) rich = await chat(about);
    else if (kind === 'focus' && screen === '/admin/claims' && /^[\w-]{1,120}$/.test(id)) rich = await quote(about);
  } catch { rich = null; } // 짧은 글로 간다. 오류에는 손님 글이 들어 있을 수 있어 적지 않는다.
  return rich ? { ...base, title: cut(plain(rich.title).replace(/\n/g, ' '), 60), body: cut(plain(rich.body), TEXT_MAX), actions: rich.actions } : base;
}

export const TYPED_MAX = 2000;
/**
 * 알림에 적은 한국어 답을 잠가서 그 알림의 줄에 맡긴다. 앱에는 로그인이 없으므로 여기서 손님께 보내지 않는다: 관리 화면이 찾아가 보여 주고, 사람이 보내기를 눌러야 나간다.
 * 주소창(브라우저 기록)에 글을 싣지 않으려고 서버를 거친다. 줄과 함께 지워지고, 찾아간 뒤 보냈거나 그만두면 바로 지운다.
 */
export async function keepTypedReply({ db }, config, input, now) {
  const found = await findAlert({ db }, config, input, now);
  if (!found) return null;
  const view = openOwnerView(found.row.view, config.cursorSecret);
  if (!view || !/^\/admin\/ai-center\?(?:inbox|chat)=/.test(view.path)) return null;
  const text = sealOwnerText(plain(input.reply), config.cursorSecret);
  if (!text) return null;
  await db.runTransaction(async (tx) => {
    const latest = (await tx.get(found.ref)).data();
    if (!latest || !same(latest.attemptToken, input.send)) throw new Error('ALERT_CHANGED');
    tx.update(found.ref, { typed: { text, atMs: now } });
  });
  return { open: `${view.path}&typed=${found.id}` };
}

const typedRef = (db, id) => db.collection(OWNER_EVENT_COLLECTION).doc(id);
/** 로그인한 운영자의 화면만 부른다. 하루가 지난 글은 없는 것으로 본다. */
export async function readTypedReply({ db }, id, now, secret) {
  const typed = (await typedRef(db, id).get()).data()?.typed;
  return typed && Number.isSafeInteger(typed.atMs) && typed.atMs + USABLE_MS > now ? openOwnerText(typed.text, secret) : '';
}
export async function dropTypedReply({ db }, id) {
  await db.runTransaction(async (tx) => {
    const ref = typedRef(db, id);
    if ((await tx.get(ref)).data()?.typed) tx.update(ref, { typed: null });
  });
}
