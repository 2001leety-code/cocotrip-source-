/**
 * 문의 글에서 견적에 쓸 것을 찾는다 (2027-01-02). AI 를 부르지 않는다: 손님 글은 우리 서버를 떠나지 않는다.
 * 운영자 2026-12-31 "프로그램 처리 우선", "개인정보 원문 외부전송 금지".
 *
 * 꼴이 정해진 것(날짜, 시각, 사람, 짐, "from ○○ to ○○", "Pickup: ○○")만 찾는다. 드문 글은 빈칸으로 두고 사람이 채운다. 어림하지 않는다.
 * 여기서 찾은 것은 auto-quote-read.js 의 readFacts 가 글과 다시 견준다.
 */
import { KNOWN_PLACES, tourNamed } from './auto-quote.js';
import { koreanPlace } from './auto-quote-map-names.js';
import { NO_SEAT, SEATS, TOUR_WORD, isTotal, plain, scanBags, scanDates, scanPeople, scanSeats, scanTimes, sideAt, timeRole } from './auto-quote-read.js';
import { ABROAD } from './auto-quote-sure.js';
import { customerLanguage } from './support-manual-draft.js';

const PRICE = /\b(?:how much|prices?|pricing|quot(?:e|es|ation)|costs?|rates?|fares?|estimate|charge)\b|いくら|料金|値段|見積|費用|価格|多少(?:钱|錢)?|价格|價格|报价|報價|费用|費用|收费|收費|얼마|견적|가격|요금/i;
const WANTED = /\b(?:need|want|require|like to (?:book|reserve|hire|arrange)|looking for|book|reserve|hire|available|availability|interested in)\b|予約したい|お願い(?:します|したい)|利用したい|希望|想(?:预订|預訂|订|訂|要|租)|需要|预约|預約|예약/i;
const RIDE = /\b(?:car|van|vehicle|transfer|transport(?:ation)?|ride|driver|bus|tour|pick ?-?up)\b|車|送迎|ツアー|车|接送|接机|接機|차량|픽업|투어/i;
/** 손님이 아닌 회사, 이미 한 예약. 값이라는 말이 있어도 견적 문의가 아니다. */
const NOT_GUEST = /\b(?:submit (?:your|a) (?:quotation|quote|bid|offer)|compared with other|rfq|our (?:company|agency|platform|services?|clients?|customers?)|we are an? (?:\w+ )?(?:agency|company|platform|supplier|operator)|partnership|collaborat\w*|commission|seo|backlinks?|sponsor\w*|advertis\w*|wholesale|b2b|(?:booking|reservation|order|confirmation) (?:id|no|number|reference|code)|(?:my|our|existing) (?:booking|reservation)|(?:already|have) (?:booked|paid|reserved))\b|提携|代理店|弊社|予約番号|予約済|合作|我司|我们公司|我們公司|订单号|訂單號|已(?:经|經)?(?:预订|預訂|付款)|제휴|예약 ?번호/i;
/** 이미 여행 중이거나 예약한 차를 찾는 말. */
const ON_THE_WAY = /\b(?:where (?:do|will|should|can) (?:we|i) (?:meet|find|wait)|(?:our|my) driver|driver (?:is|has|did|hasn't|isn't)|running late|(?:just|have) landed|(?:we|i) (?:are|am|'re|'m) (?:here|waiting))\b|運転手|ドライバー(?:が|は|さん)|司机(?:在|还|還|没|沒)|着きました|我们到了|我們到了/i;
const HOURLY = /\b(?:by the hour|hourly|per hour|(?:for|driver|car|van) (?:for )?\d{1,2} ?(?:hours?|hrs)|\d{1,2} ?-?(?:hours?|hrs?) (?:car|van|driver|charter|hire|rental|service)|for (?:a|one|two|three|\d{1,2}) ?(?:full )?days?|at our disposal)\b|貸切|チャーター|包(?:车|車)(?:一天|一日|\d)|\d ?(?:小时|小時|時間)(?:包|貸|の車)/i;
const SIGHTSEEING = /\b(?:half ?-?day|full ?-?day|all day|whole day|sightsee\w*)\b|観光|半日|一日|1日/i;
const ASKS = {
  included: /\bincluded?\b|含(?:まれ|む)|(?:包|含)(?:含|括)?(?:什么|什麼|哪些|油|过路|過路|停车|停車)|込み/i, payment: /\bpayments?\b|\b(?:how|when|where) (?:do|can|should|to) (?:we |i )?pay\b|支払|付款|支付/i,
  vehicle: /\b(?:what|which|type of) (?:\w+ )?(?:car|vehicle|van)\b|どんな車|車種|什么车|什麼車|车型|車型/i, cancel_terms: /\b(?:cancel\w*|refund)\b|キャンセル|取消|退款|退改/i,
  drive_time: /\b(?:drive|driving|travel|journey) time\b|\bhow long\b|所要時間|何時間|どのくらい|多久|多长时间|多長時間/i,
};
const OTHER_TONGUE = /\b(?:bonjour|merci|nous|pour|prix|combien|hola|gracias|para|precio|cu[aá]nto|somos|personas|hallo|danke|wir|preis|f[uü]r|und|personen|ciao|grazie|prezzo|quanto|siamo|persone|ol[aá]|obrigad[oa]|pre[cç]o|pessoas|halo|terima kasih|berapa|harga|orang|salamat|magkano|xin ch[aà]o|gi[aá]|merhaba|fiyat)\b/gi;

// ── 곳 ──
const LODGE = '(?:hotels?|airbnb|guest ?-?house|hostel|accommodation|apartment|residence)';
/** 곳의 이름 안에 오는 소문자 말. */
const SMALL = "(?:hotels?|airbnb|guest-?house|hostel|accommodation|apartment|residence|station|airport|terminal|area|resort|beach|island|city|international|intl|int'l|district|center|centre|market|palace|tower|park|village|street|welcome|ski|t[12]|[1-3](?![\\d:/.]))";
const NOT_NAME = new RegExp(`^(?:i|we|you|our|my|your|hi|hello|dear|please|thanks?|thank|best|kind|regards|the|a|an|and|or|is|are|it|this|that|there|how|what|which|when|where|who|can|could|would|will|do|does|may|june?|july?|jan\\w*|feb\\w*|mar(?:ch)?|apr(?:il)?|aug\\w*|sept?\\w*|oct\\w*|nov\\w*|dec\\w*|(?:mon|tues|wednes|thurs|fri|satur|sun)day|mon|tue|wed|thu|fri|sat|sun|am|pm|private|van|car|staria|price|quote|date|time|pick-?up|pickup|drop-?off|dropoff|destination|origin|from|to|for|passengers?|people|persons?|pax|adults?|child\\w*|guests?|luggage|bags?|suitcases?|flight|arrival|departure|name|email|e-mail|whatsapp|phone|line|wechat|kakao\\w*|telegram|vehicle|transfer|tour|one|two|three|four|five|six|seven|eight|nine|ten|need|looking|korea|cocotrip|inquiry|enquiry|request|total|stopover|stops?|via|also|then|no|not|yes|${ABROAD.slice(3, -1)})$`, 'i');
const KNOWN = KNOWN_PLACES.map((one) => one.source).join('|');
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’&.-]*/gu;
const trim = (words) => words.replace(/[\s,.'’&-]+$/, '');

/** 영어 글: 아는 곳의 이름과 큰 글자로 시작한 말이 이어진 자리. "our hotel in" 도 함께. */
function spotsLatin(whole) {
  const known = [...whole.matchAll(new RegExp(KNOWN, 'gi'))].map((found) => [found.index, found.index + found[0].length]);
  const small = new RegExp(`^${SMALL}$`, 'i');
  const words = [...whole.matchAll(WORD)].map((found) => {
    const at = found.index; const own = trim(found[0]); const end = at + own.length;
    const sure = known.some(([from, to]) => at < to && end > from);
    return { at, end, sure, solid: sure || (/^\p{Lu}/u.test(own) && !NOT_NAME.test(own)) || (/^[A-Z]\d{1,2}$/.test(own)), small: small.test(own) };
  });
  // "Four Seasons Hotel", "Will Parker's Airbnb": 흔한 말로 시작하는 이름.
  words.forEach((word, i) => { const next = words[i + 1]; if (!word.solid && /^(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Will)$/.test(whole.slice(word.at, word.end)) && next?.solid && !next.sure && next.at === word.end + 1) word.solid = true; });
  const spots = [];
  for (let i = 0; i < words.length; i += 1) {
    if (!words[i].solid && !(words[i].small && new RegExp(`^${LODGE}$`, 'i').test(whole.slice(words[i].at, words[i].end)))) continue;
    let last = i;
    // 이름은 빈칸이나 쉼표 하나로만 이어진다. 줄은 넘지 않는다.
    while (last + 1 < words.length && (words[last + 1].solid || words[last + 1].small) && /^(?: |, ?)$/.test(whole.slice(words[last].end, words[last + 1].at)) && !(/,/.test(whole.slice(words[last].end, words[last + 1].at)) && !words[last + 1].solid)) last += 1;
    let { at } = words[i];
    const { end } = words[last];
    // "our hotel in Myeongdong": 묵는 집과 동네를 하나로.
    if (last + 2 < words.length && /^ (?:in|at|near) (?:the )?$/.test(whole.slice(end, words[last + 1].solid ? words[last + 1].at : words[last + 2].at)) && new RegExp(`${LODGE}$`, 'i').test(whole.slice(at, end))) {
      let next = words[last + 1].solid ? last + 1 : last + 2;
      if (words[next].solid) {
        while (next + 1 < words.length && (words[next + 1].solid || words[next + 1].small) && /^(?: |, ?)$/.test(whole.slice(words[next].end, words[next + 1].at)) && !(/,/.test(whole.slice(words[next].end, words[next + 1].at)) && !words[next + 1].solid)) next += 1;
        last = next;
      }
    }
    const lead = /\b(?:our|my|the) $/i.exec(whole.slice(Math.max(0, at - 4), at));
    if (lead) at -= lead[0].length;
    const own = words.slice(i, last + 1);
    spots.push({ at, end: words[last].end, known: own.some((word) => word.sure) });
    i = last;
  }
  return spots;
}
const CJK_LODGE = '(?:(?:の|的)?(?:ホテル|旅館|民宿|酒店|宾馆|賓館|饭店|飯店|駅|站|市内|市区|市區|エリア|附近|周辺))';
/** 일본어와 중국어 글: 아는 곳의 이름, 그리고 "○○から", "从○○到○○" 의 ○○. */
function spotsCjk(whole) {
  const spots = [];
  const add = (at, words, known) => { if (words.trim() && !spots.some((spot) => at < spot.end && at + words.length > spot.at)) spots.push({ at, end: at + words.length, known }); };
  for (const found of whole.matchAll(new RegExp(`(?:(?:${KNOWN})[ 　]?)+${CJK_LODGE}?`, 'gi'))) add(found.index, found[0].trimEnd(), true);
  for (const form of [/(?<=^|[\s。、，,：:はにで日時分]|から|より)([\p{Script=Han}\p{Script=Katakana}ーA-Za-z・ ]{2,24}?)(?=(?:の?ホテル)?(?:から|より|まで))/gu, /(?<=从|從)([^\s。，,、到去至]{2,20})(?=到|去|至|出发|出發)/gu, /(?<=到|去|至)([^\s。，,、的]{2,20})(?=[。，,、\s]|$)/gu]) {
    for (const found of whole.matchAll(form)) if (!/\d/.test(found[1]) && !/[人名位个個件台辆輛]$/.test(found[1])) add(found.index, found[1] + (new RegExp(`^${CJK_LODGE}`).exec(whole.slice(found.index + found[1].length))?.[0] || ''), false);
  }
  return spots.sort((a, b) => a.at - b.at);
}
const CITY = /^(?:seoul|busan|ソウル|釜山|首尔|首爾|서울|부산)(?: city)?$/i;
const key = (words) => words.toLowerCase().replace(/^(?:our|my|the) /, '').replace(/\s+/g, ' ');
/** 떠나는 곳과 가는 곳. 한쪽에 다른 이름이 둘이면 첫째를 적고, 나머지는 readFacts 가 까닭으로 적는다. */
function endsOf(whole, spots, from = 0, to = whole.length) {
  const own = spots.filter((spot) => spot.at >= from && spot.end <= to).map((spot) => ({ ...spot, words: whole.slice(spot.at, spot.end), side: sideAt(whole, spot.at, spot.end) }));
  // "price for ○○ to ○○", "○○ - ○○": 나란히 적은 두 곳.
  for (let i = 0; i + 1 < own.length; i += 1) if (/^ ?(?:to|->|=>|→|➡|-) ?(?:(?:our|my|the) )?$/i.test(whole.slice(own[i].end, own[i + 1].at)) && own[i].side !== 'from') { own[i].side = 'from'; own[i + 1].side = 'to'; }
  const pick = (side) => {
    const all = own.filter((spot) => spot.side === side);
    const best = all.filter((spot) => !all.some((other) => other !== spot && key(other.words) !== key(spot.words) && (key(other.words).includes(key(spot.words)) || (CITY.test(key(spot.words)) && !CITY.test(key(other.words))))));
    return best.find((spot) => spot.known) || best[0] || null;
  };
  const ends = { from: pick('from'), to: pick('to') };
  const spare = own.filter((spot) => !spot.side && spot.known && ![ends.from, ends.to].some((end) => end && (key(end.words).includes(key(spot.words)) || key(spot.words).includes(key(end.words)))));
  if (new Set(spare.map((spot) => key(spot.words))).size === 1) { if (ends.from && !ends.to) [ends.to] = spare; else if (ends.to && !ends.from) [ends.from] = spare; }
  return { from: ends.from?.words || '', to: ends.to?.words || '', spare };
}

// ── 이동 ──
const cut = (whole, item) => whole.slice(item.at, item.end);
function timeOf(whole, times, goal) {
  const all = times.map((item) => ({ ...item, role: timeRole(whole, item, goal) }));
  // "Our flight is at 20:00 so pickup around 16:00": 타는 때로 보이는 것이 둘이면 타는 말이 바로 앞에 있는 것만. 그래도 둘이면 비워 둔다.
  const rides = all.filter((item) => item.role === 'pickup');
  if (new Set(rides.map((item) => item.value)).size > 1) {
    const told = rides.filter((item) => /(?:pick(?:ed|ing)?(?: (?:us|me))? ?-?up|迎え|出発|上车|上車|出发|出發|接)[^\n.,;。，、\d]{0,14}$/i.test(whole.slice(0, item.at)));
    return told.length === 1 ? { value: told[0].value, kind: 'pickup', words: cut(whole, told[0]) } : { value: '', kind: '', words: '' };
  }
  const best = ['pickup', 'arrival', '', 'deadline', 'departure'].map((role) => all.find((item) => item.role === role)).find(Boolean);
  return best ? { value: best.value, kind: ['arrival', 'departure'].includes(best.role) ? best.role : 'pickup', words: cut(whole, best) } : { value: '', kind: '', words: '' };
}
/** "Stopover" 줄 아래에 번호를 매겨 적은 들르는 곳만. 다른 꼴은 사람이 본다(STOPS). */
const STOP_LIST = /(?:^|\n)stop(?:s|-?overs?) ?:? ?\n((?:\d[.)] ?[^\n]+(?:\n|$))+)/i;
const stopsIn = (part) => [...(STOP_LIST.exec(part)?.[1] || '').matchAll(/\d[.)] ?([^\n(]+?) ?(?:\((?:around |about )?(\d{1,3}) ?min\w*\))? ?(?:\n|$)/gi)].map(([, words, minutes]) => ({ words, korean: koreanPlace(words), minutes: minutes ? Number(minutes) : null }));
const tripOf = (whole, date, times, { from, to }, at = 0, end = whole.length) => ({ date: date ? { value: date.value, words: cut(whole, date) } : { value: '', words: '' }, time: timeOf(whole, times, to), from: { words: from, korean: koreanPlace(from) }, to: { words: to, korean: koreanPlace(to) }, stops: stopsIn(whole.slice(at, end)) });
/** 날짜가 둘 이상이면, 날짜마다 떠나는 곳과 가는 곳이 다 적힌 글만 이동 여럿으로 본다: 줄, 문장, 날짜에서 다음 날짜까지. */
function manyTrips(whole, dates, allDates, times, spots) {
  // 그 줄에 날짜가 함께 있으면 그 날의 시각이다: 답장의 "We land at 14:00 on FEB/23".
  const dayOf = (time) => { const from = whole.lastIndexOf('\n', time.at) + 1; const to = whole.indexOf('\n', time.at); const own = [...new Set(allDates.filter((item) => item.at >= from && (to < 0 || item.end <= to)).map((item) => item.value))]; return own.length === 1 ? own[0] : ''; };
  const starts = (form) => [0, ...[...whole.matchAll(form)].map((found) => found.index + found[0].length), whole.length];
  for (const edges of [starts(/\n+/g), starts(/[.。;；] ?(?=\p{L})|\n+/gu), [...dates.map((date, i) => (i ? date.at : 0)), whole.length]]) {
    const trips = [];
    let used = 0;
    for (let i = 0; i + 1 < edges.length; i += 1) {
      const inside = (item) => item.at >= edges[i] && item.end <= edges[i + 1];
      const own = dates.filter(inside);
      const ends = endsOf(whole, spots, edges[i], edges[i + 1]);
      if (own.length === 1 && ends.from && ends.to) { trips.push(tripOf(whole, own[0], times.filter((item) => (dayOf(item) || (inside(item) && own[0].value)) === own[0].value), ends, edges[i], edges[i + 1])); used += 1; } else if (own.length) used += 10;
    }
    if (used === dates.length && trips.length > 1) return trips;
  }
  return null;
}

/** 날짜가 여럿인데 이동은 하나만 읽었다. 길을 적은 그 문장의 날짜만 쓰고, 아니면 비워 둔다: 오는 날과 가는 날을 바꿔 적지 않게. */
function oneOfMany(whole, days, times, spots, ends) {
  const edges = [0, ...[...whole.matchAll(/[.。;；!?！？] ?(?=\p{L})|\n+/gu)].map((found) => found.index + found[0].length), whole.length];
  for (let i = 0; i + 1 < edges.length; i += 1) {
    const inside = (item) => item.at >= edges[i] && item.end <= edges[i + 1];
    const own = days.filter(inside);
    const here = endsOf(whole, spots, edges[i], edges[i + 1]);
    if (own.length === 1 && here.from && here.to) return tripOf(whole, own[0], times.filter(inside).length ? times.filter(inside) : times, here);
  }
  return tripOf(whole, null, [], ends);
}

/**
 * @param {string} text 손님 글
 * @param {string} today 한국의 오늘
 * @param {string} [spoken] 이미 아는 말(사이트 문의)
 * @returns {{ reading: object, language: string }} reading = readFacts 가 받는 꼴. 모르는 것은 빈칸
 */
export function readLocally(text, today, spoken = '') {
  const whole = plain(text);
  const counted = spoken || customerLanguage(whole);
  const cjk = counted === 'ja' || counted === 'zh' || counted === 'ko';
  const language = counted === 'en' && new Set((whole.match(OTHER_TONGUE) || []).map((word) => word.toLowerCase())).size > 1 ? 'other' : counted;
  const dates = scanDates(whole, today);
  const times = scanTimes(whole);
  const spots = [...(cjk ? spotsCjk(whole) : []), ...(cjk && /[a-z]{4}/i.test(whole) ? spotsLatin(whole) : cjk ? [] : spotsLatin(whole))].filter((spot, i, all) => !all.slice(0, i).some((other) => spot.at < other.end && spot.end > other.at));

  const tourWords = TOUR_WORD.test(whole) ? tourNamed(whole) : '';
  let service = tourWords ? 'tour' : 'unclear';
  let trips;
  if (tourWords) {
    const named = [...spots].filter((spot) => !tourWords.toLowerCase().includes(key(whole.slice(spot.at, spot.end))));
    const ends = endsOf(whole, named);
    const stay = ends.spare.filter((spot) => !CITY.test(key(spot.words)));
    const from = ends.from || (new Set(stay.map((spot) => key(spot.words))).size === 1 ? stay[0].words : '');
    trips = [tripOf(whole, dates.find((item) => !item.unclear) || dates[0], times, { from, to: ends.to })];
  } else {
    const ends = endsOf(whole, spots);
    const days = dates.filter((item, i) => !item.unclear && dates.findIndex((other) => other.value === item.value && !other.unclear) === i);
    trips = days.length > 1 && !dates.some((item) => item.either || item.range) ? manyTrips(whole, days, dates, times, spots) : null;
    if (!trips && HOURLY.test(whole)) service = 'hire'; else if (trips || (ends.from && ends.to)) service = 'transfer'; else if (SIGHTSEEING.test(whole)) service = 'hire'; else if (ends.from || ends.to) service = 'transfer';
    if (!trips && days.length > 1 && !dates.some((item) => item.either || item.range)) trips = [oneOfMany(whole, days, times, spots, ends)];
    trips ||= dates.length || times.length || ends.from || ends.to ? [tripOf(whole, days[0] || dates[0], times, ends)] : [];
  }

  // 사람: 어른, 아이, 모두. 같은 수를 제목과 본문에 적은 것은 하나로. 나머지는 readFacts 가 세어 본다.
  const row = (item) => ({ count: item.value, words: cut(whole, item) });
  const people = scanPeople(whole);
  const once = (items) => items.filter((item, i) => items.findIndex((other) => cut(whole, other).toLowerCase() === cut(whole, item).toLowerCase()) === i);
  const of = (who) => once(people.filter((item) => item.who === who));
  const seats = scanSeats(whole);
  const seat = NO_SEAT.test(whole) ? null : seats.length ? { ...row(seats[0]), count: seats[0].value } : SEATS.exec(whole) && { count: 1, words: SEATS.exec(whole)[0] };
  const bags = scanBags(whole);
  const cases = bags.length > 1 ? once(bags.filter((item) => !isTotal(whole, item))) : bags; // 나눈 수와 합계를 함께 적었으면 나눈 수만

  // 값이라는 말이 없어도 "Van from ○○ to ○○ on January 20, 4 people" 처럼 길과 날, 사람을 다 적었으면 견적 문의다.
  const stated = trips.some((trip) => trip.from.words && (trip.to.words || tourWords) && trip.date.words) && people.length > 0;
  const questions = (whole.match(/[^.!?。！？\n]+[?？]/g) || []).filter((part) => !PRICE.test(part) && !RIDE.test(part) && !Object.values(ASKS).some((topic) => topic.test(part)));
  return {
    language,
    reading: {
      isQuote: !NOT_GUEST.test(whole) && (PRICE.test(whole) || (WANTED.test(whole) && RIDE.test(whole)) || (stated && !ON_THE_WAY.test(whole))), service, trips, tourWords,
      people: { adults: of('adult').map(row), children: of('child').map(row), total: of('all').length ? row(of('all')[0]) : null },
      bags: cases.map(row), childSeats: seat,
      asks: [...Object.keys(ASKS).filter((topic) => ASKS[topic].test(whole)), ...(questions.length ? ['other'] : [])],
    },
  };
}
