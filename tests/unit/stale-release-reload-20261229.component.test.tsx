// @vitest-environment jsdom
/**
 * A window left open across a release opens the next page by itself instead of showing the error screen.
 * The real ErrorBoundary, React.lazy and session storage run here; only the live site's answer is played.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import React, { lazy, Suspense } from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const reload = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sentry', () => ({ captureException: vi.fn() }));
vi.mock('@/lib/staleRelease', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/staleRelease')>();
  return { ...real, reloadOnce: () => real.reloadOnce(reload) };
});

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { isMissingFileError } from '@/lib/staleRelease';

const GONE = 'Failed to fetch dynamically imported module: https://cocotripkr.com/assets/MyPlansPage-old.js';
const page = (entry: string) => `<html><head><script type="module" crossorigin src="/assets/${entry}.js"></script></head></html>`;
const live = (body: string, ok = true) => vi.fn<(url: string, init?: RequestInit) => Promise<unknown>>(async () => ({ ok, text: async () => body }));

function open(message: string) {
  const Page = lazy(() => Promise.reject(new TypeError(message)));
  return render(<ErrorBoundary><Suspense fallback={null}><Page /></Suspense></ErrorBoundary>);
}
const errorScreen = () => document.querySelector('a[href*="wa.me"]');

beforeEach(() => {
  reload.mockReset();
  sessionStorage.clear();
  document.head.innerHTML = '<script type="module" src="/assets/entry-old1.js"></script>';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('a page file that did not arrive', () => {
  it('reloads once, with the loading screen and not the error screen', async () => {
    const fetch = live(page('entry-new2'));
    vi.stubGlobal('fetch', fetch);
    open(GONE);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status')).toBeTruthy();
    expect(errorScreen()).toBeNull();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toContain('?'); // past the stored home page of the service worker
    expect(init).toMatchObject({ cache: 'no-store' });
  });

  it('does not go round when the reload brought the same old page again', async () => {
    vi.stubGlobal('fetch', live(page('entry-new2')));
    open(GONE);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    cleanup();
    open(GONE);
    await waitFor(() => expect(errorScreen()).not.toBeNull());
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads once too when the connection dropped for a moment, and then shows the error screen', async () => {
    vi.stubGlobal('fetch', live(page('entry-old1'))); // the release this window runs
    open(GONE);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    cleanup();
    open(GONE); // the file is really missing
    await waitFor(() => expect(errorScreen()).not.toBeNull());
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('works again for the release after that', async () => {
    vi.stubGlobal('fetch', live(page('entry-new2')));
    open(GONE);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    cleanup();
    vi.stubGlobal('fetch', live(page('entry-new3')));
    open(GONE);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });
});

describe('the error screen stays as it was', () => {
  const shown = async () => {
    await waitFor(() => expect(errorScreen()).not.toBeNull());
    expect(reload).not.toHaveBeenCalled();
  };

  it('when there is no internet', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    open(GONE);
    await shown();
  });

  it('when the site answers with an error', async () => {
    vi.stubGlobal('fetch', live(page('entry-new2'), false));
    open(GONE);
    await shown();
  });

  it('when the fault is in our own code: the live site is not even asked', async () => {
    const fetch = live(page('entry-new2'));
    vi.stubGlobal('fetch', fetch);
    open("Cannot read properties of undefined (reading 'x')");
    await shown();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('while a payment is open', async () => {
    const fetch = live(page('entry-new2'));
    vi.stubGlobal('fetch', fetch);
    const paying = document.createElement('iframe');
    paying.name = '__zoid__paypal_buttons__';
    document.body.append(paying);
    open(GONE);
    await shown();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('when the payment frame is inside the screen that breaks', async () => {
    vi.stubGlobal('fetch', live(page('entry-new2')));
    const Popup = lazy(() => Promise.reject(new TypeError(GONE)));
    render(
      <ErrorBoundary>
        <iframe title="pay" name="__zoid__paypal_buttons__" />
        <Suspense fallback={null}><Popup /></Suspense>
      </ErrorBoundary>,
    );
    await shown();
  });

  it('when the browser keeps nothing: it could not know that it had reloaded', async () => {
    vi.stubGlobal('fetch', live(page('entry-new2')));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    open(GONE);
    await shown();
  });
});

describe('wiring', () => {
  it('knows the words of Chrome, Firefox, Safari and Vite', () => {
    for (const message of [
      GONE,
      'error loading dynamically imported module: https://cocotripkr.com/assets/a.js',
      'Importing a module script failed.',
      'Unable to preload CSS for /assets/a.css',
    ]) expect(isMissingFileError(new Error(message))).toBe(true);
    expect(isMissingFileError(new Error('Failed to fetch'))).toBe(false); // an API call without internet
    expect(isMissingFileError(null)).toBe(false);
  });

  it('the built entry file still has the name the check looks for', () => {
    expect(readFileSync('vite.config.ts', 'utf8')).toContain("entryFileNames: 'assets/entry-[hash].js'");
  });
});
