import '@/styles/customer-cream.css';
import '@/styles/home-v3-base.css';
import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveTourImage } from '@/components/ResponsiveTourImage';
import { HOME_CITIES, type HomeCopy, type HomeLang } from '../homeCopy';
import { ServiceRows } from '../ServiceRows';
import { ItinerarySpecimen } from '../ItinerarySpecimen';
import { RegionLinks, type RegionLink } from '../RegionLinks';
import { ClosingSections } from '../ClosingSections';
import { pickHomeV3Copy, type HomeV3Copy } from './homeV3Copy';
import { HeroFilm } from './HeroFilm';
import { FirstTours } from './FirstTours';

/**
 * Home V3 (approved 2026-12-18), behind `HOME_V3`. Package 1 of 4: the film first screen
 * and the first real tour are new; every other section is the live home's own component in
 * cream clothes, so no link is lost while the later packages replace them one by one.
 */

// The three V3 fonts load with this chunk, the way src/main.tsx loads Fraunces, so no
// other page asks for them. Left out of the static HTML, where the link would block the
// first paint.
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Italiana&family=Lato:wght@400;700&family=Mrs+Saint+Delafield&display=swap';
if (typeof document !== 'undefined' && !(window as Window & { __PRERENDER_INJECTED?: unknown }).__PRERENDER_INJECTED) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONTS_HREF;
  document.head.appendChild(link);
}

/** The city links of the live hero, kept on the page now that the hero is a film. */
function CityRow({ copy, lang }: { copy: HomeCopy; lang: HomeLang }) {
  return (
    <nav className="v3-cities ec-container-wide" aria-label={copy.hero.pickCity}>
      <p className="ec-eyebrow">{copy.hero.pickCity}</p>
      <ul>
        {HOME_CITIES.map((city) => (
          <li key={city.key}>
            <Link to={`/planner?prefillRegions=${city.key}`} className="v3-city">
              <ResponsiveTourImage
                source={city.photo} sizes="36px" fallbackWidth={256}
                alt="" aria-hidden loading="lazy" decoding="async" width={36} height={36}
              />
              {city.label[lang]}
            </Link>
          </li>
        ))}
        <li><Link to="/planner" className="v3-city v3-city--other">{copy.hero.otherCities}</Link></li>
      </ul>
    </nav>
  );
}

/** `{slot}` markers replaced by elements (`fillV3` does the same for plain text). */
function fillNodes(template: string, nodes: Record<string, ReactNode>): ReactNode {
  return template.split(/\{(\w+)\}/).map((part, i) => <Fragment key={i}>{i % 2 ? nodes[part] : part}</Fragment>);
}

/** Film sources. The moonrise clip is CC BY 4.0: author, title, source and licence must stay readable. */
function FilmCredits({ credits }: { credits: HomeV3Copy['credits'] }) {
  return (
    <section id="credits" className="v3-credits" aria-labelledby="film-credits">
      <h2 id="film-credits">{credits.heading}</h2>
      <p>
        {fillNodes(credits.moonrise, {
          author: '권오철',
          title: '서울 도심 월출',
          publisher: '한국저작권위원회 공유마당 (Korea Copyright Commission)',
          source: (
            <a href="https://gongu.copyright.or.kr/gongu/wrt/wrt/view.do?menuNo=200026&wrtSn=13300314" target="_blank" rel="noopener noreferrer">
              {credits.sourceLink}
            </a>
          ),
          license: (
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>
          ),
        })}
      </p>
      <p>
        {fillNodes(credits.other, {
          list: 'Paul Bill / Pexels 29240313 · YounStudios / Pixabay 341180 · RafterJr72 / Pixabay 23258',
        })}
      </p>
    </section>
  );
}

interface Props {
  copy: HomeCopy;
  lang: HomeLang;
  regions: readonly RegionLink[];
  specimenId: string;
  /** The signed-in traveller's "next trip" line, or null. */
  strip: ReactNode;
}

export function HomeV3({ copy, lang, regions, specimenId, strip }: Props) {
  const v3 = pickHomeV3Copy(lang);
  return (
    <main className={`ec-root home-dope home-v3${strip ? ' home-dope--with-strip' : ''}`}>
      {strip}
      <HeroFilm copy={v3} overlay={!strip} />
      <FirstTours copy={copy} v3={v3} lang={lang} />
      <ServiceRows copy={copy} />
      <CityRow copy={copy} lang={lang} />
      <ItinerarySpecimen copy={copy} lang={lang} id={specimenId} />
      <RegionLinks copy={copy} regions={regions} />
      <ClosingSections copy={copy} />
      <FilmCredits credits={v3.credits} />
    </main>
  );
}
