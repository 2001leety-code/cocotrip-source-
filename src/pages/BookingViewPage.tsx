/**
 * /booking/view — "내 예약 보기" (2026-12-29). PDF 바우처 대신 메일의 링크(`#t=<token>`)로 여는 보기 전용 화면.
 *
 * 기사님·일행·호텔에 보여 주는 화면이라 단추는 둘뿐이다: 이 화면 보내기, WhatsApp. 취소·변경은 없다(토큰도 그 길에서 안 통한다).
 * 토큰은 프래그먼트에서 읽고 주소창에서 바로 지운다(분석·Referer 에 남지 않게, /booking/manage 와 같음). 다만 여기는 새로 고침이나
 * 폰이 재운 탭에서도 다시 떠야 하므로 이 탭의 history.state 에 들고 있는다 — 기기 저장소에는 아무것도 적지 않는다.
 */
import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, Clock3, MapPin, MessageCircle, Send, X } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { WHATSAPP_URL } from '@/lib/contact';
import { useRefreshOnReturn } from '@/lib/bookingDeadline';
import type { Language } from '@/i18n';
import { BOOKING_VIEW_COPY } from './bookingViewCopy';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-booking-view.css';

type Words = { service: string; pickup?: string; dropoff?: string; extra?: [string, string][]; notes?: string[] };
type BookingView = {
  state: 'confirmed' | 'checking' | 'canceled';
  bookingRef: string;
  tourDate: string;
  tourEndDate?: string;
  closesOn: string;
  time?: string;
  guestName?: string;
  paxCount?: number;
  vehicle?: string;
  meetingPoint?: boolean;
  words: Record<Language, Words>;
};
type Phase = 'loading' | 'ready' | 'invalid' | 'closed' | 'error';

const STATE_KEY = 'bookingViewToken';
const LOCALE: Record<Language, string> = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' };

/** `#t=<token>` 를 읽어 이 탭의 history.state 로 옮기고 주소창에서 지운다. 해시가 없으면 전에 옮겨 둔 것. */
function takeToken(): string {
  const m = /(?:^#|&)t=([^&]+)/.exec(window.location.hash || '');
  const kept = (window.history.state || {}) as Record<string, unknown>;
  if (!m) return typeof kept[STATE_KEY] === 'string' ? (kept[STATE_KEY] as string) : '';
  let token = '';
  try { token = decodeURIComponent(m[1]); } catch { /* 깨진 주소 = 토큰 없음 */ }
  window.history.replaceState({ ...kept, [STATE_KEY]: token }, '', window.location.pathname);
  return token;
}

/** 'YYYY-MM-DD' → 손님 언어의 날짜(요일 포함). 마지막 날이 있으면 "첫날 – 마지막 날". 달력 날짜라 시간대로 밀지 않는다. */
function longDate(ymd: string, language: Language, last?: string): string {
  const day = new Intl.DateTimeFormat(LOCALE[language], { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' });
  const at = (s: string) => new Date(`${s}T00:00:00Z`);
  return last ? day.formatRange(at(ymd), at(last)) : day.format(at(ymd));
}

/** 이 화면을 본 시각(손님 폰의 시각). */
const clock = (at: Date, language: Language) =>
  new Intl.DateTimeFormat(LOCALE[language], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);

async function load(viewToken: string): Promise<{ phase: Phase; booking?: BookingView }> {
  try {
    const res = await fetch('/api/booking-view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({ viewToken }),
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json && json.ok && json.data) return { phase: 'ready', booking: json.data as BookingView };
    return { phase: res.status === 401 ? 'invalid' : res.status === 410 ? 'closed' : 'error' };
  } catch {
    return { phase: 'error' };
  }
}

export default function BookingViewPage() {
  const { language, t, changeLanguage } = useLanguage();
  const copy = BOOKING_VIEW_COPY[language];
  // 객체에 담는다: 같은 링크를 다시 열어도 새 값이라 아래 effect 가 다시 읽는다(글자만 두면 '불러오는 중'에서 멈춘다).
  const [opened, setOpened] = useState(() => ({ token: takeToken() }));
  const { token } = opened;
  const [phase, setPhase] = useState<Phase>(() => (token ? 'loading' : 'invalid'));
  const [booking, setBooking] = useState<BookingView | null>(null);
  const [notice, setNotice] = useState('');
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [stale, setStale] = useState(false); // 다시 읽지 못함 = 보이는 예약이 지금 것이 아닐 수 있다
  const seq = useRef(0);

  usePageMeta({ title: copy.title, description: copy.title, robots: 'noindex, nofollow' });

  function show(r: { phase: Phase; booking?: BookingView }) {
    setBooking(r.booking || null);
    setPhase(r.phase);
    setStale(false);
    setCheckedAt(new Date());
  }

  /** quiet = 돌아온 탭의 조용한 새로 읽기: 인터넷이 끊겼으면 보이던 예약을 그대로 두고 언제 것인지 말한다. */
  async function refresh(viewToken: string, quiet = false) {
    seq.current += 1;
    const mine = seq.current;
    if (!quiet) setPhase('loading');
    const r = await load(viewToken);
    if (seq.current !== mine) return;
    if (quiet && r.phase === 'error') setStale(true);
    else show(r);
  }

  useEffect(() => {
    if (!token) return undefined;
    let live = true;
    seq.current += 1;
    const mine = seq.current;
    load(token).then((r) => {
      if (live && seq.current === mine) show(r);
    });
    return () => { live = false; };
  }, [opened, token]);

  // 같은 탭에서 다른 예약의 링크를 열면 주소의 # 뒤만 바뀐다 → 앞 예약이 남지 않게 다시 읽는다.
  useEffect(() => {
    const onHash = () => {
      if (!/(?:^#|&)t=/.test(window.location.hash)) return;
      const next = takeToken();
      setBooking(null);
      setNotice('');
      setPhase(next ? 'loading' : 'invalid');
      setStale(false);
      setOpened({ token: next });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useRefreshOnReturn(() => { if (token && phase === 'ready') void refresh(token, true); });

  async function share() {
    const url = `${window.location.origin}/booking/view#t=${encodeURIComponent(token)}`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `CocoTrip · ${copy.title}`, url });
        return;
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return; // 손님이 닫음
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice(copy.copied);
    } catch {
      setNotice(copy.shareFailed);
    }
  }

  const words = booking?.words[language] || booking?.words.en;
  const confirmed = booking?.state === 'confirmed';
  const rows: [string, string][] = booking && words ? ([
    [copy.tour, words.service],
    [copy.name, booking.guestName || ''],
    [copy.guests, booking.paxCount ? copy.people(booking.paxCount) : ''],
    [copy.vehicle, booking.vehicle || ''],
    [copy.dropoff, words.dropoff || ''],
    ...(words.extra || []).filter(([, v]) => v !== words.pickup), // 공연장 = 타는 곳이면 위의 큰 글자로 충분하다
    [copy.ref, booking.bookingRef],
  ] as [string, string][]).filter(([, v]) => Boolean(v)) : [];

  const ask = (
    <a className="ec-btn ec-btn-secondary" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
      <MessageCircle size={18} aria-hidden="true" /> {confirmed ? 'WhatsApp' : copy.ask}
    </a>
  );

  return (
    <div className="ec-root min-h-screen">
      <meta name="referrer" content="no-referrer" />
      <Header language={language} t={t} onLanguageChange={changeLanguage} />

      <main className="booking-view">
        <div className="ec-container">
          <section className="booking-view-card" aria-live="polite" aria-busy={phase === 'loading'}>
            <div className="booking-view-top">
              <h1>{copy.title}</h1>
              {phase === 'ready' && booking && (
                <span className="booking-view-state" data-state={stale ? 'checking' : booking.state}>
                  {confirmed && !stale ? <Check size={16} aria-hidden="true" /> : booking.state === 'canceled' ? <X size={16} aria-hidden="true" /> : <Clock3 size={16} aria-hidden="true" />}
                  {stale && confirmed ? copy.recheck : copy[booking.state]}
                </span>
              )}
            </div>

            {phase === 'loading' && <p className="booking-view-say">{copy.loading}</p>}
            {(phase === 'invalid' || phase === 'closed') && (
              <>
                <p className="booking-view-say">{copy[phase]}</p>
                <div className="booking-view-actions">{ask}</div>
              </>
            )}
            {phase === 'error' && (
              <>
                <p className="booking-view-say">{copy.error}</p>
                <div className="booking-view-actions">
                  <button type="button" className="ec-btn ec-btn-primary" onClick={() => { void refresh(token); }}>{copy.retry}</button>
                </div>
              </>
            )}

            {phase === 'ready' && booking && words && (
              <>
                {stale && checkedAt && (
                  <div className="booking-view-stale" role="status">
                    <p>{copy.stale(clock(checkedAt, language))}</p>
                    <button type="button" onClick={() => { void refresh(token, true); }}>{copy.retry}</button>
                  </div>
                )}
                {!confirmed && <p className="booking-view-say">{booking.state === 'canceled' ? copy.canceledBody : copy.checkingBody}</p>}
                <p className="booking-view-when">
                  <CalendarDays size={22} aria-hidden="true" />
                  <span>{longDate(booking.tourDate, language, booking.tourEndDate)}</span>
                </p>
                {booking.time && (
                  <p className="booking-view-time">
                    <Clock3 size={22} aria-hidden="true" />
                    <strong>{booking.time}</strong> <small>{copy.koreaTime}</small>
                  </p>
                )}
                {words.pickup && (
                  <p className="booking-view-where">
                    <MapPin size={22} aria-hidden="true" />
                    <span><small>{booking.meetingPoint ? copy.meeting : copy.pickup}</small>{words.pickup}</span>
                  </p>
                )}
                <dl className="booking-view-rows">
                  {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                </dl>
                {Boolean(words.notes?.length) && (
                  <ul className="booking-view-notes">{words.notes!.map((n) => <li key={n}>{n}</li>)}</ul>
                )}
                <div className="booking-view-actions">
                  {confirmed && (
                    <button type="button" className="ec-btn ec-btn-primary" onClick={() => { void share(); }}>
                      <Send size={18} aria-hidden="true" /> {copy.share}
                    </button>
                  )}
                  {ask}
                </div>
                {notice && <p className="booking-view-notice" role="status">{notice}</p>}
              </>
            )}
          </section>
          {phase === 'ready' && booking && confirmed && (
            <div className="booking-view-foot">
              <p>{copy.openUntil(longDate(booking.closesOn, language))}</p>
              <p>{copy.viewOnly}</p>
            </div>
          )}
        </div>
      </main>

      <Footer t={t} />
    </div>
  );
}
