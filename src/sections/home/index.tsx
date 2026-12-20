import '@/styles/home-dope.css';
import { lazy } from 'react';
import { preload } from 'react-dom';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { REGION_IDS } from '@/data/regions';
import { pickHomeCopy, type HomeLang } from './homeCopy';
import { useNextTrip } from './useNextTrip';
import { EditorialHero } from './EditorialHero';
import { ServiceRows } from './ServiceRows';
import { ProofStrip } from './ProofStrip';
import { ItinerarySpecimen } from './ItinerarySpecimen';
import { ClosingSections } from './ClosingSections';
import { RegionLinks, type RegionLink } from './RegionLinks';
import { HOME_V3 } from '@/lib/homeV3Flag';
import { page } from '@/lib/firstPage';

/** The film's poster is the largest paint: asked for below, not in FilmLayer, so it does not wait for the HomeV3
 *  chunk. An upright phone loads only the part it shows (15 KB, not 38); same query in home-v3-base.css. */
const UPRIGHT_PHONE = '(max-width: 767px) and (max-aspect-ratio: 5/8)';

// Home V3 (2026-12-19) waits behind its flag in a chunk of its own.
const HomeV3 = lazy(page('home-v3', () => import('./v3/HomeV3').then((m) => ({ default: m.HomeV3 }))));

/**
 * Home — Korea Editorial Concierge (2026-08-10).
 *
 * One responsive tree for every breakpoint. It replaces a three-way fork
 * (desktop sections + MobileHome + MobileHomeV2) where the same content had
 * drifted into three visual languages; the old components stay on disk because
 * other pages and tests still reference them, and are retired with their pages
 * in the next PR.
 *
 * Section order (home A, 2026-10-07): hero → three service rows → real tour
 * strip with visible conditions (+ one <details> of supporting facts) → one
 * sample day with region tabs → regions → compact trust/guide → act.
 * CapabilityLedger.tsx and ServiceModules.tsx are no longer rendered here but
 * stay on disk: unit tests still import/read them.
 */

const SPECIMEN_ID = 'sample-day';

/**
 * 지역 이름·한 줄 설명은 지역 페이지가 쓰는 그 값(`t.regionDetail.<id>`)에서만 온다.
 * 번역이 비어 있는 지역은 목록에서 빠진다 — 홈이 지역 지식의 두 번째 원천이 되면 안 된다.
 */
function regionLinks(t: unknown): RegionLink[] {
  const table = (t as { regionDetail?: Record<string, unknown> })?.regionDetail;
  if (!table) return [];
  return REGION_IDS.flatMap((id) => {
    const entry = table[id] as { title?: unknown; subtitle?: unknown } | undefined;
    const title = typeof entry?.title === 'string' ? entry.title : '';
    const subtitle = typeof entry?.subtitle === 'string' ? entry.subtitle : '';
    return title && subtitle ? [{ id, title, subtitle }] : [];
  });
}

export function HomeEditorial() {
  const { language, t } = useLanguage();
  const lang = (['ko', 'en', 'ja', 'zh'].includes(language) ? language : 'en') as HomeLang;
  const copy = pickHomeCopy(lang);
  const nextTrip = useNextTrip();
  const regions = regionLinks(t);
  // Continuation strip — only for a signed-in traveller with a dated plan.
  // A quiet rule above the pitch, not a card competing with the hero.
  const strip = nextTrip && (
    <div className="border-b border-ec-line bg-ec-raised">
      <Link
        to="/my-plans"
        className="ec-container-wide flex min-h-[56px] items-center gap-3 text-[14px]"
      >
        <span className="ec-eyebrow shrink-0">{copy.resume.label}</span>
        <span className="ec-figure shrink-0 text-[13px] text-ec-brand">
          {nextTrip.dday === 0 ? 'D-0' : `D-${nextTrip.dday}`}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-ec-ink">{nextTrip.title}</span>
        <span className="hidden shrink-0 items-center gap-1 font-semibold text-ec-brand sm:flex">
          {copy.resume.cta}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </span>
      </Link>
    </div>
  );

  if (HOME_V3) {
    preload('/home-v3/CocoTrip-A-poster-phone.webp', { as: 'image', media: UPRIGHT_PHONE, fetchPriority: 'high' });
    preload('/home-v3/CocoTrip-A-poster.webp', { as: 'image', media: `not all and ${UPRIGHT_PHONE}`, fetchPriority: 'high' });
    return <HomeV3 copy={copy} lang={lang} regions={regions} specimenId={SPECIMEN_ID} strip={strip} />;
  }

  return (
    <main className={`ec-root home-dope${nextTrip ? ' home-dope--with-strip' : ''}`}>
      {strip}

      <EditorialHero copy={copy} lang={lang} specimenId={SPECIMEN_ID} />
      <ServiceRows copy={copy} />
      <ProofStrip copy={copy} lang={lang} />
      <ItinerarySpecimen copy={copy} lang={lang} id={SPECIMEN_ID} />
      <RegionLinks copy={copy} regions={regions} />
      <ClosingSections copy={copy} />
    </main>
  );
}

export default HomeEditorial;
