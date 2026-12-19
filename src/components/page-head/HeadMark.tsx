import { useRef } from 'react';
import { useHeadMarks } from './useHeadMarks';

/**
 * The mark of PageHead on its own, for a page that builds its dark head itself (tour detail:
 * the gallery stands in the band). Render it only while that band is on screen, as the first
 * child of a positioned box that sets `--ph-header` and `--ph-pad-top`.
 */
export function HeadMark() {
  const mark = useRef<HTMLSpanElement>(null);
  useHeadMarks(mark, true);
  return <span ref={mark} className="ph-mark" aria-hidden="true" />;
}
