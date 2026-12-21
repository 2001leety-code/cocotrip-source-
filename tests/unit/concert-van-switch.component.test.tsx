/** @vitest-environment jsdom */
/**
 * Concert Private Van switch (operator 2026-12-21): off by default, so merging PR #1616 opens nothing for guests.
 * Screen: VITE_FEATURE_CONCERT_VAN must be exactly 'true'. Order API: CONCERT_VAN_ENABLED (tests/unit/concert-van-order.test.ts).
 */
import React from 'react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.resetModules(); });

async function step2() {
  const { Step2Service } = await import('../../src/components/charter/Step2Service');
  render(<Step2Service state={INITIAL_WIZARD_STATE} patch={() => {}} language="en" />);
  return screen.queryByTestId('charter-concert-link');
}

it.each([[undefined], [''], ['1'], ['TRUE']])('build flag %s: no link to the van in the wizard', async (value) => {
  if (value !== undefined) vi.stubEnv('VITE_FEATURE_CONCERT_VAN', value);
  expect((await import('../../src/lib/concertVanFlag')).CONCERT_VAN_ON).toBe(false);
  expect(await step2()).toBeNull();
});

it("build flag 'true': the wizard links to the van", async () => {
  vi.stubEnv('VITE_FEATURE_CONCERT_VAN', 'true');
  expect((await import('../../src/lib/concertVanFlag')).CONCERT_VAN_ON).toBe(true);
  expect(await step2()).not.toBeNull();
});

it('every place a guest reaches the van is behind the switch', () => {
  const src = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
  expect(src('src/pages/CharterNewPage.tsx')).toMatch(/\{CONCERT_VAN_ON && !completedState && <ConcertVanSection /);
  expect(src('src/sections/MobileHome.tsx')).toMatch(/\.\.\.\(CONCERT_VAN_ON \? \[\{ icon: Music2[^\n]*'\/charter#concert-van'/);
  // Old page: the van link shows only once 'kpop' is picked, and that choice exists only with the switch on (service starts at 'airport').
  expect(src('src/pages/CharterPage.tsx')).toMatch(/\.\.\.\(CONCERT_VAN_ON \? \[\{ id: 'kpop'/);
  expect(src('src/pages/CharterPage.tsx')).toMatch(/useState<ServiceType>\('airport'\)/);
  expect(src('src/components/charter/CharterWizard.tsx')).toMatch(/useState\(\(\) => CONCERT_VAN_ON && \(window\.location\.hash === '#concert-van'/);
  // Outside the files above, no source links to the van section.
  expect(src('public/llms.txt')).not.toMatch(/concert-van/);
  const walk = (dir: string): string[] => readdirSync(join(process.cwd(), dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(process.cwd(), path)).isDirectory() ? walk(path) : /\.(tsx?|json)$/.test(name) ? [path] : [];
  });
  const linking = walk('src').filter((path) => /["']\/charter#concert-van["']|href="#concert-van"/.test(src(path)));
  expect(linking.sort()).toEqual(['src/components/charter/Step2Service.tsx', 'src/pages/CharterPage.tsx', 'src/sections/MobileHome.tsx']);
});
