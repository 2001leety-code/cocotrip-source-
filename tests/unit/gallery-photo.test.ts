import { afterEach, describe, expect, it, vi } from 'vitest';

/** Tour detail gallery: which file the browser is offered, and when (speed work, 2026-12-20). */
describe('galleryPhoto', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const load = async (flag: string) => {
    vi.resetModules();
    vi.stubEnv('VITE_FEATURE_HOME_V3', flag);
    return (await import('@/pages/galleryPhoto')).galleryPhoto;
  };
  const local = { src: '/JnR5Ie_경복궁(1).webp' };
  const admin = { src: 'https://x.test/800.webp', srcSet: 'https://x.test/400.webp 400w, https://x.test/800.webp 800w' };

  it('flag off: the same three values as before', async () => {
    const photo = await load('');
    expect(photo(local, 0)).toEqual({ src: local.src, srcSet: undefined, sizes: undefined });
    expect(photo(admin, 1)).toEqual({ ...admin, sizes: '100vw' });
  });

  it('flag on: our own photos offer their small copies, the original stays the largest choice', async () => {
    const { srcSet, ...rest } = (await load('true'))(local, 0);
    expect(rest).toEqual({ src: local.src, sizes: '(min-width: 1280px) 1184px, 100vw', fetchPriority: 'high' });
    const files = String(srcSet).split(', ');
    expect(files[0]).toMatch(/^\/responsive-tour-images\/gyeongbokgung-\w+-128\.webp 128w$/);
    expect(files[files.length - 1]).toBe(`${encodeURI(local.src)} 2560w`);
    expect(files.every((file) => file.split(' ').length === 2)).toBe(true); // a raw space would break the list
  });

  it('flag on: the first photo goes first, admin photos keep their own list', async () => {
    const photo = await load('true');
    expect(photo(admin, 1)).toEqual({ ...admin, sizes: '100vw', fetchPriority: 'low' });
    expect(photo({ src: '/not-in-the-list.webp' }, 0)).toEqual({ src: '/not-in-the-list.webp', srcSet: undefined, sizes: undefined, fetchPriority: 'high' });
  });
});
