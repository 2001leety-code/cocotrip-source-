import { useEffect, useState } from 'react';
import type { LiveState } from '@/lib/watchFresh';

/**
 * 서버 확인이 길어질 때 이유를 말한다. 건수는 이미 '확인 중' 으로 보이므로, 화면을 여는 짧은 순간에는 깜빡이지 않게 3초 기다린다.
 * hasOld = 예전에 받은 목록이 화면에 남아 있다.
 */
export function StaleNote({ state, hasOld }: { state: LiveState; hasOld: boolean }) {
  return state === 'checking' ? <DelayedNote waiting={!hasOld} /> : null;
}

function DelayedNote({ waiting }: { waiting: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), 3000);
    return () => window.clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <p role="status" className="my-3 border-l-2 border-amber-300 pl-3 text-sm leading-6 text-amber-100">
      {waiting
        ? '서버와 연결되지 않아 아직 확인하지 못했습니다. 인터넷을 확인해 주세요.'
        : '서버와 연결이 끊겼습니다. 아래는 예전에 받은 내용이라 지금과 다를 수 있습니다.'}
    </p>
  );
}
