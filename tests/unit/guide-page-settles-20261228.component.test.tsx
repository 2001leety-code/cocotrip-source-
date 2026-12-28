// @vitest-environment jsdom
import React, { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
void React;

// Found on the operator's PC before release: the loader was a new function on each render, so the effect asked
// for the text, drew it and asked again without end, and the phone was busy for as long as the guide was open.
// The real guideBodies on purpose: the tests with a stand-in for it could not see this.

vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));

import { GuideDetailPage } from '../../src/pages/GuidePage';
import { guideBodyLoader } from '../../src/sections/guide/guideBodies';

const slug = '2026-korea-winter-guide-skiing-ice';
afterEach(cleanup);

describe('an open guide', () => {
  it('stops drawing once its text is on screen', async () => {
    let commits = 0;
    render(
      <Profiler id="guide" onRender={() => { commits += 1; }}>
        <MemoryRouter initialEntries={[`/guide/${slug}`]}>
          <Routes><Route path="/guide/:slug" element={<GuideDetailPage />} /></Routes>
        </MemoryRouter>
      </Profiler>,
    );
    await waitFor(() => expect(document.querySelector('[data-testid="guide-article"]')?.textContent).toMatch(/ski/i));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const settled = commits;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(commits).toBe(settled);
    expect(commits).toBeLessThan(10);
  });

  it('has one loader for each article', () => {
    expect(guideBodyLoader(slug)).toBeTypeOf('function');
    expect(guideBodyLoader(slug)).toBe(guideBodyLoader(slug));
    expect(guideBodyLoader('no-such-guide')).toBeUndefined();
  });
});
