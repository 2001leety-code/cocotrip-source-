// Cream look (home V3 switch): the planner's photo head and its one scroll rule.
// Imported by ../index.tsx after the night sheets, so the cream sheets load after them;
// every rule in them starts with `.ec-cream`.
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { PageHead, type HeadPhoto } from '@/components/page-head/PageHead';
import { customerThemeClass } from '@/lib/customerNight';
import { focusAndReveal } from '@/lib/motion';
import type { Language } from '@/i18n';
import type { PlannerCopy } from '../plannerCopy';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-planner.css';

/** The palace roofs only, cut from the photo; source in public/page-heads/ASSET-SOURCES.md. */
const HEAD_PHOTO: HeadPhoto = {
  src: '/page-heads/gyeongbokgung-1280.webp',
  srcSet: '/page-heads/gyeongbokgung-480.webp 480w, /page-heads/gyeongbokgung-828.webp 828w, /page-heads/gyeongbokgung-1280.webp 1280w, /page-heads/gyeongbokgung-1920.webp 1920w, /page-heads/gyeongbokgung-2560.webp 2560w',
  width: 2560,
  height: 1537,
  focus390: '50% 30%',
  focus1280: '50% 45%',
  kogl: true,
};

/**
 * Whether this visit is cream. While it is, the result takes the form's place, so the page moves
 * to its top and focus lands on its title. A revision submit swaps the content without any scroll
 * of its own (handleRevisionSubmit).
 */
export function usePlannerCream(status: string): boolean {
  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';
  useEffect(() => {
    if (!cream || status !== 'quickSuccess') return;
    const result = document.getElementById('planner-quick-result');
    const title = result?.querySelector<HTMLElement>('h2, h3');
    if (!result || !title) return;
    title.tabIndex = -1;
    focusAndReveal(title);
    result.scrollIntoView({ behavior: 'auto', block: 'start' });
  }, [cream, status]);
  return cream;
}

type ModeKey = 'ai' | 'course';

/**
 * The rail's title and mode buttons on the photo. Same words, same conditions; the lede shows
 * exactly where editorial-planner.css leaves it visible.
 */
export function PlannerCreamHead({ copy, language, modes, selectedMode, showModes, showLede, onModeChange }: {
  copy: PlannerCopy;
  language: Language;
  modes: ReadonlyArray<{ key: ModeKey; title: string }>;
  selectedMode: ModeKey;
  showModes: boolean;
  showLede: boolean;
  onModeChange: (mode: ModeKey) => void;
}) {
  return (
    <PageHead language={language} photo={HEAD_PHOTO}>
      <p className="ph-eyebrow">{copy.masthead.eyebrow}</p>
      <h1 className="ph-title">{copy.masthead.headline}</h1>
      {showLede && <p className="ph-lead">{copy.masthead.lede}</p>}
      {showModes && (
        <div role="group" aria-label={copy.modes.heading} className="ph-actions">
          {modes.map(({ key, title }) => (
            <button
              key={key}
              type="button"
              className="ph-btn"
              aria-pressed={selectedMode === key}
              aria-describedby={selectedMode === key ? 'planner-mode-desc' : undefined}
              onClick={() => onModeChange(key)}
            >
              {title}
            </button>
          ))}
        </div>
      )}
    </PageHead>
  );
}
