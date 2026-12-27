import type { ComponentType, ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { Suspense, lazy, useMemo, useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from '@/hooks/useAuth';
import { signInWithGoogle } from '@/lib/firebase-auth';

// 기기 잠금(OwnerGuard)도 관리 화면에서만 받는다. 못 받으면 화면은 열리지만 잠긴 자료는 서버와 데이터베이스 규칙이 막는다.
const OwnerGuard = lazy<ComponentType<{ user: User; children: ReactNode }>>(() => import('@/components/OwnerGuard').then((m) => ({ default: m.OwnerGuard }), () => ({ default: ({ children }: { children: ReactNode }) => children })));
// 손님의 첫 화면이 받는 파일에 관리 메뉴가 섞이지 않게 관리 화면을 열 때만 받는다.
const AdminBottomNav = lazy<ComponentType>(() => import('@/components/admin/AdminBottomNav').then((m) => ({ default: m.AdminBottomNav }), () => ({ default: () => null }))); // 못 받아도 화면은 연다

const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || '').trim().toLowerCase();

export function AdminRoute({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { user, loading, error } = useAuth();
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);
  const isAdmin = useMemo(() => {
    if (!user?.email) return false;
    if (!ADMIN_EMAIL) return false;
    return user.email.toLowerCase() === ADMIN_EMAIL;
  }, [user?.email]);

  const handleGoogleLogin = useCallback(async () => {
    setLoginError(null);
    setLoginLoading(true);
    try {
      // 이동하지 않는다: 로그인 상태가 바뀌면 처음 연 화면(앱은 /admin/ai-center)이 그대로 열린다.
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '로그인에 실패했습니다.';
      setLoginError(msg);
    } finally {
      setLoginLoading(false);
    }
  }, []);


  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111318] text-slate-300">
        관리자 정보를 확인하는 중입니다
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111318] p-6">
        <div className="w-full max-w-md">
          <h1 className="text-xl font-bold text-white mb-4">관리자 로그인</h1>
          <p className="text-[15px] leading-6 text-slate-300 mb-6">
            관리자 페이지는 소셜 로그인 후에만 접근할 수 있습니다.
          </p>
          <button
            onClick={handleGoogleLogin}
            disabled={loginLoading}
            className="w-full py-3 rounded-xl bg-white border border-gray-200 text-[#1a1a2e] font-bold hover:bg-gray-50 transition-colors disabled:opacity-50 flex items-center justify-center gap-3 mb-3"
          >
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            {loginLoading ? '로그인 중...' : '구글로 시작하기'}
          </button>
          {/* Apple 로그인 임시 비활성화 */}
          {(loginError || error) ? (
            <p className="text-sm text-rose-300 mt-4">{loginError !== null ? loginError : error}</p>
          ) : null}
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111318] p-6">
        <div className="w-full max-w-md">
          <h1 className="text-xl font-bold text-white mb-4">관리자 권한이 필요합니다</h1>
          <p className="text-[15px] leading-6 text-slate-300">
            관리자 권한이 없습니다. 현재 계정: <span className="font-semibold break-all text-white">{user.email}</span>
          </p>
          {!ADMIN_EMAIL ? (
            <p className="text-sm text-rose-300 mt-3">
              VITE_ADMIN_EMAIL 환경변수가 설정되지 않았습니다.
            </p>
          ) : null}
          <button
            onClick={() => navigate('/')}
            className="mt-6 w-full py-3 rounded-xl border border-white/20 text-white font-bold hover:bg-white/[0.06] transition-colors"
          >
            홈으로
          </button>
        </div>
      </div>
    );
  }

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

