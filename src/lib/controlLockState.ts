/**
 * 운영자 화면이 지금 잠겨 보이는가 (2026-12-27). 진짜 문은 서버와 데이터베이스 규칙이 지킨다. 여기는 화면만 가린다.
 *
 * 잠금이 켜진 적이 있는 기기에는 표시를 남겨, 다음에 열 때 자료를 그리기 전에 잠금 화면부터 보인다.
 * 연 것은 그 창(탭)에만 적는다. 앱을 새로 열면 다시 지문을 묻고, 새로 고침에는 묻지 않는다.
 */
const ON = 'cocotrip.controlLock';
export const LOCK_MARK = ON;
const OPEN = 'cocotrip.controlOpen';
const KEY_HERE = 'cocotrip.controlKeyHere';
const listeners = new Set<() => void>();

/** 뒤로 가지 않는 시계. 쓰는 중에 기기 시계가 뒤로 맞춰져도 잠그는 때가 늦어지지 않는다. 잠들었다 깨면 기기 시계를 따라 앞으로 간다. */
let base = Date.now() - performance.now();
export function steadyNow() {
  const wall = Date.now();
  const steady = base + performance.now();
  if (wall <= steady) return steady;
  base = wall - performance.now();
  return wall;
}

const read = (store: () => Storage, key: string) => { try { return store().getItem(key) === '1'; } catch { return false; } };
const write = (store: () => Storage, key: string, on: boolean) => { try { if (on) store().setItem(key, '1'); else store().removeItem(key); } catch { /* 못 적으면 다음에 한 번 더 묻는다 */ } };
const local = () => localStorage;
const session = () => sessionStorage;

let closed = typeof window !== 'undefined' && read(local, ON) && !read(session, OPEN);

export const isControlClosed = () => closed;
export function onControlLock(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
let round = 0;
/** 잠기거나 열릴 때마다 바뀐다. 그 전에 물은 것의 답은 옛 답이다. */
export const lockRound = () => round;
function show(next: boolean) {
  if (closed === next) return;
  closed = next;
  round += 1;
  listeners.forEach((listener) => listener());
}

/** 기기 열쇠가 준비됐는가(서버가 그렇다고 한 뒤에만). 준비되기 전에는 메뉴에 나오지 않는다. */
let ready = false;
export const keysAreReady = () => ready;
export function setKeysReady(next: boolean) {
  if (ready === next) return;
  ready = next;
  listeners.forEach((listener) => listener());
}

/** 서버에서 마지막으로 들은 "켜져 있나". 화면을 옮겨 다닐 때마다 다시 묻지 않는다. */
let known: { on: boolean; at: number; ready: boolean } | null = null;
export function knowLock(on: boolean, isReady = true) { known = { on, at: steadyNow(), ready: isReady }; }
export const knownWithin = (ms: number) => known !== null && steadyNow() - known.at < ms;
export const lockIsOn = () => known?.on === true;
/** 서버가 아직 답하지 않았으면 이 기기에 남긴 표시를 믿는다. 새로 고친 뒤 인터넷이 끊겨도 안 쓰면 가리게. */
export const lockMayBeOn = () => (known ? known.on : read(local, ON));
/** 이 기능이 아예 켜지지 않은 사이트라고 서버가 말했는가. */
export const lockIsAbsent = () => known?.ready === false;

/**
 * 서버가 "열려 있다" 고 마지막으로 말해 준 것이 언제까지인가. 이때가 되면 화면을 가린 채 다시 묻고, 물어볼 수 없으면 잠근다.
 * 물어본 때부터 센다(답이 늦게 와도 서버보다 오래 열어 두지 않는다). 새로 고쳐도 늘어나지 않게 이 창에 적어 둔다.
 */
const TRUSTED = 'cocotrip.controlTrusted';
export const LONGEST_TRUST_MS = 12 * 60_000; // 서버가 한 번에 이어 주는 시간
let trusted: number | null = (() => { try { const at = Number(sessionStorage.getItem(TRUSTED)); return at > 0 ? Math.min(at, steadyNow() + LONGEST_TRUST_MS) : null; } catch { return null; } })();
let trustedBy = 0;
let asks = 0;
export const nextAsk = () => { asks += 1; return asks; };
/** ask = 몇 번째 물음의 답인가. 늦게 온 옛 답은 버린다. */
export function trustFor(ms: number, askedAt: number, ask: number) {
  if (ask < trustedBy) return;
  trustedBy = ask;
  trusted = askedAt + Math.min(Math.max(ms, 0), LONGEST_TRUST_MS);
  try { if (lockMayBeOn()) sessionStorage.setItem(TRUSTED, String(trusted)); } catch { /* 새로 고치면 처음부터 10분만 */ }
}
function forgetTrust() { trusted = null; try { sessionStorage.removeItem(TRUSTED); } catch { /* 없어도 된다 */ } }
export const everTrusted = () => trusted !== null;
export const trustLeft = () => (trusted === null ? 0 : trusted - steadyNow());
export const trustIsOver = () => trusted !== null && trustLeft() <= 0;

/** 때가 되어 다시 묻는 동안. 잠근 것은 아니고 화면만 가린다. */
let asking = false;
export const isAsking = () => asking;
export function setAsking(next: boolean) {
  if (asking === next) return;
  asking = next;
  listeners.forEach((listener) => listener());
}

/** 마지막으로 만진 때. 창 여러 개가 함께 쓴다: 한 창에서 일하는 동안 다른 창이 잠그지 않는다. */
const TOUCHED = 'cocotrip.controlTouched';
let touchedAt = steadyNow();
let sharedAt = 0;
export function noteTouch() {
  touchedAt = steadyNow();
  if (touchedAt - sharedAt < 10_000 || !lockMayBeOn()) return;
  sharedAt = touchedAt;
  try { localStorage.setItem(TOUCHED, String(touchedAt)); } catch { /* 이 창의 시간만 본다 */ }
}
export function idleFor() {
  let shared = 0;
  try { shared = Number(localStorage.getItem(TOUCHED)) || 0; } catch { /* 이 창의 시간만 본다 */ }
  return steadyNow() - Math.max(touchedAt, Math.min(shared, steadyNow()));
}

/** 이 창에서 이미 열었는가. */
export const openedHere = () => read(session, OPEN);
/** 이 브라우저에 등록한 열쇠가 있는가. 없으면 지문 창을 저절로 띄우지 않는다. */
export const keyIsHere = () => read(local, KEY_HERE);
export const rememberKeyHere = () => write(local, KEY_HERE, true);

export function closeControl() { forgetTrust(); write(local, ON, true); write(session, OPEN, false); show(true); }
export function openControl() {
  write(session, OPEN, true);
  if (trusted === null) trusted = steadyNow() + 10 * 60_000; // 서버가 남은 시간을 말해 줄 때까지만
  show(false);
}
/** 잠금이 켜져 있다. 다음에 앱을 열 때 자료보다 잠금 화면이 먼저 보이게 적어 둔다. */
export const rememberLock = () => write(local, ON, true);
/** 잠금이 꺼져 있다. */
export function freeControl() { forgetTrust(); write(local, ON, false); write(session, OPEN, false); show(false); }
/** 새 로그인으로 다시 읽기 직전. 화면은 그대로 두고 표시만 남긴다. */
export const markOpened = () => write(session, OPEN, true);
