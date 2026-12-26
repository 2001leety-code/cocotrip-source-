import '@/styles/home-dope.css';
import '@/styles/home-dope-static.css';
import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import type { Language } from '@/i18n';
import { WHATSAPP_SUPPORT_START, WHATSAPP_SUPPORT_STOP, whatsappSupportPage } from '@/lib/whatsappSupportCopy';
import { customerThemeClass } from '@/lib/customerNight';
import { PageHead, type HeadPhoto } from '@/components/page-head/PageHead';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-info.css';

/** Cream head: Ganghwa Island, same file and crop as the plan head (sources: public/page-heads/ASSET-SOURCES.md). */
const HEAD_PHOTO: HeadPhoto = {
  src: '/page-heads/ganghwa-1280.webp',
  srcSet: [480, 828, 1280, 1920, 2560].map((w) => `/page-heads/ganghwa-${w}.webp ${w}w`).join(', '),
  width: 2560,
  height: 1707,
  focus390: '50% 50%',
  focus1280: '50% 45%',
  kogl: true,
};

/** The number already inside the link, shown as "+82 10-1234-5678". */
function shownNumber(url: string) {
  const digits = new URL(url).pathname.slice(1);
  return `+${digits.slice(0, 2)} ${digits.slice(2, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
}

const LANGUAGE_LABELS: { code: Language; label: string }[] = [
  { code: 'ko', label: '한국어' }, { code: 'en', label: 'English' }, { code: 'ja', label: '日本語' }, { code: 'zh', label: '中文' },
];

// 2026-10-11: Home 어휘(하늘 히어로 + 패스 카드 1장). 동의 전 링크 비활성·언어 변경 시 동의 해제는 그대로.
export default function WhatsAppSupportPage() {
  const { language, languages, changeLanguage } = useLanguage();
  // Fixed while the page is open: the words a guest agrees to and the number behind the button never change under the finger.
  const [openedAt] = useState(() => new Date());
  const { copy, url: supportUrl } = whatsappSupportPage(language, openedAt);
  const consentId = useId();
  const [consentedLanguage, setConsentedLanguage] = useState<Language | null>(null);
  const consented = consentedLanguage === language;
  const [, serifWord = '', rest = copy.title] = copy.title.match(/^(WhatsApp)\s*(.*)$/) || [];
  usePageMeta({ title: copy.title, description: copy.description });
  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';

  if (cream) {
    return <main className="ec-root info-wa min-h-screen" lang={language}>
      {/* No site header on this page: its own bar, with the language picker, stays visible. */}
      <div className="ec-container info-wa__bar">
        <Link to="/" className="info-wa__back">{copy.back}</Link>
        <label className="info-wa__lang">
          {copy.language}
          <select value={language} onChange={event => { setConsentedLanguage(null); changeLanguage(event.target.value as Language); }}>
            {LANGUAGE_LABELS.filter(({ code }) => languages.includes(code)).map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
          </select>
        </label>
      </div>
      <PageHead language={language} photo={HEAD_PHOTO} overlay={false}>
        <p className="ph-eyebrow">{copy.duration}</p>
        <h1 className="ph-title">{copy.title}</h1>
        <p className="ph-lead">{copy.description}</p>
      </PageHead>

      <div className="ec-container"><div className="info-card info-card--narrow">
        <p className="info-card__title">
          <MessageCircle className="h-4 w-4 shrink-0" aria-hidden />
          {copy.linksTitle}
        </p>
        <div className="info-wa__text">
          <p>{copy.scope}</p>
          <p className="info-wa__strong">{copy.history}</p>
          <p>{copy.privacyBoundary}</p>
          <details className="info-wa__more">
            <summary>{copy.more}</summary>
            <p>{copy.transport}</p>
          </details>
          <div className="info-wa__stop">
            <h2>{copy.stopTitle}</h2>
            <p>{copy.stop}</p>
            <code>{WHATSAPP_SUPPORT_STOP}</code>
          </div>
          <p>{copy.instruction}</p>
          <code className="info-wa__start">{WHATSAPP_SUPPORT_START}</code>
        </div>
        <div>
          <p className="info-card__label">WhatsApp</p>
          <p className="info-card__value ec-figure">{shownNumber(supportUrl)}</p>
        </div>
        <div className="info-wa__consent">
          <label htmlFor={consentId} className="info-wa__check">
            <input id={consentId} type="checkbox" checked={consented} onChange={event => setConsentedLanguage(event.target.checked ? language : null)} />
            <span>{copy.consent}</span>
          </label>
          <a role="link" href={consented ? supportUrl : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!consented} tabIndex={consented ? 0 : -1}
            onClick={event => { if (!consented) event.preventDefault(); }}
            className={`info-btn ${consented ? 'info-btn--primary' : 'info-btn--off'}`}>
            {copy.open}
          </a>
          {!consented && <p className="info-card__note">{copy.unchecked}</p>}
          <p className="info-card__note">{copy.manual}</p>
        </div>
      </div></div>
    </main>;
  }

  return <main className="ec-root home-dope home-dope--static min-h-screen pb-28">
    <section className="home-dope-hero" lang={language}>
      {/* Poster-only sky (no video, no toggle): this page is a consent step, not a showcase. */}
      <div className="home-dope-sky" aria-hidden="true" />
      <div className="home-dope-hero__inner">
        <div className="home-dope-hero__copy">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <Link to="/" className="home-dope-textlink">{copy.back}</Link>
            <label className="flex min-h-[44px] items-center gap-2 text-xs text-white/80">
              {copy.language}
              <select value={language} onChange={event => { setConsentedLanguage(null); changeLanguage(event.target.value as Language); }} className="min-h-[44px] rounded-xl border border-white/30 bg-bg-card px-2 text-sm text-white">
                {LANGUAGE_LABELS.filter(({ code }) => languages.includes(code)).map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
              </select>
            </label>
          </div>
          <p className="ec-eyebrow home-dope-eyebrow">{copy.duration}</p>
          <h1 className="home-dope-h1" aria-label={copy.title}>
            {serifWord && <span aria-hidden="true" className="home-dope-h1__line"><span className="is-serif">{serifWord}</span></span>}
            <span aria-hidden="true" className="home-dope-h1__line"><span className="is-sans">{rest}</span></span>
          </h1>
          <p className="home-dope-lede">{copy.description}</p>
        </div>

        <div className="home-dope-pass-wrap">
          <div className="home-dope-pass" data-collapsed="false">
            <div className="home-dope-pass__body">
              <div className="home-dope-pass__head">
                <p className="home-dope-pass__title">
                  <MessageCircle className="h-4 w-4 shrink-0" aria-hidden />
                  {copy.linksTitle}
                </p>
              </div>

              <div className="home-dope-pass__cycle">
                <div className="text-sm leading-7">
                  <p className="m-0">{copy.scope}</p>
                  <p className="m-0 font-semibold">{copy.history}</p>
                  <p className="m-0">{copy.privacyBoundary}</p>
                  <details className="rounded-xl border border-white/20">
                    <summary className="min-h-[44px] cursor-pointer rounded-xl px-3 py-3 text-xs font-semibold">{copy.more}</summary>
                    <p className="m-0 px-3 pb-3 text-xs leading-6 text-white/80">{copy.transport}</p>
                  </details>
                  <div className="rounded-xl border border-white/20 p-4">
                    <h2 className="text-sm font-semibold">{copy.stopTitle}</h2>
                    <p className="m-0 mt-2 leading-6 text-white/80">{copy.stop}</p>
                    <code className="mt-2 block break-words font-semibold text-ec-brand">{WHATSAPP_SUPPORT_STOP}</code>
                  </div>
                  <p className="m-0">{copy.instruction}</p>
                  <code className="block break-words text-xs text-white/80">{WHATSAPP_SUPPORT_START}</code>
                </div>
              </div>

              <div>
                <p className="home-dope-pass__label">WhatsApp</p>
                <p className="home-dope-pass__value ec-figure">{shownNumber(supportUrl)}</p>
              </div>

              <div className="home-dope-pass__cta">
                <label htmlFor={consentId} className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-white/30 p-3 text-sm leading-6">
                  <input id={consentId} type="checkbox" checked={consented} onChange={event => setConsentedLanguage(event.target.checked ? language : null)} className="mt-1 h-5 w-5 shrink-0 accent-violet-300" />
                  <span>{copy.consent}</span>
                </label>
                <a role="link" href={consented ? supportUrl : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!consented} tabIndex={consented ? 0 : -1}
                  onClick={event => { if (!consented) event.preventDefault(); }}
                  className={`home-dope-btn min-h-[48px] w-full ${consented ? 'home-dope-btn--primary' : 'home-dope-btn--ghost cursor-not-allowed opacity-60'}`}>
                  {copy.open}
                </a>
                {!consented && <p className="m-0 text-xs leading-5 text-white/80">{copy.unchecked}</p>}
                <p className="m-0 text-xs leading-6 text-white/80">{copy.manual}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>;
}
