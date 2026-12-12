// @vitest-environment jsdom
// 2026-12-12 web-10-14: 공공누리 출처 줄 컴포넌트 하나(KoglPhotoCredit)를 정류장 목록·장면 섹션이 같이 쓴다.
// 글자는 KOGL_PHOTO_CREDIT 에서 꺼내 비교한다(시험에 글자를 다시 적지 않는다).
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { KoglPhotoCredit } from '@/components/tours/KoglPhotoCredit';
import { TourSceneSection } from '@/components/tours/TourSceneSection';
import { TOUR_SCENES } from '@/components/tours/tourSceneData';
import { KOGL_PHOTO_CREDIT } from '@/lib/koglPhotos';
import type { Language } from '@/i18n';

void React;
afterEach(cleanup);

const LANGS: Language[] = ['ko', 'en', 'ja', 'zh'];
const credits = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-photo-credit]')).map((el) => el.textContent);

describe('KoglPhotoCredit — 글자는 KOGL_PHOTO_CREDIT 한 곳에서만', () => {
  it.each(LANGS)('%s: 줄 1개, 글자 = KOGL_PHOTO_CREDIT[언어]', (language) => {
    const { container } = render(<KoglPhotoCredit language={language} />);
    expect(KOGL_PHOTO_CREDIT[language].trim()).toBeTruthy();
    expect(credits(container)).toEqual([KOGL_PHOTO_CREDIT[language]]);
    expect(container.querySelector('p[data-photo-credit]')).toBeTruthy();
  });

  it('모르는 언어는 en 글자로', () => {
    const { container } = render(<KoglPhotoCredit language={'xx' as Language} />);
    expect(credits(container)).toEqual([KOGL_PHOTO_CREDIT.en]);
  });
});

describe('장면 섹션(TourSceneSection) 출처 줄', () => {
  it.each(LANGS)('%s: tour-seoul-city 장면 섹션 끝에 출처 줄 1개', (language) => {
    const { container } = render(<TourSceneSection tourId="tour-seoul-city" language={language} />);
    expect(credits(container)).toEqual([KOGL_PHOTO_CREDIT[language]]);
    // 섹션 끝 = 장면 목록 다음(갤러리·관련 카드 줄처럼 여백 칸으로 감쌈 — 마지막 장면 글의 각주처럼 붙지 않게).
    const section = container.querySelector('section#scenes');
    const last = section && section.lastElementChild;
    expect(last && last.classList.contains('mt-3') && last.querySelector('[data-photo-credit]')).toBeTruthy();
  });

  it('tour-dmz 장면 5개 모두 1유형 사진(2026-12-12 장면 3·4·5 새로 받음) + 줄 1개', () => {
    const { container } = render(<TourSceneSection tourId="tour-dmz" language="en" />);
    const articles = Array.from(container.querySelectorAll('article[data-scene-index]'));
    expect(articles).toHaveLength(5);
    for (const article of articles) {
      expect(article.hasAttribute('data-no-photo')).toBe(false);
      expect(article.querySelector('img')).toBeTruthy();
    }
    expect(credits(container)).toEqual([KOGL_PHOTO_CREDIT.en]);
  });

  it('사진 칸이 없는 장면은 data-no-photo 이고 img 가 없다 (DMZ 장면 3 사진을 잠시 뺀 경우)', () => {
    // 실제 데이터에는 이제 사진 없는 장면이 없다 → 모듈 데이터를 잠시 바꿔 그 길을 시험하고 되돌린다.
    const scene3Data = TOUR_SCENES['tour-dmz'][2];
    const saved = scene3Data.photo;
    delete scene3Data.photo;
    try {
      const { container } = render(<TourSceneSection tourId="tour-dmz" language="en" />);
      const scene3 = container.querySelector('article[data-scene-index="2"]');
      expect(scene3).toBeTruthy();
      expect(scene3!.hasAttribute('data-no-photo')).toBe(true);
      expect(scene3!.querySelector('img')).toBeNull();
      // 사진 있는 장면 1 은 표시가 없고 img 가 있다(대조군).
      const scene1 = container.querySelector('article[data-scene-index="0"]');
      expect(scene1!.hasAttribute('data-no-photo')).toBe(false);
      expect(scene1!.querySelector('img')).toBeTruthy();
      expect(credits(container)).toEqual([KOGL_PHOTO_CREDIT.en]);
    } finally {
      scene3Data.photo = saved;
    }
    expect(TOUR_SCENES['tour-dmz'][2].photo).toBe(saved);
  });
});
