// @vitest-environment jsdom
// 2026-12-11 운영자 규칙(12/10): 정류장 사진 = 공공누리 1유형 + 목록 아래 출처 한 줄.
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/tours-firestore', () => ({
  resolvePhotoUrl: (photo: string | { url?: string } | undefined) =>
    typeof photo === 'string' ? photo : (photo && photo.url) || '',
}));
import { TourStopList } from '@/components/tours/TourStopList';
import { TOURS, type TourStop } from '@/data/tours';
import { isKoglType1Photo } from '@/lib/koglPhotos';
import type { Language } from '@/i18n';

afterEach(cleanup);

function stopsOf(id: string): TourStop[] {
  const found = TOURS.find((item) => item.id === id);
  if (!found || !found.stops) throw new Error(`Missing tour stops: ${id}`);
  return found.stops;
}

const credits = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-photo-credit]')).map((el) => el.textContent);

describe('isKoglType1Photo', () => {
  it.each([
    '/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg',
    '/1uA0qa_반포대교(1).webp',
    '/JnR5Ie_경복궁(1).webp',
    '/서울/서울 (21).jpg',
  ])('1유형 확인본: %s', (path) => {
    expect(isKoglType1Photo(path)).toBe(true);
  });

  it.each([
    '/tourists/people-busan-haeundae.webp',
    '/서울/서울 (3).jpg',
    'https://firebasestorage.googleapis.com/v0/b/x/o/y.jpg',
    '/Type1_../secret.jpg',
    '/sub/Type1_x.jpg',
    '',
  ])('1유형 아님: %s', (path) => {
    expect(isKoglType1Photo(path)).toBe(false);
  });

  it('옮긴 사진(Storage 주소 + 옛 공개 경로)은 옛 경로로 판단한다', () => {
    expect(isKoglType1Photo({ url: 'https://firebasestorage.googleapis.com/a.jpg', legacy_public_path: '/Type1_도담삼봉_한국관광공사 김지호_m9M3Ka(2).jpg' })).toBe(true);
    expect(isKoglType1Photo({ url: 'https://firebasestorage.googleapis.com/a.jpg' })).toBe(false);
    expect(isKoglType1Photo(undefined)).toBe(false);
  });
});

describe('점심 정류장의 요금 칸', () => {
  it('점심은 무료가 아니라 식사비 별도로 보인다', () => {
    const { container } = render(<TourStopList stops={stopsOf('tour-dmz').filter((s) => /Lunch/.test(s.name.en))} language="en" />);
    expect(container.textContent).toContain('Meal paid separately');
    expect(container.textContent).not.toContain('Free');
  });

  it('구경하면서 점심도 먹는 곳: 입장만 무료이고 밥값은 따로다(3일 투어 첫날 북촌·인사동)', () => {
    const { container } = render(<TourStopList stops={stopsOf('tour-multicity-3d').filter((s) => /Bukchon/.test(s.name.en))} language="en" />);
    expect(container.textContent).toContain('Free entry · meal paid separately');
  });
});

describe('정류장 목록 아래 공공누리 출처 줄', () => {
  it.each<[Language, string]>([
    ['ko', '사진: 한국관광공사 (공공누리 제1유형)'],
    ['en', 'Photos: Korea Tourism Organization (KOGL Type 1)'],
    ['ja', '写真：韓国観光公社（KOGL Type 1）'],
    ['zh', '照片：韩国观光公社（KOGL Type 1）'],
  ])('%s: 1유형 사진이 여러 장이어도 줄은 1개', (language, text) => {
    const { container } = render(<TourStopList stops={stopsOf('tour-seoul-city')} language={language} />);
    expect(credits(container)).toEqual([text]);
  });

  it('사진이 없는 목록은 줄이 없다', () => {
    const { container } = render(<TourStopList stops={stopsOf('tour-dmz')} language="en" />);
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(credits(container)).toEqual([]);
  });

  it('1유형이 아닌 사진만 있으면 사진은 그리되 줄은 없다', () => {
    const stops = stopsOf('tour-seoul-city').slice(0, 1).map((s) => ({ ...s, photo: '/tourists/people-seoul-myeongdong-night.webp' }));
    const { container } = render(<TourStopList stops={stops} language="en" />);
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(credits(container)).toEqual([]);
  });

  it('부산: 감천·광안리·해운대 1유형 사진(2026-12-12 감천·해운대 새로 받음) + 줄 1개', () => {
    const { container } = render(<TourStopList stops={stopsOf('tour-busan-day')} language="ko" />);
    const srcs = Array.from(container.querySelectorAll('img')).map((img) => img.getAttribute('src'));
    expect(srcs).toEqual([
      '/Type1_부산 감천문화마을_신민정_4nYtmh.webp',
      '/Type1_부산 광안대교_한국관광공사 이범수_BTr8Za(1).jpg',
      '/Type1_해운대해수욕장_송현우_HVJ220.webp',
    ]);
    expect(credits(container)).toEqual(['사진: 한국관광공사 (공공누리 제1유형)']);
  });

  it('3박: D3 감천 1유형 사진 1장 + 줄 1개', () => {
    const { container } = render(<TourStopList stops={stopsOf('tour-multicity-3d')} language="en" />);
    const srcs = Array.from(container.querySelectorAll('img')).map((img) => img.getAttribute('src'));
    expect(srcs).toEqual(['/Type1_부산 감천문화마을_신민정_4nYtmh.webp']);
    expect(credits(container)).toEqual(['Photos: Korea Tourism Organization (KOGL Type 1)']);
  });
});
