/**
 * Guests per vehicle, driver not counted (operator 2026-12-23): Staria 7-seat 6, Staria 9-seat 7,
 * from 8 the Sprinter. The one place for these numbers — booking screens, the order APIs, the admin bot,
 * the AI planner and the site chat all read them from here. Seat counts in the price book (max_pax) are not guest counts.
 */
export const GUEST_CAP = Object.freeze({ staria: 6, staria_9: 7, sprinter: 15 });

/** Most guests one Staria takes, whichever seat layout. A larger party needs the Sprinter. */
export const STARIA_GUEST_CAP = GUEST_CAP.staria_9;

/**
 * Guests in an AI plan: pax, or adults plus children, or 2 when the plan does not say.
 * The plan page and the inquiry API both count with this, so a party of 8 is over the Staria cap on both.
 * @param {Record<string, unknown>|null|undefined} input
 * @returns {number}
 */
export function planPax(input) {
  const count = (value) => { const n = Math.floor(Number(value)); return n > 0 ? n : 0; };
  return count(input?.pax) || (count(input?.adults) && count(input?.adults) + count(input?.children)) || 2;
}

/** Error code of the order APIs when a new order has more guests than its vehicle takes. */
export const OVER_CAPACITY_CODE = 'PASSENGERS_OVER_CAPACITY';

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * New orders only. Never call it on a paid or stored booking: earlier bookings of 8 or 9 guests on a Staria
 * stay open, and their capture, change and refund must not depend on this rule.
 *
 * No vehicle in the request = the package is charged at the Staria price, so the Staria cap applies.
 * A custom estimate without a vehicle is not judged (its price came with a vehicle we cannot see).
 *
 * @param {{ productType?: unknown, vehicle?: unknown, passengers?: unknown }} order
 * @returns {number|null} the cap that was exceeded, or null when the party fits
 */
export function exceededGuestCap({ productType, vehicle, passengers } = {}) {
  const product = String(productType || '').toLowerCase().replace(/-/g, '_');
  if (product === 'ai_planner_full') return null;
  const guests = Number(passengers);
  if (!Number.isFinite(guests)) return null;
  const key = typeof vehicle === 'string' ? vehicle.trim() : '';
  if (!key && product === 'charter_custom_estimate') return null;
  if (key && !has(GUEST_CAP, key)) return null; // bus or unknown: the price step refuses those itself
  const cap = key ? GUEST_CAP[key] : STARIA_GUEST_CAP;
  return guests > cap ? cap : null;
}

const OVER_CAPACITY_TEXT = Object.freeze({
  ko: '이 차에 탈 수 있는 인원을 넘었습니다. 기사를 뺀 인원은 스타리아 7인승 6명, 9인승 7명까지이고 8명부터는 스프린터입니다. 결제는 진행되지 않았습니다. 차터 화면에서 차를 다시 골라 주세요.',
  en: 'Your party is larger than this vehicle takes. Not counting the driver, the Staria 7-seat takes up to 6 guests, the 9-seat up to 7, and 8 or more need the Sprinter. You have not been charged. Please choose the vehicle again on the charter page.',
  ja: 'この車の定員を超えています。ドライバーを除き、スタリア7人乗りは6名、9人乗りは7名まで、8名以上はスプリンターです。お支払いは行われていません。チャーターのページで車を選び直してください。',
  zh: '人数超过了此车的可乘人数。不含司机，Staria 7座最多6人，9座最多7人，8人起请选Sprinter。您尚未被扣款。请在包车页面重新选择车辆。',
});

/** Shown before payment, in the guest's language. */
export function overCapacityText(language) {
  return has(OVER_CAPACITY_TEXT, language) ? OVER_CAPACITY_TEXT[language] : OVER_CAPACITY_TEXT.en;
}

/** Plan page: these cards sell Staria packages, so a party of 8 or more goes to the charter page. */
export const SPRINTER_PARTY_NOTE = Object.freeze({
  ko: { text: '8명부터는 스프린터로 모십니다. 요금은 차터 화면에서 바로 확인하실 수 있습니다.', link: '스프린터 요금 보기' },
  en: { text: 'Parties of 8 or more travel by Sprinter. The charter page shows the price right away.', link: 'See the Sprinter price' },
  ja: { text: '8名以上はスプリンターでご案内します。料金はチャーターのページですぐに確認できます。', link: 'スプリンターの料金を見る' },
  zh: { text: '8人及以上安排Sprinter。包车页面可立即查看价格。', link: '查看Sprinter价格' },
});
