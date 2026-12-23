// 공공누리(KOGL) 제1유형 사진 판정 + 출처 줄 글자 (투어 상세).
// 운영자 규칙(2026-12-10): 장소 사진은 진짜 관광지 사진(한국관광공사 공공누리 1유형)과 출처 한 줄로 쓴다.
// 근거·점검표 = docs/TOUR-STOP-PHOTO-KOGL.md.
// 이 판정·글자 하나를 정류장 목록·갤러리·장면·관련 투어 카드가 같이 쓴다. 아직 안 합친 PR #1559 의 지도 핀
// (`pinPhotoPath`)도 이 판정을 import 한다(#1559 가지 기준) — 지도 출처는 바로 아래 정류장 목록 줄이 맡는다.
// `scripts/lib/openmontage-brief.mjs` 는 파일 이름만 보고 아래 확인 목록을 모른다(목록 경로는 "모름"으로 본다).
// ponytail: 파일 이름으로 판단한다. 어드민이 Storage 로 올린 사진은 출처 줄을 못 붙인다 —
// 업로드에 공공누리 사진이 들어오기 시작하면 TourPhoto 에 출처 칸을 만든다.
import type { Language } from '@/i18n';

/**
 * 파일 이름에 `Type1_` 이 없지만 한국관광콘텐츠랩(conlab.visitkorea.or.kr)에서 같은 사진의
 * 제1유형 표시를 확인한 것(2026-12-11, 사진번호 검색 + 눈 대조). 새로 넣을 때도 같은 확인을 거친다.
 */
export const KOGL_TYPE1_CONFIRMED: readonly string[] = [
  '/1uA0qa_반포대교(1).webp', // 1uA0qa 반포대교 · 한국관광공사 이범수 (원본 Type1_ 파일도 public 에 있음)
  '/JnR5Ie_경복궁(1).webp', // JnR5Ie 경복궁 · 한국관광공사 이범수
  '/3Xgcka_북촌한옥마을(1).webp', // 3Xgcka 북촌한옥마을 · IR 스튜디오
  '/서울/서울 (21).jpg', // 198zYa 사랑의 자물쇠(N서울타워) · 한국관광공사 이범수
  // 2026-12-12 대조(사진번호 · 제목 · 촬영 · 촬영월 · 16×16 차이 해시 거리 + 눈 확인):
  '/J7FqPa_서울 밤도깨비 야시장(1).webp', // J7FqPa · 서울 밤도깨비 야시장 · 한국관광공사 이범수 · 201804 · 32
  '/region-ganghwa.webp', // CbVKL2 · 강화도 · 천준교 · 202309 · 26
  '/hero-gyeongju.webp', // McL7ma · 경주 교촌마을 · 한국관광공사 김지호 · 201903 · 28 (`/경주/경주 (3).jpg` 와 같은 사진, 그 jpg 는 `Type1_…McL7ma(1).jpg` 와 md5 같음)
  '/파주_dmz/파주 (3).jpg', // NliTea · 임진각 관광지 · IR 스튜디오 · 201708 · 23
  '/파주_dmz/파주 (4).jpg', // rn85la · 임진각 관광지 · 한국관광공사 이범수 · 201811 · 26 (임진강 철교 — 도라산역 아님)
  '/파주_dmz/파주 (5).jpg', // rn85Qa · 임진각 관광지 · 한국관광공사 이범수 · 201811 · 26
  '/파주_dmz/파주 (6).jpg', // WX0kEa · 임진각 관광지 · 한국관광공사 이범수 · 201811 · 21
  '/전주/전주 (1).jpg', // bsWh0a · 경기전 · 한국관광공사 김지호 · 201612 (2026-12-23 상세 화면에서 제1유형 확인 + 눈 대조)
  '/파주_dmz/파주 (7).jpg', // rn85Ta · 제3땅굴 · 한국관광공사 이범수 · 201811 · 27
];

type PhotoLike = string | { url?: string; legacy_public_path?: string } | null | undefined;

/** 공공누리 제1유형이 확인된 사진이면 true. `/tourists/`(AI 사람 사진)·Storage 주소·출처 모르는 경로는 false. */
export function isKoglType1Photo(photo: PhotoLike): boolean {
  const path = typeof photo === 'string' ? photo : (photo && (photo.legacy_public_path || photo.url)) || '';
  if (KOGL_TYPE1_CONFIRMED.includes(path)) return true;
  return /^\/Type1_[^/]+$/.test(path) && !path.includes('..');
}

/** 출처 한 줄 글자 — 화면에는 `KoglPhotoCredit` 컴포넌트로만 그린다(정류장 목록·장면 섹션 등). */
export const KOGL_PHOTO_CREDIT: Record<Language, string> = {
  ko: '사진: 한국관광공사 (공공누리 제1유형)',
  en: 'Photos: Korea Tourism Organization (KOGL Type 1)',
  ja: '写真：韓国観光公社（KOGL Type 1）',
  zh: '照片：韩国观光公社（KOGL Type 1）',
};

/** 출처 웹사이트 링크 — 공공누리 1유형 "온라인에서 링크가 가능하면 출처 웹사이트 링크를 제공" 조건. 사진을 받은 한국관광콘텐츠랩(운영자 2026-12-12). */
export const KOGL_PHOTO_SOURCE_URL = 'https://conlab.visitkorea.or.kr';

/** 출처 줄에서 링크를 거는 기관 이름 — KOGL_PHOTO_CREDIT[언어] 안에 글자 그대로 들어 있어야 한다(시험이 잠금). */
export const KOGL_PHOTO_AGENCY: Record<Language, string> = {
  ko: '한국관광공사',
  en: 'Korea Tourism Organization',
  ja: '韓国観光公社',
  zh: '韩国观光公社',
};
