import { useCallback, useEffect, useRef, useState } from 'react';

/** 도장을 보여 주는 시간 */
export const DONE_MS = 1700;

/**
 * 열린 줄과 도장. 처리되면 목록에서 빠져도 찍을 때의 종이를 잠깐 보인 뒤 저절로 닫는다.
 * 그사이 다른 줄을 열었으면 그 창은 건드리지 않는다.
 */
export function useOpened<T>(keyOf: (item: T) => string) {
  const [open, setOpen] = useState<T | null>(null);
  const [stamp, setStamp] = useState<{ key: string; text: string; tone: 'done' | 'back' } | null>(null);
  const timer = useRef(0);
  const here = useRef<T | null>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = useCallback((item: T | null) => { window.clearTimeout(timer.current); setStamp(null); here.current = item; setOpen(item); }, []);
  const done = useCallback((item: T, text: string, tone: 'done' | 'back' = 'done') => {
    const key = keyOf(item);
    // 늦게 온 답이 다른 창을 밀어내지 않는다. 그사이 닫았거나 다른 것을 열었으면 도장을 찍지 않는다.
    if (!here.current || keyOf(here.current) !== key) return false;
    here.current = item;
    setOpen(item);
    setStamp({ key, text, tone });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setStamp(null); here.current = null; setOpen(null); }, DONE_MS);
    return true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { open, show, done, stamp: open && stamp && stamp.key === keyOf(open) ? stamp : null };
}

/** 폰 달력의 '12/26\n14:05' 글(한국 시각). 때를 모르면 모른다고 적는다. */
export const dayTime = (ms: number | null | undefined) => {
  if (!ms) return '때\n모름';
  const iso = new Date(ms + 9 * 3_600_000).toISOString();
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}\n${iso.slice(11, 16)}`;
};
