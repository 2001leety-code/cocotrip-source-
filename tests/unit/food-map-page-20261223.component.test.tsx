// @vitest-environment jsdom
/** /food-map and the one-line notes that point at it: what a guest reads in each state (2026-12-23). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FOOD_MAP_SAMPLES } from '../../api/_shared/food-map-samples.js';
import { buildFoodMapView } from '../../api/_shared/food-map.js';
import type { FoodMapView } from '../../src/lib/foodMap';
void React;

type Lang = 'ko' | 'en' | 'ja' | 'zh';
const state = vi.hoisted(() => ({ language: 'en' as Lang, user: null as { uid: string } | null, loading: false, authFetch: vi.fn() }));
vi.mock('@/lib/authFetch', () => ({ authFetch: state.authFetch }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user, loading: state.loading }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: state.language, changeLanguage: vi.fn(), t: {} }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));

import FoodMapPage from '../../src/pages/FoodMapPage';
import { FoodMapNote } from '../../src/components/FoodMapNote';
import { foodMapCopy } from '../../src/pages/foodMapCopy';

const free = (over: Partial<FoodMapView> = {}) => ({
  ok: true,
  ...buildFoodMapView({ places: FOOD_MAP_SAMPLES.map((p) => ({ ...p, sample: true })), passUntil: 0, nowMs: 0 }),
  locked: { restaurant: 3, bakery: 4 },
  ...over,
});
const answer = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body });
const page = () => render(<MemoryRouter initialEntries={['/food-map']}><FoodMapPage /></MemoryRouter>);
const note = (where: 'checkout' | 'my-plans') => render(<MemoryRouter><FoodMapNote where={where} language="en" uid="u1" /></MemoryRouter>);

const NOW = Date.parse('2026-12-24T03:00:00Z');
const FOOD_ROWS = 'food-place';
/** Everything already queued has run: the answers, then the screen. */
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const comeBack = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
/** Like the server, an answer never says it is good past midnight in Korea (NOW is noon there). */
const buyer = (passUntil: string) => answer(200, free({ onSale: true, locked: { restaurant: 0, bakery: 0 }, passUntil, goodForMs: Math.min(Date.parse(passUntil) - Date.now(), 43_200_000) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW);
  state.language = 'en'; state.user = null; state.loading = false;
  state.authFetch.mockReset(); state.authFetch.mockResolvedValue(answer(200, free()));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('/food-map', () => {
  it.each(['en', 'ja', 'zh', 'ko'] as const)('draws both lists with every text filled in (%s)', async (lang) => {
    state.language = lang;
    page();
    expect(await screen.findAllByTestId('food-place')).toHaveLength(3);
    expect(document.body.textContent).toContain(FOOD_MAP_SAMPLES[0].name[lang]);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${foodMapCopy[lang].bakery}`) }));
    expect(screen.getAllByTestId('food-place')).toHaveLength(3);
    expect(document.body.textContent).toContain('₩3,900');
    expect(document.body.textContent).not.toMatch(/\{\w+\}|undefined|Invalid Date/);
    expect(document.body.textContent).toContain(foodMapCopy[lang].foodNote);
    // 값과 시간이 바뀔 수 있다는 말이 집 목록보다 먼저 나온다.
    const change = screen.getByTestId('food-map-change');
    expect(change.textContent).toBe(foodMapCopy[lang].changeNote);
    expect(change.compareDocumentPosition(screen.getAllByTestId('food-place')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens map searches, not saved map data', async () => {
    page();
    await screen.findAllByTestId('food-place');
    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href') || '');
    expect(links.filter((h) => h.startsWith('https://map.naver.com/p/search/'))).toHaveLength(3);
    expect(links.filter((h) => h.startsWith('https://www.google.com/maps/search/?api=1&query='))).toHaveLength(3);
  });

  it('never talks about a price or buying before the map is on sale', async () => {
    page();
    const more = await screen.findByTestId('food-map-more');
    expect(more.textContent).toContain('3 more restaurants and 4 more bakery cafés');
    expect(more.textContent).not.toContain('$');
    expect(more.querySelector('a')).toBeNull();
  });

  it('on sale: the planner price, 60 days and no renewal, and the way to the planner', async () => {
    state.authFetch.mockResolvedValue(answer(200, free({ onSale: true })));
    page();
    const more = await screen.findByTestId('food-map-more');
    expect(more.textContent).toContain('$9.90');
    expect(more.textContent).toContain('60 days');
    expect(more.textContent).toContain('no renewal');
    expect(more.querySelector('a')?.getAttribute('href')).toBe('/planner');
  });

  it('a buyer sees the last day and nothing for sale', async () => {
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValue(buyer('2027-02-21T03:00:00.000Z'));
    page();
    expect(await screen.findAllByTestId('food-place')).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toContain('Feb 21, 2027, 12:00 PM GMT+9');
    expect(screen.queryByTestId('food-map-more')).toBeNull();
  });

  it('refreshes an expired sign-in once', async () => {
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValueOnce(answer(401, { ok: false }));
    page();
    await screen.findAllByTestId('food-place');
    expect(state.authFetch.mock.calls[1]).toEqual(['/api/food-map', {}, { forceRefresh: true }]);
  });

  it('a failure is an error with a retry, never a locked map; the switch off is a closed page', async () => {
    state.authFetch.mockResolvedValueOnce(answer(503, { ok: false }));
    page();
    fireEvent.click(await screen.findByRole('button', { name: foodMapCopy.en.retry }));
    expect(await screen.findAllByTestId('food-place')).toHaveLength(3);
    cleanup();
    state.authFetch.mockResolvedValue(answer(404, { ok: false }));
    page();
    expect(await screen.findByText(foodMapCopy.en.closedTitle)).toBeTruthy();
    expect(screen.queryByTestId('food-place')).toBeNull();
  });
});

describe('a page that stays open', () => {
  it('takes the list away when the pass ends', async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW);
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValue(buyer(new Date(NOW + 60_000).toISOString()));
    page();
    await settle();
    expect(screen.getByRole('status').textContent).toContain('Your map is open until');
    state.authFetch.mockRejectedValue(new Error('offline'));
    await settle(62_000);
    expect(state.authFetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId(FOOD_ROWS)).toBeNull();
    expect(screen.getByRole('button', { name: foodMapCopy.en.retry })).toBeTruthy();
  });

  it('a 60-day pass does not ask in a loop, and asks again every five minutes', async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW);
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValue(buyer(new Date(NOW + 60 * 86_400_000).toISOString()));
    page();
    await settle(290_000);
    expect(state.authFetch).toHaveBeenCalledTimes(1);
    await settle(20_000);
    expect(state.authFetch).toHaveBeenCalledTimes(2);
  });

  it('an answer that arrives after the end does not open the list again', async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW);
    state.user = { uid: 'u1' };
    const late = buyer(new Date(NOW + 1000).toISOString());
    state.authFetch.mockImplementationOnce(() => new Promise((resolve) => { setTimeout(() => resolve(late), 3000); }));
    page();
    await settle(3100);
    expect(screen.queryByTestId(FOOD_ROWS)).toBeNull();
    await settle(1100);
    expect(state.authFetch).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('food-map-more')).toBeTruthy();
  });

  it('a recheck that never answers takes the list away after a short wait', async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW);
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValueOnce(buyer(new Date(NOW + 30 * 86_400_000).toISOString()));
    page();
    await settle();
    expect(screen.getAllByTestId(FOOD_ROWS)).toHaveLength(3);
    state.authFetch.mockImplementation(() => new Promise(() => {}));
    await comeBack();
    await settle(16_000);
    expect(screen.queryByTestId(FOOD_ROWS)).toBeNull();
    expect(screen.getByRole('button', { name: foodMapCopy.en.retry })).toBeTruthy();
  });

  it('a buyer coming back sees no list until the server answers, and the buttons stay in place', async () => {
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValueOnce(buyer('2027-02-21T03:00:00.000Z'));
    page();
    expect(await screen.findAllByTestId(FOOD_ROWS)).toHaveLength(3);
    const button = screen.getByRole('button', { name: /^Bakery/ });
    let reply: (v: unknown) => void = () => {};
    state.authFetch.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve; }));
    await comeBack();
    expect(screen.queryByTestId(FOOD_ROWS)).toBeNull();
    expect(screen.queryByText(/Your map is open until/)).toBeNull();
    expect(screen.getByRole('button', { name: /^Bakery/ })).toBe(button);
    await act(async () => { reply(buyer('2027-02-21T03:00:00.000Z')); });
    expect(await screen.findAllByTestId(FOOD_ROWS)).toHaveLength(3);
  });

  it('leaving the tab holds a buyer\'s list back, so it is not there on the way back in', async () => {
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValue(buyer('2027-02-21T03:00:00.000Z'));
    page();
    await screen.findAllByTestId(FOOD_ROWS);
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await comeBack();
    expect(screen.queryByTestId(FOOD_ROWS)).toBeNull();
    expect(state.authFetch).toHaveBeenCalledTimes(1);
    seen.mockRestore();
    await comeBack();
    expect(await screen.findAllByTestId(FOOD_ROWS)).toHaveLength(3);
  });

  it('checkout: the offer is gone the moment the day changes in Korea, before the new answer comes', async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW);
    state.authFetch.mockResolvedValueOnce(answer(200, free({ onSale: true, goodForMs: 60_000 })));
    note('checkout');
    await settle();
    expect(screen.getByTestId('food-map-note-checkout')).toBeTruthy();
    state.authFetch.mockImplementation(() => new Promise(() => {}));
    await settle(60_000);
    expect(state.authFetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('food-map-note-checkout')).toBeNull();
  });

  it('free page: samples stay during a recheck, but places and counts from before midnight in Korea do not', async () => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW);
    state.authFetch.mockResolvedValueOnce(answer(200, free({ onSale: true, goodForMs: 60_000 })));
    page();
    await settle(55_000);
    state.authFetch.mockImplementation(() => new Promise(() => {}));
    await comeBack();
    expect(screen.getAllByTestId(FOOD_ROWS)).toHaveLength(3);
    expect(screen.getByTestId('food-map-more').textContent).not.toContain('$');
    // The recheck asked just before midnight is still on its way when the day changes.
    await settle(5_000);
    expect(state.authFetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId(FOOD_ROWS)).toBeNull();
    expect(screen.queryByTestId('food-map-more')).toBeNull();
  });

  it('a device clock that runs ahead does not lock a live pass', async () => {
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValue(answer(200, free({ locked: { restaurant: 0, bakery: 0 }, passUntil: new Date(NOW - 86_400_000).toISOString(), goodForMs: 3_600_000 })));
    page();
    expect(await screen.findAllByTestId(FOOD_ROWS)).toHaveLength(3);
  });

  it('pressing the other list asks again', async () => {
    page();
    await screen.findAllByTestId(FOOD_ROWS);
    fireEvent.click(screen.getByRole('button', { name: /^Bakery/ }));
    await waitFor(() => expect(state.authFetch).toHaveBeenCalledTimes(2));
  });

  it('a refund closes it when the guest comes back; a failed recheck is an error with a retry', async () => {
    state.user = { uid: 'u1' };
    state.authFetch.mockResolvedValue(buyer('2027-02-21T03:00:00.000Z'));
    page();
    await screen.findByRole('status');
    await screen.findAllByTestId(FOOD_ROWS);
    state.authFetch.mockRejectedValueOnce(new Error('offline'));
    await comeBack();
    expect(await screen.findByRole('button', { name: foodMapCopy.en.retry })).toBeTruthy();
    expect(screen.queryByTestId(FOOD_ROWS)).toBeNull();
    state.authFetch.mockResolvedValue(answer(200, free({ onSale: true })));
    await comeBack();
    expect(await screen.findByTestId('food-map-more')).toBeTruthy();
    expect(screen.queryByText(/Your map is open until/)).toBeNull();
  });

  it('checkout stops saying the map is included once it is no longer on sale', async () => {
    state.authFetch.mockResolvedValue(answer(200, free({ onSale: true })));
    note('checkout');
    await screen.findByTestId('food-map-note-checkout');
    // Hidden as soon as it asks again, not only when the answer says no.
    state.authFetch.mockImplementationOnce(() => new Promise(() => {}));
    await comeBack();
    expect(screen.queryByTestId('food-map-note-checkout')).toBeNull();
    await comeBack();
    await screen.findByTestId('food-map-note-checkout');
    state.authFetch.mockResolvedValue(answer(200, free()));
    await comeBack();
    await waitFor(() => expect(screen.queryByTestId('food-map-note-checkout')).toBeNull());
  });
});

describe('the line on other pages', () => {
  it('checkout: only when the map is on sale', async () => {
    note('checkout');
    await waitFor(() => expect(state.authFetch).toHaveBeenCalled());
    expect(screen.queryByTestId('food-map-note-checkout')).toBeNull();
    cleanup();
    state.authFetch.mockResolvedValue(answer(200, free({ onSale: true })));
    note('checkout');
    expect((await screen.findByTestId('food-map-note-checkout')).textContent).toContain('60 days');
  });

  it('my plans: only while the pass is live; an error draws nothing', async () => {
    state.authFetch.mockResolvedValue(buyer('2027-02-21T03:00:00.000Z'));
    note('my-plans');
    expect((await screen.findByTestId('food-map-note-my-plans')).textContent).toContain('Feb 21, 2027');
    cleanup();
    state.authFetch.mockReset(); state.authFetch.mockRejectedValue(new Error('offline'));
    note('my-plans');
    await waitFor(() => expect(state.authFetch).toHaveBeenCalled());
    expect(screen.queryByTestId('food-map-note-my-plans')).toBeNull();
  });
});
