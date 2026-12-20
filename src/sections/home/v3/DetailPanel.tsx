import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { whatsappUrl } from '@/lib/contact';
import type { HomeLang } from '../homeCopy';
import { DETAILS, tourPage, useDetail, type DetailKey } from './details';
import { fillV3, type HomeV3Copy } from './homeV3Copy';
import { V3Photo } from './sections/parts';
import { PHOTOS } from './sections/photos';
import { V3Button } from './V3Button';

/**
 * Detail panels: three moods and two example routes. Focus, Esc and the still page behind come
 * from the shared dialog; which panel is open comes from the address (details.ts).
 */
const PHOTO = {
  old: PHOTOS.bukchonLane,
  taste: PHOTOS.dakgalbi,
  sea: PHOTOS.seongsanBeach,
  seoul: PHOTOS.seoulStreet,
  busan: PHOTOS.gamcheon,
};

interface Props {
  v3: HomeV3Copy;
  lang: HomeLang;
}

/** One clear next step and one quieter one, always to a page that exists. */
function NextStep({ id, v3, lang }: Props & { id: DetailKey }) {
  const d = v3.details;
  const tour = tourPage(id === 'busan' ? 'tour-busan-day' : 'tour-seoul-city', lang) || { to: '/tours', title: v3.hero.tours };
  const steps = {
    old: { to: tour.to, label: fillV3(d.seeTour, { tour: tour.title }) },
    taste: { to: '/planner?prefillRegions=seoul,busan', label: d.taste.cta },
    sea: { to: '/planner?prefillRegions=jeju', label: d.sea.cta },
    seoul: { to: '/planner?prefillRegions=seoul', label: d.seoul.cta },
    busan: { to: '/planner?prefillRegions=busan', label: d.busan.cta },
  };
  return (
    <div className="v3-panel__next">
      <p className="ec-eyebrow">{d.nextStep}</p>
      <V3Button {...steps[id]} tone="dark" arrow="in" />
      {id === 'old' && <Link className="v3-ul" to="/planner?prefillRegions=seoul">{d.old.plannerLink}</Link>}
      {id === 'taste' && <p>{d.taste.note}</p>}
      {id === 'sea' && (
        <a className="v3-ul" href={whatsappUrl(v3.group.greeting.jeju)} target="_blank" rel="noopener noreferrer">{d.sea.whatsappLink}</a>
      )}
      {id === 'seoul' && <Link className="v3-ul" to={tour.to}>{fillV3(d.seoul.tourLink, { tour: tour.title })}</Link>}
      {id === 'busan' && <Link className="v3-ul" to="/charter">{d.busan.charterLink}</Link>}
      {id === 'busan' && (
        <aside className="v3-panel__separate" aria-label={d.busan.separate.eyebrow}>
          <p className="ec-eyebrow">{d.busan.separate.eyebrow}</p>
          <p>{fillV3(d.busan.separate.body, { tour: tour.title })}</p>
          <V3Button to={tour.to} label={fillV3(d.busan.separate.cta, { tour: tour.title })} tone="light" arrow="in" />
        </aside>
      )}
    </div>
  );
}

export function DetailPanel({ v3, lang }: Props) {
  const { open: id, close } = useDetail();
  const opener = useRef<HTMLElement | null>(null);
  const closing = useRef(false);

  // Several cards open the same panel: remember which one it was.
  useEffect(() => {
    const remember = (e: MouseEvent) => {
      const card = (e.target as Element).closest<HTMLElement>('a[aria-haspopup="dialog"]');
      if (card) opener.current = card;
    };
    document.addEventListener('click', remember, true);
    return () => document.removeEventListener('click', remember, true);
  }, []);
  useEffect(() => { closing.current = false; }, [id]);

  if (!id) return null;
  const d = v3.details;
  const name = id === 'seoul' || id === 'busan' ? v3.routes.items[id].title : v3.moods.items[id].name;

  return (
    <Dialog
      open
      onOpenChange={() => {
        if (closing.current) return; // a second Esc before the page has changed would leave the home
        closing.current = true;
        close();
      }}
    >
      <DialogContent
        className="ec-root ec-cream v3-panel"
        showCloseButton={false}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          const mine = `a[href*="detail=${DETAILS[id]}"]`;
          if (opener.current?.matches(mine)) {
            opener.current.focus({ preventScroll: true });
            return;
          }
          // Opened by its address: go to the card that belongs to it.
          [...document.querySelectorAll<HTMLElement>(mine)].find((card) => card.getClientRects().length)?.focus();
        }}
      >
        <div className="v3-panel__bar">
          <DialogClose className="v3-panel__close" aria-label={fillV3(d.closeAria, { name })}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </DialogClose>
        </div>
        <V3Photo photo={PHOTO[id]} alt={v3.photoAlt[id]} sizes="(min-width: 1080px) 1080px, 100vw" />
        <div className="v3-panel__body">
          <div className="v3-panel__head">
            {id === 'seoul' || id === 'busan'
              ? <p className="v3-panel__tag">{d.exampleTag}</p>
              : <p className="ec-eyebrow">{fillV3(d.moodTag, { place: d.moodPlace[id] })}</p>}
            <DialogTitle className="v3-panel__title">{name}</DialogTitle>
            <DialogDescription className="v3-panel__intro">{d[id].intro}</DialogDescription>
          </div>
          <div className="v3-panel__list">
            {id === 'seoul' || id === 'busan' ? (
              <>
                <h3>{d.dayByDayHeading}</h3>
                <ol>
                  {d[id].days.map((day, i) => (
                    <li key={day.title} className="v3-panel__day">
                      <b>{fillV3(d.dayLabel, { n: i + 1 })}</b>
                      <p><strong>{day.title}</strong> {day.text}</p>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <>
                <h3>{d.placesHeading}</h3>
                <ul>{d[id].places.map((place) => <li key={place.name}><b>{place.name}</b> {place.text}</li>)}</ul>
                <h3>{d.doHeading}</h3>
                <ul>{d[id].does.map((line) => <li key={line}>{line}</li>)}</ul>
              </>
            )}
          </div>
          <NextStep id={id} v3={v3} lang={lang} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
