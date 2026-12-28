/**
 * Leaves the finished static page on screen when the code of that page did not load (2026-12-28).
 *
 * Every public page is a complete HTML page before any script runs. The app then draws over it, and if the
 * page's own chunk was missing it drew the error screen: 162 letters, the same on every address. Google keeps
 * what is on screen after the scripts ran, and it does ask for files of an older release (Search Console,
 * 2026-12-09: eleven /assets/*.js answered 404). A page seen like that looks like a copy of all the others.
 *
 * The links of the static page work by themselves. Its buttons and fields do not, so the first press on one
 * loads the page again, which brings the files of the current release. If the code is missing that time too,
 * the app draws its error screen, with the retry button and WhatsApp. Where that cannot be remembered (a window
 * with storage switched off) nothing is kept: every press would load the page again, without end.
 */
const KEY = 'cc-page-code-retry';

/** A press on something that only works once the app runs. A link works by itself, and text is only read. */
export function needsApp(event: Event): boolean {
  const control = (event.target as Element | null)?.closest?.('a[href], button, [role="button"], input, select, textarea, summary');
  return Boolean(control && !control.matches('a[href], summary'));
}

/** For a page whose code did arrive: a later failure on the same address starts over. */
export function forgetRetry(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing was remembered */ }
}

/** False = there is no static page of this address to keep: draw the app as before. */
export function keepStaticPage(doc: Document = document, reload: () => void = () => window.location.reload()): boolean {
  const path = window.location.pathname;
  if (!doc.documentElement.hasAttribute('data-prerender-route')) return false;
  if (doc.getElementById('cc-route-mismatch') || !doc.querySelector('#root main')) return false;
  // The opening of the installed app waits for the app to say it is ready.
  if ((window as unknown as { __splash?: string }).__splash) return false;
  try {
    const again = sessionStorage.getItem(KEY) === path;
    sessionStorage.setItem(KEY, path);
    sessionStorage.removeItem(KEY);
    if (again) return false;
  } catch {
    return false;
  }

  let reloading = false; // a checkbox sends click and input
  const retry = (event: Event) => {
    if (reloading || !needsApp(event)) return;
    reloading = true;
    try { sessionStorage.setItem(KEY, path); } catch { /* it could be written a moment ago */ }
    reload();
  };
  doc.addEventListener('click', retry);
  doc.addEventListener('input', retry); // typed from the keyboard, without a click
  return true;
}
