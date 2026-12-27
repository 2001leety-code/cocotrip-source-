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
function show(next: boolean) {
  if (closed === next) return;
  closed = next;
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
export function knowLock(on: boolean, isReady = true) { known = { on, at: Date.now(), ready: isReady }; }
export const knownWithin = (ms: number) => known !== null && Date.now() - known.at < ms;
export const lockIsOn = () => known?.on === true;
/** 서버가 아직 답하지 않았으면 이 기기에 남긴 표시를 믿는다. 새로 고친 뒤 인터넷이 끊겨도 안 쓰면 가리게. */
export const lockMayBeOn = () => (known ? known.on : read(local, ON));
/** 이 기능이 아예 켜지지 않은 사이트라고 서버가 말했는가. */
export const lockIsAbsent = () => known?.ready === false;

/**
 * 서버가 "열려 있다" 고 마지막으로 말해 준 것이 언제까지인가. 이때를 넘기면 다시 물어보고, 물어볼 수 없으면 가린다.
 * 물어본 때부터 센다(답이 늦게 와도 서버보다 오래 열어 두지 않는다).
 */
let trustedUntil: number | null = null;
export const trustUntil = (at: number) => { trustedUntil = at; };
export const trustedOnce = () => trustedUntil !== null;
export const trustIsOver = () => trustedUntil !== null && Date.now() >= trustedUntil;

/** 마지막으로 만진 때. 창 여러 개가 함께 쓴다: 한 창에서 일하는 동안 다른 창이 잠그지 않는다. */
const TOUCHED = 'cocotrip.controlTouched';
let touchedAt = Date.now();
let sharedAt = 0;
export function noteTouch() {
  touchedAt = Date.now();
  if (touchedAt - sharedAt < 10_000 || !lockMayBeOn()) return;
  sharedAt = touchedAt;
  try { localStorage.setItem(TOUCHED, String(touchedAt)); } catch { /* 이 창의 시간만 본다 */ }
}
export function idleFor() {
  let shared = 0;
  try { shared = Number(localStorage.getItem(TOUCHED)) || 0; } catch { /* 이 창의 시간만 본다 */ }
  return Date.now() - Math.max(touchedAt, Math.min(shared, Date.now()));
}

/** 이 창에서 이미 열었는가. */
export const openedHere = () => read(session, OPEN);
/** 이 브라우저에 등록한 열쇠가 있는가. 없으면 지문 창을 저절로 띄우지 않는다. */
export const keyIsHere = () => read(local, KEY_HERE);
export const rememberKeyHere = () => write(local, KEY_HERE, true);

export function closeControl() { write(local, ON, true); write(session, OPEN, false); show(true); }
export function openControl() { write(session, OPEN, true); show(false); }
/** 잠금이 켜져 있다. 다음에 앱을 열 때 자료보다 잠금 화면이 먼저 보이게 적어 둔다. */
export const rememberLock = () => write(local, ON, true);
/** 잠금이 꺼져 있다. */
export function freeControl() { write(local, ON, false); write(session, OPEN, false); show(false); }
/** 새 로그인으로 다시 읽기 직전. 화면은 그대로 두고 표시만 남긴다. */
export const markOpened = () => write(session, OPEN, true);
