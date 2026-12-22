/**
 * 운영센터에서 항목을 눌러 다녀왔을 때 빈 화면부터 다시 기다리지 않게, 마지막으로 읽은 자료를 잠시 들고 있는다.
 * 메모리에만 두고(저장소에 쓰지 않음) 같은 계정에게만 돌려준다. 화면은 이 자료를 보인 뒤 바로 새로 읽는다.
 */
const MAX_AGE_MS = 10 * 60 * 1000;
let entry: { uid: string; data: unknown; at: number } | null = null;

export function readOpsCache<T>(uid: string | undefined, now = Date.now()): T | null {
  if (!uid || !entry || entry.uid !== uid || now - entry.at > MAX_AGE_MS) return null;
  return entry.data as T;
}

export function writeOpsCache(uid: string | undefined, data: unknown, now = Date.now()) {
  if (uid) entry = { uid, data, at: now };
}

export function clearOpsCache() {
  entry = null;
}
