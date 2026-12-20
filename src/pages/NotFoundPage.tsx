import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLanguage } from '@/hooks/useLanguage';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { usePageMeta } from '@/hooks/usePageMeta';
import { customerThemeClass } from '@/lib/customerNight';
import { PageHead, type HeadPhoto } from '@/components/page-head/PageHead';
import { NOT_FOUND_COPY, NOT_FOUND_EDITORIAL_CSS } from '@/lib/notFoundEditorial.js';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-info.css';

/** Cream head: Imjingak, Paju (sources: public/page-heads/ASSET-SOURCES.md). */
const HEAD_PHOTO: HeadPhoto = {
  src: '/page-heads/paju-1280.webp',
  srcSet: [480, 828, 1280, 1920, 2560].map((w) => `/page-heads/paju-${w}.webp ${w}w`).join(', '),
  width: 2560,
  height: 1365,
  focus390: '50% 50%',
  focus1280: '50% 0%',
  kogl: true,
};

export default function NotFoundPage() {
  const { language, t, changeLanguage } = useLanguage();
  const copy = NOT_FOUND_COPY[language] || NOT_FOUND_COPY.en;
  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';

  usePageMeta({
    title: copy.title,
    description: copy.description,
    ogUrl: typeof window !== 'undefined' ? window.location.href : undefined,
  });

  useEffect(() => {
    const existing = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    const prev = existing ? existing.content : null;
    let tag = existing;
    if (!tag) {
      tag = document.createElement('meta');
      tag.name = 'robots';
      document.head.appendChild(tag);
    }
    tag.content = 'noindex, nofollow';
    return () => {
      if (!tag) return;
      if (prev === null) tag.remove();
      else tag.content = prev;
    };
  }, []);

  if (cream) {
    // The night sheet and its body:has(.not-found-editorial--app) tokens stay out of the cream page.
    return (
      <>
        <Header language={language} t={t} onLanguageChange={changeLanguage} />
        <main className="ec-root info-notfound" data-testid="not-found-editorial" role="main" aria-labelledby="not-found-title">
          <PageHead language={language} photo={HEAD_PHOTO}>
            <p className="ph-eyebrow">{copy.eyebrow}</p>
            <div className="info-notfound__figure" aria-hidden="true">404</div>
            <h1 className="ph-title" id="not-found-title">{copy.title}</h1>
            <p className="ph-lead">{copy.subtitle}</p>
            <nav className="ph-actions" aria-label={copy.recoveryLabel}>
              <Link className="ph-btn" data-recovery-link to="/">{copy.home}</Link>
              <Link className="ph-btn" data-recovery-link to="/tours">{copy.tours}</Link>
              <Link className="ph-btn" data-recovery-link to="/charter">{copy.charter}</Link>
            </nav>
          </PageHead>
        </main>
        <Footer t={t} />
      </>
    );
  }

  return (
    <>
      <style>{NOT_FOUND_EDITORIAL_CSS}</style>
      <Header language={language} t={t} onLanguageChange={changeLanguage} />
      <main
        className="not-found-editorial not-found-editorial--app ec-root ec-night"
        data-testid="not-found-editorial"
        role="main"
        aria-labelledby="not-found-title"
      >
        <section className="not-found-editorial__document">
          <div className="not-found-editorial__index">
            <p className="not-found-editorial__eyebrow">{copy.eyebrow}</p>
            <div className="not-found-editorial__figure" aria-hidden="true">404</div>
          </div>
          <div className="not-found-editorial__content">
            <h1 className="not-found-editorial__title" id="not-found-title">{copy.title}</h1>
            <p className="not-found-editorial__body">{copy.subtitle}</p>
            <nav className="not-found-editorial__actions" aria-label={copy.recoveryLabel}>
              <Link
                className="not-found-editorial__action not-found-editorial__action--primary"
                data-recovery-link
                to="/"
              >
                {copy.home}
              </Link>
              <Link className="not-found-editorial__action" data-recovery-link to="/tours">
                {copy.tours}
              </Link>
              <Link className="not-found-editorial__action" data-recovery-link to="/charter">
                {copy.charter}
              </Link>
            </nav>
          </div>
        </section>
      </main>
      <Footer t={t} />
    </>
  );
}
