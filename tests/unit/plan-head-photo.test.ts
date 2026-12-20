import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KOGL_TYPE1_CONFIRMED } from '@/lib/koglPhotos';
import { planHeadPhoto } from '@/pages/PlanDetailPage/lib/planHeadPhoto';

/** Head photo of a cream plan result: the plan's own first region, or none. */
const ORIGINALS: Record<string, [string, string]> = {
  seoul: ['banpo', '/1uA0qa_반포대교(1).webp'],
  gyeongju: ['gyeongju', '/hero-gyeongju.webp'],
  ganghwa: ['ganghwa', '/region-ganghwa.webp'],
  paju: ['paju', '/파주_dmz/파주 (4).jpg'],
};
const ROOT = resolve(__dirname, '../..');

describe('plan head photo', () => {
  it.each(Object.entries(ORIGINALS))('%s: its own credited photo, size copies in place, source written down', (region, [name, original]) => {
    const photo = planHeadPhoto({ regions: [region] });
    expect(photo?.src).toBe(`/page-heads/${name}-1280.webp`);
    expect(photo?.kogl).toBe(true);
    expect(KOGL_TYPE1_CONFIRMED).toContain(original);
    const files = (photo?.srcSet || '').split(', ').map((entry) => entry.split(' ')[0]);
    expect(files).toHaveLength(5);
    for (const file of files) expect(existsSync(resolve(ROOT, `public${file}`)), file).toBe(true);
    expect(readFileSync(resolve(ROOT, 'public/page-heads/ASSET-SOURCES.md'), 'utf-8')).toContain(`\`${original}\``);
  });

  it('reads the region the way plans store it', () => {
    const seoul = planHeadPhoto({ regions: ['seoul'] });
    expect(planHeadPhoto({ regions: ['seoul_city'] })).toBe(seoul);
    expect(planHeadPhoto({ regions: ['Seoul'] })).toBe(seoul);
    expect(planHeadPhoto({ regions: [], destination: 'seoul' })).toBe(seoul);
    expect(planHeadPhoto({ regions: ['ganghwa_suburb'] })).toBe(planHeadPhoto({ regions: ['ganghwa'] }));
  });

  it('never lends another city photo: first region only, none when it is not listed', () => {
    expect(planHeadPhoto({ regions: ['busan_city', 'seoul_city'] })).toBeUndefined();
    for (const region of ['busan', 'jeju', 'jeonju', 'incheon', 'constructor', '']) expect(planHeadPhoto({ regions: [region] }), region).toBeUndefined();
    expect(planHeadPhoto({})).toBeUndefined();
    expect(planHeadPhoto({ regions: 'seoul' })).toBeUndefined();
  });
});
