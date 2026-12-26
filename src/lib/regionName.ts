const NAMES: Record<string, string> = { Seoul: '서울', DMZ: 'DMZ', Busan: '부산', Gyeongju: '경주', Jeonju: '전주', Jeju: '제주', Suwon: '수원', Gapyeong: '가평', Chuncheon: '춘천', Sokcho: '속초', Gangneung: '강릉', Gangwon: '강원', Ganghwa: '강화', Danyang: '단양', Incheon: '인천', Pyeongchang: '평창', Andong: '안동', Muju: '무주', 'Multi-City': '여러 도시' };
/** 상품에 적힌 영어 지역 이름을 한글로. 모르는 이름은 그대로 둔다. */
export const regionName = (region: string | null | undefined): string => (region ? (NAMES[region] ? NAMES[region] : region) : '');
