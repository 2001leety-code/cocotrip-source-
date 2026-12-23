/**
 * Luggage advice (operator 2026-12-23): the Staria 9-seat takes six 28-inch suitcases, from seven the Sprinter.
 *
 * EVERY sentence about this rule lives in this file — booking screens, plan page, site chat and answer manual
 * read it from here — so a change of wording (or of what we suggest from seven) is an edit of this file only.
 *
 * Advice only: it never changes the guest's vehicle or price. Not decided, so never stated as a number:
 * the Staria 7-seat, mixed small bags, and how many the Sprinter takes. Those are "send us the number and sizes".
 */
import { GUEST_CAP, STARIA_GUEST_CAP } from './passengerCap.js';

export const STARIA9_LARGE_BAGS = 6;
export const SPRINTER_FROM_BAGS = STARIA9_LARGE_BAGS + 1;

/** Seven or more suitcases in all → suggest the Sprinter. */
export function needsSprinterForLuggage(total) {
  return Number.isFinite(total) && total >= SPRINTER_FROM_BAGS;
}

/** Below seven: what fits. */
const FITS = {
  ko: '캐리어는 크기별로 모두 적어 주세요. 스타리아 9인승에는 28인치 6개까지 실을 수 있고, 7개부터는 스프린터를 권해 드립니다.',
  en: 'Please enter all your suitcases by size. The Staria 9-seat takes up to 6 suitcases of 28 inches; from 7 we recommend the Sprinter.',
  ja: 'お荷物はサイズごとにすべてご入力ください。スタリア9人乗りには28インチを6個まで載せられ、7個以上はスプリンターをおすすめします。',
  zh: '请按尺寸填写全部行李箱。Staria 9座最多可放6个28英寸行李箱，7个起建议选择Sprinter。',
};

/** From seven, any vehicle but the Sprinter. */
const SUGGEST = {
  ko: (n) => `캐리어 ${n}개는 스프린터를 권해 드립니다. 스타리아 9인승에는 28인치 6개까지 실을 수 있습니다. 차와 요금은 저절로 바뀌지 않습니다.`,
  en: (n) => `For ${n} suitcases we recommend the Sprinter. The Staria 9-seat takes up to 6 suitcases of 28 inches. Your vehicle and price do not change by themselves.`,
  ja: (n) => `スーツケース${n}個の場合はスプリンターをおすすめします。スタリア9人乗りには28インチを6個まで載せられます。車と料金は自動では変わりません。`,
  zh: (n) => `${n}个行李箱建议选择Sprinter。Staria 9座最多可放6个28英寸行李箱。车辆和价格不会自动更改。`,
};

/** From seven, Sprinter already chosen: how many it takes is not decided, so we check. */
const SPRINTER_CHOSEN = {
  ko: (n) => `캐리어 ${n}개가 스프린터에 실리는지는 개수와 크기를 보고 담당자가 확인해 드립니다.`,
  en: (n) => `Our team checks the number and sizes to confirm that ${n} suitcases fit in the Sprinter.`,
  ja: (n) => `スーツケース${n}個がスプリンターに載るかは、個数とサイズをもとに担当者が確認します。`,
  zh: (n) => `${n}个行李箱能否放入Sprinter，工作人员会根据数量和尺寸确认。`,
};

const BUS = {
  ko: '버스는 캐리어 적재 협의 가능합니다.',
  en: 'Bus: luggage count negotiable.',
  ja: 'バスは積載数を相談できます。',
  zh: '巴士的行李数量可协商。',
};

/**
 * One line under the suitcase counters.
 * @param {{ lang?: string, total: number, vehicle?: string }} input
 * @returns {string}
 */
export function luggageAdvice({ lang, total, vehicle }) {
  const l = lang === 'ko' || lang === 'ja' || lang === 'zh' ? lang : 'en';
  if (vehicle === 'bus') return BUS[l];
  if (!needsSprinterForLuggage(total)) return FITS[l];
  return vehicle === 'sprinter' ? SPRINTER_CHOSEN[l](total) : SUGGEST[l](total);
}

/** Answer manual, entry CAR-3. */
export const LUGGAGE_MANUAL = {
  ko: '스타리아 9인승에는 28인치 캐리어를 6개까지 실을 수 있고, 7개부터는 스프린터를 권해 드립니다. 스타리아 7인승을 고르시거나, 크기가 다른 가방이 섞여 있거나, 캐리어가 아주 많으면 개수와 크기(인치)를 알려 주세요. 담당자가 확인하겠습니다.',
  en: 'The Staria 9-seat takes up to 6 suitcases of 28 inches, and from 7 we recommend the Sprinter. If you choose the Staria 7-seat, have bags of mixed sizes or have a great many suitcases, please send us the number and sizes in inches and our team will check.',
  ja: 'スタリア9人乗りには28インチのスーツケースを6個まで載せられ、7個以上はスプリンターをおすすめします。スタリア7人乗りをお選びの場合、大きさの違うお荷物がある場合、スーツケースがとても多い場合は、個数と大きさ（インチ）をお知らせください。担当者が確認します。',
  zh: 'Staria 9座最多可放6个28英寸行李箱，7个起建议选择Sprinter。如果您选择Staria 7座、行李大小不一或行李箱非常多，请告诉我们数量和尺寸（英寸），工作人员会确认。',
};

/** Site chat prompt line. */
export const LUGGAGE_CHAT_LINE = `- Luggage: the Staria 9-seat takes up to ${STARIA9_LARGE_BAGS} suitcases of 28 inches. From ${SPRINTER_FROM_BAGS} suitcases recommend the Sprinter — a recommendation only, the guest chooses the vehicle. Never state a number for the Staria 7-seat, for mixed bag sizes or for the Sprinter: ask how many suitcases and what sizes, and say our team will check`;

/** Suitcases of every size together. */
export function luggageTotal(luggage) {
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  return n(luggage?.small) + n(luggage?.medium) + n(luggage?.large);
}

/** Car that fits a party: by guests first, then by suitcases. Name and price must both come from this one answer. */
export function carForParty({ pax = 0, bags = 0 } = {}) {
  if (pax > GUEST_CAP.sprinter) return 'bus';
  return pax > STARIA_GUEST_CAP || needsSprinterForLuggage(bags) ? 'sprinter' : 'staria';
}
const CAR_NAME = {
  sprinter: { ko: '스프린터', en: 'Sprinter', ja: 'スプリンター', zh: 'Sprinter' },
  bus: { ko: '대형버스', en: 'large bus', ja: '大型バス', zh: '大巴' },
};
const STARIA_NAMES = [
  [/7[~–〜]9인승 (?:스타리아|코코트립 차량)/g, 'ko'],
  [/7[~–〜]9 seat Staria/g, 'en'],
  [/7[~–〜]9人乗り(?:スタリア)?/g, 'ja'],
  [/7[~–〜]9座Staria/g, 'zh'],
];

/** Plan texts name the "7–9 seat Staria". A party it cannot take reads the car that does. */
export function nameCarForParty(text, { pax = 0, bags = 0 } = {}) {
  const car = carForParty({ pax, bags });
  if (car === 'staria') return text;
  return STARIA_NAMES.reduce((out, [pattern, l]) => out.replace(pattern, CAR_NAME[car][l]), text);
}

/** Plan page, airport card: one line for a group or heavy luggage. */
export function groupCarLine({ lang, bags, pax }) {
  const line = {
    en: `🧳 ${bags} suitcases / ${pax} pax — we recommend a CocoTrip charter (7–9 seat Staria). Korean taxis seat 4 and fit only 1-2 large bags.`,
    ja: `🧳 荷物${bags}個 / ${pax}名 — CocoTripチャーター（7〜9人乗りスタリア）をおすすめします。韓国のタクシーは4人乗りで、大きな荷物は1-2個まで。`,
    zh: `🧳 ${bags}件行李 / ${pax}人 — 建议CocoTrip包车（7–9座Staria）。韩国出租车限乘4人，仅能放1-2件大行李。`,
  };
  return nameCarForParty(line[lang] || line.en, { pax, bags });
}
