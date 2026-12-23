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

// Without "Seoul" in the text, a Seoul area counts only as a word of its own ("Hotel Myeongdong", not 광명동 or
// Gwangmyeong-dong), and never inside a street address or beside another city: 명동길 and 강남로 exist in many cities.
const SEOUL_ONLY_GU = /강남구|송파구|종로구|용산구|gangnam-gu|songpa-gu|jongno-gu|yongsan-gu/i;
const STREET_OR_CITY = /(?:길|로|-gil|-ro)(?![가-힣a-z])|(?:시|군|도)(?![가-힣])|-(?:si|gun|do)\b/i;
const ownWord = (words) => new RegExp(`(?<![가-힣a-z光])(?:${words.source})`, 'i');
const nearSeoul = (place) => (SEOUL_ONLY_GU.test(place) || !STREET_OR_CITY.test(place)) && !ELSEWHERE.test(place)
  ? find(SEOUL_ZONES.map(([zone, words]) => [zone, ownWord(words)]), place) : null;

// "DoubleTree by Hilton Seoul Pangyo", 부산 서울호텔: Seoul is only a part of the name.
const notSeoul = (place) => ELSEWHERE.test(place) || find(OTHER_ZONES, place) !== null;

const airportCode = (airport) => (/^[A-Za-z]{3}/.exec(String(airport || '').trim()) || [''])[0].toUpperCase();
const find = (zones, place) => zones.find(([, words]) => words.test(place))?.[0] ?? null;

/**
 * @param {{ airport?: string, lodging?: string }} input
 * @returns {string | null}
 */
export function airportPriceZone({ airport, lodging } = {}) {
  const code = airportCode(airport);
  const place = String(lodging || '');
  const inSeoul = SEOUL.test(place);
  if (code === 'PUS') return BUSAN.test(place) && !inSeoul && !ELSEWHERE.test(place) ? 'busan-metro' : null;
  if (code !== 'ICN') return null;
  if (inSeoul) return notSeoul(place) ? null : find(SEOUL_ZONES, place);
  return find(OTHER_ZONES, place) ?? nearSeoul(place);
}

/** The AREX, airport-bus and taxi numbers of the guide are Incheon → Seoul only. */
export function isIncheonToSeoul({ airport, lodging } = {}) {
  if (airportCode(airport) !== 'ICN') return false;
  const zone = airportPriceZone({ airport, lodging });
  if (zone) return zone.startsWith('seoul-');
  const place = String(lodging || '');
  return SEOUL.test(place) && !notSeoul(place);
}
