import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import type { PaymentAct, PendingBooking, StatusFilter } from '@/pages/AdminPayments';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StaleNote } from '@/components/admin/StaleNote';
import { GoButton, HoldButton, Stamp } from '@/components/glance/Feel';
import { ReadSheet, Sheet } from '@/components/glance/Sheet';
import { AllClear, NotSure, PagedRows, ShortFacts, ShortLead, ShortNote, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { productName } from '@/lib/controlGlance';
import { jobOf, useJobsTurn, useAct } from '@/lib/jobs';
import { DONE_MS } from '@/lib/openedRow';
import { plainTrouble } from '@/lib/plainTrouble';
import type { LiveState } from '@/lib/watchFresh';

const WORD: Record<string, { word: string; tone: ShortTone }> = {
  AWAITING_VERIFICATION: { word: '입금 대기', tone: 'warn' }, CONFIRMED: { word: '결제 완료', tone: 'plain' }, REFUNDED: { word: '환불', tone: 'quiet' }, REFUND_FAILED: { word: '환불 실패', tone: 'bad' }, CANCELED: { word: '취소', tone: 'quiet' },
};
const day = (ts?: { toMillis(): number }) => { const ms = ts?.toMillis(); if (!ms) return '때\n모름'; const iso = new Date(ms + 9 * 3_600_000).toISOString(); return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}\n${iso.slice(11, 16)}`; };
const won = (n: number) => `₩${n.toLocaleString('ko-KR')}`;

/** 취소는 됐는데 돈은 태윤 님이 직접 보내야 하는 예약. 취소 갈래에 묻히지 않게 말을 다르게 한다. */
const owed = (b: PendingBooking) => b.status === 'CANCELED' && b.refundSource === 'manual-pending';
/** PayPal 이 아니라 직접 돌려줘야 했던 환불. 보냈는지는 기록에 없다. */
const byHandRefund = (b: PendingBooking) => b.status === 'REFUNDED' && b.refundSource === 'manual' && b.priceKRW > 0;
const wordOf = (b: PendingBooking) => (byHandRefund(b) ? { word: '환불, 직접 송금', tone: 'warn' as ShortTone } : owed(b) ? { word: '송금 확인할 것', tone: 'bad' as ShortTone } : WORD[b.status] ? WORD[b.status] : { word: b.status, tone: 'plain' as ShortTone });
const payJob = (b: PendingBooking) => `pay:${b.id}:${b.status}`;
/** 됐는데 목록만 아직 옛것인 예약은 옛 상태로 부르지 않는다. 끝난 송금을 또 하라고 하면 두 번 나간다. */
const nameOf = (b: PendingBooking) => {
  const job = jobOf(payJob(b));
  if (!job) return wordOf(b);
  if (job.state === 'done' && job.keep === undefined) return { word: '방금 마침', tone: 'quiet' as ShortTone };
  // 적는 중이거나 답을 못 받았으면 이미 보낸 돈일 수 있다. '송금할 것'이라고 하지 않는다.
  if (job.state === 'done' || owed(b)) return { word: '보냈는지 확인', tone: 'warn' as ShortTone };
  return job.state === 'unsure' ? { word: '됐는지 확인', tone: 'warn' as ShortTone } : wordOf(b);
};
const todo = (b: PendingBooking) => !jobOf(payJob(b)) && (b.status === 'AWAITING_VERIFICATION' || b.status === 'REFUND_FAILED' || owed(b));
const LEAD: Record<StatusFilter, string> = { AWAITING_VERIFICATION: '확인을 기다려요', CONFIRMED: '받았어요', REFUNDED: '환불한 예약의 값', CANCELED: '취소한 예약의 값', all: '모두 더한 값' };

type Step = 'look' | 'paid' | 'refund' | 'cancel' | 'sent';
/** 시키는 동안과 도장을 찍은 뒤에 보일, 누를 때의 영수증. 서버가 답보다 먼저 목록을 바꿔도 창이 바뀌거나 사라지지 않는다. */
interface Held { b: PendingBooking; stamp?: string; /** 돈은 직접 돌려줘야 한다 */ byHand?: number }

/** 한 예약의 창: 종이 영수증 한 장, 그 아래 할 일 하나. 돈이 움직이는 일은 한 걸음 더 들어가 다시 보고, 꾹 눌러야 된다. */
function Receipt({ b, held, onHold, tags, locked, timeOf, onAct, onCheck, onClose }: {
  b: PendingBooking; held: Held | null; onHold: (held: Held | null) => void; tags: string[]; locked: boolean; timeOf: (ts?: { toMillis(): number }) => string; onAct: PaymentAct; onCheck: (b: PendingBooking) => Promise<boolean>; onClose: () => void;
}) {
  const [picked, setStep] = useState<Step>('look');
  const [text, setText] = useState('');
  const [amount, setAmount] = useState('');
  // 상태까지 이름표에 넣는다. 상태가 바뀐 것을 읽으면 그 상태에서 할 일은 새 일이다.
  const job = payJob(b);
  const { busy, unsure, finished, kept, error, run, forget } = useAct(job, true);
  const stamp = held && held.stamp ? held.stamp : '';
  // 확인하는 사이 다른 곳에서 상태가 바뀌었으면, 이제 할 수 없는 일의 걸음에 머물지 않는다.
  const can: Record<Step, boolean> = { look: true, paid: b.status === 'AWAITING_VERIFICATION', cancel: b.status === 'AWAITING_VERIFICATION', refund: b.status === 'CONFIRMED', sent: owed(b) };
  const step: Step = stamp || finished || !can[picked] ? 'look' : picked;
  const moved = !stamp && !finished && picked !== 'look' && !can[picked];
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('');
  const sum = Number(amount);
  const tooMuch = (b.priceKRW > 0 || tags.some((tag) => tag.startsWith('무료 쿠폰'))) && sum > b.priceKRW;
  const badSum = !amount.trim() || !Number.isFinite(sum) || sum <= 0 || tooMuch;
  const go = (next: Step) => { forget(); setText(''); setAmount(String(b.priceKRW)); setStep(next); };
  const act = async (done: string, ...args: Parameters<PaymentAct>) => {
    if (locked) return;
    let byHand = false;
    onHold({ b });
    const did = await run(async () => { const result = await onAct(...args); byHand = picked === 'refund' && result.byHand === true; return byHand ? { ...result, keep: sum } : result; });
    if (did && did.ok) { onHold({ b, stamp: byHand ? '환불 기록만' : done, byHand: byHand ? sum : undefined }); setStep('look'); } else onHold(null);
  };
  const copy = () => { void navigator.clipboard.writeText(b.bookingRef).then(() => { setCopied('yes'); window.setTimeout(() => setCopied(''), 1500); }, () => setCopied('no')); };
  const close = () => { if (!busy) onClose(); };
  const shut = (word = '닫기') => <button type="button" className="cg-button" disabled={busy} onClick={step === 'look' ? close : () => setStep('look')}>{word}</button>;
  const doubt = <NotSure job={job} onCheck={() => onCheck(b)}>됐는지 답을 못 받았어요. 두 번 되지 않게 잠가 뒀어요. 이 예약의 상태를 먼저 봐 주세요.</NotSure>;
  const trouble = unsure ? doubt : error ? <div role="alert" className="cs-warns"><p>안 됐어요. {plainTrouble(error)}</p></div> : null;
  const word = stamp ? '' : nameOf(b).word;

  return (
    <Sheet title={productName(b.productType)} onClose={close}>
      {step === 'look' && (
        <>
          <h2 className="cg-sheet-title">{productName(b.productType)}{word && <span className="ml-2 text-[14px] font-semibold text-slate-300">{word}</span>}</h2>
          <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
            <p className="cs-big">{won(b.priceKRW)}{b.priceUSD && <small>${b.priceUSD}</small>}</p>
            {tags.length > 0 && <p className="cs-tag mt-1">{tags.join(' · ')}</p>}
            <hr />
            <ShortFacts rows={[
              ['여행', [b.dateStart && b.dateEnd && b.dateEnd !== b.dateStart ? `${b.dateStart}부터 ${b.dateEnd}` : b.dateStart, b.passengers > 0 ? `${b.passengers}명` : ''].filter(Boolean).join(', ')],
              ['손님', b.customerEmail], ['전화', b.customerPhone], ['타는 곳', b.pickupLocation],
              ['예약번호', <button key="ref" type="button" className="inline-flex items-center gap-1.5 underline underline-offset-4" onClick={copy}>{b.bookingRef}{copied === 'yes' ? <Check className="h-3.5 w-3.5" aria-label="복사했어요" /> : <Copy className="h-3.5 w-3.5" aria-label="복사" />}</button>],
              ['', copied === 'no' ? '복사하지 못했어요. 길게 눌러 주세요.' : ''],
              ['환불', b.status === 'REFUNDED' ? `${timeOf(b.refundedAt)}, ${typeof b.refundedKRW === 'number' ? won(b.refundedKRW) : '금액 확인 필요'}${b.refundReason ? `, ${b.refundReason}` : ''}` : ''],
              ['취소 이유', b.status === 'CANCELED' ? b.cancelReason : ''],
            ]} />
            <details className="cs-tag">
              <summary className="flex min-h-[44px] cursor-pointer items-center underline underline-offset-4">더 보기</summary>
              <ShortFacts rows={[
                ['신고한 때', timeOf(b.createdAt)], ['확인한 때', timeOf(b.confirmedAt)], ['PayPal 거래', b.paypalTransactionId], ['손님 말', b.language && b.language !== 'ko' ? b.language.toUpperCase() : ''],
                ['PayPal 기록', b.rawCapturePayload ? [b.rawCapturePayload.payer?.email_address, b.rawCapturePayload.amount?.value ? `$${b.rawCapturePayload.amount.value}` : '', b.rawCapturePayload.captureID].filter(Boolean).join(' · ') : ''],
                ['PayPal 링크', b.paypalMeUrl ? <a key="link" href={b.paypalMeUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">열기</a> : ''],
              ]} />
            </details>
            {stamp && <Stamp text={stamp} tone={stamp === '입금 확인' ? 'done' : 'back'} />}
          </div>
          {held && held.byHand !== undefined && <div role="alert" className="cs-warns"><p>돈은 아직 안 나갔어요. 기록과 손님 메일만 됐어요.</p><p>PayPal에서 {won(held.byHand)}을 직접 돌려주세요. 이미 보내셨으면 닫으셔도 돼요.</p></div>}
          {moved && <div role="alert" className="cs-warns"><p>그사이 이 예약의 상태가 바뀌었어요. 지금 상태를 보고 다시 골라 주세요.</p></div>}
          {!stamp && unsure && doubt}
          {!stamp && finished && (b.status === 'AWAITING_VERIFICATION' || b.status === 'CONFIRMED' || owed(b)) && <div role={kept === undefined ? 'status' : 'alert'} className="cs-warns">{kept !== undefined && <><p>사이트는 돈을 보내지 않았어요. 기록과 손님 메일만 됐어요.</p><p>이미 보내셨을 수 있으니 이체 내역부터 봐 주세요. 안 보내셨으면 {won(kept)}을 직접 돌려주세요.</p></>}<p>{kept === undefined ? '방금 마친 예약이에요. ' : ''}목록이 새 상태로 바뀌기를 기다려요. 여기서 다시 누르실 것은 없어요.</p></div>}
          {!stamp && byHandRefund(b) && <div className="cs-warns"><p>사이트가 돈을 보내지 않은 환불이에요. 기록과 손님 메일만 나갔어요.</p><p>{typeof b.refundedKRW === 'number' ? won(b.refundedKRW) : '환불할 돈'}을 직접 돌려주셨는지 PayPal이나 이체 내역에서 봐 주세요.</p></div>}
          {!stamp && !finished && b.status === 'AWAITING_VERIFICATION' && <div className="cs-warns"><p>입금 확인을 누르면 예약이 확정되고 손님께 영수증과 플랜 메일이 바로 나가요.</p></div>}
          {!stamp && !finished && b.status === 'CONFIRMED' && <div className="cs-warns"><p>PayPal 결제 번호가 있으면: 환불하는 즉시 돈이 실제로 돌아가요. PayPal에서 따로 환불하지 마세요.</p><p>결제 번호가 없으면: 기록과 손님 메일만 나가요. 돈은 PayPal에서 직접 돌려주셔야 해요.</p></div>}
          {!stamp && !finished && owed(b) && <div className="cs-warns"><p>{unsure ? '송금했다고 적혔는지 몰라요. 다시 보내지 마세요.' : '직접 송금했다는 기록이 아직 없어요.'} 이미 보내셨을 수 있으니 이체 내역부터 봐 주세요.</p>{!unsure && <p>보내신 것이 맞으면 눌러 주세요. 누르면 손님께 환불 완료 메일이 나가요. 돈은 여기서 나가지 않아요.</p>}</div>}
          <div className="cs-acts">
            {shut()}
            {!stamp && !unsure && !finished && b.status === 'AWAITING_VERIFICATION' && <button type="button" className="cg-button" disabled={locked} onClick={() => go('cancel')}>취소</button>}
            {!stamp && !unsure && !finished && b.status === 'AWAITING_VERIFICATION' && <GoButton className="flex-[1.7]" disabled={locked} onClick={() => go('paid')}>입금 확인</GoButton>}
            {!stamp && !unsure && !finished && b.status === 'CONFIRMED' && <button type="button" className="cg-button is-minor" disabled={locked} onClick={() => go('refund')}>환불하기</button>}
            {!stamp && !unsure && !finished && owed(b) && <GoButton className="flex-[1.7]" disabled={locked} onClick={() => go('sent')}>직접 송금했어요</GoButton>}
          </div>
        </>
      )}
      {step === 'paid' && (
        <div className="cs-step-in">
          <h2 className="cs-ask">{won(b.priceKRW)}, 받은 것이 맞나요?</h2>
          <p className="cg-why mt-1">{productName(b.productType)}, {b.customerEmail}, {b.bookingRef}</p>
          <label className="cs-input">PayPal 거래 번호 (없으면 비워 두세요)<input value={text} disabled={busy} onChange={(event) => setText(event.target.value)} autoCapitalize="characters" autoComplete="off" /></label>
          <div className="cs-warns"><p>예약이 확정되고, 손님께 영수증과 플랜 메일이 바로 나가요. 텔레그램에도 알림이 가요.</p></div>
          {trouble}
          <div className="cs-acts">{shut('뒤로')}{!unsure && <GoButton className="flex-[1.7]" busy={busy} busyText="확인하는 중" disabled={locked} onClick={() => { void act('입금 확인', b.bookingRef, 'mark-paid', { paypalTransactionId: text.trim() || undefined }); }}>네, 받았어요</GoButton>}</div>
        </div>
      )}
      {step === 'refund' && (
        <div className="cs-step-in">
          <h2 className="cs-ask">얼마를 돌려줄까요?</h2>
          <p className="cg-why mt-1">{productName(b.productType)}, {b.customerEmail}, {b.bookingRef}. 전액은 {won(b.priceKRW)}이에요.</p>
          <label className="cs-input">환불할 금액 (원)<input value={amount} disabled={busy} inputMode="numeric" onChange={(event) => setAmount(event.target.value)} /></label>
          <label className="cs-input">환불 이유 (안 적어도 돼요)<input value={text} disabled={busy} onChange={(event) => setText(event.target.value)} /></label>
          <div className="cs-warns">
            {amount.trim() !== '' && badSum && <p role="alert">{tooMuch ? `손님이 낸 ${won(b.priceKRW)}보다 많아요.` : '금액이 올바르지 않아요.'}</p>}
            <p>PayPal 결제 번호가 있는 예약은 누르는 즉시 PayPal에서 돈이 실제로 돌아가요. PayPal에서 따로 환불하지 마세요.</p>
            <p>결제 번호가 없는 예약은 기록과 손님 안내 메일만 나가요. 돈은 PayPal에서 직접 돌려줘야 해요.</p>
          </div>
          {trouble}
          <div className="cs-acts">{shut('뒤로')}{!unsure && <HoldButton busy={busy} busyText="돌려주는 중" disabled={locked || badSum} onDone={() => { void act(`${won(sum)} 환불`, b.bookingRef, 'mark-refunded', { refundedKRW: sum, reason: text.trim() || undefined }); }}>꾹 눌러 {badSum ? '' : `${won(sum)} `}환불</HoldButton>}</div>
        </div>
      )}
      {step === 'cancel' && (
        <div className="cs-step-in">
          <h2 className="cs-ask">이 예약을 취소할까요?</h2>
          <p className="cg-why mt-1">{b.bookingRef}, {won(b.priceKRW)}</p>
          <label className="cs-input">취소 이유 (안 적어도 돼요)<input value={text} disabled={busy} onChange={(event) => setText(event.target.value)} /></label>
          <div className="cs-warns"><p>손님에게는 결제가 안 된 예약으로 보이고, 환불은 하지 않아요.</p></div>
          {trouble}
          <div className="cs-acts">{shut('뒤로')}{!unsure && <HoldButton busy={busy} busyText="취소하는 중" disabled={locked} onDone={() => { void act('취소', b.bookingRef, 'mark-canceled', { reason: text.trim() || undefined }); }}>꾹 눌러 취소</HoldButton>}</div>
        </div>
      )}
      {step === 'sent' && (
        <div className="cs-step-in">
          <h2 className="cs-ask">환불할 돈을 직접 송금하셨나요?</h2>
          <p className="cg-why mt-1">{b.bookingRef}, {b.customerEmail}</p>
          <div className="cs-warns"><p>누르면 끝난 환불로 적고 손님께 환불 완료 메일이 나가요. 돈은 여기서 나가지 않아요.</p></div>
          {trouble}
          <div className="cs-acts">{shut('뒤로')}{!unsure && <HoldButton busy={busy} busyText="적는 중" disabled={locked} onDone={() => { void act('환불 끝', b.bookingRef, 'mark-refunded', { handRefundDone: true }); }}>꾹 눌러 끝내기</HoldButton>}</div>
        </div>
      )}
    </Sheet>
  );
}

/** 결제 짧게 보기: 기다리는 입금은 종이 표로 크게. 입금 확인과 환불은 그 예약의 창에서만 누른다. */
export function ShortPayments({ rows, find, onCheck, counts, filter, onFilter, state, onRetry, tests, hideTest, onHideTest, isTest, isFree, isReal, timeOf, locked, onAct, guide, settings }: {
  rows: PendingBooking[]; /** 고른 갈래에서 빠졌어도 그 예약의 지금 모습 */ find: (id: string) => PendingBooking | undefined; /** 서버를 새로 읽는다 */ onCheck: (b: PendingBooking) => Promise<boolean>; counts: Record<string, number>; filter: StatusFilter; onFilter: (filter: StatusFilter) => void; state: LiveState; onRetry: () => void;
  tests: number; hideTest: boolean; onHideTest: () => void; isTest: (b: PendingBooking) => boolean; isFree: (b: PendingBooking) => boolean; isReal: (b: PendingBooking) => boolean;
  timeOf: (ts?: { toMillis(): number }) => string;
  /** 다시 읽는 중. 그동안 돈이 움직이는 단추를 잠근다. */
  locked: boolean; onAct: PaymentAct; guide: ReactNode; settings: ReactNode;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [more, setMore] = useState(false);
  useJobsTurn(); // 됐다고 적히면 목록의 말도 바로 바뀐다
  const open = opened === null ? undefined : held && held.b.id === opened ? held.b : find(opened);
  const close = () => { setOpened(null); setHeld(null); };
  // 도장을 보인 뒤 저절로 닫는다. 직접 돌려줄 돈이 남았으면 태윤 님이 닫을 때까지 둔다.
  useEffect(() => {
    if (!held || !held.stamp || held.byHand !== undefined) return;
    const timer = window.setTimeout(() => { setOpened(null); setHeld(null); }, DONE_MS);
    return () => window.clearTimeout(timer);
  }, [held]);
  const count = (key: string) => (state === 'live' ? counts[key] || 0 : null);
  const real = rows.filter((b) => !isTest(b));
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="결제" />
      <main className="cs-main">
        <ShortTabs<StatusFilter> label="결제 갈래" value={filter} onChange={onFilter} tabs={[
          { key: 'AWAITING_VERIFICATION', label: '입금 대기', count: count('AWAITING_VERIFICATION') }, { key: 'CONFIRMED', label: '결제 완료', count: count('CONFIRMED') },
          { key: 'REFUNDED', label: '환불', count: count('REFUNDED') }, { key: 'CANCELED', label: '취소', count: count('CANCELED') }, { key: 'all', label: '모두', count: count('all') },
        ]} />
        {state === 'failed' && <ShortWarn onRetry={onRetry}>{rows.length > 0 ? '새로 못 읽어 예전 목록이에요. 그동안 입금 확인과 환불은 잠가 둬요.' : '입금 목록을 못 읽었어요. 기다리는 입금이 없다는 뜻이 아니에요.'}</ShortWarn>}
        <StaleNote state={state} hasOld={rows.length > 0} />
        {rows.length > 0 && <ShortLead value={real.reduce((all, b) => all + b.priceKRW, 0)} format={won} note={LEAD[filter]} />}
        <PagedRows key={`${filter}:${hideTest}`} label="결제" items={rows} rowHeight={rows.some(todo) ? 88 : 62} grow={rows.every(todo) ? 128 : 0} keyOf={(b) => b.id} empty={state === 'failed' ? '못 읽었어요.' : state === 'checking' ? '서버에 확인하는 중이에요.' : filter === 'AWAITING_VERIFICATION' ? <AllClear>확인할 입금이 없어요.</AllClear> : '이 갈래에는 예약이 없어요.'} render={(b) => (
          <ShortRow when={day(b.createdAt)} title={productName(b.productType)} sub={b.customerEmail} value={won(b.priceKRW)} todo={todo(b) && !isTest(b)}
            word={isTest(b) ? '시험' : isFree(b) ? '무료 쿠폰' : nameOf(b).word} tone={isTest(b) ? 'quiet' : nameOf(b).tone} onOpen={() => { setHeld(null); setOpened(b.id); }} />
        )} />
        <div className="cs-bar border-t border-white/[0.09]">
          <ShortNote title="입금 확인하는 방법" label="확인하는 방법">{guide}</ShortNote>
          <button type="button" className="min-h-[44px] shrink-0 text-[14px] font-semibold text-slate-200" aria-pressed={!hideTest} onClick={onHideTest}>{state === 'live' ? `시험 ${tests}건 ` : '시험 '}{hideTest ? '보기' : '숨기기'}</button>
          <button type="button" className="min-h-[44px] min-w-[44px] shrink-0 text-right text-[14px] font-semibold text-violet-200" aria-haspopup="dialog" onClick={() => setMore(true)}>설정</button>
        </div>
      </main>
      {open && <Receipt key={open.id} b={open} tags={[isTest(open) ? '시험 결제' : '', isReal(open) ? '실결제' : '', isFree(open) ? '무료 쿠폰 (₩0)' : ''].filter(Boolean)} held={held && held.b.id === open.id ? held : null} onHold={setHeld} locked={locked} timeOf={timeOf} onAct={onAct} onCheck={onCheck} onClose={close} />}
      {more && <ReadSheet title="설정" onClose={() => setMore(false)}>{settings}</ReadSheet>}
    </div>
  );
}
