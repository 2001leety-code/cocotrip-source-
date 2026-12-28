import type { GuideDoc } from './guideCopy';

/**
 * The text of the guides, one chunk per article (moved out of GuidePage.tsx 2026-12-28).
 *
 * src/main.tsx asks for the text of the address before the app draws over the static page. A text that is
 * already here is drawn in the first commit, and one that did not arrive leaves the static article on screen
 * (keepStaticPage.ts) instead of "this guide did not load".
 */
const modules = import.meta.glob<{ default: GuideDoc }>('../../content/guides/*.json');
const loaded = new Map<string, GuideDoc>();

/** Undefined = there is no such article. */
export function guideBodyLoader(slug: string | undefined): (() => Promise<GuideDoc>) | undefined {
  const load = slug ? modules[`../../content/guides/${slug}.json`] : undefined;
  if (!slug || !load) return undefined;
  return () => load().then((module) => {
    loaded.set(slug, module.default);
    return module.default;
  });
}

export function loadGuideBody(slug: string): Promise<GuideDoc | undefined> {
  return guideBodyLoader(slug)?.() || Promise.resolve(undefined);
}

export function loadedGuideBody(slug: string | undefined): GuideDoc | undefined {
  return slug ? loaded.get(slug) : undefined;
}
