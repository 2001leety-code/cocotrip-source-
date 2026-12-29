import { formatKRW } from '@/lib/moodPricing';

const MESSAGES: Record<string, string> = {
  ROUTE_ENDPOINTS_REQUIRED: '경유지를 넣으려면 출발지와 도착지도 적어 주세요.',
  ROUTE_CALCULATION_FAILED: '길을 재지 못했어요. 주소를 확인한 뒤 다시 눌러 주세요. 금액은 빠지지 않았어요.',
  BOOKING_DATE_PAST: '지난 날짜에는 예약할 수 없어요. 날짜를 확인해 주세요.',
  BOOKING_DATE_TOO_FAR: '날짜가 너무 멀어요. 연도를 확인해 주세요.',
  INVALID_DATE: '없는 날짜예요. 날짜를 확인해 주세요.',
  INVALID_ROUTE_SCHEDULE: '장소마다 적힌 시각의 순서가 맞지 않아요. 순서나 시각을 고쳐 주세요. 금액은 빠지지 않았어요.',
  INVALID_ROUTE_SCHEDULE_SPAN: '첫 출발부터 마지막까지 15시간이 넘어요. 나눠서 예약해 주세요. 금액은 빠지지 않았어요.',
  CREDIT_LIMIT_EXCEEDED: '예약하면 잔액이 허용된 외상 한도를 넘어요. 운영자에게 알려 주세요.',
  BOOKING_ALREADY_STARTED: '이미 시작한 예약은 여기서 취소할 수 없어요. 운영자에게 알려 주세요.',
  SETTLEMENT_APPROVAL_PENDING: '정산 금액을 확인하는 중이라 지금은 취소할 수 없어요.',
  BOOKING_CHANGE_APPROVAL_PENDING: '변경 금액을 확인하는 중이라 지금은 취소할 수 없어요.',
};

/** 서버가 준 오류 코드를 사람이 읽는 한 줄로. 모르는 코드는 그대로 보인다. */
export function moodBookingErrorMessage(error: unknown, fallback: string): string {
  const code = typeof error === 'string' ? error : '';
  return MESSAGES[code] || code || fallback;
}

/** 서버가 다시 잰 금액이 화면보다 커서 멈춘 경우의 새 값. 그 밖의 응답은 null. */
export function readMoodPriceChange(json: unknown): { amountKRW: number; km: number; tollKRW: number } | null {
  const body = json as { error?: unknown; data?: { amountKRW?: unknown; km?: unknown; tollKRW?: unknown } } | null;
  if (!body || body.error !== 'PRICE_CHANGED' || !body.data || !Number.isSafeInteger(body.data.amountKRW)) return null;
  return { amountKRW: Number(body.data.amountKRW), km: Number(body.data.km) || 0, tollKRW: Number(body.data.tollKRW) || 0 };
}

export function moodPriceChangeMessage(amountKRW: number): string {
  return `길을 다시 재 보니 금액이 ${formatKRW(amountKRW)}이에요. 아직 빠지지 않았어요. 확인하고 한 번 더 눌러 주세요.`;
}
