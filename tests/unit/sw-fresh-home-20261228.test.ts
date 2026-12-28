import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { freshHome, isHomeNavigation } from '@/lib/freshHome';

const saved = async () => new Response('saved');
const text = async (response: Promise<Response>) => (await response).text();

describe('home page after a release', () => {
  it('shows the new home on the first opening', async () => {
    const kept = vi.fn(saved);
    expect(await text(freshHome(async () => new Response('new'), kept))).toBe('new');
    expect(kept).not.toHaveBeenCalled();
  });

  it.each([
    ['offline', () => Promise.reject(new TypeError('offline'))],
    ['server error', async () => new Response('down', { status: 503 })],
    ['too slow', () => new Promise<Response>(() => {})],
  ])('opens the saved home when the network is %s', async (_name, load) => {
    expect(await text(freshHome(load, saved, 20))).toBe('saved');
  });

  it('waits for the network when the phone has no saved home', async () => {
    const slow = () => new Promise<Response>((done) => { setTimeout(() => done(new Response('new')), 40); });
    expect(await text(freshHome(slow, async () => undefined, 5))).toBe('new');
  });

  it('is asked only for opening the home page', () => {
    const at = (path: string, mode: RequestMode = 'navigate') => isHomeNavigation({ mode }, new URL(path, 'https://example.test'));
    expect([at('/'), at('/?source=pwa'), at('/index.html')]).toEqual([true, true, true]);
    expect([at('/tours'), at('/api/x'), at('/', 'cors')]).toEqual([false, false, false]);
  });

  it('is registered before the precache, which would answer with the old home', () => {
    const sw = readFileSync(resolve(process.cwd(), 'src/sw.ts'), 'utf8');
    expect(sw.indexOf('isHomeNavigation(request, url)')).toBeGreaterThan(0);
    expect(sw.indexOf('isHomeNavigation(request, url)')).toBeLessThan(sw.indexOf('precacheAndRoute(self.__WB_MANIFEST'));
  });
});
