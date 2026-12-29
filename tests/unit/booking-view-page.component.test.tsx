// @vitest-environment jsdom
/** /booking/view (2026-12-29): the view-only page behind the mail's "View my booking" button. */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;
const s = vi.hoisted(() => ({ language: 'en' as 'en' | 'ko' | 'ja' | 'zh' }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: s.language, t: {}, changeLanguage: vi.fn() }) }));
vi.mock('../../src/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('../../src/sections/Header', () => ({ Header: () => <header /> }));
vi.mock('../../src/sections/Footer', () => ({ Footer: () => <footer /> }));

const BookingViewPage = (await import('../../src/pages/BookingViewPage')).default;
const { BOOKING_VIEW_COPY } = await import('../../src/pages/bookingViewCopy');

const words = { service: 'Sample Tour', pickup: 'Sample Hotel', dropoff: '', extra: [['Return', '23:30']], notes: ['Be ready 10 minutes early.'] };
const DATA = {
  state: 'confirmed', bookingRef: 'CT-20990110-001', tourDate: '2099-01-10', closesOn: '2099-01-17', time: '09:30', guestName: 'GUEST SAMPLE', paxCount: 3, vehicle: 'Hyundai Staria',
  meetingPoint: false, words: { en: words, ko: words, ja: words, zh: words },
};
const fetchMock = vi.fn<(url: string, init: { body: string }) => Promise<unknown>>();
const answer = (status: number, data?: unknown) => ({ ok: status === 200, status, json: async () => ({ ok: status === 200, data }) });
const copy = BOOKING_VIEW_COPY.en;
const go = (hash: string) => { window.history.replaceState(null, '', `/booking/view${hash}`); return render(<BookingViewPage />); };

beforeEach(() => {
  s.language = 'en';
  fetchMock.mockReset().mockResolvedValue(answer(200, DATA));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('/booking/view', () => {
  it('shows the booking, posts the token in the body and takes it out of the address bar', async () => {
    go('#t=TOKEN-1');
    await screen.findByText('09:30');
    expect(window.location.hash).toBe('');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/booking-view');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ viewToken: 'TOKEN-1' });
    for (const text of ['Confirmed', 'Sat, Jan 10, 2099', 'Sample Hotel', 'Sample Tour', 'GUEST SAMPLE', '3', 'Hyundai Staria', '23:30', 'CT-20990110-001', 'Be ready 10 minutes early.']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText(/cancel booking/i)).toBeNull();
  });

  it('survives a reload of the same tab and never writes to device storage', async () => {
    const first = go('#t=TOKEN-1');
    await screen.findByText('09:30');
    expect(localStorage.length + sessionStorage.length).toBe(0);
    first.unmount();
    render(<BookingViewPage />);
    await screen.findByText('09:30');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ viewToken: 'TOKEN-1' });
  });

  it('another link in the same tab replaces the first booking', async () => {
    go('#t=TOKEN-1');
    await screen.findByText('09:30');
    fetchMock.mockResolvedValue(answer(200, { ...DATA, time: '14:00', bookingRef: 'CT-2' }));
    window.location.hash = '#t=TOKEN-2';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await screen.findByText('14:00');
    expect(screen.queryByText('09:30')).toBeNull();
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ viewToken: 'TOKEN-2' });
  });

  it('the same link opened again in the same tab loads again instead of waiting forever', async () => {
    go('#t=TOKEN-1');
    await screen.findByText('09:30');
    fetchMock.mockResolvedValue(answer(200, { ...DATA, time: '11:15' }));
    window.location.hash = '#t=TOKEN-1';
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByText('11:15')).toBeTruthy();
    expect(screen.queryByText(copy.loading)).toBeNull();
  });

  it('offline on return: keeps the booking and says from when it is; back online it is current again', async () => {
    const now = vi.spyOn(Date, 'now');
    go('#t=TOKEN-1');
    await screen.findByText('09:30');
    await act(async () => {}); // 글이 뜬 뒤 '돌아오면 다시 읽기'가 붙을 때까지 (바쁜 기계에서 먼저 눌려 실패했다)
    fetchMock.mockRejectedValue(new Error('offline'));
    now.mockReturnValue(new Date().getTime() + 3600_000);
    fireEvent(window, new Event('focus'));
    expect((await screen.findByText(/could not check for updates/)).textContent).toMatch(/\d{2}:\d{2}/);
    expect(screen.getByText('09:30')).toBeTruthy();
    expect(screen.getByText(copy.recheck)).toBeTruthy();
    expect(screen.queryByText(copy.confirmed)).toBeNull();
    fetchMock.mockResolvedValue(answer(200, { ...DATA, state: 'canceled', time: undefined }));
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(await screen.findByText(copy.canceled)).toBeTruthy();
    expect(screen.queryByText(/could not check for updates/)).toBeNull();
    now.mockRestore();
  });

  it.each([[401, copy.invalid], [410, copy.closed], [500, copy.error]])('%s is said in plain words', async (status, say) => {
    fetchMock.mockResolvedValue(answer(status));
    go('#t=TOKEN-1');
    expect(await screen.findByText(say)).toBeTruthy();
  });

  it('no token = no request', async () => {
    go('');
    expect(await screen.findByText(copy.invalid)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a failed load can be tried again', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    go('#t=TOKEN-1');
    fireEvent.click(await screen.findByRole('button', { name: copy.retry }));
    expect(await screen.findByText('09:30')).toBeTruthy();
  });

  it.each([['canceled', copy.canceledBody], ['checking', copy.checkingBody]])('%s: says so and offers no share', async (state, say) => {
    fetchMock.mockResolvedValue(answer(200, { ...DATA, state, time: undefined, guestName: undefined, paxCount: undefined, words: { ...DATA.words, en: { service: 'Sample Tour' } } }));
    go('#t=TOKEN-1');
    expect(await screen.findByText(say)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.share })).toBeNull();
  });

  it('share sends the same view-only link, or copies it', async () => {
    const share = vi.fn<(d: { url: string }) => Promise<void>>(async () => undefined);
    const writeText = vi.fn<(t: string) => Promise<void>>(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { share, clipboard: { writeText } }));
    go('#t=TOKEN-1');
    fireEvent.click(await screen.findByRole('button', { name: copy.share }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].url).toBe(`${window.location.origin}/booking/view#t=TOKEN-1`);
    share.mockRejectedValueOnce(new Error('unsupported'));
    fireEvent.click(screen.getByRole('button', { name: copy.share }));
    expect(await screen.findByText(copy.copied)).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/booking/view#t=TOKEN-1`);
  });

  it.each(['ko', 'ja', 'zh'] as const)('%s has every word of its own', async (l) => {
    s.language = l;
    go('#t=TOKEN-1');
    expect(await screen.findByText(BOOKING_VIEW_COPY[l].confirmed)).toBeTruthy();
    for (const [k, v] of Object.entries(BOOKING_VIEW_COPY[l])) if (typeof v === 'string') expect(v, k).not.toBe((copy as unknown as Record<string, unknown>)[k]);
  });
});
