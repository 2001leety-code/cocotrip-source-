/**
 * One reload when the file of a screen did not arrive (2026-12-29).
 *
 * A window left open across a release still asks for the files of the old one. They are gone, lazy() throws,
 * and the guest got the error screen until they pressed the retry button (seen on the installed app, right
 * after coming back from the Google window). A connection that drops for a moment looks the same. In both
 * cases opening the same address again helps, so ErrorBoundary asks here first.
 *
 * It reloads only if all of this holds:
 * - the error is a missing page file, not a fault in our own code
 * - the live site answers now. Without internet the browser's own page would be worse than our error screen
 * - this window has not reloaded for the release that is live. A service worker that keeps answering with the
 *   old page, or a file that is really missing, would otherwise go round without end. Where that cannot be
 *   remembered, nothing is reloaded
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
export async function reloadOnce(reload = () => window.location.reload()): Promise<boolean> {
  try {
    // The query keeps the service worker's stored home page from answering. A browser without
    // AbortSignal.timeout throws here and shows the error screen, as before.
    const answer = await fetch('/?release-check', { cache: 'no-store', signal: AbortSignal.timeout(4_000) });
    const live = answer.ok && (await answer.text()).match(ENTRY)?.[0];
    if (!live || sessionStorage.getItem(KEY) === live) return false;
    sessionStorage.setItem(KEY, live);
    reload();
    return true;
  } catch {
    return false; // no internet, or a browser that keeps nothing
  }
}
