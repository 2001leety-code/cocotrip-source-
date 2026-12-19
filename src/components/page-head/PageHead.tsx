import { useRef, type CSSProperties, type ReactNode } from 'react';
import { preload } from 'react-dom';
import { KoglPhotoCredit } from '@/components/tours/KoglPhotoCredit';
import type { Language } from '@/i18n';
import { useHeadMarks } from './useHeadMarks';

export interface HeadPhoto {
  src: string;
  srcSet?: string;
  width: number;
  height: number;
  /** `object-position` on a phone, and from 768px up. */
  focus390: string;
  focus1280: string;
  /** KOGL Type 1 photo: its licence asks for the credit line, drawn right under the head. */
  kogl: boolean;
}

interface Props {
  language: Language;
  /** Left out, or not received: the dark band stays and the words stay readable. */
  photo?: HeadPhoto;
  /** False = the header stays cream above the head instead of lying on the photo. */
  overlay?: boolean;
  /** Right column from 981px up, under the words below that. */
  aside?: ReactNode;
  /** The page's own heading elements: `.ph-eyebrow`, `.ph-title`, `.ph-lead`, `.ph-actions` > `.ph-btn`. */
  children: ReactNode;
}

/**
 * Head of a cream page: photo, dark veil, white words, the site header on top of it
 * (src/styles/page-head.css). It holds the frame only; a page keeps its own heading
 * elements, test ids and links. Place it first in <main>, right after <Header>, and import
 * '@/styles/cream-page.css' in the page file, so loading and error states are cream too.
 */
export function PageHead({ language, photo, overlay = true, aside, children }: Props) {
  const mark = useRef<HTMLSpanElement>(null);
  useHeadMarks(mark, overlay);
  // The largest paint of every page with a head: in the static HTML this line moves to the very front
  // (scripts/lib/critical-css.mjs), ahead of two dozen scripts.
  if (photo) preload(photo.src, { as: 'image', imageSrcSet: photo.srcSet, imageSizes: '100vw', fetchPriority: 'high' });
  return (
    <>
      <header className={`page-head${overlay ? ' page-head--overlay' : ''}`}>
        <span ref={mark} className="ph-mark" aria-hidden="true" />
        {photo && (
          <img
            className="ph-photo" alt="" src={photo.src} srcSet={photo.srcSet} sizes="100vw"
            width={photo.width} height={photo.height} fetchPriority="high" decoding="async"
            style={{ '--ph-focus-390': photo.focus390, '--ph-focus-1280': photo.focus1280 } as CSSProperties}
          />
        )}
        <div className="ec-container ph-inner">
          <div className="ph-copy">{children}</div>
          {aside}
        </div>
      </header>
      {photo?.kogl && <div className="ec-container ph-credit"><KoglPhotoCredit language={language} /></div>}
    </>
  );
}
