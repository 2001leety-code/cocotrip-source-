import { Suspense, lazy, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { isGlanceHome, onGlanceHomeChange, opensGlance } from '@/lib/controlHome';

const loadGlance = () => import('@/pages/AdminGlance');
const loadFull = () => import('@/pages/AdminAiOpsCenter');

// 화면 코드를 이 파일을 다 읽은 다음이 아니라 읽는 동안 받기 시작한다.
if (typeof window !== 'undefined' && window.location.pathname === '/admin/ai-center') {
  void (opensGlance(window.location) ? loadGlance() : loadFull()).catch(() => { /* 그릴 때 다시 받는다 */ });
}

const AdminGlance = lazy(loadGlance);
const AdminAiOpsCenter = lazy(loadFull);

/**
 * /admin/ai-center. 스위치 control_glance_enabled 가 켜져 있으면 '정할 것부터', 꺼져 있으면 지금까지의 운영센터.
 * 주소를 바꾸지 않아 폰에 설치한 앱과 알림에서 여는 길이 그대로다.
 */
export default function AdminHome() {
  const location = useLocation();
  const home = useSyncExternalStore(onGlanceHomeChange, isGlanceHome, () => false);
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#111318]" />}>
      {opensGlance(location, home) ? <AdminGlance /> : <AdminAiOpsCenter />}
    </Suspense>
  );
}
