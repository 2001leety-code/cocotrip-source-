/**
 * CocoTripKR — AI Chat Function (Vercel Native)
 * POST /api/chat
 * body: { message, messages, language } — sessionId/userId는 권한으로 신뢰하지 않음
 * ENV: GEMINI_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
 */
import { createLlmModel, resolveLlmApiKey } from './_shared/llm/index.js';
import { notify } from './_shared/notify.js';
import { recordInquiryMessage, saveChatMessage, saveChatMessageKorean } from './_shared/chat-relay.js';
import { detectAndTranslate } from './_shared/translator.js';
import { FieldValue } from 'firebase-admin/firestore';
import { initAdminDb } from './_shared/firebase-admin.js';
import { hashIp } from './_shared/ip-rate-limit.js';
import { wrapHandler, captureError } from './_shared/sentry.js';
import { resolveChatSessionForPost } from './_shared/chat-session-auth.js';
import { GUEST_FREE_QUESTIONS } from './_shared/guest-chat-limit.js';
import { buildChatTelegramMessage } from './_shared/chat-telegram-message.js';
import { finishedModelText } from './_shared/support-manual-draft.js';
import { inTrouble, mayWaitForTheDriver, waitsForTheDriver } from './_shared/auto-reply-center.js';
import { buildChatInput, buildChatInstruction, chatFailureReply, composeChatReply, loadChatEntries, soundsHurt } from './_shared/support-chat.js';
import { aiRestsInSiteChat, isBookingChat } from './_shared/guest-messenger.js';
import { withMessengerHours } from './_shared/messenger-hours.js';
import { faqAnswer } from './_shared/support-faq.js';
import { withLearned, stillLearned } from './_shared/learned-answers.js';

// ── Firebase Admin (카운터 전용, 공유 헬퍼 사용) ──────────────────────
const counterDb = initAdminDb('chat');

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

// ── 표준 응답 래퍼 ──
const _ok  = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR') => ({ ok: false, error: msg, code });

// ── Rate limit (Gemini abuse 방어) ──────────────────────────────────
// 정책: 로그인 Firebase 검증 uid 5분당 5건 + 일 50건 / 게스트 IP 5분당 5건 + 일 15건.
//
// PR #448 (Audit W-H14 — 2026-05-16): daily cap 키를 `ip:${ip}:${dayKey}` →
// `usr:${userId}:${dayKey}` 로 교체.
//
// Pre-fix: Vercel 함수가 NAT 뒤에서 동작 → 카페/회사/모바일 캐리어 공유 IP 의
// 정상 user 들이 같은 IP 카운터 공유 → 한 사용자가 50건 소진하면 같은 NAT 의
// 다른 사용자들 모두 차단. Vercel 자체 IP 가 outbound 에서 reuse 되는 케이스
// 도 동일 — 모든 chat 호출이 한 IP 로 묶임.
//
// Post-fix: 로그인 사용자는 uid 가 abuse 정의 단위(NAT 영향 없음, 50건/day).
//
// 게스트 허용 (2026-08-18 퍼널 감사 1번 — 로그인 벽 제거): userId 없으면
// sha256(IP) 를 가짜 userId 로 써서 같은 트랜잭션 로직을 재사용한다. 게스트는
// 안정 키가 IP 뿐이라 NAT 공유 리스크를 되받지만, 클라이언트 3문답 게이트가
// 1차 방어이고 이 캡은 게이트 우회(새로고침 등) 백스톱이다. 일 15건이면
// 같은 카페 NAT 의 게스트 5명 × 3문답까지 정상 통과.
//
// 미들웨어가 아니라 인라인으로 둔 이유: counterDb 없으면 silent skip해야 하는데
// 미들웨어로 감쌌다가 카운터 다운되면 채팅 자체가 막힘. graceful degrade가 우선.
const RATE_USER_WINDOW_MS = 5 * 60 * 1000;
const RATE_USER_MAX = 5;
const RATE_USER_DAILY_MAX = 50;
const RATE_GUEST_DAILY_MAX = 15;

// 2026-10-24: 게스트 무료 문답(GUEST_FREE_QUESTIONS)을 서버에서도 집행 — 서명 쿠키 게스트 세션(sessionId) 기준
//   일(KST) 한도. 클라이언트 3문답 게이트는 새로고침으로 초기화되므로 서버가 같은 값을 다시 센다.
//   초과 시 GUEST_FREE_LIMIT(클라이언트가 로그인 카드로 전환). IP 일 15건 캡은 쿠키 없는 우회의 백스톱으로 유지.
async function checkRateLimit(userId, ip, guestSessionId = '') {
  if (!counterDb) return { allowed: true }; // graceful skip if Firestore down
  const now = Date.now();

  // 게스트는 IP 해시를 키로 재사용 — 아래 doc 키/트랜잭션은 로그인과 동일 경로.
  const isGuest = !userId;
  if (isGuest) userId = `ip:${hashIp(ip)}`;
  const dailyMax = isGuest ? RATE_GUEST_DAILY_MAX : RATE_USER_DAILY_MAX;

  // 버그 #19 fix: 이전엔 get → cap검사 → fire-and-forget write(await 안 함) 였음.
  // 같은 userId 동시 요청 N건이 쓰기 전 동일 스냅샷을 읽어 전부 캡 통과(5/5min·50/day
  // 우회) → Gemini 호출비 증폭. _shared/ip-rate-limit.js 와 동일하게 read→cap검사→
  // increment 를 db.runTransaction() 안에서 atomic 하게 수행하고 await 한다.
  // 슬라이딩 윈도우(user 5분 최근 N) + 일 캡 둘 다 한 트랜잭션으로 직렬화.
  const userRef = counterDb.collection('chat_rate_limits').doc(`u:${userId}`);
  const kst = new Date(now + 9 * 60 * 60 * 1000);
  const dayKey = kst.toISOString().slice(0, 10);
  const dailyRef = counterDb.collection('chat_rate_limits').doc(`usr:${userId}:${dayKey}`);
  const guestSessionRef = isGuest && guestSessionId
    ? counterDb.collection('chat_rate_limits').doc(`guest-session:${guestSessionId}:${dayKey}`)
    : null;

  try {
    return await counterDb.runTransaction(async (tx) => {
      // Firestore 트랜잭션 규칙: 모든 read 가 모든 write 보다 먼저.
      const userSnap = await tx.get(userRef);
      const dailySnap = await tx.get(dailyRef);
      const guestSessionSnap = guestSessionRef ? await tx.get(guestSessionRef) : null;

      // 1. user 슬라이딩 윈도우 5min
      const stamps = userSnap.exists ? (userSnap.data().t || []) : [];
      const fresh = stamps.filter((t) => now - t < RATE_USER_WINDOW_MS);
      if (fresh.length >= RATE_USER_MAX) {
        const oldest = Math.min(...fresh);
        const retry = Math.ceil((RATE_USER_WINDOW_MS - (now - oldest)) / 1000);
        return { allowed: false, code: 'RATE_LIMIT_USER', retryAfter: retry };
      }

      // 2. 게스트 세션 무료 문답 (KST 일 GUEST_FREE_QUESTIONS 건) — IP 캡보다 먼저(손님에게 로그인 안내가 맞는 응답).
      const guestSessionCount = guestSessionSnap && guestSessionSnap.exists ? (guestSessionSnap.data().c || 0) : 0;
      if (guestSessionRef && guestSessionCount >= GUEST_FREE_QUESTIONS) {
        return { allowed: false, code: 'GUEST_FREE_LIMIT', retryAfter: 3600 };
      }

      // 3. daily cap (KST 기준). 로그인=uid 키 50건(PR #448), 게스트=IP 키 15건.
      const dailyCount = dailySnap.exists ? (dailySnap.data().c || 0) : 0;
      if (dailyCount >= dailyMax) {
        return { allowed: false, code: isGuest ? 'RATE_LIMIT_GUEST_DAILY' : 'RATE_LIMIT_USER_DAILY', retryAfter: 3600 };
      }

      // 모든 캡 통과 — 이 트랜잭션 안에서 atomic 하게 증가시키고 커밋.
      // 동시 요청은 트랜잭션 충돌 시 Firestore 가 재시도하므로 이중 통과 불가.
      fresh.push(now);
      tx.set(userRef, { t: fresh, updatedAt: now }, { merge: true });
      tx.set(dailyRef, { c: dailyCount + 1, lastUpdated: now }, { merge: true });
      if (guestSessionRef) tx.set(guestSessionRef, { c: guestSessionCount + 1, lastUpdated: now }, { merge: true });

      return { allowed: true };
    });
  } catch (e) {
    // 트랜잭션 실패 → fail-OPEN (ip-rate-limit.js 와 동일 정책: abuse 방어가
    // Firestore 장애 때 정상 사용자를 막으면 안 됨). 다음 호출에서 다시 측정.
    console.warn('[chat] rate-limit tx failed (allowing):', e.message);
    return { allowed: true };
  }
}

/**
 * 손님 글 하나에 답하고 적고 담당자에게 알린다. 첫 화면 채팅과 예약 손님 메신저(booking-chat.js)가 함께 쓴다.
 * @param {{ message: string, messages: object[], language: string, apiKey: string, chatSession: { sessionId: string, uid: string|null, ownerFields: object },
 *   staffAnswering?: boolean, askPerson?: boolean }} turn staffAnswering = 사람이 맡은 대화, askPerson = "사람과 이야기하기"를 누름
 * @returns {Promise<{ reply: string, escalated: boolean, saved: boolean, staffAnswering: boolean }>} reply 가 '' 이면 AI 는 쉬고 담당자가 답한다
 */
/** 급한 글을 담당자에게 넘겼고 담당자가 아직 답하지 않았는가. 못 읽으면 그렇다고 본다: 그때는 AI 가 앞 대화를 보고 답한다. */
async function hasOpenTrouble(sessionId) {
  try {
    const talk = counterDb && (await counterDb.collection('chat_sessions').doc(sessionId).get()).data();
    return (talk?.staffUrgentAtMs || 0) > (talk?.staffReplyAtMs || 0);
  } catch { return true; }
}

export async function answerTurn({ message, messages = [], language, apiKey, chatSession, staffAnswering = false, askPerson = false, beforeTrip = false }) {
  const { sessionId, uid } = chatSession;
  // 2026-12-23 운영자 "하나로 합쳐야 돼": 챗봇도 응대 매뉴얼로만 답한다. AI 는 매뉴얼 번호만 고르고,
  //   손님에게 갈 글은 support-chat.js 가 매뉴얼 문장 그대로 만든다. 답이 없으면 담당자에게 넘긴다.
  //   손님 안내 사실을 이 파일에 적지 않는다(tests/unit/chat-reads-manual-20261223.test.ts 가 잠금).
  const earlier = (Array.isArray(messages) ? messages : []).slice(-8).filter(m => m && m.role === 'user').map(m => m.text);
  // What the message itself says about a guest who waits or is in trouble. It counts also when the AI fails.
  const signs = { onTheSpot: waitsForTheDriver(message), maybeWaiting: mayWaitForTheDriver(message), maybeUrgent: inTrouble(message) };
  let answer;
  // 차례: 정해 둔 답(support-faq.js) > AI > 담당자 (운영자 2026-12-29). 사람이 답하는 중이거나 급한 일이 아직 열려 있으면 정해 둔 답도 끼어들지 않는다.
  const fixed = staffAnswering || askPerson ? null : faqAnswer({ text: message, earlier, signs, beforeTrip });
  const isFixed = Boolean(fixed) && !await hasOpenTrouble(sessionId);
  // 사람이 답하고 있으면 AI 는 끼어들지 않는다. 다쳤거나 기사가 안 온 글에만 119·112 안내를 바로 준다. 손님이 사람을 부르면 AI 를 부르지 않고 바로 넘긴다.
  const silent = staffAnswering && !askPerson && !soundsHurt(message) && !Object.values(signs).some(Boolean);
  // 담당자의 답에 "고마워요"만 온 글은 답을 기다리는 글이 아니다.
  const thanksOnly = /^(?:ok(?:ay)?|great|perfect|got it|thanks?(?: you)?(?: (?:so|very) much| a lot)?|네|넵|감사합니다|고맙습니다|고마워요|(?:どうも)?ありがとう(?:ございます|ございました)?|了解(?:です|しました)?|谢谢(?:你|您)?|謝謝|好的)[\s!.~。！]*$/iu.test(message.trim());
  if (silent) answer = { reply: '', escalate: true, note: '', korean: '', language };
  else if (askPerson) answer = { ...chatFailureReply(language, '', [], true), urgent: false, note: '손님이 사람과 이야기하기를 눌렀음' };
  else if (staffAnswering) answer = { ...chatFailureReply(language, message, earlier, true, signs), note: '급한 글일 수 있음. 담당자가 맡은 대화라 AI 는 119·112 안내만 했음' };
  else if (isFixed) answer = fixed;
  else try {
    const entries = loadChatEntries();
    // noThinking: Claude 는 속생각도 200토큰에서 쓴다. 속생각이 길어지면 고른 번호가 잘려 그 글이 담당자에게 넘어간다(2026-12-27 운영 실측: 같은 질문이 out=30 이다가 out=200).
    const model = createLlmModel({
      model: 'gemini-2.5-flash',
      systemInstruction: buildChatInstruction(entries),
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 200,
        thinkingConfig: { thinkingBudget: 0 },
      },
    }, { role: 'chat', stage: 'chat', apiKey, noThinking: true });
    const result = await model.generateContent(buildChatInput(message, messages));
    // 사용량 실측 기록(비용 가시화 2026-07-09) — fire-and-forget, 실패해도 채팅 흐름 영향 0.
    import('./_shared/apiUsageRecorder.js').then((m) => m.recordUsageFromResponse('chat', model.modelId, result.response)).catch(() => {});
    answer = composeChatReply({ raw: finishedModelText(result), entries, customerText: message, earlier, ...signs, brief: true });
    // 매뉴얼에 답이 없을 때만, 태윤 님이 가르친 답 가운데 맞는 것이 있는지 본다(learned-answers.js). 스위치가 꺼져 있으면 그대로다.
    if (answer.gap) answer = await withLearned(answer, { db: counterDb, question: message, earlier, names: [chatSession.ownerFields?.trip?.name], createModel: (config, context) => createLlmModel(config, { ...context, apiKey }),
      recordUsage: (used, reply) => { import('./_shared/apiUsageRecorder.js').then((m) => m.recordUsageFromResponse('chat', used.modelId, reply.response)).catch(() => {}); } });
  } catch (err) {
    console.error('[chat] AI error:', err.message);
    await captureError(err, { route: '/api/chat', userId: uid, language });
    answer = chatFailureReply(language, message, earlier, true, signs);
  }
  if (isBookingChat(sessionId)) {
    // 메신저는 답하는 시간이 다르다. 전달하지 못했을 때의 글과 담당자가 보는 한국어도 손님이 본 글과 같게 한다.
    const manual = loadChatEntries();
    for (const key of ['reply', 'korean', 'undelivered', 'undeliveredKorean']) {
      if (answer[key]) answer[key] = withMessengerHours(answer[key], manual);
      if (answer.fallback?.[key]) answer.fallback[key] = withMessengerHours(answer.fallback[key], manual);
    }
  }
  let { escalate } = answer;
  let customerReply = answer.reply;
  let delivered = false; // 담당자가 받았고, 담당자의 답장이 이 손님에게 돌아올 길도 저장됐는가

  // 1. Firestore에 고객 메시지 저장 (양방향 채팅 이력). AI 메시지는 전달 결과를 안 뒤 아래 3에서 저장한다.
  let messageId = '';
  try {
    messageId = await saveChatMessage({ sessionId, from: 'customer', text: message, ownerFields: chatSession.ownerFields, returnId: Boolean(answer.picked),
      // AI 가 쉬는 동안의 글은 그 글 자체가 담당자를 기다린다(답 늦음 알림이 이 표시를 본다).
      ...(silent && !thanksOnly ? { staffNeeded: true } : {}),
      ...(answer.gap ? { gap: { entries: answer.entries } } : {}) });
  } catch (err) {
    console.warn('[chat] saveChatMessage failed (continuing):', err.message);
  }

  // 2. Telegram inquiry 채널로 발송 + message_id 매핑 저장
  //    escalate=true면 🚨 헤더 + 우선순위 강조. 담당자가 reply하면 고객에 전달됨
  //
  //    번역(PR-Q): 고객 메시지가 한국어가 아니면 Gemini로 한글 번역 추가.
  //    AI답변도 한국어가 아니면 운영자 가독성 위해 한글로 함께 표시.
  //    inquiry_messages 매핑에 detected language 저장 → 운영자 reply 시 그 언어로 자동 번역.
  let customerKo = null;
  let detectedLang = answer.language || language;
  let customerTranslationFailed = false;
  const notifyAnswer = async () => {
    try {
      const kst = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
      // 고객 메시지 번역 (Korean target).
      // 정해 둔 답이고 담당자가 볼 일이 없으면 번역도 부르지 않는다: 알림에는 번역 대신 "문의 종류"를 적는다.
      // 담당자가 볼 문의(단체 견적, 음식, 환불, 픽업 장소, 보험)는 인원 같은 말이 빠지지 않게 손님 글을 그대로 번역한다.
      if (!customerKo && !customerTranslationFailed && (!isFixed || (escalate && detectedLang !== 'ko'))) try {
        const det = await detectAndTranslate(message, 'ko');
        if (!isFixed) detectedLang = det.sourceLang || detectedLang;
        if (!det.isOriginal) {
          customerKo = det.translation;
          if (customerKo === null) customerTranslationFailed = true;
        }
      } catch (e) {
        console.warn('[chat] customer translate failed:', e.message);
        customerTranslationFailed = true;
      }

      // AI 답변(고객 노출용)도 한글이 아니면 운영자용 한글 추가 — 같은 매뉴얼 항목의 한국어 문장이라 번역을 부르지 않는다.
      const aiKo = answer.language === 'ko' ? null : answer.korean;

      const telegramMsg = buildChatTelegramMessage({
        escalate: escalate && !silent,
        staffAnswering: silent,
        fixed: isFixed,
        kind: isFixed && answer.language !== 'ko' ? answer.asks : '',
        sessionId,
        detectedLang,
        customerMessage: message,
        customerTranslation: customerKo,
        customerTranslationFailed,
        customerReply: answer.picked ? '[전송 전 확인 중] ' + customerReply : customerReply,
        internalReply: [answer.note, aiKo].filter(Boolean).join('\n'),
        aiTranslation: aiKo,
        kst,
      });
      const result = await notify('inquiry', telegramMsg);
      if (result.ok && result.messageId) {
        // 운영자 reply 시 detectedLang으로 번역 → 정확한 언어 매핑이 중요.
        delivered = await recordInquiryMessage({ telegramMessageId: result.messageId, sessionId, language: detectedLang });
      }
    } catch (err) {
      console.warn('[chat] Telegram failed (continuing):', err.message);
    }
  };
  await notifyAnswer();

  if (answer.picked) {
    const { picked, fallback } = answer;
    try {
      const sent = messageId && await saveChatMessage({ sessionId, from: 'ai', text: customerReply, ownerFields: chatSession.ownerFields,
        acceptLearned: (db, tx) => stillLearned(db, tx, picked, Date.now()) });
      if (sent) return { reply: customerReply, escalated: false, saved: true, staffAnswering };
    } catch { /* 확인할 수 없으면 원래 담당자 안내를 쓴다. */ }
    answer = fallback;
    escalate = answer.escalate;
    customerReply = answer.reply;
    delivered = false;
    if (messageId) try {
      await counterDb.collection('manual_gaps').doc(messageId).set({ schemaVersion: 1, sessionId, entries: answer.entries, createdAtMs: Date.now() });
    } catch { /* 목록을 쓰지 못해도 담당자에게 알린다. */ }
    await notifyAnswer();
  }

  // 못 답한 질문 목록은 한국어를 먼저 보인다(운영자 2026-12-25). 위에서 한 번역을 그 글 옆에 둔다.
  if (answer.gap && messageId && customerKo) {
    try { await saveChatMessageKorean({ sessionId, messageId, textKo: customerKo }); } catch (err) { console.warn('[chat] Korean text not saved (continuing):', err.message); }
  }

  if (silent) return { reply: '', escalated: true, saved: Boolean(messageId), staffAnswering: true };

  // 3. 담당자가 하겠다고 말하는 답인데 전달되지 않았으면, 그 약속을 빼고 WhatsApp 연락처를 준다(Astra 2026-12-23).
  if (!delivered && answer.undelivered) {
    customerReply = answer.undelivered;
    await captureError(new Error('chat hand-over not delivered'), { route: '/api/chat', language }).catch(() => {});
  }
  try {
    await saveChatMessage({ sessionId, from: 'ai', text: customerReply, ownerFields: chatSession.ownerFields, staffNeeded: escalate, urgent: escalate && answer.urgent === true });
  } catch (err) {
    console.warn('[chat] saveChatMessage failed (continuing):', err.message);
  }

  return { reply: customerReply, escalated: escalate && delivered, saved: Boolean(messageId), staffAnswering };
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };

export default wrapHandler(async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(200, CORS);
    return res.end();
  }
  if (req.method !== 'POST') {
    res.writeHead(405, JSON_CORS);
    return res.end(JSON.stringify(_err('Method not allowed', 'METHOD_NOT_ALLOWED')));
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const { message, messages = [], language = 'en' } = body;
  if (!message?.trim()) {
    res.writeHead(400, JSON_CORS);
    return res.end(JSON.stringify(_err('message is required', 'MISSING_FIELDS')));
  }

  // body.userId와 body.sessionId는 권한 근거로 사용하지 않는다.
  // 로그인은 검증된 Firebase uid, 게스트는 서버 서명 HttpOnly 쿠키로 세션을 소유한다.
  // 기존 게스트 무료 문답은 유지하며 최초 요청에는 서버가 안전한 sessionId를 발급한다.
  let chatSession;
  try {
    chatSession = await resolveChatSessionForPost(req, res);
  } catch (error) {
    console.error('[chat] session resolution failed:', error.message);
    res.writeHead(503, JSON_CORS);
    return res.end(JSON.stringify(_err('Chat session unavailable', 'SESSION_UNAVAILABLE')));
  }
  if (!chatSession.ok) {
    res.writeHead(chatSession.status || 401, JSON_CORS);
    return res.end(JSON.stringify(_err(chatSession.error || 'Authentication failed', 'AUTH_INVALID')));
  }
  const sessionId = chatSession.sessionId;
  const uid = chatSession.uid;

  // Rate limit — Gemini 메시지당 ~₩0.13. abuse 방어
  // (로그인: 5/5min + 50/day per uid · 게스트: 5/5min + 15/day per IP)
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || req.socket?.remoteAddress
    || 'unknown';
  try {
    // 게스트만 세션 무료 문답 한도 — 로그인 경로는 uid 캡 그대로(sessionId 미사용).
    const rl = await checkRateLimit(uid, ip, uid ? '' : sessionId);
    if (!rl.allowed) {
      res.writeHead(429, { ...JSON_CORS, 'Retry-After': String(rl.retryAfter) });
      return res.end(JSON.stringify(_err('Too many requests. Please wait.', rl.code)));
    }
  } catch (e) {
    console.warn('[chat] rate-limit check error (allowing):', e.message);
  }

  let apiKey = '';
  try { apiKey = resolveLlmApiKey('chat'); } catch (cfgErr) { // LLM 공급자 전환: gemini 면 GEMINI_API_KEY 필수
    res.writeHead(500, JSON_CORS);
    return res.end(JSON.stringify(_err(cfgErr.message, 'CONFIG_ERROR')));
  }

  const { reply, escalated, saved, staffAnswering } = await answerTurn({ message, messages, language, apiKey, chatSession: { sessionId, uid, ownerFields: chatSession.ownerFields },
    staffAnswering: await aiRestsInSiteChat(counterDb, sessionId) });
  if (!reply && !saved) { // AI 도 답하지 않고 글도 남지 않았다: 받은 것처럼 보이지 않게 다시 보내 달라고 한다
    res.writeHead(503, JSON_CORS);
    return res.end(JSON.stringify(_err('Message not saved', 'NOT_SAVED')));
  }

  res.writeHead(200, JSON_CORS);
  res.end(JSON.stringify(_ok({ reply, sessionId, escalated, ...(staffAnswering ? { staffAnswering } : {}) })));

  // ── 비동기 카운터 (응답 후 실행) ──
  if (counterDb) {
    const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const monthKey = `${kst.getFullYear()}-${String(kst.getMonth() + 1).padStart(2, '0')}`;
    const dayKey = `${monthKey}-${String(kst.getDate()).padStart(2, '0')}`;
    const inc = FieldValue.increment(1);
    counterDb.collection('api_stats').doc(monthKey).set(
      { chatCount: inc, lastUpdated: new Date().toISOString() }, { merge: true }
    ).catch(e => console.warn('[chat] counter error:', e.message));
    counterDb.collection('api_stats').doc(monthKey)
      .collection('daily').doc(dayKey).set(
        { chatCount: inc, lastUpdated: new Date().toISOString() }, { merge: true }
      ).catch(e => console.warn('[chat] daily counter error:', e.message));
  }
});
