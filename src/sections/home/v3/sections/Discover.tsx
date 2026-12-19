import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { TOURS } from '@/data/tours';
import { whatsappUrl } from '@/lib/contact';
import type { HomeLang } from '../../homeCopy';
import type { HomeV3Copy } from '../homeV3Copy';
import { V3Button } from '../V3Button';
import { DecoTitle, V3Photo } from './parts';
import { PHOTOS } from './photos';

/**
 * The idea and moods, example routes, three ways to start — in the order of the approved page.
 *
 * Cards that open a detail panel in the approved page go to the real page of that panel's
 * "next step" until the panels exist (package 4).
 */
interface Props {
  v3: HomeV3Copy;
  lang: HomeLang;
}

const tourPage = (id: string, lang: HomeLang) => {
  const tour = TOURS.find((item) => item.id === id);
  return tour ? { to: `/tours/${tour.slug}`, title: tour.title[lang] || tour.title.en } : null;
};

/** One line from the top right to the bottom middle, with a loop: the road of the approved page. */
const ROAD = 'M1395,40 C1392,160 1400,260 1372,300 C1344,340 1296,300 1308,250 C1320,200 1372,250 1362,330 C1350,450 1240,520 1120,560 C1030,590 1000,640 1010,760 C1020,900 900,1000 830,1120 C790,1190 770,1300 760,1400';

export function IdeaAndMoods({ v3, lang }: Props) {
  const m = v3.moods;
  const cards = [
    { key: 'old', to: tourPage('tour-seoul-city', lang)?.to || '/tours', photo: PHOTOS.bukchonLane },
    { key: 'taste', to: '/planner?prefillRegions=seoul,busan', photo: PHOTOS.dakgalbi },
    { key: 'sea', to: '/planner?prefillRegions=jeju', photo: PHOTOS.seongsanSea },
  ] as const;

  return (
    <section className="v3-idea" aria-label={v3.idea.eyebrow}>
      {/* Desktop only. Two frames moving against each other uncover the line (home-v3-motion.css). */}
      <div className="v3-road" aria-hidden="true">
        <div>
          {/* Commas, not spaces: the contact test reads long spaced digits as a phone number. */}
          <svg viewBox="0,0,1440,1400" preserveAspectRatio="none">
            <path d={ROAD} fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="7 9" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      </div>

      <div className="v3-idea__text v3-rise">
        <p className="ec-eyebrow">{v3.idea.eyebrow}</p>
        <p>{v3.idea.body}</p>
      </div>

      <div id="moods" className="v3-head">
        <div>
          <p className="ec-eyebrow">{m.eyebrow}</p>
          <DecoTitle lines={m.titleLines} />
        </div>
        <p className="v3-head__intro">{m.intro}</p>
      </div>

      <ul className="v3-moods">
        {cards.map(({ key, to, photo }) => {
          const item = m.items[key];
          return (
            <li key={key} className="v3-slow">
              <Link to={to} className="v3-mood">
                <V3Photo photo={photo} sizes="(min-width: 901px) 28vw, 100vw" focus={key === 'sea' ? '50% 36%' : undefined} />
                <h3 className="v3-mood__title" lang="en">
                  {item.deco.map((line) => <span key={line}>{line} </span>)}
                </h3>
                <div className="v3-mood__text">
                  <p>{item.blurb}</p>
                  <span className="v3-mood__cta">
                    {item.cta}
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                  </span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function Routes({ v3, lang }: Props) {
  const r = v3.routes;
  const rows = [
    { key: 'seoul', to: '/planner?prefillRegions=seoul', arrow: 'in', photo: PHOTOS.seoulStreet },
    { key: 'encore', to: whatsappUrl(v3.group.greeting.concert), arrow: 'out', photo: PHOTOS.concert },
    { key: 'busan', to: '/planner?prefillRegions=busan', arrow: 'in', photo: PHOTOS.gamcheon },
  ] as const;

  const busan = tourPage('tour-busan-day', lang);
  const night = tourPage('tour-seoul-night', lang);
  const city = tourPage('tour-seoul-city', lang);
  const [beforeTour, afterTour] = r.busanTour.body.split('{tour}');
  const small = [
    { to: '/planner?prefillRegions=jeju', title: r.small.jeju.title, kicker: r.small.jeju.kicker, photo: PHOTOS.seongsanBeach },
    ...(night ? [{ ...night, kicker: r.small.night.kicker, photo: PHOTOS.myeongdongNight }] : []),
    { to: '/planner?prefillRegions=seoul', title: r.small.river.title, kicker: r.small.river.kicker, photo: PHOTOS.banpoNight },
    { to: '/planner', title: r.small.autumn.title, kicker: r.small.autumn.kicker, photo: PHOTOS.bulguksaAutumn },
    ...(city ? [{ ...city, kicker: r.small.bukchon.kicker, photo: PHOTOS.bukchonLane }] : []),
  ];

  return (
    <section id="routes" className="v3-routes" aria-label={r.eyebrow}>
      <div className="v3-head">
        <div>
          <p className="ec-eyebrow">{r.eyebrow}</p>
          <DecoTitle lines={r.titleLines} />
          <span className="v3-routes__accent" aria-hidden="true">{r.accent}</span>
        </div>
        <p className="v3-head__intro">{r.intro}</p>
      </div>

      {rows.map(({ key, to, arrow, photo }) => {
        const item = r.items[key];
        return (
          <article key={key} className="v3-route">
            <div className="v3-route__photo v3-zoom">
              <V3Photo photo={photo} alt={v3.photoAlt[key]} sizes="(min-width: 901px) 50vw, 120px" />
              <span className="v3-route__badge">{item.badge}</span>
            </div>
            <div className="v3-route__text">
              <p className="v3-route__meta">{item.places} <span><i aria-hidden="true">●</i> {item.length}</span></p>
              <h3>{item.title}</h3>
              <p className="v3-route__body">{item.body}</p>
              <V3Button to={to} label={item.cta} tone="dark" arrow={arrow} />
            </div>
          </article>
        );
      })}

      {busan && (
        <aside className="v3-busan" aria-label={busan.title}>
          <div>
            <p className="ec-eyebrow">{r.busanTour.eyebrow}</p>
            <p>{beforeTour}<b>{busan.title}</b>{afterTour}</p>
          </div>
          <V3Button to={busan.to} label={r.busanTour.cta} tone="light" />
        </aside>
      )}

      <ul className="v3-small">
        {small.map((card) => (
          <li key={card.title}>
            <Link to={card.to} className="v3-zoom">
              <V3Photo photo={card.photo} sizes="18vw" />
              <span className="v3-small__kicker">{card.kicker}</span>
              <span className="v3-small__title">{card.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** `cities` = the live home's city links, which open the planner with the city already chosen. */
export function Ways({ v3, cities }: { v3: HomeV3Copy; cities: ReactNode }) {
  const w = v3.ways;
  const cards = [
    { key: 'planner', to: '/planner', photo: PHOTOS.woljeonggyo },
    { key: 'tours', to: '/tours', photo: PHOTOS.namiAutumn },
    { key: 'charter', to: '/charter', photo: PHOTOS.stariaStreet },
  ] as const;

  return (
    <section id="ways" className="v3-ways" aria-label={w.eyebrow}>
      <div className="v3-head">
        <div>
          <p className="ec-eyebrow">{w.eyebrow}</p>
          <DecoTitle lines={w.titleLines} className="v3-deco--plain" />
        </div>
        <p className="v3-head__intro">{w.intro}</p>
      </div>
      <ul className="v3-ways__list">
        {cards.map(({ key, to, photo }) => {
          const item = w.items[key];
          return (
            <li key={key}>
              <Link to={to} className="v3-way v3-zoom">
                <V3Photo photo={photo} sizes="(min-width: 901px) 31vw, 120px" focus={key === 'charter' ? '50% 70%' : undefined} />
                <div className="v3-way__text">
                  <p className="v3-way__kicker">{item.kicker}</p>
                  <h3>{item.title}</h3>
                  <p className="v3-way__body">{item.body}</p>
                  <span className="v3-ul">{item.cta}</span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      {cities}
    </section>
  );
}
