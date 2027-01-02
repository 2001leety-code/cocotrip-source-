import { useEffect, useRef, useState } from 'react';
import type { OwnerAppPushAdapter, OwnerAppPushResult } from '@/lib/ownerAppPush';

const BUTTON = 'min-h-[48px] w-full rounded-xl px-4 text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-200 disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-violet-300 text-[#1a1a2e] hover:bg-violet-200`;
const QUIET = `${BUTTON} border border-white/20 text-slate-100 hover:bg-white/5`;

function testProblem(code: string | undefined): string {
  if (!code || code === 'SENT') return '';
  if (code === 'MAYBE_SENT') return '보냈는지 확인하지 못했어요. 알림창을 먼저 봐 주세요.';
  if (code === 'NO_ANSWER') return '폰의 답을 아직 못 받았어요. 답이 올 때까지는 받던 곳이 그대로 받아요. 조금 뒤 이 화면을 다시 열어 보고, 그대로면 한 번 더 눌러 주세요.';
  if (code === 'RATE_LIMITED') return '방금 보냈어요. 20초 뒤에 다시 눌러 주세요.';
  if (code === 'PHONE_GONE') return '이 폰에 알림이 닿지 않아요. 폰 설정에서 Control 알림이 켜져 있는지 보고, Control 앱을 완전히 닫았다가 다시 열어 주세요.';
  if (code === 'PERMISSION_REQUIRED') return '구글 쪽 알림 보내기 설정이 아직 안 켜져 있어요. 지금 알림 방식은 그대로예요.';
  return '시험 알림을 보내지 못했어요. 지금 알림 방식은 그대로예요.';
}

const KINDS: Record<string, string> = { booking: '새 예약', inquiry: '새 문의', cancellation: '예약 취소', refund: '취소·환불', payment_issue: '결제 문제',
  booking_change: '예약 변경', driver_unassigned: '기사 미정', deposit_paid: '보증금 입금', quote_ready: '견적 준비' };
const timeText = (atMs: number) => new Date(atMs).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Korean only: a single operator uses this admin page. Nothing is sent or changed without a press. */
export function OwnerAppPushPanel({ adapter, installationId, alertsAllowed }: {
  adapter: OwnerAppPushAdapter; installationId: string; alertsAllowed: boolean;
}) {
  const [result, setResult] = useState<OwnerAppPushResult | null>(null);
  const [busy, setBusy] = useState(true);
  const [notSeen, setNotSeen] = useState(false);
  const [noChrome, setNoChrome] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    let live = true;
    void adapter.status(installationId).then((next) => { if (live) { setResult(next); setBusy(false); } });
    return () => { live = false; };
  }, [adapter, installationId]);

  async function run(work: () => Promise<OwnerAppPushResult>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotSeen(false);
    try {
      const next = await work();
      // Another tab or phone changed the link, or sending stopped meanwhile: show what is true now, not the stale screen.
      const now = next.error === 'STATE_CHANGED' || next.error === 'DELIVERY_STOPPED' || next.error === 'CHROME_NOT_REGISTERED'
        ? await adapter.status(installationId) : next;
      setNoChrome(next.error === 'CHROME_NOT_REGISTERED');
      setResult((before) => ({ ...now, ...(now.delivering === undefined && !now.error ? { delivering: before?.delivering } : {}),
        // A test changes nothing about where alerts go now.
        ...(!now.missed && !now.error ? { missed: before?.missed } : {}),
        ...(now.test && !now.receiver ? { receiver: before?.receiver, failing: before?.failing } : {}) }));
    } finally { lock.current = false; setBusy(false); }
  }

  const state = result?.state;
  const sent = result?.test === 'SENT' || result?.test === 'MAYBE_SENT';
  const other = result?.phone === 'other';
  const stopped = Boolean(result) && !result?.error && result?.delivering === false;
  // Only the phone that got the test, and can still show alerts, can say that it showed.
  const waiting = state === 'testing' && result?.tested === true && result.phone === 'this' && alertsAllowed;
  const mine = state === 'on' && !other;
  // Not the app: say honestly when Chrome does not get them either.
  const lost = state === 'on' || !result || result.error ? '' : result.receiver === 'none' ? '지금은 급한 알림을 받는 곳이 없어요.'
    : result.failing ? '최근 급한 알림이 크롬에 잘 닿지 않았어요.' : '';
  const canTest = Boolean(installationId) && alertsAllowed && !stopped;
  const headline = !result ? '연결 상태를 확인하고 있어요.'
    : result.error ? '연결 상태를 확인하지 못했어요. 인터넷과 로그인을 확인해 주세요.'
    : stopped ? '사이트가 급한 알림을 보내는 일이 멈춰 있어요.'
    : other && state === 'on' ? '다른 폰의 Control 앱이 급한 알림을 받고 있어요. 이 폰으로 바꿀까요?'
    : mine && !alertsAllowed ? '이 폰에서 Control 알림이 꺼져 있어요.'
    : mine && result.failing ? '최근 급한 알림이 앱에 잘 닿지 않았어요.'
    : mine ? '급한 알림을 Control 앱이 직접 받고 있어요.'
    : waiting && !notSeen ? '방금 온 알림에 CocoTrip Control 이름이 보이나요?'
    : lost ? lost
    : state === 'off' ? '지금은 예전 방식(크롬)으로 받고 있어요.'
    : state === 'gone' ? 'Control 앱 연결이 끊겨서 예전 방식(크롬)으로 받고 있어요.'
    : '이 폰의 Control 앱이 급한 알림을 직접 받게 할까요?';

  return <section aria-label="Control 앱 알림 연결" className="break-keep rounded-2xl border border-white/10 bg-white/[0.04] p-5">
    <p role="status" aria-live="polite" className="text-lg font-bold leading-7 text-white">{headline}</p>
    {stopped && <p className="mt-3 text-sm leading-6 text-amber-200">
      지금은 연결해도 예약과 문의 알림이 오지 않아요. Claude에게 "운영 알림 다시 연결해 줘"라고 말해 주세요. 텔레그램 알림은 그대로 와요.</p>}
    {!alertsAllowed && <p className="mt-3 text-sm leading-6 text-amber-200">
      폰 설정 → 애플리케이션 → CocoTrip Control → 알림에서 전체 알림과 "급한 운영 알림"을 켜고 앱을 다시 열어 주세요. {lost ? '텔레그램 알림은 그대로 와요.' : '켤 때까지는 예전 방식(크롬)으로 보내요.'}</p>}
    {mine && !stopped && alertsAllowed && result?.failing && <p className="mt-3 text-sm leading-6 text-amber-200">
      시험 알림을 다시 보내 보세요. 오지 않으면 "예전 방식으로 되돌리기"를 눌러 주세요. 텔레그램 알림은 그대로 와요.</p>}
    {lost && alertsAllowed && !stopped && <p className="mt-3 text-sm leading-6 text-amber-200">
      {installationId ? '아래 버튼으로 이 폰의 Control 앱을 연결해 주세요.' : '폰에서 Control 앱을 열어 연결해 주세요.'} 밀린 알림은 하루 안에 연결하면 와요. 텔레그램 알림은 그대로 와요.</p>}
    {canTest && other && state === 'on' && <p className="mt-3 text-sm leading-6 text-slate-200">
      이 폰에서 "네, 떴어요"를 누를 때까지는 지금 받는 곳이 그대로예요.</p>}
    {noChrome && <p className="mt-3 text-sm leading-6 text-amber-200">
      크롬으로 시험 알림을 보냈는데 받지 못했어요. 되돌리면 알림이 모두 끊겨요. 그래서 그대로 두었어요. AI 센터의 "이 기기 알림"에서 등록한 뒤 되돌려 주세요.</p>}
    {testProblem(result?.test) && <p className="mt-3 text-sm leading-6 text-amber-200">{testProblem(result?.test)}</p>}
    {notSeen && <p className="mt-3 text-sm leading-6 text-slate-200">
      괜찮아요. 지금 알림 방식은 그대로예요. 폰 설정에서 CocoTrip Control 알림이 켜져 있는지 보고 다시 보내 보세요.</p>}
    {result && !result.error && !installationId && alertsAllowed && !stopped && ['none', 'testing', 'gone'].includes(result.state)
      && <p className="mt-3 text-sm leading-6 text-slate-200">폰에서 새 Control 앱을 열면 이 화면이 저절로 열려요. 거기서 연결할 수 있어요.</p>}
    {Boolean(result?.missed?.length) && <div className="mt-4 rounded-xl border border-amber-200/30 p-3 text-sm leading-6 text-amber-200">
      <p className="font-bold">하루 사이 폰에 안 떴을 수 있는 알림</p>
      <ul>{result?.missed?.map((item, i) => <li key={i}>{KINDS[item.kind] || '운영 알림'} · {timeText(item.atMs)}</li>)}</ul>
      <p>텔레그램에는 모두 갔어요. 내용은 운영센터에서 확인해 주세요.</p></div>}
    <div className="mt-5 space-y-3">
      {waiting && !notSeen && !stopped && result && <>
        <button type="button" className={PRIMARY} disabled={busy} onClick={() => void run(() => adapter.confirm(result.revision, installationId))}>네, 떴어요</button>
        <button type="button" className={QUIET} disabled={busy} onClick={() => setNotSeen(true)}>안 떴거나 다른 이름이에요</button>
      </>}
      {canTest && (!waiting || notSeen) && result && !result.error
        && <button type="button" className={mine ? QUIET : PRIMARY} disabled={busy} onClick={() => void run(() => adapter.register(installationId))}>
          {!other && (sent || result.tested) ? '시험 알림 다시 보내기' : '시험 알림 받아 보기'}</button>}
      {state === 'off' && result?.tested && !installationId && alertsAllowed && !stopped
        && <button type="button" className={PRIMARY} disabled={busy} onClick={() => void run(() => adapter.resume(result.revision))}>연결했던 폰의 Control 앱으로 다시 받기</button>}
      {state === 'on' && result
        && <button type="button" className={QUIET} disabled={busy} onClick={() => void run(() => adapter.off(result.revision))}>예전 방식으로 되돌리기</button>}
      {result?.error && <button type="button" className={QUIET} disabled={busy} onClick={() => void run(() => adapter.status(installationId))}>다시 확인</button>}
    </div>
  </section>;
}
