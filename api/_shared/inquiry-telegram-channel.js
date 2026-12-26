/**
 * 견적 문의를 받는 텔레그램 봇과 방. 바로 보낼 때(inquiry-submit.js)와 앱이 못 알려 나중에 보낼 때(notify.js sendHeldTelegram)가 같은 곳으로 간다.
 * TELEGRAM_INQUIRY_* (1순위) → INQUIRY_* (2순위) → TELEGRAM_* (3순위, 운영자 본인 채널)
 */
export function resolveInquiryChannel(env = process.env) {
  const token = env.TELEGRAM_INQUIRY_BOT_TOKEN || env.INQUIRY_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || null;
  const chatId = env.TELEGRAM_INQUIRY_CHAT_ID || env.INQUIRY_CHAT_ID || env.TELEGRAM_CHAT_ID || null;
  // 어느 변수에서 해석됐는지 디버그 로그용 — 운영자가 분리 상태 확인 가능.
  const tokenSource = env.TELEGRAM_INQUIRY_BOT_TOKEN ? 'TELEGRAM_INQUIRY_BOT_TOKEN'
    : env.INQUIRY_BOT_TOKEN ? 'INQUIRY_BOT_TOKEN'
    : env.TELEGRAM_BOT_TOKEN ? 'TELEGRAM_BOT_TOKEN(fallback)'
    : 'none';
  const chatSource = env.TELEGRAM_INQUIRY_CHAT_ID ? 'TELEGRAM_INQUIRY_CHAT_ID'
    : env.INQUIRY_CHAT_ID ? 'INQUIRY_CHAT_ID'
    : env.TELEGRAM_CHAT_ID ? 'TELEGRAM_CHAT_ID(fallback)'
    : 'none';
  return { token, chatId, tokenSource, chatSource };
}
