import { afterEach, describe, expect, it, vi } from 'vitest';
import handler, { __internals } from '../../api/image-proxy.js';

const bytes = (head: string) => Uint8Array.from(Buffer.from(head.padEnd(64, '\0'), 'latin1'));
const PHOTOS: Record<string, string> = {
  'image/jpeg': '\xff\xd8\xff\xe0', 'image/png': '\x89PNG\r\n\x1a\n', 'image/webp': 'RIFF\0\0\0\0WEBP', 'image/gif': 'GIF89a', 'image/avif': '\0\0\0\x20ftypavif',
};

const call = async (url: string, type: string, head = PHOTOS[type.split(';')[0].toLowerCase()] ?? '\xff\xd8\xff\xe0') => {
  const fetchMock = vi.fn(async () => new Response(bytes(head), { status: 200, headers: { 'content-type': type } }));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const out = { status: 0, headers: {} as Record<string, string>, body: undefined as unknown };
  await handler(
    { method: 'GET', headers: {}, query: { url }, url: `/api/image-proxy?url=${encodeURIComponent(url)}` } as never,
    { writeHead: (s: number, h: Record<string, string>) => { out.status = s; out.headers = h; }, end: (b: unknown) => { out.body = b; }, setHeader() {} } as never,
  );
  return { ...out, fetches: fetchMock.mock.calls.length };
};
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const PHOTO = 'https://lh3.googleusercontent.com/a/photo';

describe('image proxy formats and hosts', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'IMAGE/JPEG; charset=binary'])('serves %s', async (type) => {
    const r = await call(PHOTO, type);
    expect(r.status).toBe(200);
    expect(r.headers['Content-Type']).toBe(type.split(';')[0].toLowerCase());
    expect(r.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(r.headers['Content-Security-Policy']).toBe("default-src 'none'; sandbox");
  });
  it.each(['image/svg+xml', 'image/svg+xml; charset=utf-8', 'image/x-icon', 'text/html', 'application/octet-stream', ''])('answers 415 as plain text for "%s"', async (type) => {
    const r = await call(PHOTO, type);
    expect(r.status).toBe(415);
    expect(r.headers['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(r.body).toBe('unsupported content-type');
  });
  it('answers 415 when the bytes are not a photo, whatever the label says', async () => {
    for (const head of ['<svg xmlns="http://www.w3.org/2000/svg">', '<!doctype html>', 'plain words', '\0\0\0\x20ftypisom']) {
      expect((await call(PHOTO, 'image/png', head)).status, head).toBe(415);
    }
  });
  it('labels a photo by what it is', async () => {
    const r = await call(PHOTO, 'image/jpeg', PHOTOS['image/webp']);
    expect([r.status, r.headers['Content-Type']]).toEqual([200, 'image/webp']);
  });
  it('knows the photo hosts', () => {
    for (const h of ['lh3.googleusercontent.com', 'lh5.googleusercontent.com', 'yt3.ggpht.com', 'media-cdn.tripadvisor.com', 'dynamic-media-cdn.tacdn.com', 'cocotripkr.com']) {
      expect(__internals.isAllowedUrl(`https://${h}/a.jpg`), h).toBe(true);
    }
  });
  it.each(['1.2.3.4.bc.googleusercontent.com', 'script.googleusercontent.com', 'googleusercontent.com', 'x.lh3.googleusercontent.com', 'example.com'])('does not fetch from %s', async (host) => {
    const r = await call(`https://${host}/a.jpg`, 'image/jpeg');
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.fetches).toBe(0);
  });
});
