// 공공누리 1유형 사진 출처 한 줄 — 갤러리 아래·정류장 목록·장면 섹션 끝·관련 투어 카드 아래 4곳이 같이 쓴다.
// 글자는 KOGL_PHOTO_CREDIT 한 곳에서만. 기관 이름(KOGL_PHOTO_AGENCY)에 출처 웹사이트 링크(공공누리 1유형 조건, 운영자 2026-12-12).
import type { Language } from '@/i18n';
import { KOGL_PHOTO_AGENCY, KOGL_PHOTO_CREDIT, KOGL_PHOTO_SOURCE_URL } from '@/lib/koglPhotos';

export function KoglPhotoCredit({ language }: { language: Language }) {
  const lang: Language = KOGL_PHOTO_CREDIT[language] ? language : 'en';
  const text = KOGL_PHOTO_CREDIT[lang];
  const agency = KOGL_PHOTO_AGENCY[lang];
  const at = text.indexOf(agency);
  return (
    <p className="px-0.5 text-[12px] text-ec-ink-3" data-photo-credit>
      {text.slice(0, at)}
      <a
        href={KOGL_PHOTO_SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-sm underline underline-offset-2 hover:text-ec-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ec-brand"
      >
        {agency}
      </a>
      {text.slice(at + agency.length)}
    </p>
  );
}
