const key = 'ct_guest_chat';
let memory: string | undefined;
let closing: Promise<boolean> | undefined;
let queue = Promise.resolve();

// Put a guest open already in flight ahead of a sign-in, even in another tab.
export async function inCookieOrder<T>(run: () => Promise<T>): Promise<T> {
  if (!memory && navigator.locks) return await navigator.locks.request(key, run);
  const next = queue.then(run);
  queue = next.then(() => {}, () => {});
  return next;
}

function mark() {
  if (memory) return memory;
  try { return localStorage.getItem(key); }
  catch { memory = 'unknown'; return memory; }
}

function save(value: 'guest' | 'pending' | 'clean') {
  if (memory) { memory = value; return; }
  try { localStorage.setItem(key, value); }
  catch { memory = value; }
}

export function rememberGuestChat() {
  const state = mark();
  if (state === 'pending') return false;
  if (state !== 'guest') save('guest');
  return true;
}

async function forget() {
  // A different tab may have finished while we waited. Leave any newer guest alone.
  const state = mark();
  if (state === 'clean' || state === 'guest') return true;
  if (state !== 'pending') save('pending');
  const res = await fetch('/api/booking-chat', {
    method: 'POST', credentials: 'same-origin', referrerPolicy: 'origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'forget' }),
  });
  if (!res.ok || !(await res.json()).ok) return false;
  save('clean');
  return true;
}

export function closeGuestChats(signedIn = false) {
  if (closing) return closing;
  const state = mark();
  if (state !== 'pending') {
    if (!signedIn || state === 'clean') return true;
    save('pending'); // A missing mark says nothing about HttpOnly cookies.
  }
  closing = inCookieOrder(forget)
    .catch(() => false).finally(() => { closing = undefined; });
  return closing;
}
