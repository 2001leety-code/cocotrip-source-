// 하루 안내에 쓰는 장소 사진 표. 원본·촬영자·사진번호·자른 자리 = public/plan-guide/ASSET-SOURCES.md.
// 틀린 사진은 사진이 없는 것보다 나쁘다: 이름이 글자 그대로 같을 때만 준다(빈칸과 괄호 기호만 무시, 비슷한 이름은 없음).
// 모두 한국관광공사 공공누리 제1유형이라 출처 글은 사이트의 다른 사진과 같은 KOGL_PHOTO_CREDIT 을 쓴다
// (촬영자 이름은 화면에 적지 않는다, 운영자 2026-12-12). 화면에 크게 보여 줄 때는 KOGL_PHOTO_SOURCE_URL 링크도 건다.
import { KOGL_PHOTO_CREDIT } from '@/lib/koglPhotos';
import type { GuideLang, GuidePhoto } from './types';

export interface GuidePhotoPlace {
  /** 파일 이름: /plan-guide/<slug>.webp, /plan-guide/<slug>-s.webp */
  slug: string;
  /** 어느 도시 일정에서든 이곳뿐인 이름. */
  names: readonly string[];
  /** 다른 도시에도 있는 이름(예: 춘천 명동). 그날 도시가 cityWords 와 같을 때만 준다. */
  cityNames?: readonly string[];
  cityWords?: readonly string[];
  width: number;
  height: number;
  focus: readonly [number, number];
  fit: GuidePhoto['fit'];
}

const SEOUL = ['seoul', 'seoul city', '서울', '서울시', '서울특별시', 'ソウル', '首尔', '首爾'] as const;
const BUSAN = ['busan', 'busan city', '부산', '부산시', '부산광역시', '釜山'] as const;

export const GUIDE_PHOTO_PLACES: readonly GuidePhotoPlace[] = [
  { slug: 'gyeongbokgung', names: ['경복궁'], width: 1080, height: 2340, focus: [0.45, 0.62], fit: 'full' },
  { slug: 'bukchon', names: ['북촌한옥마을'], cityNames: ['북촌'], cityWords: SEOUL, width: 1080, height: 2340, focus: [0.55, 0.62], fit: 'full' },
  { slug: 'gwanghwamun', names: ['광화문'], width: 1080, height: 2340, focus: [0.5, 0.55], fit: 'full' },
  { slug: 'gwangjang', names: ['광장시장'], width: 1080, height: 2340, focus: [0.5, 0.62], fit: 'full' },
  { slug: 'myeongdong', names: [], cityNames: ['명동', '명동거리', '명동 쇼핑 거리', '명동 쇼핑'], cityWords: SEOUL, width: 1067, height: 1600, focus: [0.6, 0.5], fit: 'print' },
  { slug: 'banpo', names: ['반포대교', '반포대교 달빛무지개분수', '반포대교 무지개분수', '한강 반포대교 무지개분수', '달빛무지개분수', '반포한강공원', '한강공원(반포)'], width: 1080, height: 2340, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'n-seoul-tower', names: ['N서울타워', 'N서울타워(남산)', 'N서울타워 야경', '남산서울타워', '남산 N서울타워', '남산타워', '서울타워'], width: 1080, height: 2340, focus: [0.6, 0.5], fit: 'full' },
  { slug: 'gyeongju-bulguksa', names: ['불국사', '경주 불국사'], width: 960, height: 2080, focus: [0.5, 0.6], fit: 'full' },
  { slug: 'gyeongju-hwangnidan', names: ['황리단길', '경주 황리단길'], width: 780, height: 1690, focus: [0.5, 0.65], fit: 'full' },
  { slug: 'gyeongju-daereungwon', names: ['대릉원', '경주 대릉원', '대릉원(천마총)', '대릉원·천마총'], width: 860, height: 1864, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'gyeongju-cheomseongdae', names: ['첨성대', '경주 첨성대'], width: 860, height: 1864, focus: [0.5, 0.55], fit: 'full' },
  { slug: 'gyeongju-woljeonggyo', names: ['월정교', '경주 월정교'], width: 1080, height: 2340, focus: [0.5, 0.45], fit: 'full' },
  { slug: 'gyeongju-bomunjeong', names: ['보문정', '경주 보문정'], width: 960, height: 2080, focus: [0.55, 0.5], fit: 'full' },
  { slug: 'busan-gamcheon', names: ['감천문화마을', '부산 감천문화마을'], cityNames: ['감천'], cityWords: BUSAN, width: 853, height: 1066, focus: [0.55, 0.5], fit: 'print' },
  { slug: 'busan-haeundae', names: ['해운대', '해운대 해수욕장', '해운대 해변', '해운대 백사장', '부산 해운대'], width: 853, height: 1066, focus: [0.5, 0.6], fit: 'print' },
  { slug: 'busan-gwangan', names: ['광안대교', '광안리', '광안리 해수욕장', '광안리 해변', '광안리 야경', '광안대교 야경'], width: 1080, height: 2340, focus: [0.5, 0.6], fit: 'full' },
  { slug: 'busan-yonggungsa', names: ['해동용궁사', '부산 해동용궁사'], width: 780, height: 1690, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'busan-jagalchi', names: ['자갈치시장', '자갈치', '부산 자갈치시장'], width: 1080, height: 2340, focus: [0.5, 0.6], fit: 'full' },
  { slug: 'busan-gukje', names: ['국제시장', '부산 국제시장'], width: 1080, height: 2340, focus: [0.5, 0.65], fit: 'full' },
  { slug: 'busan-kkangtong', names: ['부평깡통시장', '부평깡통야시장', '부평깡통시장(야시장)', '깡통시장', '깡통야시장'], width: 1080, height: 2340, focus: [0.6, 0.4], fit: 'full' },
  { slug: 'busan-marine-city', names: ['더베이101', '마린시티'], width: 1080, height: 2340, focus: [0.5, 0.45], fit: 'full' },
  { slug: 'danyang-dodam', names: ['도담삼봉', '단양 도담삼봉'], width: 960, height: 2080, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'danyang-mancheonha', names: ['만천하스카이워크', '단양 만천하스카이워크'], width: 780, height: 1690, focus: [0.4, 0.6], fit: 'full' },
  { slug: 'danyang-gosu', names: ['고수동굴', '단양 고수동굴'], width: 1080, height: 2340, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'danyang-jando', names: ['단양강 잔도', '단양강 잔도길'], width: 780, height: 1690, focus: [0.5, 0.55], fit: 'full' },
  { slug: 'danyang-guinsa', names: ['구인사', '단양 구인사'], width: 860, height: 1864, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'danyang-gugyeong', names: ['단양 구경시장'], width: 1080, height: 1350, focus: [0.5, 0.6], fit: 'print' },
  { slug: 'nami', names: ['남이섬'], width: 780, height: 1690, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'petite-france', names: ['쁘띠프랑스', '가평 쁘띠프랑스'], width: 860, height: 1290, focus: [0.5, 0.6], fit: 'print' },
  { slug: 'paju-imjingak', names: ['임진각', '임진각 관광지', '임진각 평화누리공원', '임진각 평화공원', '파주 임진각'], width: 960, height: 2080, focus: [0.5, 0.5], fit: 'full' },
  { slug: 'paju-third-tunnel', names: ['제3땅굴', '파주 제3땅굴', 'DMZ 제3땅굴'], width: 1080, height: 939, focus: [0.5, 0.7], fit: 'print' },
  { slug: 'paju-dora-observatory', names: ['도라전망대', '도라산 전망대'], width: 854, height: 1067, focus: [0.5, 0.6], fit: 'print' },
  { slug: 'paju-dorasan-station', names: ['도라산역'], width: 854, height: 1067, focus: [0.5, 0.6], fit: 'print' },
  { slug: 'seorak-cablecar', names: ['설악산 케이블카', '설악 케이블카', '설악산 권금성 케이블카', '권금성 케이블카'], width: 682, height: 853, focus: [0.5, 0.55], fit: 'print' },
  { slug: 'seorak-ulsanbawi', names: ['울산바위', '설악산 울산바위'], width: 682, height: 853, focus: [0.55, 0.4], fit: 'print' },
  { slug: 'naksansa', names: ['낙산사', '양양 낙산사', '낙산사 의상대', '의상대'], width: 682, height: 853, focus: [0.5, 0.5], fit: 'print' },
  { slug: 'ganghwa-jeondeungsa', names: ['전등사', '강화 전등사', '강화도 전등사'], width: 854, height: 1067, focus: [0.5, 0.5], fit: 'print' },
  { slug: 'ganghwa-gwangseongbo', names: ['광성보', '강화 광성보'], width: 721, height: 901, focus: [0.6, 0.45], fit: 'print' },
  { slug: 'ganghwa-dongmak', names: ['동막해수욕장', '동막해변', '강화 동막해변', '강화 동막해수욕장'], width: 854, height: 1067, focus: [0.5, 0.55], fit: 'print' },
  { slug: 'suwon-hwaseong', names: ['수원화성', '화홍문', '수원화성 화홍문'], width: 682, height: 852, focus: [0.5, 0.42], fit: 'print' },
  { slug: 'suwon-haenggung', names: ['화성행궁', '수원 화성행궁'], width: 683, height: 854, focus: [0.5, 0.55], fit: 'print' },
  { slug: 'yongin-folk-village', names: ['한국민속촌', '용인 한국민속촌'], width: 682, height: 853, focus: [0.5, 0.4], fit: 'print' },
  { slug: 'jeonju-gyeonggijeon', names: ['경기전', '전주 경기전'], width: 1080, height: 2340, focus: [0.5, 0.6], fit: 'full' },
  { slug: 'jeonju-jeondong', names: ['전동성당', '전주 전동성당'], width: 1080, height: 2340, focus: [0.5, 0.45], fit: 'full' },
  { slug: 'jeju-seongsan', names: ['성산일출봉', '제주 성산일출봉'], width: 724, height: 852, focus: [0.5, 0.42], fit: 'print' },
];

const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/[\s_()[\]（）［］]/g, '');

interface Entry {
  place: GuidePhotoPlace;
  cities: ReadonlySet<string> | null;
}

const BY_NAME = new Map<string, Entry>();
for (const place of GUIDE_PHOTO_PLACES) {
  for (const name of place.names) BY_NAME.set(plain(name), { place, cities: null });
  const cities = new Set((place.cityWords || []).map(plain));
  for (const name of place.cityNames || []) BY_NAME.set(plain(name), { place, cities });
}

/** 정류장 한글 이름이 표에 있는 곳이면 그곳 사진, 아니면 null. */
export function guidePhotoFor(nameKo: string, city: string | null, lang: GuideLang): GuidePhoto | null {
  const entry = BY_NAME.get(plain(nameKo || ''));
  if (!entry) return null;
  if (entry.cities && !entry.cities.has(plain(city || ''))) return null;
  const { slug, width, height, focus, fit } = entry.place;
  return {
    src: `/plan-guide/${slug}.webp`,
    small: `/plan-guide/${slug}-s.webp`,
    width,
    height,
    focus: [focus[0], focus[1]],
    credit: KOGL_PHOTO_CREDIT[lang] || KOGL_PHOTO_CREDIT.en,
    fit,
  };
}
