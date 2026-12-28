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

const loaders = new Map<string, () => Promise<GuideDoc>>(
  Object.entries(modules).map(([file, load]) => {
    const slug = file.slice('../../content/guides/'.length, -'.json'.length);
    return [slug, () => load().then((module) => {
      loaded.set(slug, module.default);
      return module.default;
    })];
  }),
);

/**
 * Undefined = there is no such article. The same function every time: GuidePage has it among the dependencies
 * of its effect, and a new one on each render asked for the text, drew, and asked again without end.
 */
export function guideBodyLoader(slug: string | undefined): (() => Promise<GuideDoc>) | undefined {
  return slug ? loaders.get(slug) : undefined;
}

export function loadGuideBody(slug: string): Promise<GuideDoc | undefined> {
  return guideBodyLoader(slug)?.() || Promise.resolve(undefined);
}

export function loadedGuideBody(slug: string | undefined): GuideDoc | undefined {
  return slug ? loaded.get(slug) : undefined;
}
