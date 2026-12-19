/**
 * The code of the pages that have a static page in the new look (2026-12-20).
 *
 * The app draws over a finished static page. Its page code is a chunk of its own, so lazy() showed a grey
 * placeholder in between, half a second to 2 seconds on a slow phone. src/main.tsx now asks for the page of
 * the address before the first render, and lazy() finds it ready.
 */
const pages = new Map<string, () => Promise<unknown>>();

/** Wraps the loader of a lazy() page: asked for once, known by its route, and asked for again if it failed. */
export function page<T>(route: string, load: () => Promise<T>): () => Promise<T> {
  let asked: Promise<T> | undefined;
  let ready: { module: T } | undefined;
  const ask = () => (asked ||= load().then((module) => {
    ready = { module };
    return module;
  }, (error) => {
    asked = undefined;
    throw error;
  }));
  pages.set(route, ask);
  // A settled promise still answers one tick later, and React shows the placeholder for that tick (at least
  // 0.3 s). lazy() only calls then(), so a page that is here answers at once.
  return () => {
    if (!ready) return ask();
    const { module } = ready;
    return { then: (done: (value: T) => void) => done(module) } as unknown as Promise<T>;
  };
}

export function loadPage(path: string): Promise<unknown> | undefined {
  const route = path.replace(/(.)\/+$/, '$1');
  return (pages.get(route) || (route.startsWith('/tours/') ? pages.get('/tours/:slug') : undefined))?.();
}
