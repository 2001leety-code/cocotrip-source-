/**
 * 손님께 보이는 환불 금액 한 줄 (2026-12-27). 메일과 "내 예약"이 같은 줄을 쓴다.
 * 손님은 달러로 냈다 → 돌아가는 달러를 먼저 적고 원화는 참고로 붙인다. 달러를 모르는 환불(직접 송금 등)은 원화만 적는다 — 지어내지 않는다.
 */
const ABOUT = { ko: '약', en: 'about', ja: '約', zh: '约' };

/**
 * @param {number|string|null|undefined} usd
 * @param {number|string|null|undefined} krw
 * @param {string} [lang]
 * @returns {string}
 */
export function refundAmountText(usd, krw, lang = 'en') {
  const dollars = Number(usd);
  const won = `₩${(Number(krw) || 0).toLocaleString('en-US')}`;
  if (!(dollars > 0)) return won;
  const usdText = `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return Number(krw) > 0 ? `${usdText} (${ABOUT[lang] || ABOUT.en} ${won})` : usdText;
}
