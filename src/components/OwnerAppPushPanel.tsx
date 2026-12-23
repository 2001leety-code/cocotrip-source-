import { useEffect, useRef, useState } from 'react';
import type { OwnerAppPushAdapter, OwnerAppPushResult } from '@/lib/ownerAppPush';

const BUTTON = 'min-h-[48px] w-full rounded-xl px-4 text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-200 disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-violet-300 text-[#1a1a2e] hover:bg-violet-200`;
const QUIET = `${BUTTON} border border-white/20 text-slate-100 hover:bg-white/5`;

function testProblem(code: string | undefined): string {
  if (!code || code === 'SENT') return '';
  if (code === 'MAYBE_SENT') return '보냈는지 확인하지 못했어요. 알림창을 먼저 봐 주세요.';
  if (code === 'RATE_LIMITED') return '방금 보냈어요. 20초 뒤에 다시 눌러 주세요.';
  if (code === 'PHONE_GONE') return '이 폰의 등록이 끝난 상태예요. Control 앱을 완전히 닫았다가 다시 열어 주세요.';
  if (code === 'PERMISSION_REQUIRED') return '구글 쪽 알림 보내기 설정이 아직 안 켜져 있어요. 지금 알림 방식은 그대로예요.';
  return '시험 알림을 보내지 못했어요. 지금 알림 방식은 그대로예요.';
}

/** Korean only: a single operator uses this admin page. Nothing is sent or changed without a press. */
export function OwnerAppPushPanel({ adapter, installationId, alertsAllowed }: {
  adapter: OwnerAppPushAdapter; installationId: string; alertsAllowed: boolean;
}) {
  const [result, setResult] = useState<OwnerAppPushResult | null>(null);
  const [busy, setBusy] = useState(true);
  const [notSeen, setNotSeen] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    let live = true;
    void adapter.status().then((next) => { if (live) { setResult(next); setBusy(false); } });
    return () => { live = false; };
  }, [adapter]);

  async function run(work: () => Promise<OwnerAppPushResult>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotSeen(false);
    try {
      const next = await work();
      // Another tab or phone changed the link meanwhile: show what is true now, not the stale screen.
      setResult(next.error === 'STATE_CHANGED' ? await adapter.status() : next);
    } finally { lock.current = false; setBusy(false); }
  }

  const state = result?.state;
  const sent = result?.test === 'SENT' || result?.test === 'MAYBE_SENT';
  const waiting = state === 'testing' && result?.tested === true;
  const canTest = Boolean(installationId) && state !== 'on';
  const headline = !result ? '연결 상태를 확인하고 있어요.'
    : result.error ? '연결 상태를 확인하지 못했어요. 인터넷과 로그인을 확인해 주세요.'
    : state === 'on' ? '급한 알림을 Control 앱이 직접 받고 있어요.'
    : waiting && !notSeen ? '방금 온 알림에 CocoTrip Control 이름이 보이나요?'
    : state === 'off' ? '지금은 예전 방식(크롬)으로 받고 있어요.'
    : state === 'gone' ? '이 폰의 연결이 끊겨서 예전 방식(크롬)으로 받고 있어요.'
    : '이 폰의 Control 앱이 급한 알림을 직접 받게 할까요?';

  return <section aria-label="Control 앱 알림 연결" className="break-keep rounded-2xl border border-white/10 bg-white/[0.04] p-5">
    <p role="status" aria-live="polite" className="text-lg font-bold leading-7 text-white">{headline}</p>
    {canTest && !alertsAllowed && <p className="mt-3 text-sm leading-6 text-amber-200">
      이 앱의 알림이 꺼져 있어요. 폰 설정 → 애플리케이션 → CocoTrip Control → 알림을 켜고 앱을 다시 열어 주세요.</p>}
    {testProblem(result?.test) && <p className="mt-3 text-sm leading-6 text-amber-200">{testProblem(result?.test)}</p>}
    {notSeen && <p className="mt-3 text-sm leading-6 text-slate-200">
      괜찮아요. 알림은 예전 방식 그대로 옵니다. 폰 설정에서 CocoTrip Control 알림이 켜져 있는지 보고 다시 보내 보세요.</p>}
    {result && !result.error && !installationId && ['none', 'testing', 'gone'].includes(result.state) && !waiting
      && <p className="mt-3 text-sm leading-6 text-slate-200">폰에서 새 Control 앱을 열면 이 화면이 저절로 열려요. 거기서 연결할 수 있어요.</p>}
    <div className="mt-5 space-y-3">
      {waiting && !notSeen && result && <>
        <button type="button" className={PRIMARY} disabled={busy} onClick={() => void run(() => adapter.confirm(result.revision))}>네, 떴어요</button>
        <button type="button" className={QUIET} disabled={busy} onClick={() => setNotSeen(true)}>안 떴거나 다른 이름이에요</button>
      </>}
      {canTest && (!waiting || notSeen) && result && !result.error
        && <button type="button" className={PRIMARY} disabled={busy} onClick={() => void run(() => adapter.register(installationId))}>
          {sent || result.tested ? '시험 알림 다시 보내기' : '시험 알림 받아 보기'}</button>}
      {state === 'off' && result?.tested && !installationId
        && <button type="button" className={PRIMARY} disabled={busy} onClick={() => void run(() => adapter.confirm(result.revision))}>Control 앱으로 다시 받기</button>}
      {state === 'on' && result
        && <button type="button" className={QUIET} disabled={busy} onClick={() => void run(() => adapter.off(result.revision))}>예전 방식으로 되돌리기</button>}
      {result?.error && <button type="button" className={QUIET} disabled={busy} onClick={() => void run(adapter.status)}>다시 확인</button>}
    </div>
  </section>;
}
