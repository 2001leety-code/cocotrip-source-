/**
 * /quote#t=<payToken> : 견적 손님이 보증금을 내는 화면 (2026-12-29). 규칙과 금액은 서버(api/_shared/quote-pay.js)만 안다.
 * 주소의 # 뒤는 바로 지우고 이 탭의 history.state 에만 둔다(/booking/view 와 같음).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Clock3, MessageCircle } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { WHATSAPP_URL } from '@/lib/contact';
import { loadPaypal, type PaypalButtons } from '@/lib/paypalSdk';
import type { Language } from '@/i18n';
import { STOP_WAIT } from '../../api/_shared/deposit-quote.js';
import { QUOTE_PAY_COPY } from './quotePayCopy';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-booking-view.css';

interface GuestQuote {
  state: 'open' | 'paid' | 'checking' | 'refunded' | 'closed' | 'late'; rows?: Record<Language, { trip: string[]; wrong: string }> | null; guestName: string; language: Language; pax: number; stopWait: boolean;
  totalKRW: number; depositKRW: number; depositUSD: string; days: { date: string; balanceKRW: number }[];
}
type Phase = 'loading' | 'ready' | 'invalid' | 'closed' | 'late' | 'held' | 'error';
const STATE_KEY = 'quotePayToken';
const LOCALE: Record<Language, string> = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' };
const won = (krw: number) => `₩${krw.toLocaleString('en-US')}`;
const dayOf = (date: string, language: Language) => new Intl.DateTimeFormat(LOCALE[language], { month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

function takeToken(): string {
  const found = /(?:^#|&)t=([^&]+)/.exec(window.location.hash || '');
  const kept = (window.history.state || {}) as Record<string, unknown>;
  if (!found) return typeof kept[STATE_KEY] === 'string' ? (kept[STATE_KEY] as string) : '';
  let token = '';
  try { token = decodeURIComponent(found[1]); } catch { /* 깨진 주소 = 열리지 않는 링크 */ }
  window.history.replaceState({ ...kept, [STATE_KEY]: token }, '', window.location.pathname);
  return token;
}

// 로그인 정보는 우리 서버에만 함께 간다(same-origin). 서버는 그것을 쓰지 않고 링크의 열쇠만 본다. 빼면 로그인으로 잠근 시험판에서 막힌다.
async function ask(payToken: string, body: Record<string, unknown>): Promise<{ status: number; data: { orderID?: string; state: string; language?: Language } | null }> {
  const res = await fetch('/api/quote-pay', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
    body: JSON.stringify({ payToken, ...body }),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, data: res.ok && json && json.ok ? json.data : null };
}

export default function QuotePayPage() {
  const { language, t, changeLanguage } = useLanguage();
  const [token] = useState(takeToken);
  const [phase, setPhase] = useState<Phase>(() => (token ? 'loading' : 'invalid'));
  const [quote, setQuote] = useState<GuestQuote | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [paypal, setPaypal] = useState<'idle' | 'opening' | 'ready' | 'blocked' | 'charging'>('idle');
  const [problem, setProblem] = useState<'' | 'declined' | 'notStarted'>('');
  const [late, setLate] = useState<Language | null>(null); // 기한이 지난 견적의 말
  const [chosen, setChosen] = useState(false); // 손님이 화면 언어를 스스로 바꿨다
  const box = useRef<HTMLDivElement | null>(null);
  // 견적을 쓴 언어로 연다. 손님이 위에서 바꾸면 그것을 따른다.
  const shown: Language = !chosen && quote ? quote.language : !chosen && late ? late : language;
  const copy = QUOTE_PAY_COPY[shown];
  usePageMeta({ title: copy.title, description: copy.title, robots: 'noindex, nofollow' });

  const load = useCallback(async () => {
    try {
      const { status, data } = await ask(token, { action: 'view' });
      if (!data) { setPhase(status === 404 ? 'invalid' : 'error'); return; }
      if (data.state === 'closed') { setPhase('closed'); return; }
      if (data.state === 'late') { if (data.language) setLate(data.language); setPhase('late'); return; }
      setQuote(data as unknown as GuestQuote);
      setPhase('ready');
    } catch { setPhase((now) => (now === 'loading' ? 'error' : now)); }
  }, [token]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- 처음 열 때 서버에서 읽는다
  useEffect(() => { if (token) void load(); }, [load, token]);

  const state = quote ? quote.state : null;
  // 결제 단추를 보던 손님에게 "낼 수 없어요" 가 화면 밖 위쪽에 뜨지 않게 맨 위로 올린다.
  useEffect(() => { if (phase === 'late' || phase === 'closed' || phase === 'held') document.documentElement.scrollTop = 0; }, [phase]);
  // 확인하는 동안은 5초마다 다시 묻는다. 손님이 또 내지 않게.
  useEffect(() => {
    if (state !== 'checking') return undefined;
    const timer = window.setInterval(() => { void load(); }, 5000);
    return () => window.clearInterval(timer);
  }, [load, state]);

  const canPay = phase === 'ready' && state === 'open' && agreed;
  useEffect(() => {
    if (!canPay || !box.current) return undefined;
    const holder = document.createElement('div');
    box.current.replaceChildren(holder);
    let live = true;
    let buttons: PaypalButtons | null = null;
    const settle = (next: string) => {
      if (next === 'paid' || next === 'checking') { setQuote((now) => (now ? { ...now, state: next } : now)); return; }
      if (next === 'closed' || next === 'late' || next === 'held') { setPhase(next); return; }
      if (next === 'refunded') { void load(); return; }
      setPaypal('ready');
      setProblem('declined');
    };
    setPaypal('opening');
    loadPaypal().then(async (sdk) => {
      if (!live) return;
      buttons = sdk.Buttons({
        style: { layout: 'vertical', color: 'gold', shape: 'rect', label: 'pay' },
        createOrder: async () => {
          setProblem('');
          const { data } = await ask(token, { action: 'order', agreed: true }).catch(() => ({ data: null }));
          if (data && data.state === 'open' && data.orderID) return data.orderID;
          if (live) { if (data && data.state !== 'busy') settle(data.state); else setProblem('notStarted'); }
          throw new Error('ORDER');
        },
        onApprove: async (approved: { orderID: string }) => {
          setPaypal('charging');
          // 답이 끊기면 냈는지 모르는 것이다. 다시 내게 하지 않고 서버에 물어본다.
          const { data } = await ask(token, { action: 'capture', orderID: approved.orderID }).catch(() => ({ data: null }));
          settle(data && data.state !== 'busy' ? data.state : 'checking');
        },
        onCancel: () => setPaypal('ready'),
        onError: () => { if (live) { setPaypal((now) => (now === 'charging' ? now : 'ready')); void load(); } },
      });
      await buttons.render(holder);
      if (live) setPaypal('ready');
    }).catch(() => { if (live) setPaypal('blocked'); });
    return () => { live = false; void buttons?.close?.()?.catch(() => undefined); };
  }, [canPay, load, token]);

  const help = <a className="ec-btn ec-btn-secondary" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} aria-hidden="true" /> {copy.ask}</a>;
  return (
    <div className="ec-root min-h-screen" lang={shown}>
      <meta name="referrer" content="no-referrer" />
      <Header language={shown} t={t} onLanguageChange={(next) => { setChosen(true); changeLanguage(next); }} />
      <main className="booking-view quote-pay">
        <div className="ec-container">
          <section className="booking-view-card" aria-live="polite" aria-busy={phase === 'loading'}>
            <div className="booking-view-top">
              <h1>{phase === 'ready' && quote && quote.guestName && state !== 'refunded' ? copy.hello(quote.guestName) : copy.title}</h1>
              {phase === 'ready' && quote && state !== 'open' && (
                <span className="booking-view-state" data-state={state === 'checking' ? 'checking' : 'confirmed'}>{state === 'checking' ? <Clock3 size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}{state === 'paid' ? copy.paid : state === 'refunded' ? copy.refunded : copy.checking}</span>
              )}
            </div>
            {phase === 'loading' && <p className="booking-view-say">{copy.loading}</p>}
            {(phase === 'invalid' || phase === 'closed' || phase === 'late' || phase === 'held') && <><p className="booking-view-say">{copy[phase]}</p><div className="booking-view-actions">{help}</div></>}
            {phase === 'error' && <><p className="booking-view-say" role="alert">{copy.error}</p><div className="booking-view-actions"><button type="button" className="ec-btn ec-btn-primary" onClick={() => { setPhase('loading'); void load(); }}>{copy.retry}</button></div></>}
            {phase === 'ready' && quote && (
              <>
                {state === 'paid' && <p className="booking-view-say">{copy.paidBody}</p>}
                {state === 'refunded' && <p className="booking-view-say">{copy.refundedBody}</p>}
                {state === 'checking' && <p className="booking-view-say">{copy.checkingBody}</p>}
                {state === 'open' && <p className="quote-pay-now"><span>{copy.deposit}</span><strong>{quote.depositUSD}</strong><small>{won(quote.depositKRW)}</small></p>}
                {quote.rows && state !== 'refunded' && <div className="quote-pay-trip">{quote.rows[shown].trip.map((block) => <p key={block}>{block}</p>)}{state === 'open' && <p className="quote-pay-wrong">{quote.rows[shown].wrong}</p>}</div>}
                <dl className="booking-view-rows quote-pay-rows">
                  {state !== 'open' && <div><dt>{copy.depositWord}</dt><dd>{quote.depositUSD}{quote.depositKRW ? ` (${won(quote.depositKRW)})` : ''}</dd></div>}
                  {state !== 'refunded' && quote.days.map((day) => <div key={day.date}><dt>{dayOf(day.date, shown)}<small>{copy.balance}, {copy.onDay}</small></dt><dd>{won(day.balanceKRW)}</dd></div>)}
                  {state !== 'refunded' && <div><dt>{copy.total}<small>{copy.guests(quote.pax)}</small></dt><dd>{won(quote.totalKRW)}</dd></div>}
                </dl>
                {quote.stopWait && state !== 'refunded' && <p className="quote-pay-fine">{STOP_WAIT[shown]}</p>}
                {state !== 'refunded' && <p className="quote-pay-fine">{copy.cancel}</p>}
                {state === 'open' && (
                  <>
                    <label className="quote-pay-agree"><input type="checkbox" checked={agreed} disabled={paypal === 'charging'} onChange={(event) => setAgreed(event.target.checked)} /><span>{copy.agree[0]}<Link to="/terms" target="_blank">{copy.agree[1]}</Link>{copy.agree[2]}</span></label>
                    {!agreed && <p className="quote-pay-fine" role="status">{copy.needAgree}</p>}
                    {problem && <p className="booking-view-notice" role="alert">{copy[problem]}</p>}
                    {agreed && paypal === 'opening' && <p className="quote-pay-fine" role="status">{copy.opening}</p>}
                    {agreed && paypal === 'charging' && <p className="booking-view-notice" role="status">{copy.charging}</p>}
                    {agreed && paypal === 'blocked' && <><p className="booking-view-notice" role="alert">{copy.blocked}</p><div className="booking-view-actions">{help}</div></>}
                    <div ref={box} hidden={!agreed || paypal === 'charging' || paypal === 'blocked'} className="quote-pay-box" aria-label={copy.payWith} />
                  </>
                )}
                {state !== 'open' && <div className="booking-view-actions">{help}</div>}
              </>
            )}
          </section>
        </div>
      </main>
      <Footer t={t} />
    </div>
  );
}
