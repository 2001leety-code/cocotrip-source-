// cart-ride-details — 장바구니 공항 짐·터미널, 직접 입력 픽업 장소 정리(브라우저·서버 같은 순수 함수).
// 2026-12-16: 가격·경로 키 아님. 받은 객체를 펼치지 않고 아는 칸만 새로 만든다(낡은 칸·가짜 칸 차단).
import { cleanPickupText } from './booking-contact.js';

const BAGS = ['small', 'medium', 'large'];

/**
 * airport_ 상품이면(공항 무관: ICN·GMP·PUS·CJU·TAE…) 고른 짐 개수(0 포함 정수)를, T1/T2 는 ICN 픽업일 때만 새 객체로. 없으면 undefined.
 * 빠진 개수는 채우지 않는다(0 으로 짐작 금지).
 * @param {unknown} productType
 * @param {unknown} pickupLocation
 * @param {unknown} airport
 * @returns {{ terminal?: 'T1' | 'T2', luggage?: { small?: number, medium?: number, large?: number } } | undefined}
 */
export function cartAirportDetails(productType, pickupLocation, airport) {
  if (!/^airport_/.test(typeof productType === 'string' ? productType : '')) return undefined;
  if (!airport || typeof airport !== 'object' || Array.isArray(airport)) return undefined;
  const out = {};
  const icn = typeof pickupLocation === 'string' && pickupLocation.trim().toUpperCase() === 'ICN';
  const t = typeof airport.terminal === 'string' ? airport.terminal.trim().toUpperCase() : '';
  if (icn && (t === 'T1' || t === 'T2')) out.terminal = t;
  const src = airport.luggage;
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    const bags = {};
    for (const k of BAGS) if (Number.isSafeInteger(src[k]) && src[k] >= 0) bags[k] = src[k];
    if (Object.keys(bags).length) out.luggage = bags;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * 픽업 장소 글 — cleanPickupText 로 정리하고 빈 값·'-'·글자 그대로의 'CUSTOM' 은 ''.
 * @param {unknown} v
 * @returns {string}
 */
export function cartPickupText(v) {
  const s = typeof v === 'string' ? cleanPickupText(v) : '';
  const t = typeof s === 'string' ? s.trim() : '';
  return t && t !== '-' && !/^custom$/i.test(t) ? t : '';
}
