import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { kstDate } from '@/lib/controlGlance';
import { isGlanceHome, onGlanceHomeChange } from '@/lib/controlHome';

/**
 * 관리 화면 '짧게 보기' (2026-12-25, 운영자 "한 화면에 딱보이는게좋지").
 *
 *  1. 폰 한 화면(360x740 에서 위아래 메뉴를 뺀 높이)에 들어온다. 아래로 쌓지 않고 탭, 옆으로 넘기기, 아래에서 올라오는 창을 쓴다.
 *  2. 긴 목록은 갈래마다 몇 건인지 먼저 보이고, 고른 갈래만 한 쪽씩 넘긴다.
 *  3. 한 줄에 핵심 하나. 설명은 ⓘ 를 눌러야 나온다. 지우는 내용은 없다.
 *  4. 글자와 누르는 자리(44px)는 줄이지 않는다.
 *  5. 돈, 환불, 손님께 가는 글, 되돌릴 수 없는 단추의 경고는 접지 않는다.
 *
 * 첫 화면과 같은 스위치(control_glance_enabled)로 켜진다. 켜기 전에는 ?view=short 로 미리 보고, 켠 뒤에도 ?view=long 으로 예전 모습을 본다.
 */
export function useShortView(): boolean {
  const on = useSyncExternalStore(onGlanceHomeChange, isGlanceHome, () => false);
  const view = new URLSearchParams(useLocation().search).get('view');
  return view === 'short' || (on && view !== 'long');
}

/** 한국 오늘 날짜. 화면을 켜 둔 채 자정이 지나면 저절로 바뀐다. */
export function useKstToday(): string {
  const [today, setToday] = useState(() => kstDate(Date.now()));
  useEffect(() => {
    const check = () => setToday(kstDate(Date.now()));
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, []);
  return today;
}
