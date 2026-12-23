// /admin/owner-app: opened by the CocoTrip Control Android app to link this phone to the urgent owner alerts.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { OwnerAppPushPanel } from '@/components/OwnerAppPushPanel';
import { useAuth } from '@/hooks/useAuth';
import { usePageMeta } from '@/hooks/usePageMeta';
import { createOwnerAppPushAdapter, readOwnerAppHash } from '@/lib/ownerAppPush';

export default function AdminOwnerApp() {
  const { user } = useAuth();
  // Read once while rendering: the effect below removes the installation ID from the address bar and history entry.
  const [app] = useState(() => readOwnerAppHash(window.location.hash));
  const adapter = useMemo(() => user ? createOwnerAppPushAdapter({ getIdToken: () => user.getIdToken() }) : null, [user]);
  usePageMeta({ title: 'Control 앱 알림 연결', description: 'Control 앱 알림 연결', robots: 'noindex, nofollow' });
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);
  return <main className="min-h-screen bg-[#111318] px-4 py-8 text-slate-100">
    <div className="mx-auto w-full max-w-md">
      <h1 className="mb-5 text-2xl font-bold text-white">Control 앱 알림 연결</h1>
      {adapter && <OwnerAppPushPanel adapter={adapter} installationId={app.installationId} alertsAllowed={app.alertsAllowed} />}
      <Link to="/admin/ai-center" className="mt-6 flex min-h-[48px] items-center justify-center text-base font-semibold text-violet-200 underline underline-offset-4">운영센터로 가기</Link>
    </div>
  </main>;
}
