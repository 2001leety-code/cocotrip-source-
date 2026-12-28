/**
 * 예약 날짜 변경 모달 (2026-10-23, 후속 ②b) — 회원(마이페이지)·게스트(/booking/manage) 공용.
 *
 * 같은 상품·시간대·인원·가격으로 **날짜만** 바꾼다(서버 POST /api/modifyBooking, changes.tourDate).
 *   - 회원 = authFetch(Bearer), 게스트 = manageFetch(본문 manageToken, Bearer 없음).
 *   - requestId 는 모달이 열릴 때 한 번 만들고 재시도에도 같은 값을 보낸다 — 응답이 유실돼도 서버가
 *     같은 요청임을 알아보고(게스트) 새 관리 토큰만 다시 준다. 네트워크 오류면 자동 1회 재시도.
 *   - 선택 범위 = KST 내일 ~ +365일. 실제 가능 여부(24h·만석·휴무)는 서버가 판정하고 코드로 돌려준다.
 *   - Radix Dialog(ui/dialog.tsx, z-[150]) — 초점 이동·제한·복귀, 헤더(z-[100]) 위. 제출 중엔 닫기 무시.
 */
import { useState } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { translations, type Language, type Translations } from '@/i18n';
import { authFetch } from '@/lib/authFetch';
import { manageFetch } from '@/lib/manageFetch';
import { kstDatePlusDays, newRequestId } from '@/lib/bookingDateChange';
import { sharedTourRejectText } from '@/lib/sharedTour';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { courseSwap } from '../../api/_shared/closed-days.js';
import { CourseSwapCard } from '@/components/tours/CourseSwapCard';
import { customerThemeClass } from '@/lib/customerNight';
import '@/styles/cream-booking-manage.css';

/** Drawn on <body>, outside the page's theme box: cream pages hand the class on, every other page adds nothing. */
const creamScope = () => (customerThemeClass(window.location.pathname) === 'ec-cream' ? ' ec-cream' : '');

export type DateChangeAuth = { kind: 'member' } | { kind: 'guest'; manageToken: string };

export type DateChangeResult = {
  tourDate: string;
  manageToken?: string;
  emailSent?: boolean;
  recovered?: boolean;
  ignored?: string[];
};

interface Props {
  bookingID: string;
  bookingRef: string;
  currentDate: string;
  /** 새 날짜에 코스 한 곳이 쉬면 다른 길을 묻는다(closed-days.js courseSwap). */
  productType?: string;
  tourTime?: string;
  language: Language;
  auth: DateChangeAuth;
  onClose: () => void;
  onSaved: (result: DateChangeResult) => void | Promise<void>;
  /** BOOKING_CHANGED(그 사이 예약이 바뀜) 때 "다시 불러오기" — 없으면 닫기만 한다. */
  onReload?: () => void;
  /** 창을 열어 둔 사이 변경 기한이 지났다 — 단추를 닫고 까닭을 보여 준다. */
  closed?: boolean;
  /**
   * 닫힌 뒤 초점을 돌려줄 요소(보통 이 모달을 연 버튼). DialogTrigger 없이 열기 때문에 Radix 기본 복귀가 없다 —
   * 주지 않으면 초점 복귀를 하지 않을 뿐 오류는 없다.
   */
  returnFocusTo?: () => HTMLElement | null | undefined;
}

type Copy = Translations['bookingDateChange'];

function errorText(copy: Copy, code: string): string {
  switch (code) {
    case 'SLOT_FULL': return copy.bdcErrSlotFull;
    case 'DATE_CLOSED':
    case 'SEASON_ENDED':
    case 'BOOKING_CLOSED':
    case 'DATE_UNAVAILABLE': return copy.bdcErrDateUnavailable;
    case 'NEW_DATE_TOO_SOON': return copy.bdcErrTooSoon;
    case 'NEW_DATE_TOO_FAR': return copy.bdcErrTooFar;
    case 'SLOT_BINDING_MISSING':
    case 'SLOT_BINDING_MISMATCH': return copy.bdcErrNoSeatRecord;
    case 'MODIFY_WINDOW_CLOSED': return copy.bdcErrWindowClosed;
    case 'MANAGE_LINK_UNAVAILABLE': return copy.bdcErrLinkUnavailable;
    case 'BOOKING_CHANGED': return copy.bdcErrChanged;
    case 'SAME_DATE': return copy.bdcSameDate;
    default: return copy.bdcErrGeneric;
  }
}

export function BookingDateChangeModal({
  bookingID, bookingRef, currentDate, productType, tourTime, language, auth, onClose, onSaved, onReload, closed = false, returnFocusTo,
}: Props) {
  const copy = translations[language].bookingDateChange;
  const [date, setDate] = useState('');
  const [requestId] = useState(newRequestId);
  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState('');
  // 새 날짜의 출발 시각이 지금과 다르다고 서버가 알려 줬다 — 손님이 보고 한 번 더 눌러야 옮긴다.
  const [newStart, setNewStart] = useState('');
  // 새 날짜의 바뀐 출발 시각까지 24시간이 안 남아 거절됐다 — 그 시각을 까닭으로 보여 준다.
  const [tooSoonAt, setTooSoonAt] = useState('');
  const min = kstDatePlusDays(1);
  const max = kstDatePlusDays(365);
  const swap = date === currentDate ? null : courseSwap(productType, date);
  const [swapAgreed, setSwapAgreed] = useState(false); // 날짜를 바꾸면 다시 묻는다
  const unchanged = !date || date === currentDate || (!!swap && !swapAgreed);

  function post(): Promise<Response> {
    // language = 지금 화면 언어(손님이 읽는 언어) — 서버가 변경 확인 메일 언어로 쓴다.
    const body = { bookingID, changes: { tourDate: date }, fromDate: currentDate, requestId, language, ...(newStart ? { acceptStartTime: newStart } : {}), ...(swap && swapAgreed ? { courseSwap: swap.id } : {}) };
    if (auth.kind === 'member') {
      return authFetch('/api/modifyBooking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }
    return manageFetch('/api/modifyBooking', { manageToken: auth.manageToken, body });
  }

  async function submit() {
    if (unchanged || submitting) return;
    setSubmitting(true);
    setErrorCode('');
    setTooSoonAt('');
    try {
      let res: Response;
      try {
        res = await post();
      } catch {
        // 응답 유실 — 같은 requestId·같은 날짜로 1회 재시도(서버가 이미 반영했으면 복구 응답).
        res = await post();
      }
      const json = await res.json().catch(() => null);
      const code = json && typeof json.code === 'string' ? json.code : '';
      if (res.ok && json && json.ok && json.data) {
        const d = json.data;
        await onSaved({
          tourDate: typeof d.tourDate === 'string' ? d.tourDate : date,
          manageToken: typeof d.manageToken === 'string' ? d.manageToken : undefined,
          emailSent: d.emailSent === true,
          recovered: d.recovered === true,
          ignored: Array.isArray(d.ignored) ? d.ignored : [],
        });
        return;
      }
      // 회원: 어느 제출에서든 SAME_DATE = 서버의 현재 날짜가 이미 손님이 고른 날짜(앞선 요청이 반영되고 응답만 유실).
      //   → 성공으로 닫고 부모가 재조회한다. 게스트는 옛 토큰 → 401 → 서버 복구 경로라 여기서 성공 처리하지 않는다.
      if (auth.kind === 'member' && code === 'SAME_DATE') {
        await onSaved({ tourDate: date, emailSent: false, recovered: true, ignored: [] });
        return;
      }
      if (code === 'START_TIME_CHANGED' && typeof json.startTime === 'string' && json.startTime) {
        setNewStart(json.startTime);
        return;
      }
      if (code === 'NEW_DATE_TOO_SOON') {
        setNewStart(''); // 앞서 확인하던 시각은 더 쓰지 않는다
        setTooSoonAt(typeof json.startTime === 'string' ? json.startTime : '');
      }
      setErrorCode(code || 'UNKNOWN');
    } catch {
      setErrorCode('NETWORK');
    } finally {
      setSubmitting(false);
    }
  }

  // 제출 중엔 바깥 클릭·Esc·닫기 버튼 모두 무시 — 요청이 끝나기 전에 모달이 사라지면 결과를 못 본다.
  const blockWhileSubmitting = (e: Event) => { if (submitting) e.preventDefault(); };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !submitting) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={blockWhileSubmitting}
        onEscapeKeyDown={blockWhileSubmitting}
        onCloseAutoFocus={(e) => {
          // 닫힘·언마운트 때 FocusScope 가 부른다. preventDefault 로 Radix 의 triggerRef(없음) 복귀를 건너뛰고 직접 돌려준다.
          e.preventDefault();
          const el = returnFocusTo && returnFocusTo();
          if (el) el.focus();
        }}
        className={`customer-booking-date-change-modal max-w-md gap-0 p-0 overflow-hidden rounded-2xl border-[#7C5CFC]/30 bg-[#0f1628] text-white${creamScope()}`}
      >
        <DialogHeader className="flex-row items-center justify-between gap-2 px-5 py-4 border-b border-white/5 text-left">
          <DialogTitle className="text-white font-bold text-base flex items-center gap-2">
            <CalendarDays size={16} aria-hidden /> {copy.bdcTitle} · {bookingRef}
          </DialogTitle>
          <button type="button" onClick={onClose} disabled={submitting} aria-label={copy.bdcClose} className="text-white/55 hover:text-white disabled:opacity-40"><X size={18} /></button>
        </DialogHeader>
        <div className="p-5 space-y-3 text-sm">
          <DialogDescription className="text-white/70 text-sm">
            {copy.bdcCurrent}: <span className="text-white font-semibold">{[currentDate, tourTime].filter(Boolean).join(' ')}</span>
          </DialogDescription>
          <label className="block">
            <span className="block text-[10px] uppercase tracking-wider text-white/55 mb-1 font-semibold">{copy.bdcNew}</span>
            <input
              type="date"
              value={date}
              min={min}
              max={max}
              disabled={submitting} // 답이 오기 전에 날짜를 바꾸면 앞 날짜의 답(안내·확인 시각)이 새 날짜에 붙는다
              onChange={(e) => { setDate(e.target.value); setErrorCode(''); setNewStart(''); setTooSoonAt(''); setSwapAgreed(false); }}
              className="w-full px-3 py-2 rounded-lg border border-white/10 bg-white/[0.03] text-white/85 text-sm outline-none focus:border-[#B668FC]/50 disabled:opacity-40"
            />
          </label>
          {swap && !closed && (
            <CourseSwapCard swap={swap} language={language} agreed={swapAgreed} labelId={`swap-${requestId}`} disabled={submitting}
              onYes={() => setSwapAgreed(true)} onNo={() => { setSwapAgreed(false); setDate(''); setErrorCode(''); setNewStart(''); setTooSoonAt(''); }} />
          )}
          {date && date === currentDate && <p className="text-amber-300 text-xs">{copy.bdcSameDate}</p>}
          <ul className="list-disc pl-5 text-white/60 text-xs space-y-1">
            {/* 출발 시각이 달라진다고 알리는 동안엔 "시간대 그대로" 줄을 함께 보이지 않는다 */}
            {!newStart && !tooSoonAt && <li>{copy.bdcNoteSame}</li>}
            <li>{copy.bdcNotePolicy}</li>
            <li>{copy.bdcNoteDeadline}</li>
          </ul>
          {newStart && !errorCode && !closed && (
            <p role="alert" className="text-amber-300 text-sm">{copy.bdcNewStart.replace('{time}', newStart)}</p>
          )}
          {closed && !errorCode && <p role="alert" className="text-amber-300 text-xs">{copy.bdcErrWindowClosed}</p>}
          {errorCode && (
            <div role="alert" className="text-red-400 text-xs space-y-2">
              <p>⚠ {errorCode !== 'BOOKING_CLOSED' && sharedTourRejectText(errorCode, language) || (tooSoonAt ? copy.bdcErrTooSoonAt.replace('{time}', tooSoonAt) : errorText(copy, errorCode))}</p>
              {errorCode === 'BOOKING_CHANGED' && (
                <button type="button" onClick={() => { (onReload || onClose)(); }} className="underline text-white/80">
                  {copy.bdcReload}
                </button>
              )}
            </div>
          )}
        </div>
        <DialogFooter className="px-5 py-4 border-t border-white/5 flex-row gap-2">
          <button type="button" onClick={onClose} disabled={submitting} className="flex-1 py-2.5 rounded-xl border border-white/10 text-white/60 text-sm disabled:opacity-40">{copy.bdcClose}</button>
          <button
            type="button"
            onClick={() => { void submit(); }}
            disabled={unchanged || submitting || closed}
            className="flex-1 py-2.5 rounded-xl text-white text-sm font-bold disabled:opacity-40"
            style={{ background: 'linear-gradient(135deg, #7C5CFC, #EA537E)' }}
          >
            {submitting ? copy.bdcSubmitting : newStart ? copy.bdcSubmitNewStart.replace('{time}', newStart) : copy.bdcSubmit}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
