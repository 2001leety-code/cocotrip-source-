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

/** 멈춘 동안 투어 페이지에 함께 두는 말 — 이미 예약한 손님이 옛 일정을 그대로 믿지 않게. */
export const PAUSED_COURSE_NOTE = Object.freeze({
  ko: '이 투어의 코스를 새로 바꾸고 있어 아래 일정은 달라집니다. 이미 예약하신 분은 저희에게 문의해 주세요',
  en: 'We are changing the course of this tour, so the itinerary below will be different. If you have already booked, please message us',
  ja: 'このツアーのコースを変更しているため、下の日程は変わります。すでにご予約の方はお問い合わせください',
  zh: '我们正在调整此行程的路线，以下日程将有变动。已预订的客人请联系我们',
});

/** 이미 예약한 손님이 꼭 알아야 할 이동 사실 — 임진각 안쪽은 파주시 셔틀버스로만 들어간다(파주시 공식 안내, 2026-12-23 확인). */
export const PAUSED_ACCESS_NOTE = Object.freeze({
  ko: '제3땅굴, 도라산 전망대, 통일촌은 저희 차가 들어갈 수 없고, 임진각에서 파주시 셔틀버스로 갈아타야만 들어갈 수 있습니다',
  en: 'Our car cannot enter the 3rd Tunnel, Dorasan Observatory or Unification Village. From Imjingak you can only go in on the Paju City shuttle bus',
  ja: '第3トンネル、都羅山展望台、統一村には当社の車では入れません。臨津閣から坡州市のシャトルバスに乗り換える方法でのみ入れます',
  zh: '我们的车辆无法进入第三隧道、都罗山观景台和统一村。只能在临津阁换乘坡州市班车进入',
});

/**
 * @param {string|null|undefined} productType
 * @returns {boolean}
 */
export function isSalesPaused(productType) {
  return PAUSED_PRODUCTS.includes(String(productType || '').toLowerCase().replace(/-/g, '_'));
}
