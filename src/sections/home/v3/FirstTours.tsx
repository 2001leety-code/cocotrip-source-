import { Link } from 'react-router-dom';
import { TOURS, getTourPriceKRW } from '@/data/tours';
import { formatPrice } from '@/lib/exchange-rate';
import { ResponsiveTourImage } from '@/components/ResponsiveTourImage';
import { ProofStrip } from '../ProofStrip';
import type { HomeCopy, HomeLang } from '../homeCopy';
import type { HomeV3Copy } from './homeV3Copy';
import { V3Button } from './V3Button';

/**
 * Right under the film: one real tour in full size, then the live home's strip of three
 * tours with prices and conditions (ProofStrip, unchanged).
 *
 * Name, page, photo and price all come from the tour data; the price line is written the
 * same way as in ProofStrip. Nothing here is typed by hand.
 */
const FIRST_TOUR_ID = 'tour-seoul-city';
const FIRST_IMAGE_SIZES = '(min-width: 901px) 56vw, 100vw';

interface Props {
  copy: HomeCopy;
  v3: HomeV3Copy;
  lang: HomeLang;
}

export function FirstTours({ copy, v3, lang }: Props) {
  const tour = TOURS.find((item) => item.id === FIRST_TOUR_ID);
  if (!tour) return <ProofStrip copy={copy} lang={lang} />;

  const title = tour.title[lang] || tour.title.en;
  const path = `/tours/${tour.slug}`;
  const krw = getTourPriceKRW(tour.id, tour.priceFrom, tour.priceUnit);
  const price = lang === 'ko' ? `₩${krw.toLocaleString()}~` : formatPrice(krw, lang, { approximate: true });

  return (
    <>
      <section className="v3-first" aria-label={v3.firstTour.sectionAria}>
        <Link to={path} className="v3-first__photo v3-rise">
          <ResponsiveTourImage
            source={tour.thumbnail} sizes={FIRST_IMAGE_SIZES} fallbackWidth={960}
            alt={title}
            loading="lazy"
            decoding="async"
            width={960}
            height={640}
          />
        </Link>
        <div className="v3-rise">
          <p className="ec-eyebrow">{v3.firstTour.eyebrow}</p>
          <h2 className="v3-first__title">{title}</h2>
          <p className="v3-first__price">{price}</p>
          <V3Button to={path} label={v3.firstTour.cta} tone="dark" />
        </div>
      </section>
      <ProofStrip copy={copy} lang={lang} />
    </>
  );
}
