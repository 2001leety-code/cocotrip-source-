/**
 * Airport + lodging text → the row of `airport_transfer_prices` (pricing spec) that covers it.
 * Only pairs the price table names. Anything else → null, and the screen then shows no amount
 * (Astra 2026-12-23: Gimhae → Busan showed the Incheon → Seoul price).
 *
 * Gimpo, Jeju and Sokcho have rows whose amount differs from the /charter screen (support-manual-prices.js
 * HELD_PRICES), so they are left out here too until the two agree.
 */
/** @type {Array<[string, RegExp]>} */
const ICN_ZONES = [
  ['busan', /부산|busan|釜山/i],
  ['suwon-yongin', /수원|용인|suwon|yongin|水原|龍仁|龙仁/i],
  ['gapyeong-nami', /가평|남이섬|gapyeong|nami island|加平|南怡/i],
  ['chuncheon', /춘천|chuncheon|春川/i],
  ['pyeongchang-yongpyong', /평창|용평|알펜시아|pyeongchang|yongpyong|alpensia|平昌|龍平|龙平/i],
  ['gangneung-sokcho', /강릉|gangneung|江陵/i],
  ['seoul-gangnam', /강남|잠실|송파|gangnam|jamsil|songpa|江南|蚕室|蠶室|松坡/i],
  ['seoul-central', /명동|홍대|홍익대|종로|용산|이태원|myeong-?dong|hongdae|jongno|yongsan|itaewon|明洞|弘大|鍾路|鐘路|钟路|龍山|龙山|梨泰院/i],
];
const SEOUL = /서울|seoul|ソウル|首尔|首爾/i;
const BUSAN = ICN_ZONES[0][1];

const airportCode = (airport) => (/^[A-Za-z]{3}/.exec(String(airport || '').trim()) || [''])[0].toUpperCase();

/**
 * @param {{ airport?: string, lodging?: string, city?: string }} input city = the first city of the plan
 * @returns {string | null}
 */
export function airportPriceZone({ airport, lodging, city } = {}) {
  const code = airportCode(airport);
  const place = String(lodging || '');
  const inBusan = BUSAN.test(place) || (BUSAN.test(String(city || '')) && !SEOUL.test(place));
  if (code === 'PUS') return inBusan ? 'busan-metro' : null;
  if (code !== 'ICN') return null;
  if (inBusan) return 'busan';
  const zone = ICN_ZONES.find(([, words]) => words.test(place))?.[0] ?? null;
  // "명동" is also a street in other cities: a Seoul row needs Seoul in the address, or a plan that starts in Seoul.
  return zone?.startsWith('seoul-') && city && !SEOUL.test(`${place} ${city}`) ? null : zone;
}

/** The AREX and airport-bus rows of the guide are Incheon → Seoul only. */
export function isIncheonToSeoul({ airport, lodging, city } = {}) {
  if (airportCode(airport) !== 'ICN') return false;
  const zone = airportPriceZone({ airport, lodging, city });
  if (zone) return zone.startsWith('seoul-');
  return SEOUL.test(String(lodging || '')) || SEOUL.test(String(city || ''));
}
