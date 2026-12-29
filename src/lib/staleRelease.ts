/**
 * One reload when a screen could not open because a new release replaced its file (2026-12-29).
 *
 * A window left open across a release still asks for the files of the old one. They are gone, lazy() throws,
 * and the guest got the error screen until they pressed the retry button (seen on the installed app, right
 * after coming back from the Google window). ErrorBoundary asks here first.
 *
 * It reloads only if all of this holds:
 * - the error is a missing page file, not a fault in our own code
 * - the live site answers and names another entry file than this window runs. So nothing happens offline
 *   (the browser's own "no internet" page would be worse than ours), nor when a file of the current release fails
 * - this window has not reloaded for that release before. A service worker that keeps answering with the old
 *   page would otherwise go round without end. Where that cannot be remembered, nothing is reloaded
 *
 * The caller must not ask while a payment is open.
 */
const KEY = 'cc-stale-release-reload';
const ENTRY = /entry-[\w-]+\.js/;

/** The words of Chrome, Firefox and Safari for a lazy page that did not arrive, and Vite's for its styles. */
const MISSING_FILE = /dynamically imported module|importing a module script|unable to preload css/i;

export function isMissingFileError(error: unknown): boolean {
  return MISSING_FILE.test(String(error));
}

/** True = the window is reloading, on the same address. False = show the error screen. */
export async function reloadForNewRelease(reload = () => window.location.reload()): Promise<boolean> {
  try {
    const running = document.querySelector('script[src*="/assets/entry-"]')?.outerHTML.match(ENTRY)?.[0];
    // The query keeps the service worker's stored home page from answering. A browser without
    // AbortSignal.timeout throws here and shows the error screen, as before.
    const answer = await fetch('/?release-check', { cache: 'no-store', signal: AbortSignal.timeout(4_000) });
    const live = answer.ok && (await answer.text()).match(ENTRY)?.[0];
    if (!running || !live || live === running || sessionStorage.getItem(KEY) === live) return false;
    sessionStorage.setItem(KEY, live);
    reload();
    return true;
  } catch {
    return false; // no internet, or a browser that keeps nothing
  }
}
