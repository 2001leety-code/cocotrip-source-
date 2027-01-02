/**
 * 문의에 견적을 저절로 보낼까, 채워 두고 사람이 누르게 할까, 되물을까 (운영자 2027-01-02 "전시스템 자동화하랬자나").
 * 읽고 셈해서 말하기만 한다: 저장, 발송, 통신은 부르는 쪽이 한다. 글에서 사실을 읽는 것은 auto-quote-read.js.
 *
 * 나누는 기준: 사이트가 이미 사람 없이 파는 값만 저절로 나간다(auto). 그 밖의 견적 문의는 다 채워 두고 한 번 눌러 보낸다(press).
 * 빠진 것만 없으면 되는 글은 한 번 되묻는다(ask). 견적 문의가 아니거나 물어도 모르는 글은 사람이 읽는다(person).
 * 금액은 결제 서버와 같은 함수가 센다. 손님 글에 적힌 금액은 어디에도 쓰지 않는다.
 */
import { charterExtrasKrw, deriveNightFromPickup } from './charter-extras.js';
import { HOLIDAYS_THROUGH, PUBLIC_HOLIDAYS, isClosedDay } from './closed-days.js';
import { isAfterCourseSeason } from './course-season.js';
import { addDays } from './day-blocks.js';
import { depositOf } from './deposit-quote.js';
import { FAR_TRANSFER, airportRouteKrw, farKmKrw } from './far-fare.js';
import { resolveLineItemKrw } from './resolve-line-item.js';
import { fourTierStariaKRW, resolveTransferCheckoutKrw } from './charter-transfer-price.js';
import { inSeoul } from './seoul-area.js';
import { kstDatePlusDays } from './calendar-date.js';
import { STARIA9_LARGE_BAGS } from '../../src/lib/luggageAdvice.js';
import { STARIA_GUEST_CAP } from '../../src/lib/passengerCap.js';

export const AUTO_QUOTE = Object.freeze({
  vehicle: 'staria_9', maxGuests: STARIA_GUEST_CAP, maxBags: STARIA9_LARGE_BAGS, minDaysAhead: 4, maxDaysAhead: 300,
  maxTrips: 3, maxStops: 2, stopMinutes: 30, minTotalKRW: 30_000, maxTotalKRW: 1_500_000, depositPercent: 20,
  payHours: 48, payBeforeRideHours: 72, payAtLeastHours: 12,
});
const HOUR = 3_600_000;

// ── 어디인가 ──
// 값이 정해진 곳의 이름만. 비슷한 이름은 넣지 않는다: 모르는 곳은 주소로 재거나 사람이 본다.
const AIRPORTS = {
  ICN: /\bicn\b|incheon(?: int(?:'?l|ernational)?)?(?: airport)?,?(?: int(?:'?l|ernational)?)? ?(?:airport|terminal|t ?[12]\b)|인천 ?(?:국제)?공항|仁川(?:国際|國際|国际)?(?:空港|机场|機場)/i,
  GMP: /\bgmp\b|gimpo(?: int(?:'?l|ernational)?)? airport|김포 ?(?:국제)?공항|金浦(?:国際|國際|国际)?(?:空港|机场|機場)/i,
  PUS: /\bpus\b|(?:gimhae|busan)(?: int(?:'?l|ernational)?)? airport|(?:김해|부산) ?(?:국제)?공항|(?:金海|釜山)(?:国際|國際|国际)?(?:空港|机场|機場)/i,
  TAE: /\btae\b|daegu(?: int(?:'?l|ernational)?)? airport|대구 ?(?:국제)?공항|大邱(?:国際|國際|国际)?(?:空港|机场|機場)/i,
  CJJ: /\bcjj\b|cheongju(?: int(?:'?l|ernational)?)? airport|청주 ?(?:국제)?공항|清州(?:国際|國際|国际)?(?:空港|机场|機場)/i,
  MWX: /\bmwx\b|muan(?: int(?:'?l|ernational)?)? airport|무안 ?(?:국제)?공항|(?:務安|务安)(?:国際|國際|国际)?(?:空港|机场|機場)/i,
  KWJ: /\bkwj\b|gwangju airport|광주 ?공항|光州(?:空港|机场|機場)/i,
  RSU: /\brsu\b|yeosu airport|여수 ?공항|(?:麗水|丽水)(?:空港|机场|機場)/i,
  USN: /\busn\b|ulsan airport|울산 ?공항|蔚山(?:空港|机场|機場)/i,
};
const STATION = /\b(?:station|terminal|port|pier)\b|역$|역 |터미널|항구|駅|ターミナル|港|站|码头|碼頭/i;
const ANY_AIRPORT = /\bairport\b|공항|空港|机场|機場/i;
const AIRPORT_REST = /\b(?:international|int'?l|airport|terminal|t ?[12]|arrivals?|departures?|hall|the|from|to|at|in|south|korea|seoul|busan|[a-z]{3}(?=[)]))\b|제 ?\d|국제|공항|터미널|第 ?\d|国際|國際|国际|空港|机场|機場|ターミナル|航站[楼樓]|号|號|韓国|韩国|韓國/gi;
const CITIES = {
  SEL_METRO: /\b(?:myeong-?dong|hong-?dae|hongik|jongno|insa-?dong|bukchon|gwanghwamun|dongdaemun|namdaemun|euljiro|itaewon|yongsan|mapo|yeouido|seongsu|seoul station)\b|명동|홍대|종로|인사동|북촌|광화문|동대문|남대문|을지로|이태원|용산|마포|여의도|성수|서울역|明洞|弘大|ホンデ|鍾路|钟路|仁寺洞|北村|光化門|光化门|東大門|东大门|南大門|南大门|梨泰院|龍山|龙山|麻浦|汝矣島|汝矣岛|聖水|圣水|ソウル駅|首尔站/i,
  SEL_GANGNAM: /\b(?:gangnam|jamsil|songpa|seocho)\b|강남|잠실|송파|서초|江南|カンナム|蚕室|松坡|瑞草/i,
  BUS_METRO: /\b(?:busan|haeundae|gwangalli|gwangan|seomyeon|nampo(?:-?dong)?|centum(?: city)?|gamcheon)\b|부산|해운대|광안리|서면|남포동|센텀|釜山|海雲台|海云台|広安里|广安里|西面|南浦洞/i,
  SUWON: /\b(?:suwon|yongin|everland)\b|수원|용인|에버랜드|水原|龍仁|龙仁|エバーランド|爱宝乐园/i,
  GAPYEONG: /\b(?:gapyeong|nami(?: island)?)\b|가평|남이섬|加平|南怡[島岛]|ナミソム/i,
  CHUNCHEON: /\bchuncheon\b|춘천|春川/i, PYEONGCHANG: /\b(?:pyeong-?chang|yong-?pyong|alpensia)\b|평창|용평|알펜시아|平昌|龍平|龙平|アルペンシア/i,
  GANGNEUNG: /\bgangneung\b|강릉|江陵/i, SOKCHO: /\b(?:sokcho|seoraksan)\b|속초|설악산|束草|雪岳山/i, GYEONGJU: /\bgyeongju\b|경주|慶州|庆州/i, JEONJU: /\bjeonju\b|전주|全州/i,
  ANDONG: /\b(?:andong|hahoe)\b|안동|하회|安東|安东/i, YEOSU: /\byeosu\b|여수|麗水|丽水/i, DAMYANG: /\bdamyang\b|담양|潭陽|潭阳/i, DAEGU: /\bdaegu\b|대구|大邱/i, DAEJEON: /\bdaejeon\b|대전|大田/i,
};
const SEOUL_ONLY = /\bseoul\b|서울|ソウル|首尔|首爾/i;
// 이름이 표에 있는 곳과 겹쳐도 다른 곳이다.
const ELSEWHERE = /\b(?:vivaldi|high ?1|muju|jeju|gijang|osiria|incheon(?! ?(?:int|airport|terminal|t ?[12]))|paju|pyeongtaek|gimpo(?! ?(?:int|airport)))\b|비발디|하이원|무주|제주|기장|오시리아|파주|평택|済州|济州|濟州|茂朱/i;
// 어느 집인지, 어느 호텔인지 없는 말.
const NOWHERE = /^(?:(?:our|my|the|a|from|to|at|in|hotel|airbnb|guest ?house|hostel|accommodation|apartment|home|house|airport|city|centre|center|downtown|korea|south|supermarket|super market|ski|rental|shop|store|restaurant|mart|convenience)[ ,.-]*)+$|^(?:호텔|숙소|공항|시내|집|ホテル|空港|宿|自宅|市内|酒店|宾馆|賓館|机场|機場|市区|民宿)$/i;

/** 손님이 적은 곳. key = 가격표 코드, area = 시만 알아 어느 동네인지 물어야 함, 둘 다 없으면 주소로 잴 곳. none = 적힌 것이 없음 */
/** 그날 투어가 쉬는가: 매주 쉬는 날이나 철이 끝난 코스. */
export const tourRests = (spec, type, date) => isClosedDay(type, date) || isAfterCourseSeason(spec, type, date);
export function placeOf(words) {
  const text = String(words || '').normalize('NFKC').trim();
  if (!text || NOWHERE.test(text)) return { none: true };
  const airport = Object.keys(AIRPORTS).filter((key) => AIRPORTS[key].test(text));
  if (airport.length > 1) return { many: true };
  // "Grand Hyatt Incheon Airport" 는 공항 옆의 호텔이다. 공항 이름과 터미널만 적었을 때만 공항 값이다.
  if (airport.length) return /[\p{L}]/u.test(text.replace(new RegExp(AIRPORTS[airport[0]].source, 'gi'), ' ').replace(AIRPORT_REST, ' ')) ? {} : { key: airport[0], airport: true };
  if (ANY_AIRPORT.test(text) || ELSEWHERE.test(text)) return {};
  const city = Object.keys(CITIES).filter((key) => CITIES[key].test(text));
  if (city.length > 1) return { many: true };
  if (city.length) return { key: city[0], ...(namesOnly(text, CITIES[city[0]]) ? {} : { loose: true }) };
  // "Grand Hyatt Seoul" 은 어느 동네인지 모를 뿐 어디인지는 적은 것이다. 다시 묻지 않는다.
  return SEOUL_ONLY.test(text) ? namesOnly(text, SEOUL_ONLY) ? { key: 'SEL_METRO', area: true } : {} : {};
}
/** 동네 이름에 아는 말만 붙었는가. 모르는 이름은 동네에 있는 호텔 하나일 때만 믿는다: "Hilton Busan" 은 시내가 아니고, "Pyeongchang-dong" 은 평창이 아니고, "Hongik University Sejong Campus" 는 홍대가 아니다. */
const PLACE_REST = /\b(?:our|my|the|a|in|at|near|from|to|area|station|beach|island|street|district|city|resort|ski|south|korea|(?:gang|gyeong)[a-z]*-?(?:do|gu)|(?:jung|mapo|jongno|yongsan|gangnam|songpa|seocho|haeundae|suyeong)-gu|-?dong|exit|downtown)\b|駅|站|エリア|地区|地區|市|区|區|スキー(?:場|リゾート)?|滑雪场|滑雪場|度假村|リゾート|の|的|附近|近く|韓国|韩国|韓國|한국/gi;
const LODGE = /\b(?:hotel|airbnb|guest ?-?house|hostel|accommodation|apartment|residence|inn|stay|suites?)\b|ホテル|旅館|酒店|宾馆|賓館|民宿|饭店|飯店|호텔/gi;
const NOT_THERE = /\b(?:universit\w*|campus|college|branch|outlets?|mall|adventure|world|hospital|temple|museum|factory)\b|大学|大學|校区|校區|キャンパス|支店|分店|병원|大樓/i;
/** 표에 값이 없는 다른 도시. 동네 이름과 함께 있으면 그 도시의 집이다: "Hotel Haeundae Ulsan", "our hotel in Jongno, Cheonan". */
const OTHER_CITY = /\b(?:ulsan|changwon|masan|jinju|pohang|gumi|cheonan|asan|cheongju|chungju|sejong|iksan|gunsan|mokpo|suncheon|gwangju|gimhae|yangsan|geoje|tongyeong|osan|hwaseong|dongtan|hanam|seongnam|bundang|goyang|ilsan|bucheon|anyang|ansan|siheung|guri|namyangju|uijeongbu|songdo|cheongna|icheon|yangpyeong|wonju|jecheon|donghae|samcheok|taebaek|jeongseon|boryeong|gongju|buyeo|gochang|namhae)\b|蔚山|昌原|晋州|晉州|浦項|浦项|天安|清州|忠州|世宗|光州|金海|順天|顺天|木浦|城南|高陽|高阳|富川|松島|松岛|利川|原州|울산|창원|진주|포항|천안|청주|세종|광주|김해|성남|고양|부천|송도|이천|원주/i;
function namesOnly(text, table) {
  // "Andong Hotel, Seoul", "Hotel Gyeongju Seoul": 다른 도시의 이름을 단 서울의 집이다.
  if (OTHER_CITY.test(text) || (SEOUL_ONLY.test(text) && ![SEOUL_ONLY, CITIES.SEL_METRO, CITIES.SEL_GANGNAM].includes(table)) || (/\bbusan\b|釜山|부산/i.test(text) && table !== CITIES.BUS_METRO)) return false;
  const found = text.match(new RegExp(table.source, 'gi')) || [];
  const wide = found.every((name) => CITY_WIDE.test(name.trim()));
  let rest = text.replace(new RegExp(table.source, 'gi'), ' \u0000 ');
  if (/\u0000 *-? *(?:dong\b|洞|동)/i.test(rest) && found.some((name) => /^(?:pyeong-?chang|平昌|평창)$/i.test(name.trim()))) return false;
  const lodges = (rest.match(LODGE) || []).length;
  rest = rest.replace(LODGE, ' ').replace(new RegExp(`${SEOUL_ONLY.source}|\\bbusan\\b|釜山|부산`, 'gi'), ' ').replace(PLACE_REST, ' ').replace(/[\u0000()（）,，、.'’&-]/g, ' ').trim();
  if (NOT_THERE.test(text) || lodges > 1) return false;
  if (!rest) return true;
  return lodges === 1 && !wide && rest.split(/\s+/).length <= 3 && rest.length <= 30;
}

/** 한 칸에 적힌 동네 이름이 둘 이상인가("明洞弘大"). 시의 이름은 세지 않는다. */
function twoNames(words) {
  const flat = String(words || '').normalize('NFKC').toLowerCase();
  const found = [...Object.values(CITIES), ELSEWHERE].flatMap((table) => [...flat.matchAll(new RegExp(table.source, 'gi'))].map(([name]) => name.replace(/[ -]/g, '')));
  return new Set(found.filter((name) => !CITY_WIDE.test(name))).size > 1;
}

/** 우리가 이름을 아는 곳(auto-quote-local.js). */
export const KNOWN_PLACES = [...Object.values(AIRPORTS), ...Object.values(CITIES), SEOUL_ONLY, ELSEWHERE, OTHER_CITY];

/** 글에는 있는데 아무 이동에도 쓰이지 않은 이름. 같은 요금 구역이라도 다른 곳이면 들르는 곳을 빠뜨린 것일 수 있다(홍대와 명동). */
const CITY_WIDE = /^(?:seoul|busan|서울|부산|ソウル|首尔|首爾|釜山)$/i;
function forgottenPlace(text, used) {
  const flat = (value) => String(value || '').normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
  const tables = [...Object.values(AIRPORTS), ...Object.values(CITIES), SEOUL_ONLY, ELSEWHERE];
  const known = used.map(flat).filter(Boolean);
  const wide = (name) => { const keys = (value) => Object.keys(CITIES).filter((key) => CITIES[key].test(value)).map((key) => key.slice(0, 3)).concat(SEOUL_ONLY.test(value) ? ['SEL'] : []); return keys(name).some((key) => known.some((words) => keys(words).includes(key))); };
  const whole = flat(text);
  return tables.some((table) => [...whole.matchAll(new RegExp(table.source, 'gi'))].some(([name]) => !known.some((words) => words.includes(name)) && !(CITY_WIDE.test(name) && wide(name))));
}

// ── 사이트에서 파는 하루 투어 ──
// 출발 시각은 투어 안내(src/data/tours.ts)와 같다. DMZ 는 안내에 시각이 없어 손님과 정한다(기본 출발 시각).
const TOURS = [
  { type: 'charter_seoul_city', id: 'tour-seoul-city', start: '09:00', from: 'seoul', name: /\bseoul (?:city )?(?:full-?day |day |private )*tour|서울 ?(?:시내 ?)?투어|ソウル(?:市内)?(?:1日)?(?:観光)?ツアー|首尔(?:市区)?(?:一日游|包车游)/i },
  { type: 'charter_dmz', id: 'tour-dmz', start: '09:00', from: 'seoul', name: /\bdmz\b/i },
  { type: 'charter_danyang', id: 'tour-danyang', start: '07:00', from: 'seoul', name: /\bdanyang\b|단양|丹陽|丹阳/i },
  { type: 'charter_nami_chuncheon', id: 'tour-nami-chuncheon', start: '08:00', from: 'seoul', name: /\bnami\b.*\bchuncheon\b|남이섬.*춘천|南怡[島岛].*春川/i },
  { type: 'charter_seoraksan', id: 'tour-seoraksan-sokcho', start: '07:30', from: 'seoul', name: /\bseoraksan\b|설악산|雪岳山/i },
  { type: 'charter_suwon', id: 'tour-suwon-folk-village', start: '09:00', from: 'seoul', name: /\bsuwon\b.*\bfolk village\b|수원.*민속촌|水原.*民俗村/i },
  { type: 'charter_majang', id: 'tour-majang-lake', start: '09:00', from: 'seoul', name: /\bmajang\b|마장호수|馬場湖|马场湖/i },
  { type: 'charter_winter_snow', id: 'tour-winter-snow', start: '10:00', from: 'seoul', name: /\bwinter snow\b|겨울 ?눈|冬季雪/i },
  { type: 'charter_gyeongju_seoul', id: 'tour-gyeongju', start: '06:00', from: 'seoul', name: /\bgyeongju\b|경주|慶州|庆州/i },
  { type: 'charter_gyeongju_busan', id: 'tour-gyeongju-busan', start: '09:00', from: 'busan', name: /\bgyeongju\b|경주|慶州|庆州/i },
  { type: 'charter_busan', id: 'tour-busan-day', start: '09:00', from: 'busan', name: /\bbusan (?:city )?(?:full-?day |day |private )*tour|부산 ?(?:시내 ?)?투어|釜山(?:市内)?(?:1日)?(?:観光)?ツアー|釜山(?:市区)?(?:一日游)/i },
];
export const AUTO_TOURS = Object.freeze(TOURS.map(({ type, id, start }) => ({ type, id, start })));
const TOUR_TAIL = /^(?: (?:island|lake|city|folk village|and|private|full-?day|half-?day|one-?day|day|trip))*(?: tours?)|^(?:の|的)?(?:1日|一日|日帰り)?(?:ツアー|観光|游|遊|观光|觀光)/i;
/** 글에 적힌 투어 이름 한 조각. 이름 바로 곁에 투어라는 말이 있거나 이름이 그 자체로 투어일 때만. */
export function tourNamed(text) {
  for (const { name } of TOURS) {
    for (const found of text.matchAll(new RegExp(name.source, 'gi'))) {
      const tail = TOUR_TAIL.exec(text.slice(found.index + found[0].length))?.[0] || '';
      if (tail || /tour|ツアー|游|투어/i.test(found[0]) || /\btours? (?:of|to|in|at|around) (?:the )?$/i.test(text.slice(0, found.index))) return found[0] + tail;
    }
  }
  return '';
}
const PICKUP_CITY = { SEL_METRO: 'seoul', SEL_GANGNAM: 'seoul', BUS_METRO: 'busan' };

// ── 값 ──
const AIRPORT_PRODUCT = {
  'ICN→SEL_METRO': 'seoul_central', 'ICN→SEL_GANGNAM': 'seoul_gangnam', 'ICN→SUWON': 'suwon_yongin', 'ICN→GAPYEONG': 'gapyeong_nami', 'ICN→CHUNCHEON': 'chuncheon',
  'ICN→PYEONGCHANG': 'pyeongchang_yongpyong', 'ICN→SOKCHO': 'sokcho', 'ICN→GANGNEUNG': 'gangneung', 'ICN→BUSAN': 'busan',
  'PUS→BUS_METRO': 'busan_metro', 'GMP→SEL_METRO': 'gimpo_seoul_central', 'GMP→SEL_GANGNAM': 'gimpo_seoul_gangnam',
};
// 같은 도시가 가격표에 두 이름으로 있다.
const names = (key) => (key === 'BUS_METRO' ? ['BUS_METRO', 'BUSAN'] : key === 'SEL_GANGNAM' ? ['SEL_GANGNAM', 'SEL_METRO'] : [key]);
const pairsOf = (a, b) => names(a).flatMap((x) => names(b).map((y) => [x, y]));
const OPTS = (flags) => ({ transferEnabled: flags.transferEnabled, discountV2: flags.discountV2 });

/**
 * 한 번 이동의 값. 표에 있는 길은 사이트가 파는 값 그대로, 나머지는 잰 길(route)로 센다.
 * @param {object} spec 가격표
 * @param {{ from: object, to: object, stops: number, time: string, childSeats: number, route?: { km: number, ends: { origin: object, dest: object } }|null }} trip
 * @param {{ transferEnabled: boolean, discountV2: boolean }} flags 사이트 결제와 같은 스위치
 * @returns {{ way: 'table'|'address', totalKRW: number, lines: Array<{ key: string, krw: number }> }|null} null = 값을 말할 수 없다
 */
export function priceTrip(spec, { from, to, stops, time, childSeats, route = null }, flags) {
  const vehicle = AUTO_QUOTE.vehicle;
  const air = from.airport ? [from.key, to.key] : to.airport ? [to.key, from.key] : null;
  let core = null;
  let way = 'table';
  if (!stops && from.key && to.key && !(from.airport && to.airport)) {
    if (air) {
      const [, key] = pairsOf(...air).find(([a, b]) => AIRPORT_PRODUCT[`${a}→${b}`]) || [];
      const product = key && AIRPORT_PRODUCT[`${air[0]}→${key}`];
      core = product ? resolveLineItemKrw(spec, { productType: `airport_${product}`, vehicle }, OPTS(flags))
        : pairsOf(...air).map(([a, b]) => airportRouteKrw(spec, a, b)).find(Boolean) || null;
    } else {
      const matrix = spec.distance_matrix || {};
      const pairs = pairsOf(from.key, to.key);
      const pair = pairs.find(([a, b]) => matrix[`${a}→${b}`]) || pairs.find(([a, b]) => matrix[`${b}→${a}`]);
      core = pair ? resolveLineItemKrw(spec, { productType: 'charter_transfer', originKey: pair[0], destKey: pair[1], tripType: 'oneway', vehicle }, OPTS(flags)) : null;
    }
  }
  if (core === null && route && Number.isFinite(route.km) && route.km > 0) {
    way = 'address';
    if (stops || !(air || inSeoul(route.ends.origin) || inSeoul(route.ends.dest))) {
      core = resolveTransferCheckoutKrw(spec, { originKey: from.key || '', destKey: to.key || '', tripType: 'oneway', vehicle }, flags.transferEnabled, { discountV2: flags.discountV2, routeKm: route.km, routeEnds: route.ends });
    } else {
      // 들르지 않는 공항·서울 편도: 사이트 화면(src/lib/charterFare.ts roadKmStariaKrw)과 같은 셈. 도시 이동에만 편도 5% 할인이 있다.
      const staria = farKmKrw(spec, route.km, from.airport ? from.key : air ? air[0] : undefined) ?? Math.min(fourTierStariaKRW(spec, route.km) ?? Infinity, FAR_TRANSFER.floor_krw);
      core = air ? staria : staria - Math.round((staria * 5) / 100);
    }
  }
  if (!Number.isSafeInteger(core) || core <= 0) return null;
  const night = time ? deriveNightFromPickup(time, spec) === true : false;
  const extras = charterExtrasKrw(spec, core, { vehicle, options: { childSeat: childSeats > 0, night } });
  const seats = extras.addons.reduce((all, item) => all + item.amountKRW, 0) * Math.max(1, childSeats);
  return { way, totalKRW: core + seats + extras.surchargeKRW, lines: [{ key: 'ride', krw: core }, ...(seats ? [{ key: 'childSeat', krw: seats }] : []), ...(extras.surchargeKRW ? [{ key: 'night', krw: extras.surchargeKRW }] : [])] };
}

/** 그날 탄 만큼 그날 낸다: 보증금을 날마다의 값에 맞춰 나눠 뺀다. 천 원 아래는 첫날에. 같은 날 두 번 타면 한 줄로 합한다. */
export function splitByDay(rides, depositKRW) {
  const days = [...new Set(rides.map((ride) => ride.date))].sort().map((date) => {
    const own = rides.filter((ride) => ride.date === date);
    return { date, place: own.map((ride) => ride.place).join(', ').slice(0, 40), krw: own.reduce((all, ride) => all + ride.krw, 0) };
  });
  const total = days.reduce((all, day) => all + day.krw, 0);
  const later = days.slice(1).map((day) => Math.floor((day.krw * (total - depositKRW)) / total / 1000) * 1000);
  return days.map(({ date, place }, i) => ({ date, place, balanceKRW: i ? later[i - 1] : total - depositKRW - later.reduce((all, krw) => all + krw, 0) }));
}

/** 낼 수 있는 기한: 보낸 때부터 48시간과 첫 픽업 72시간 전 가운데 이른 때. */
export const payByMs = (sentMs, date, time) => Math.min(sentMs + AUTO_QUOTE.payHours * HOUR, Date.parse(`${date}T${time || '00:00'}:00+09:00`) - AUTO_QUOTE.payBeforeRideHours * HOUR);

/** 까닭. 컨트롤에 그대로 보인다. */
export const AUTO_QUOTE_REASONS = Object.freeze({
  NOT_A_QUOTE: '값을 물은 글인지 확실하지 않아요', ASKED_ONCE: '한 번 되물었는데 아직 빠진 것이 있어요', UNKNOWN_RIDE: '어떤 차 이용인지 알 수 없어요',
  KOREAN: '한국어 문의예요', LANGUAGE: '견적 글이 없는 말이에요', HIRE: '여러 날이나 시간제로 쓰는 문의예요', GROUP: '8명부터는 차를 사람이 정해요', BAGS_MANY: '캐리어가 7개 이상이에요', BUS: '버스는 가격표가 없어요', VEHICLE: '다른 차를 말했어요', CHANGED: '바꾸거나 고쳐 달라는 말이 있어요', EACH: '한 사람마다라는 말이 있어요', VAGUE: '아직 확실하지 않다는 말이 있어요',
  GUIDE: '가이드나 통역을 찾아요', DISCOUNT: '값을 깎아 달라는 말이 있어요', ADVICE: '추천이나 일정을 물었어요', ROUND_TRIP: '왕복이나 기다리는 말이 있어요', MULTI_DAY: '며칠이라는 말이 있어요', PET: '동물이 함께 타요', BIG_ITEM: '큰 짐이 있어요',
  MONEY: '글에 금액이 적혀 있어요', CHILD_SEATS: '카시트가 2개 이상이에요', MORE_ASKED: '값 말고 물은 것이 더 있어요', MANY_TRIPS: '이동이 많아요', SAME_DAY: '같은 날 이동이 두 번이에요', MANY_STOPS: '들르는 곳이 많거나 오래 걸려요',
  DATE_RANGE: '며칠부터 며칠까지라고 적혀 있어요', MORE_DATES: '글에 다른 날짜가 더 있어요', MORE_TIMES: '글에 다른 시각이 더 있어요', DATE_OR: '날짜가 둘 가운데 하나예요', NUMBER_LEFT: '무엇인지 모르는 숫자가 남아 있어요', NUMBER: '숫자를 확실하게 읽지 못했어요', PEOPLE: '몇 명인지 글 안에서 서로 달라요', BAGS: '짐 개수가 글 안에서 서로 달라요', PLACE: '장소를 확실하게 읽지 못했어요', STOPS: '들르는 곳 이야기가 있는데 확실하게 읽지 못했어요', CHILD_SEAT: '카시트 이야기를 확실하게 읽지 못했어요',
  NO_ROUTE: '길이를 재지 못해 값을 못 냈어요', ADDRESS: '가격표에 없는 길이라 주소로 쟀어요', STOP_PLACE: '들르는 가게가 어디인지 몰라요', TOUR_PICKUP: '투어를 시작하는 곳이 달라요', TOUR_TIME: '투어 출발 시각과 다른 시각을 적었어요', TOUR_DROP: '투어가 끝나고 내릴 곳이 달라요', TWO_RIDES: '이동이 둘 이상이라 한 번 봐 주세요', ARRIVAL: '공항이 아닌 곳의 도착 시각이에요', TOUR_CLOSED: '그날은 투어가 쉬어요',
  PLACE_LOOSE: '어느 동네인지 확실하지 않아요. 곳과 금액을 한 번 봐 주세요',
  UNSURE: '글에 확실히 알아듣지 못한 말이 있어요. 손님 글을 한 번 봐 주세요',
  SOON: '출발이 너무 가까워요', FAR_AHEAD: '출발이 너무 멀어요', HOLIDAY: '설이나 추석 연휴예요', BLOCKED: '달력에서 막은 날이에요', BUSY: '그날 다른 예약이나 보낸 견적이 있어요', CALENDAR: '달력을 읽지 못했어요', SAME_GUEST: '같은 손님께 같은 날 견적이 이미 있어요', AMOUNT: '저절로 보내기에는 너무 적거나 큰 금액이에요',
  SENDER: '보낸 사람을 Gmail이 확인하지 못했어요', RECIPIENTS: '다른 사람도 함께 받은 메일이에요', ATTACHMENT: '글이 아닌 것이 함께 왔어요', PARTS: '메일의 모양이 이상해서 빠진 글이 있을 수 있어요', LONG: '글이 길어서 다 읽지 못했어요', PRICE_KEPT: '내용을 고쳤는데 금액은 그대로예요',
});
// 더 물어도 사람이 봐야 하는 것은 그대로라, 되묻지 않고 바로 알린다. 주소로 재는 길은 물어서 채운 뒤에 알린다.
const STILL_ASK = new Set(['ADDRESS', 'NO_ROUTE', 'STOP_PLACE', 'TWO_RIDES', 'ARRIVAL']);

/** 이동을 하나만 읽었는데 더 있을 수 있다는 까닭. */
const PART_READ = ['STOPS', 'ROUND_TRIP', 'MULTI_DAY', 'DATE_RANGE', 'MORE_DATES'];

const strip = (words) => words.replace(/^(?:our|my|the|from|to|at) /i, '').slice(0, 60);

/**
 * 확인한 사실(readFacts) → 무엇을 할까.
 * @param {object} facts
 * @param {{ nowMs: number, language: string, spec: object, flags: object, routes?: Array<object|null>, addressAuto?: boolean, asked?: boolean,
 *   days?: { blocked: string[], busy: string[] }|null, sameGuest?: boolean }} context
 *   routes = 이동마다 잰 길, days = 달력과 예약(null = 읽지 못함), sameGuest = 이레 안에 같은 손님의 같은 첫날 견적
 * @returns {{ act: 'auto'|'press'|'ask'|'person', reasons: string[], missing: Array<{ what: string, date: string }>, rides: object[], tour: object|null, pax: number|null, bags: number|null, childSeats: number,
 *   totalKRW: number|null, depositKRW: number|null, days: object[], payByMs: number|null, needRoutes: number[] }}
 */
export function judgeQuote(facts, { nowMs, language, spec, flags, routes = [], addressAuto = false, asked = false, days = null, sameGuest = false }) {
  const reasons = new Set();
  const missing = [];
  const need = (what, date = '') => missing.push({ what, date });
  const today = kstDatePlusDays(nowMs);
  const done = (act, more = {}) => ({ act, reasons: [...reasons], missing, rides: [], tour: null, pax: facts.pax, bags: facts.bags, childSeats: facts.childSeats, totalKRW: null, depositKRW: null, days: [], payByMs: null, needRoutes: [], ...more });

  if (!facts.isQuote) { reasons.add('NOT_A_QUOTE'); return done('person'); }
  if (language === 'ko') reasons.add('KOREAN');
  else if (!['en', 'ja', 'zh'].includes(language)) reasons.add('LANGUAGE');
  for (const sign of facts.signs) reasons.add(sign);
  for (const item of facts.odd) reasons.add(item);
  if (facts.pax > AUTO_QUOTE.maxGuests) reasons.add('GROUP');
  if (facts.childSeats > 1) reasons.add('CHILD_SEATS');
  if (facts.asks.includes('other')) reasons.add('MORE_ASKED');
  if (facts.service === 'hire') reasons.add('HIRE');
  if (facts.unclear.includes('DATE') && !facts.trips.some((trip) => !trip.date)) reasons.add('MORE_DATES');

  // 투어: 글의 투어 이름이 꼭 하나와 맞을 때만. 경주는 타는 곳이 서울인지 부산인지로 가른다.
  let rides = [];
  let tour = null;
  const isTour = facts.service === 'tour';
  if (isTour) {
    const trip = facts.trips[0] || { date: '', time: '', from: { words: '' }, to: { words: '' }, stops: [] };
    const start = placeOf(trip.from.words);
    const found = TOURS.filter((item) => item.name.test(facts.tourWords.normalize('NFKC')));
    const city = PICKUP_CITY[start.key];
    const fits = city ? found.filter((item) => item.from === city) : found;
    if (!facts.tourWords || !found.length) reasons.add('UNKNOWN_RIDE');
    if (facts.trips.length > 1) reasons.add('MANY_TRIPS');
    if (trip.stops.length) reasons.add('MANY_STOPS');
    if (!trip.date) need('date');
    if (facts.pax === null) need('pax');
    if (start.none) need('from');
    else if (!fits.length || start.airport || start.many || !city) reasons.add('TOUR_PICKUP');
    if (start.loose) reasons.add('PLACE_LOOSE');
    if (fits.length > 1) { if (!start.none) reasons.add('UNKNOWN_RIDE'); } else if (fits.length === 1) [tour] = fits;
    if (trip.timeKind === 'arrival' || (trip.time && trip.time !== tour?.start) || facts.unclear.includes('TIME') || facts.times.some((time) => time !== tour?.start)) reasons.add('TOUR_TIME');
    // 투어는 탄 곳으로 돌아온다. 다른 데서 내리는 말은 견적에 적을 칸이 없다.
    if (trip.to.words && trip.to.words.toLowerCase() !== trip.from.words.toLowerCase()) reasons.add('TOUR_DROP');
    if (facts.bags > AUTO_QUOTE.maxBags) reasons.add('BAGS_MANY');
    if (tour && trip.date && tourRests(spec, tour.type, trip.date)) reasons.add('TOUR_CLOSED');
    rides = [{ date: trip.date, time: tour?.start || '', arrival: false, from: strip(trip.from.words), to: '', fromKo: trip.from.korean || '', toKo: '', stops: [], start, end: {} }];
  } else {
    rides = facts.trips.map((trip) => ({ date: trip.date, time: trip.timeKind === 'departure' ? '' : trip.time, arrival: trip.timeKind === 'arrival', from: strip(trip.from.words), to: strip(trip.to.words), fromKo: trip.from.korean || '', toKo: trip.to.korean || '',
      stops: trip.stops.map((stop) => ({ name: strip(stop.words), ko: stop.korean || '', minutes: stop.minutes ?? AUTO_QUOTE.stopMinutes })), start: placeOf(trip.from.words), end: placeOf(trip.to.words) }));
    if (!rides.length) rides = [{ date: '', time: '', arrival: false, from: '', to: '', fromKo: '', toKo: '', stops: [], start: { none: true }, end: { none: true } }];
    // 내리는 때는 공항에서 탈 때만 타는 때로 쓴다. 역이면 사람이 보고, 그 밖에는 가는 곳에 닿을 때일 수 있어 다시 묻는다.
    facts.trips.forEach((trip, i) => {
      if (!trip.time || trip.timeKind !== 'arrival' || rides[i].start.airport) return;
      if (STATION.test(trip.from.words)) reasons.add('ARRIVAL'); else Object.assign(rides[i], { time: '', arrival: false });
    });
    const tag = rides.length > 1;
    for (const ride of rides) {
      const date = tag ? ride.date : '';
      if (!ride.date) need('date');
      if (!ride.time) need('time', date);
      // 공항 길은 서울 어느 동네인지에 따라 값이 다르다.
      const area = (one, other) => one.none || (one.area && other.airport);
      if (area(ride.start, ride.end)) need('from', date);
      if (area(ride.end, ride.start)) need('to', date);
      if (ride.start.many || ride.end.many || twoNames(ride.from) || twoNames(ride.to)) reasons.add('PLACE');
      if (ride.start.loose || ride.end.loose) reasons.add('PLACE_LOOSE');
      if (ride.stops.length > AUTO_QUOTE.maxStops || ride.stops.some((stop) => stop.minutes > AUTO_QUOTE.stopMinutes)) reasons.add('MANY_STOPS');
      if (ride.stops.some((stop) => placeOf(stop.name).none)) reasons.add('STOP_PLACE');
    }
    if (rides.length > AUTO_QUOTE.maxTrips) reasons.add('MANY_TRIPS');
    // 어느 시각과 장소가 어느 날의 것인지 코드가 짝까지 확인하지는 못한다. 되묻기는 저절로, 견적은 눌러 보낸다.
    else if (rides.length > 1) reasons.add('TWO_RIDES');
    if (facts.pax === null) need('pax');
    if (facts.bags === null) need('bags');
    else if (facts.bags > AUTO_QUOTE.maxBags) reasons.add('BAGS_MANY');
  }
  if (forgottenPlace(facts.text, [facts.tourWords, ...facts.trips.flatMap((trip) => [trip.from.words, trip.to.words, ...trip.stops.map((stop) => stop.words)])])) reasons.add('PLACE');
  rides.sort((a, b) => (a.date || '9') < (b.date || '9') ? -1 : 1);

  const dates = rides.map((ride) => ride.date).filter(Boolean);
  if (new Set(dates).size < dates.length) reasons.add('SAME_DAY');
  for (const date of dates) {
    // minDaysAhead, maxDaysAhead: 두 끝의 날도 저절로 나간다 (inclusive)
    if (date < addDays(today, AUTO_QUOTE.minDaysAhead)) reasons.add('SOON');
    if (date > addDays(today, AUTO_QUOTE.maxDaysAhead) || date > HOLIDAYS_THROUGH) reasons.add('FAR_AHEAD');
    if (['seollal', 'chuseok'].includes(PUBLIC_HOLIDAYS[date])) reasons.add('HOLIDAY');
    if (!days) reasons.add('CALENDAR');
    else { if (days.blocked.includes(date)) reasons.add('BLOCKED'); if (days.busy.includes(date)) reasons.add('BUSY'); }
  }
  if (sameGuest) reasons.add('SAME_GUEST');

  // 값. 못 세면 비워 둔다. 버스, 다른 차, 8명부터는 스타리아 값이 맞지 않는다.
  // 들르는 곳, 돌아오는 길, 다른 날의 이동을 다 읽지 못했으면 읽은 만큼의 값은 모자란 값이다. 어림한 금액을 보이지 않고 비워 둔다.
  const oneCar = !['BUS', 'GROUP', 'HIRE', 'VEHICLE', ...(rides.length > 1 ? [] : PART_READ)].some((reason) => reasons.has(reason));
  const needRoutes = [];
  const priced = rides.map((ride, i) => {
    if (isTour) {
      const krw = tour ? resolveLineItemKrw(spec, { productType: tour.type, vehicle: AUTO_QUOTE.vehicle, tourCards: 2, options: { childSeat: facts.childSeats > 0 }, pickupTime: tour.start }, OPTS(flags)) : null;
      const seat = facts.childSeats > 0 ? charterExtrasKrw(spec, 1, { options: { childSeat: true } }).addonsKRW : 0;
      return krw > 0 ? { way: 'table', totalKRW: krw + seat * Math.max(0, facts.childSeats - 1), lines: [{ key: 'tour', krw: krw - seat }, ...(seat ? [{ key: 'childSeat', krw: seat * facts.childSeats }] : [])] } : null;
    }
    if (ride.start.none || ride.end.none) return null;
    const price = priceTrip(spec, { from: ride.start, to: ride.end, stops: ride.stops.length, time: ride.time, childSeats: facts.childSeats, route: routes[i] || null }, flags);
    if (!price) { needRoutes.push(i); reasons.add('NO_ROUTE'); } else if (price.way === 'address' && !addressAuto) reasons.add('ADDRESS');
    return price;
  });
  const total = oneCar && priced.every(Boolean) ? priced.reduce((all, item) => all + item.totalKRW, 0) : null;
  const deposit = total === null ? null : depositOf(total, AUTO_QUOTE.depositPercent);
  if (total !== null && (total < AUTO_QUOTE.minTotalKRW || total > AUTO_QUOTE.maxTotalKRW)) reasons.add('AMOUNT');

  const first = rides[0];
  const payBy = first.date && first.time ? payByMs(nowMs, first.date, first.time) : null;
  if (payBy !== null && payBy - nowMs < AUTO_QUOTE.payAtLeastHours * HOUR) reasons.add('SOON');
  const result = {
    rides: rides.map(({ start, end, ...ride }, i) => ({ ...ride, fromKey: start.key || '', toKey: end.key || '', price: oneCar ? priced[i] : null })),
    tour: tour && { type: tour.type, id: tour.id }, totalKRW: total, depositKRW: deposit, payByMs: payBy, needRoutes,
    days: total === null || dates.length < rides.length ? [] : splitByDay(rides.map((ride, i) => ({ date: ride.date, place: isTour ? facts.tourWords : `${ride.from} → ${ride.to}`, krw: priced[i].totalKRW })), deposit),
  };

  // 다른 까닭이 없어도, 글에 모르는 말이 한 마디라도 있으면 저절로 나가지 않는다.
  if (!facts.plain && (!reasons.size || (missing.length && ![...reasons].some((reason) => !STILL_ASK.has(reason))))) reasons.add('UNSURE');
  const hard = [...reasons].filter((reason) => !STILL_ASK.has(reason));
  if (facts.service === 'unclear' && missing.length === 0) { reasons.add('UNKNOWN_RIDE'); return done('press', result); }
  if (hard.length) return done('press', result);
  if (missing.length) {
    if (!asked) return done('ask', result);
    reasons.add('ASKED_ONCE');
    return done('person', result);
  }
  return done(reasons.size ? 'press' : 'auto', result);
}
