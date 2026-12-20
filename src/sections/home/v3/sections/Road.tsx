import { Link } from 'react-router-dom';
import { CONTACT_EMAIL, mailtoUrl, whatsappUrl } from '@/lib/contact';
import type { HomeLang } from '../../homeCopy';
import { OPENED_HERE, tourPage, useDetail } from '../details';
import { fillV3, type HomeV3Copy } from '../homeV3Copy';
import { V3Button } from '../V3Button';
import { DecoTitle, V3Photo } from './parts';
import { PHOTOS } from './photos';

/** Experiences, drivers and vehicles, how it works, group inquiry, plan band. */

export const GROUPS_ID = 'groups';

export function Experiences({ v3, lang }: { v3: HomeV3Copy; lang: HomeLang }) {
  const { detailTo } = useDetail();
  const e = v3.experiences;
  const moods = v3.moods.items;
  const night = tourPage('tour-seoul-night', lang);
  const panel = { state: OPENED_HERE, 'aria-haspopup': 'dialog' } as const;
  const cards = [
    { key: 'palaces', link: { to: detailTo('old'), ...panel }, under: moods.old.name, photo: PHOTOS.gyeongbokgung },
    { key: 'coast', link: { to: detailTo('sea'), ...panel }, under: moods.sea.name, photo: PHOTOS.seongsanBeach },
    { key: 'food', link: { to: detailTo('taste'), ...panel }, under: moods.taste.name, photo: PHOTOS.dakgalbi },
    ...(night ? [{ key: 'night' as const, link: { to: night.to }, under: night.title, photo: PHOTOS.myeongdongNight }] : []),
  ] as const;

  return (
    <section id="experiences" className="v3-exp" aria-label={e.eyebrow}>
      <div className="v3-exp__head v3-rise">
        <p className="ec-eyebrow">{e.eyebrow}</p>
        <p className="v3-exp__lead">{e.lead}</p>
        <DecoTitle lines={e.deco} />
      </div>
      <ul className="v3-exp__list">
        {cards.map((card) => (
          <li key={card.key} className="v3-slow">
            <Link {...card.link} className="v3-zoom">
              <span className="v3-exp__frame"><V3Photo photo={card.photo} sizes="30vw" /></span>
              <span className="v3-exp__label">{e.items[card.key].label} <span>· {card.under}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Drivers({ v3 }: { v3: HomeV3Copy }) {
  const d = v3.drivers;
  return (
    <section id="drivers" className="v3-drivers" aria-label={d.eyebrow}>
      <div className="v3-rise">
        <p className="ec-eyebrow">{d.eyebrow}</p>
        <h2 className="v3-text-title">{d.heading}</h2>
        <p>{d.body}</p>
        <ul>
          {[d.vehicles.staria, d.vehicles.sprinter, d.vehicles.bus].map((car) => (
            <li key={car.name}><b>{car.name}</b> · {car.text}</li>
          ))}
        </ul>
        <V3Button to="/charter" label={d.cta} tone="light" />
      </div>
      <div className="v3-drivers__photo v3-zoom">
        <V3Photo photo={PHOTOS.stariaSeats} alt={v3.photoAlt.car} sizes="45vw" focus="50% 60%" />
      </div>
    </section>
  );
}

/** One dark block: the road picture (desktop), the four steps and the group inquiry. */
export function RoadAndGroups({ v3 }: { v3: HomeV3Copy }) {
  const h = v3.how;
  const g = v3.group;
  return (
    <section className="v3-dark" aria-label={h.eyebrow}>
      <div className="v3-onroad">
        <div className="v3-onroad__photo v3-slow" aria-hidden="true">
          <V3Photo photo={PHOTOS.tidalFlat} sizes="100vw" />
        </div>
        <div className="v3-onroad__card v3-rise">
          <p className="ec-eyebrow">{v3.onRoad.eyebrow}</p>
          <p>{v3.onRoad.body}</p>
        </div>
      </div>

      <div className="v3-how">
        <div>
          <p className="ec-eyebrow">{h.eyebrow}</p>
          <DecoTitle lines={h.titleLines} />
        </div>
        <ol>
          {h.steps.map((step, i) => (
            <li key={step.title}>
              <div className="v3-step v3-rise">
                <span className="v3-step__no" aria-hidden="true">{`0${i + 1}`}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div id={GROUPS_ID} className="v3-groups">
        <div className="v3-rise">
          <div>
            <p className="ec-eyebrow">{g.eyebrow}</p>
            <h2 className="v3-text-title">{g.heading}</h2>
          </div>
          <div>
            <p>{g.body}</p>
            <div className="v3-groups__ways">
              <V3Button to={whatsappUrl(g.greeting.group)} label={g.whatsappCta} tone="dark" />
              <a className="v3-ul" data-cta="quote" href={mailtoUrl(g.emailSubject)}>{fillV3(g.emailLink, { email: CONTACT_EMAIL })}</a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Closing band, desktop only: its four buttons repeat what a phone has just passed. */
export function PlanBand({ v3 }: { v3: HomeV3Copy }) {
  const { groups, start } = v3.plan;
  return (
    <section id="plan" className="v3-plan" aria-label={start.eyebrow}>
      <div>
        <p className="ec-eyebrow">{groups.eyebrow}</p>
        <DecoTitle lines={groups.deco} />
        <p>{groups.body}</p>
        <V3Button to={`#${GROUPS_ID}`} label={groups.cta} tone="light" arrow="in" />
      </div>
      <div>
        <p className="ec-eyebrow">{start.eyebrow}</p>
        <DecoTitle lines={start.deco} />
        <p>{start.body}</p>
        <div className="v3-plan__ways">
          <V3Button to="/planner" label={v3.hero.planner} tone="light" />
          <V3Button to="/tours" label={v3.hero.tours} tone="light" />
          <V3Button to="/charter" label={v3.hero.charter} tone="light" />
        </div>
      </div>
    </section>
  );
}
