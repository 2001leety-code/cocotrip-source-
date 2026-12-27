/**
 * CocoTripKR — 운영자 텔레그램 알림 헬퍼 (PR-G)
 *
 * 운영자 (관리자 본인) 의 메인 텔레그램 봇 채널 (COCOTRIPKR / TELEGRAM_BOT_TOKEN)
 * 으로 액션 필요 알림을 일관된 prefix 와 형식으로 전송.
 *
 * notify.js (채널 라우터, 5개 채널 분리) 와는 별도 — booking/dispatch/error 등
 * 카테고리별 봇 분리되어도 "운영자 본인이 즉시 봐야 하는" 알림은 무조건 admin 본인
 * 채널로 들어와야 한다는 정책. 따라서 channel 라우팅 우회하고 직접 TELEGRAM_BOT_TOKEN
 * + TELEGRAM_CHAT_ID 호출.
 *
 * Categories (운영자 가시성 라벨링용):
 *   'dispatch'           — 배차 미입력 D-3
 *   'todo'               — 일일 운영자 to-do 종합
 *   'refund'             — 환불 요청/처리
 *   'coupon-warning'     — 쿠폰 race fix 후 수동 환불 대상
 *   'coupon-race'        — 쿠폰 선점 race (capture 전 차단 / 프로모 한도 자동환불)
 *   'cs-overdue'         — 미답변 CS 티켓
 *   'complaint-overdue'  — 미응답 plan 신고
 *
 * silent fail 금지: 알림 발송 실패도 console.error 로 기록 + 호출자에 결과 반환.
 *
 * 사용 예:
 *   import { notifyOperator } from './_shared/operator-alerts.js';
 *   await notifyOperator('refund', `BK-XXXX user@email 환불 요청`);
 */

import { isPreviewSuppressed, operatorSuppressedReceipt } from './preview-notification-policy.js';
import { deliverOperatorAlert, TELEGRAM_TIMEOUT_MS } from './notify.js';
import { heldForApp, ownerAlertKindForCategory, withOwnerAlert } from './owner-alerts.js';

const TELEGRAM_API = 'https://api.telegram.org';

const CATEGORY_LABELS = {
  'dispatch':          '배차 미입력',
  'todo':              '일일 to-do',
  'refund':            '환불',
  'coupon-warning':    '쿠폰 경고',
  'coupon-race':       '쿠폰 레이스',
  'cs-overdue':        'CS 미답변',
  'complaint-overdue': '신고 미응답',
  'whatsapp-inbox':    'WhatsApp 새 문의', // 건수·마감·관리 화면 주소만. 손님 글·번호 금지 (디스코드로도 복사됨)
  'email-inbox':       '메일 문의',        // 자동 답장이 맡다가 멈춘 메일, 다친 손님. 건수와 관리 화면 주소만(위와 같음)
  'instagram-inbox':   '인스타그램 쪽지',   // 위와 같음
  'pickup-check':      '픽업 확인',        // 2026-12-12: 주문번호·칸 이름만. 손님 글 금지 (디스코드로도 복사됨)
};

const VALID_CATEGORIES = new Set(Object.keys(CATEGORY_LABELS));

/**
 * 운영자 본인 (admin A 채널) 으로 메시지 송신.
 * @param {keyof typeof CATEGORY_LABELS} category
 * @param {string} body — HTML parse_mode (기본). prefix 는 자동 부착.
 * @param {object} [options]
 * @param {object} [options.replyMarkup] — Telegram inline keyboard 등
 * @param {boolean} [options.skipPrefix] — true 면 prefix 부착 안 함
 * @param {object|Promise<object|null>} [options.app] — 이미 남긴 앱 기록(startOwnerAlert). 있으면 새로 남기지 않는다
 * @returns {Promise<{ ok: boolean, category: string, error?: string, messageId?: number }>}
 */
export async function notifyOperator(category, body, options = {}) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', category);
  if (!VALID_CATEGORIES.has(category)) {
    console.error(`[operator-alerts] unknown category: ${category}`);
    return { ok: false, category, error: 'invalid_category' };
  }

  const text = withPrefix(category, body, options);
  return deliver(category, text, () => postTelegram(category, text, options), options);
}

function withPrefix(category, body, options) {
  return `${options.skipPrefix ? '' : `<b>[운영자 알림 · ${CATEGORY_LABELS[category]}]</b>\n`}${body}`;
}

/** 주 길 스위치(notify.js). 디스코드가 주 길이면 { ok, category, delivery, error? } 를 돌려준다. */
async function deliver(category, text, telegram, options) {
  const result = await withOwnerAlert(options.app ? null : ownerAlertKindForCategory(category), (recorded) => deliverOperatorAlert({
    discordText: text,
    telegramReady: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
    telegram,
    hold: options.replyMarkup ? undefined : () => heldForApp(options.app || recorded, { via: 'main', text }),
  }), { once: ['text', text], text });
  return { category, ...result };
}

async function postTelegram(category, text, options) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.error(`[operator-alerts:${category}] TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 미설정 — skip`);
    return { ok: false, category, error: 'no_token_or_chat' };
  }

  try {
    const res = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    const data = await res.json();
    if (!data.ok) {
      console.error(`[operator-alerts:${category}] Telegram error:`, data.description);
      return { ok: false, category, error: data.description };
    }
    return { ok: true, category, messageId: data.result?.message_id };
  } catch (err) {
    console.error(`[operator-alerts:${category}] fetch failed:`, err.message);
    return { ok: false, category, error: err.message };
  }
}

/**
 * 4096자 초과 시 분할 송신 (텔레그램 한도). 디스코드에는 나누기 전 글로 한 번만.
 */
export async function notifyOperatorLong(category, body, options = {}) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', category);
  const MAX = 4000; // prefix 100자 여유
  // 모르는 분류는 notifyOperator 가 거절한다.
  if (body.length <= MAX || !VALID_CATEGORIES.has(category)) return notifyOperator(category, body, options);

  const parts = [];
  for (let i = 0; i < body.length; i += MAX) {
    parts.push(body.slice(i, i + MAX));
  }
  return deliver(category, withPrefix(category, body, options), async () => {
    let lastResult = null;
    for (let i = 0; i < parts.length; i++) {
      const opts = i === 0 ? options : { ...options, skipPrefix: true };
      lastResult = await postTelegram(category, withPrefix(category, parts[i], opts), opts);
      if (i < parts.length - 1) await new Promise((r) => setTimeout(r, 300));
    }
    return lastResult;
  }, options);
}

export const OPERATOR_CATEGORIES = Object.keys(CATEGORY_LABELS);
