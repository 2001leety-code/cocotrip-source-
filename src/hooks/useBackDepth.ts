import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * 단계가 있는 창(투어 예약창)에서 폰의 뒤로 단추 한 번 = 한 단계만 물러나기 (2026-12-29, 가상 폰 확인에서 투어 목록까지 나가던 것).
 *
 * 창의 깊이만큼 지금 주소 위에 방문 기록 칸을 둔다(0 = 창 없음). 주소와 라우터가 적어 둔 값(key, idx)은 그대로 베끼므로 화면은 다시 열리지 않는다.
 * 운영 화면의 sheetBack 은 한 칸을 치웠다가 다시 넣는다. 크롬은 손님이 아무것도 누르지 않은 사이에 넣은 칸을 뒤로 단추로 건너뛸 수 있어,
 * 여기서는 단계마다 한 칸을 손님이 누른 그때 넣는다.
 */
const KEY = 'bookingDepth';
const marked = () => Number((window.history.state as { [KEY]?: number } | null)?.[KEY]) || 0;

/** @param onBack 뒤로 단추로 물러날 깊이. 물러나지 않으면(결제 처리 중) 칸을 도로 둔다. */
export function useBackDepth(depth: number, onBack: (to: number) => void) {
  const latest = useRef({ depth, onBack });
  const settleRef = useRef(() => {});
  useLayoutEffect(() => { latest.current = { depth, onBack }; });

  useEffect(() => {
    let goingTo = -1; // 우리가 부른 되돌아가기가 닿을 깊이. -1 = 부른 것이 없다
    let giveUp = 0;
    let soon = 0;
    const settle = () => {
      if (goingTo >= 0) return;
      const want = latest.current.depth;
      for (let at = marked(); at < want; at += 1) window.history.pushState({ ...window.history.state, [KEY]: at + 1 }, '');
      const extra = marked() - want;
      if (extra <= 0) return;
      goingTo = want;
      window.history.go(-extra);
      // 그 순간 다른 화면으로 옮겨 가면 되돌아가기가 취소되고 알림도 오지 않는다. 멈춘 채로 두지 않는다.
      // 느린 폰에서 늦게 온 알림을 손님의 뒤로로 읽지 않게 넉넉히 기다린다.
      giveUp = window.setTimeout(() => { goingTo = -1; settle(); }, 3000);
    };
    const settleSoon = () => { window.clearTimeout(soon); soon = window.setTimeout(settle, 0); };
    const onPop = () => {
      if (goingTo >= 0 && marked() !== goingTo) return; // 앞서 닫힌 창의 되돌아가기가 늦게 닿은 것 — 우리 것을 마저 기다린다
      window.clearTimeout(giveUp);
      if (goingTo >= 0) goingTo = -1;
      else if (marked() < latest.current.depth) latest.current.onBack(marked());
      settleSoon();
    };
    settleRef.current = settle;
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.clearTimeout(giveUp);
      window.clearTimeout(soon);
    };
  }, []);

  // 처음에도 한 번 맞춘다 — 창이 열린 채 새로고침했거나 다른 화면에서 돌아오면 남은 칸을 치운다.
  useEffect(() => { settleRef.current(); }, [depth]);
}
