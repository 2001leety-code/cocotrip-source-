/** 인터넷이 끊겨 서버에 닿지 못했을 때의 안내. */
export const MOOD_CUT_TEXT = '인터넷이 끊겼어요. 연결된 뒤 다시 눌러 주세요.';
/** 예약을 보내는 사이 끊기면 서버가 이미 받았을 수 있다. 다시 누르기 전에 현황부터 보게 한다. */
export const MOOD_BOOK_CUT_TEXT = '인터넷이 끊겼어요. 연결된 뒤 현황에 예약이 있는지 먼저 확인해 주세요.';

/**
 * 화면에 띄우는 잘못 안내. 브라우저가 주는 영어("Failed to fetch")가 그대로 나오지 않게 한다 (2026-12-29 가상 폰).
 * 서버가 한글로 적어 준 까닭은 그대로 보여 준다.
 */
export function moodFaultText(error: unknown, fallback: string, cutText = MOOD_CUT_TEXT): string {
  const text = error instanceof Error ? error.message : '';
  if (/[가-힣]/.test(text)) return text;
  const cut = /failed to fetch|networkerror|network request failed|load failed/i.test(text) || (typeof navigator !== 'undefined' && navigator.onLine === false);
  // 견적은 한글이 아닌 말로도 쓴다. 그때는 넘겨받은 그 말의 안내를 쓴다.
  if (cut && /[가-힣]/.test(fallback)) return cutText;
  return /[가-힣]/.test(fallback) || !text || cut ? fallback : text;
}
