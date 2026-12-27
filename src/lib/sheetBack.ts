/**
 * 폰의 뒤로 단추로 올라온 창만 닫는다 (2026-12-26, 가상 폰 확인에서 화면까지 나가던 것).
 *
 * 창이 하나라도 떠 있으면 지금 주소 위에 표시(sheetBack)가 붙은 방문 기록을 한 칸 더 둔다. 뒤로 단추는 그 칸만 지운다.
 * 주소와 라우터가 적어 둔 값(key, idx)은 그대로 베끼므로 화면은 다시 열리지 않는다.
 * 창 하나를 닫으며 다른 창을 여는 일이 있어, 칸은 창마다 두지 않고 모두가 함께 쓰는 한 칸만 둔다.
 */
type Close = () => void;
const open: { close: Close }[] = [];
let leaving = false;
let timer = 0;
let giveUp = 0;

const onMark = () => Boolean((window.history.state as { sheetBack?: boolean } | null)?.sheetBack);
const stepBack = () => {
  leaving = true;
  window.history.back();
  // 그 순간 다른 화면으로 옮겨 가면 되돌아가기가 취소되고 알림도 오지 않는다. 멈춘 채로 두지 않는다.
  // 앞의 되돌아가기에 건 것은 지운다. 남아 있으면 이번 되돌아가기를 운영자가 누른 것으로 잘못 알고 새로 연 창을 닫는다.
  window.clearTimeout(giveUp);
  giveUp = window.setTimeout(() => { if (leaving) { leaving = false; settleSoon(); } }, 1000);
};

/** 떠 있는 창이 있으면 칸을 두고, 없으면 치운다. 한 번에 닫고 여는 것이 다 끝난 뒤에 맞춘다. */
function settle() {
  timer = 0;
  if (leaving) return;
  if (open.length && !onMark()) window.history.pushState({ ...window.history.state, sheetBack: true }, '');
  else if (!open.length && onMark()) stepBack();
}
function settleSoon() { if (!timer) timer = window.setTimeout(settle, 0); }

function onPop() {
  if (leaving) { leaving = false; settleSoon(); return; }
  // 창에서 다른 화면으로 갔다가 돌아오면 남은 칸에 먼저 닿는다. 단추를 두 번 누르지 않게 이어서 지나간다.
  if (onMark()) { settleSoon(); return; }
  open[open.length - 1]?.close();
  // 보내는 중이라 닫지 않은 창이나 밑에 깔린 창이 남아 있으면 칸을 다시 둔다.
  settleSoon();
}

/** 창이 뜰 때 부르고, 돌려받은 것을 창이 닫힐 때 부른다. */
export function holdBack(close: Close): () => void {
  if (!open.length) window.addEventListener('popstate', onPop);
  const mine = { close };
  open.push(mine);
  settleSoon();
  return () => {
    open.splice(open.indexOf(mine), 1);
    settleSoon();
  };
}
