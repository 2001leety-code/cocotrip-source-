/**
 * Airport + lodging text → the row of `airport_transfer_prices` (pricing spec) that covers it.
 * Only pairs the price table names. Anything else → null, and the screen then shows no amount
 * (Astra 2026-12-23: Gimhae → Busan showed the Incheon → Seoul price).
 *
 * The lodging text alone decides. The plan's first city is never used in its place: a Seoul trip can start
 * with a night in Incheon, a Busan trip with one in Gyeongju (Astra 2026-12-23, round 2).
 *
 * Gimpo, Jeju and Sokcho have rows whose amount differs from the /charter screen (support-manual-prices.js
 * HELD_PRICES), so they are left out here too until the two agree.
 */
const SEOUL = /서울|seoul|ソウル|首尔|首爾/i;
const BUSAN = /부산|busan|釜山/i;
/** @type {Array<[string, RegExp]>} */
const SEOUL_ZONES = [
  ['seoul-gangnam', /강남|잠실|송파|gangnam|jamsil|songpa|江南|蚕室|蠶室|松坡/i],
  ['seoul-central', /명동|홍대|홍익대|종로|용산|이태원|myeong-?dong|hongdae|jongno|yongsan|itaewon|明洞|弘大|鍾路|鐘路|钟路|龍山|龙山|梨泰院/i],
];
/** @type {Array<[string, RegExp]>} */
const OTHER_ZONES = [
  ['busan', BUSAN],
  ['suwon-yongin', /수원|용인|suwon|yongin|水原|龍仁|龙仁/i],
  ['gapyeong-nami', /가평|남이섬|gapyeong|nami island|加平|南怡/i],
  ['chuncheon', /춘천|chuncheon|春川/i],
  ['pyeongchang-yongpyong', /평창(?!동)|용평|알펜시아|pyeongchang(?!-?dong)|yongpyong|alpensia|平昌|龍平|龙平/i],
  ['gangneung-sokcho', /강릉|gangneung|江陵/i],
];
// Places outside the table. "명동" and "강남" are street names in other cities too.
// Not places here: 해운대구 (대구), 세종대로 in Seoul (세종), 송도 beach in Busan.
const ELSEWHERE = /인천|영종|운서|송도국제|송도동|경기|강원|충청|충북|충남|전라|전북|전남|경상|경북|경남|제주|(?<!운)대구|대전|광주|울산|세종(?!대로|로|문화|호텔)|김포|고양|성남|안양|부천|파주|분당|판교|과천|광명|의정부|원주|제천|충주|군산|목포|진주|익산|순천|거제|통영|구미|경주|전주|여수|포항|창원|김해|양산|속초|천안|청주|incheon|yeongjong|unseo|songdo|gyeonggi|gangwon|jeju|daegu|daejeon|gwangju|ulsan|sejong(?!-?(?:daero|ro)|\s?hotel)|gimpo|goyang|seongnam|paju|gyeongju|jeonju|yeosu|pohang|changwon|gimhae|sokcho|cheonan|cheongju|bundang|pangyo|gwacheon|gwangmyeong|uijeongbu|wonju|jecheon|chungju|gunsan|mokpo|jinju|iksan|suncheon|geoje|tongyeong|gumi|仁川|永宗|松島|松岛|京畿|江原|済州|济州|大邱|大田|光州|蔚山|金浦|慶州|庆州|全州|麗水|丽水|束草/i;

// The four Seoul districts of the table by their full name; no other city has them. 평창동 is in 종로구, not in 평창.
const SEOUL_ONLY_GU = /강남구|송파구|종로구|용산구|gangnam-?gu|songpa-?gu|jongno-?gu|yongsan-?gu|(?:江南|松坡|鍾路|鐘路|钟路|龍山|龙山)[区區]/i;
const cityOf = (place) => find(OTHER_ZONES.filter(([zone]) => zone !== 'pyeongchang-yongpyong'), place);

const airportCode = (airport) => (/^[A-Za-z]{3}/.exec(String(airport || '').trim()) || [''])[0].toUpperCase();
const find = (zones, place) => zones.find(([, words]) => words.test(place))?.[0] ?? null;
/** The planner's own area keys (WizardForm/zoneData.ts), sent when the guest has no hotel yet, and the same single word typed by a guest. */
const PLAN_AREAS = {
  myeongdong: 'seoul-central', hongdae: 'seoul-central', itaewon: 'seoul-central', jongno: 'seoul-central',
  gangnam: 'seoul-gangnam', jamsil: 'seoul-gangnam',
  haeundae: 'busan', gwangalli: 'busan', seomyeon: 'busan', nampo: 'busan',
};
const planArea = (place) => {
  const word = place.trim().toLowerCase();
  return Object.hasOwn(PLAN_AREAS, word) ? PLAN_AREAS[word] : null;
};

/**
 * The text itself must say Seoul, or name one of those districts. 명동, 강남 or 용산 alone is not enough: many cities
 * have one (원주 명동, 原州 明洞, 광명동). Then the guide shows no Seoul amount or train rather than a wrong one.
 */
const inSeoul = (place) => planArea(place)?.startsWith('seoul-') || SEOUL_ONLY_GU.test(place) || (SEOUL.test(place) && !ELSEWHERE.test(place) && !cityOf(place));

/**
 * @param {{ airport?: string, lodging?: string }} input
 * @returns {string | null}
 */
export function airportPriceZone({ airport, lodging } = {}) {
  const code = airportCode(airport);
  const place = String(lodging || '');
  const area = planArea(place);
  if (code === 'PUS') return area === 'busan' || (BUSAN.test(place) && !SEOUL.test(place) && !ELSEWHERE.test(place)) ? 'busan-metro' : null;
  if (code !== 'ICN') return null;
  if (area) return area;
  if (inSeoul(place)) return find(SEOUL_ZONES, place);
  return SEOUL.test(place) ? null : find(OTHER_ZONES, place);
}

/** The AREX, airport-bus and taxi numbers of the guide are Incheon → Seoul only. */
export function isIncheonToSeoul({ airport, lodging } = {}) {
  if (airportCode(airport) !== 'ICN') return false;
  return inSeoul(String(lodging || ''));
}
