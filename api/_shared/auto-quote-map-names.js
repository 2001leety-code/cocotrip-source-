/**
 * 지도에서 찾을 이름 (2027-01-02). 여기 적힌 말로만 된 곳을 한국어로 바꿔 찾는다. 모르는 말이 하나라도 있으면 찾지 않고 금액을 비워 둔다.
 * 그래서 "Mina's Airbnb" 처럼 사람 이름이 든 곳은 지도 회사로 가지 않는다: 나가는 것은 이 표의 오른쪽에 있는 한국어뿐이다.
 * 더할 때: 널리 알려진 곳과 호텔 상표만. 오른쪽이 빈 것은 이름이 아닌 말이라 버린다.
 */
const NAMES = {
  'icn|incheon (?:airport,? )?(?:terminal|t) ?[12]': '인천공항', gmp: '김포공항', pus: '김해공항', 'seoul station|ソウル駅|首尔站': '서울역', 'busan station|釜山駅|釜山站': '부산역',
  'lotte world(?: tower)?': '롯데월드', coex: '코엑스', 'petite france': '쁘띠프랑스', legoland: '레고랜드', 'garden of morning calm|morning calm': '아침고요수목원',
  'incheon|仁川': '인천', 'gimpo|金浦': '김포', 'gimhae|金海': '김해', 'seoul|ソウル|首尔|首爾': '서울', 'busan|釜山': '부산',
  'myeong-?dong|明洞': '명동', 'hong-?dae|hongik|弘大|ホンデ': '홍대', 'jongno|鍾路|钟路': '종로', 'insa-?dong|仁寺洞': '인사동', 'bukchon|北村': '북촌한옥마을', 'gwanghwamun|光化門|光化门': '광화문', 'dongdaemun|東大門|东大门': '동대문', 'namdaemun|南大門|南大门': '남대문', euljiro: '을지로', 'itaewon|梨泰院': '이태원', 'yongsan|龍山|龙山': '용산', 'mapo|麻浦': '마포', 'yeouido|汝矣島|汝矣岛': '여의도', 'seongsu|聖水|圣水': '성수',
  'gangnam|江南|カンナム': '강남', 'jamsil|蚕室': '잠실', 'songpa|松坡': '송파', 'seocho|瑞草': '서초', 'haeundae|海雲台|海云台': '해운대', 'gwangalli|gwangan|広安里|广安里': '광안리', 'seomyeon|西面': '서면', 'nampo(?:-?dong)?|南浦洞': '남포동', 'centum(?: city)?': '센텀시티', gamcheon: '감천문화마을', 'gijang|osiria': '기장 오시리아',
  'suwon|水原': '수원', 'yongin|龍仁|龙仁': '용인', 'everland|エバーランド|爱宝乐园': '에버랜드', 'gapyeong|加平': '가평', 'nami(?: island)?|南怡[島岛]|ナミソム': '남이섬', 'chuncheon|春川': '춘천', 'pyeong-?chang|平昌': '평창', 'yong-?pyong(?: (?:ski )?resort)?|龍平|龙平': '용평리조트', 'alpensia(?: (?:ski )?resort)?|アルペンシア': '알펜시아리조트',
  'vivaldi(?: park)?(?: (?:ski )?resort)?': '비발디파크', 'high ?1(?: (?:ski )?resort)?': '하이원리조트', 'muju(?: (?:ski )?resort| deogyusan resort)': '무주덕유산리조트', 'muju|茂朱': '무주', 'phoenix (?:park|pyeongchang)': '휘닉스파크', 'elysian(?: gangchon)?': '엘리시안강촌', hongcheon: '홍천', sabuk: '사북',
  'gangneung|江陵': '강릉', 'sokcho|束草': '속초', 'seoraksan|雪岳山': '설악산', 'gyeongju|慶州|庆州': '경주', 'jeonju|全州': '전주', 'andong|安東|安东': '안동', hahoe: '하회마을', 'yeosu|麗水|丽水': '여수', 'damyang|潭陽|潭阳': '담양', 'daegu|大邱': '대구', 'daejeon|大田': '대전',
  'ulsan|蔚山': '울산', changwon: '창원', pohang: '포항', cheonan: '천안', 'cheongju|清州': '청주', 'sejong|世宗': '세종', 'gwangju|光州': '광주', suncheon: '순천', mokpo: '목포', tongyeong: '통영', geoje: '거제', 'songdo|松島|松岛': '송도', ilsan: '일산', bundang: '분당', 'paju|坡州': '파주', pyeongtaek: '평택', icheon: '이천', wonju: '원주', donghae: '동해', samcheok: '삼척', jeongseon: '정선', boryeong: '보령', gongju: '공주', buyeo: '부여', danyang: '단양',
  'welcome center': '', '(?:international |int\'?l |intl )?airport|空港|机场|機場': '공항', 'station|駅|站': '역', 'terminal ?[12]?|t[12]': '', 'hotels?|ホテル|酒店|宾馆|賓館|饭店|飯店': '호텔', 'beach|海水浴場': '해수욕장',
  'our|my|the|in|at|near|area|city|south|korea|airbnb|guest ?-?house|hostel|accommodation|apartment|residence|downtown|resort|ski|エリア|附近|周辺|市内|市区|市區|民宿|旅館|の|的': '',
};
/** 호텔 상표. 이것이 있을 때만 "호텔" 이라는 말도 함께 찾는다: "our hotel in Myeongdong" 은 어느 호텔인지 모르니 명동으로 찾는다. */
const BRANDS = {
  'lotte|ロッテ|乐天|樂天': '롯데', 'shilla|新羅': '신라', hilton: '힐튼', marriott: '메리어트', 'park hyatt': '파크하얏트', hyatt: '하얏트', sheraton: '쉐라톤', novotel: '노보텔', ibis: '이비스', 'four seasons': '포시즌스', westin: '웨스틴', josun: '조선', intercontinental: '인터컨티넨탈', signiel: '시그니엘', conrad: '콘래드', sofitel: '소피텔', fairmont: '페어몬트', 'holiday inn': '홀리데이인', courtyard: '코트야드', l7: 'L7', skypark: '스카이파크', 'nine tree': '나인트리', paradise: '파라다이스', ananti: '아난티', grand: '그랜드', ambassador: '앰배서더', express: '익스프레스',
};
const ROWS = Object.entries({ ...NAMES, ...BRANDS }).map(([words, korean]) => [new RegExp(`^(?:${words})(?![a-z])`, 'i'), korean]);
/** 이것만으로는 어디인지 모른다. "Incheon" 은 공항인지 시내인지 알 수 없다. */
const COMMON = new Set(['인천', '김포', '김해', '호텔', '공항', '역', '해수욕장', '그랜드', '익스프레스', '서울', '부산']);
const BRAND = new Set(Object.values(BRANDS));

/** 표의 말로 바꾼 것. 모르는 말이 하나라도 있으면 빈 목록. */
function koreanWords(words) {
  let rest = String(words || '').normalize('NFKC').replace(/[()（）,，、·&]+|-(?![a-z])/gi, ' ').trim();
  const found = new Set();
  while (rest) {
    // 가장 길게 맞는 말부터: "muju resort" 가 "muju" 보다 먼저다.
    const [size, korean] = ROWS.reduce((best, [form, name]) => { const own = form.exec(rest)?.[0].length || 0; return own > best[0] ? [own, name] : best; }, [0, '']);
    if (!size) return [];
    if (korean) found.add(korean);
    rest = rest.slice(size).trim();
  }
  const order = (name) => (['서울', '부산'].includes(name) ? 0 : name === '호텔' ? 2 : 1);
  return [...found].sort((a, b) => order(a) - order(b));
}
const join = (names) => names.join(' ').replace(/ (?=(?:공항|역|해수욕장)(?: |$))/g, '');
/** 화면에 보일 한국어 뜻. */
export const koreanPlace = (words) => join(koreanWords(words));
/** @returns {string} 지도에서 찾을 이름. 모르는 말이 있거나 어디인지 알 수 없으면 빈 글 */
export function mapName(words) {
  const names = koreanWords(words);
  if (!names.some((name) => !COMMON.has(name))) return '';
  return join(names.some((name) => BRAND.has(name) && !COMMON.has(name)) ? names : names.filter((name) => !['호텔', '서울', '부산'].includes(name)));
}
