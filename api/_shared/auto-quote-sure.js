/**
 * 아는 말뿐인 글도 사실이 제자리에 있는가 (2027-01-02 세 번째 검수 뒤).
 *
 * auto-quote-words.js 는 모르는 말이 남는지를 본다. 그런데 아는 말끼리 이어져 뜻이 달라지는 글("7 adults and I", "4pax" 두 줄, 내릴 곳에 붙은 시각)은 남는 말이 없다.
 * 그래서 여기서는 말을 지우지 않고 센다. 확인한 값 하나하나가
 *   - 꼭 한 번 나오고(제목이 되풀이할 수 있는 것은 날짜와 곳뿐)
 *   - 무엇인지 말하는 그 문장 안에 있을 때만("pickup at «P»", "from «F» to «G»")
 * 확실하다. 그 꼴이 아니면 사람이 눌러 보낸다. 꼴을 더할 때는 시험(auto-quote-sure-*.test.ts)에 그 글을 함께 넣는다.
 */
/** 표. F=떠나는 곳 G=가는 곳 D=날짜 P=타는 시각 A=내리는 시각 X=비행기가 뜨는 시각 N=사람 B=짐 C=카시트 Y=투어 K=편명 J=나이, 가방 크기 S=9인승 */
export const MARK = Object.freeze({ F: '\uE000', G: '\uE001', D: '\uE002', P: '\uE003', A: '\uE004', X: '\uE005', N: '\uE006', B: '\uE007', C: '\uE008', Y: '\uE009', K: '\uE00A', J: '\uE00B', S: '\uE00C' });
export const marks = (source) => source.replace(/«([A-Z])»/g, (_all, key) => MARK[key]);
const re = (source, flags = 'iu') => new RegExp(marks(source), flags);
const count = (text, key) => text.split(MARK[key]).length - 1;

export const LODGING = '(?:hotel|airbnb|guest ?house|hostel|accommodation|apartment)';
const AT = `(?:(?:the|our|my|a) )?(?:${LODGING} (?:in|at) )?`;
const ON = '(?:,? ?(?:on )?«D»)?,? ?'; // " on «D», "
const BY = '(?:(?:at|around|about|approximately) )*';
const UP = '(?:pick(?:ed)? ?-?up|pick (?:us|me) up)';

/** 번호를 매긴 줄: 일행, 차, 이동을 나눠 적은 목록일 수 있다. */
const NUMBERED = /^[ \t]*(?:[(（]?(?:\d{1,2}|[a-h]|i{1,3}|iv|v)[.)）、]|[\u2460-\u2473]|(?:no|option|car|van|vehicle|group|party|family|room)\.? ?\d\b)(?!\d)/im;
const FLYING = /\bflights?\b|\bfly(?:ing)?\b|\bflew\b|\bplane\b|\bdepart\w*|\btakes? ?-?off|\bboarding\b|\uE00A|フライト|飛行機|便|航班|飞机|飛機|起飞|起飛/iu;
/** 그 자리가 든 문장. */
const sentence = (text, at) => { const cut = /[.!?。！？\n;；]/; let from = at; let to = at; while (from > 0 && !cut.test(text[from - 1])) from -= 1; while (to < text.length && !cut.test(text[to])) to += 1; return text.slice(from, to); };
const around = (text, key) => [...text.matchAll(new RegExp(MARK[key], 'g'))].map((found) => sentence(text, found.index));

/** 수에 누가 더 붙는 말. "7 adults and I", "7 people and we …", "我和4个人". */
const MORE_PEOPLE = [
  re('«N»[ ,]*(?:and|&|[+]|plus|with)(?: also)? (?:i|me|my|our|us|you|another|others?|one|more|the)\\b'), re('(?<!\\bwe are (?:a )?|\\bwe\'re (?:a )?)«N»[ ,]*(?:and|&|[+]|plus) we\\b'), re('«N»[ ,]*(?:and|&|[+]|plus|with) an? (?!(?:\\w+ )?«C»)'), re('(?<![a-z\'])(?:i|we|me|us)(?: and| with|,| &| [+]) [^.\\n]{0,12}«N»'), re('«N» ?(?:and|&|[+]|,)? ?(?:me|i)(?![a-z\'])'),
  re('«N»(?:様)?(?:と|、|,|[+])(?:私|僕|俺|自分)|(?:私|僕|俺|自分)(?:と|、|,|[+])'), re('(?:我|自己)(?:和|跟|与|與|加|、|,|，|[+])|«N»(?:和|跟|与|與|加|、|,|，|[+])+(?:我(?!们|們|想|要|需)|自己)'),
  re('«N»[ -]?(?:«S»|van|car|vehicle|transfer)|«N»[/／每]?(?:车|車|辆|輛|台)'), // "4 person van" 은 차의 크기, "4个人/车" 는 차마다의 수일 수 있다
];

/** 타는 때라는 말이 바로 붙은 시각. */
const PICKUP = {
  en: [`${UP}(?: time)?(?: is| will be)?(?: ?[:=\\n])? ?${BY}«P»`, `${UP}(?: (?:at|from|in|is))?(?: ?[:=])? ?${AT}«F»${ON}${BY}«P»`, `${UP}(?: is)? ?(?:on )?«D»,? ?${BY}«P»`, '«P» pick ?-?up'],
  ja: ['(?:お?迎え|ピックアップ|乗車)(?:時[刻間])?(?:は|が)?[:：\\n]?«P»', '«P»(?:に|頃|ごろ)*(?:ホテル)?(?:を|に|で)?(?:お?迎え|ピックアップ)', '«P»(?:に|頃|ごろ)*(?:ホテル(?:を)?)出発'],
  zh: ['(?:上车|上車|接车|接車|接机|接機)(?:时间|時間)?[:：\\n]?«P»', '«P»(?:从|從)?(?:酒店|民宿)(?:出发|出發)', '«P»(?:来|來)?(?:接(?:我们|我們|我|机|機)|上车|上車)'],
};
/** 길과 날짜와 시각이 한 문장에 차례로 이어진 것: 떠나는 때다. 공항에 가는 길은 비행기나 닿을 때일 수 있어 뺀다. */
const ROAD = {
  en: [`from ${AT}«F» to ${AT}«G»${ON}${BY}«P»`, `(?<=^|[.!?\\n] ?)(?:on )?«D»,? ?${BY}«P»,? from ${AT}«F» to ${AT}«G»`],
  ja: ['«D»の?、?«P»(?:に|頃|ごろ|、)*«F»(?:の?ホテル)?(?:から|より|発)', '(?:出発)(?:時[刻間])?(?:は)?[:：\\n]?«P»', '«P»(?:に|頃|ごろ)*(?:«F»(?:を)?)?出発'],
  zh: ['«D»[,，]?«P»[,，]?(?:从|從|由|自)«F»', '(?:出发|出發)(?:时间|時間)?[:：\\n]?«P»', '«P»(?:(?:从|從)«F»)?(?:出发|出發)'],
};
/** 공항에서 타는 길: 날짜 곁이나 "Time:" 줄의 시각. 비행기 이야기도, 닿는다는 말도 없는 글에서만. */
const BESIDE = { en: ['(?:^|\\n)(?:date ?(?:and time)?[:\\n] ?)?«D»,? ?(?:at )?«P»(?=[.,]?(?:\\n|$))', '(?:^|\\n)time ?[:\\n] ?«P»(?=[.,]?(?:\\n|$))'], ja: ['(?:^|\\n)(?:日時|日付)?[:：\\n]?«D»の?«P»(?=[。、]?(?:\\n|$))', '(?:^|\\n)(?:時間|時刻)[:：\\n]?«P»(?=[。、]?(?:\\n|$))'], zh: ['(?:^|\\n)(?:日期|时间|時間)?[:：\\n]?«D»[,，]?«P»(?=[。,，]?(?:\\n|$))', '(?:^|\\n)(?:时间|時間)[:：\\n]?«P»(?=[。,，]?(?:\\n|$))'] };
const REACHING = /\b(?:drop\w*|arriv\w*|reach\w*|get to|be (?:at|in|there)|check ?-?in|by|before|until|destination|back)\b|降車|到着|着|目的地|行き先|まで(?:に)|下车|下車|到达|到達|抵达|抵達|落地|前到|入住/iu;
/** 비행기가 떠나는 공항에 내리는 때라는 말이 바로 붙은 시각. */
const FLIGHT = '(?:(?:(?:our|my|the) )?(?:flight|plane)(?: (?:number )?«K»)?|«K»)';
const LANDED = {
  en: [`${FLIGHT}(?: (?:is|will be|will))?(?: (?:arriv(?:es?|ing|al)|lands?|landing))(?: time)?(?: (?:in|at) ${AT}«F»)?${ON}(?:[:\\n] ?)?${BY}«A»`, `(?:arriving|landing|arrive|land)(?: with «K»)? (?:in|at) ${AT}«F»${ON}${BY}«A»`, `(?<![a-z])(?:lands?|landing)(?: time)?(?: ?[:\\n])?${ON}${BY}«A»`, '«A» landing'],
  ja: ['(?:便名?|フライト|飛行機|«K»)(?:は|が|で|[:：]|、)*(?:«K»)?(?:は|が|で|便|、|,)*(?:«D»の?)?«A»(?:に|頃|ごろ)*(?:到着|着|着陸)', '«F»(?:に|へ)?(?:«D»の?)?«A»(?:に|頃|ごろ)*(?:到着|着)', '«A»(?:に|頃|ごろ)*«F»(?:に|へ)?(?:到着|着)', '«A»(?:に|頃|ごろ)*着陸', '«A»(?:に)?(?:到着|着)[(（]«K»便?[)）]'],
  zh: ['(?:航班|飞机|飛機|«K»)(?:号|號)?[:：]?(?:«K»)?[,，]?(?:«D»)?«A»(?:左右)?(?:到达|到達|抵达|抵達|落地|降落)', '«A»(?:左右)?(?:到达|到達|抵达|抵達|落地|降落)«F»', '«A»的?(?:航班|飞机|飛機)(?:到达|到達|抵达|抵達|落地|降落)', '«A»(?:左右)?(?:落地|降落)', '(?:航班|飞机|飛機)(?:到达|到達|抵达|抵達|落地)(?:时间|時間)?[:：]?«A»'],
};
/** 편명이 있는 글의 "Arrival: 10:00". 내릴 곳의 줄에 있으면 거기 닿을 때다. */
const ARRIVES = { en: [`arriv(?:al|es?|ing)(?: time)?(?: ?[:\\n])? ?${BY}«A»`, '«A» arrival'], ja: ['到着(?:時[刻間])?(?:は|[:：\\n])?«A»', '«A»(?:に|頃|ごろ)*(?:到着|着)'], zh: ['«A»(?:左右)?(?:到达|到達|抵达|抵達)', '(?:到达|到達|抵达|抵達)(?:时间|時間)?[:：\\n]?«A»'] };
const AT_GOAL = re(`«G»|${LODGING}|drop|destination|目的地|行き先|降車|ホテル|宿|酒店|民宿|下车|下車`);
const DROP = /\b(?:drop\w*|destination)\b|目的地|行き先|降車|下车|下車/iu;
/** 표에서 내릴 곳의 줄 바로 아래에 적은 시각은 거기 닿을 때일 수 있다: "Drop-off: Myeongdong / Time: 22:30". */
const underGoal = (text, key) => { const lines = text.split('\n'); const at = lines.findIndex((line) => line.includes(MARK[key])); return at > 0 && (DROP.test(lines[at - 1]) || lines[at - 1].includes(MARK.G)) && !lines[at - 1].includes(MARK.F); };
const any = (forms, text) => forms.some((form) => re(form).test(text));

function timeStated(text, { language, tour, fromAirport, toAirport }) {
  const [p, a, x] = ['P', 'A', 'X'].map((key) => count(text, key));
  if (p + a + x > 1) return false;
  if (tour) return !a && !x && !FLYING.test(text) && (!p || any(PICKUP[language], text)); // 비행기 이야기가 있으면 그 날짜와 시각이 누구의 것인지 모른다
  if (x) return toAirport;
  const flying = FLYING.test(text);
  if (p) {
    if (any(PICKUP[language], text)) return true;
    const [part] = around(text, 'P');
    if (!toAirport && !(flying && /出発|出发|出發/.test(part)) && any(ROAD[language], text) && !REACHING.test(part.replace(re('«G»(?:まで)?', 'giu'), ' '))) return true;
    // 공항에 가는 날 "10時に明洞から", "10点从酒店出发" 은 타는 때다. 편명 곁의 出発 는 비행기가 뜨는 때일 수 있다.
    if (toAirport && !flying && any(['«P»(?:に|頃|ごろ|、)*«F»(?:の?ホテル)?(?:から|より|を?出発)', '«P»[,，]?(?:从|從|由)«F»', `^(?:on )?«D»,? ?${BY}«P»,? from ${AT}«F»`], text) && !REACHING.test(part.replace(re('«G»(?:まで|へ)?', 'giu'), ' '))) return true;
    return fromAirport && !flying && !underGoal(text, 'P') && !REACHING.test(text.replace(re('«G»まで|drop ?-?off(?= ?[:\\n] ?(?:(?:the|our|my) )?(?:hotel in )?«G»(?:\\n|$))|destination(?= ?[:\\n] ?«G»(?:\\n|$))|(?:目的地|行き先|降車(?:場所|地)?|下车(?:地点)?|下車(?:地點)?)(?=[:：\\n]«G»(?:\\n|$))', 'giu'), ' ')) && any(BESIDE[language], text);
  }
  if (a) {
    if (!fromAirport) return false;
    const [part] = around(text, 'A');
    // "降車場所：明洞のホテル（22時30分着)": 시각 앞에 내릴 곳이 있으면 거기 닿을 때다. 떠나는 공항을 같은 문장에서 말했을 때만 다르다.
    const ahead = part.slice(0, part.indexOf(MARK.A));
    if (DROP.test(ahead)) return false;
    if (any(LANDED[language], text)) return !AT_GOAL.test(ahead) || re('(?:«F»|«K»|flight|lands?|landing|フライト|便|航班|飞机|飛機)[^。.]*$').test(ahead.slice(ahead.lastIndexOf(MARK.G) + 1)) || re('^[^。.]{0,6}«F»').test(part.slice(part.indexOf(MARK.A) + 1));
    return flying && !underGoal(text, 'A') && any(ARRIVES[language], text) && !AT_GOAL.test(part);
  }
  return true;
}

/** 비행기가 떠나온 곳은 타는 곳이 아니다. "Our flight KE123 is from «F»", "«F»からの便". */
const FLOWN_FROM = [re(`(?:\\bflights?\\b|\\bfly(?:ing)?\\b|\\bflew\\b|\\bplane\\b|«K»)[^.!?\\n]{0,40}\\b(?:from|leav\\w*|depart\\w*(?: from)?|out of) ${AT}«F»`), re('«F»(?:から|発)の?(?:便|フライト|飛行機|«K»)'), re('(?:从|從)?«F»(?:的|飞|飛|起飞|起飛|出发的|出發的)(?:来|來)?的?(?:航班|飞机|飛機|«K»)?(?<!«F»的)'), re('(?:から|より)の?便')];

/** 그 날짜가 타는 날이 아닐 수 있는 말: 한국에 오는 날, 여행이나 머무는 기간, 비행기가 떠나온 곳의 날짜(밤을 넘겨 오면 다음 날 내린다). */
export const ABROAD = '(?:singapore|malaysia|kuala lumpur|usa|us|united states|america|new york|los angeles|san francisco|canada|toronto|vancouver|australia|sydney|melbourne|new zealand|auckland|uk|united kingdom|england|london|ireland|germany|frankfurt|france|paris|netherlands|amsterdam|philippines|manila|indonesia|jakarta|bali|thailand|bangkok|vietnam|hanoi|india|delhi|mumbai|hong kong|taiwan|taipei|japan|tokyo|osaka|china|beijing|shanghai|israel|uae|dubai|south africa|brazil|mexico)';
const OTHER_DAY = new RegExp(`\\b(?:visit\\w*|coming|come|travel\\w*|trip|holiday|vacation|in (?:south )?korea|to (?:south )?korea|stay\\w*|from (?:the )?${ABROAD})\\b|旅行|旅游|旅遊|来韩|來韓|(?:来|來|去|到|在)(?:韩国|韓國)|訪韓|韓国(?:に|へ)|泊|滞在|住(?!所)`, 'iu');
const RIDE_DAY = re("«F»|«G»|«Y»|«P»|«A»|«X»|\\b(?:van|car|vehicle|transfer|ride|pick|tour|lands?|landing|arriv\\w*)\\b|車|车|送迎|接送|迎え|到着|到达|到達|落地|抵达|抵達");
/** 날짜가 적힌 자리마다, 바로 곁의 말이 여행 이야기뿐이면 타는 날이 아니다. 한 자리라도 타는 날로 적었으면 안다. */
function dayStated(text) {
  const spots = [...text.matchAll(new RegExp(MARK.D, 'g'))].map((found) => found.index);
  if (!spots.length) return true;
  return spots.some((at) => {
    const part = sentence(text, at);
    const here = part.indexOf(MARK.D);
    const near = (words, last) => { // 날짜에 가장 가까운 말이 여행 이야기인가
      const own = [...words.matchAll(new RegExp(OTHER_DAY.source, 'giu'))].map((found) => (last ? words.length - found.index - found[0].length : found.index));
      const ride = [...words.matchAll(new RegExp(RIDE_DAY.source, 'giu'))].map((found) => (last ? words.length - found.index - found[0].length : found.index));
      return own.length > 0 && Math.min(...own) < (ride.length ? Math.min(...ride) : 1e9) ? Math.min(...own) : -1;
    };
    // 일본어와 중국어는 쉼표로 말이 갈린다: "1月27日，4个人，我们住在明洞".
    const comma = /[a-z]{3}/i.test(part) ? /\u0000/ : /[,，、]/;
    const before = near(part.slice(0, here).split(comma).pop(), true);
    const after = near(part.slice(here + 1).split(comma)[0], false);
    return !(before >= 0 && before < 30) && !(after >= 0 && after < (/[a-z]/i.test(part) ? 30 : 6));
  });
}
/** 며칠 쓰는 차를 찾는 말일 수 있다: "a car with driver in Korea", "a van for our vacation", "韓国旅行の専用車". 그 문장에 길이나 공항 마중이 있으면 이 길의 차다. */
const CAR = /\b(?:van|car|vehicle|transport|transportation)\b|専用車|专车|專車|用车|用車|(?:送迎|の)車|スタリア/iu;
const WHOLE_TRIP = /\bwith (?:a |the )?driver\b|\bin (?:south )?korea\b|\b(?:trip|holiday|vacation)\b|旅行|旅游|旅遊/iu;
const THIS_ROAD = re('«F»|«G»|\\b(?:transfer|pick ?-?up|drop ?-?off|one ?-?way)\\b|迎え|片道|接机|接機|送机|送機|单程|單程');
const wholeTrip = (text) => text.split(/[.!?。！？\n;；]/).some((part) => CAR.test(part) && WHOLE_TRIP.test(part) && !THIS_ROAD.test(part));
/** 공항에 가는 날 시각 바로 뒤의 비행기는 그 비행기의 시각일 수 있다: "pickup 10:00 flight KE123". */
const FLIGHT_AFTER = re("«P»[ ,(（、，]*(?:for |の|的)?(?:the |our |my )?(?:flight|plane|«K»|便|フライト|飛行機|航班|飞机|飛機)");

/** 카시트: 달라고 한 문장에서만 값을 더한다. 짐과 함께 늘어놓은 것, 가져온다는 것, 물어만 본 것은 모른다. */
const SEAT_PLEASE = [re("(?:(?:we|i)(?: would|'d)? (?:need|want|require|like)|please (?:add|include|provide|prepare)|(?:add|include)|\\bwith) (?:also )?(?:a |an |one |1 )?«C»"), re('«C» ?[:=] ?(?:1|one|yes)\\b'), re('«C»(?:を|が)?(?:1|一)?(?:台|つ|個)?(?:も)?(?:必要です|お願い)'), re('(?:需要|要)(?:一|1)?(?:个|個)?«C»')];
const SEAT_OWN = /\b(?:bring\w*|brought|have|has|having|own|carry\w*|carrying|travel\w*|come|coming|got|our (?!\uE000|\uE001|hotel|airbnb|\uE00B|\d)|my (?!hotel|airbnb|\uE00B|\d)|if|must|optional|maybe|in it|no|not|don't)\b|\uE007|持|ある|あり|有(?!\uE006)|带|帶|自/iu;

/**
 * @param {string} text 값을 MARK 로 바꾼 글(빈칸을 추린 것. ja·zh 는 빈칸 없이)
 * @param {string} raw 줄 머리의 번호를 지우기 전의 글
 * @returns {string} 확실하지 않은 까닭. 빈 글이면 사실마다 제자리에 있다
 */
export function notSure(text, raw, { language, tour = false, seats = 0, fromAirport = false, toAirport = false }) {
  if (NUMBERED.test(raw)) return 'numbered list';
  if (MORE_PEOPLE.some((form) => form.test(text))) return 'people';
  if (FLOWN_FROM.some((form) => form.test(text))) return 'flight from';
  if (!dayStated(text)) return 'day';
  if (!tour && count(text, 'D') && wholeTrip(text)) return 'whole trip';
  if (toAirport && FLIGHT_AFTER.test(text)) return 'time';
  if (!timeStated(text, { language, tour, fromAirport, toAirport })) return !tour && count(text, 'A') === 1 && (underGoal(text, 'A') || AT_GOAL.test(around(text, 'A')[0])) ? 'goal time' : 'time';
  // "to our hotel and to our Airbnb in Myeongdong": 묵는 곳이 둘이면 내리는 곳도 둘일 수 있다.
  const stays = new Set((text.match(new RegExp(LODGING, 'gi')) || []).map((word) => word.toLowerCase().replace(' ', '')));
  if (stays.size > 1 || (text.match(re(`\\bto (?:the|our|my) ${LODGING}`, 'giu')) || []).length > 1) return 'two stays';
  if (seats > 0) {
    const [part] = around(text, 'C');
    if (count(text, 'C') !== 1 || !part || !SEAT_PLEASE.some((form) => form.test(part)) || SEAT_OWN.test(part) || re('«C»[^\\n]{0,3}\\n? ?(?:no|none|not|n/?a|0|不|无|無|なし)(?![a-z])').test(text)) return 'seat';
  }
  return '';
}
