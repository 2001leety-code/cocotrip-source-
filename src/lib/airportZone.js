/**
 * Airport + lodging text → the row of `airport_transfer_prices` (pricing spec) that covers it, for the plan page's guide.
 *
 * The lodging is free text in any language, and place names repeat across Korea: 명동 is also in 원주, 부산동 in 오산,
 * 平昌洞 is in Seoul, and "首尔板桥" is a hotel in 성남. So this file does not guess (Astra 2026-12-23, rounds 1 to 4).
 * It answers only for a Seoul district by its full name, or for one of our own area names standing alone.
 * Anything else → null, and the guide shows no amount and no Seoul train; /charter prices the real route.
 */

// 23 of Seoul's 25 districts exist in no other Korean city.
const SEOUL_DISTRICT = new RegExp([
  '(?:종로|용산|성동|광진|동대문|중랑|성북|강북|도봉|노원|은평|서대문|마포|양천|구로|금천|영등포|동작|관악|서초|강남|송파|강동)구',
  '\\b(?:jongno|yongsan|seongdong|gwangjin|dongdaemun|jungnang|seongbuk|gangbuk|dobong|nowon|eunpyeong|seodaemun|mapo|yangcheon|guro|geumcheon|yeongdeungpo|dongjak|gwanak|seocho|gangnam|songpa|gangdong)[- ]?gu\\b',
  '(?:[钟鍾鐘]路|[龙龍]山|城[东東]|[广廣広]津|[东東]大[门門]|中浪|城北|江北|道峰|[芦蘆]原|恩平|西大[门門]|麻浦|[阳陽]川|九老|衿川|永登浦|[铜銅]雀|冠岳|瑞草|江南|松坡|江[东東])[区區]',
].join('|'), 'i');
// 중구 and 강서구 exist in other metropolitan cities as well, so "Seoul" must stand right beside them as the city
// ("プサン 中区 ソウルホテル" is a hotel in Busan) and none of those cities may be named.
const SEOUL_SHARED_DISTRICT = new RegExp([
  '서울(?:특별시|시)?\\s*(?:중|강서)구',
  'seoul(?:[- ]si)?[\\s,]*(?:jung|gangseo)[- ]?gu\\b',
  '\\b(?:jung|gangseo)[- ]?gu[\\s,]*seoul(?:[- ]si)?(?=\\s*(?:$|[,.()\\d]|south|korea|republic))',
  '(?:ソウル(?:特別市|市)?|首[尔爾](?:特[别別]市|市)?)\\s*(?:中|江西)[区區]',
].join('|'), 'i');
const SEOUL = /서울(?:특별시|시)?|seoul(?:[- ]si)?|ソウル(?:特別市|市)?|首[尔爾](?:特[别別]市|市)?/i;
const OTHER_METRO = /부산|대구|인천|대전|울산|busan|daegu|incheon|daejeon|ulsan|釜山|大邱|仁川|大田|蔚山|プサン|テグ|インチョン|テジョン|ウルサン/i;

// Busan by its own name followed or preceded by one of its districts.
const BUSAN_GU = '(?:해운대|수영|부산진|동래|금정|연제|사하|사상|영도|강서|중|동|서|남|북)구|기장군|(?:haeundae|suyeong|busanjin|dongnae|geumjeong|yeonje|saha|sasang|yeongdo|gangseo|jung|dong|seo|nam|buk)[- ]?gu\\b|gijang[- ]?gun\\b|(?:海[云雲]台|水[营營]|釜山[镇鎮]|[东東]|西|南|北|中|影[岛島]|沙下)[区區]';
const BUSAN = '(?:부산(?:광역시|시)?(?!동)|busan(?:-si)?(?!-?dong)|釜山(?:[广廣]域市|市)?)';
const BUSAN_ADDRESS = new RegExp(`${BUSAN}.*(?:${BUSAN_GU})|(?:${BUSAN_GU}).*${BUSAN}`, 'i');

const CENTRAL = /종로구|용산구|명동|홍대|이태원|\b(?:jongno|yongsan)[- ]?gu\b|myeong-?dong|hongdae|itaewon|(?:[钟鍾鐘]路|[龙龍]山)[区區]|明洞|弘大|梨泰院/i;
const GANGNAM = /(?:강남|송파)구|\b(?:gangnam|songpa)[- ]?gu\b|(?:江南|松坡)[区區]/i;

/** The planner's own area keys (WizardForm/zoneData.ts) and the same names typed alone, with or without the city. */
const AREAS = {
  'seoul-central': ['myeongdong', 'hongdae', 'itaewon', 'jongno', '명동', '홍대', '이태원', '종로', '明洞', '弘大', '梨泰院', '钟路', '鍾路', '鐘路'],
  'seoul-gangnam': ['gangnam', 'jamsil', '강남', '잠실', '江南', '蚕室', '蠶室'],
  'busan-metro': ['haeundae', 'gwangalli', 'seomyeon', 'nampo', 'busan', '해운대', '광안리', '서면', '남포동', '부산', '海云台', '海雲台', '釜山'],
};
const BARE = /[\s,.()·・、，-]|south korea|korea|대한민국|한국|韓国|韩国/gi;
function areaOf(place) {
  const whole = place.toLowerCase().replace(BARE, '');
  const word = whole.replace(SEOUL, '').replace(/^(?:부산(?:광역시|시)?|busan|釜山(?:市)?)(?=.)|(?<=.)(?:busan|부산|釜山)$/, '');
  const zone = Object.keys(AREAS).find((key) => AREAS[key].includes(word)) || null;
  // "Busan Myeongdong" or "Seoul Haeundae" contradict themselves.
  if (zone === 'busan-metro') return SEOUL.test(whole) ? null : zone;
  return zone && OTHER_METRO.test(whole) ? null : zone;
}

const airportCode = (airport) => (/^[A-Za-z]{3}/.exec(String(airport || '').trim()) || [''])[0].toUpperCase();
const inSeoul = (place) => (areaOf(place) || '').startsWith('seoul-') || SEOUL_DISTRICT.test(place)
  || (SEOUL_SHARED_DISTRICT.test(place) && !OTHER_METRO.test(place));

/**
 * @param {{ airport?: string, lodging?: string }} input
 * @returns {string | null}
 */
export function airportPriceZone({ airport, lodging } = {}) {
  const code = airportCode(airport);
  const place = String(lodging || '');
  const area = areaOf(place);
  if (code === 'PUS') return area === 'busan-metro' || BUSAN_ADDRESS.test(place) ? 'busan-metro' : null;
  if (code !== 'ICN' || !inSeoul(place)) return null;
  if (area) return area;
  if (GANGNAM.test(place)) return 'seoul-gangnam';
  return CENTRAL.test(place) ? 'seoul-central' : null;
}

/** The AREX, airport-bus and taxi numbers of the guide are Incheon → Seoul only. */
export function isIncheonToSeoul({ airport, lodging } = {}) {
  return airportCode(airport) === 'ICN' && inSeoul(String(lodging || ''));
}
