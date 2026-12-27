/**
 * Vercel API Route: Driver Telegram Bot Webhook
 * POST /api/telegram-webhook-driver
 *
 * 기사용 텔레그램 봇이 받는 모든 메시지/콜백의 진입점.
 *
 * 명령:
 *   /start /help /id — 기본
 *
 * 콜백 (인라인 키보드 버튼):
 *   accept:<orderID>  — 배차 수락 → bookings + dispatch_messages 갱신
 *   reject:<orderID>  — 배차 거절 → 메시지 PII 제거 + 로그
 *
 * ENV:
 *   TELEGRAM_DRIVER_BOT_TOKEN
 *   TELEGRAM_WEBHOOK_SECRET
 */
import { callBot, sendBotMessage, verifyWebhookSecret, refreshWebhookRegistration, parseUpdate } from './_shared/telegram-bot.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { sweepExpiredDispatches } from './_shared/dispatch-sweep.js';
import { dispatchRefusal, DISPATCH_REFUSAL_TEXT, DISPATCH_RETRY } from './_shared/dispatch-eligibility.js';
import { notify } from './_shared/notify.js';
import { escapeTelegram as esc } from './_shared/escape.js';
import { acceptedBookingLines, DISPATCH_RETENTION_NOTICE, stopNoteMessages } from './_shared/dispatch-helpers.js';
import { bookingStops } from './_shared/stop-notes.js';
import { concertVanDriverLines } from './_shared/concert-van.js';
import { guestDayBeforeNow } from './_crons/guest-day-before.js';
import { settleAlert } from './_shared/after-response.js';
import { askNextDriver, queueNextDriver } from './_shared/driver-auto-next.js';
import { keepAlive } from './_shared/after-response.js';
import { isStaleButton, recordAcceptedDelivery, wipeLater } from './_shared/dispatch-wipe.js';

export const maxDuration = 30; // 수락 뒤 손님 안내 메일이 길면 20초
export const config = { runtime: 'nodejs' };

const BOT_TAG = 'driver';

const HELP_TEXT = `<b>CocoTrip 기사용 봇</b>

<i>📖 처음이면: <code>설명</code> 입력 (역할 + 등록 절차 + 배차 흐름)</i>

이 봇은 배차 요청 수락/거절을 위해 사용됩니다.

<b>명령어 (한글)</b>
<code>시작</code> · <code>도움말</code> · <code>설명</code> · <code>아이디</code>

<b>배차 흐름</b>
1. 관리자가 배차 메시지 발송
2. [✓ 수락] / [✗ 거절] 버튼 클릭
3. 10분 무응답 시 자동 거절 + 정보 파기

<b>최초 등록</b>
1. <code>아이디</code> 입력
2. 표시되는 chat_id를 관리자(태연님)에게 전달
3. 등록 완료 후 배차 메시지 수신 가능`;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'POST only' });
    return;
  }

  const botToken = process.env.TELEGRAM_DRIVER_BOT_TOKEN;
  if (!botToken) {
    console.error(`[${BOT_TAG}-webhook] TELEGRAM_DRIVER_BOT_TOKEN not configured`);
    res.status(500).json({ ok: false, error: 'bot not configured' });
    return;
  }

  if (!verifyWebhookSecret(req, botToken)) {
    console.warn(`[${BOT_TAG}-webhook] invalid secret token`);
    await refreshWebhookRegistration(botToken, '/api/telegram-webhook-driver');
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const parsed = parseUpdate(body || {});

  if (!parsed || !parsed.chatId) {
    res.status(200).json({ ok: true });
    return;
  }

  console.log(`[${BOT_TAG}-webhook] chat:`, parsed.chatId, '| cmd:', parsed.command, '| cb:', parsed.callbackData);

  // Lazy expiry sweep — 콜백 처리 전에 만료된 메시지 정리
  // (Vercel Hobby cron 1일 1회 제약 회피)
  try {
    await sweepExpiredDispatches({
      driverBotToken: botToken,
      adminBotToken: process.env.TELEGRAM_BOT_TOKEN,
      adminChatId: process.env.TELEGRAM_CHAT_ID,
    });
  } catch (err) {
    console.warn(`[${BOT_TAG}-webhook] sweep 실패 (무시):`, err.message);
  }

  try {
    if (parsed.isCallback) {
      await handleCallback(botToken, parsed);
    } else {
      await routeCommand(botToken, parsed);
    }
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error(`[${BOT_TAG}-webhook] handler error:`, err);
    res.status(200).json({ ok: false, error: err.message });
  }
}

// 한글 텍스트 → 슬래시 명령 매핑 (기사봇 — 한국 기사 다수)
const DRIVER_KOREAN_ALIASES = [
  { re: /^(시작|스타트)$/, cmd: '/start' },
  { re: /^(도움|도움말|헬프|명령|명령어|사용법)$/, cmd: '/help' },
  { re: /^(설명|가이드|매뉴얼|운영가이드|운영 가이드|역할)$/, cmd: '/explain' },
  { re: /^(내아이디|아이디|내 아이디|내id|내ID)$/, cmd: '/id' },
];

// 기사봇 역할 설명 — 운영 가이드 다시 보려면 /설명
const DRIVER_EXPLAIN_TEXT = `<b>📖 Driver_Chat 봇 가이드</b>

<b>1. 이 봇의 역할</b>
🚗 CocoTrip 기사 전용 봇입니다.
배차 요청을 [✓ 수락] / [✗ 거절] 버튼으로 응답하는 곳.

<b>2. 등록 절차 (최초 1회)</b>
1) 이 봇에서 <code>아이디</code> 입력
2) 봇이 내 chat_id를 알려줌 (예: 1234567890)
3) 그 chat_id를 관리자(태연님)에게 카톡/문자로 전달
4) 관리자가 등록하면 배차 메시지 받기 시작

<b>3. 배차 받기 흐름</b>
1) 관리자가 배차 발송 → 이 봇에 메시지 도착
2) [✓ 수락] / [✗ 거절] 버튼 클릭
3) <b>10분 무응답 시 자동 거절</b> + 정보 자동 삭제
4) 수락 시 → 관리자에게 즉시 알림, 본인 일정 확정

<b>4. 자주 쓰는 명령</b>
<code>시작</code> · <code>도움말</code> · <code>아이디</code> · <code>설명</code> (이 가이드)

<b>5. 일반 문의는 어디로?</b>
이 봇은 배차 응답 전용입니다.
일반 문의·일정 조정은 카톡/전화로 관리자에게 직접 연락하세요.`;

function resolveDriverAlias(p) {
  if (p.command) return p;
  if (!p.text) return p;
  const trimmed = p.text.trim();
  for (const { re, cmd } of DRIVER_KOREAN_ALIASES) {
    if (re.test(trimmed)) {
      return { ...p, command: cmd, args: [] };
    }
  }
  return p;
}

async function routeCommand(botToken, p) {
  // 한글 별칭 변환
  p = resolveDriverAlias(p);

  switch (p.command) {
    case '/start':
      await sendBotMessage(botToken, p.chatId,
        `안녕하세요, CocoTrip 기사용 봇입니다.\n` +
        `<b>아이디</b> 입력 → 본인 chat_id 확인 후\n` +
        `관리자(태연님)에게 등록을 요청해 주세요.\n\n` +
        `사용법: <b>도움말</b> 입력`);
      break;

    case '/help':
      await sendBotMessage(botToken, p.chatId, HELP_TEXT);
      break;

    case '/explain':
      await sendBotMessage(botToken, p.chatId, DRIVER_EXPLAIN_TEXT);
      break;

    case '/id':
      await sendBotMessage(botToken, p.chatId,
        `<b>내 chat_id</b>\n<code>${p.chatId}</code>\n\n` +
        `이 ID를 관리자(태연님)에게 전달해 주세요.`);
      break;

    default:
      if (p.text) {
        await sendBotMessage(botToken, p.chatId,
          `명령어를 사용해 주세요. <code>도움말</code> 입력`);
      }
  }
}

/**
 * 인라인 키보드 콜백 처리.
 * callback_data 형식: "accept:CT-20260502-123" 또는 "reject:CT-20260502-123"
 */
export async function handleCallback(botToken, p) {
  const [action, orderID] = (p.callbackData || '').split(':');
  if (!action || !orderID) {
    await callBot(botToken, 'answerCallbackQuery', {
      callback_query_id: p.callbackId,
      text: '잘못된 콜백',
    });
    return;
  }

  const db = initAdminDb('telegram-driver');
  if (!db) {
    await callBot(botToken, 'answerCallbackQuery', {
      callback_query_id: p.callbackId,
      text: 'DB 오류 — 잠시 후 재시도',
    });
    return;
  }

  const msgKey = `${orderID}_${p.chatId}`;
  const dispatchRef = db.collection('dispatch_messages').doc(msgKey);
  const dispatchSnap = await dispatchRef.get();

  if (!dispatchSnap.exists) {
    await callBot(botToken, 'answerCallbackQuery', {
      callback_query_id: p.callbackId,
      text: '만료된 배차 요청입니다',
    });
    return;
  }

  const dispatch = dispatchSnap.data();

  // 같은 기사에게 다시 보냈는데 옛 글의 단추를 눌렀다 — 새 요청으로 받지 않는다.
  if (isStaleButton(dispatch, p.messageId)) {
    await toast(botToken, p, STALE_BUTTON, true);
    return;
  }

  // 이미 응답한 메시지면 재처리 방지 (Telegram이 같은 콜백을 재전송하는 케이스)
  if (dispatch.status !== 'sent') {
    const said = dispatch.status === 'accepted' && action === 'accept'
      ? await resendAcceptedText(botToken, p, db, dispatchRef, dispatch, orderID)
      : { accepted: '이미 수락됨', rejected: '이미 거절됨' }[dispatch.status] || DISPATCH_REFUSAL_TEXT.EXPIRED;
    await toast(botToken, p, said, said === NOT_DELIVERED);
    return;
  }

  if (action === 'accept') {
    await handleAccept(botToken, p, dispatchRef, dispatch, orderID);
  } else if (action === 'reject') {
    await handleReject(botToken, p, dispatchRef, dispatch, orderID);
  } else {
    await callBot(botToken, 'answerCallbackQuery', {
      callback_query_id: p.callbackId,
      text: '알 수 없는 액션',
    });
  }
}

// export: 동시성 회귀 테스트(dispatch-accept-race)에서 직접 구동.
export async function handleAccept(botToken, p, dispatchRef, dispatch, orderID) {
  const db = initAdminDb('telegram-driver');
  const bookingRef = db.collection('bookings').doc(orderID);

  // 🔴 경합 fix: accept claim 을 runTransaction 으로 원자화 (이전엔 status 확인~쓰기가
  //   비원자 read-then-write). 같은 dispatch 에 콜백 2건 동시 진입(Telegram 재전송 / 기사
  //   더블탭) 또는 broadcast 시 서로 다른 두 기사가 거의 동시에 수락하면, 이전 가드는 둘 다
  //   통과 → bookings.dispatchedDriverId last-write-wins = 한 예약에 기사 2명 배정.
  //   트랜잭션으로 단 1명만 'sent'→'accepted' 통과 (first-to-accept wins 보장).
  let details = []; // 수락한 기사만 보는 날짜·장소·연락처 — 수락 전 글에는 연락처와 정확한 주소가 없다
  let refusal = ''; // 수락할 수 없는 까닭(취소·환불·만료·예약 없음)
  let van = []; // 공연 전용 밴: 수락한 뒤에도 공연장·탑승 안내가 기사 글에 남아야 한다
  let booking = null; // 가는 곳 안내를 만들 예약 값
  try {
    await db.runTransaction(async (tx) => {
      const freshDispatch = await tx.get(dispatchRef);
      if (!freshDispatch.exists || freshDispatch.data().status !== 'sent') {
        throw new Error('ALREADY_TAKEN');
      }
      if (isStaleButton(freshDispatch.data(), p.messageId)) throw new Error('STALE_BUTTON');
      // broadcast first-to-accept: 같은 예약을 다른 dispatch 행이 이미 수락했으면 차단.
      const bookingSnap = await tx.get(bookingRef);
      if (bookingSnap.exists && bookingSnap.data().dispatchStatus === 'accepted') {
        // 이미 이 기사의 운행인데 다시 보낸 요청을 눌렀다 — "다른 기사"라고 하면 배차를 잃은 줄 안다.
        throw new Error(Number(bookingSnap.data().dispatchedDriverId) === Number(p.chatId) ? 'ALREADY_MINE' : 'ALREADY_TAKEN');
      }
      // 배차 글을 보낸 뒤에 손님이 취소·환불했거나 10분이 지났을 수 있다 → 수락하는 순간의 값으로 다시 본다(2026-12-23).
      refusal = dispatchRefusal(freshDispatch.data(), bookingSnap.exists ? bookingSnap.data() : null);
      if (refusal) {
        // 예약 저장이 늦거나 취소를 처리하는 중이면 요청을 닫지 않는다 — 다시 누르면 된다.
        if (!DISPATCH_RETRY.has(refusal)) tx.update(dispatchRef, { status: 'expired', closedReason: refusal, respondedAt: FieldValue.serverTimestamp() });
        return;
      }
      booking = bookingSnap.data();
      van = concertVanDriverLines(booking);
      details = acceptedBookingLines(booking);
      // 1. dispatch_messages 상태 갱신
      tx.update(dispatchRef, {
        status: 'accepted',
        respondedAt: FieldValue.serverTimestamp(),
      });
      // 2. bookings 에 기사 배정 확정 (2026-05-04 C2: dispatchStatus/dispatchedDriverId).
      //    문서가 없으면 위에서 막았다 — 없는 예약을 기사 이름만 든 문서로 만들지 않는다.
      tx.set(bookingRef, {
        driver: dispatch.driverName,
        driverChatId: dispatch.driverChatId,
        vehicleType: dispatch.driverVehicle || null,
        dispatchStatus: 'accepted',
        dispatchedDriverId: Number(p.chatId),
        acceptedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
  } catch (e) {
    if (e.message === 'STALE_BUTTON') {
      await toast(botToken, p, STALE_BUTTON, true);
      return;
    }
    if (e.message === 'ALREADY_MINE') {
      await toast(botToken, p, '이미 기사님이 맡은 배차입니다. 앞서 받은 안내대로 운행해 주세요.', true);
      return;
    }
    if (e.message === 'ALREADY_TAKEN') {
      await callBot(botToken, 'answerCallbackQuery', {
        callback_query_id: p.callbackId,
        text: '이미 다른 기사가 수락했습니다',
      });
      return;
    }
    throw e;
  }
  if (refusal) {
    await refuseAccept(botToken, p, dispatchRef, dispatch, orderID, refusal);
    return;
  }

  // 3. claim 성공 후에만 부수효과 (트랜잭션 밖 — 재실행 시 텔레그램 중복 발송 방지).
  //    손님 정보가 먼저다 — 단추 응답(toast)은 늦으면 텔레그램이 거절하는데, 그 오류로 연락처를 못 받으면 안 된다.
  const delivered = await sendAcceptedText(botToken, p, db, dispatchRef, dispatch, orderID, details, van);
  await toast(botToken, p, delivered ? '배차 수락 완료' : NOT_DELIVERED, !delivered);

  // 4. 어드민에게 알림 — dispatch 채널로 라우팅
  try {
    await notify('dispatch', `✓ 배차 수락\n${esc(orderID)} → ${esc(dispatch.driverName)}`
      + (delivered ? '' : '\n⚠️ 손님 연락처와 장소를 기사에게 보내지 못했습니다. 기사에게 직접 알려 주세요.'));
  } catch (err) {
    console.warn('[driver-webhook] dispatch notify 실패:', err.message);
  }

  // 5. 가는 곳마다 주차·내려 줄 곳·쉬는 날. 덤이라 수락 알림까지 다 나간 뒤에, 정해진 시간만 쓴다.
  if (!(await withTimeout(NOTES_BUDGET_MS, sendStopNotes(botToken, p, db, dispatchRef, orderID, booking), false))) {
    try {
      await notify('dispatch', `⚠️ 가는 곳 안내(주차·내려 줄 곳)를 기사에게 다 보냈는지 모르겠어요. 직접 확인해 주세요.\n${esc(orderID)} → ${esc(dispatch.driverName)}`);
    } catch (err) {
      console.warn('[driver-webhook] 안내 실패 알림 실패:', err.message);
    }
  }

  // 6. 떠나기 직전에 정해졌거나 바뀐 기사님을 손님께 바로 알린다(꺼져 있으면 스위치만 읽고 끝).
  await settleAlert(guestDayBeforeNow({ db, id: orderID }));
}
const NOTES_BUDGET_MS = 3000;
const NEXT_BUDGET_MS = 5000;
/** ms 안에 안 끝나면 late. 덤을 기다리느라 봇 응답이 늦지 않게. */
function withTimeout(ms, promise, late) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(late), ms); })]).finally(() => clearTimeout(timer));
}

/** 가는 곳마다 알아 둘 것을 따로 보낸다. 손님이 고른 곳이 적히므로 배차를 풀 때 함께 지워지게 글 번호를 남긴다. 들르는 곳을 모르면 보낼 것이 없다. @returns {Promise<boolean>} 빠진 것이 없는가 */
async function sendStopNotes(botToken, p, db, dispatchRef, orderID, booking) {
  try {
    for (const text of stopNoteMessages(bookingStops(booking), orderID, booking && booking.tourDate)) {
      const sent = await callBot(botToken, 'sendMessage', { chat_id: p.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
      await recordAcceptedDelivery(db, dispatchRef, sent?.result?.message_id).catch((err) => console.error('[driver-webhook] 보낸 안내 기록 실패:', err.message));
    }
    return true;
  } catch (err) {
    console.warn('[driver-webhook] 가는 곳 안내 발송 실패:', err.message);
    return false;
  }
}

/** 단추를 누른 기사에게 뜨는 짧은 글. 실패해도 뒤의 일을 막지 않는다. */
async function toast(botToken, p, text, showAlert = false) {
  try {
    await callBot(botToken, 'answerCallbackQuery', { callback_query_id: p.callbackId, text, ...(showAlert ? { show_alert: true } : {}) });
  } catch (err) {
    console.warn('[driver-webhook] answerCallbackQuery 실패 (무시):', err.message);
  }
}

const STALE_BUTTON = '지난 배차 요청입니다. 새로 온 글에서 눌러 주세요.';
const NOT_DELIVERED = '수락되었지만 손님 정보를 보내지 못했습니다. 운영자에게 연락해 주세요.';

/** 수락한 기사 한 명에게 가는 날짜·장소·연락처. 배차 요청 글을 이 글로 바꾸고, 못 바꾸면 새 글로 보낸다. @returns {Promise<boolean>} 글이 기사에게 갔는가 */
async function sendAcceptedText(botToken, p, db, dispatchRef, dispatch, orderID, details, van) {
  // 배차를 풀 때 이 글들을 찾아 지워야 한다. 기록이 실패해도 기사는 이미 글을 받았으니 수락은 그대로 둔다.
  const delivered = async (messageId) => {
    await recordAcceptedDelivery(db, dispatchRef, messageId).catch((err) => console.error('[driver-webhook] 보낸 글 기록 실패:', err.message));
    return true;
  };
  const acceptedText =
    `<b>✓ 배차 수락 완료</b>\n` +
    `예약번호: <code>${esc(orderID)}</code>\n` +
    `상태: 운행 예정\n\n` +
    (details.length ? `${esc(details.join('\n'))}\n\n` : '손님 정보와 연락처는 운영자에게 확인해 주세요.\n\n') +
    `${van.length ? esc(van.join('\n')) : '당일 정시에 픽업 장소에서 대기해 주세요.'}\n${DISPATCH_RETENTION_NOTICE}`;
  if (dispatch.telegramMessageId) {
    try {
      await callBot(botToken, 'editMessageText', {
        chat_id: p.chatId,
        message_id: dispatch.telegramMessageId,
        text: acceptedText,
        parse_mode: 'HTML',
      });
      return delivered(dispatch.telegramMessageId);
    } catch (err) {
      if (/not modified/i.test(err.message)) return delivered(dispatch.telegramMessageId); // 이미 이 글이 떠 있다(텔레그램이 같은 누름을 다시 보낸 때)
      console.warn('[driver-webhook] editMessageText 실패 → 새 글로 보냄:', err.message);
    }
  }
  // 글을 못 바꿨으면 새 글로 — 연락처가 이 글에만 있어 그냥 넘기면 기사가 손님을 찾을 수 없다.
  try {
    const sent = await callBot(botToken, 'sendMessage', { chat_id: p.chatId, text: acceptedText, parse_mode: 'HTML' });
    return delivered(sent?.result?.message_id);
  } catch (err) {
    console.warn('[driver-webhook] 수락 글 발송 실패:', err.message);
    return false;
  }
}

/** 이미 수락한 기사가 다시 눌렀다 = 수락 글을 못 받아 단추가 남아 있다. 아직 이 기사의 운행이면 다시 보낸다. @returns {Promise<string>} 기사에게 띄울 글 */
async function resendAcceptedText(botToken, p, db, dispatchRef, dispatch, orderID) {
  const snap = await db.collection('bookings').doc(orderID).get();
  const booking = snap.exists ? snap.data() : null;
  if (!booking || booking.dispatchStatus !== 'accepted' || Number(booking.dispatchedDriverId) !== Number(p.chatId)) return '지금은 이 예약의 담당 기사가 아닙니다. 운영자에게 확인해 주세요.';
  const stopped = dispatchRefusal(null, booking);
  if (stopped) return DISPATCH_REFUSAL_TEXT[stopped];
  const delivered = await sendAcceptedText(botToken, p, db, dispatchRef, dispatch, orderID, acceptedBookingLines(booking), concertVanDriverLines(booking));
  return delivered ? '이미 수락됨' : NOT_DELIVERED;
}

/** 수락할 수 없는 배차: 까닭을 알리고, 닫힌 요청이면 글에서 예약 정보와 단추를 지운다. 운영자에게도 알린다(만료는 재배차가 필요하다). */
async function refuseAccept(botToken, p, dispatchRef, dispatch, orderID, refusal) {
  await toast(botToken, p, DISPATCH_REFUSAL_TEXT[refusal], true);
  if (DISPATCH_RETRY.has(refusal)) return;
  if (dispatch.telegramMessageId) {
    try {
      await callBot(botToken, 'editMessageText', {
        chat_id: p.chatId,
        message_id: dispatch.telegramMessageId,
        text: `<b>${DISPATCH_REFUSAL_TEXT[refusal]}</b>\n예약번호: <code>${esc(orderID)}</code>\n\n운행하지 않습니다. 고객 정보는 파기되었습니다.`,
        parse_mode: 'HTML',
      });
    } catch (err) {
      console.warn('[driver-webhook] editMessageText 실패 → 다음 점검에서 지움:', err.message);
      await wipeLater(initAdminDb('telegram-driver'), dispatchRef, dispatch.telegramMessageId).catch((e) => console.error('[driver-webhook] 지울 글 기록 실패:', e.message));
    }
  }
  try {
    if (refusal === 'EXPIRED') {
      await notify('dispatch', `⏰ 배차 만료\n${esc(orderID)} ← ${esc(dispatch.driverName)}\n10분이 지난 뒤 수락을 눌러 받지 않았습니다. 재배차 필요.`, { ownerAlert: 'driver_unassigned' });
    } else {
      await notify('dispatch', `🚫 배차 취소\n${esc(orderID)} ← ${esc(dispatch.driverName)}\n취소·환불된 예약이라 수락을 받지 않았습니다. 운행하는 예약이면 확인해 주세요.`);
    }
  } catch (err) {
    console.warn('[driver-webhook] dispatch notify 실패:', err.message);
  }
}

// export: 경합 회귀 테스트(dispatch-accept-race)에서 직접 구동.
export async function handleReject(botToken, p, dispatchRef, dispatch, orderID) {
  const db = initAdminDb('telegram-driver');

  // 1. dispatch_messages 상태 갱신 — 지금 요청의 글에서 누른 것만. 그 사이 만료·재배차로 닫혔으면 덮지 않는다.
  const refused = db && await db.runTransaction(async (tx) => {
    const fresh = await tx.get(dispatchRef);
    if (!fresh.exists || fresh.data().status !== 'sent') return DISPATCH_REFUSAL_TEXT.EXPIRED;
    if (isStaleButton(fresh.data(), p.messageId)) return STALE_BUTTON;
    tx.update(dispatchRef, { status: 'rejected', respondedAt: FieldValue.serverTimestamp() });
    return '';
  });
  if (refused) {
    await toast(botToken, p, refused, true);
    return;
  }

  // 1.5 bookings.dispatchStatus 갱신 — 단, 다른 기사가 이미 수락한 경우는 건너뜀
  // (broadcast 시 first-to-accept wins 정책 — accepted 가 reject 로 덮어씌워지면 안 됨)
  if (db) {
    try {
      const bookingRef = db.collection('bookings').doc(orderID);
      // 🔴 경합 fix: read-then-write 를 runTransaction 으로 원자화. broadcast 시 한 기사
      //   reject 와 다른 기사 accept 가 동시면, 비원자 가드(get→검사→update)는 reject 가
      //   accepted 를 덮어쓸 미세 창이 있었다. 트랜잭션 내 재확인으로 accepted 는 절대 덮지
      //   않는다(#916 accept 원자화와 동일 패턴 — first-to-accept wins 보장).
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists) return;
        if (snap.data().dispatchStatus === 'accepted') return; // 이미 수락 — 덮지 않음
        tx.update(bookingRef, {
          dispatchStatus: 'rejected',
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
    } catch (err) {
      console.warn('[driver-webhook] bookings dispatchStatus 갱신 실패 (무시):', err.message);
    }
  }

  // 2. 콜백 응답
  await toast(botToken, p, '거절 처리됨'); // 응답이 늦어 텔레그램이 거절해도 글 지우기와 운영자 알림은 이어 간다

  // 3. 메시지 편집 — PII (예약 정보) 제거, 거절 사실만 남김
  if (dispatch.telegramMessageId) {
    try {
      await callBot(botToken, 'editMessageText', {
        chat_id: p.chatId,
        message_id: dispatch.telegramMessageId,
        text: `<b>✗ 배차 거절</b>\n예약번호: <code>${esc(orderID)}</code>\n\n고객 정보는 파기되었습니다.`,
        parse_mode: 'HTML',
      });
    } catch (err) {
      console.warn('[driver-webhook] editMessageText 실패 → 다음 점검에서 지움:', err.message);
      await wipeLater(initAdminDb('telegram-driver'), dispatchRef, dispatch.telegramMessageId).catch((e) => console.error('[driver-webhook] 지울 글 기록 실패:', e.message));
    }
  }

  // 3.5 순서를 정해 둔 다음 기사님께 바로 묻는다(driver_auto_next_enabled). 맡았으면 아래 "수동 재배차" 알림은 보내지 않는다. 못 끝내면 5분 점검이 잇는다.
  if (await queueNextDriver({ db, orderID, driverChatId: p.chatId, driverName: dispatch.driverName, why: 'rejected' })) {
    await withTimeout(NEXT_BUDGET_MS, keepAlive(askNextDriver({ db, orderID })), null);
    return;
  }

  // 4. 어드민에게 fallback 알림 — admin 봇 + dispatch 채널 둘 다 시도
  // (task C2: "send fallback alert to admin bot" — 거절은 수동 재배차 액션이 필요해
  // 어드민이 즉시 인지해야 함)
  const adminAlertText =
    `⚠️ <b>기사 거절 — 수동 재배차 필요</b>\n` +
    `예약번호: <code>${esc(orderID)}</code>\n` +
    `거절 기사: ${esc(dispatch.driverName || '-')}\n\n` +
    `<code>기사</code> 로 다른 기사 확인 후\n` +
    `<code>배차 ${esc(orderID)} &lt;driverChatId&gt;</code> 실행`;

  // admin 봇 직접 발송 (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID)
  try {
    const adminBotToken = process.env.TELEGRAM_BOT_TOKEN;
    const adminChatId = process.env.TELEGRAM_CHAT_ID;
    if (adminBotToken && adminChatId) {
      const { sendBotMessage } = await import('./_shared/telegram-bot.js');
      await sendBotMessage(adminBotToken, adminChatId, adminAlertText);
    }
  } catch (err) {
    console.warn('[driver-webhook] admin bot 직접 알림 실패:', err.message);
  }

  // dispatch 채널 보조 (다른 봇/채팅으로 분리한 경우)
  try {
    await notify('dispatch', `✗ 배차 거절\n${esc(orderID)} ← ${esc(dispatch.driverName)}\n다른 기사에게 재배차 필요`);
  } catch (err) {
    console.warn('[driver-webhook] dispatch notify 실패:', err.message);
  }
}
