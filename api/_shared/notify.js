/**
 * CocoTripKR — 채널 기반 텔레그램 알림 라우터
 *
 * 알림 종류별로 별도 봇을 사용해 채팅창을 분리.
 * 같은 chat_id (관리자 본인)에 여러 봇이 메시지 보내면 텔레그램 앱에서
 * 봇별로 채팅이 분리되어 정렬됨 → 종류별 알림 구분 용이.
 *
 * 채널 (각각 개별 봇 토큰 옵션):
 *   - booking   : 예약 알림 (새 예약, 취소, 환불, 변경)
 *   - dispatch  : 배차 결과 (수락/거절/만료)
 *   - error     : 시스템 오류 (결제/API 실패)
 *   - inquiry   : 고객 채팅 문의 (chat.js)
 *   - report    : 일일/주간 리포트 (cron)
 *
 * 환경변수 (모두 옵션 — 미설정 시 TELEGRAM_BOT_TOKEN 폴백):
 *   TELEGRAM_BOOKING_BOT_TOKEN
 *   TELEGRAM_DISPATCH_BOT_TOKEN
 *   TELEGRAM_ERROR_BOT_TOKEN
 *   TELEGRAM_INQUIRY_BOT_TOKEN
 *   TELEGRAM_REPORT_BOT_TOKEN
 *   TELEGRAM_BOT_TOKEN     (폴백)
 *   TELEGRAM_CHAT_ID       (모든 채널 공통 수신자)
 *
 * 사용 예:
 *   import { notify } from './_shared/notify.js';
 *   await notify('booking', '<b>새 예약</b>\n...');
 *   await notify('error', `API 실패: ${err.message}`);
 */

const CHANNEL_ENV = {
  booking:  'TELEGRAM_BOOKING_BOT_TOKEN',
  dispatch: 'TELEGRAM_DISPATCH_BOT_TOKEN',
  error:    'TELEGRAM_ERROR_BOT_TOKEN',
  inquiry:  'TELEGRAM_INQUIRY_BOT_TOKEN',
  report:   'TELEGRAM_REPORT_BOT_TOKEN',
  // 'admin' = operator-alerts 등 32곳에서 쓰는 채널. CHANNEL_ENV 미정의 시 TELEGRAM_BOT_TOKEN
  // fallback 에만 의존(취약)해서 명시 등록. unset 이면 기존 동작 동일(무변화). 2026-06-08
  admin:    'TELEGRAM_ADMIN_BOT_TOKEN',
};

const TELEGRAM_API = 'https://api.telegram.org';

import { isPreviewSuppressed, operatorSuppressedReceipt } from './preview-notification-policy.js';
import { discordSafeText } from './discord-safe-text.js';
import { resolveInquiryChannel } from './inquiry-telegram-channel.js';
import { HELD_RECEIPT, heldForApp, ownerAlertKindForNotify, withOwnerAlert } from './owner-alerts.js';

/** 텔레그램이 답이 없을 때 끊는 시간 — 기다리는 결제·환불 응답이 알림 하나 때문에 함수 한도까지 붙잡히지 않게. 끊긴 글은 갔는지 모른다(unknown). */
export const TELEGRAM_TIMEOUT_MS = 10_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 디스코드 (2026-06-15 미러, 2026-12-19 결과·주 길 스위치) ──

/** ms 안에 안 끝나면 late 를 돌려준다(하던 일은 그대로 둔다). 알림이 늦다고 부른 일까지 멈추지 않게. */
export function within(ms, promise, late) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(late), ms); })]).finally(() => clearTimeout(timer));
}

const DISCORD_BUDGET_MS = 5000; // 한 조각을 다시 보내기까지 합친 시간. 15초 안에 끝나야 하는 견적 문의에서도 텔레그램으로 대신 보낼 틈을 남긴다.

/**
 * 웹훅 1번. 429 는 알려 준 시간만큼(2초까지만) 기다렸다 한 번만 다시 — 더 기다리라면 바로 rejected(대신 보내기로 넘긴다).
 * wait=true: 없으면 디스코드가 글을 저장하지 못해도 성공(204)으로 답한다 → 글 번호(id)가 와야 sent.
 * 주소가 비밀이라 오류 원문은 남기지 않는다.
 */
async function postDiscord(url, content) {
  let target;
  try {
    target = new URL(url);
    target.searchParams.set('wait', 'true');
  } catch {
    return { ok: false, delivery: 'rejected', error: 'discord_bad_url' }; // 요청이 나간 적 없다
  }
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    let waitMs;
    // 4초 타임아웃 — 디스코드가 느려도 중요한 텔레그램 알림(예약/결제)이 지연되지 않게.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(4000, DISCORD_BUDGET_MS - (Date.now() - started)));
    try {
      const res = await fetch(target.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
        signal: ctrl.signal,
      });
      if (res.ok) {
        const saved = await res.json().catch(() => null);
        return saved && saved.id ? { ok: true, delivery: 'sent' } : { ok: false, delivery: 'unknown', error: 'discord_no_message_id' };
      }
      const status = Number(res.status);
      if (status !== 429 || attempt > 0) {
        return { ok: false, delivery: status >= 400 && status < 500 ? 'rejected' : 'unknown', error: `discord_http_${status}` };
      }
      const data = await res.json().catch(() => null);
      const seconds = Number((data && data.retry_after) || (res.headers && res.headers.get('retry-after')) || 1);
      waitMs = Math.max(Number.isFinite(seconds) ? seconds : 1, 0) * 1000;
      if (waitMs > 2000 || Date.now() - started + waitMs > DISCORD_BUDGET_MS - 1000) {
        return { ok: false, delivery: 'rejected', error: 'discord_http_429' };
      }
    } catch (err) {
      return { ok: false, delivery: 'unknown', error: `discord_${(err && err.name) || 'error'}` };
    } finally {
      clearTimeout(timer);
    }
    await sleep(waitMs);
  }
}

/**
 * 디스코드로 보낸다. 손님 정보는 여기서 빠진다(discord-safe-text.js) — 직접 부르는 곳도 모두 지난다.
 * @returns {Promise<{ ok: boolean, delivery: 'sent'|'skipped'|'rejected'|'unknown', error?: string }>} 뜻은 notify() 의 delivery 와 같다.
 */
export async function sendDiscord(text) {
  if (isPreviewSuppressed('discord')) return operatorSuppressedReceipt('discord');
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return { ok: false, delivery: 'skipped', error: 'no_webhook_url' };
  let content;
  try {
    content = discordSafeText(text);
  } catch {
    return { ok: false, delivery: 'rejected', error: 'discord_filter_error' }; // 거르지 못한 글은 보내지 않는다 → 대신 보내기
  }
  for (let i = 0; i < content.length; i += 1900) {
    if (i > 0) await sleep(300);
    const part = await postDiscord(url, content.slice(i, i + 1900));
    if (!part.ok) {
      console.warn('[notify:discord] webhook failed:', part.delivery, part.error);
      // 앞 조각이 이미 갔으면 "안 갔다(rejected)"가 아니다 → 다시 보내면 겹치므로 unknown.
      return i > 0 ? { ...part, delivery: 'unknown' } : part;
    }
  }
  return { ok: true, delivery: 'sent' };
}

/** 운영자 알림의 주 길. OPERATOR_ALERT_PRIMARY=discord 일 때만 디스코드, 없거나 모르는 값이면 텔레그램. */
export function operatorAlertPrimary(envSource = process.env) {
  return String(envSource.OPERATOR_ALERT_PRIMARY || '').trim().toLowerCase() === 'discord' ? 'discord' : 'telegram';
}

/**
 * 운영자 알림 한 건을 주 길로 보낸다 — 스위치를 보는 유일한 곳.
 *   telegram: 디스코드 사본을 병렬로 시작(텔레그램 지연 0), 끝날 때 완료 보장(서버리스 drop 방지). 텔레그램 결과를 그대로 돌려준다.
 *   discord : 텔레그램을 부르지 않고 디스코드 결과를 돌려준다. 안 갔거나 모르면 텔레그램 설정이 살아 있는 동안 대신 보낸다.
 *             둘 다 실패했는데 디스코드가 unknown 이었으면 끝까지 unknown 이다 — 텔레그램이 거절했다고 "안 갔다"가 되면 같은 알림이 또 간다.
 * hold = 운영 앱이 같은 일을 알리면 텔레그램 대신 맡겨 두는 문(owner-alerts.js heldForApp). 텔레그램이 주 길일 때만 본다. 디스코드 사본은 그대로 간다.
 * @param {{ discordText: string|null, telegramReady: boolean, telegram: () => Promise<any>, hold?: () => Promise<boolean> }} args
 */
export async function deliverOperatorAlert({ discordText, telegramReady, telegram, hold }) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram');
  if (operatorAlertPrimary() !== 'discord') {
    const mirror = discordText ? sendDiscord(discordText) : Promise.resolve();
    try {
      if (hold && await hold()) return { ...HELD_RECEIPT };
      return await telegram();
    } finally {
      await mirror.catch(() => {});
    }
  }
  const result = await sendDiscord(discordText);
  if (result.ok || !telegramReady) return result;
  console.warn('[notify:discord] 실패 → 텔레그램으로 대신 보냄:', result.delivery);
  // 이미 디스코드에 시간을 썼다 — 대신 보내기는 5초까지만 기다린다(긴 글·어느 봇이든 여기 한 곳에서).
  const backup = await within(5000, telegram(), { ok: false, delivery: 'unknown', error: 'telegram_timeout' });
  return backup && backup.ok === false && result.delivery === 'unknown' ? { ...backup, delivery: 'unknown' } : backup;
}

/** 기본 봇으로 가는 평문 한 통(예약 변경·크론 요약) — 결과를 보지 않는 호출처용. ownerAlert = 운영 앱에도 알릴 종류. */
export async function sendPlainOperatorAlert(text, { ownerAlert = null } = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  const telegramReady = Boolean(token && chatId);
  const once = ['text', text]; // 같은 글 = 같은 일 (해시로만 쓴다)
  const result = await withOwnerAlert(ownerAlert, (app) => deliverOperatorAlert({
    discordText: text,
    telegramReady,
    hold: () => heldForApp(app, { via: 'main', text }),
    telegram: async () => {
      if (!telegramReady) return { ok: false, delivery: 'skipped' };
      const res = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });
      return { ok: res.ok, delivery: res.ok ? 'sent' : 'unknown' };
    },
  }), { once, text });
  if (!result.ok && result.delivery !== 'skipped') console.error('[notify:plain] 운영자 알림 실패:', result.delivery);
}

/**
 * Discord payload policy.
 *
 * Customer inquiries can contain names, contact details, booking context, or
 * free-form sensitive text. They are therefore excluded from the generic
 * Discord mirror unless the operator explicitly enables the channel. Even
 * when enabled, Discord receives only a fixed pointer with no inquiry body.
 * When Discord is the primary channel the pointer is always sent (otherwise
 * the inquiry alert would silently disappear).
 *
 * Vercel env opt-in: DISCORD_MIRROR_INQUIRY_ENABLED=true
 */
export function discordMirrorText(channel, text, envSource = process.env) {
  if (channel !== 'inquiry') return text;
  const enabled = String(envSource.DISCORD_MIRROR_INQUIRY_ENABLED || '').trim().toLowerCase() === 'true';
  if (!enabled && operatorAlertPrimary(envSource) !== 'discord') return null;
  return '🔒 <b>고객 문의 도착</b>\n본문은 생략했습니다.';
}

// PR #451 (Audit Z-H13 — 2026-05-16): Telegram sendMessage hard-caps text at
// 4096 chars. Pre-fix, notify() forwarded oversized text unchanged; Telegram
// rejected with "MESSAGE_TOO_LONG" → notify() returned ok:false but the alert
// was silently lost. notifyLong() existed for explicit chunking but no caller
// reached for it on booking memo / operator alert paths.
//
// Now notify() auto-truncates oversized text at the last newline boundary
// under the cap so the alert still reaches the operator. The suffix points at
// throttledTelegramAlert's error_log collection for the full original text.
const TELEGRAM_TEXT_HARD_LIMIT = 4096;
const TELEGRAM_TEXT_SAFE_LIMIT = 4090; // 6-char margin for suffix bytes
const TRUNCATE_SUFFIX = '\n…(truncated, full text in error_log)';

export function safeTruncateForTelegram(text) {
  // nullish 폴백(== null 삼항): text 가 string 이 아닐 때만(null/undefined→'', 0/숫자는 그대로) 안전 변환.
  if (typeof text !== 'string') return { text: String(text == null ? '' : text), truncated: false };
  if (text.length <= TELEGRAM_TEXT_HARD_LIMIT) return { text, truncated: false };
  // Prefer truncation at the last newline within the safe limit so we don't
  // chop mid-line and orphan an HTML tag.
  const window = text.slice(0, TELEGRAM_TEXT_SAFE_LIMIT - TRUNCATE_SUFFIX.length);
  const lastNl = window.lastIndexOf('\n');
  const cut = lastNl > 0 ? window.slice(0, lastNl) : window;
  return { text: `${cut}${TRUNCATE_SUFFIX}`, truncated: true, originalLength: text.length };
}

/**
 * 채널 → bot token 해석. 미설정 시 fallback.
 */
function resolveToken(channel) {
  const channelEnv = CHANNEL_ENV[channel];
  if (channelEnv && process.env[channelEnv]) return process.env[channelEnv];
  return process.env.TELEGRAM_BOT_TOKEN || null;
}

/**
 * 채널 기반 메시지 전송.
 * @param {keyof typeof CHANNEL_ENV} channel
 * @param {string} text — HTML parse_mode (기본)
 * @param {object} [options]
 * @param {string|false|null} [options.ownerAlert] 운영 앱에도 알릴 종류(owner-alerts.js). 안 적으면 admin 채널만 결제 문제로 알린다.
 * @param {object|Promise<object|null>|null} [options.app] 운영 앱이 이 일을 알리는 줄 { source, id, data }(owner-alerts.js heldForApp). 앱이 알리면 텔레그램은 가지 않고 held:true 로 돌아온다(delivery 는 sent).
 * @returns {Promise<{ ok: boolean, channel: string, delivery: 'sent'|'skipped'|'rejected'|'unknown', held?: boolean, fallback?: boolean, error?: string }>}
 *   `delivery` (2026-10-23, 필드 추가만 — ok/channel/error 는 그대로): 재발송 판단용.
 *     sent     = Telegram 이 받았다(ok:true)
 *     skipped  = 토큰/chat_id 미설정 — 아무것도 보내지 않았다
 *     rejected = Telegram 이 HTTP 4xx + ok:false 로 거절 — 보내지지 않았다(재시도 가능)
 *     unknown  = HTTP 5xx·fetch 예외·JSON 파싱 실패 등 — 전달됐는지 모른다(재발송 금지)
 *   OPERATOR_ALERT_PRIMARY=discord 면 디스코드 결과를 같은 네 값으로 돌려준다(messageId 없음).
 */
export async function notify(channel, text, options = {}) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', channel);
  return deliverNotify(channel, text, options, () => sendTelegram(channel, text, options));
}

async function deliverNotify(channel, text, options, telegram) {
  // 배차 봇(dispatch)·시험 채팅방·단추가 달린 글은 맡기지 않는다.
  const holdable = channel !== 'dispatch' && !options.chatId && !options.replyMarkup;
  const result = await withOwnerAlert(ownerAlertKindForNotify(channel, options), (recorded) => deliverOperatorAlert({
    discordText: discordMirrorText(channel, text),
    telegramReady: Boolean(resolveToken(channel) && (options.chatId || process.env.TELEGRAM_CHAT_ID)),
    telegram,
    hold: holdable ? () => heldForApp(options.app || recorded, { via: channel, text }) : undefined,
  }), { once: ['text', text], text }); // PayPal 이 같은 일을 다시 알려 와도 앱에는 하루 한 번
  return { channel, ...result };
}

async function sendTelegram(channel, text, options) {
  const token = options.token || resolveToken(channel);
  // 2026-07-11 (3단계-A): options.chatId — 테스트 알림 분리 채널(TELEGRAM_TEST_CHAT_ID) 용
  const chatId = options.chatId || process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.warn(`[notify:${channel}] 토큰 또는 chat_id 미설정 — skip`);
    return { ok: false, channel, error: 'no_token_or_chat', delivery: 'skipped' };
  }

  const channelEnv = CHANNEL_ENV[channel];
  const isFallback = channelEnv && !process.env[channelEnv];

  // PR #451 (Z-H13): hard-cap text at Telegram's 4096-char limit.
  // Truncating is better than silent-dropping the alert.
  const { text: safeText, truncated, originalLength } = safeTruncateForTelegram(text);
  if (truncated) {
    console.warn(`[notify:${channel}] text truncated for Telegram 4096-cap: ${originalLength} → ${safeText.length} chars`);
  }

  const send = (withParseMode) => fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: safeText,
      ...(withParseMode ? { parse_mode: options.parseMode || 'HTML' } : {}),
      disable_web_page_preview: true,
      ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
    }),
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
  });

  try {
    let res = await send(true);
    let data;
    try {
      data = await res.json();
    } catch (parseErr) {
      // 요청은 나갔는데 응답을 못 읽었다 — 전달 여부 미상.
      console.error(`[notify:${channel}] Telegram response unreadable:`, parseErr.message);
      return { ok: false, channel, error: `unreadable_response: ${parseErr.message}`, delivery: 'unknown' };
    }
    // 2026-10-26: 본문의 이스케이프 안 된 `<`(예: "0% < 30%") 때문에 HTML 파싱 거절 → 알림 자체가 운영자에게 안 갔다.
    //   그 거절(4xx ok:false + "can't parse entities")만 같은 텍스트를 평문(parse_mode 없이)으로 1회 재전송.
    //   다른 4xx 는 재시도하지 않는다. 재전송도 실패하면 아래 기존 거절 경로 그대로.
    if (data && data.ok === false && Number(res.status) >= 400 && Number(res.status) < 500
        && /can't parse entities/i.test(String(data.description || ''))) {
      console.warn(`[notify:${channel}] parse-entities fallback → plain text`);
      res = await send(false);
      try {
        data = await res.json();
      } catch (parseErr) {
        console.error(`[notify:${channel}] Telegram response unreadable:`, parseErr.message);
        return { ok: false, channel, error: `unreadable_response: ${parseErr.message}`, delivery: 'unknown' };
      }
      if (data && data.ok) {
        return { ok: true, channel, fallback: isFallback, messageId: data.result?.message_id, delivery: 'sent', truncated, fallbackPlain: true };
      }
    }
    if (!data || !data.ok) {
      const description = data && data.description;
      console.error(`[notify:${channel}] Telegram error:`, description);
      const httpStatus = Number(res.status);
      // 거절 = Telegram 이 ok:false 를 **명시**한 4xx 만. 4xx + null/{}/{ok:null} 은 전달 여부 미상(unknown).
      const rejected = Boolean(data && data.ok === false) && httpStatus >= 400 && httpStatus < 500;
      return { ok: false, channel, error: description, delivery: rejected ? 'rejected' : 'unknown' };
    }
    // result.message_id를 호출자가 알 수 있어야 추후 reply_to_message 매핑 가능
    return { ok: true, channel, fallback: isFallback, messageId: data.result?.message_id, delivery: 'sent', truncated };
  } catch (err) {
    console.error(`[notify:${channel}] fetch failed:`, err.message);
    return { ok: false, channel, error: err.message, delivery: 'unknown' };
  }
}

/**
 * 긴 메시지 4096자 분할 전송(텔레그램 한도). 디스코드에는 나누기 전 글로 한 번만 —
 * 조각의 첫 줄은 제목이 아니라 손님 줄일 수 있다.
 */
export async function notifyLong(channel, text, options = {}) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', channel);
  const MAX = 4096;
  if (text.length <= MAX) return notify(channel, text, options);

  return deliverNotify(channel, text, options, () => sendChunks(channel, text, options));
}

async function sendChunks(channel, text, options) {
  const MAX = 4096;
  // 2026-10-23: 첫 조각의 결과(delivery 포함)를 돌려준다 — 재발송 판단은 첫 조각 기준.
  let first = null;
  for (let i = 0; i < text.length; i += MAX) {
    const partResult = await sendTelegram(channel, text.slice(i, i + MAX), options);
    if (!first) first = partResult;
    if (i + MAX < text.length) await sleep(300);
  }
  return first;
}

/**
 * 앱에 맡겨 뒀던 글 한 조각을 텔레그램으로 보낸다(owner-telegram-fallback 전용). 앱에 다시 기록하지도, 디스코드에 또 보내지도 않는다.
 * 'charter'(견적 문의)는 바로 보낼 때와 같은 봇과 방으로 간다.
 * @returns {Promise<{ ok: boolean, delivery: string }>}
 */
export async function sendHeldTelegram(via, text) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', via);
  if (via !== 'charter') return sendTelegram(via, text, {});
  const { token, chatId } = resolveInquiryChannel();
  return sendTelegram('inquiry', text, { token, chatId });
}

/**
 * 디버그/체크용 — 채널별 봇 토큰 설정 상태 반환.
 * @returns {Record<string, { configured: boolean, fallback: boolean }>}
 */
export function getChannelStatus() {
  const status = {};
  for (const [channel, env] of Object.entries(CHANNEL_ENV)) {
    status[channel] = {
      configured: !!process.env[env],
      fallback: !process.env[env] && !!process.env.TELEGRAM_BOT_TOKEN,
    };
  }
  return status;
}
