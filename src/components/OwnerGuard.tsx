import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { useAuth } from '@/hooks/useAuth';
import { closeControl, isAsking, isControlClosed, lockMayBeOn, onControlLock, setAsking } from '@/lib/controlLockState';

const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || '').trim().toLowerCase();

// 손님의 첫 화면이 받는 파일에 섞이지 않게 운영자 화면을 열 때만 받는다. 못 받았는데 잠겨 있으면 다시 읽는 단추만 보인다.
const ControlLock = lazy<ComponentType<{ user: User }>>(() => import('@/components/admin/ControlLock').then((m) => ({ default: m.ControlLock }), () => ({ default: LoadAgain })));

function LoadAgain() {
  const closed = useSyncExternalStore(onControlLock, isControlClosed, () => false);
  // 자리를 비웠는지 볼 수 없으니, 잠금을 쓰는 기기면 가려 둔다.
  useEffect(() => { if (lockMayBeOn()) closeControl(); setAsking(false); }, []);
  if (!closed) return null;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#1c1b19] p-6 text-center text-base text-[#f4efe7]">
      <p>잠금 화면을 못 불러왔어요.</p>
      <button type="button" className="min-h-[48px] rounded-xl bg-[#ffc917] px-6 font-bold text-[#23211f]" onClick={() => window.location.reload()}>다시 읽기</button>
    </div>
  );
}

/**
 * 운영자 본인에게만 두르는 문. 잠기면 안의 화면을 감춘다. 이미 연 화면은 지우지 않아 쓰던 답장이 그대로 있고,
 * 아직 한 번도 안 열었으면 그리지도 않는다(자료를 읽지 않는다).
 */
export function OwnerGuard({ user, children }: { user: User; children: ReactNode }) {
  const closed = useSyncExternalStore(onControlLock, isControlClosed, () => false);
  const asking = useSyncExternalStore(onControlLock, isAsking, () => false);
  const hidden = closed || asking;
  const [seen, setSeen] = useState(!hidden);
  if (!hidden && !seen) setSeen(true);
  return (
    <>
      <Suspense fallback={closed ? <div className="min-h-screen bg-[#1c1b19]" /> : null}><ControlLock user={user} /></Suspense>
      {asking && !closed && <p role="status" className="flex min-h-screen items-center justify-center bg-[#1c1b19] p-6 text-center text-base text-[#f4efe7]">다시 확인하고 있어요.</p>}
      {seen && <div style={hidden ? { display: 'none' } : { display: 'contents' }} inert={hidden}>{children}</div>}
    </>
  );
}

/** 운영자와 다른 분이 함께 쓰는 화면(무드)에서. 운영자로 로그인했을 때만 문이 있다. */
export function GuardIfOwner({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const mine = Boolean(ADMIN_EMAIL) && user?.email?.toLowerCase() === ADMIN_EMAIL;
  return user && mine ? <OwnerGuard user={user}>{children}</OwnerGuard> : children;
}
