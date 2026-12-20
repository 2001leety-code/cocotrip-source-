import type { ImgHTMLAttributes } from 'react';
import { preload } from 'react-dom';
import { responsiveTourAvif, responsiveTourImage } from '@/lib/responsiveTourImage';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & {
  source: string;
  sizes: string;
  fallbackWidth?: number;
  wideFrom?: number;
  profile?: 'original' | 'region';
};

/** Same photograph and CSS frame. Older browsers retain the complete WebP fallback. */
export function ResponsiveTourImage({ source, sizes, fallbackWidth = 512, wideFrom, profile = 'original', ...props }: Props) {
  const wide = wideFrom ? responsiveTourAvif(source, 'wide') : undefined;
  const avif = responsiveTourAvif(source, profile);
  // Already on the first screen: the static page asks for it at its very front, not after two dozen scripts.
  if (avif && props.loading === 'eager') {
    preload(responsiveTourImage(source, sizes, fallbackWidth).src, { as: 'image', type: 'image/avif', media: wide && `not all and (min-width: ${wideFrom}px)`, imageSrcSet: avif, imageSizes: sizes, fetchPriority: 'high' });
  }
  return (
    <picture style={{ display: 'contents' }}>
      {wide && <source style={{ display: 'none' }} type="image/avif" media={`(min-width: ${wideFrom}px)`} srcSet={wide} sizes={sizes} />}
      {avif && <source style={{ display: 'none' }} type="image/avif" srcSet={avif} sizes={sizes} />}
      <img {...responsiveTourImage(source, sizes, fallbackWidth)} {...props} />
    </picture>
  );
}
