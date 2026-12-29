/**
 * POST /api/booking-chat — 예약한 손님의 메신저 (2026-12-29). 화면은 src/pages/BookingChatPage.tsx.
 *
 * body: { action, language, after?, 그리고 여는 증명 하나(manageToken | chatToken | bookingID + 로그인 | chatId + 쿠키나 로그인) }
 *   open   대화를 연다(최근 100개)            poll    after(ms) 뒤의 새 글
 *   send   { text } 글을 보낸다               person  "사람과 이야기하기"
 *   alerts { on, phone } 답장 알림을 이 폰에서 켜고 끈다
 * 답장을 봤다는 표시는 화면이 갖고 있는 마지막 답장의 때(seen)를 적어 다시 물을 때 적는다: 보내다 끊긴 답장은 안 본 것이라 알림과 메일이 간다.
 * 답은 언제나 { chatId, trip, turn, messages, phones } 한 꼴이다. phones = 알림을 켠 기기의 이름(주소는 내보내지 않는다).
 *
 * 누구의 대화인지는 openChat(_shared/guest-messenger.js) 하나가 정한다. 다른 예약, 틀린 링크, 없는 대화는 모두 같은 401 이다.
 * 🔒 guest_messenger_enabled 가 꺼져 있으면 무엇을 보내도 404 이고, 예약도 대화도 읽지 않는다.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { answerTurn } from './chat.js';
import { resolveLlmApiKey } from './_shared/llm/index.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { checkChatPollRateLimit } from './_shared/chat-session-auth.js';
import { checkIpRateLimit } from './_shared/ip-rate-limit.js';
import { MAX_GUEST_PHONES, chatFields, guestPhone, hasUnseenReply, messengerOpen, openChat, staffIsAnswering } from './_shared/guest-messenger.js';
import { customerServiceLabel } from './_shared/customer-labels.js';
import { captureError } from './_shared/sentry.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const LANGUAGES = ['en', 'ko', 'ja', 'zh'];
const PAGE = 100;
const MAX_TEXT = 2000;
/** 한 대화에 한 시간 60통. 사람과도 이야기하는 자리라 첫 화면 채팅(5분 5통, 하루 50통)보다 넉넉하다. */
const MAX_PER_HOUR = 60;
const ASK_PERSON = { ko: '사람과 이야기하고 싶어요.', en: 'I would like to talk to a person.', ja: '担当者と話したいです。', zh: '我想和工作人员沟通。' };

const send = (res, status, payload) => { res.writeHead(status, HEADERS); return res.end(JSON.stringify(payload)); };
const fail = (res, status, code) => send(res, status, { ok: false, code });
const ymdInKorea = ms => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const timeOf = value => (typeof value?.toMillis === 'function' ? value.toMillis() : Number(value) || Date.now());

async function readMessages(ref, after) {
  const messages = ref.collection('messages');
  const { docs } = after > 0
    ? await messages.where('ts', '>', new Date(after)).orderBy('ts', 'asc').limit(PAGE).get()
    : await messages.orderBy('ts', 'desc').limit(PAGE).get();
  const rows = docs.map(doc => ({ id: doc.id, from: doc.data().from, text: String(doc.data().text || ''), ts: timeOf(doc.data().ts) }));
  return after > 0 ? rows : rows.reverse();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED');
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
    const { action } = body;
    if (!['open', 'poll', 'send', 'person', 'alerts'].includes(action)) return fail(res, 400, 'INVALID_REQUEST');
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (action === 'send' && (!text || Array.from(text).length > MAX_TEXT)) return fail(res, 400, 'INVALID_TEXT');
    const language = LANGUAGES.includes(body.language) ? body.language : 'en';

    const db = initAdminDb('booking-chat');
    if (!db) throw new Error('Firestore unavailable');
    const nowMs = Date.now();
    if (!await messengerOpen(db, nowMs)) return fail(res, 404, 'NOT_OPEN');
    const access = await openChat({ db, req, res, body, nowMs });
    if (!access.ok) return fail(res, access.status, access.code);
    const { chatId, booking, bookingID } = access;
    const ref = db.collection('chat_sessions').doc(chatId);

    const writes = action === 'send' || action === 'person';
    const rate = writes ? await checkIpRateLimit({ db, ip: chatId, collection: 'booking_chat_rate_limits', maxRequests: MAX_PER_HOUR }) : await checkChatPollRateLimit(db, `booking:${chatId}`);
    if (!rate.ok) {
      res.setHeader('Retry-After', String(rate.retryAfterSec || 60));
      return fail(res, 429, 'TOO_MANY');
    }

    if (writes) {
      const talk = (await ref.get()).data();
      // AI 가 앞뒤를 알도록 저장된 대화에서 읽는다. 화면이 보낸 이력은 쓰지 않는다.
      const messages = (await readMessages(ref, 0)).slice(-10).map(row => ({ role: row.from === 'customer' ? 'user' : row.from, text: row.text }));
      const turn = await answerTurn({
        message: action === 'person' ? ASK_PERSON[language] : text, messages, language, apiKey: resolveLlmApiKey('chat'),
        chatSession: { sessionId: chatId, uid: null, ownerFields: chatFields({ bookingID, booking, language }) },
        staffAnswering: staffIsAnswering(talk, nowMs), askPerson: action === 'person',
        // 여행 날에 "어디서 만나요?"를 묻는 손님은 지금 기다리는 중일 수 있다: 그때는 정해 둔 답 대신 AI 와 급한 말 규칙이 본다.
        beforeTrip: ymdInKorea(nowMs) < String(booking.tourDate || ''),
      });
      if (!turn.saved) return fail(res, 503, 'NOT_SAVED');
    }

    if (action === 'alerts') {
      const phone = guestPhone(body.phone);
      if (!phone) return fail(res, 400, 'PUSH_NOT_SUPPORTED');
      const saved = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return false; // 글이 없는 대화에는 적지 않는다: 지울 날(lastMessageAt)이 없는 주소가 남는다
        const others = (snap.data().guestPhones || []).filter(one => one.id !== phone.id);
        tx.update(ref, { guestPhones: body.on === true ? [phone, ...others].slice(0, MAX_GUEST_PHONES) : others });
        return true;
      });
      if (!saved) return fail(res, 409, 'NO_MESSAGES');
    }

    const after = action === 'open' ? 0 : Number(body.after) || 0;
    // 대화를 먼저 읽고 글을 읽는다: 여기 적힌 답장은 아래 글에 반드시 들어 있다.
    const snap = await ref.get();
    const messages = await readMessages(ref, after);
    const talk = snap.exists ? snap.data() : {};
    // 화면이 마지막 답장을 정말 갖고 있는가: 가진 답장이 그때의 것이고, 아직 못 받은 글이 더 없다. 글의 때와 대화에 적은 때는 조금 다를 수 있다.
    const holds = (Number(body.seen) || 0) > (talk.staffReplyAtMs || 0) - 60_000 && messages.length < PAGE && !messages.some(row => row.from === 'admin' && row.ts > after);
    if (body.looking === true && after > 0 && hasUnseenReply(talk) && holds) {
      // 화면을 보고 있고 답장도 이미 받았다: 폰 알림도 메일도 필요 없다. 그 사이 새 답장이 왔으면 적지 않는다.
      await db.runTransaction(async (tx) => {
        const fresh = (await tx.get(ref)).data();
        if (fresh?.staffReplyAtMs === talk.staffReplyAtMs) tx.update(ref, { guestSeenAtMs: talk.staffReplyAtMs, guestMailDueAtMs: FieldValue.delete() });
      });
    }
    const facts = { productType: booking.productType, memo: booking.memo, tourDate: booking.tourDate, courseSwapAgreed: booking.courseSwapAgreed };
    return send(res, 200, { ok: true, data: {
      chatId, messages,
      trip: { date: booking.tourDate || '', service: customerServiceLabel(facts, language) },
      // waiting = 담당자에게 전했고 아직 답이 없다. 그동안 AI 는 다른 물음에 계속 답한다.
      turn: staffIsAnswering(talk, Date.now()) ? 'staff' : (talk.staffNeededAtMs || 0) > (talk.staffReplyAtMs || 0) ? 'waiting' : 'ai',
      phones: (talk.guestPhones || []).map(one => one.id),
    } });
  } catch (err) {
    console.error('[booking-chat] error:', err && err.message);
    await captureError(err, { route: 'booking-chat', method: req.method });
    return fail(res, 500, 'INTERNAL_ERROR');
  }
}
