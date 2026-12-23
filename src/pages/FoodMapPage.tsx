import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { PageHead, type HeadPhoto } from '@/components/page-head/PageHead';
import { EcEmpty, EcError, EcLoading } from '@/components/ui/states';
import { useAuth } from '@/hooks/useAuth';
import { useFoodMap } from '@/hooks/useFoodMap';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import { formatAiPlannerUsd } from '@/lib/aiPlannerPrice';
import { customerThemeClass } from '@/lib/customerNight';
import {
  dayRange, endTime, googleSearch, naverSearch, shortDate, type FoodKind, type FoodPlace,
} from '@/lib/foodMap';
import type { Language } from '@/i18n';
import { fill, foodLabel, foodMapCopy, type FoodMapCopy } from './foodMapCopy';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/food-map.css';

/** Bukchon lanes (sources: public/page-heads/ASSET-SOURCES.md). A place, not a dish: no shop's photo is used on this page. */
const HEAD_PHOTO: HeadPhoto = {
  src: '/page-heads/bukchon-1280.webp',
  srcSet: [480, 828, 1280, 1920, 2560].map((w) => `/page-heads/bukchon-${w}.webp ${w}w`).join(', '),
  width: 2560,
  height: 1707,
  focus390: '50% 50%',
  focus1280: '50% 50%',
  kogl: true,
};

const KINDS: FoodKind[] = ['restaurant', 'bakery'];

function PlaceCard({ place, copy, language }: { place: FoodPlace; copy: FoodMapCopy; language: Language }) {
  const { station } = place;
  const route = [
    station.name[language],
    station.exit && fill(copy.exit, { n: station.exit }),
    station.walkMin && fill(copy.walk, { n: station.walkMin }),
  ].filter(Boolean).join(' · ');
  const tags = [place.solo && copy.solo, place.takeoutOnly && copy.takeout].filter(Boolean) as string[];
  return (
    <article className="food-card" data-testid="food-place">
      <p className="food-card__area">{place.area[language]}</p>
      <h3 className="food-card__name">{place.name[language]}</h3>
      {language !== 'ko' && <p className="food-card__ko" lang="ko">{place.name.ko}</p>}
      <p className="food-card__why">{place.why[language]}</p>
      <dl className="food-card__facts">
        <div>
          <dt>{copy.order}</dt>
          {place.order.map((o) => <dd key={o.name.en}>{o.name[language]} <span className="ec-figure">₩{o.krw.toLocaleString('en-US')}</span></dd>)}
        </div>
        <div><dt>{copy.best}</dt><dd>{place.when[language]}</dd></div>
        <div>
          <dt>{copy.hours}</dt>
          {place.hours.map((h) => (
            <dd key={`${h.from}-${h.open}`}>
              {dayRange(h.from, h.to, language)}{' '}
              {h.open === '00:00' && h.close === '24:00' ? copy.allDay : <span className="ec-figure">{h.open}–{h.close}</span>}
            </dd>
          ))}
        </div>
        <div><dt>{copy.getThere}</dt><dd>{route}</dd></div>
        {place.mainFoods.length > 0 && (
          <div><dt>{copy.foods}</dt><dd>{place.mainFoods.map((f) => foodLabel(f, language)).join(', ')}</dd></div>
        )}
      </dl>
      {language !== 'ko' && (
        <div className="food-card__say">
          <p>{copy.say}</p>
          <p lang="ko">{place.sayKo}</p>
        </div>
      )}
      {tags.length > 0 && <p className="food-card__tags">{tags.join(' · ')}</p>}
      <div className="food-card__links">
        <a className="ec-btn ec-btn-secondary" href={naverSearch(place.mapQuery)} target="_blank" rel="noopener noreferrer">{copy.naver}</a>
        <a className="ec-btn ec-btn-secondary" href={googleSearch(place.mapQuery)} target="_blank" rel="noopener noreferrer">{copy.google}</a>
      </div>
      <p className="food-card__checked">{fill(copy.checked, { date: shortDate(`${place.checkedAt}T00:00:00+09:00`, language) })}</p>
    </article>
  );
}

export default function FoodMapPage() {
  const { language, t, changeLanguage } = useLanguage();
  const { user, loading: authLoading } = useAuth();
  const copy = foodMapCopy[language];
  const uid = user?.uid || null;
  const { answer: view, confirmed, checking, retry, refresh } = useFoodMap(uid, !authLoading);
  const [kind, setKind] = useState<FoodKind>('restaurant');
  // While a buyer's list is checked again it leaves the page; the space stays, so the guest comes back to the same spot.
  const bodyRef = useRef<HTMLDivElement>(null);
  const heightRef = useRef(0);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.minHeight = checking ? `${heightRef.current}px` : '';
    if (!checking) heightRef.current = el.offsetHeight;
  });
  usePageMeta({ title: copy.title, description: copy.lead, robots: 'noindex, nofollow' });

  const price = formatAiPlannerUsd();
  // The head's frame is a cream style: without it (V3 switch off) the photo would fill the screen.
  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';

  const tabs = (places?: FoodPlace[]) => (
    <div className="food-map__tabs" role="group" aria-label={copy.eyebrow}>
      {KINDS.map((k) => (
        <button key={k} type="button" aria-pressed={k === kind} onClick={() => { setKind(k); refresh(); }}>
          {copy[k]} {places && <span className="ec-figure">{places.filter((p) => p.kind === k).length}</span>}
        </button>
      ))}
    </div>
  );

  let body;
  if (checking) body = <>{tabs()}<EcLoading label={copy.loading} lines={6} /></>;
  else if (!view) body = <EcLoading label={copy.loading} lines={6} />;
  else if (view === 'error') body = <EcError title={copy.errorTitle} body={copy.errorBody} retryLabel={copy.retry} onRetry={retry} />;
  else if (view === 'not-open') {
    body = <EcEmpty title={copy.closedTitle} body={copy.closedBody} action={<Link to="/planner" className="ec-btn ec-btn-primary">{copy.planner}</Link>} />;
  } else {
    const places = view.places.filter((p) => p.kind === kind);
    const more = view.locked.restaurant + view.locked.bakery;
    const onSale = view.onSale && confirmed;
    body = (
      <>
        {tabs(view.places)}
        {view.passUntil && <p className="food-map__pass" role="status">{fill(copy.passOpen, { date: endTime(view.passUntil, language) })}</p>}
        <p className="food-map__change" data-testid="food-map-change">{copy.changeNote}</p>
        {places.length
          ? <div className="food-map__list">{places.map((p) => <PlaceCard key={p.id} place={p} copy={copy} language={language} />)}</div>
          : <p className="ec-body py-10">{copy.emptyBody}</p>}
        {more > 0 && (
          <section className="food-map__more" data-testid="food-map-more">
            <h2>{fill(copy.lockedTitle, { r: view.locked.restaurant, b: view.locked.bakery })}</h2>
            <p>{onSale ? fill(copy.lockedSale, { price }) : copy.lockedSoon}</p>
            {onSale && <Link to="/planner" className="ec-btn ec-btn-primary">{fill(copy.lockedCta, { price })}</Link>}
            {onSale && !uid && <p className="food-map__small">{copy.lockedOwner}</p>}
          </section>
        )}
        <div className="food-map__notes"><p>{copy.foodNote}</p></div>
      </>
    );
  }

  return (
    <div className="ec-root food-map min-h-screen">
      <Header language={language} t={t} onLanguageChange={changeLanguage} />
      <main lang={language}>
        <PageHead language={language} photo={cream ? HEAD_PHOTO : undefined}>
          <p className="ph-eyebrow">{copy.eyebrow}</p>
          <h1 className="ph-title">{copy.title}</h1>
          <p className="ph-lead">{copy.lead}</p>
        </PageHead>
        <div ref={bodyRef} className="ec-container food-map__body">{body}</div>
      </main>
      <Footer t={t} />
    </div>
  );
}
