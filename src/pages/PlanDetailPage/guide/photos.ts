// 하루 안내에 쓰는 장소 사진 표. 원본·촬영자·사진번호·자른 자리 = public/plan-guide/ASSET-SOURCES.md.
// 틀린 사진은 사진이 없는 것보다 나쁘다: 이름이 글자 그대로 같을 때만 준다(빈칸과 괄호 기호만 무시, 비슷한 이름은 없음).
// 모두 한국관광공사 공공누리 제1유형이라 출처 글은 사이트의 다른 사진과 같은 KOGL_PHOTO_CREDIT 을 쓴다
// (촬영자 이름은 화면에 적지 않는다, 운영자 2026-12-12. 포토코리아 사진(by)만 이름까지 적는다). 화면에 크게 보여 줄 때는 KOGL_PHOTO_SOURCE_URL 링크도 건다.
import { KOGL_PHOTO_AGENCY, KOGL_PHOTO_CREDIT } from '@/lib/koglPhotos';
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
  /** 포토코리아 사진을 찍은 사람. 있으면 출처 글에 이름까지 적는다. */
  by?: string;
}

const SEOUL = ['seoul', 'seoul city', '서울', '서울시', '서울특별시', 'ソウル', '首尔', '首爾'] as const;
const BUSAN = ['busan', 'busan city', '부산', '부산시', '부산광역시', '釜山'] as const;
const DAEGU = ['daegu', 'daegu city', '대구', '대구시', '대구광역시', '大邱'] as const;
const INCHEON = ['incheon', 'incheon city', '인천', '인천시', '인천광역시', '仁川'] as const;
const JEJU = ['jeju', 'jeju island', 'jeju city', '제주', '제주도', '제주시', '서귀포', '제주특별자치도', '済州', '済州島', '济州', '济州岛'] as const;
const JEONJU = ['jeonju', 'jeonju city', '전주', '전주시', '全州'] as const;
const YEOSU = ['yeosu', 'yeosu city', '여수', '여수시', '麗水', '丽水'] as const;

export const GUIDE_PHOTO_PLACES: readonly GuidePhotoPlace[] = [
  { slug: 'gyeongbokgung', names: ['경복궁'], width: 1080, height: 2340, focus: [0.45, 0.62], fit: 'full' },
  { slug: 'bukchon', names: ['북촌한옥마을'], cityNames: ['북촌'], cityWords: SEOUL, width: 1080, height: 2340, focus: [0.55, 0.62], fit: 'full' },
  { slug: 'gwanghwamun', names: ['광화문'], width: 1080, height: 2340, focus: [0.5, 0.55], fit: 'full' },
  { slug: 'gwangjang', names: ['광장시장'], width: 1080, height: 2340, focus: [0.5, 0.62], fit: 'full' },
  { slug: 'myeongdong', names: [], cityNames: ['명동', '명동거리', '명동 쇼핑 거리', '명동 쇼핑'], cityWords: SEOUL, width: 1067, height: 1600, focus: [0.6, 0.5], fit: 'print' },
  { slug: 'banpo', names: ['반포대교', '반포대교 달빛무지개분수', '반포대교 무지개분수', '한강 반포대교 무지개분수', '달빛무지개분수', '반포한강공원', '반포 한강공원 분수', '한강공원(반포)'], width: 1080, height: 2340, focus: [0.5, 0.5], fit: 'full' },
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
  { slug: 'busan-jagalchi', names: ['자갈치시장', '부산 자갈치시장'], cityNames: ['자갈치'], cityWords: BUSAN, width: 1080, height: 2340, focus: [0.5, 0.6], fit: 'full' },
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
  // 여기부터는 한국관광공사 포토코리아(관광사진 갤러리)에서 받은 사진이다. 찍은 사람을 화면에 함께 적는다(운영자 2026-12-27).
  { slug: 'gangneung-anmok', names: ['안목해변', '안목 커피거리', '안목해변 커피거리', '강릉 커피거리'], width: 701, height: 627, focus: [0.5, 0.6], fit: 'print', by: '디엔에이스튜디오' },
  { slug: 'gangneung-ojukheon', names: ['오죽헌', '강릉 오죽헌'], width: 844, height: 682, focus: [0.5, 0.5], fit: 'print', by: '김지호' },
  { slug: 'daegu-modern-alley', names: ['대구 근대골목', '대구 근대골목 (청라언덕)', '대구 근대문화골목 (청라언덕)'], cityNames: ['근대골목'], cityWords: DAEGU, width: 852, height: 1065, focus: [0.5, 0.5], fit: 'print', by: '김효서' },
  { slug: 'daegu-dongseongno', names: ['대구 동성로'], cityNames: ['동성로'], cityWords: DAEGU, width: 683, height: 853, focus: [0.45, 0.4], fit: 'print', by: '앙지뉴 필름' },
  { slug: 'daegu-donghwasa', names: ['동화사', '대구 동화사', '팔공산 동화사'], width: 682, height: 853, focus: [0.5, 0.45], fit: 'print', by: '김지호' },
  { slug: 'gangneung-gyeongpoho', names: ['경포호', '경포호수', '경포호수 둘레길', '경포호수 시작', '경포호수 종료'], width: 723, height: 723, focus: [0.55, 0.65], fit: 'print', by: '김진형' },
  { slug: 'jeju-udo', names: ['제주 우도', '우도 (제주)'], cityNames: ['우도'], cityWords: JEJU, width: 896, height: 960, focus: [0.5, 0.6], fit: 'print', by: '김은지' },
  { slug: 'jeju-folk-museum', names: ['제주민속자연사박물관', '제주도민속자연사박물관'], width: 682, height: 853, focus: [0.45, 0.65], fit: 'print', by: '이범수' },
  { slug: 'jeonju-hanok-village', names: ['전주한옥마을'], width: 682, height: 853, focus: [0.5, 0.5], fit: 'print', by: '최용' },
  { slug: 'insadong', names: ['인사동 거리', '인사동 쌈지길', '쌈지길'], cityNames: ['인사동'], cityWords: SEOUL, width: 682, height: 853, focus: [0.4, 0.6], fit: 'print', by: '이범수' },
  { slug: 'gangneung-gyeongpo-beach', names: ['경포해변', '경포해수욕장', '강릉 경포해변'], width: 854, height: 853, focus: [0.45, 0.45], fit: 'print', by: '김지호' },
  { slug: 'songdo-central-park', names: ['송도 센트럴파크', '인천 송도 센트럴파크'], cityNames: ['센트럴파크', '센트럴파크 5km', '센트럴파크 시작', '센트럴파크 종료'], cityWords: INCHEON, width: 853, height: 854, focus: [0.5, 0.55], fit: 'print', by: '박인배' },
  { slug: 'yeosu-dolsan-park', names: ['여수 돌산공원', '돌산공원', '돌산공원 (돌산대교 야경)', '돌산공원 둘레', '돌산공원 시작', '돌산공원 종료'], width: 611, height: 704, focus: [0.6, 0.6], fit: 'print', by: '배근한' },
  { slug: 'busan-168-stairs', names: ['168계단', '168계단 & 김민부 전망대', '초량 168계단'], width: 606, height: 627, focus: [0.5, 0.6], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-aquarium', names: ['SEA LIFE 부산아쿠아리움', '부산아쿠아리움', '씨라이프 부산아쿠아리움'], width: 854, height: 853, focus: [0.5, 0.55], fit: 'print', by: '김지호' },
  { slug: 'busan-dongbaek', names: ['해운대 동백섬', '부산 동백섬', '동백섬 둘레 2km'], cityNames: ['동백섬'], cityWords: BUSAN, width: 854, height: 853, focus: [0.5, 0.55], fit: 'print', by: '송재근' },
  { slug: 'busan-millak', names: ['민락수변공원', '부산 민락수변공원'], width: 854, height: 853, focus: [0.55, 0.5], fit: 'print', by: '디자인글꼴' },
  { slug: 'busan-beomeosa', names: ['범어사', '부산 범어사'], width: 853, height: 1066, focus: [0.5, 0.6], fit: 'print', by: '황보달' },
  { slug: 'busan-chinatown', names: ['부산 차이나타운', '부산 차이나타운 상해거리', '초량 차이나타운'], width: 682, height: 855, focus: [0.5, 0.4], fit: 'print', by: '김지호' },
  { slug: 'busan-modern-history', names: ['부산근대역사관', '부산근현대역사관'], width: 601, height: 627, focus: [0.45, 0.5], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-tower', names: ['부산타워', '용두산 부산타워'], width: 853, height: 1067, focus: [0.5, 0.4], fit: 'print', by: '김지호' },
  { slug: 'busan-citizens-park', names: ['부산시민공원'], width: 677, height: 627, focus: [0.5, 0.6], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-moca', names: ['부산현대미술관'], width: 683, height: 853, focus: [0.5, 0.6], fit: 'print', by: '장정수' },
  { slug: 'busan-songdo-skywalk', names: ['송도구름산책로', '부산 송도 스카이워크'], cityNames: ['송도 스카이워크'], cityWords: BUSAN, width: 705, height: 527, focus: [0.5, 0.6], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-songdo-beach', names: ['부산 송도해수욕장'], cityNames: ['송도해수욕장', '송도해변'], cityWords: BUSAN, width: 700, height: 627, focus: [0.4, 0.6], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-baekje-hospital', names: ['옛 백제병원', '구 백제병원'], width: 639, height: 627, focus: [0.5, 0.5], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-oryukdo', names: ['오륙도 스카이워크', '부산 오륙도 스카이워크'], width: 682, height: 853, focus: [0.6, 0.35], fit: 'print', by: '김지호' },
  { slug: 'busan-yu-postbox', names: ['유치환의 우체통', '유치환 우체통'], width: 620, height: 627, focus: [0.55, 0.65], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-igidae', names: ['이기대', '부산 이기대', '이기대 해안산책로', '이기대 해안 산책로 5km', '이기대 시작점', '이기대 종료점'], width: 682, height: 853, focus: [0.45, 0.55], fit: 'print', by: '송재근' },
  { slug: 'busan-provisional-capital', names: ['임시수도기념관'], width: 602, height: 627, focus: [0.5, 0.5], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-jeonpo-cafe', names: ['전포카페거리'], width: 630, height: 627, focus: [0.5, 0.5], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-jeoryeong', names: ['절영해안산책로', '부산 절영해안산책로'], width: 854, height: 854, focus: [0.4, 0.55], fit: 'print', by: '권일민' },
  { slug: 'busan-dalmaji', names: ['해운대 달맞이고개', '해운대 달맞이길'], cityNames: ['달맞이고개', '달맞이길'], cityWords: BUSAN, width: 700, height: 627, focus: [0.6, 0.6], fit: 'print', by: '부산관광공사' },
  { slug: 'busan-huinnyeoul', names: ['흰여울문화마을', '부산 흰여울문화마을'], width: 677, height: 539, focus: [0.5, 0.5], fit: 'print', by: '고동환' },
  { slug: 'daegu-kim-gwangseok', names: ['김광석거리', '김광석길', '김광석 다시그리기길', '대구 김광석거리'], width: 854, height: 854, focus: [0.4, 0.6], fit: 'print', by: '오경택' },
  { slug: 'daegu-apsan', names: ['앞산 해넘이전망대', '대구 앞산공원'], cityNames: ['앞산공원'], cityWords: DAEGU, width: 768, height: 960, focus: [0.6, 0.4], fit: 'print', by: '앙지뉴 필름' },
  { slug: 'daegu-yangnyeongsi', names: ['약령시한의약박물관', '대구 약령시한의약박물관', '약령시 (대구 약령시한의약박물관)', '대구 약령시'], cityNames: ['약령시'], cityWords: DAEGU, width: 682, height: 852, focus: [0.5, 0.6], fit: 'print', by: '김효서' },
  { slug: 'gangneung-chodang-tofu', names: ['강릉 초당두부 거리', '초당두부 거리', '초당두부마을', '강릉 초당두부마을'], width: 854, height: 853, focus: [0.5, 0.6], fit: 'print', by: '김지호' },
  { slug: 'gangneung-market', names: ['강릉중앙시장'], width: 682, height: 853, focus: [0.5, 0.6], fit: 'print', by: '김지호' },
  { slug: 'gangneung-sacheonjin', names: ['사천진해변', '강릉 사천진해변'], width: 806, height: 806, focus: [0.45, 0.55], fit: 'print', by: '박은경' },
  { slug: 'gangneung-jeongdongjin', names: ['정동진', '정동진해변', '강릉 정동진'], width: 630, height: 627, focus: [0.5, 0.5], fit: 'print', by: '박정윤' },
  { slug: 'gangneung-jumunjin-lighthouse', names: ['주문진 등대해변', '주문진등대'], width: 630, height: 627, focus: [0.7, 0.6], fit: 'print', by: '김지호' },
  { slug: 'gangneung-jumunjin-market', names: ['주문진 수산시장'], width: 853, height: 853, focus: [0.5, 0.5], fit: 'print', by: '김지호' },
  { slug: 'gyeongju-museum', names: ['국립경주박물관', '경주박물관'], width: 682, height: 853, focus: [0.5, 0.45], fit: 'print', by: '김지호' },
  { slug: 'gyeongju-girimsa', names: ['기림사', '경주 기림사'], width: 854, height: 853, focus: [0.5, 0.6], fit: 'print', by: '김지호' },
  { slug: 'gyeongju-donggung', names: ['동궁과 월지', '동궁과월지 (안압지)', '동궁과 월지 야경', '안압지', '경주 동궁과 월지'], width: 854, height: 853, focus: [0.4, 0.45], fit: 'print', by: '조광연' },
  { slug: 'gyeongju-bunhwangsa', names: ['분황사', '경주 분황사'], width: 854, height: 853, focus: [0.5, 0.5], fit: 'print', by: '김지호' },
  { slug: 'gyeongju-wolseong', names: ['경주 월성', '월성 (반월성)', '반월성'], width: 682, height: 853, focus: [0.6, 0.6], fit: 'print', by: '김지호' },
  { slug: 'incheon-jayu-park', names: ['인천 자유공원'], cityNames: ['자유공원'], cityWords: INCHEON, width: 630, height: 705, focus: [0.6, 0.65], fit: 'print', by: '김지연' },
  { slug: 'jeju-gwakji', names: ['곽지해수욕장', '곽지해변', '곽지과물해변'], width: 682, height: 853, focus: [0.5, 0.6], fit: 'print', by: '이범수' },
  { slug: 'jeju-dongmun-market', names: ['동문재래시장', '제주 동문시장', '제주 동문재래시장', '동문시장 (제주)'], cityNames: ['동문시장'], cityWords: JEJU, width: 682, height: 853, focus: [0.5, 0.6], fit: 'print', by: '김지호' },
  { slug: 'jeju-seopjikoji', names: ['섭지코지', '제주 섭지코지'], width: 854, height: 853, focus: [0.45, 0.5], fit: 'print', by: '박자양' },
  { slug: 'jeju-yeomiji', names: ['여미지식물원', '제주 여미지식물원'], width: 853, height: 853, focus: [0.45, 0.6], fit: 'print', by: '김지호' },
  { slug: 'jeju-osulloc', names: ['오설록 티 뮤지엄'], cityNames: ['오설록'], cityWords: JEJU, width: 682, height: 855, focus: [0.45, 0.55], fit: 'print', by: '김지호' },
  { slug: 'jeju-yongduam', names: ['용두암', '제주 용두암'], width: 854, height: 854, focus: [0.6, 0.45], fit: 'print', by: '유주희' },
  { slug: 'jeju-museum', names: ['제주국립박물관', '국립제주박물관'], width: 854, height: 853, focus: [0.5, 0.55], fit: 'print', by: '김지호' },
  { slug: 'jeju-hyeopjae', names: ['협재해수욕장', '협재해변', '제주 협재해수욕장'], width: 854, height: 853, focus: [0.45, 0.6], fit: 'print', by: '유형민' },
  { slug: 'jeonju-deokjin', names: ['전주 덕진공원', '덕진공원 둘레', '덕진공원 시작', '덕진공원 종료'], cityNames: ['덕진공원'], cityWords: JEONJU, width: 960, height: 1200, focus: [0.5, 0.6], fit: 'print', by: '강시몬' },
  { slug: 'jeonju-pungnammun', names: ['풍남문', '전주 풍남문'], width: 960, height: 1200, focus: [0.5, 0.5], fit: 'print', by: '황성훈' },
  { slug: 'garosugil', names: ['신사동 가로수길', '가로수길 쇼핑'], cityNames: ['가로수길'], cityWords: SEOUL, width: 854, height: 1066, focus: [0.5, 0.6], fit: 'print', by: 'IR 스튜디오' },
  { slug: 'gyeongui-forest', names: ['경의선숲길', '경의선숲길 연남동 구간', '연남동 경의선숲길'], width: 682, height: 853, focus: [0.4, 0.6], fit: 'print', by: '이범수' },
  { slug: 'national-museum', names: ['국립중앙박물관'], width: 854, height: 853, focus: [0.6, 0.5], fit: 'print', by: '최린' },
  { slug: 'ddp', names: ['동대문디자인플라자', '동대문디자인플라자(DDP)', 'DDP', '동대문 DDP', 'DDP 동대문디자인플라자'], width: 854, height: 853, focus: [0.5, 0.55], fit: 'print', by: '황선영' },
  { slug: 'mangridan-gil', names: ['망리단길', '망원동 망리단길'], width: 854, height: 855, focus: [0.45, 0.5], fit: 'print', by: '이범수' },
  { slug: 'mangwon-hangang', names: ['망원한강공원', '망원한강공원 시작점'], width: 800, height: 800, focus: [0.5, 0.55], fit: 'print', by: '서문교' },
  { slug: 'myeongdong-cathedral', names: ['명동성당', '서울 명동성당'], width: 682, height: 853, focus: [0.5, 0.5], fit: 'print', by: '이범수' },
  { slug: 'seoul-mosque', names: ['서울중앙성원', '이슬람 서울중앙성원', '이태원 이슬람사원'], width: 809, height: 808, focus: [0.5, 0.5], fit: 'print', by: '바톤핑크' },
  { slug: 'unhyeongung', names: ['운현궁'], width: 682, height: 853, focus: [0.5, 0.5], fit: 'print', by: '이범수' },
  { slug: 'ikseondong', names: ['익선동 한옥골목', '익선동 한옥거리', '익선동 한옥마을'], cityNames: ['익선동'], cityWords: SEOUL, width: 853, height: 1066, focus: [0.5, 0.65], fit: 'print', by: '정규진' },
  { slug: 'war-memorial', names: ['전쟁기념관', '용산 전쟁기념관'], width: 854, height: 853, focus: [0.45, 0.6], fit: 'print', by: '이범수' },
  { slug: 'jogyesa', names: ['조계사', '서울 조계사'], width: 960, height: 1200, focus: [0.5, 0.4], fit: 'print', by: '강석환' },
  { slug: 'park-nosoo-museum', names: ['종로구립 박노수미술관', '박노수미술관'], width: 854, height: 853, focus: [0.4, 0.6], fit: 'print', by: '안영관' },
  { slug: 'changdeokgung', names: ['창덕궁', '서울 창덕궁'], width: 854, height: 853, focus: [0.5, 0.5], fit: 'print', by: '김지호' },
  { slug: 'changdeokgung-huwon', names: ['창덕궁 후원', '창덕궁 비원', '창덕궁 후원(비원)'], width: 682, height: 853, focus: [0.5, 0.5], fit: 'print', by: '박기주' },
  { slug: 'tongin-market', names: ['통인시장'], width: 683, height: 853, focus: [0.5, 0.5], fit: 'print', by: '우창민' },
  { slug: 'yeosu-cable-car', names: ['여수 해상케이블카'], width: 620, height: 626, focus: [0.55, 0.5], fit: 'print', by: '김찬영' },
  { slug: 'yeosu-odongdo', names: ['여수 오동도'], cityNames: ['오동도'], cityWords: YEOSU, width: 630, height: 538, focus: [0.5, 0.5], fit: 'print', by: '김찬영' },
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

const PHOTO_KOREA: Record<GuideLang, string> = { ko: '포토코리아', en: 'PhotoKorea', ja: 'PhotoKorea', zh: 'PhotoKorea' };
/** 출처 글. 포토코리아 사진은 기관 이름 뒤에 갤러리 이름과 찍은 사람을 붙인다. */
function creditOf(lang: GuideLang, by?: string): string {
  const base = KOGL_PHOTO_CREDIT[lang] || KOGL_PHOTO_CREDIT.en;
  const agency = KOGL_PHOTO_AGENCY[lang] || KOGL_PHOTO_AGENCY.en;
  return by ? base.replace(agency, `${agency} ${PHOTO_KOREA[lang] || PHOTO_KOREA.en}, ${by}`) : base;
}

/** 정류장 한글 이름이 표에 있는 곳이면 그곳 사진, 아니면 null. */
export function guidePhotoFor(nameKo: string, city: string | null, lang: GuideLang): GuidePhoto | null {
  const entry = BY_NAME.get(plain(nameKo || ''));
  if (!entry) return null;
  if (entry.cities && !entry.cities.has(plain(city || ''))) return null;
  const { slug, width, height, focus, fit, by } = entry.place;
  return {
    src: `/plan-guide/${slug}.webp`,
    small: `/plan-guide/${slug}-s.webp`,
    width,
    height,
    focus: [focus[0], focus[1]],
    credit: creditOf(lang, by),
    fit,
  };
}
