// 공공누리 1유형 사진 출처 한 줄 — 갤러리 아래·정류장 목록·장면 섹션 끝·관련 투어 카드 아래 4곳이 같이 쓴다.
// 글자는 KOGL_PHOTO_CREDIT 한 곳에서만.
import type { Language } from '@/i18n';
import { KOGL_PHOTO_CREDIT } from '@/lib/koglPhotos';

export function KoglPhotoCredit({ language }: { language: Language }) {
  return (
    <p className="px-0.5 text-[12px] text-ec-ink-3" data-photo-credit>
      {KOGL_PHOTO_CREDIT[language] || KOGL_PHOTO_CREDIT.en}
    </p>
  );
}
