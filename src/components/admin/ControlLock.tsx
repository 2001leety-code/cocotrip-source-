import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { ChevronLeft, ChevronRight, FileText, Fingerprint, MonitorSmartphone, TriangleAlert } from 'lucide-react';
import { GoButton } from '@/components/glance/Feel';
import { useBackCloses } from '@/hooks/useBackCloses';
import { closeControl, freeControl, idleFor, isAsking, isControlClosed, keyIsHere, knowLock, knownWithin, LOCK_MARK, lockIsAbsent, lockIsOn, lockMayBeOn, lockRound, noteTouch, onControlLock, openedHere, rememberLock, setAsking, setKeysReady, steadyNow, trustIsOver } from '@/lib/controlLockState';
import { closeOnServer, keyTroubleText, openWithCode, readKeyStatus, registerThisDevice, touchControl, unlockWithKey } from '@/lib/controlKeys';
import { feelPresses } from '@/lib/pressFeel';
import '@/styles/control-glance.css';
import '@/styles/control-short.css';
import '@/styles/control-lock.css';

const AWAY_MS = 10 * 60_000;
const TOUCH_MS = 50_000; // 1분마다 이어 달라고 한다. 그래서 다른 기기에서 뺀 폰도 1분 안에 가려진다
const RECHECK_MS = 50_000;
const LOOK_MS = 60_000;
const ABSENT_MS = 5 * 60_000; // 기능이 없는 사이트에는 5분에 한 번만 묻는다. 창으로 돌아오면 바로 묻는다.
const TOUCHES = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

feelPresses();


/**
 * 지켜보는 일과 잠금 화면. 서버에 "켜져 있나, 열려 있나" 를 묻고, 10분 넘게 다른 데 갔다 오거나 서버가 닫았다고 하면 잠근다.
 * 서버가 말해 준 끝나는 때를 넘겼는데 다시 물어볼 수 없으면(인터넷이 끊김) 쓰는 중이어도 잠근다.
 * 꺼져 있으면 아무것도 그리지 않는다.
 */
export function ControlLock({ user }: { user: User }) {
  const closed = useSyncExternalStore(onControlLock, isControlClosed, () => false);

  useEffect(() => {
    let live = true;
    let touched = steadyNow() - TOUCH_MS; // 서버에 마지막으로 이어 달라고 한 때. 처음에는 바로 이어 달라고 한다
    let renewing = false;
    const extend = async () => {
      const round = lockRound();
      touched = steadyNow();
      const answer = await touchControl(user).catch(() => null); // 한 번 놓쳐도 서버에는 여유가 있다
      if (live && answer && !answer.open && round === lockRound()) closeControl();
    };
    const check = async (wait = RECHECK_MS) => {
      if (knownWithin(wait)) return true;
      const round = lockRound();
      try {
        const status = await readKeyStatus(user);
        // 묻는 사이에 지문으로 열었거나 잠갔으면 옛 답이다
        if (!live || round !== lockRound()) return true;
        const on = status.enabled && status.on === true;
        knowLock(on, status.enabled);
        setKeysReady(status.enabled);
        if (!on) freeControl(); else if (!status.open || !openedHere()) closeControl(); else rememberLock();
        if (on && !isControlClosed() && steadyNow() - touched >= TOUCH_MS && document.visibilityState === 'visible') void extend();
        return true;
      } catch { /* 못 물었으면 지금 모습 그대로. 가린 채로 물은 것이면 renew 가 잠근다 */ }
      return false;
    };
    // 새로 고쳤거나 서버가 말해 준 때가 됐다. 가린 채로 묻는다: 아직 열려 있으면 쓰던 화면 그대로 보이고, 못 물으면 잠근다.
    // 묻는 중에 이 화면이 사라지면 가림은 그대로 두고, 다음 화면이 이어서 묻는다.
    const renew = async () => {
      if (renewing) return;
      renewing = true;
      setAsking(true);
      if (idleFor() > AWAY_MS) lockNow();
      const answered = await check(0);
      renewing = false;
      if (!live) return;
      if (!isControlClosed() && (!answered || (lockMayBeOn() && trustIsOver()))) closeControl();
      setAsking(false);
    };
    const lockNow = () => { if (isControlClosed()) return; closeControl(); closeOnServer(user).catch(() => { /* 서버는 12분이면 스스로 닫는다 */ }); };
    const isDue = () => document.visibilityState === 'visible' && !isControlClosed() && lockMayBeOn() && trustIsOver();
    // 1분마다, 그리고 창으로 돌아올 때. 인터넷이 끊겨도 안 만진 지 10분이면 가린다.
    const look = (ticking = false) => {
      if (document.visibilityState !== 'visible') return;
      if (!isControlClosed() && lockMayBeOn() && idleFor() > AWAY_MS) { lockNow(); return; }
      if (isDue()) { void renew(); return; }
      if (isControlClosed() || !lockIsOn()) { void check(lockIsAbsent() ? (ticking ? ABSENT_MS : 0) : RECHECK_MS); return; } // 다른 기기에서 켜거나 껐을 수 있다
      if (steadyNow() - touched >= TOUCH_MS) void extend();
    };
    // 잠긴 화면을 만진 것은 일한 것으로 치지 않는다. 10분이 지난 뒤의 첫 손길은 이어 주지 않고 잠근다.
    const touch = () => {
      if (isControlClosed()) return;
      if (lockMayBeOn() && idleFor() > AWAY_MS) look(); else noteTouch();
    };
    if (isAsking()) void renew(); else void check();
    const timer = window.setInterval(() => look(true), LOOK_MS);
    const due = window.setInterval(() => { if (isDue()) void renew(); }, 1_000);
    const back = () => look();
    // 같은 브라우저의 다른 창에서 켜거나 껐다. 켠 것이면 답을 기다리지 않고 가린다.
    const heard = (event: StorageEvent) => { if (event.key !== LOCK_MARK) return; if (event.newValue === '1' && !lockIsOn()) closeControl(); void check(0); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('storage', heard);
    TOUCHES.forEach((name) => window.addEventListener(name, touch, { passive: true, capture: true }));
    return () => {
      live = false; window.clearInterval(timer); window.clearInterval(due); document.removeEventListener('visibilitychange', back); window.removeEventListener('storage', heard);
      TOUCHES.forEach((name) => window.removeEventListener(name, touch, { capture: true }));
    };
  }, [user]);

  return closed ? <LockScreen user={user} onOpened={() => { knowLock(true); noteTouch(); }} /> : null;
}

type Way = 'key' | 'code' | 'number';

export function LockScreen({ user, onOpened }: { user: User; onOpened?: () => void }) {
  const [way, setWay] = useState<Way>('key');
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  const [misses, setMisses] = useState(0);
  const [typed, setTyped] = useState('');
  const here = keyIsHere();
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true); setTrouble('');
    try {
      await work();
      onOpened?.();
      // 잠긴 사이에 못 읽은 화면이 다시 읽게 한다(화면들은 창으로 돌아올 때 새로 읽는다).
      document.dispatchEvent(new Event('visibilitychange'));
    } catch (error) { setTrouble(keyTroubleText(error)); setMisses((n) => n + 1); } finally { setBusy(false); }
  }, [onOpened]);
  const open = useCallback(() => run(() => unlockWithKey(user)), [run, user]);

  // 등록한 기기면 화면을 보자마자 지문을 묻는다. 한 번만. 알림을 눌러 뒤에서 켜졌으면 보일 때까지 기다린다.
  const asked = useRef(false);
  useEffect(() => {
    if (!here) return;
    const once = () => { if (asked.current || document.visibilityState !== 'visible') return; asked.current = true; void open(); };
    once();
    document.addEventListener('visibilitychange', once);
    return () => document.removeEventListener('visibilitychange', once);
  }, [here, open]);

  // 열어 둔 창(dialog) 위에 덮는다. 그냥 화면으로 그리면 감춰진 그 창이 잠금 화면의 단추까지 막는다. 폰 크롬이 뒤로 단추로 닫으면 다시 덮는다.
  const cover = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = cover.current;
    if (!el) return;
    let here = true;
    const put = () => {
      if (!here || el.open) return;
      if (typeof el.showModal === 'function') el.showModal(); else el.setAttribute('open', '');
      el.focus({ preventScroll: true });
    };
    const again = () => { setWay('key'); window.setTimeout(put, 50); }; // 밑의 창이 다시 뜨는 일이 끝난 뒤, 맨 위에
    put();
    el.addEventListener('close', again);
    return () => { here = false; el.removeEventListener('close', again); if (el.open && typeof el.close === 'function') el.close(); };
  }, []);

  const go = (next: Way) => { setWay(next); setTyped(''); setTrouble(''); };
  // 번호를 치는 화면에서 폰의 뒤로 단추는 앱 밖이 아니라 잠금 첫 화면으로 간다.
  useBackCloses(way !== 'key', () => go('key'));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() => (way === 'code' ? openWithCode(user, typed) : registerThisDevice(user, typed.replace(/\D/g, ''))));
  };
  const length = way === 'code' ? 12 : 8;
  const count = typed.replace(/\D/g, '').length;

  return (
    <dialog ref={cover} className="ck" translate="no" aria-label="Control 잠금 화면" tabIndex={-1} onCancel={(event) => { event.preventDefault(); go('key'); }}>
      <div className="ck-body">
        {way === 'key' ? (
          <>
            <div className="ck-top">
              <p className="ck-brand">CocoTrip Control</p>
              <span className={`ck-finger ${busy ? 'is-on' : ''} ${trouble ? 'is-no' : ''}`} aria-hidden="true"><Fingerprint strokeWidth={1.4} /></span>
              <h1>{trouble ? '열지 못했어요' : here ? '잠겨 있어요' : '처음 보는 기기예요'}</h1>
              <p role={trouble ? 'alert' : undefined}>{trouble ? `${trouble}${misses > 1 ? '\n계속 안 되면 아래 비상 번호로 들어오세요.' : ''}` : here ? '지문을 대면 바로 이어서 열려요.' : '등록한 기기에서만 열려요.\n이미 들어온 기기에서 번호를 받아 주세요.'}</p>
            </div>
            <ul className="ck-ways">
              {here
                ? <li><button type="button" onClick={() => go('number')}><MonitorSmartphone aria-hidden="true" /><span><b>이 기기를 새로 등록</b><small>이미 들어온 기기에서 받은 번호로</small></span><ChevronRight aria-hidden="true" /></button></li>
                : <li><button type="button" disabled={busy} onClick={open}><Fingerprint aria-hidden="true" /><span><b>전에 등록한 기기예요</b><small>지문으로 열어 볼게요</small></span><ChevronRight aria-hidden="true" /></button></li>}
              <li><button type="button" onClick={() => go('code')}><FileText aria-hidden="true" /><span><b>비상 번호 쓰기</b><small>종이에 적어 둔 번호. 마지막 하나는 지우지 마세요</small></span><ChevronRight aria-hidden="true" /></button></li>
            </ul>
            {here ? <GoButton className="ck-go" busy={busy} busyText="지문을 기다려요" onClick={open}>{trouble ? '다시 대 보기' : '지문으로 열기'}</GoButton>
              : <GoButton className="ck-go" onClick={() => go('number')}>받은 번호 넣기</GoButton>}
          </>
        ) : (
          <form onSubmit={submit} className="ck-form">
            <button type="button" className="ck-back" onClick={() => go('key')}><ChevronLeft aria-hidden="true" />뒤로</button>
            <h1>{way === 'code' ? '비상 번호' : '새 기기 번호'}</h1>
            <p>{way === 'code' ? '종이에 적어 둔 숫자 12개를 쳐 주세요.\n쓰면 바로 알림이 가요.' : '이미 들어온 기기의 "들어올 수 있는 기기"에서\n"새 기기 더하기"를 누르면 숫자 8개가 나와요.'}</p>
            <input value={typed} onChange={(event) => setTyped(event.target.value.replace(/[^\d\s-]/g, '').slice(0, 20))} inputMode="numeric" autoComplete="off" autoFocus
              aria-label={way === 'code' ? '비상 번호 12자리' : '새 기기 번호 8자리'} aria-invalid={Boolean(trouble)} placeholder={way === 'code' ? '0000 0000 0000' : '0000 0000'} />
            <p className="ck-count" aria-live="polite">{count}/{length}</p>
            {trouble && <p role="alert" className="ck-trouble"><TriangleAlert aria-hidden="true" />{trouble}</p>}
            <GoButton className="ck-go" type="submit" busy={busy} busyText={way === 'code' ? '확인하는 중' : '등록하는 중'} disabled={count !== length}>{way === 'code' ? '비상 번호로 열기' : '이 기기 등록하기'}</GoButton>
          </form>
        )}
      </div>
    </dialog>
  );
}
