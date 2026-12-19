// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';

const flag = vi.hoisted(() => ({ on: true }));
const fetchTourBySlug = vi.hoisted(() => vi.fn());
vi.mock('@/lib/homeV3Flag', () => ({ get HOME_V3() { return flag.on; } }));
vi.mock('@/lib/tours-firestore', () => ({ fetchTourBySlug, fetchDraft: vi.fn(async () => null) }));

import { useTour } from '@/hooks/useTour';
import { getTourBySlug } from '@/data/tours';

const SLUG = 'seoul-city-full-day';
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
/** Every state the page was drawn with, the very first one included. */
function frames(slug: string) {
  const seen: Array<ReturnType<typeof useTour>> = [];
  renderHook(() => { seen.push(useTour(slug)); }, { wrapper });
  return seen;
}

afterEach(() => { cleanup(); vi.clearAllMocks(); flag.on = true; });

describe('useTour: the first frame', () => {
  it('new look: a tour in the code is there from the first frame, still loading, and Firestore still wins', async () => {
    const published = { ...getTourBySlug(SLUG)!, duration_hours: 99 };
    fetchTourBySlug.mockResolvedValue(published);
    const seen = frames(SLUG);
    expect(seen[0]).toMatchObject({ tour: getTourBySlug(SLUG), loading: true, error: null, source: 'static' });
    await waitFor(() => expect(seen.at(-1)).toMatchObject({ tour: published, loading: false, source: 'firestore' }));
    expect(fetchTourBySlug).toHaveBeenCalledTimes(1);
  });

  it('new look: an address without a tour in the code waits for Firestore as before', async () => {
    fetchTourBySlug.mockResolvedValue(null);
    const seen = frames('no-such-tour');
    expect(seen[0]).toMatchObject({ tour: undefined, loading: true, source: undefined });
    await waitFor(() => expect(seen.at(-1)).toMatchObject({ tour: undefined, loading: false, source: undefined }));
  });

  it('switch off: the first frame stays the loading one', async () => {
    flag.on = false;
    fetchTourBySlug.mockResolvedValue(null);
    const seen = frames(SLUG);
    expect(seen[0]).toMatchObject({ tour: undefined, loading: true, source: undefined });
    await waitFor(() => expect(seen.at(-1)).toMatchObject({ loading: false, source: 'static' }));
  });
});
