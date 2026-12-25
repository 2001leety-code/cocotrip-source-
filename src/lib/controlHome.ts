/**
 * 관리 앱을 열 때 어느 화면부터 보일지 (2026-12-25).
 *
 * 스위치는 서버(runtime_flags.control_glance_enabled)에 있고, 화면은 자료를 읽을 때마다 그 답을 이 기기에 적어 둔다.
 * 다음에 열 때 서버 답을 기다리지 않고 바로 그 화면을 그리려는 것이라, 틀려도 한 번 뒤에는 맞는다.
 */
const KEY = 'cocotrip.controlHome';
const listeners = new Set<() => void>();

export function isGlanceHome(): boolean {
  try { return localStorage.getItem(KEY) === 'glance'; } catch { return false; }
}

export function setGlanceHome(on: boolean) {
  if (on === isGlanceHome()) return;
  try { localStorage.setItem(KEY, on ? 'glance' : 'full'); } catch { return; }
  listeners.forEach((listener) => listener());
}

export function onGlanceHomeChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 이 주소가 새 첫 화면을 여는가. ?view=glance 는 켜기 전에 미리 보는 길, ?view=full 과 #... 은 지금 화면으로 가는 길. */
export function opensGlance({ search, hash }: { search: string; hash: string }, home = isGlanceHome()): boolean {
  const view = new URLSearchParams(search).get('view');
  if (view === 'glance') return true;
  return home && view !== 'full' && hash.length <= 1;
}
