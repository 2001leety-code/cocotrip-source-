// 송금 QR 을 낸 예약 번호와 그 번호로 낸 QR 기록 (2026-12-24).
// 왜: 손님이 QR 로 송금한 뒤 견적을 다시 열면 결제 단추가 새로 그려져 예약 번호와 처음 견적이 사라졌다. 그러면 입금을 맞춰 볼 수 없다.
// 이 탭의 메모리에만 두고(저장소에 쓰지 않는다), 신고가 끝나거나 두 시간이 지나면 버린다.

/** 이 예약 번호로 낸 QR 하나하나 — 손님이 어느 QR 로 송금했는지 화면은 모르므로 모두 신고에 싣는다. */
export interface QrShownRow {
  date: string; dateEnd?: string; productType: string; priceKRW: number; priceUSD: string;
  passengers?: number; vehicleType?: string; pickupLocation?: string; dropoffLocation?: string; memo?: string;
}
/** 손님이 실제로 본 송금 QR: 마지막 QR 의 예약 내용과, 지금까지 낸 QR 전부. */
export interface QrSent { details: Record<string, unknown>; key: string; shown: QrShownRow[] }
export interface QrSession { bookingRef: string; product: string; sent?: QrSent }

const KEEP_MS = 2 * 3_600_000;
let kept: { session: QrSession; at: number } | null = null;

export function readQrSession(): QrSession | null {
  if (kept && Date.now() - kept.at > KEEP_MS) kept = null;
  return kept && kept.session;
}
/** 날짜가 있는 상품의 QR 만 남긴다(AI 플래너는 화면 안에서만 이어진다). */
export function keepQrSession(session: QrSession): void {
  if (session.sent) kept = { session, at: Date.now() };
}
export function endQrSession(): void {
  kept = null;
}
