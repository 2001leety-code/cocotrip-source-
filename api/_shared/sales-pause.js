/**
 * 새 예약을 잠시 멈춘 상품 — 투어 달력·차터·결제 서버·장바구니가 함께 보는 스위치 (2026-12-23).
 *
 * 왜: DMZ 안쪽은 파주시 셔틀버스로만 갈 수 있는데 안내문은 우리 차로 도는 일정으로 적혀 있었다.
 *     안내문을 고치기 전까지 새 예약만 멈춘다. 이미 있는 예약의 결제 마무리, 날짜 변경, 취소는 그대로다.
 * 다시 열 때: PAUSED_PRODUCTS 를 빈 배열로 만든다.
 */
export const PAUSED_PRODUCTS = Object.freeze(['charter_dmz', 'combo_airport_dmz']);

/** 손님에게 보이는 말. */
export const PAUSED_NOTE = Object.freeze({
  ko: 'DMZ 투어는 지금 새 예약을 받지 않습니다. 다른 투어를 골라 주시거나 저희에게 문의해 주세요',
  en: 'We are not taking new bookings for the DMZ tour right now. Please choose another tour or message us',
  ja: 'DMZツアーは現在、新しい予約を受け付けていません。別のツアーをお選びいただくか、お問い合わせください',
  zh: 'DMZ行程目前暂不接受新预订。请选择其他行程或联系我们',
});

/**
 * @param {string|null|undefined} productType
 * @returns {boolean}
 */
export function isSalesPaused(productType) {
  return PAUSED_PRODUCTS.includes(String(productType || '').toLowerCase().replace(/-/g, '_'));
}
