/**
 * 폰의 뒤로 단추로 올라온 창만 닫는다 (2026-12-26, 가상 폰 확인에서 화면까지 나가던 것).
 *
 * 창이 하나라도 떠 있으면 지금 주소 위에 표시(sheetBack)가 붙은 방문 기록을 한 칸 더 둔다. 뒤로 단추는 그 칸만 지운다.
 * 주소와 라우터가 적어 둔 값(key, idx)은 그대로 베끼므로 화면은 다시 열리지 않는다.
 * 칸은 뒤로 눌러 돌아갈 걸음 수만큼 둔다 (겹친 창 둘이면 두 칸, 네 걸음짜리 예약 창은 걸음마다 한 칸).
 * 크롬은 화면을 만지지 않은 사이에 둔 칸을 뒤로 단추로 건너뛴다. 하나를 닫을 때마다 칸을 새로 두면
 * 뒤로를 연달아 두 번 눌렀을 때 화면까지 나간다 (2026-12-29 가상 폰). 그래서 열거나 다음으로 갈 때 미리 두고, 닫힐 때는 다시 두지 않는다.
 */
/** 움직이며 닫혀서 조금 뒤에 사라지는 창은 true 를 돌려준다. 그 창의 칸은 다시 두지 않는다. */
type Close = () => unknown;
const open: { close: Close; steps: number; going: boolean }[] = [];
let leaving = false;
/** 마지막으로 맞춰 둔 칸 수. 뒤로 눌러 줄었는지, 다른 화면에서 돌아왔는지 가른다. */
let last = 0;
let timer = 0;
let giveUp = 0;

const mark = () => Number((window.history.state as { sheetBack?: number | boolean } | null)?.sheetBack) || 0;
const wanted = () => open.reduce((sum, one) => sum + (one.going ? 0 : one.steps), 0);
const stepBack = (steps: number) => {
  leaving = true;
  if (steps === 1) window.history.back(); else window.history.go(-steps);
  // 그 순간 다른 화면으로 옮겨 가면 되돌아가기가 취소되고 알림도 오지 않는다. 멈춘 채로 두지 않는다.
  // 앞의 되돌아가기에 건 것은 지운다. 남아 있으면 이번 되돌아가기를 운영자가 누른 것으로 잘못 알고 새로 연 창을 닫는다.
  window.clearTimeout(giveUp);
  giveUp = window.setTimeout(() => { if (leaving) { leaving = false; settleSoon(); } }, 1000);
};

/** 모자라면 칸을 더 두고, 남으면 치운다. 한 번에 닫고 여는 것이 다 끝난 뒤에 맞춘다. */
function settle() {
  timer = 0;
  if (leaving) return;
  const want = wanted();
  for (let next = mark() + 1; next <= want; next += 1) window.history.pushState({ ...window.history.state, sheetBack: next }, '');
  last = mark();
  if (last > want) stepBack(last - want);
}
function settleSoon() { if (!timer) timer = window.setTimeout(settle, 0); }

function onPop() {
  if (leaving) { leaving = false; settleSoon(); return; }
  // 창에서 다른 화면으로 갔다가 돌아오면 남은 칸에 먼저 닿는다. 단추를 두 번 누르지 않게 이어서 지나간다.
  const before = last;
  last = mark();
  if (last && last >= before) { settleSoon(); return; }
  const top = [...open].reverse().find((one) => !one.going);
  if (top && top.close() === true) top.going = true;
  // 보내는 중이라 닫지 않은 창이면 칸을 다시 둔다.
  settleSoon();
}

/** 걸음이 여럿인 창. steps 는 뒤로를 몇 번 눌러야 다 닫히는지이고, 걸음이 바뀔 때마다 알려 준다. */
export function holdBackSteps(close: Close): { steps: (count: number) => void; release: () => void } {
  if (!open.length) window.addEventListener('popstate', onPop);
  const mine = { close, steps: 1, going: false };
  open.push(mine);
  settleSoon();
  return {
    steps: (count) => { if (mine.steps !== count) { mine.steps = count; settleSoon(); } },
    release: () => { open.splice(open.indexOf(mine), 1); settleSoon(); },
  };
}

/** 창이 뜰 때 부르고, 돌려받은 것을 창이 닫힐 때 부른다. */
export function holdBack(close: Close): () => void { return holdBackSteps(close).release; }
