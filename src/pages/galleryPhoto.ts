import { preload } from 'react-dom';
import { HOME_V3 } from '@/lib/homeV3Flag';
import { responsiveTourImage } from '@/lib/responsiveTourImage';

interface Slide { src: string; srcSet?: string }

/**
 * What the browser loads for one gallery photo. The first photo is the page's largest picture, but
 * its file (0.9 MB) used to share the line with the next three (3 MB together). On the cream page
 * it comes first, and photos from our own folder offer the small copies the tour cards use; the
 * original stays the largest choice for big sharp screens. Flag off: exactly as before.
 */
export function galleryPhoto(slide: Slide, index: number) {
  const copies = HOME_V3 && !slide.srcSet ? responsiveTourImage(slide.src, '').srcSet : undefined;
  // 2560w ranks the original above its copies; it only guides the choice, the box sets the size.
  const srcSet = copies ? `${copies}, ${encodeURI(slide.src)} 2560w` : slide.srcSet;
  const sizes = copies ? '(min-width: 1280px) 1184px, 100vw' : srcSet && '100vw';
  if (HOME_V3 && index === 0) preload(slide.src, { as: 'image', imageSrcSet: srcSet, imageSizes: sizes, fetchPriority: 'high' });
  return {
    src: slide.src,
    srcSet,
    sizes,
    ...(HOME_V3 && { fetchPriority: index === 0 ? 'high' as const : 'low' as const }),
  };
}
