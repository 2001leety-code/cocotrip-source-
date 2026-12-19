import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Home V3, package 1. The look itself is checked on screenshots; these lock what a later
 * edit could break without anyone seeing it: the flag, the token set, and the film rules.
 */
const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf-8');
const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const V3 = 'src/sections/home/v3';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function flag(url: string, env = '') {
  vi.resetModules();
  vi.stubEnv('VITE_FEATURE_HOME_V3', env);
  vi.stubGlobal('window', { location: new URL(url, 'https://example.test') });
  return (await import('@/lib/homeV3Flag')).HOME_V3;
}

describe('flag', () => {
  it('is off by default and for any value but 1', async () => {
    expect(await flag('/')).toBe(false);
    expect(await flag('/?homeV3=0')).toBe(false);
    expect(await flag('/', 'false')).toBe(false);
  });

  it('opens with ?homeV3=1 or the env switch', async () => {
    expect(await flag('/?homeV3=1')).toBe(true);
    expect(await flag('/', 'true')).toBe(true);
  });

  it('the live home only reaches V3 through the flag and a lazy chunk', () => {
    const home = read('src/sections/home/index.tsx');
    expect(home).toMatch(/if \(HOME_V3\) \{[\s\S]{0,400}return <HomeV3 /);
    expect(home).toContain("lazy(page('home-v3', () => import('./v3/HomeV3')");
    expect(home).not.toMatch(/from '\.\/v3\//);
    // Asked for together with the home chunk, after it (sheet order), and only with the flag on.
    expect(read('src/App.tsx')).toMatch(/const home = import\('@\/sections\/home'\);[\s\S]{0,300}if \(HOME_V3\) import\('@\/sections\/home\/v3\/HomeV3'\)/);
    for (const file of ['src/App.tsx', 'src/main.tsx', 'src/index.css', 'src/sections/Header.tsx']) {
      expect(read(file), file).not.toMatch(/home-v3-base|customer-cream\.css/);
    }
  });
});

describe('cream tokens', () => {
  const tokens = (css: string) => new Set([...code(css).matchAll(/(--ec-[\w-]+)\s*:/g)].map((m) => m[1]));

  it('set every role the night look sets, so no dark value shows through', () => {
    const cream = tokens(read('src/styles/customer-cream.css'));
    const missing = [...tokens(read('src/styles/customer-night.css'))]
      .filter((name) => !cream.has(name) && !name.startsWith('--ec-night-')); // the night look's own font
    expect(missing).toEqual([]);
  });

  it('hold no gradient and no blanket transition', () => {
    expect(code(read('src/styles/customer-cream.css'))).not.toMatch(/gradient|transition:\s*all/);
    expect(code(read('src/styles/home-v3-base.css'))).not.toMatch(/transition:\s*all/);
  });

  it('every V3 rule outside the V3 markup is scoped to .ec-cream', () => {
    const css = code(read('src/styles/home-v3-base.css'));
    const selectors = [...css.matchAll(/(?:^|[{};])\s*([^@{};]+?)\s*\{/g)]
      .flatMap((m) => m[1].split(/,(?![^()]*\))/))
      .map((s) => s.trim())
      .filter((s) => s && !/^(from|to|\d+%)$/.test(s));
    expect(selectors.length).toBeGreaterThan(100);
    expect(selectors.filter((s) => !/\.ec-cream|\.v3-|\.home-v3/.test(s))).toEqual([]);
  });
});

describe('V3 components', () => {
  const files = readdirSync(resolve(ROOT, V3)).filter((f) => f.endsWith('.tsx'));

  it('ship without an animation library', () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      expect(read(`${V3}/${file}`), file).not.toMatch(/from '(framer-motion|gsap)/);
    }
  });

  it('take the first tour, its page and its price from the tour data', () => {
    const src = read(`${V3}/FirstTours.tsx`);
    expect(src).toContain("'tour-seoul-city'");
    expect(src).toContain('getTourPriceKRW(tour.id, tour.priceFrom, tour.priceUnit)');
    expect(src).not.toMatch(/\d{2,3},\d{3}/);
  });

  it('keep the city and region links of the live home', () => {
    const src = read(`${V3}/HomeV3.tsx`);
    expect(src).toContain('/planner?prefillRegions=${city.key}');
    expect(src).toContain('<RegionLinks copy={copy} regions={regions} />');
  });

  it('film: poster first, video after load, none of it in the static page', () => {
    const src = read(`${V3}/FilmLayer.tsx`);
    const home = read('src/sections/home/index.tsx');
    const css = read('src/styles/home-v3-base.css');
    const phone = /const UPRIGHT_PHONE = '([^']+)'/.exec(home)?.[1];
    expect(home).toContain("preload('/home-v3/CocoTrip-A-poster-phone.webp', { as: 'image', media: UPRIGHT_PHONE, fetchPriority: 'high' })");
    expect(home).toContain("preload('/home-v3/CocoTrip-A-poster.webp', { as: 'image', media: `not all and ${UPRIGHT_PHONE}`, fetchPriority: 'high' })");
    // Same query in both places, or a phone would load both pictures.
    expect(css.replace(/\r/g, '')).toContain(`@media ${phone} {\n  .v3-film { background-image: url('/home-v3/CocoTrip-A-poster-phone.webp'); }`);
    expect(src).toContain("window.addEventListener('load', onLoad, { once: true })");
    expect(src).toContain('prefers-reduced-motion: reduce');
    expect(src).toContain('saveData === true');
    expect(src.match(/data-prerender-strip=""/g)).toHaveLength(2);
    expect(css).toContain("url('/home-v3/CocoTrip-A-poster.webp')");
  });

  it('phone crop follows the agreed stops, eased, and never leaves the film', async () => {
    const { phoneCropAt } = await import('@/sections/home/v3/filmCrop');
    for (const [t, x] of [[0, 0.45], [7.4, 0.62], [10.8, 0.2], [11.5, 0.2], [12, 0.2], [15, 0.42], [15.04, 0.42]]) {
      expect(phoneCropAt(t), `${t}s`).toBeCloseTo(x, 5);
    }
    expect(phoneCropAt(9.1)).toBeCloseTo(0.41, 5); // halfway between 7.4 s and 10.8 s
    expect(phoneCropAt(7.5)).toBeGreaterThan(0.618); // starts slowly
    for (let t = 0; t <= 15; t += 0.05) {
      expect(phoneCropAt(t)).toBeGreaterThanOrEqual(0.2 - 1e-9);
      expect(phoneCropAt(t)).toBeLessThanOrEqual(0.62 + 1e-9);
    }
  });

  it('phone first screen is the film itself: no sand panel, still crop at 20%', () => {
    const css = code(read('src/styles/home-v3-base.css'));
    expect(css).not.toContain('--film-h');
    expect(css).toContain('var(--film-x, 0.2)');
    expect(css).toMatch(/\.v3-film \{ background-position: 20% 50%; \}/);
    expect(css.match(/\.v3-hero__body \{[^}]*\}/g)?.join('')).not.toContain('--ecp-sand');
  });

  it('fonts are asked for by the V3 chunk only, not while prerendering', () => {
    const src = read(`${V3}/HomeV3.tsx`);
    expect(src).toContain('fonts.googleapis.com/css2?family=Italiana');
    expect(src).toContain('__PRERENDER_INJECTED');
    expect(read('index.html')).not.toContain('Italiana');
  });
});
