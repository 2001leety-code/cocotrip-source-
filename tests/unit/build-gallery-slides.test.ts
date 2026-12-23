/**
 * Coverage for src/pages/buildGallerySlides.ts — 전환 감사 E1 (2026-07-16).
 *
 * 계약 고정:
 *   1. photos[] 존재 → photos 우선 (Tour 타입: "images[] 보다 우선").
 *      variants 있으면 src=800 variant + srcSet string, 없으면 srcSet undefined.
 *   2. photos 빈 배열/undefined → legacy images[] 그대로, srcSet 항상 undefined
 *      (정적 투어 무영향 — 회귀 가드).
 */
import { describe, it, expect, vi } from 'vitest';

// CI 호환: tours-firestore.ts → @/lib/firebase 가 top-level getAuth() 호출 →
// VITE_FIREBASE_API_KEY 없으면 throw. resolve-photo-url.test.ts 와 동일 mock.
vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  storage: {},
  app: {},
}));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  setDoc: vi.fn(),
  getDoc: vi.fn(),
  deleteDoc: vi.fn(),
  collection: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  serverTimestamp: vi.fn(),
}));

import { buildGallerySlides, galleryHasKoglPhoto } from '../../src/pages/buildGallerySlides';
import type { TourPhoto } from '../../src/data/tours';

const LEGACY_IMAGES = ['/a.webp', '/b.jpg'];

describe('buildGallerySlides — photos[] 우선 (variants 배선)', () => {
  it('photos with variants → src=800 variant, srcSet=400/800/1600 string', () => {
    const photos = [{
      url: 'https://s/orig.webp',
      variants: {
        '400': 'https://s/400.webp',
        '800': 'https://s/800.webp',
        '1600': 'https://s/1600.webp',
      },
    // Legacy fixture intentionally omits the newer alt field.
    }] as TourPhoto[];
    const slides = buildGallerySlides(LEGACY_IMAGES, photos);
    expect(slides).toHaveLength(1);
    expect(slides[0].src).toBe('https://s/800.webp');
    expect(slides[0].srcSet)
      .toBe('https://s/400.webp 400w, https://s/800.webp 800w, https://s/1600.webp 1600w');
  });

  it('photos without variants (backfill 안 된 사진) → src=원본 url, srcSet=undefined', () => {
    // Legacy fixture intentionally omits the newer alt field.
    const photos = [{ url: 'https://s/orig.webp' }] as TourPhoto[];
    const slides = buildGallerySlides(LEGACY_IMAGES, photos);
    expect(slides).toEqual([{ src: 'https://s/orig.webp', srcSet: undefined }]);
  });

  it('legacy_public_path 사진 (정적 → Firestore import) → legacy 경로 폴백', () => {
    // Legacy fixture intentionally omits the newer alt field.
    const photos = [{ url: '/x.jpg', legacy_public_path: '/x.jpg' }] as TourPhoto[];
    const slides = buildGallerySlides(LEGACY_IMAGES, photos);
    expect(slides[0].src).toBe('/x.jpg');
    expect(slides[0].srcSet).toBeUndefined();
  });
});

describe('buildGallerySlides — legacy images[] 폴백 (정적 투어 무영향)', () => {
  it('photos undefined → images 그대로, srcSet 없음', () => {
    expect(buildGallerySlides(LEGACY_IMAGES)).toEqual([
      { src: '/a.webp' },
      { src: '/b.jpg' },
    ]);
  });

  it('photos 빈 배열 → images 폴백 (Tour 타입: "비어있으면 images[] 폴백")', () => {
    expect(buildGallerySlides(LEGACY_IMAGES, [])).toEqual([
      { src: '/a.webp' },
      { src: '/b.jpg' },
    ]);
  });

  it('둘 다 빈 배열 → 빈 슬라이드 (렌더 크래시 없음)', () => {
    expect(buildGallerySlides([], [])).toEqual([]);
  });
});

describe('buildGallerySlides — 로컬 사진의 작은 사본 (두 갈래 모두)', () => {
  const LOCAL = '/region-ganghwa.webp';
  const COPIES = /^\/gallery-images\/\S+-480\.webp 480w, /;

  it('images[] 와 variants 없는 photos[] 둘 다 srcSet 이 붙고 src 는 원본 그대로', () => {
    const photos = [{ url: LOCAL, legacy_public_path: LOCAL }] as TourPhoto[];
    for (const [slide] of [buildGallerySlides([LOCAL]), buildGallerySlides([], photos)]) {
      expect(slide.src).toBe(LOCAL);
      expect(slide.srcSet).toMatch(COPIES);
    }
  });

  it('variants 가 있으면 variants 가 먼저다', () => {
    const photos = [{ url: LOCAL, legacy_public_path: LOCAL, variants: { '400': 'https://s/400.webp' } }] as TourPhoto[];
    expect(buildGallerySlides([], photos)[0].srcSet).toBe('https://s/400.webp 400w');
  });
});

// 2026-12-12 web-10-14: 갤러리 출처 줄은 갤러리가 실제로 그리는 원천(buildGallerySlides 와 같은 규칙)으로 판정.
describe('galleryHasKoglPhoto — buildGallerySlides 와 같은 원천 규칙', () => {
  const KOGL = '/Type1_광장시장_한국관광공사 이범수_84cpaa(1).jpg';
  const NOT_KOGL = '/tourists/people-busan-haeundae.webp';
  const STORAGE = 'https://firebasestorage.googleapis.com/v0/b/x/o/y.jpg';

  it('photos 가 있으면 photos 만 본다 — images 가 1유형이어도 photos 가 아니면 false', () => {
    const photos = [{ url: STORAGE }] as TourPhoto[];
    expect(galleryHasKoglPhoto([KOGL], photos)).toBe(false);
  });

  it('photos 가 있으면 photos 만 본다 — images 가 1유형이 아니어도 photos 가 1유형이면 true', () => {
    const photos = [{ url: NOT_KOGL }, { url: KOGL }] as TourPhoto[];
    expect(galleryHasKoglPhoto([NOT_KOGL], photos)).toBe(true);
  });

  it('Storage 주소 photo 는 legacy_public_path 로 판정한다', () => {
    expect(galleryHasKoglPhoto([], [{ url: STORAGE, legacy_public_path: KOGL }] as TourPhoto[])).toBe(true);
    expect(galleryHasKoglPhoto([], [{ url: STORAGE, legacy_public_path: NOT_KOGL }] as TourPhoto[])).toBe(false);
  });

  it('photos 가 없거나 비면 옛 문자열 경로 images[] 를 본다 (확인 목록 경로 포함)', () => {
    expect(galleryHasKoglPhoto([NOT_KOGL, '/서울/서울 (21).jpg'])).toBe(true);
    expect(galleryHasKoglPhoto([NOT_KOGL, KOGL], [])).toBe(true);
    expect(galleryHasKoglPhoto([NOT_KOGL, '/서울/서울 (3).jpg'], [])).toBe(false);
  });

  it('빈 배열·undefined 는 false', () => {
    expect(galleryHasKoglPhoto([], [])).toBe(false);
    expect(galleryHasKoglPhoto([])).toBe(false);
    expect(galleryHasKoglPhoto(undefined, undefined)).toBe(false);
  });
});
