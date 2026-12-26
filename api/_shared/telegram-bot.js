import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isPreviewSuppressed, operatorSuppressedReceipt } from './preview-notification-policy.js';
/**
 * CocoTripKR — Telegram Bot 공통 헬퍼 (멀티 봇 지원)
 *
 * 기존 api/_telegram.js 는 단일 outbound 알림 (TELEGRAM_BOT_TOKEN/CHAT_ID 고정).
 * 본 헬퍼는 webhook 기반 양방향 봇 (driver/admin) 처리에 사용.
 *
 * 사용처:
 *   - api/telegram-webhook-driver.js
 *   - api/telegram-webhook-admin.js
 */

const TELEGRAM_API = 'https://api.telegram.org';

/**
 * Telegram Bot API 호출.
 * @param {string} botToken - 각 봇의 BotFather 토큰
 * @param {string} method - sendMessage / answerCallbackQuery / editMessageText 등
 * @param {object} payload - method 별 파라미터
 */
export async function callBot(botToken, method, payload, { timeoutMs } = {}) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', method);
  if (!botToken) throw new Error('botToken required');
  const res = await fetch(`${TELEGRAM_API}/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  const data = await res.json();
  if (!data.ok) {
    console.error(`[telegram-bot] ${method} failed:`, data);
    throw Object.assign(new Error(`Telegram ${method} failed: ${data.description || 'unknown'}`), { telegramCode: Number(data.error_code) || 0 });
  }
  return data;
}

/**
 * 메시지 전송 헬퍼.
 */
export function sendBotMessage(botToken, chatId, text, options = {}) {
  return callBot(botToken, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: options.parseMode || 'HTML',
    disable_web_page_preview: true,
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
  });
}

/**
 * 웹훅 비밀값 — TELEGRAM_WEBHOOK_SECRET 이 있으면 그 값, 없으면 봇 토큰에서 계산한다.
 * 봇 토큰은 텔레그램과 서버만 알기 때문에 따로 넣을 설정값이 없어도 봇마다 다른 값이 나온다.
 * 형식은 텔레그램 secret_token 규칙(A-Z a-z 0-9 _ -, 256자 이하)에 맞는 hex 64자.
 */
function webhookSecretFor(botToken) {
  const fixed = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (fixed) return fixed;
  if (!botToken) return '';
  return createHmac('sha256', botToken).update('cocotrip:telegram-webhook:v1').digest('hex');
}

/**
 * 텔레그램이 보낸 요청인지 확인 — setWebhook 때 등록한 secret_token 이
 * X-Telegram-Bot-Api-Secret-Token 헤더로 그대로 온다. 다르거나 없으면 false.
 *
 * @param {object} req - Vercel Request
 * @param {string} botToken - 이 웹훅을 쓰는 봇의 토큰
 * @returns {boolean}
 */
export function verifyWebhookSecret(req, botToken) {
  const expected = webhookSecretFor(botToken);
  const got = req.headers?.['x-telegram-bot-api-secret-token'];
  if (!expected || typeof got !== 'string') return false;
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(got), digest(expected));
}

const LOOK_GAP_MS = 3_000;
const CLAIM_MS = 60_000;
const REGISTER_GAP_MS = 10 * 60_000;
const OWN_WEBHOOK_HOSTS = new Set(['cocotripkr.com', 'www.cocotripkr.com']);
const nextLookAt = new Map();

/** 텔레그램에 등록된 주소가 우리 웹훅인지 — 우리 도메인, 같은 경로일 때만. */
function isOwnWebhook(rawUrl, path) {
  try {
    const { protocol, host, pathname } = new URL(rawUrl);
    return protocol === 'https:' && OWN_WEBHOOK_HOSTS.has(host) && pathname.replace(/\/+$/, '') === path;
  } catch { return false; }
}

/**
 * 여러 서버가 함께 떠도 한 곳만 등록하게 자리를 1분 잡는다. 잡지 못하면 null.
 * 등록에 성공하면 done() 으로 10분까지 늘린다. 실패하거나 도중에 멈추면 1분 뒤 다시 시도할 수 있다.
 */
async function claimRegistration(path) {
  const { initAdminDb } = await import('./firebase-admin.js');
  const db = initAdminDb('telegram-webhook');
  if (!db) return null;
  const ref = db.collection('telegram_throttle').doc(`webhook-${path.split('/').pop()}`);
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (Date.now() < (Number(snap.data()?.nextAtMs) || 0)) return false;
    tx.set(ref, { nextAtMs: Date.now() + CLAIM_MS });
    return true;
  });
  return claimed ? { done: () => ref.set({ nextAtMs: Date.now() + REGISTER_GAP_MS }) } : null;
}

/**
 * 웹훅을 지금 비밀값으로 다시 등록한다(주소는 그대로).
 * 비밀값 없이 등록된 옛 웹훅이 스스로 맞춰지게, 확인에 실패했을 때만 부른다.
 * 텔레그램 쪽에 못 전한 메시지가 있을 때만 등록하므로, 잘 되고 있을 때 온 엉뚱한 요청으로는 바뀌지 않는다.
 * 거절된 메시지는 텔레그램이 다시 보내므로 사라지지 않는다(drop_pending_updates 를 쓰지 않는다).
 *
 * @returns {Promise<boolean>} 다시 등록했으면 true
 */
export async function refreshWebhookRegistration(botToken, path) {
  // 비밀값을 직접 정해 둔 경우엔 등록도 직접 한다(scripts/setup-telegram-webhooks.cjs).
  if (process.env.VERCEL_ENV !== 'production' || !botToken || (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim()) return false;
  if (Date.now() < (nextLookAt.get(path) || 0)) return false;
  nextLookAt.set(path, Date.now() + LOOK_GAP_MS);
  const quick = { timeoutMs: 3_000 };
  try {
    const { result: info } = await callBot(botToken, 'getWebhookInfo', {}, quick);
    if (!isOwnWebhook(info?.url, path)) {
      console.error('[telegram-bot] webhook address is not ours, left as is:', path);
      return false;
    }
    const failedLately = Date.now() / 1000 - (info.last_error_date || 0) < 600;
    if (!(info.pending_update_count > 0) && !failedLately) return false;
    const claim = await claimRegistration(path);
    if (!claim) return false;
    await callBot(botToken, 'setWebhook', {
      url: info.url,
      secret_token: webhookSecretFor(botToken),
      ...(info.max_connections ? { max_connections: info.max_connections } : {}),
      ...(Array.isArray(info.allowed_updates) ? { allowed_updates: info.allowed_updates } : {}),
    }, quick);
    console.log('[telegram-bot] webhook registered again:', path);
    await claim.done().catch(() => {});
    return true;
  } catch (e) {
    console.error('[telegram-bot] webhook refresh failed:', path, e?.name || 'unknown');
    return false;
  }
}

/**
 * Update payload에서 chat_id, text, command 추출.
 * @param {object} update - Telegram Update 객체
 */
export function parseUpdate(update) {
  const msg = update.message || update.edited_message || update.callback_query?.message;
  if (!msg) return null;

  const chatId = msg.chat?.id;
  const userId = (update.message?.from || update.callback_query?.from)?.id;
  const text = update.message?.text || update.callback_query?.data || '';

  // /command 파싱 (예: "/start", "/dispatch CT-20260502-123")
  let command = null;
  let args = [];
  if (text.startsWith('/')) {
    const parts = text.split(/\s+/);
    command = parts[0].toLowerCase().split('@')[0]; // /start@bot_name → /start
    args = parts.slice(1);
  }

  return {
    chatId,
    userId,
    text,
    command,
    args,
    isCallback: !!update.callback_query,
    callbackId: update.callback_query?.id,
    callbackData: update.callback_query?.data,
    messageId: msg.message_id,
    sentAtMs: msg.date ? msg.date * 1000 : null, // 글을 보낸 때 — 텔레그램이 같은 글을 다시 보내도 같다
    // Telegram "Reply" 기능으로 답장한 경우 — 원본 메시지 id (chat-relay 매핑용)
    replyToMessageId: update.message?.reply_to_message?.message_id || null,
    fromName: (update.message?.from || update.callback_query?.from)
      ? `${update.message?.from?.first_name || update.callback_query?.from?.first_name || ''}`.trim()
      : '',
  };
}
