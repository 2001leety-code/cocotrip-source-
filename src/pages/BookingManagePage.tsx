/**
 * /booking/manage — 게스트 예약 관리(취소) 페이지 (2026-10-23, 후속 ②a).
 *
 * 확인 메일 링크 `/booking/manage#t=<token>` 로 들어온다. 토큰은 프래그먼트에서 한 번 읽어 메모리에만 두고
 * 주소창에서 즉시 지운다(history.replaceState) — 쿼리·로그·Referer·분석에 남기지 않는다.
 * 서버 호출은 manageFetch(Bearer 없음, 본문 manageToken) 만 쓴다 — 로그인 여부와 무관.
 * 날짜 변경(②b): canModify 면 BookingDateChangeModal(auth guest). 성공 응답(복구 응답 포함)의 새 manageToken 으로
 * state 토큰을 교체한다(해시·URL 에는 다시 쓰지 않는다) — 날짜 변경이 버전을 올려 옛 토큰은 더 이상 통하지 않는다.
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { manageFetch } from '@/lib/manageFetch';
import { bookingChat } from '@/lib/bookingChat';
import { MESSAGE_BUTTON } from '@/pages/bookingChatCopy';
import { isMeetingPointProduct, meetingPointFor } from '@/lib/meetingPoint';
import { BookingDateChangeModal, type DateChangeResult } from '@/components/BookingDateChangeModal';
import { bookingPlace, bookingService } from '@/lib/bookingTravelLabel';
import { bookingDisplayTime } from '@/lib/bookingDisplayTime';
import { atDeadline, useDeadlineClock, useRefreshOnReturn, withDeadline } from '@/lib/bookingDeadline';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { PageHead } from '@/components/page-head/PageHead';
import { customerThemeClass } from '@/lib/customerNight';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-booking-manage.css';

type ManagedBooking = {
  bookingID: string;
  bookingRef: string;
  label: string;
  labels?: Partial<Record<string, string>>;
  /** api/booking-manage.js 가 내려 주는 상품 코드(집합 장소 상품 판정용). */
  productType?: string;
  tourDate: string;
  tourTime: string;
  /** 손님이 보는 픽업 시각(HH:MM KST, 없으면 ''). 옛 응답엔 없음 → tourTime 으로. */
  displayPickupTime?: string;
  paxCount: number;
  pickupLocation: string;
  vehicleType: string;
  amountUSD: string;
  currency: string;
  status: string;
  canRefund: boolean;
  canModify?: boolean;
  /** 아직 바꿀 수 있는 때지만 온라인으로는 날짜를 못 옮기는 예약 — 문의 안내. */
  dateChangeByContact?: boolean;
  windowClosesInMs?: number | null;
  closesAt?: number | null;
  refundPercent: number;
  /** 추정가 예약 — 운행 뒤 정산 안내(내 예약과 같은 문구). */
  requiresReconciliation?: boolean;
  maskedEmail: string;
  /** 예약 손님 메신저가 열려 있을 때만(api/booking-manage.js). */
  chat?: { unread: boolean };
};

type Phase = 'loading' | 'invalid' | 'ready' | 'canceled' | 'pending' | 'error';

type Lookup = { kind: 'ready'; booking: ManagedBooking } | { kind: 'invalid' } | { kind: 'error' };

/** `#t=<token>` 에서 토큰만. 다른 프래그먼트 키는 무시. */
function readHashToken(): string {
  if (typeof window === 'undefined') return '';
  const m = /(?:^#|&)t=([^&]+)/.exec(window.location.hash || '');
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return ''; }
}

/** 예약 조회(마운트·"다시 조회"·취소 거부 뒤 재조회 공용). 401 = 링크 무효, 그 외 실패 = 일시 오류. */
async function loadBooking(manageToken: string): Promise<Lookup> {
  const requestedAt = Date.now();
  try {
    const res = await manageFetch('/api/booking-manage', { manageToken });
    const json = await res.json().catch(() => null);
    if (res.ok && json && json.ok && json.data) return { kind: 'ready', booking: withDeadline(json.data as ManagedBooking, requestedAt) };
    return { kind: res.status === 401 ? 'invalid' : 'error' };
  } catch {
    return { kind: 'error' };
  }
}

// 대화로 떠날 때만 보관하고 돌아오거나 다른 링크를 열면 버린다. 새로고침하면 사라진다.
let chatReturn: { token: string; uid: string; stop: () => void } | undefined;

function clearChatReturn() {
  chatReturn?.stop();
  chatReturn = undefined;
}

export default function BookingManagePage() {
  const { user, loading } = useAuth();
  const uid = loading ? null : user?.uid || '';
  const location = useLocation();
  // 같은 화면에서 새 메일 링크를 열거나 계정이 바뀌면 이전 예약과 열린 확인 창도 함께 비운다.
  const [seen, setSeen] = useState({ location, uid, version: 0 });
  if (seen.location !== location || seen.uid !== uid) {
    const reset = seen.location !== location || seen.uid !== null;
    setSeen({ location, uid, version: reset ? seen.version + 1 : seen.version });
  }
  return <ManageBooking key={seen.version} uid={uid || ''} />;
}

function ManageBooking({ uid }: { uid: string }) {
  const { language, t, changeLanguage } = useLanguage();
  const copy = t.bookingManage;
  // 렌더 중 1회 읽기 — 아래 effect 가 해시를 지운 뒤(StrictMode 재실행 포함)에도 state 가 토큰을 들고 있다.
  const [manageToken, setManageToken] = useState(() => {
    if (typeof window === 'undefined' || window.location.hash) return readHashToken();
    return chatReturn?.uid === uid ? chatReturn.token : '';
  });
  const [phase, setPhase] = useState<Phase>(() => (manageToken ? 'loading' : 'invalid'));
  const [loaded, setBooking] = useState<ManagedBooking | null>(null);
  // 기한이 지나는 순간 단추·환불 약속을 닫는다(열어 둔 화면·열어 둔 확인 창 모두).
  const now = useDeadlineClock([loaded ? loaded.closesAt : null]);
  const booking = loaded ? atDeadline(loaded, now) : null;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // 취소가 업무 사유(이미 처리됨·취소 가능 시간 경과 등)로 거부돼 최신 상태를 다시 불러왔다는 안내.
  const [conflictNotice, setConflictNotice] = useState('');
  const [dateChangeOpen, setDateChangeOpen] = useState(false);
  const [dateNotice, setDateNotice] = useState('');
  // 날짜 변경 모달이 닫힌 뒤 초점을 돌려줄 버튼(DialogTrigger 없이 열기 때문에 Radix 기본 복귀가 없다).
  const dateChangeBtnRef = useRef<HTMLButtonElement>(null);
  // 저장·다시 불러오기 뒤엔 재조회 동안 버튼이 사라진다 → 재조회가 끝난 뒤(아래 effect) 버튼에, 없으면 안내 문구·예약 영역에 복귀.
  const pendingFocusRef = useRef(false);
  const dateNoticeRef = useRef<HTMLParagraphElement>(null);
  const bookingAreaRef = useRef<HTMLDivElement>(null);

  // 조용한 재조회가 늦게 와 더 새로운 상태(날짜 변경으로 바뀐 토큰 등)를 덮지 않게.
  const loadSeq = useRef(0);

  usePageMeta({ title: copy.bmTitle, description: copy.bmTitle, robots: 'noindex, nofollow' });

  useEffect(() => {
    clearChatReturn();
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    if (!manageToken) return undefined;
    let cancelled = false;
    loadSeq.current += 1;
    loadBooking(manageToken).then((r) => {
      if (cancelled) return;
      if (r.kind === 'ready') setBooking(r.booking);
      setPhase(r.kind);
    });
    return () => { cancelled = true; loadSeq.current += 1; };
  }, [manageToken]);

  useEffect(() => {
    if (phase === 'loading' || !pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    const target = (phase === 'ready' && dateChangeBtnRef.current) || dateNoticeRef.current || bookingAreaRef.current;
    if (target) target.focus();
  }, [phase]);

  /** 화면을 바꾸지 않고 최신 예약만 — 다른 기기에서 날짜를 바꿨으면 이 링크는 더 이상 통하지 않는다(401). */
  async function refreshQuietly() {
    if (phase !== 'ready' || submitting || dateChangeOpen) return;
    const seq = loadSeq.current + 1;
    loadSeq.current = seq;
    const r = await loadBooking(manageToken);
    if (loadSeq.current !== seq || r.kind === 'error') return;
    if (r.kind === 'ready') setBooking(r.booking);
    else { setConfirmOpen(false); setPhase('invalid'); }
  }
  useRefreshOnReturn(() => { void refreshQuietly(); });

  async function refreshBooking() {
    loadSeq.current += 1;
    setPhase('loading');
    const r = await loadBooking(manageToken);
    if (r.kind === 'ready') setBooking(r.booking);
    setPhase(r.kind);
  }

  async function submitCancel() {
    if (!booking || submitting) return;
    loadSeq.current += 1;
    setSubmitting(true);
    setConflictNotice('');
    let refresh = false;
    try {
      const res = await manageFetch('/api/cancelBooking', {
        manageToken,
        body: { bookingID: booking.bookingID, tourDate: booking.tourDate, reason: reason.trim().slice(0, 500) },
      });
      const json = await res.json().catch(() => null);
      const code = json && typeof json.code === 'string' ? json.code : '';
      if (res.status === 200) setPhase('canceled');
      else if (res.status === 202) setPhase('pending');
      else if (res.status === 401) setPhase('invalid');
      else if (res.status === 409 || code === 'NO_REFUND_DIGITAL') {
        // 업무 거부(CANCEL_IN_PROGRESS·INVALID_STATE·NO_REFUND …) — 오류로 끝내지 않고 최신 상태를 다시 보여 준다.
        setConflictNotice(code === 'REFUND_DELAYED' ? copy.bmRefundDelayedNote : copy.bmCancelConflict);
        refresh = true;
      } else setPhase('error');
    } catch {
      setPhase('error');
    } finally {
      setSubmitting(false);
      setConfirmOpen(false);
    }
    if (refresh) await refreshBooking();
  }

  const navigate = useNavigate();
  const [chatBusy, setChatBusy] = useState(false);
  /** 관리 링크로 증명하고 대화만 열리는 쿠키를 받는다. 대화 화면에는 관리 토큰(취소할 수 있음)을 넘기지 않는다. */
  async function openChat() {
    setChatBusy(true);
    const seq = loadSeq.current;
    const result = await bookingChat({ manageToken }, { action: 'open', language });
    setChatBusy(false);
    if (seq !== loadSeq.current) return;
    if (result.ok) {
      const { auth } = await import('@/lib/firebase-auth');
      if (seq !== loadSeq.current || (auth.currentUser?.uid || '') !== uid) return;
      // 대화 중에 계정을 바꿨다가 원래 계정으로 돌아와도 복원하지 않는다.
      const stop = auth.onAuthStateChanged((user) => {
        if ((user?.uid || '') !== uid) clearChatReturn();
      });
      chatReturn = { token: manageToken, uid, stop };
      navigate(`/messages/${result.view.chatId}`);
    } else if (result.status === 401) setPhase('invalid');
    else setPhase('error');
  }

  function onDateChanged(result: DateChangeResult) {
    loadSeq.current += 1;
    pendingFocusRef.current = true;
    setDateChangeOpen(false);
    setConflictNotice('');
    setPhase('loading'); // 재조회가 끝날 때까지(토큰 교체 경로 포함) — 끝나면 초점 effect 가 복귀시킨다.
    const dc = t.bookingDateChange;
    // recovered = 서버 복구 응답(앞선 요청이 이미 반영) — 메일 결과를 모르므로 성공/실패 어느 쪽도 단정하지 않는다.
    const msg = result.recovered ? dc.bdcSavedRecovered
      : (result.emailSent ? dc.bdcSavedGuestMailSent : dc.bdcSavedGuestMailFailed);
    setDateNotice(msg.replace('{date}', result.tourDate));
    // 새 토큰으로 교체 → 위 effect 가 같은 토큰으로 다시 조회한다. 토큰이 없으면(이론상 없음) 현재 토큰으로 재조회.
    if (result.manageToken && result.manageToken !== manageToken) setManageToken(result.manageToken);
    else void refreshBooking();
  }

  const statusLabel = (status: string) => {
    if (status === 'CONFIRMED') return copy.bmStatusConfirmed;
    if (status === 'CANCELED' || status === 'REFUNDED') return copy.bmStatusCanceled;
    if (status === 'PARTIALLY_REFUNDED') return copy.bmStatusPartlyRefunded;
    if (status === 'REFUND_FAILED') return copy.bmStatusRefundDelayed;
    return copy.bmStatusProcessing;
  };

  const rows: [string, string][] = booking ? [
    [copy.bmBookingRef, booking.bookingRef],
    [copy.bmTour, bookingService(booking.productType, language, booking.labels?.[language] || booking.label)],
    [copy.bmDate, [booking.tourDate, bookingDisplayTime(booking.displayPickupTime, booking.tourTime)].filter(Boolean).join(' ')],
    [copy.bmPax, String(booking.paxCount || '')],
    // 서울 나이트투어 = 손님 호텔 픽업이 아니라 집합 장소(src/lib/meetingPoint.ts).
    isMeetingPointProduct(booking.productType)
      ? [meetingPointFor(language).label, meetingPointFor(language).note]
      : [copy.bmPickup, bookingPlace(booking.pickupLocation, language)],
    [copy.bmVehicle, booking.vehicleType],
    [copy.bmAmount, booking.amountUSD ? `${booking.currency} ${booking.amountUSD}` : ''],
    [copy.bmStatus, statusLabel(booking.status)],
    [copy.bmEmail, booking.maskedEmail],
  ].filter(([, v]) => Boolean(v)) as [string, string][] : [];

  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';
  const actions = booking && (
    <>
      {booking.chat && (
        <button
          type="button"
          className="ec-btn ec-btn-primary mt-6 min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ec-brand"
          disabled={chatBusy}
          onClick={() => { void openChat(); }}
        >
          {booking.chat.unread ? `${MESSAGE_BUTTON[language].label} (${MESSAGE_BUTTON[language].unread})` : MESSAGE_BUTTON[language].label}
        </button>
      )}
      {booking.canRefund ? (
        <button
          type="button"
          className="ec-btn ec-btn-secondary mt-6 min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ec-brand"
          onClick={() => { setConfirmOpen(true); void refreshQuietly(); }}
        >
          {copy.bmCancelCta}
        </button>
      ) : (
        booking.status === 'CONFIRMED' && <p className="ec-body-sm mt-6 text-ec-ink-2">{copy.bmNoRefund}</p>
      )}
      {booking.canModify && (
        <button
          ref={dateChangeBtnRef}
          type="button"
          className="ec-btn ec-btn-secondary mt-3 ml-0 sm:ml-3 min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ec-brand"
          onClick={() => { setDateNotice(''); setDateChangeOpen(true); }}
        >
          {t.bookingDateChange.bdcButton}
        </button>
      )}
      {booking.dateChangeByContact && <p className="ec-body-sm mt-4 text-ec-ink-2">{t.bookingDateChange.bdcErrNoSeatRecord}</p>}
    </>
  );

  return (
    <div className="ec-root min-h-screen">
      <meta name="referrer" content="no-referrer" />
      <Header language={language} t={t} onLanguageChange={changeLanguage} />

      <main>
        {cream ? (
          <PageHead language={language}>
            <h1 className="ph-title">{copy.bmTitle}</h1>
          </PageHead>
        ) : (
          <section className="border-b border-ec-line">
            <div className="ec-container-wide py-10 md:py-14">
              <h1 className="ec-h2 max-w-[24ch] text-[clamp(26px,3.4vw,40px)]">{copy.bmTitle}</h1>
            </div>
          </section>
        )}

        <section className={cream ? 'booking-manage' : 'border-b border-ec-line bg-ec-sunken'}>
          <div className={cream ? 'ec-container' : 'ec-container-wide py-10 md:py-14'}>
            <div ref={bookingAreaRef} tabIndex={-1} className={cream ? 'booking-manage-card' : 'max-w-2xl rounded-ec-md border border-ec-line-2 bg-ec-raised p-5 md:p-7 focus:outline-none'} aria-live="polite">
              {phase === 'loading' && <p className="ec-body">{copy.bmLoading}</p>}
              {phase === 'invalid' && <p className="ec-body">{copy.bmInvalid}</p>}
              {phase === 'error' && (
                <>
                  <p className="ec-body">{copy.bmResultError}</p>
                  {/* 조회만 다시 — 취소 요청을 재전송하지 않는다. */}
                  <button
                    type="button"
                    className="ec-btn ec-btn-secondary mt-4 min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ec-brand"
                    onClick={() => { void refreshBooking(); }}
                  >
                    {copy.bmRetryLookup}
                  </button>
                </>
              )}
              {phase === 'ready' && conflictNotice && (
                <p className="ec-body-sm mb-4 text-ec-ink-2" role="status">{conflictNotice}</p>
              )}
              {phase === 'ready' && dateNotice && (
                <p ref={dateNoticeRef} tabIndex={-1} className="ec-body-sm mb-4 text-ec-ink-2 focus:outline-none" role="status">{dateNotice}</p>
              )}
              {phase === 'canceled' && <p className="ec-body">{copy.bmResultCanceled}</p>}
              {phase === 'pending' && <p className="ec-body">{copy.bmResultPending}</p>}

              {phase === 'ready' && booking && (
                <>
                  <dl className={cream ? 'booking-manage-rows' : 'grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]'}>
                    {rows.map(([k, v]) => (
                      <div key={k} className={cream ? undefined : 'contents'}>
                        <dt className="ec-body-sm text-ec-ink-2">{k}</dt>
                        <dd className="ec-body break-words">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  {booking.requiresReconciliation && (
                    <p className="ec-body-sm mt-4 text-ec-ink-2">{t.mypage.estimateBadge}</p>
                  )}

                  {cream ? <div className="booking-manage-actions">{actions}</div> : actions}
                </>
              )}

              <p className="ec-body-sm mt-6 text-ec-ink-2">{copy.bmContact}</p>
            </div>
          </div>
        </section>
      </main>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => { if (!submitting) setConfirmOpen(open); }}>
        <AlertDialogContent className={cream ? 'booking-cancel-dialog ec-cream' : undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.bmConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {booking && booking.canRefund ? copy.bmConfirmBody.replace('{percent}', String(booking.refundPercent)) : copy.bmNoRefund}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="ec-body-sm text-ec-ink-2">{copy.bmPolicy}</p>
          <label className="ec-body-sm mt-2 block" htmlFor="bm-reason">{copy.bmReasonLabel}</label>
          <textarea
            id="bm-reason"
            className="mt-1 w-full rounded-ec-md border border-ec-line-2 bg-transparent p-2 text-[15px]"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>{copy.bmBack}</AlertDialogCancel>
            <button
              type="button"
              className="ec-btn ec-btn-primary min-h-[44px]"
              disabled={submitting || !booking || !booking.canRefund}
              onClick={submitCancel}
            >
              {submitting ? copy.bmCanceling : copy.bmConfirmCta}
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {dateChangeOpen && booking && (
        <BookingDateChangeModal
          bookingID={booking.bookingID}
          bookingRef={booking.bookingRef}
          currentDate={booking.tourDate}
          productType={booking.productType}
          tourTime={bookingDisplayTime(booking.displayPickupTime, booking.tourTime)}
          language={language}
          auth={{ kind: 'guest', manageToken }}
          closed={!booking.canModify}
          returnFocusTo={() => dateChangeBtnRef.current}
          onClose={() => setDateChangeOpen(false)}
          onSaved={onDateChanged}
          onReload={() => { pendingFocusRef.current = true; setDateChangeOpen(false); void refreshBooking(); }}
        />
      )}

      <Footer t={t} />
    </div>
  );
}
