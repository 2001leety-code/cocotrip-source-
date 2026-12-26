/**
 * 관리 앱을 열 때 어느 화면부터 보일지 (2026-12-25).
 *
 * 스위치는 서버(runtime_flags.control_glance_enabled)에 있고, 화면은 자료를 읽을 때마다 그 답을 이 기기에 적어 둔다.
 * 다음에 열 때 서버 답을 기다리지 않고 바로 그 화면을 그리려는 것이라, 틀려도 한 번 뒤에는 맞는다.
 */
const KEY = 'cocotrip.controlHome';
const listeners = new Set<() => void>();

/** 이번에 연 앱이 새 화면으로 시작했는가. 보는 도중에 화면이 바뀌지 않게 한다. */
let live = false;

export function isGlanceHome(): boolean {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'glance') live = true;
    return saved === 'glance' || (saved === 'unsure' && live);
  } catch { return false; }
}

/**
 * 서버가 답하지 않아 스위치가 아직 켜져 있는지 모른다. 지금 보는 화면은 그대로 두고, 앱을 다시 열면 지금까지의 화면부터 보인다.
 * 스위치를 껐는데도 새 화면이 남아 있지 않게 하려는 것이다.
 */
export function doubtGlanceHome() {
  if (!isGlanceHome()) return;
  try { localStorage.setItem(KEY, 'unsure'); } catch { /* 적지 못하면 그대로 둔다 */ }
}

export function setGlanceHome(on: boolean) {
  const before = isGlanceHome();
  try { localStorage.setItem(KEY, on ? 'glance' : 'full'); } catch { return; }
  if (on !== before) listeners.forEach((listener) => listener());
}

export function onGlanceHomeChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 이 주소가 새 첫 화면을 여는가. ?view=glance 는 켜기 전에 미리 보는 길, ?view=full 과 #... 은 지금 화면으로 가는 길.
 *  ?inbox= 와 ?chat= 은 알림에서 누른 메일이나 대화라 그것을 여는 지금 화면으로 간다. */
export function opensGlance({ search, hash }: { search: string; hash: string }, home = isGlanceHome()): boolean {
  const asked = new URLSearchParams(search);
  const view = asked.get('view');
  if (asked.get('inbox') || asked.get('chat')) return false;
  if (view === 'glance') return true;
  return home && view !== 'full' && hash.length <= 1;
}
