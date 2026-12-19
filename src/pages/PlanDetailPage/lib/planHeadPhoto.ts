import type { HeadPhoto } from '@/components/page-head/PageHead';

/**
 * Head photo of a cream plan result: the plan's first region only, the same value the region
 * line reads. A region without a confirmed photo gets none and the head stays a dark band;
 * another city's photo is never borrowed. Sources: public/page-heads/ASSET-SOURCES.md.
 */
function photo(name: string, height: number, focus390: string, focus1280: string): HeadPhoto {
  const file = (width: number) => `/page-heads/${name}-${width}.webp`;
  return {
    src: file(1280),
    srcSet: [480, 828, 1280, 1920, 2560].map((width) => `${file(width)} ${width}w`).join(', '),
    width: 2560,
    height,
    focus390,
    focus1280,
    kogl: true,
  };
}

const PHOTOS = new Map<string, HeadPhoto>([
  ['seoul', photo('banpo', 1707, '30% 50%', '50% 45%')],
  ['gyeongju', photo('gyeongju', 1194, '62% 50%', '50% 45%')],
  ['ganghwa', photo('ganghwa', 1707, '50% 50%', '50% 45%')],
  ['paju', photo('paju', 1365, '50% 50%', '50% 0%')],
]);

export function planHeadPhoto(input: { regions?: unknown; destination?: unknown }): HeadPhoto | undefined {
  const regions = Array.isArray(input.regions) ? input.regions.filter(Boolean) : [];
  const first = String(regions[0] || input.destination || '');
  return PHOTOS.get(first.replace(/_city$|_suburb$/i, '').trim().toLowerCase());
}
