/**
 * The code of the pages that have a static page in the new look (2026-12-20).
 *
 * The app draws over a finished static page. Its page code is a chunk of its own, so lazy() showed a grey
 * placeholder in between, half a second to 2 seconds on a slow phone. src/main.tsx now asks for the page of
 * the address before the first render, and lazy() finds it ready.
 */
const pages = new Map<string, (path: string) => Promise<unknown>>();

/**
 * Wraps the loader of a lazy() page: asked for once, known by its route, and asked for again if it failed.
 * `also` = what else that address cannot be drawn without (the text of a guide). Only loadPage asks for it.
 */
export function page<T>(route: string, load: () => Promise<T>, also?: (path: string) => Promise<unknown>): () => Promise<T> {
  let asked: Promise<T> | undefined;
  let ready: { module: T } | undefined;
  const ask = () => (asked ||= load().then((module) => {
    ready = { module };
    return module;
  }, (error) => {
    asked = undefined;
    throw error;
  }));
  pages.set(route, also ? (path) => Promise.all([ask(), also(path)]) : ask);
  // A settled promise still answers one tick later, and React shows the placeholder for that tick (at least
  // 0.3 s). lazy() only calls then(), so a page that is here answers at once.
  return () => {
    if (!ready) return ask();
    const { module } = ready;
    return { then: (done: (value: T) => void) => done(module) } as unknown as Promise<T>;
  };
}

/** The page of an address. `/tours/abc` is known as `/tours/:slug` unless it has a page of its own. */
export function loadPage(path: string): Promise<unknown> | undefined {
  const route = path.replace(/(.)\/+$/, '$1');
  return (pages.get(route) || pages.get(route.replace(/[^/]+$/, ':slug')))?.(route);
}
