// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { TourStopMap } from '@/components/tours/TourStopMap';
import { reloadOnce } from '@/lib/staleRelease';

const loadMap = vi.hoisted(() => vi.fn(() =>
  Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/CourseMiniMap-old.js')),
));
vi.mock('@/pages/PlannerPage/components/courseBuilder/CourseMiniMap', () => loadMap());
vi.mock('@/lib/sentry', () => ({ captureException: vi.fn() }));
vi.mock('@/lib/staleRelease', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/staleRelease')>();
  return {
    ...real,
    // Vitest wraps a rejected mock factory and puts the browser error in cause.
    isMissingFileError: (error: Error) => real.isMissingFileError(error.cause || error),
    reloadOnce: vi.fn(async () => true),
  };
});

afterEach(cleanup);

it('keeps the tour and booking button without reloading when the map import fails', async () => {
  const stops = ['Palace', 'Market'].map((label, i) => {
    const name = { en: label, ko: label, ja: label, zh: label };
    return { name, description: name, time: '09:00', stay_min: 30, lat: 37.57, lng: 126.98 + i * 0.01 };
  });
  const { container } = render(
    <ErrorBoundary>
      <h1>Seoul tour</h1>
      <p>Visit the palace and market.</p>
      <TourStopMap stops={stops} language="en" title="Itinerary" />
      <button>Book now</button>
    </ErrorBoundary>,
  );
  await act(async () => { await vi.dynamicImportSettled(); });

  expect(loadMap).toHaveBeenCalled();
  expect(reloadOnce).not.toHaveBeenCalled();
  expect(container.querySelector('.tour-detail-stop-map')).toBeEmptyDOMElement();
  expect(screen.getByRole('heading', { name: 'Seoul tour' })).toBeVisible();
  expect(screen.getByText('Visit the palace and market.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Book now' })).toBeVisible();
});
