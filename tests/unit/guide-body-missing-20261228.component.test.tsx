// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
void React;

// The winter guide was out of Google for five weeks (crawled 2026-11-21, "excluded by noindex"): the page put
// noindex on itself whenever the text file of the article did not arrive.

const bodies = vi.hoisted(() => ({ load: vi.fn(), early: vi.fn() }));
vi.mock('@/sections/guide/guideBodies', () => ({
  guideBodyLoader: () => bodies.load,
  loadedGuideBody: bodies.early,
}));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));

import { GuideDetailPage } from '../../src/pages/GuidePage';

const slug = '2026-korea-winter-guide-skiing-ice';
const doc = { slug, title: 'Winter', description: 'd', published: '2026-07-24', updated: '2026-12-20', labels: [], html: '<p>Ski text</p>' };
const open = () => render(
  <MemoryRouter initialEntries={[`/guide/${slug}`]}>
    <Routes><Route path="/guide/:slug" element={<GuideDetailPage />} /></Routes>
  </MemoryRouter>,
);
const robots = () => document.querySelector('meta[name="robots"]')?.getAttribute('content');

beforeEach(() => {
  bodies.load.mockReset();
  bodies.early.mockReset();
  document.head.innerHTML = '<meta name="robots" content="index, follow">';
});
afterEach(cleanup);

describe('a published guide whose text did not arrive', () => {
  it('says so to the reader and stays open to Google', async () => {
    bodies.load.mockRejectedValue(new Error('404'));
    open();
    await waitFor(() => expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument());
    expect(robots()).toBe('index, follow');
  });

  it('a text that is there but has nothing to show is still closed', async () => {
    bodies.load.mockResolvedValue({ ...doc, html: '<script>x</script>' });
    open();
    await waitFor(() => expect(robots()).toBe('noindex, nofollow'));
  });

  it('a text asked for before the first render is drawn in the first commit, with the links to our tour', () => {
    bodies.load.mockReturnValue(new Promise(() => {}));
    bodies.early.mockReturnValue(doc);
    open();
    expect(screen.getByTestId('guide-article')).toHaveTextContent('Ski text');
    expect(screen.getByRole('link', { name: 'Winter Snow Park & Starlight Garden Tour' })).toHaveAttribute('href', '/tours/winter-snow-starlight-garden-tour');
  });
});
