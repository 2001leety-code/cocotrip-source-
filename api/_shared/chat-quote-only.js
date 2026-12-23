/**
 * 예약 화면에서 바로 살 수 없는 여행인지 (Astra 2026-12-23): 버스와 16명 이상, 8시간보다 짧은 차터(화면에는 하루 차터만 있고
 * 4~7시간은 견적), 값을 보류한 경로(support-manual-prices.js HELD_PRICES 와 속초), 7명을 넘는 투어와 콘서트 밴(투어 예약창은 7명까지).
 *
 * 먼저 AI 가 대화 전체를 읽고 quote=yes 로 표시한다(support-chat.js 규칙 5). 여기는 AI 가 놓쳤을 때를 위한 뒷문단속이라,
 * 흔하고 분명한 말만 본다. 넓게 잡으면 "공항버스보다 싼가요?"나 제주항공 손님까지 가격을 못 듣는다.
 */
import { GUEST_CAP, STARIA_GUEST_CAP } from '../../src/lib/passengerCap.js';

const NOT_A_ROUTE = /제주\s?항공|에어\s?제주|jeju\s?air(?!port)|(?:済州|チェジュ)航空|济州航空|濟州航空/gi;
const HELD_ROUTE = /김포|제주|속초|gimpo|kimpo|jeju|sokcho|\bGMP\b|\bCJU\b|金浦|キンポ|済州|チェジュ|济州|濟州|束草|ソクチョ/i;
const OTHER_AIRPORT = /인천|incheon|\bICN\b|仁川|インチョン|김해|gimhae|\bPUS\b|金海/i;
const BUS = /(?:1[6-9]|[2-9]\d)\s*(?:인승|[\s-]?seat(?:er)?\b|人乗り|座)|\d+\s*(?:인승|[\s-]?seat(?:er)?|人乗り|座)\s*(?:버스|bus|coach|バス|大巴|巴士)|버스\s*(?:대여|대절|예약|견적|빌|렌트|하루|차터|(?:한|\d+)\s*대|필요|투어)|(?:대형|미니|관광|전세)\s?버스|(?:rent|hire|charter|book|need|want|quote for|how much (?:is|for)) (?:a |an |the |one |two |\d+ )?(?:\w+ )?(?:mini)?(?:bus|coach)(?:es)?\b|\b(?:mini)?(?:bus|coach) (?:rental|hire|charter|for (?:\d|a|one|our))|(?:貸切|大型|観光|チャーター)バス|バスを.{0,8}(?:借り|貸し|チャーター|手配|予約)|(?:包|租|订|訂).{0,4}(?:大巴|巴士)|(?:大巴|巴士).{0,2}(?:包车|包車|租|报价)/i;
// A number just before 명동, 인천 or 名古屋 is a time or a date, not a party: "14:30 명동", "1/20 인천".
const PARTY = /\b(?:group|party|family) of (\d{1,3})\b|\bwe(?:'re|’re| are) (\d{1,3})(?=\s*(?:[,.!?]|$))|(?<![\d:/.])(\d{1,3})\s*(?:명(?![동소])|인(?=$|[\s,.!?]|이|은|으로|용)|(?:-?\s*)(?:people|persons?|pax|ppl|guests?|passengers?|adults?|child(?:ren)?|kids?|infants?|travell?ers?|friends|of us)\b|人(?!乗り)|名(?!古屋)|位|(?:个|個)(?:大|小|成)?(?:人|孩))/gi;
const ROLE = /adult|child|kid|infant|성인|어른|대인|소인|아이|어린이|아기|유아|大人|成人|子供|子ども|幼児|儿童|兒童|孩|婴/i;
const SEVEN_SEATS = /나이트\s?투어|야경\s?투어|night\s?tour|ナイトツアー|夜景ツアー|夜游|콘서트|공연|concert|コンサート|(?<!ド)ライブ|演唱会|演唱會/i;
const CHARTER = /차터|대절|기사님? (?:있는|포함|딸린)|(?:book|hire|rent) (?:the|a) (?:car|van)|private (?:car|van)|運転手付き|charter|チャーター|貸切|貸し切り|包车|包車|(?:van|car) (?:with a driver|and (?:a )?driver)|private (?:car|van) for|기사 (?:있는|포함)/i;
const FLIGHT_OR_RENTAL = /flight|비행|한복|hanbok|韓服|韩服|フライト|航班/i;
const HOURS = /(?<!\bin )(?<![\d.:])(\d{1,2}(?:\.5)?|\b(?:three|four|five|six|seven|eight|nine|ten)\b|[네四])[\s-]*(?:시간|hours?\b|hrs?\b|時間|(?:个|個)?小时|(?:个|個)?小時)(?!\s*(?:전|이내|남|더|추가|초과|연장|before|ahead|in advance|prior|late|early|extra|longer|more|over|前|以内|延長|延长))/gi;
const HALF_DAY = /반나절|half[\s-]day|半日|半天/i;
const HOUR_WORDS = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, 네: 4, 四: 4 };

const clean = text => String(text || '').normalize('NFKC').slice(0, 4000).replace(NOT_A_ROUTE, ' ');

const IN_WORDS = /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif)ty|dozen)[\s-]+(?:\w+[\s-]+)?(?:people|persons?|pax|guests?|passengers?|adults?|child(?:ren)?|kids?|teens?|teenagers?|bab(?:y|ies)|toddlers?|travell?ers?|friends|students|of us)\b|(?:party|group|family|couple) of (?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty)|(?:두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|스물|서른|마흔)\s?(?:명|분(?!\s?(?:전|뒤|후|정도|거리))|사람)|[一二两兩三四五六七八九十]+(?:个|個)?(?:大人|人(?!乗り)|名(?!古屋)|位|口|小孩|孩子)/i;
/** Does the message name the party in words? Compounds ("twenty-five", "열두 명") are too easy to miscount, so nobody counts them here. */
export const partyInWords = value => IN_WORDS.test(clean(value).replace(/一人(?:あたり|当たり|旅)|一(?:个|個)?人|每(?:个|個)?人/g, ' '));

/**
 * The most guests that one message can mean, 0 when it names none. "4 adults and 4 kids" is 8, and so is "8 people (6 adults and
 * 2 kids)", where the parts add up to the total. Numbers that do not fit together are added, so a doubt goes to a person.
 */
export function partyAtMost(value) {
  const text = clean(value);
  const totals = new Set();
  let split = 0;
  let from = 0;
  for (const match of text.matchAll(PARTY)) {
    const count = Number(match[1] || match[2] || match[3]);
    const end = match.index + match[0].length;
    if (ROLE.test(text.slice(from, end))) split += count;
    else totals.add(count);
    from = end;
  }
  const sum = [...totals].reduce((all, count) => all + count, 0);
  return totals.has(split) ? sum : sum + split;
}

// TOUR-7: a tour pickup outside Seoul is quoted apart from the price on the tours page.
const OUTSIDE_SEOUL = /수원|용인|인천(?! ?(?:국제)? ?공항)|송도|평택|성남|분당|안양|고양|일산|김포|동탄|오산|천안|suwon|yongin|incheon(?! (?:int\S* )?airport)|songdo|pyeongtaek|osan|seongnam|bundang|ilsan|goyang|水原|仁川(?!空港|国際|机场|機場|国际|國際)|龍仁|龙仁|平沢|平泽|城南/i;
const PICKUP = /숙소|호텔|묵|\bstay|hotel|ホテル|泊ま|酒店|住在|픽업|태우|데리러|모시러|출발|pick\s?(?:me |us )?up|pickup|depart|送迎|ピックアップ|迎え|出発|接(?!近)|出发|出發/i;

/** A charter shorter than the full day that the booking page sells. */
function shortCharter(text) {
  if (!CHARTER.test(text) || FLIGHT_OR_RENTAL.test(text)) return false;
  const hours = [...text.matchAll(HOURS)].map(match => HOUR_WORDS[match[1].toLowerCase()] ?? Number(match[1]));
  return HALF_DAY.test(text) || (hours.length > 0 && Math.max(...hours) < 8);
}

/**
 * @param {{ text: string, before?: string, party: number, onTours: boolean }} input
 *   before = the customer's last three messages before this one: "How much for 8 of us?" after "Do you have a van to the concert?".
 *   party = guests of the trip, from the whole conversation.
 *   onTours = the answer is about a listed tour (the Gangneung and Sokcho day trip has its price on the tours page)
 */
export function isQuoteOnly({ text, before = '', party, onTours }) {
  const last = clean(text);
  const previous = clean(before);
  const both = `${previous}\n${last}`;
  // Another airport in the last message starts a new question: an old bus or Jeju no longer counts. A party size does not:
  // it is the natural answer to "How much from Gimpo?".
  const moved = OTHER_AIRPORT.test(last);
  const about = moved ? last : both;
  return party > GUEST_CAP.sprinter || BUS.test(about) || (!onTours && HELD_ROUTE.test(about))
    || (onTours && OUTSIDE_SEOUL.test(both) && PICKUP.test(both))
    || (party > STARIA_GUEST_CAP && (onTours || SEVEN_SEATS.test(both))) || shortCharter(about);
}
