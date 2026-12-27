// AdminReconciliation — charter_custom_estimate 추정가 결제 booking 정산 관리.
// 2026-10-23 (PR-4): 재전송 후보 = 서버 판정(failed/unknown), 정산 대상은 알림 상태와 별도 구역.
// 2026-05-04: PR #224 의 admin-scan-suspect-bookings + admin-replay-booking-notifications
// 엔드포인트를 UI 로 wrap. 어드민이 ① 알림 누락 의심 booking 일괄 복구, ② estimate
// 결제 booking 정산 대상 리스트 확인 가능.
import { useEffect, useRef, useState, useCallback } from 'react';
import { AlertTriangle, ChevronDown, Send, Loader2 } from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortReconciliation } from '@/components/short/ShortReconciliation';
import { ShortWarn } from '@/components/short/ShortParts';
import { useShortView } from '@/lib/shortView';

/** 서버 판정(api/_shared/booking-notification-state.js) — 후보는 이 둘뿐. */
type CandidateState = 'failed' | 'unknown';

/** 처리기 필수 단계(processor-outcome REQUIRED_STEPS). email = 확인메일(바우처) 발송. */
const STEP_LABELS: Record<string, string> = { sheets: '시트', email: '확인메일', loyalty: '적립' };
/** 텔레그램은 부가 알림 — 판정과 별도로 보여 준다. */
const TELEGRAM_LABELS: Record<string, string> = { unknown: '결과 모름', inflight: '처리 중', missing: '기록 없음' };

export interface SuspectBooking {
  state: CandidateState;
  missingSteps: string[];
  lastFailureReason: string | null;
  telegram?: 'complete' | 'unknown' | 'inflight' | 'missing';
  bookingId: string;
  bookingRef: string | null;
  productType: string | null;
  productLabel: string;
  amountKRW: number | null;
  amountUSD: string | null;
  userEmail: string | null;
  tourDate: string | null;
  provider: string | null;
  captureID: string | null;
  createdAt: string | null;
  requiresReconciliation: boolean;
  /** 이용일이 지났고 다시 보내면 확인 메일이 나간다 — 서버가 거절한다. */
  pastTrip?: boolean;
}

/** 결제 뒤 처리가 멈춰 자동으로 다시 하지 않는 예약. */
export interface StuckRetry {
  bookingId: string;
  updatedAt: string | null;
  bookingFound: boolean;
  bookingStatus: string | null;
  productLabel: string | null;
  tourDate: string | null;
  isTest: boolean;
  /** 자리가 다 차서 일부러 멈춘 예약. 받으면 확인 메일이 나간다. */
  seatFull?: boolean;
}

const BOOKING_STATUS_LABELS: Record<string, string> = { CONFIRMED: '확정', CANCELED: '취소', REFUNDED: '환불' };

interface CandidateScanData {
  /** null = 읽지 못함, 없음 = 구버전 응답. */
  stuckRetries?: StuckRetry[] | null;
  candidates: SuspectBooking[];
  /** 정산할 예약 — 알림 상태와 무관(서버가 따로 돌려준다). 구버전 응답이면 없음. */
  reconciliation?: SuspectBooking[];
  scanned: number;
  rangeSince: string;
  rangeUntil: string;
}

async function fetchCandidateScan(user: { getIdToken(): Promise<string> }): Promise<CandidateScanData> {
  const idToken = await user.getIdToken();
  const res = await fetch('/api/admin-scan-suspect-bookings', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Scan failed');
  return json.data as CandidateScanData;
}

function friendlyScanError(rawMsg: string): string {
  if (rawMsg.includes('FAILED_PRECONDITION') || rawMsg.includes('index is currently building')) {
    return '자료를 정리하는 중입니다. 1~3분 뒤에 새로고침해 주세요.';
  }
  if (rawMsg.includes('requires an index')) {
    return 'Firestore 인덱스 미생성. firebase deploy --only firestore:indexes 실행 또는 에러 메시지의 URL 클릭으로 자동 생성.';
  }
  return rawMsg;
}

const kstDay = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });

/** 이용일이 없는 예약(AI 일정 등)은 만든 지 30일이 지나면 "지난 예약" 으로 접는다. 다시 보내기는 막지 않는다. */
function isOldCandidate(b: SuspectBooking, scannedAt: string): boolean {
  if (b.pastTrip) return true;
  if (b.state !== 'unknown' || b.tourDate || !b.createdAt) return false;
  return Date.parse(scannedAt) - Date.parse(b.createdAt) > 30 * 24 * 60 * 60 * 1000;
}

function CandidateCard({ b, locked, onReplay }: { b: SuspectBooking; locked: boolean; onReplay: () => void }) {
  const missing = (b.missingSteps || []).map((s) => STEP_LABELS[s] || s).join(' · ');
  return (
    <li className="space-y-2 px-5 py-4 text-[13px] leading-5 text-slate-300 [word-break:keep-all]" title={b.lastFailureReason || undefined}>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-[15px] font-bold text-white">{b.productLabel}</p>
        <p className="shrink-0 text-[15px] font-bold text-emerald-300">{b.amountKRW == null ? '금액 기록 없음' : `₩${b.amountKRW.toLocaleString('ko-KR')}`}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {b.state === 'unknown'
          ? <span className="rounded-full bg-amber-300/15 px-2 py-0.5 text-xs font-bold text-amber-200">결과 모름</span>
          : <span className="rounded-full bg-rose-400/15 px-2 py-0.5 text-xs font-bold text-rose-200">실패</span>}
        {b.requiresReconciliation && <span className="rounded-full bg-amber-300/15 px-2 py-0.5 text-xs font-bold text-amber-200">정산 필요</span>}
        {missing && <span>{b.state === 'unknown' ? '기록 없음' : '못 끝냄'}: {missing}</span>}
      </div>
      <p>이용일 {b.tourDate ? b.tourDate : '없음'}{b.createdAt ? ` · 예약한 날 ${kstDay(b.createdAt)}` : ''}</p>
      <p className="[overflow-wrap:anywhere]">{b.userEmail ? b.userEmail : '손님 메일 없음'}</p>
      <p className="font-mono text-xs text-slate-400 [overflow-wrap:anywhere]">{b.bookingRef || b.bookingId}</p>
      {b.telegram && b.telegram !== 'complete' && <p className="text-xs text-slate-400">텔레그램: {TELEGRAM_LABELS[b.telegram] || b.telegram}</p>}
      {!b.pastTrip && (
        <div>
          {b.state === 'unknown' && <p className="mb-2 text-amber-200">손님이 메일을 받았는지 먼저 확인하세요.</p>}
          <button type="button" onClick={onReplay} disabled={locked} className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-violet-300/30 text-sm font-bold text-violet-200 disabled:opacity-50 sm:w-auto sm:px-5">
            <Send className="h-4 w-4" /> {locked ? '새로 읽는 중' : '알림 재전송'}
          </button>
        </div>
      )}
    </li>
  );
}

export default function AdminReconciliation() {
  const { user, loading } = useAuth();
  const short = useShortView();
  const [scanLoading, setScanLoading] = useState(Boolean(user && !loading));
  const [replayLoading, setReplayLoading] = useState(false);
  const [candidates, setCandidates] = useState<SuspectBooking[]>([]);
  /** null = 서버가 정산할 예약을 돌려주지 않았다(구버전 응답). 0건이 아니다. */
  const [settle, setSettle] = useState<SuspectBooking[] | null>([]);
  const reconciliation = settle || [];
  const [stuck, setStuck] = useState<StuckRetry[] | null | undefined>(undefined);
  const [scanned, setScanned] = useState(0);
  const [rangeSince, setRangeSince] = useState<string>('');
  const [rangeUntil, setRangeUntil] = useState<string>('');
  // 2026-05-04: 쿼리 실패 (FAILED_PRECONDITION 인덱스 빌드 중 등) 와 정상 0건 결과를 UI 에서 구분.
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanSucceeded, setScanSucceeded] = useState(false);
  const [previousUser, setPreviousUser] = useState(user);
  const [previousAuthLoading, setPreviousAuthLoading] = useState(loading);
  if (previousUser !== user || previousAuthLoading !== loading) {
    setPreviousUser(user);
    setPreviousAuthLoading(loading);
    if (user && !loading) {
      setScanLoading(true);
      setScanError(null);
      setScanSucceeded(false);
    }
  }

  const fetchCandidates = useCallback(async () => {
    if (!user) return;
    setScanLoading(true);
    setScanError(null);
    try {
      const data = await fetchCandidateScan(user);
      setCandidates(data.candidates || []);
      setSettle(data.reconciliation || null);
      setStuck(data.stuckRetries);
      setScanned(data.scanned || 0);
      setRangeSince(data.rangeSince || '');
      setRangeUntil(data.rangeUntil || '');
      setScanSucceeded(true);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'unknown';
      const friendlyMsg = friendlyScanError(rawMsg);
      setScanError(friendlyMsg);
      setScanSucceeded(false);
      toast.error('스캔 실패: ' + friendlyMsg);
    } finally {
      setScanLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user || loading) return;
    let cancelled = false;
    void fetchCandidateScan(user)
      .then((data) => {
        if (cancelled) return;
        setCandidates(data.candidates || []);
        setSettle(data.reconciliation || null);
        setStuck(data.stuckRetries);
        setScanned(data.scanned || 0);
        setRangeSince(data.rangeSince || '');
        setRangeUntil(data.rangeUntil || '');
        setScanSucceeded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        const rawMsg = err instanceof Error ? err.message : 'unknown';
        const friendlyMsg = friendlyScanError(rawMsg);
        setScanError(friendlyMsg);
        setScanSucceeded(false);
        toast.error('스캔 실패: ' + friendlyMsg);
      })
      .finally(() => {
        if (!cancelled) setScanLoading(false);
      });
    return () => { cancelled = true; };
  }, [user, loading]);

  // 일괄 재전송은 "실패" 만 — "결과 미상" 은 다시 보내면 손님에게 두 번 갈 수 있어 자동 대상이 아니다(수신 확인 필요).
  const old = candidates.filter((c) => isOldCandidate(c, rangeUntil));
  const current = candidates.filter((c) => !old.includes(c));
  const failedCount = candidates.filter((c) => c.state === 'failed' && !c.pastTrip).length;
  const unknownCount = current.filter((c) => c.state === 'unknown').length;

  const handleReplayAll = async () => {
    if (!user || failedCount === 0) return;
    if (!confirm(`실패 ${failedCount}건의 미완료 단계를 재처리합니다(이미 완료된 단계는 처리기가 건너뜀). 결과 모름 ${unknownCount}건은 제외됩니다(손님이 받았는지 확인 필요). 진행할까요?`)) {
      return;
    }
    setReplayLoading(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-scan-suspect-bookings', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'Replay failed');
      const { replayed, failed, skipped } = json.data as { replayed: number; failed: number; skipped?: number };
      // 🔴 0건 재전송을 "성공" 으로 보이지 않는다. skipped = 실행 직전 상태가 바뀌어 보내지 않은 건(실패 아님).
      if (replayed > 0) toast.success(`${replayed}건 재전송 완료${failed > 0 ? ` · ${failed}건 미완료` : ''}`);
      else if (failed > 0) toast.error(`재전송 ${failed}건 모두 미완료 — 단계 상태를 확인하세요`);
      else if (skipped) toast.info(`재전송 대상 0건 — 실행 직전 상태가 바뀐 ${skipped}건은 건너뜀`);
      else toast.info('재전송 대상 0건');
      // 재스캔 — 완료로 판정된 booking 은 후보에서 빠진다
      void fetchCandidates();
    } catch (err) {
      toast.error('Replay 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setReplayLoading(false);
    }
  };

  // 보내는 중이거나 다시 읽는 중에는 같은 예약을 또 보내지 않는다. 화면이 다시 그려지기 전의 두 번째 누름은 ref 가 막는다.
  const sending = useRef(false);
  const [replaying, setReplaying] = useState(false);
  const locked = scanLoading || replayLoading || replaying;

  const handleReplayOne = async (b: Pick<SuspectBooking, 'bookingId' | 'bookingRef' | 'state'>) => {
    const { bookingId } = b;
    if (!user || locked || sending.current) return;
    // 결과 미상 = 보냈는지 모르거나 기록이 아예 없다. 격리 마커가 있는 단계만 처리기가 막고,
    //   기록이 없는 단계는 실제로 발송된다 → 고객 수신 여부를 확인한 뒤에만.
    if (b.state === 'unknown' && !confirm(
      `${b.bookingRef || bookingId} 고객 수신 여부를 확인했나요?\n\n기록이 없는 일(확인 메일 등)은 실제로 다시 나가서 손님이 두 번 받을 수 있습니다.\n\n진행할까요?`,
    )) {
      return;
    }
    sending.current = true;
    setReplaying(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-replay-booking-notifications', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bookingId }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'Replay failed');
      // replayed = 처리기가 의미상 완료를 돌려줬을 때만 true — 아니면 "완료" 라고 하지 않는다.
      if (json.data.replayed) toast.success(`${bookingId.slice(0, 12)}… 알림 재전송 완료`);
      else if (json.data.reason === 'ALREADY_COMPLETE') toast.info(`${bookingId.slice(0, 12)}… 이미 처리 완료 — 재처리하지 않았습니다`);
      else toast.warning(`${bookingId.slice(0, 12)}… 재처리 미완료(${json.data.outcome}) — 단계 상태·고객 수신을 확인하세요`);
      void fetchCandidates();
    } catch (err) {
      toast.error('Replay 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      sending.current = false;
      setReplaying(false);
    }
  };

  const replayAll = (
    <button
      type="button"
      onClick={handleReplayAll}
      disabled={locked}
      className="flex min-h-[44px] items-center gap-2 rounded-lg bg-violet-600 px-4 text-white text-sm font-bold rounded-lg hover:opacity-90 disabled:opacity-50"
    >
      {replayLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
      {replayLoading ? '재처리 중...' : `실패 ${failedCount}건 미완료 단계 재처리`}
    </button>
  );

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-[#111318] text-slate-300">로딩...</div>;
  }

  /** 자리가 다 차서 멈춘 예약: 받을지 정한다. 받으면 손님께 확인 메일이 나가므로 경고와 확인 창을 늘 함께 둔다. */
  const seatChoice = (s: StuckRetry, onPress?: () => void) => s.seatFull && (
    <div className="mt-2">
      <p className="mb-2 text-amber-200">그 시간 자리가 찼거나, 결제하는 사이 시간대를 닫아서 멈춰 둔 예약입니다. 손님은 결제했고 확인 메일은 아직 안 나갔습니다. 받을 수 없으면 모든 예약 화면에서 환불하세요.</p>
      <button
        type="button"
        disabled={locked}
        onClick={() => { if (confirm('자리가 찼거나 닫은 시간의 예약입니다. 받으면 손님에게 확인 메일이 나갑니다.\n\n이 예약을 받을까요?')) { if (onPress) onPress(); void handleReplayOne({ bookingId: s.bookingId, bookingRef: null, state: 'failed' }); } }}
        className="flex min-h-[44px] items-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-bold text-white hover:opacity-90 disabled:opacity-50"
      >
        <Send className="h-4 w-4" /> 이 예약 받기
      </button>
    </div>
  );

  if (short) {
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100">
        <Toaster position="top-center" richColors />
        <AdminPageHeader title="정산과 복구" onRefresh={fetchCandidates} refreshing={scanLoading} />
        <main className="cs-main">
          {scanError && <ShortWarn>못 읽었어요. 없다는 뜻이 아니에요. {scanError}</ShortWarn>}
          {scanSucceeded && !scanError ? (
            <ShortReconciliation current={current} old={old} stuck={stuck} settle={settle} scanned={scanned} failedCount={failedCount} bulk={replayAll}
              range={`${rangeSince ? kstDay(rangeSince) : '-'} ~ ${rangeUntil ? kstDay(rangeUntil) : '-'}`}
              missingOf={(b) => (b.missingSteps || []).map((step) => STEP_LABELS[step] || step).join(', ')}
              statusOf={(status) => (BOOKING_STATUS_LABELS[status] ? BOOKING_STATUS_LABELS[status] : status)}
              seatOf={seatChoice}
              detailOf={(b, onPress) => <CandidateCard b={b} locked={locked} onReplay={() => { onPress(); void handleReplayOne(b); }} />} />
          ) : <div className="cs-empty">{scanLoading ? '예약을 살펴보는 중이에요.' : '위의 새로고침을 눌러 다시 읽어 주세요.'}</div>}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] pb-6 text-slate-100">
      <Toaster position="top-center" richColors />
      <AdminPageHeader title="정산과 복구" onRefresh={fetchCandidates} refreshing={scanLoading} />
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-4">
        <p className="text-[13px] leading-5 text-slate-300">
          확인 메일이나 적립이 빠진 예약을 찾아 다시 보내고, 예상 금액으로 받은 예약을 정산합니다.
        </p>

        {/* 스캔 헤더 */}
        <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-300" />
              <h2 className="text-lg font-bold text-white">빠진 처리가 있는 예약</h2>
            </div>
          </div>
          {scanSucceeded && <div className="text-xs text-slate-300 mb-4 space-y-0.5">
            {/* 2026-10-23 (PR-4): 판정 = 처리기 필수 단계(시트·확인메일·적립) 기록 + 재시도 문서. 텔레그램은 따로 표시. provider 무관. */}
            <p>확정된 최근 예약 {scanned}건 중 시트 기록·확인 메일·적립이 <b>실패</b>했거나 <b>결과를 알 수 없는</b> 예약입니다. 만든 지 24시간이 안 된 처리 중 예약과 시험 결제는 뺐습니다.</p>
            <p>기간: {rangeSince ? kstDay(rangeSince) : '-'} ~ {rangeUntil ? kstDay(rangeUntil) : '-'}</p>
            <p>지금 볼 예약 <strong>{current.length}건</strong> (실패 {failedCount} · 결과 모름 {unknownCount}){old.length > 0 && <> · 지난 예약 {old.length}건</>}</p>
          </div>}

          {/* 다시 읽지 못했으면 옛 후보로 일괄 재처리하지 않는다. */}
          {scanSucceeded && !scanError && failedCount > 0 && (
            replayAll
          )}
        </div>

        {/* 후보 리스트 */}
        <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] overflow-hidden">
          {scanLoading ? (
            <div className="p-12 text-center text-slate-400 text-sm">스캔 중...</div>
          ) : scanError ? (
            // 2026-05-04: 쿼리 실패 — 빈 결과 메시지 대신 명시적 에러 + 새로고침 가이드.
            <div className="p-12 text-center">
              <AlertTriangle className="w-10 h-10 text-amber-300 mx-auto mb-3" />
              <p className="text-sm text-amber-200 font-bold mb-1">스캔 실패</p>
              <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">{scanError}</p>
            </div>
          ) : !scanSucceeded ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              오른쪽 위 새로고침을 눌러 확인을 시작하세요.
            </div>
          ) : candidates.length === 0 ? (
            // 조회 한도 안의 결과일 뿐 — "모두 정상" 이라고 단정하지 않는다.
            <div className="p-12 text-center text-slate-400 text-sm">
              조회 {scanned}건 중 재전송 후보 0건
            </div>
          ) : (
            <>
              {current.length === 0 ? (
                <p className="p-5 text-sm text-slate-300">지금 다시 보낼 예약은 없습니다.</p>
              ) : (
                <ul className="divide-y divide-white/[0.08]" data-testid="current-candidates">
                  {current.map((b) => <CandidateCard key={b.bookingId} b={b} locked={locked} onReplay={() => handleReplayOne(b)} />)}
                </ul>
              )}
              {old.length > 0 && (
                <details className="border-t border-white/[0.08]" data-testid="old-candidates">
                  <summary className="flex min-h-[52px] cursor-pointer items-center px-5 text-sm font-bold text-slate-200">지난 예약 {old.length}건 보기 <ChevronDown className="ml-1 h-4 w-4 text-slate-400" /></summary>
                  <p className="px-5 pb-3 text-[13px] leading-5 text-slate-300">
                    2026년 7월 26일 전에는 결제 뒤 처리가 서버 문제로 돌지 않아 확인 메일·시트·적립 기록이 없습니다. 이용일이 지난 예약은 손님에게 메일이 가지 않게 다시 보내기를 막았습니다.
                  </p>
                  <ul className="divide-y divide-white/[0.08] border-t border-white/[0.08]">
                    {old.map((b) => <CandidateCard key={b.bookingId} b={b} locked={locked} onReplay={() => handleReplayOne(b)} />)}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>

        {/* 운영센터의 "예약 후속처리 N건" 이 가리키는 예약. */}
        {scanSucceeded && !scanError && !stuck && (
          <p className="text-[13px] text-amber-200">멈춘 후속처리를 확인하지 못했습니다. 0건이라는 뜻이 아닙니다.</p>
        )}
        {scanSucceeded && !scanError && stuck && stuck.length > 0 && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#181b22] p-5" data-testid="stuck-retries">
            <h2 className="mb-1 text-lg font-bold text-white">멈춘 후속처리 {stuck.length}건</h2>
            <p className="mb-3 text-[13px] leading-5 text-slate-300">결제 뒤 메일·시트·적립 처리가 저절로 다시 되지 않는 예약입니다. 모든 예약 화면에서 예약 상태를 확인하세요.</p>
            <ul className="divide-y divide-white/[0.08] text-[13px] leading-5 text-slate-300">
              {stuck.map((s) => (
                <li key={s.bookingId} className="py-3">
                  <p className="text-[15px] font-bold text-white">
                    {s.bookingFound ? (s.productLabel ? s.productLabel : '상품 기록 없음') : '예약 기록을 찾지 못했습니다'}
                    {s.isTest && <span className="ml-2 text-xs font-bold text-amber-300">시험 결제</span>}
                  </p>
                  <p>{s.bookingStatus ? `${BOOKING_STATUS_LABELS[s.bookingStatus] ? BOOKING_STATUS_LABELS[s.bookingStatus] : s.bookingStatus} · ` : ''}이용일 {s.tourDate ? s.tourDate : '없음'}{s.updatedAt ? ` · 멈춘 날 ${kstDay(s.updatedAt)}` : ''}</p>
                  <p className="font-mono text-xs text-slate-400 [overflow-wrap:anywhere]">{s.bookingId}</p>
                  {seatChoice(s)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* 정산 필요 — 알림 상태와 무관(알림이 정상이어도 여기 남는다). */}
        {scanSucceeded && !scanError && (
          <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] p-5" data-testid="reconciliation-section">
            <h2 className="text-lg font-bold text-white mb-1">정산할 예약</h2>
            <p className="text-xs text-slate-300 mb-3">추정가 결제 등 사후 정산 대상 — 조회 {scanned}건 기준, 알림 상태와 무관</p>
            {settle === null ? (
              <p className="text-sm text-amber-200">정산할 예약을 확인하지 못했습니다. 0건이라는 뜻이 아닙니다.</p>
            ) : reconciliation.length === 0 ? (
              <p className="text-sm text-slate-400">조회 {scanned}건 중 정산 대상 0건</p>
            ) : (
              <ul className="divide-y divide-white/[0.08] text-sm">
                {reconciliation.map((b) => (
                  <li key={b.bookingId} className="py-2 flex flex-wrap items-center gap-3">
                    <span className="text-xs font-mono text-slate-300">{b.bookingRef || b.bookingId.slice(0, 12)}</span>
                    <span>{b.productLabel}</span>
                    <span className="text-xs text-slate-300">{b.tourDate || '-'}</span>
                    <span className="font-bold text-emerald-300">₩{(b.amountKRW || 0).toLocaleString('ko-KR')}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* 가이드 */}
        <div className="bg-white/[0.04] rounded-xl p-4 text-xs text-slate-200 space-y-1">
          <p className="font-bold">사용 방법</p>
          <ul className="list-disc pl-5 space-y-0.5">
            <li><b>실패</b>: 끝나지 않은 일만 다시 합니다. 이미 끝난 일은 건너뜁니다.</li>
            <li><b>결과 모름</b>: 보냈는지 기록이 없습니다. 다시 보내면 메일이 두 번 갈 수 있어, 손님이 받았는지 먼저 확인하세요. 한꺼번에 다시 하기에서는 빠집니다.</li>
            <li><b>지난 예약</b>: 접어 둡니다. 이용일이 지난 예약은 다시 보내지지 않습니다.</li>
            <li><b>정산 필요</b>: 예상 금액으로 받은 차터 예약입니다. 운행한 거리나 시간이 예상과 10% 넘게 다르면 직접 정산합니다(딱 10%는 정산 없음, 운행 뒤 1영업일 안, 내역서 먼저). 카드에 없는 곳의 하루 투어를 최저 요금(9인승 343,200원, 부산 쪽 출발 450,000원)으로 받았으면 짧게 운행해도 환불하지 않습니다. 2026-12-14 동의문 개정 전 판으로 동의한 예약은 10% 언저리에서 손님에게 유리하게 정산합니다.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
