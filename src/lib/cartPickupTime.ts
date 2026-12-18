// 장바구니 차량 상품의 고객 선택 픽업 시각(HH:mm KST) — CartButton·CartCheckout·결제 확정 표시 공용.
// 🔴 CartButton main 번들에 들어간다 — 순수 함수 pickup-time.js 말고 다른 의존성 금지.
// 일반 투어 booking.pickupTime("09:00")은 마감 검사용 고정값이라 읽지 않는다(차량 상품만).
import { hhmm } from '../../api/_shared/pickup-time.js';

const RIDE = /^(?:airport_|charter_)|^(?:tour_hourly|kpop_shuttle_oneway|kpop_shuttle_roundtrip)$/;

/** 고객이 시각을 고르는 차량 상품(공항·전세차·시간제·K-POP 셔틀). */
export function isCartRideProduct(productType: unknown): boolean {
  return typeof productType === 'string' && RIDE.test(productType);
}

/** 차량 상품의 유효한 "HH:mm" 만. 없거나 틀리면 빈 문자열(지어내지 않는다). */
export function cartPickupTime(booking: { productType?: unknown; pickupTime?: unknown } | null | undefined): string {
  if (!booking || !isCartRideProduct(booking.productType)) return '';
  return hhmm(booking.pickupTime) || '';
}

const LABELS: Record<string, string> = { ko: '픽업 시간', en: 'Pickup time', ja: 'お迎え時間', zh: '接送时间' };
const ADDED: Record<string, string> = { ko: '담은 날짜', en: 'Added on', ja: 'カート追加日', zh: '加入日期' };

const pick = (table: Record<string, string>, lang: unknown) =>
  typeof lang === 'string' && Object.prototype.hasOwnProperty.call(table, lang) ? table[lang] : table.en;

export function cartPickupLabel(lang: unknown): string {
  return pick(LABELS, lang);
}

/** 장바구니에 담은 날짜(addedAt) 앞 짧은 표시 — 출발일과 구분. */
export function cartAddedLabel(lang: unknown): string {
  return pick(ADDED, lang);
}
