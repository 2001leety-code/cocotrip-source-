/** 예약 표를 누르면 아래에서 올라오는 한 장. 동선, 금액, 할 수 있는 일을 모두 여기서 본다. */
import { lazy, Suspense, useState } from 'react';
import { useTapRest } from '@/components/mood/moodCalm';
import { MoodHoldButton, MoodSheet, MoodStamp } from '@/components/mood/moodMotion';
import {
  bookingAmount, bookingFlow, bookingServiceTitle, cleanStops, clockLabel, formatBalance, googleDirectionsUrl, moodDateParts, naverDirectionsUrl, shortPlace,
  type MoodBooking, type MoodData,
} from '@/components/mood/moodPortalData';
import type { SettlementMode } from '@/components/mood/MoodSettlementEditor';
import { hasMoodBookingStarted } from '@/lib/moodBookingDates';
import { formatKRW } from '@/lib/moodPricing';
import { formatMoodRouteScheduleStopSummary, normalizeMoodRouteSchedule } from '@/lib/moodRouteSchedule';

const MoodSettlementEditor = lazy(() => import('@/components/mood/MoodSettlementEditor').then((m) => ({ default: m.MoodSettlementEditor })));
const MoodSettlementApprovalPanel = lazy(() => import('@/components/mood/MoodSettlementEditor').then((m) => ({ default: m.MoodSettlementApprovalPanel })));
const WAIT = <p className="mp-under">불러오는 중…</p>;

export function MoodBookingSheet({
  booking: b, data, cancelling, cancelled, cancelError, notice, onClose, onCancel, onChange, onReceipt, onShare, onCopy, onSettled,
}: {
  booking: MoodBooking; data: MoodData; cancelling: boolean; cancelled: boolean; cancelError: string | null; notice: string | null;
  onClose: () => void; onCancel: () => void; onChange: () => void; onReceipt: () => void; onShare: () => void; onCopy: () => void;
  onSettled: (text: string) => Promise<void> | void;
}) {
  const [settlement, setSettlement] = useState<SettlementMode | null>(null);
  const [asking, setAsking] = useState(false);
  const rested = useTapRest(String(asking), 'money');
  const viewer = { isAdmin: data.isAdmin, canApprove: Boolean(data.canApproveSettlement) };
  const flow = bookingFlow(b, viewer);
  const completed = b.status === 'completed';
  const bd = completed && b.finalBreakdown ? b.finalBreakdown : b.breakdown;
  const stops = cleanStops(bd);
  const bookingRouteSchedule = Array.isArray(b.routeSchedule)
    ? normalizeMoodRouteSchedule(b.routeSchedule, stops.length, b.startTime)
    : null;
  const { month, day, weekday } = moodDateParts(b.date);
  const started = hasMoodBookingStarted(b.date, b.startTime);
  const canCancel = b.status === 'confirmed' && !flow.hasOpenSettlementProposal && !flow.hasOpenBookingChange && (data.isAdmin || !started);
  const title = stops.length > 1 ? `${shortPlace(stops[0])} → ${shortPlace(stops[stops.length - 1])}` : bookingServiceTitle(b);
  const proposal = flow.hasOpenBookingChange && b.bookingChangeApproval
    ? b.bookingChangeApproval.amountKRW
    : flow.hasOpenSettlementProposal && b.settlementApproval ? b.settlementApproval.finalAmountKRW : null;

  return (
    <MoodSheet label={`${month}월 ${day}일 ${b.startTime} 예약`} locked={cancelling || cancelled} onClose={onClose}>
      <div className={`mp-stub ${cancelled ? 'mp-hit' : ''}`}>
        <div className="mp-stub-head">
          <div className="mp-stub-date"><u>{month}월 {weekday}</u><span className="mp-sign-font">{day}</span></div>
          <div style={{ minWidth: 0 }}>
            <h3>{title}</h3>
            <p>{clockLabel(b.startTime)}, {bookingServiceTitle(b)}</p>
          </div>
        </div>
        {cancelled && <MoodStamp className="mp-stamp-top">취소</MoodStamp>}
        {(flow.label || b.influencerName || b.note) && (
          <p style={{ marginTop: 12, fontSize: 15, fontWeight: 600, lineHeight: 1.5 }}>
            {flow.label && <b className={flow.hot ? 'mp-bad' : 'mp-ok'} style={{ display: 'block' }}>{flow.label}</b>}
            {b.influencerName && <span style={{ display: 'block' }}>타는 분 {b.influencerName}</span>}
            {b.note && <span style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{b.note}</span>}
          </p>
        )}
        {stops.length > 0 && (
          <>
            <div className="mp-perf" />
            <ol className="mp-stops">
              {stops.map((stop, i) => (
                <li key={`${stop}-${i}`}>
                  {stop}
                  {bookingRouteSchedule && <small>{formatMoodRouteScheduleStopSummary(bookingRouteSchedule[i], i, stops.length)}</small>}
                </li>
              ))}
            </ol>
          </>
        )}
        <div className="mp-perf" />
        {bd && bd.baseKRW != null && <div className="mp-line"><span>기본</span><span>{formatKRW(bd.baseKRW)}</span></div>}
        {!!bd?.distanceSurchargeKRW && <div className="mp-line"><span>거리{bd.km ? ` ${bd.km}km` : ''}</span><span>+{formatKRW(bd.distanceSurchargeKRW)}</span></div>}
        {!!bd?.tollKRW && <div className="mp-line"><span>톨비</span><span>+{formatKRW(bd.tollKRW)}</span></div>}
        <div className="mp-line is-sum"><span>{completed ? '최종 금액' : '예약 금액'}</span><span>{formatKRW(bookingAmount(b))}</span></div>
        {proposal !== null && <div className="mp-line mp-bad"><span>새로 제안된 금액 (아직 잔액 미반영)</span><span>{formatKRW(proposal)}</span></div>}
        {typeof b.runningBalanceKRW === 'number' && <div className="mp-line mp-dim" style={{ fontSize: 14 }}><span>{completed ? '정산 후 잔액' : b.balanceAfterChange ? '변경 직후 잔액' : '예약 직후 잔액'}</span><span>{formatBalance(b.runningBalanceKRW)}</span></div>}
        {completed && (
          <div style={{ marginTop: 8, fontSize: 14, fontWeight: 600, lineHeight: 1.55 }} className="mp-dim">
            <p className="mp-ok">정산 완료 · 실제 {b.actualHours || '?'}시간 · {Number(bd?.km || 0).toLocaleString('ko-KR')}km · 톨비 {formatKRW(Number(bd?.tollKRW || 0))}</p>
            <p>예약 {formatKRW(b.amountKRW)} → 최종 {formatKRW(bookingAmount(b))}
              {typeof b.adjustmentKRW === 'number' && b.adjustmentKRW !== 0 && ` (${b.adjustmentKRW > 0 ? '+' : '−'}${formatKRW(Math.abs(b.adjustmentKRW))})`}</p>
            {bd?.distanceSource === 'manual' && typeof bd.actualTotalKm === 'number' && typeof bd.excludedKm === 'number' && <p>거리 {bd.actualTotalKm}km − 제외 {bd.excludedKm}km = 정산 {bd.km}km</p>}
            {!!b.correctionCount && <p className="mp-bad">정정 {b.correctionCount}회{b.lastCorrectionReason ? ` · ${b.lastCorrectionReason}` : ''}</p>}
          </div>
        )}
      </div>

      {notice && <p className="mp-under mp-ok" role="status">{notice}</p>}
      {flow.awaitingOperator && <p className="mp-note"><b>운행 완료 · 운영자 정산 대기</b><br />실제 이용 내역과 최종 금액을 운영자가 확인하고 있습니다.</p>}

      {(settlement || b.settlementApproval) && (
        <div className="mp-tool">
          <Suspense fallback={WAIT}>
            {settlement && (
              <MoodSettlementEditor key={`${b.id}-${settlement}-${b.revision || 0}`} booking={b} mode={settlement} onClose={() => setSettlement(null)}
                onCompleted={async (text) => { setSettlement(null); await onSettled(text); }} />
            )}
            {b.settlementApproval && (
              <MoodSettlementApprovalPanel booking={b} isAdmin={data.isAdmin} canApproveSettlement={viewer.canApprove}
                onEdit={(mode: SettlementMode) => setSettlement(mode)}
                onResponded={async (text) => { setSettlement(null); await onSettled(text); }} />
            )}
          </Suspense>
        </div>
      )}

      <div className="mp-acts">
        {flow.canSettle && !settlement && <button type="button" className="mp-act mp-b is-main" onClick={() => setSettlement('initial')}>실제 이용 정산</button>}
        {flow.hasOpenBookingChange && b.status === 'confirmed' && (
          <button type="button" className={`mp-act mp-b ${flow.myTurn ? 'is-main' : 'is-dark is-wide'}`} onClick={onChange}>{data.isAdmin ? '변경 확인 대기 보기' : viewer.canApprove ? '변경 금액 확인' : '변경 제안 보기'}</button>
        )}
        <button type="button" className="mp-act mp-b" onClick={onShare}>동선표<br />보내기</button>
        {b.status === 'confirmed' && !flow.hasOpenSettlementProposal && !flow.hasOpenBookingChange && <button type="button" className="mp-act mp-b" onClick={onChange}>예약 내용<br />바꾸기</button>}
        <button type="button" className="mp-act mp-b" onClick={onReceipt}>영수증</button>
        <button type="button" className="mp-act mp-b" onClick={onCopy}>같은 내용으로<br />새 예약</button>
        {stops.length > 0 && <a className="mp-act mp-b" href={naverDirectionsUrl(bd)} target="_blank" rel="noopener noreferrer">네이버 지도</a>}
        {stops.length > 0 && <a className="mp-act mp-b" href={googleDirectionsUrl(bd)} target="_blank" rel="noopener noreferrer">구글 지도</a>}
        {data.isAdmin && completed && b.serviceType !== 'airport' && !flow.hasOpenSettlementProposal && !settlement && (
          <button type="button" className="mp-act mp-b mp-bad" onClick={() => setSettlement('correction')}>정산 정정</button>
        )}
      </div>

      {canCancel && !cancelled && (asking ? (
        <div className="mp-confirm">
          이 예약을 취소하면 <b>{formatKRW(b.amountKRW)}</b>이 잔액으로 환불됩니다. 배차도 함께 취소돼요. 되돌릴 수 없습니다.
          {started && <b style={{ display: 'block', marginTop: 4 }}>이미 시작 시각이 지난 예약이에요. 실제로 운행했는지 먼저 확인해 주세요.</b>}
          <div className="mp-two">
            <button type="button" className="mp-b is-red" disabled={cancelling} onClick={() => { if (rested()) onCancel(); }}>{cancelling ? '취소 중…' : '진짜 취소하기'}</button>
            <button type="button" className="mp-b" disabled={cancelling} onClick={() => setAsking(false)}>그대로 두기</button>
          </div>
        </div>
      ) : (
        <>
          {started && <p className="mp-note is-stop"><b>이미 시작 시각이 지난 예약이에요.</b> 실제로 운행했는지 먼저 확인해 주세요.</p>}
          <MoodHoldButton label="꾹 누르면 예약이 취소돼요" busyLabel="취소하는 중…" busy={cancelling} onDone={onCancel} onAsk={() => setAsking(true)} />
          <p className="mp-under">취소하면 {formatKRW(b.amountKRW)}이 그대로 돌아와요. 배차도 함께 취소돼요.</p>
          <p style={{ textAlign: 'center' }}><button type="button" className="mp-link" onClick={() => setAsking(true)}>길게 누르기 어려워요</button></p>
        </>
      ))}
      {cancelError && <p className="mp-under mp-bad" role="alert">{cancelError}</p>}
    </MoodSheet>
  );
}
