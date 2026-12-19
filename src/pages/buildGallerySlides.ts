/**
 * buildGallerySlides — TourDetailPage ImageGallery 슬라이드 소스 빌더 (순수 함수).
 *
 * 전환 감사 E1 (2026-07-16): 어드민 등록 투어의 photos[] 는 storage-resize-images
 * 가 생성한 400/800/1600 webp variants 를 보유하는데, 갤러리가 tour.images
 * (string[]) 만 소비해 buildPhotoSrcSet 이 죽은 코드였다. photos[] 가 있으면
 * 우선 사용(Tour 타입 계약: "images[] 보다 우선"), 없으면 legacy images[]
 * 그대로. variants 가 없는 로컬 사진은 두 갈래 모두 작은 사본 목록(galleryImage)에서
 * srcSet 을 찾고, 목록에 없는 사진은 srcSet 이 omit 되어 원본 그대로다.
 */
import type { TourPhoto } from '@/data/tours';
import { gallerySrcSet } from '@/lib/galleryImage';
import { buildPhotoSrcSet, resolvePhotoUrl } from '@/lib/tours-firestore';
import { isKoglType1Photo } from '@/lib/koglPhotos';

export interface GallerySlide {
  /** <img src> — variants 있으면 800(모바일 갤러리 기준) 폴백, 없으면 원본/legacy 경로 */
  src: string;
  /** <img srcSet> — variants 1+ 일 때만 string. undefined 면 attribute 자체 omit */
  srcSet?: string;
}

export function buildGallerySlides(images: string[], photos?: TourPhoto[]): GallerySlide[] {
  if (photos && photos.length > 0) {
    return photos.map((photo) => {
      const src = resolvePhotoUrl(photo, '800');
      return { src, srcSet: buildPhotoSrcSet(photo) || gallerySrcSet(src) };
    });
  }
  return images.map((src) => ({ src, srcSet: gallerySrcSet(src) }));
}

/**
 * 갤러리가 실제로 그리는 사진 중 공공누리 1유형이 한 장이라도 있으면 true — 출처 줄을 붙일지 정한다.
 * buildGallerySlides 와 같은 원천 규칙: photos[] 가 1장 이상이면 photos 만, 아니면 images[] 만 본다
 * (Storage 로 옮긴 사진은 isKoglType1Photo 가 legacy_public_path 로 판정).
 */
export function galleryHasKoglPhoto(images?: string[], photos?: TourPhoto[]): boolean {
  if (photos && photos.length > 0) return photos.some((photo) => isKoglType1Photo(photo));
  return (images || []).some((src) => isKoglType1Photo(src));
}
