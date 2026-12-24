/**
 * 남이섬 투어가 자기 값(405,000원, 배표 불포함)을 갖기 전에 열어 둔 화면·장바구니를 가려낸다 (2026-12-23).
 *
 * 옛 화면은 남이섬을 서울 근교 코드(charter_seoul_suburb, 254달러, "배표 포함")로 보낸다. 서버가 그대로 받으면
 * 옛 값으로 팔린다. 주문을 만들기 전에 거절하고 새로 고침을 부탁한다. 돈은 아직 움직이지 않았다.
 * 이미 결제한 예약과 이미 만든 주문의 확정은 여기를 지나지 않는다(예약할 때 본 조건 그대로).
 *
 * - 단건: 투어 창만 차량(vehicle) 없이 시각과 날수를 보낸다(차터 화면은 늘 vehicle 을, 플래너 카드는 시각을 안 보낸다).
 *   새 투어 창은 tourPage 를 함께 보낸다. 없으면 옛 화면이다. 옛 화면은 단양·강화와 남이섬을 구별하지 못해 셋 다 새로 고침을 부탁한다.
 * - 장바구니: 줄마다 메모 맨 앞에 투어 제목이 있어 남이섬만 가려낸다.
 */
const OLD_CODE = 'charter_seoul_suburb';
const codeOf = (v) => String(v || '').toLowerCase().replace(/-/g, '_');

export function isOldNamiOrder(body) {
  if (codeOf(body?.productType) !== OLD_CODE) return false;
  if (body.tourPage) return body.tourPage === 'tour-nami-chuncheon';
  return !body.vehicle && Boolean(body.pickupTime) && typeof body.durationDays === 'number';
}

export function isOldNamiCartLine(booking) {
  return codeOf(booking?.productType) === OLD_CODE && String(booking.memo || '').startsWith('Tour: Nami Island & Chuncheon Tour');
}

const REFRESH = {
  ko: '이 투어의 가격과 안내가 바뀌었습니다. 결제되지 않았습니다. 화면을 새로 고친 뒤 다시 예약해 주세요.',
  en: 'The price and details of this tour have changed. You have not been charged. Please refresh this page and book again.',
  ja: 'このツアーの料金と案内が変わりました。お支払いは行われていません。ページを再読み込みして、もう一度ご予約ください。',
  zh: '此行程的价格和说明已更新，您尚未被扣款。请刷新页面后重新预订。',
};
const REMOVE = {
  ko: '남이섬·춘천 투어의 가격과 안내가 바뀌었습니다. 결제되지 않았습니다. 장바구니에서 빼고 투어 화면에서 다시 담아 주세요.',
  en: 'The price and details of the Nami Island & Chuncheon Tour have changed. You have not been charged. Please remove it from the cart and add it again from the tour page.',
  ja: 'ナミ島・春川ツアーの料金と案内が変わりました。お支払いは行われていません。カートから外して、ツアーページからもう一度追加してください。',
  zh: '南怡岛·春川一日游的价格和说明已更新，您尚未被扣款。请从购物车中移除，并在行程页面重新添加。',
};
const pick = (texts, language) => texts[String(language || '').slice(0, 2).toLowerCase()] || texts.en;
export const oldNamiPageText = (language) => pick(REFRESH, language);
export const oldNamiCartText = (language) => pick(REMOVE, language);
