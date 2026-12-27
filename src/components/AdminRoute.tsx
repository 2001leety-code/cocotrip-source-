import type { ComponentType, ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { Suspense, lazy, useMemo } from 'react';

import { useAuth } from '@/hooks/useAuth';

// 기기 잠금(OwnerGuard)도 관리 화면에서만 받는다. 못 받으면 화면은 열리지만 잠긴 자료는 서버와 데이터베이스 규칙이 막는다.
const OwnerGuard = lazy<ComponentType<{ user: User; children: ReactNode }>>(() => import('@/components/OwnerGuard').then((m) => ({ default: m.OwnerGuard }), () => ({ default: ({ children }: { children: ReactNode }) => children })));
// 손님의 첫 화면이 받는 파일에 관리 메뉴가 섞이지 않게 관리 화면을 열 때만 받는다.
const AdminBottomNav = lazy<ComponentType>(() => import('@/components/admin/AdminBottomNav').then((m) => ({ default: m.AdminBottomNav }), () => ({ default: () => null }))); // 못 받아도 화면은 연다

// 로그인 화면도 관리 주소를 열었을 때만 받는다.
const AdminDoor = lazy(() => import('@/components/admin/AdminDoor'));

const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || '').trim().toLowerCase();

export function AdminRoute({ children }: { children: ReactNode }) {
  const { user, loading, error } = useAuth();
  const isAdmin = useMemo(() => {
    if (!user?.email) return false;
    if (!ADMIN_EMAIL) return false;
    return user.email.toLowerCase() === ADMIN_EMAIL;
  }, [user?.email]);

  const waiting = (
    <div className="min-h-screen flex items-center justify-center bg-[#111318] text-slate-300">
      관리자 정보를 확인하는 중입니다
    </div>
  );
  if (loading) return waiting;

  // 로그인 화면과 권한 안내는 AdminDoor.tsx.
  if (!user || !isAdmin) return <Suspense fallback={waiting}><AdminDoor user={user} error={error} /></Suspense>;

  return (
    // 기기 잠금이 켜져 있으면 등록한 기기에서 지문을 대기 전까지 안의 화면을 그리지 않는다.
    // translate="no": 브라우저 자동 번역이 글자를 바꿔 화면이 멈추던 일(removeChild)을 모든 관리 화면에서 막는다.
    // 아래 메뉴가 화면 끝을 가리지 않도록 폰에서만 자리를 비운다.
    <Suspense fallback={<div className="min-h-screen bg-[#1c1b19]" />}><OwnerGuard user={user}><div translate="no" className="admin-shell bg-[#111318] [color-scheme:dark] max-md:pb-[calc(56px+env(safe-area-inset-bottom))] max-md:[&>.min-h-screen]:min-h-[calc(100dvh-56px-env(safe-area-inset-bottom))]">
      {children}
      <Suspense fallback={null}><AdminBottomNav /></Suspense>
    </div></OwnerGuard></Suspense>
  );
}

