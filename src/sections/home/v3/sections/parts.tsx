import type { CSSProperties } from 'react';
import { ResponsiveTourImage } from '@/components/ResponsiveTourImage';
import type { Photo } from './photos';

/** Big section title. The art stays English in every language, so it is marked as English. */
export function DecoTitle({ lines, className }: { lines: string[]; className?: string }) {
  return (
    <h2 className={`v3-deco${className ? ` ${className}` : ''}`} lang="en" translate="no">
      {lines.map((line) => <span key={line}>{line} </span>)}
    </h2>
  );
}

interface PhotoProps {
  photo: Photo;
  sizes: string;
  /** Left empty inside a link that already says where it goes. */
  alt?: string;
  /** Which part stays when the frame cuts the photo (CSS object-position). */
  focus?: string;
}

export function V3Photo({ photo, sizes, alt = '', focus }: PhotoProps) {
  return (
    <ResponsiveTourImage
      source={photo.src} sizes={sizes} fallbackWidth={768}
      alt={alt}
      loading="lazy"
      decoding="async"
      width={photo.width}
      height={photo.height}
      className="v3-photo"
      style={focus ? ({ objectPosition: focus } as CSSProperties) : undefined}
    />
  );
}
