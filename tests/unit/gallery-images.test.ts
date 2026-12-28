/**
 * Smaller copies of tour/region photos (scripts/build-gallery-images.mjs).
 * A failure here means a photo was added, removed or replaced without running that script again.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import manifest from '../../src/data/galleryImages.json';
import { gallerySrcSet } from '../../src/lib/galleryImage';

// A tour that is not on sale yet (on_sale: false) keeps its photo copies ready, so count drafts too.
vi.stubEnv('VITE_SHOW_DRAFT_TOURS', '1');
const { TOURS } = await import('../../src/data/tours');
vi.unstubAllEnvs();

const publicRoot = resolve(__dirname, '../../public');
const regionSource = readFileSync(resolve(__dirname, '../../src/pages/RegionDetail.tsx'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
const regionBlock = regionSource.slice(regionSource.indexOf('const regionImages'), regionSource.indexOf('type RegionLanguage'));
const regionPhotos = [...regionBlock.matchAll(/'(\/[^']+)'/g)].map((match) => match[1]);
const shown = [...new Set([...TOURS.flatMap((tour) => [tour.thumbnail, ...tour.images].filter(Boolean)), ...regionPhotos])];

describe('gallery image copies', () => {
  it('lists exactly the photos the two pages show, except gif', () => {
    expect(regionPhotos.length).toBeGreaterThan(100);
    expect(Object.keys(manifest).sort()).toEqual(shown.filter((source) => !source.endsWith('.gif')).sort());
  });

  it('every listed copy is a real webp with a URL-safe name, and no extra files are left', () => {
    const listed = Object.keys(manifest).flatMap((source) => (gallerySrcSet(source) || '').split(', ').map((item) => {
      expect(item).toMatch(/^\/gallery-images\/[a-f0-9]{12}-\d+\.webp \d+w$/);
      const [url, width] = item.split(' ');
      expect(url.endsWith(`-${width.slice(0, -1)}.webp`)).toBe(true);
      return url.slice('/gallery-images/'.length);
    }));
    const onDisk = readdirSync(resolve(publicRoot, 'gallery-images'));
    expect([...new Set(listed)].sort()).toEqual(onDisk.sort());
    for (const file of onDisk) {
      const head = readFileSync(resolve(publicRoot, 'gallery-images', file)).subarray(0, 12).toString('latin1');
      expect(head.slice(0, 4) + head.slice(8)).toBe('RIFFWEBP');
    }
  });

  it('a replaced original cannot keep serving copies of the old photo', () => {
    const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
    for (const [source, [token, ...widths]] of Object.entries(manifest)) {
      const sourceHash = sha(readFileSync(resolve(publicRoot, `.${source}`)));
      expect(sha(JSON.stringify({ sourceHash, quality: 72, widths })).slice(0, 12), source).toBe(token);
    }
  }, 60_000);

  it('unknown, remote and gif photos keep only their original src', () => {
    for (const source of ['/인천/인천 (1).gif', 'https://example.com/a.webp', '/nope.jpg', 'toString']) {
      expect(gallerySrcSet(source)).toBeUndefined();
    }
  });
});
