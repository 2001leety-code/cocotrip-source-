import { useEffect, useState } from 'react';

/** 지금 시각. 화면을 켜 둔 채 시간이 지나도 '답 기다리는 중' 같은 말이 낡지 않게 everyMs 마다 다시 준다. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}
