// 올인원 패스 (/tours/all-in-one-pass, 2026-12-23) — 처음에 짜여진 코스와 자유 코스 중 하나를 고른다.
//   짜여진 코스: 값을 보여 주고 WhatsApp 문의로 보낸다. 온라인 결제는 열지 않는다.
//   자유 코스: 새 계산식 없이 여러 날 차터(/charter)로 보낸다. 주소를 직접 넣어야 들르는 곳이 값에 들어가서 출발·도착은 미리 채우지 않는다.
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Check, ExternalLink, Minus, Plus } from 'lucide-react';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { AffiliateCard } from '@/components/AffiliateCard';
import { PageHead, type HeadPhoto } from '@/components/page-head/PageHead';
import { buildHotelListLink, isAffiliateConfigured } from '@/config/affiliateLinks';
import { FREE_HOTEL_CITIES, PASS_CITIES, PASS_DAYS, PASS_MAX_BAGS, PASS_MAX_GUESTS, PASS_NIGHTS, PASS_PATH, PASS_PRICING, passQuote, type PassCity } from '@/data/allInOnePass';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import { trackAffiliateClick } from '@/lib/affiliateTracking';
import { customerThemeClass } from '@/lib/customerNight';
import { readPassGroup, savePassGroup, type PassGroup } from '@/lib/passGroup';
import { SITE_ORIGIN } from '@/lib/seoRoutes';
import type { Language } from '@/i18n';
import { passCopy, type PassCopy } from './allInOnePassCopy';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/all-in-one-pass.css';
import { WHATSAPP_URL } from '@/lib/contact';

/** 우리 차(public/page-heads/ASSET-SOURCES.md). 코스 사진은 직접 찍은 것이 생기면 넣는다. */
const HEAD_PHOTO: HeadPhoto = {
  src: '/page-heads/staria-1050.webp',
  srcSet: '/page-heads/staria-640.webp 640w, /page-heads/staria-960.webp 960w, /page-heads/staria-1050.webp 1050w',
  width: 1050,
  height: 532,
  focus390: '50% 40%',
  focus1280: '50% 25%',
  kogl: false,
};

/** 6명이 스타리아로 갈 때. 이 화면에서 "한 사람 790달러"라고 말하는 기준이다. */
const EXAMPLE = passQuote(PASS_PRICING.exampleGuests, PASS_PRICING.vanSuitcases);
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, String(value)), text);
const usd = (amount: number) => `$${amount.toLocaleString('en-US')}`;
const whatsapp = (text: string) => `${WHATSAPP_URL}?text=${encodeURIComponent(text)}`;

function Stepper({ id, label, value, min, max, onChange, copy }: {
  id: string; label: string; value: number; min: number; max: number; onChange: (next: number) => void; copy: PassCopy;
}) {
  return (
    <div className="pass-stepper" role="group" aria-labelledby={id}>
      <span id={id}>{label}</span>
      <button type="button" aria-label={`${label}: ${copy.less}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus aria-hidden /></button>
      <output data-testid={id}>{value}</output>
      <button type="button" aria-label={`${label}: ${copy.more}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus aria-hidden /></button>
    </div>
  );
}

function Lists({ copy, included, separate }: { copy: PassCopy; included: string[]; separate: string[] }) {
  return (
    <section className="pass-lists">
      <div><h2>{copy.includedTitle}</h2><ul>{included.map((x) => <li key={x}><Check aria-hidden />{x}</li>)}</ul></div>
      <div><h2>{copy.separateTitle}</h2><ul>{separate.map((x) => <li key={x}><Minus aria-hidden />{x}</li>)}</ul></div>
    </section>
  );
}

function PlannedCourse({ copy, language, group, onGroup }: { copy: PassCopy; language: Language; group: PassGroup; onGroup: (next: PassGroup) => void }) {
  const { guests, bags } = group;
  const q = passQuote(guests, bags);
  return (
    <>
      <section className="pass-price" data-testid="pass-price">
        <h2>{copy.priceTitle}</h2>
        <Stepper id="pass-guests" label={copy.guests} value={guests} min={1} max={PASS_MAX_GUESTS} onChange={(next) => onGroup({ ...group, guests: next })} copy={copy} />
        <Stepper id="pass-suitcases" label={copy.suitcases} value={bags} min={0} max={PASS_MAX_BAGS} onChange={(next) => onGroup({ ...group, bags: next })} copy={copy} />
        <dl aria-live="polite">
          <div><dt>{copy.car}<small data-testid="pass-vehicle">{q.vehicle === 'solati' ? copy.solati : copy.van}</small></dt><dd>{usd(q.carUsd)}</dd></div>
          <div><dt>{copy.guide}</dt><dd>{usd(q.guideUsd)}</dd></div>
          <div><dt>{copy.tickets}</dt><dd>{usd(q.ticketsUsd)}</dd></div>
          <div className="pass-price__total">
            <dt>{copy.total}<small>{copy.whole}</small></dt>
            <dd><span data-testid="pass-total">{usd(q.totalUsd)}</span><small>{fill(copy.perGuest, { n: q.perGuestUsd.toLocaleString('en-US') })}</small></dd>
          </div>
        </dl>
        <p className="pass-small" data-testid="pass-example">{fill(copy.exampleNote, { n: EXAMPLE.perGuestUsd.toLocaleString('en-US'), g: PASS_PRICING.exampleGuests })}</p>
        <p className="pass-small">{copy.seatNote}</p>
        <a className="ec-btn ec-btn-primary" data-testid="pass-ask" target="_blank" rel="noopener noreferrer"
          href={whatsapp(fill(copy.waPlanned, { guests, bags, total: q.totalUsd.toLocaleString('en-US') }))}>{copy.ask}</a>
        <p className="pass-small">{copy.askNote}</p>
        <p className="pass-small">{fill(copy.biggerNote, { guests: PASS_MAX_GUESTS, bags: PASS_MAX_BAGS })}{' '}
          <a className="pass-bigger" data-testid="pass-bigger" target="_blank" rel="noopener noreferrer" href={whatsapp(copy.waBigger)}>{copy.biggerAsk}</a>
        </p>
      </section>

      <section className="pass-days">
        <h2>{copy.daysTitle}</h2>
        {PASS_DAYS.map((day, i) => (
          <details key={i} open={i === 0} data-testid="pass-day">
            <summary><span>{fill(copy.day, { n: i + 1 })}</span><strong>{day.city[language]}</strong></summary>
            <ol>
              {day.stops.map((stop) => (
                <li key={stop.time}>
                  <time>{stop.time}</time>
                  <div>
                    <p>{stop.name[language]}</p>
                    <p className="pass-small">
                      {[stop.stay && fill(copy.minutes, { n: stop.stay }), stop.ticketKrw && copy.ticketIn, stop.meal && copy.mealOwn, stop.note?.[language]].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </details>
        ))}
        <p className="pass-small">{copy.orderNote}</p>
      </section>

      <Lists copy={copy} included={copy.included} separate={copy.separate} />
    </>
  );
}

function FreeCourse({ copy }: { copy: PassCopy }) {
  return (
    <>
      <section className="pass-price">
        <h2>{copy.freeTitle}</h2>
        <ol className="pass-steps">{copy.freeSteps.map((step) => <li key={step}>{step}</li>)}</ol>
        <Link className="ec-btn ec-btn-primary" to="/charter?service=multi_day" data-testid="pass-build">{copy.freeCta}</Link>
        <a className="ec-btn ec-btn-secondary" href={whatsapp(copy.waGuide)} target="_blank" rel="noopener noreferrer" data-testid="pass-guide">{copy.guideAsk}</a>
        <p className="pass-small">{copy.guideSeat}</p>
      </section>
      <Lists copy={copy} included={copy.freeIncluded} separate={copy.freeSeparate} />
    </>
  );
}

function Hotels({ copy, language, free }: { copy: PassCopy; language: Language; free: boolean }) {
  // 새 제휴 자리는 운영자의 제휴 번호가 설정돼 있을 때만 링크를 건다(affiliateLinks.ts 규칙).
  const linked = isAffiliateConfigured();
  const payload = (city: PassCity) => ({ product: 'hotel' as const, placement: 'all_in_one_pass', language, city, linkKey: city });
  const cities: ReadonlyArray<{ city: PassCity; nights?: number }> = free ? FREE_HOTEL_CITIES.map((city) => ({ city })) : PASS_NIGHTS;
  return (
    <section className="pass-hotels">
      <h2>{copy.hotelTitle} <span className="pass-badge">{copy.hotelBadge}</span></h2>
      <p>{free ? copy.freeHotelBody : copy.hotelBody}</p>
      <ul>
        {cities.map(({ city, nights }) => {
          const name = PASS_CITIES[city][language];
          const words: ReactNode = <><strong>{name}</strong>{nights !== undefined && <small>{nights ? fill(copy.nights, { n: nights }) : copy.extraNight}</small>}</>;
          return (
            <li key={city}>
              {linked ? (
                <AffiliateCard payload={payload(city)}>
                  <a href={buildHotelListLink(city)} target="_blank" rel="noopener noreferrer sponsored" onClick={() => trackAffiliateClick(payload(city))}>
                    <span>{words}</span><span className="pass-hotels__go">{fill(copy.hotelLink, { city: name })}<ExternalLink aria-hidden /></span>
                  </a>
                </AffiliateCard>
              ) : <p>{words}</p>}
            </li>
          );
        })}
      </ul>
      {linked && <p className="pass-small">{copy.ad}</p>}
    </section>
  );
}

export default function AllInOnePassPage() {
  const { language, t, changeLanguage } = useLanguage();
  const copy = passCopy[language];
  const [params, setParams] = useSearchParams();
  // 코스를 바꾸거나 차터 화면에 다녀와도 넣은 인원과 캐리어가 남아야 값이 작게 돌아가지 않는다.
  const [group, setGroup] = useState<PassGroup>(readPassGroup);
  const changeGroup = (next: PassGroup) => { savePassGroup(next); setGroup(next); };
  const free = params.get('course') === 'free';
  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';
  usePageMeta({ title: `${copy.title} (${copy.hotelBadge})`, description: copy.lead, ogUrl: `${SITE_ORIGIN}${PASS_PATH}` });
  const choices = [
    { value: false, title: copy.planned, line: copy.plannedLine },
    { value: true, title: copy.free, line: copy.freeLine },
  ];

  return (
    <div className="ec-root pass-page min-h-screen" data-testid="all-in-one-pass">
      <Header language={language} t={t} onLanguageChange={changeLanguage} />
      <main lang={language}>
        <PageHead language={language} photo={cream ? HEAD_PHOTO : undefined}>
          <p className="ph-eyebrow">{copy.eyebrow}</p>
          <h1 className="ph-title pass-title">{copy.title} <span className="pass-badge">{copy.hotelBadge}</span></h1>
          <p className="ph-lead">{free ? copy.freeLead : copy.lead}</p>
        </PageHead>
        <div className="ec-container pass-body">
          <fieldset className="pass-choice">
            <legend>{copy.chooseTitle}</legend>
            {choices.map((choice) => (
              <label key={choice.title} data-on={free === choice.value || undefined}>
                <input type="radio" name="course" checked={free === choice.value}
                  onChange={() => setParams(choice.value ? { course: 'free' } : {}, { replace: true })} />
                <span><strong>{choice.title}</strong><span>{choice.line}</span></span>
              </label>
            ))}
          </fieldset>
          {free ? <FreeCourse copy={copy} /> : <PlannedCourse copy={copy} language={language} group={group} onGroup={changeGroup} />}
          <Hotels copy={copy} language={language} free={free} />
        </div>
      </main>
      <Footer t={t} />
    </div>
  );
}
