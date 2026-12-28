// 손님의 위치. 손님이 단추를 눌러야 묻고, 지도 화면이 떠 있는 동안만 읽는다. 읽은 자리는 화면에 점을 그리는 데만 쓰고 저장하거나 보내지 않는다.
import type { LngLat } from '@/lib/maps/streetWay';

export interface Fix { at: LngLat; /** 오차(m)가 크거나 한동안 새 자리가 오지 않았다. */ weak: boolean; /** 오차(m). */ error?: number }
/** away: 폰을 잠그거나 다른 앱으로 갔다. 그동안 움직였을 수 있으니 전의 자리는 잊는다. */
export type NoFix = 'denied' | 'waiting' | 'unable' | 'away';

/** 이보다 오래 새 자리가 없으면 지하로 들어갔거나 끊긴 것으로 본다. */
const QUIET_MS = 20_000;
const WEAK_M = 120;
/** 한 번 켠 손님에게는 같은 안내의 다음 길에서 다시 누르라고 하지 않는다. 안내를 닫거나 사람이나 플랜이 바뀌면(PlanGuide) 잊는다. */
let wanted = false;
export const wantsPlace = () => wanted;
export function forgetPlace(): void { wanted = false; }

export function watchPlace(onFix: (fix: Fix) => void, onNone: (why: NoFix) => void): () => void {
  const geo = typeof navigator === 'undefined' ? undefined : navigator.geolocation;
  if (!geo) { onNone('unable'); return () => {}; }
  wanted = true;
  let last: LngLat | null = null;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let light: { release: () => Promise<void> } | null = null;
  let id: number | null = null;
  let lighting = false;
  let closed = false;
  // 화면이 저절로 꺼지면 위치도 멈춘다. 걷는 동안 화면을 켜 둔다(못 하는 폰은 그냥 둔다).
  const stayAwake = () => {
    const lock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (id === null || light || lighting || !lock || document.visibilityState !== 'visible') return;
    lighting = true;
    lock.request('screen').then((got) => { if (id === null) void got.release().catch(() => undefined); else light = got; }).catch(() => undefined).finally(() => { lighting = false; });
  };
  /** 위치 읽기와 시계와 화면 켜 두기를 모두 멈춘다. */
  const pause = () => {
    if (id !== null) geo.clearWatch(id);
    id = null;
    clearTimeout(quiet);
    const had = light; light = null;
    void had?.release().catch(() => undefined);
  };
  /** 다른 앱에 다녀왔다. 폰이 기억해 둔 떠나기 전 자리 말고 새로 잰 자리부터 쓴다. */
  let back = false;
  const run = () => {
    if (closed || id !== null) return;
    const mine = geo.watchPosition((pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      if (closed || id !== mine || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
      last = [longitude, latitude];
      stayAwake(); // 위치가 실제로 온 뒤에만 켜 둔다. 거절한 손님의 화면은 그대로 꺼진다.
      onFix({ at: last, weak: accuracy > WEAK_M, error: accuracy });
      clearTimeout(quiet);
      quiet = setTimeout(() => { if (last) onFix({ at: last, weak: true }); }, QUIET_MS);
    }, (error) => {
      if (closed || id !== mine) return;
      if (error.code === 1) { wanted = false; stop(); onNone('denied'); }
      else if (last) onFix({ at: last, weak: true });
      else onNone('waiting');
    }, { enableHighAccuracy: true, maximumAge: back ? 0 : 5000, timeout: 20_000 });
    id = mine;
  };
  // 폰을 잠그거나 다른 앱으로 가면 그 자리에서 멈추고, 돌아오면 다시 읽는다.
  const leave = () => { if (id === null) return; pause(); last = null; back = true; onNone('away'); };
  const onSight = () => { if (document.visibilityState === 'hidden') leave(); else run(); };
  const stop = () => {
    closed = true;
    pause();
    document.removeEventListener('visibilitychange', onSight);
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', onSight);
  };
  document.addEventListener('visibilitychange', onSight);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', onSight);
  onSight();
  return stop;
}
