import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isCustomerNightPath, isHomeChromePath } from '@/lib/customerNight';

describe('theme class per route (home V3 flag)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const load = async (env: string) => {
    vi.resetModules();
    vi.stubEnv('VITE_FEATURE_HOME_V3', env);
    return (await import('@/lib/customerNight')).customerThemeClass;
  };
  const others = ['/planner', '/tours', '/tours/seoul-city-full-day', '/charter', '/guide'];

  it('flag off: home stays night like every customer route', async () => {
    const theme = await load('');
    for (const p of ['/', ...others]) expect(theme(p), p).toBe('ec-night');
  });

  it('flag on: every guest page turns cream, an unknown address and the two account harnesses included', async () => {
    const theme = await load('true');
    const creamPages = ['/', ...others, '/charter/', '/planner/share/abc', '/my-plans', '/my-plans/abc', '/mypage', '/booking/manage', '/s/abc', '/region/seoul', '/map', '/assistant',
      '/community/post/x', '/guide/x', '/about', '/terms', '/privacy', '/travel-terms', '/links', '/whatsapp-support', '/account-deletion', '/no-such-page', '/administration', '/dev/mypage-editorial', '/dev/my-plans-editorial/'];
    for (const p of creamPages) expect(theme(p), p).toBe('ec-cream');
  });

  it('internal routes never carry a customer theme', async () => {
    for (const env of ['', 'true']) {
      const theme = await load(env);
      for (const p of ['/admin', '/admin/x', '/Admin/x', '/mood', '/mood/x', '/dev/transit-test', '/dev/mypage-editorial/x', '/preview/mobile-home']) expect(theme(p), p).toBeUndefined();
    }
  });
});

describe('home chrome predicate (Home + exact /planner only)', () => {
  it('matches Home and the exact planner entry', () => {
    expect(isHomeChromePath('/')).toBe(true);
    expect(isHomeChromePath('/planner')).toBe(true);
  });

  it('leaves every other night route on the shared shell', () => {
    for (const p of ['/tours', '/tours/seoul-night', '/planner/share', '/planner/x', '/planner/share/abc', '/planner/','/my-plans/abc', '/charter', '/admin']) {
      expect(isHomeChromePath(p), p).toBe(false);
    }
  });

  it('Header and Footer gate Home chrome on the shared predicate, not a literal path', () => {
    const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf-8');
    const header = read('src/sections/Header.tsx');
    const footer = read('src/sections/Footer.tsx');
    expect(header).toContain('isHomeChromePath(location.pathname)');
    expect(header).not.toMatch(/homeChrome = location\.pathname === '\/'/);
    expect(header).not.toMatch(/compactHeader = isCompactViewport && location\.pathname === '\/'/);
    expect(footer).toContain('isHomeChromePath(pathname)');
    // Direct /planner visits need Home's stylesheet without passing through Home.
    expect(read('src/pages/PlannerPage/index.tsx')).toContain("import '@/styles/home-dope.css';");
  });
});

describe('customer night scope predicate', () => {
  it('covers customer routes by exact path or `/` child', () => {
    for (const p of [
      '/', '/tours', '/tours/seoul-night', '/planner', '/charter', '/guide/abc', '/region/busan',
      '/community', '/community/post/1', '/my-plans', '/my-plans/abc', '/s/xyz', '/mypage',
      '/about', '/terms', '/privacy', '/travel-terms', '/account-deletion', '/map', '/assistant',
      '/links', '/whatsapp-support',
    ]) {
      expect(isCustomerNightPath(p), p).toBe(true);
    }
  });

  it('excludes admin, mood, DEV harnesses and charter-legacy', () => {
    for (const p of [
      '/admin', '/admin/plans', '/admin/preview-ai-center', '/mood', '/mood/dev-ui', '/dev/mypage-editorial',
      '/preview/mobile-home', '/charter-legacy', '/charter-new', '/toursx', '/settings',
    ]) {
      expect(isCustomerNightPath(p), p).toBe(false);
    }
  });
});

describe('customer night portal / charter class scope (source contract)', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf-8');

  it('MobileSelectDrawer only gets a theme from the customer planner callers, and it is the one of the route', () => {
    const drawer = read('src/components/MobileSelectDrawer.tsx');
    expect(drawer).not.toMatch(/className="[^"]*ec-night/);
    expect(drawer).toContain("contentClassName = ''");
    const step = read('src/components/WizardForm/WizardStep2Details.tsx');
    expect(step).toContain("const drawerTheme = () => customerThemeClass(window.location.pathname) || 'ec-night';");
    expect(step.match(/contentClassName=\{drawerTheme\(\)\}/g)).toHaveLength(2);
    expect(step).not.toContain('contentClassName="ec-night"');
    expect(read('src/pages/PlannerPage/components/CourseBuilderShell.tsx')).toContain("<DialogContent showCloseButton={false} className={`${customerThemeClass(window.location.pathname) || 'ec-night'} ");
    expect(read('src/pages/CharterPage.tsx')).not.toContain('contentClassName');
  });

  it('/charter carries the `.ec-charter` scope; /charter-legacy does not', () => {
    const page = read('src/pages/CharterNewPage.tsx');
    expect(page).toContain('ec-charter');
    expect(page).not.toContain("'m-page cocotrip-mobile-charter'");
    expect(read('src/pages/CharterPage.tsx')).not.toContain('ec-charter');
  });
});
