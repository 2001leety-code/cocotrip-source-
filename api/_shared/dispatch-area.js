/**
 * 수락 전 배차 글에 쓰는 지역 이름 (2026-12-23 운영자: 호텔은 숨기고 "명동"처럼 지역 이름은 꼭 보인다).
 *
 * 배차 요청 글은 활성 기사 모두가 받는다. 그래서 손님이 적은 글(호텔 이름·주소)을 잘라 쓰지 않고, 그 글에서 **아래 표에 있는 이름을
 * 찾아 표의 글자만** 돌려준다 — 못 찾으면 빈 글이고, 어떤 글이 와도 호텔 이름이나 상세 주소가 새지 않는다.
 * 순서: 저장 코드(ICN·seoul-central) → 공항 → 동네(명동) → 시·군·구(서울 중구) → 시(서울).
 */
import { customerDropoffLabel } from './place-labels.js';

/** 경유지 이름 뒤에 붙는 지역을 주소에서 못 읽었을 때(src/lib/charterExtras.ts charterStopsMemo → stop-notes.js). */
export const STOP_REGION_UNKNOWN = '지역 모름';

/** 지역을 못 찾은 예약. 기사가 거리를 물어볼 수 있게 까닭을 적는다. */
export const DISPATCH_AREA_UNKNOWN = '지역 확인 필요 (운영자에게 물어봐 주세요)';

const AIRPORTS = [
  ['ICN', /인천\s*(?:국제)?\s*공항|\bincheon\s+(?:int\S*\s+)?airport\b|\bICN\b|仁川.{0,4}(?:空港|机场)/i],
  ['GMP', /김포\s*(?:국제)?\s*공항|\bgimpo\s+(?:int\S*\s+)?airport\b|\bGMP\b|金浦.{0,4}(?:空港|机场)/i],
  ['PUS', /김해\s*(?:국제)?\s*공항|\bgimhae\s+(?:int\S*\s+)?airport\b|\bPUS\b|金海.{0,4}(?:空港|机场)/i],
  ['CJU', /제주\s*(?:국제)?\s*공항|\bjeju\s+(?:int\S*\s+)?airport\b|\bCJU\b|[済济]州.{0,4}(?:空港|机场)/i],
];
// 공항 이름이 붙은 숙소("○○호텔 김포공항점")는 공항이 아니다 — 기사가 공항으로 가면 손님을 못 만난다.
const LODGING = /호텔|호스텔|모텔|스테이|게스트\s*하우스|레지던스|리조트|펜션|공항\s*점|\b(?:hotels?|hostel|motel|stay|inn|guest\s*house|residence|resort|suites?|hyatt|hilton|marriott|best western|ramada|novotel|ibis|sheraton)\b|ホテル|旅館|酒店|[饭飯]店/i;
const TERMINAL = /(?:제\s*)?([12])\s*(?:여객\s*)?터미널|\bT([12])\b|\bterminal\s*([12])\b/i;

// 시·도와 자치구. 구 이름은 도시마다 겹쳐서(중구·서구) 도시를 안 뒤에만 읽는다.
// [구, 영어] — 영어는 "Jung-gu" 의 앞부분.
const METROS = {
  서울: {
    en: 'seoul', cjk: /ソウル|首尔|首爾/,
    gu: { 중구: 'jung', 종로구: 'jongno', 마포구: 'mapo', 용산구: 'yongsan', 강남구: 'gangnam', 서초구: 'seocho', 송파구: 'songpa', 영등포구: 'yeongdeungpo', 강서구: 'gangseo', 성동구: 'seongdong', 광진구: 'gwangjin', 동대문구: 'dongdaemun', 서대문구: 'seodaemun', 강동구: 'gangdong', 구로구: 'guro', 금천구: 'geumcheon', 관악구: 'gwanak', 동작구: 'dongjak', 은평구: 'eunpyeong', 노원구: 'nowon', 도봉구: 'dobong', 강북구: 'gangbuk', 성북구: 'seongbuk', 중랑구: 'jungnang', 양천구: 'yangcheon' },
  },
  부산: {
    en: 'busan', cjk: /釜山/,
    gu: { 해운대구: 'haeundae', 수영구: 'suyeong', 부산진구: 'busanjin', 중구: 'jung', 서구: 'seo', 동구: 'dong', 남구: 'nam', 북구: 'buk', 영도구: 'yeongdo', 동래구: 'dongnae', 사하구: 'saha', 금정구: 'geumjeong', 강서구: 'gangseo', 연제구: 'yeonje', 사상구: 'sasang', 기장군: 'gijang' },
  },
  인천: { en: 'incheon', cjk: /仁川/, gu: { 중구: 'jung', 연수구: 'yeonsu', 남동구: 'namdong', 부평구: 'bupyeong', 계양구: 'gyeyang', 서구: 'seo', 동구: 'dong', 미추홀구: 'michuhol', 강화군: 'ganghwa' } },
  대구: { en: 'daegu', cjk: /大邱/, gu: { 중구: 'jung', 동구: 'dong', 서구: 'seo', 남구: 'nam', 북구: 'buk', 수성구: 'suseong', 달서구: 'dalseo', 달성군: 'dalseong' } },
  대전: { en: 'daejeon', cjk: /大田/, gu: { 중구: 'jung', 동구: 'dong', 서구: 'seo', 유성구: 'yuseong', 대덕구: 'daedeok' } },
  광주: { en: 'gwangju', cjk: /光州/, gu: { 동구: 'dong', 서구: 'seo', 남구: 'nam', 북구: 'buk', 광산구: 'gwangsan' } },
  울산: { en: 'ulsan', cjk: /蔚山/, gu: { 중구: 'jung', 남구: 'nam', 동구: 'dong', 북구: 'buk', 울주군: 'ulju' } },
  제주: { en: 'jeju', cjk: /[済济濟]州/, gu: { 제주시: 'jeju-si', 서귀포시: 'seogwipo' } },
};
// 그 밖의 시·군(이름만). 영어는 한 낱말로 맞는다.
const TOWNS = {
  수원: 'suwon', 용인: 'yongin', 성남: 'seongnam', 고양: 'goyang', 파주: 'paju', 김포: 'gimpo', 가평: 'gapyeong', 양평: 'yangpyeong', 포천: 'pocheon', 평택: 'pyeongtaek', 안산: 'ansan', 안양: 'anyang', 부천: 'bucheon', 광명: 'gwangmyeong', 하남: 'hanam', 화성: 'hwaseong', 이천: 'icheon', 여주: 'yeoju', 남양주: 'namyangju', 의정부: 'uijeongbu',
  춘천: 'chuncheon', 강릉: 'gangneung', 속초: 'sokcho', 평창: 'pyeongchang', 정선: 'jeongseon', 원주: 'wonju', 홍천: 'hongcheon', 양양: 'yangyang', 동해: 'donghae', 삼척: 'samcheok', 태백: 'taebaek', 인제: 'inje', 고성: 'goseong', 횡성: 'hoengseong', 철원: 'cheorwon',
  세종: 'sejong', 청주: 'cheongju', 충주: 'chungju', 제천: 'jecheon', 단양: 'danyang', 천안: 'cheonan', 아산: 'asan', 공주: 'gongju', 부여: 'buyeo', 보령: 'boryeong', 태안: 'taean',
  전주: 'jeonju', 군산: 'gunsan', 무주: 'muju', 남원: 'namwon', 여수: 'yeosu', 순천: 'suncheon', 목포: 'mokpo', 담양: 'damyang', 보성: 'boseong',
  경주: 'gyeongju', 안동: 'andong', 포항: 'pohang', 구미: 'gumi', 창원: 'changwon', 진주: 'jinju', 통영: 'tongyeong', 거제: 'geoje', 김해: 'gimhae', 양산: 'yangsan', 남해: 'namhae',
};

// 동네: [보여 줄 이름, 도시, 그 동네가 걸친 구, 찾는 글]. 구가 적혀 있는데 다르면(호텔 이름만 "강남") 쓰지 않는다.
// 다른 도시에도 흔한 이름은 needsCity — 도시가 같이 적혀 있을 때만.
const AREAS = [
  ['명동', '서울', ['중구'], /(?<!광)명동|\bmyeong-?dong\b|明洞/i],
  ['을지로', '서울', ['중구'], /을지로|\beulji-?ro\b|乙支路/i],
  ['남대문', '서울', ['중구'], /남대문|\bnamdaemun\b|南大[門门]/i],
  ['동대문', '서울', ['중구', '종로구', '동대문구'], /동대문|\bdongdaemun\b|東大門|东大门/i],
  ['서울역', '서울', ['중구', '용산구'], /서울역|\bseoul station\b|ソウル駅|首[尔爾]站/i],
  ['광화문', '서울', ['종로구', '중구'], /광화문|\bgwanghwamun\b|光化[門门]/i],
  ['인사동', '서울', ['종로구'], /인사동|\binsa-?dong\b|仁寺洞/i],
  ['종로', '서울', ['종로구', '중구'], /(?<![가-힣])종로|\bjongno\b|\bjong-?ro\b|鍾路|钟路/i, 'needsCity'],
  ['홍대', '서울', ['마포구', '서대문구'], /홍대|\bhongdae\b|弘大/i],
  ['합정', '서울', ['마포구'], /합정|\bhapjeong\b/i],
  ['신촌', '서울', ['서대문구', '마포구'], /신촌|\bsinchon\b|新村/i],
  ['마포', '서울', ['마포구'], /(?<![가-힣])마포|\bmapo\b|麻浦/i],
  ['여의도', '서울', ['영등포구'], /여의도|\byeouido\b|汝矣[島岛]/i],
  ['이태원', '서울', ['용산구'], /이태원|\bitaewon\b|梨泰院/i],
  ['용산', '서울', ['용산구'], /(?<![가-힣])용산|\byongsan\b|[龍龙]山/i, 'needsCity'],
  ['압구정', '서울', ['강남구'], /압구정|\bapgujeong\b|狎[鴎鷗]亭/i],
  ['청담', '서울', ['강남구'], /청담|\bcheongdam\b|清潭/i],
  ['삼성동', '서울', ['강남구'], /삼성동|삼성역|코엑스|\bcoex\b|\bsamseong\b/i, 'needsCity'],
  ['역삼', '서울', ['강남구'], /역삼|\byeoksam\b/i],
  ['강남', '서울', ['강남구', '서초구'], /(?<![가-힣])강남|\bgangnam\b|江南/i],
  ['잠실', '서울', ['송파구'], /잠실|\bjamsil\b|蚕室|蠶室/i],
  ['성수', '서울', ['성동구'], /성수동|성수역|\bseongsu\b|聖水/i],
  ['마곡', '서울', ['강서구'], /마곡|\bmagok\b/i],
  ['해운대', '부산', ['해운대구'], /해운대|\bhaeundae\b|海[雲云]台/i],
  ['광안리', '부산', ['수영구'], /광안리|\bgwang-?all?i\b|[広廣广]安里/i],
  ['서면', '부산', ['부산진구'], /(?<![가-힣])서면|\bseomyeon\b|西面/i, 'needsCity'],
  ['남포동', '부산', ['중구'], /남포동|남포역|\bnampo(?:-?dong)?\b|南浦/i],
  ['기장', '부산', ['기장군'], /(?<![가-힣])기장|\bgijang\b/i, 'needsCity'],
  ['송도', '인천', ['연수구'], /송도|\bsongdo\b|松島/i, 'needsCity'],
  ['영종도', '인천', ['중구'], /영종|\byeongjong\b/i],
  ['중문', '제주', ['서귀포시'], /중문|\bjungmun\b/i, 'needsCity'],
  ['애월', '제주', ['제주시'], /애월|\baewol\b|涯月/i],
  ['성산', '제주', ['서귀포시'], /(?<![가-힣])성산|\bseongsan\b/i, 'needsCity'],
  ['서귀포', '제주', ['서귀포시'], /서귀포|\bseogwipo\b|西[帰归歸]浦/i],
];

// 도시 이름 없이 적히는 여행지
const SPOTS = [
  ['가평·남이섬', /남이섬|\bnami(?:\s+island|seom)?\b|南怡/i],
  ['파주 DMZ', /\bDMZ\b|임진각|\bimjingak\b/i],
  ['고양 킨텍스', /킨텍스|\bkintex\b/i],
  ['용인', /에버랜드|\beverland\b/i],
  ['속초', /설악산|\bseoraksan\b|\bmt\.?\s*seorak\b/i],
  ['평창', /용평|알펜시아|\byongpyong\b|\balpensia\b/i],
];
// "서울 서울역"·"제주 제주시" 처럼 도시를 두 번 적지 않는다.
const withCity = (city, name) => (name.startsWith(city) ? name : `${city} ${name}`);

// 한글 이름은 낱말의 앞이고 뒤가 비었거나 행정 이름일 때만("광명동"·"수원갈비집"이 광명·수원으로 읽히지 않는다).
const koTown = (name) => new RegExp(`(?<![가-힣])${name}(?:특별자치시|특별자치도|특별시|광역시|시내|시|군|역|도)?(?![가-힣])`);
const enWord = (name, tail = '') => new RegExp(`\\b${name}${tail}\\b`, 'i');
const guIn = (text, gu) => Object.keys(gu).find((ko) => new RegExp(`(?<![가-힣])${ko}(?![가-힣])`).test(text)
  || (gu[ko] === 'jeju-si' ? /\bjeju-?\s?si\b/i : enWord(gu[ko], '-?\\s?(?:gu|gun|si)')).test(text));

/**
 * 손님이 적은 장소 글 → 지역 이름. 돌려주는 글자는 늘 위 표의 것이다.
 * @param {unknown} value  bookings.pickupLocation / dropoffLocation
 * @returns {string} "서울 명동", "서울 중구", "강릉", "인천국제공항 1터미널" 또는 ''
 */
export function dispatchArea(value) {
  const text = typeof value === 'string' ? value.normalize('NFC').trim() : '';
  if (!text) return '';
  const code = customerDropoffLabel(text, 'ko');
  if (code !== text) return code;

  const metros = Object.keys(METROS).filter((ko) => koTown(ko).test(text) || enWord(METROS[ko].en).test(text) || METROS[ko].cjk.test(text));
  // 경기도 광주시는 전라도의 광주광역시가 아니다(수백 km 떨어져 있다).
  const gyeonggi = /경기|\bgyeonggi\b|京畿/i.test(text) && metros.includes('광주');
  if (gyeonggi) metros.splice(metros.indexOf('광주'), 1);
  const airport = AIRPORTS.find(([, re]) => re.test(text));
  if (airport && LODGING.test(text)) {
    // 공항 이름을 뺀 나머지에서 동네·구를 찾고, 없거나 도시뿐이면 "○○공항 근처"
    const area = dispatchArea(text.replace(airport[1], ' '));
    return area && !METROS[area] ? area : `${customerDropoffLabel(airport[0], 'ko')} 근처`;
  }
  if (airport) {
    const t = TERMINAL.exec(text);
    return customerDropoffLabel(airport[0], 'ko') + (t ? ` ${t[1] || t[2] || t[3]}터미널` : '');
  }

  // 광역시·서울이 없고 다른 시·군이 적혀 있으면 그 이름이 답이다("청주 강남호텔"은 서울이 아니다).
  const town = Object.keys(TOWNS).find((ko) => koTown(ko).test(text)) || Object.keys(TOWNS).find((ko) => enWord(TOWNS[ko]).test(text));
  if (town && !metros.length) return town;
  if (gyeonggi && !metros.length) return '경기 광주';

  // 구가 맞는 도시가 먼저("Lotte Hotel Seoul (부산 …구)" 는 부산).
  const districts = metros.map((metro) => [metro, guIn(text, METROS[metro].gu)]).filter(([, gu]) => gu);
  for (const [name, city, gus, re, needsCity] of AREAS) {
    if (!re.test(text)) continue;
    if (metros.length ? !metros.includes(city) : needsCity) continue;
    if (districts.length && !districts.some(([metro, gu]) => metro === city && gus.includes(gu))) continue;
    return withCity(city, name);
  }
  if (districts.length) return withCity(...districts[0]);
  const spot = SPOTS.find(([, re]) => re.test(text));
  return spot ? spot[0] : metros[0] || '';
}

/** 배차 글에 넣는 글자. 지역을 못 찾으면 까닭을 적고, 적힌 글은 절대 그대로 내보내지 않는다. */
export const dispatchAreaText = (value) => dispatchArea(value) || DISPATCH_AREA_UNKNOWN;
