import { useEffect, useState } from 'react';

/** 지금 시각. 화면을 켜 둔 채 시간이 지나면 '수락 대기' 가 '응답 없음' 으로, 운행이 끝난 예약이 '끝남' 으로 바뀌어야 한다. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, everyMs);
    document.addEventListener('visibilitychange', tick); // 폰이 잠든 동안에는 타이머가 멈춘다
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [everyMs]);
  return now;
}
