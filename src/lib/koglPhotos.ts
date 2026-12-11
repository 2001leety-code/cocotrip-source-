// 공공누리(KOGL) 제1유형 사진 판정 + 출처 줄 (투어 상세 정류장 목록).
// 운영자 규칙(2026-12-10): 장소 사진은 진짜 관광지 사진(한국관광공사 공공누리 1유형)과 출처 한 줄로 쓴다.
// 근거·점검표 = docs/TOUR-STOP-PHOTO-KOGL.md.
// 같은 규칙이 PR #1559 `src/lib/maps/mapRules.ts` pinPhotoPath·`mapCopy.ts` photoCredit 과
// `scripts/lib/openmontage-brief.mjs` 에도 있다 — 둘째로 합치는 PR 이 한 곳으로 모은다.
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
];

type PhotoLike = string | { url?: string; legacy_public_path?: string } | null | undefined;

/** 공공누리 제1유형이 확인된 사진이면 true. `/tourists/`(AI 사람 사진)·Storage 주소·출처 모르는 경로는 false. */
export function isKoglType1Photo(photo: PhotoLike): boolean {
  const path = typeof photo === 'string' ? photo : (photo && (photo.legacy_public_path || photo.url)) || '';
  if (KOGL_TYPE1_CONFIRMED.includes(path)) return true;
  return /^\/Type1_[^/]+$/.test(path) && !path.includes('..');
}

/** 정류장 목록 아래 출처 한 줄 — PR #1559 지도 아래 줄과 같은 글. */
export const KOGL_PHOTO_CREDIT: Record<Language, string> = {
  ko: '사진: 한국관광공사 (공공누리 제1유형)',
  en: 'Photos: Korea Tourism Organization (KOGL Type 1)',
  ja: '写真：韓国観光公社（KOGL Type 1）',
  zh: '照片：韩国观光公社（KOGL Type 1）',
};
