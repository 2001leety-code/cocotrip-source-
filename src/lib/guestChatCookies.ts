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

function save(value: string) {
  if (memory) { memory = value || undefined; return; }
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { memory = value || 'unknown'; }
}

export function rememberGuestChat() {
  const state = mark();
  if (!state || state === 'unknown') save('guest');
}

async function forget(waitingForFirstOpen: boolean) {
  const state = mark();
  // A different tab may have finished while we waited. Leave any newer guest alone.
  if (waitingForFirstOpen && state === 'guest') save('pending');
  else if (state !== 'pending') return true;
  const res = await fetch('/api/booking-chat', {
    method: 'POST', credentials: 'same-origin', referrerPolicy: 'origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'forget' }),
  });
  if (!res.ok || !(await res.json()).ok) return false;
  save('');
  return true;
}

export function closeGuestChats(signedIn = false) {
  if (closing) return closing;
  const state = mark();
  if (!signedIn && state !== 'pending') return true;
  if (state && state !== 'pending') save('pending'); // Survive reload while waiting for the lock or the network.
  closing = inCookieOrder(() => forget(!state))
    .catch(() => false).finally(() => { closing = undefined; });
  return closing;
}
