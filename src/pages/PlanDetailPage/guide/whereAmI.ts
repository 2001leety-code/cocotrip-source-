// 손님의 위치. 손님이 단추를 눌러야 묻고, 지도 화면이 떠 있는 동안만 읽는다. 읽은 자리는 화면에 점을 그리는 데만 쓰고 저장하거나 보내지 않는다.
import type { LngLat } from '@/lib/maps/streetWay';

export interface Fix { at: LngLat; /** 오차(m)가 크거나 한동안 새 자리가 오지 않았다. */ weak: boolean }
export type NoFix = 'denied' | 'waiting' | 'unable';

/** 이보다 오래 새 자리가 없으면 지하로 들어갔거나 끊긴 것으로 본다. */
const QUIET_MS = 20_000;
const WEAK_M = 120;
/** 한 번 켠 손님에게는 다음 길에서 다시 누르라고 하지 않는다. 페이지를 새로 열면 다시 묻는다. */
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
  let closed = false;
  // 화면이 꺼지면 위치도 멈춘다. 걷는 동안 화면을 켜 둔다(못 하는 폰은 그냥 둔다).
  const stayAwake = () => {
    const lock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (closed || !lock || document.visibilityState !== 'visible') return;
    lock.request('screen').then((got) => { if (closed) void got.release().catch(() => undefined); else light = got; }).catch(() => undefined);
  };
  const sleep = () => { document.removeEventListener('visibilitychange', stayAwake); const had = light; light = null; void had?.release().catch(() => undefined); };
  const id = geo.watchPosition((pos) => {
    const { latitude, longitude, accuracy } = pos.coords;
    if (closed || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    // 위치가 실제로 온 뒤에만 켜 둔다. 거절한 손님의 화면은 그대로 꺼진다.
    if (!last) { stayAwake(); document.addEventListener('visibilitychange', stayAwake); }
    last = [longitude, latitude];
    onFix({ at: last, weak: accuracy > WEAK_M });
    clearTimeout(quiet);
    quiet = setTimeout(() => { if (last) onFix({ at: last, weak: true }); }, QUIET_MS);
  }, (error) => {
    if (closed) return;
    if (error.code === 1) { wanted = false; closed = true; geo.clearWatch(id); clearTimeout(quiet); sleep(); onNone('denied'); }
    else if (last) onFix({ at: last, weak: true });
    else onNone('waiting');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20_000 });
  return () => {
    closed = true;
    geo.clearWatch(id);
    clearTimeout(quiet);
    sleep();
  };
}
