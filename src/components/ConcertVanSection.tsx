/**
 * Concert Private Van, sold at one place only: /charter#concert-van (2026-12-20).
 * The guest finds the show, picks day and ride, gives hotel and phone, sees the price of the whole van and pays.
 *
 * Prices, closed days, pickup times, hotel and phone checks and the rules all come from src/data/concertVan.ts, the same
 * functions the order API uses, so this screen never offers what the server would refuse. Words: t.concertVan.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { getUpcomingConcerts, type KpopConcert } from '@/data/kpopConcerts';
import {
  CONCERT_VAN_MAX_PASSENGERS, concertVanArea, concertVanBoarding, concertVanFacts, concertVanPickupTimes, concertVanPrice,
  isConcertVanClosed, isConcertVanHotel, isConcertVanPhone, type ConcertVanOption,
} from '@/data/concertVan';
import { useLanguage } from '@/hooks/useLanguage';
import { revealStepTop } from '@/lib/motion';
import { AddressAutocomplete, type AddressResult } from '@/components/charter/AddressAutocomplete';
import { isOldConcertLink } from '@/components/charter/charterQueryPrefill';
import { PayConsentNote } from '@/components/booking/PayConsentNote';
import type { ConcertVanPayState } from '@/components/PayPalBookingButton';
import type { Language } from '@/i18n';
import '@/styles/concert-van.css';
import { WHATSAPP_URL } from '@/lib/contact';

const PayPalBookingButton = lazy(() => import('@/components/PayPalBookingButton').then(({ PayPalBookingButton }) => ({ default: PayPalBookingButton })));

const RETURN: ConcertVanOption = 'concert_van_return';
const ROUNDTRIP: ConcertVanOption = 'concert_van_roundtrip';
const FIRST_ROWS = 6;
const LOCALES: Record<Language, string> = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN' };

const fill = (sentence: string, value: string | number) => sentence.replace(/\{\w+\}/, String(value));
const usd = (amount: number) => `$${amount.toLocaleString('en-US')}`;
const krw = (amount: number) => `₩${amount.toLocaleString('ko-KR')}`;

/** Show dates are Korean calendar days, not moments: format them without moving them to the guest's time zone. */
const calendarDay = (date: string) => new Date(`${date}T00:00:00Z`);
const dateFormat = (language: Language, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(LOCALES[language], { timeZone: 'UTC', ...options });

/** Days in a row become one range ("Jan 14, Jan 16 – 17"); more than two separate parts become first – last. The year stays out: the list is a few months long. */
function showDays(dates: string[], language: Language): { text: string; scattered: boolean } {
  const format = dateFormat(language, { month: 'short', day: 'numeric' });
  const name = (date: string) => format.format(calendarDay(date));
  const parts: string[][] = [];
  for (const date of dates) {
    const part = parts[parts.length - 1];
    if (part && calendarDay(date).getTime() - calendarDay(part[part.length - 1]).getTime() === 86_400_000) part.push(date);
    else parts.push([date]);
  }
  const span = (part: string[]) => {
    const first = part[0];
    const last = part[part.length - 1];
    if (first === last) return name(first);
    // Japanese and Chinese ranges come out as "01/01～01/02", unlike every other date here: only English gets the short "Jan 1 – 2".
    return first.slice(0, 4) === last.slice(0, 4) && language === 'en' ? format.formatRange(calendarDay(first), calendarDay(last)) : `${name(first)} – ${name(last)}`;
  };
  return parts.length > 2 ? { text: span(dates), scattered: true } : { text: parts.map(span).join(', '), scattered: false };
}

/** Days still on sale. The return ride closes last (24 hours before the show), so it decides. */
function openDays(show: KpopConcert, now: Date): string[] {
  if (show.shuttleAvailable !== true || !concertVanPrice(show.venueKey, RETURN)) return [];
  return show.dates.filter((date) => !!show.startTimes[date] && !isConcertVanClosed(date, show.startTimes[date], now));
}

export function ConcertVanSection({ userEmail }: { userEmail: string }) {
  const { language, t } = useLanguage();
  const c = t.concertVan;
  const board = concertVanBoarding(language);

  // The clock stands still only while an order is being made, charged or checked: the form is locked and the list is away then, and what
  // the guest is paying for must not close under it. An order that is merely open closes with its show: the server would not charge it any more.
  const [pay, setPay] = useState<ConcertVanPayState>({ open: false, locked: false, krw: 0, usd: 0 });
  const [now, setNow] = useState(() => new Date());
  const [browsing, setBrowsing] = useState(true);
  const payOpen = useRef(false);
  const swapped = useRef(false);
  const onPay = useCallback((state: ConcertVanPayState) => {
    setPay(state);
    // The PayPal window of this form has ended (its show closed, cancelled, failed): what became of it stands in the form, so leave the list.
    if (payOpen.current && !state.open) { setBrowsing(false); swapped.current = true; }
    payOpen.current = state.open;
    if (!state.locked) setNow(new Date()); // the clock runs again: what closed meanwhile goes now, not up to a minute later
  }, []);
  useEffect(() => {
    if (pay.locked) return;
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [pay.locked]);

  const shows = useMemo(() => getUpcomingConcerts(), []);
  const [pickedMonth, setMonth] = useState('');
  const [allRows, setAllRows] = useState(false);
  const [showId, setShowId] = useState('');
  const [date, setDate] = useState('');
  const [option, setOption] = useState<ConcertVanOption | ''>('');
  const [pickup, setPickup] = useState('');
  const [people, setPeople] = useState(2);
  const [hotel, setHotel] = useState<AddressResult | null>(null);
  const [phone, setPhone] = useState('');
  const [phoneLeft, setPhoneLeft] = useState(false);
  // Another member on this device, or signed out: the last member's hotel and phone leave the form (the hotel box is remade, so
  // half-typed text goes too). A guest who signs in keeps what they typed — same person. Any pending order and its re-check stay.
  const [formRound, setFormRound] = useState(0);
  const lastMember = useRef(userEmail);
  useEffect(() => {
    if (lastMember.current && lastMember.current !== userEmail) { setHotel(null); setPhone(''); setPhoneLeft(false); setFormRound((n) => n + 1); }
    lastMember.current = userEmail;
  }, [userEmail]);

  // Arriving from a link to this section. The wizard above loads in parts and pushes the section down,
  // so stay on it until the guest does something, or three seconds pass.
  const root = useRef<HTMLElement>(null);
  const { hash, search, key } = useLocation();
  const wanted = hash === '#concert-van' || isOldConcertLink(new URLSearchParams(search));
  useEffect(() => {
    const section = root.current;
    if (!wanted || !section || typeof ResizeObserver !== 'function') return;
    const align = () => section.scrollIntoView({ block: 'start', behavior: 'instant' });
    align();
    const layout = new ResizeObserver(align);
    layout.observe(document.body);
    const stop = () => layout.disconnect();
    const timer = setTimeout(stop, 3000);
    const signs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    signs.forEach((sign) => window.addEventListener(sign, stop, { once: true, passive: true }));
    return () => {
      clearTimeout(timer);
      stop();
      signs.forEach((sign) => window.removeEventListener(sign, stop));
    };
  }, [wanted, key]);

  // On phones the quote wizard above keeps its own "1 / 6 · Next" bar on the screen. While a guest is here it would look like
  // the next step of this form, so it goes away (concert-van.css) as long as this section is in the middle of the screen.
  useEffect(() => {
    const section = root.current;
    if (!section || typeof IntersectionObserver !== 'function') return;
    const inView = new IntersectionObserver(([entry]) => document.body.toggleAttribute('data-concert-van', entry.isIntersecting), { rootMargin: '-50% 0px -50% 0px' });
    inView.observe(section);
    return () => {
      inView.disconnect();
      document.body.removeAttribute('data-concert-van');
    };
  }, []);

  // A payment that is being settled speaks inside the form: never leave it behind the list.
  if (pay.locked && browsing) setBrowsing(false);

  // List and form replace each other: take the focus, and the page, to the top of what is new.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!swapped.current) return;
    swapped.current = false;
    if (document.activeElement?.closest('.customer-paypal-recovery')) return; // a payment notice that just appeared in the form goes first
    body.current?.querySelector<HTMLElement>(browsing ? '[data-cv-list]' : '[data-cv-show]')?.focus({ preventScroll: true });
    revealStepTop(body.current);
  }, [browsing, showId]);

  const rows = shows.map((show) => ({ show, open: openDays(show, now) }));
  const months = [...new Set(rows.flatMap(({ show, open }) => (open.length ? open : show.dates).map((d) => d.slice(0, 7))))].sort();
  const month = months.includes(pickedMonth) ? pickedMonth : ''; // the last show of that month may have closed on the open page
  const monthRows = rows.filter(({ show, open }) => !month || (open.length ? open : show.dates).some((d) => d.startsWith(month)));
  const visibleRows = allRows ? monthRows : monthRows.slice(0, FIRST_ROWS);
  const openAbove = visibleRows.filter(({ open }) => open.length > 0).length;
  const monthFormat = dateFormat(language, { month: 'short', year: 'numeric' });

  const selected = rows.find(({ show }) => show.id === showId);
  const show = selected?.show;
  const showTime = show && date ? show.startTimes[date] : '';
  const dayOpen = !!selected && selected.open.includes(date);
  const times = show && dayOpen ? concertVanPickupTimes(show.venueKey, date, showTime, now) : [];
  const roundtripClosed = dayOpen && times.length === 0;
  const ride = option === ROUNDTRIP && roundtripClosed ? '' : option;
  const roundtrip = ride === ROUNDTRIP;
  const pickupTime = roundtrip && times.includes(pickup) ? pickup : '';
  const wantsRoundtrip = option === ROUNDTRIP; // what the guest chose: a pickup that closes only switches the button off, so the reason beside it stays
  // From the first chosen ride on the button stays mounted (a round trip that closes only switches it off): it may hold an open order.
  const price = show && option ? concertVanPrice(show.venueKey, option) : null;
  const total = price && pay.krw > 0 && pay.krw < price.krw ? pay : price; // with a coupon: what PayPal will really take
  // The driver reads Korean: the order carries the Korean name and address, the screen shows the guest's own.
  const hotelName = hotel ? hotel.originalName || hotel.name : '';
  const hotelAddress = hotel ? hotel.originalAddress || hotel.address : '';
  const hotelOk = !!hotel && isConcertVanHotel(hotelName, hotelAddress);
  const phoneNumber = isConcertVanPhone(phone) ? phone.trim() : '';
  const venueOf = (s: KpopConcert) => (language === 'ko' ? s.venueKo : s.venue);
  const areaOf = (s: KpopConcert) => (c.areas as Record<string, string>)[concertVanArea(s.venueKey)] || (language === 'ko' ? s.locationKo : s.location);
  const missing = [
    !dayOpen && c.day, !ride && c.ride, !hotelOk && c.hotel, roundtrip && !pickupTime && c.pickup, !phoneNumber && c.phone,
  ].filter((name): name is string => typeof name === 'string');

  // Another show or day never keeps an old day or pickup time. The price follows the show and the ride by itself.
  function chooseShow(id: string, open: string[]) {
    // A day of another month than the one just filtered would stay chosen unseen.
    if (id !== showId || !date.startsWith(month)) {
      setShowId(id);
      setDate(open.length === 1 ? open[0] : '');
      setPickup('');
    }
    setBrowsing(false);
    swapped.current = true;
  }
  function chooseDay(next: string) {
    if (next !== date) setPickup('');
    setDate(next);
  }

  const whatsapp = (
    <a className="cv-link" href={`${WHATSAPP_URL}?text=${encodeURIComponent(c.whatsappText)}`} target="_blank" rel="noopener noreferrer">{c.whatsapp}</a>
  );

  return (
    <section ref={root} id="concert-van" className="concert-van" aria-labelledby="concert-van-title">
      <header className="cv-head">
        <h2 id="concert-van-title" className="cv-title">{c.title}</h2>
        <p className="cv-lead">{c.lead}</p>
        <p className="cv-note">{c.noTickets}</p>
      </header>

      <div ref={body} className="cv-body">
        {(browsing || !show) && (
          <div className="cv-browse">
            <h3 data-cv-list tabIndex={-1} className="cv-label">{c.find}</h3>
            {rows.length === 0 ? <p className="cv-text">{c.empty}</p> : (
              <>
                <div className="cv-months" role="group" aria-label={c.find}>
                  {['', ...months].map((m) => (
                    <button key={m || 'all'} type="button" className="cv-chip" aria-pressed={month === m} onClick={() => { setMonth(m); setAllRows(false); }}>
                      {m ? monthFormat.format(calendarDay(`${m}-01`)) : c.allMonths}
                    </button>
                  ))}
                </div>
                <ul className="cv-list">
                  {visibleRows.map(({ show: s, open }) => {
                    const days = showDays(s.dates, language);
                    const from = concertVanPrice(s.venueKey, RETURN);
                    return (
                      <li key={s.id}>
                        <button type="button" className="cv-row" disabled={open.length === 0} aria-current={s.id === showId || undefined} onClick={() => chooseShow(s.id, open)}>
                          <span className="cv-row-name">{s.artist}</span>
                          <span className="cv-row-tour">{s.tourName}</span>
                          <span className="cv-row-venue">{venueOf(s)}</span>
                          <span className="cv-row-area">{areaOf(s)}</span>
                          <span className="cv-row-days">{days.text}{days.scattered && <small>{fill(c.shows, s.dates.length)}</small>}</span>
                          <span className="cv-row-price">{open.length && from ? fill(c.fromPrice, usd(from.usd)) : c.closed}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {visibleRows.length < monthRows.length && (
                  <button type="button" className="cv-more" onClick={() => {
                    setAllRows(true);
                    requestAnimationFrame(() => { // this button is gone by then
                      const firstNew = body.current?.querySelectorAll<HTMLElement>('.cv-row:enabled')[openAbove];
                      if (firstNew) firstNew.focus(); else body.current?.querySelector<HTMLElement>('[data-cv-list]')?.focus({ preventScroll: true });
                    });
                  }}>{fill(c.showAll, monthRows.length)}</button>
                )}
              </>
            )}
          </div>
        )}

        {/* Hidden, not removed, while the guest looks at the list again: a payment that is being confirmed must still be able to answer. */}
        {show && selected && (
          <div className="cv-book" hidden={browsing}>
            <div className="cv-form" inert={pay.locked}>
              <div className="cv-show">
                <div>
                  <h3 data-cv-show tabIndex={-1} className="cv-show-name">{show.artist}</h3>
                  <p className="cv-text">{show.tourName}</p>
                  <p className="cv-text">{venueOf(show)} · {areaOf(show)}</p>
                </div>
                <button type="button" className="cv-link" onClick={() => { setBrowsing(true); swapped.current = true; }}>{c.change}</button>
              </div>

              <fieldset className="cv-step">
                <legend className="cv-label">{c.day}</legend>
                <div className="cv-days">
                  {show.dates.map((d) => {
                    const open = selected.open.includes(d);
                    return (
                      <button key={d} type="button" className="cv-choice" aria-pressed={open && date === d} disabled={!open} onClick={() => chooseDay(d)}>
                        <span className="cv-choice-name">{dateFormat(language, { weekday: 'short', month: 'short', day: 'numeric' }).format(calendarDay(d))}</span>
                        <span className="cv-choice-note">{open ? fill(c.starts, show.startTimes[d]) : c.closed}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="cv-note">{c.korea}</p>
              </fieldset>

              <fieldset className="cv-step">
                <legend className="cv-label">{c.ride}</legend>
                <div className="cv-rides">
                  {([[RETURN, c.return, c.returnNote], [ROUNDTRIP, c.roundtrip, roundtripClosed ? c.roundtripClosed : c.roundtripNote]] as const).map(([code, name, note]) => {
                    const p = concertVanPrice(show.venueKey, code);
                    return p && (
                      <button key={code} type="button" className="cv-choice cv-ride" aria-pressed={ride === code} disabled={code === ROUNDTRIP && roundtripClosed} onClick={() => setOption(code)}>
                        <span className="cv-choice-name">{name}</span>
                        <span className="cv-choice-note">{note}</span>
                        <span className="cv-choice-price"><b>{usd(p.usd)}</b> {c.perVan} <small>{krw(p.krw)}</small></span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="cv-step cv-people">
                <div>
                  <p id="cv-people" className="cv-label">{c.people}</p>
                  <p className="cv-note">{c.peopleNote}</p>
                </div>
                <div className="cv-stepper" role="group" aria-labelledby="cv-people">
                  <button type="button" aria-label={c.fewer} disabled={people <= 1} onClick={() => setPeople(people - 1)}><Minus aria-hidden="true" /></button>
                  <output aria-live="polite">{people}</output>
                  <button type="button" aria-label={c.more} disabled={people >= CONCERT_VAN_MAX_PASSENGERS} onClick={() => setPeople(people + 1)}><Plus aria-hidden="true" /></button>
                </div>
              </div>

              <div className="cv-step cv-hotel" data-invalid={(hotel && !hotelOk) || undefined}>
                <AddressAutocomplete key={formRound} id="cv-hotel" label={c.hotel} placeholder={c.hotelPlaceholder} language={language} value={hotel || undefined} onChange={setHotel} />
                {hotel && !hotelOk
                  ? <p className="cv-alert" role="alert">{c.errors.INVALID_HOTEL} {whatsapp}</p>
                  : <p className="cv-note">{roundtrip ? c.hotelRoundtripNote : c.hotelReturnNote}</p>}
              </div>

              {roundtrip && (
                <div className="cv-step">
                  <label htmlFor="cv-pickup" className="cv-label">{c.pickup}</label>
                  <div className="cv-select">
                  <select id="cv-pickup" className="cv-field" value={pickupTime} disabled={!dayOpen} onChange={(e) => setPickup(e.target.value)} aria-describedby="cv-pickup-note">
                    <option value="">{c.pickupChoose}</option>
                    {times.map((time) => <option key={time} value={time}>{time}</option>)}
                  </select>
                  <ChevronDown aria-hidden="true" />
                  </div>
                  <p id="cv-pickup-note" className="cv-note">{c.pickupNote}</p>
                </div>
              )}

              <div className="cv-step">
                <label htmlFor="cv-phone" className="cv-label">{c.phone}</label>
                <input id="cv-phone" className="cv-field" type="tel" inputMode="tel" autoComplete="tel" value={phone} aria-describedby="cv-phone-note"
                  aria-invalid={phoneLeft && phone !== '' && !phoneNumber} onChange={(e) => setPhone(e.target.value)} onBlur={() => setPhoneLeft(true)} />
                {phoneLeft && phone !== '' && !phoneNumber
                  ? <p id="cv-phone-note" className="cv-alert" role="alert">{c.errors.INVALID_PHONE}</p>
                  : <p id="cv-phone-note" className="cv-note">{c.phoneNote}</p>}
              </div>
            </div>

            <aside className="cv-summary">
              <ul className="cv-facts">
                <li>{show.artist}</li>
                {dayOpen && <li>{dateFormat(language, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }).format(calendarDay(date))} · {fill(c.starts, showTime)}</li>}
                {ride && <li>{roundtrip ? c.roundtrip : c.return}{pickupTime && ` · ${c.pickup} ${pickupTime}`}</li>}
              </ul>
              {price && total && ride && (
                <>
                  <p className="cv-total">
                    <span className="cv-label">{c.total}</span>
                    {total.usd < price.usd && <s>{usd(price.usd)} USD</s>}
                    <strong>{usd(total.usd)} USD</strong>
                    <span>{krw(total.krw)}</span>
                    {people > 1 && <small>{fill(c.perPerson, usd(Math.round(total.usd / people)))}</small>}
                  </p>
                  <p className="cv-text">{c.included}</p>
                </>
              )}
              {missing.length > 0 && <p className="cv-missing" role="status">{fill(c.missing, missing.join(' · '))}</p>}
              {price && option && (
                <div className="cv-pay">
                  <Suspense fallback={<p role="status" className="cv-note">{t.planner.loading}</p>}>
                    <PayPalBookingButton
                      productType={option}
                      passengers={people}
                      dateStart={date}
                      priceKRW={price.krw}
                      expectedUSD={price.usd}
                      disabled={missing.length > 0}
                      p={{ ...t.planner, vanErrors: c.errors, vanContact: c.whatsapp, vanCutoff: c.cutoff, vanBoard: board }}
                      lang={language}
                      pickupLocation={wantsRoundtrip ? hotel?.name || '' : venueOf(show)}
                      pickupTime={wantsRoundtrip ? pickup : ''}
                      userEmail={userEmail}
                      onVanState={onPay}
                      vanFacts={[
                        ...concertVanFacts({ artist: show.artist, title: show.tourName, venue: venueOf(show), showDate: date, showTime }, language),
                        [c.ride, wantsRoundtrip ? c.roundtrip : c.return], ...(wantsRoundtrip ? [[c.pickup, `${pickup} KST`] as [string, string]] : []),
                      ]}
                      concertVan={{ concertId: show.id, showDate: date, showTime, venueKey: show.venueKey, hotelName, hotelAddress, phone: phoneNumber, ...(wantsRoundtrip ? { pickupTime: pickup } : {}) }}
                    />
                  </Suspense>
                  <PayConsentNote className="cv-note" />
                  <p className="cv-note">{c.confirmation}</p>
                </div>
              )}
            </aside>

            <div className="cv-rules">
              <h3 className="cv-label">{c.rules}</h3>
              <ul>
                <li>{c.cutoff}</li>
                <li>{c.cancelled}</li>
                <li>{board}</li>
              </ul>
            </div>
          </div>
        )}
      </div>

      <p className="cv-ask">{c.ask} {whatsapp}</p>
    </section>
  );
}
