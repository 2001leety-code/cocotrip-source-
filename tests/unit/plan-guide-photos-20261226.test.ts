import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isKoglType1Photo, KOGL_PHOTO_AGENCY } from '@/lib/koglPhotos';
import { GUIDE_PHOTO_PLACES, guidePhotoFor } from '@/pages/PlanDetailPage/guide/photos';

/** Photos of the day guide: files, sources, sizes, and names that match exactly or not at all. */
const PUBLIC = resolve(__dirname, '../../public');
const SOURCES = readFileSync(resolve(PUBLIC, 'plan-guide/ASSET-SOURCES.md'), 'utf-8');
/** The one original whose Type 1 record is in public/home-v3/ASSET-SOURCES.md, not in koglPhotos.ts. */
const RECORDED_ELSEWHERE = '/blog-images/2026/jeju-no-car-1.webp';

function webpSize(path: string): [number, number] {
  const data = readFileSync(resolve(PUBLIC, `.${path}`));
  expect(data.toString('latin1', 8, 12)).toBe('WEBP');
  expect(data.toString('latin1', 12, 16)).toBe('VP8 ');
  return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
}

describe('day guide photos', () => {
  it.each(GUIDE_PHOTO_PLACES.map((place) => [place.slug, place] as const))('%s: files, size, weight and source', (slug, place) => {
    const [name, city] = place.names.length ? [place.names[0], null] : [(place.cityNames || [])[0], (place.cityWords || [])[0]];
    const photo = guidePhotoFor(name, city, 'en');
    expect(photo).not.toBeNull();
    if (!photo) return;
    expect(photo.src).toBe(`/plan-guide/${slug}.webp`);
    expect(webpSize(photo.src)).toEqual([photo.width, photo.height]);
    expect(webpSize(photo.small)).toEqual([240, 280]);
    expect(statSync(resolve(PUBLIC, `.${photo.src}`)).size).toBeLessThan(240 * 1024);
    expect(statSync(resolve(PUBLIC, `.${photo.small}`)).size).toBeLessThan(30 * 1024);
    if (photo.fit === 'full') {
      expect(photo.width).toBeGreaterThanOrEqual(780);
      expect(photo.height).toBeGreaterThanOrEqual(1690);
    } else expect(photo.width).toBeGreaterThanOrEqual(600);
    for (const at of photo.focus) expect(at > 0 && at < 1).toBe(true);

    const line = SOURCES.split('\n').find((row) => row.startsWith(`| \`${slug}.webp\`, \`${slug}-s.webp\` |`)) || '';
    expect(line).toContain(`| ${photo.width}x${photo.height} |`);
    if (place.by) {
      // PhotoKorea: the gallery number and the photographer, and the same name on the screen.
      expect(line).toMatch(/ \| \d{6,7} \| /);
      expect(line).toContain(` | ${place.by} | `);
      for (const lang of ['en', 'ko', 'ja', 'zh'] as const) expect(guidePhotoFor(name, city, lang)?.credit).toContain(`, ${place.by}`);
      return;
    }
    const original = (line.match(/`(\/[^`]+)`/) || [])[1] || '';
    expect(existsSync(resolve(PUBLIC, `.${original}`)), original).toBe(true);
    expect(isKoglType1Photo(original) || original === RECORDED_ELSEWHERE, original).toBe(true);
  });

  it('has the Type 1 record of the one original kept elsewhere, and no stray files', () => {
    const row = readFileSync(resolve(PUBLIC, 'home-v3/ASSET-SOURCES.md'), 'utf-8').split('\n').find((line) => line.includes(RECORDED_ELSEWHERE));
    expect(row).toContain('KOGL Type 1');
    const listed = GUIDE_PHOTO_PLACES.flatMap(({ slug }) => [`${slug}.webp`, `${slug}-s.webp`]);
    expect(readdirSync(resolve(PUBLIC, 'plan-guide')).sort()).toEqual([...listed, 'ASSET-SOURCES.md', 'paper'].sort());
  });

  it('records where the paper, road and mark pictures come from', () => {
    const notes = readFileSync(resolve(PUBLIC, 'plan-guide/ASSET-SOURCES.md'), 'utf-8');
    for (const file of readdirSync(resolve(PUBLIC, 'plan-guide/paper'))) expect(notes, file).toContain(`paper/${file}`);
  });

  it('gives a name to one place only', () => {
    const names = GUIDE_PHOTO_PLACES.flatMap((place) => [...place.names, ...(place.cityNames || [])]).map((name) => name.replace(/[\s()]/g, ''));
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
    for (const place of GUIDE_PHOTO_PLACES) expect(!!place.cityNames, place.slug).toBe(!!place.cityWords);
  });

  it.each([
    ['북촌 한옥마을', 'bukchon'],
    ['북촌한옥마을', 'bukchon'],
    ['해운대 해변', 'busan-haeundae'],
    ['해운대해수욕장', 'busan-haeundae'],
    ['N서울타워 (남산)', 'n-seoul-tower'],
    ['반포대교 달빛 무지개분수', 'banpo'],
    ['한강공원 (반포)', 'banpo'],
    [' 경복궁 ', 'gyeongbokgung'],
    ['임진각 평화누리공원', 'paju-imjingak'],
  ])('%s has the photo of %s, whatever the city says', (name, slug) => {
    for (const city of [null, 'seoul', 'Busan']) expect(guidePhotoFor(name, city, 'ko')?.src).toBe(`/plan-guide/${slug}.webp`);
    expect(guidePhotoFor(name.normalize('NFD'), null, 'ko')?.src).toBe(`/plan-guide/${slug}.webp`);
  });

  it.each([
    '경복궁역', '경복궁 근처 점심', '인사동 식당', '명동교자', '여의도 한강공원 피크닉', '이촌한강공원', '명동 롯데호텔', '춘천 명동거리', '이니스프리 명동',
    '광장시장 일호상회', '신포국제시장', '광화문광장', '광화문역', '해운대 시작점', '해운대구', '스파 레이 부산 해운대', '광안리 해변 2.5km',
    '울산바위 정상', '임진각 근처 점심 (자유 선택)', '따릉이 반포 한강공원 대여', '대릉원·첨성대', '스타벅스 경주불국사점', '중앙시장', '남산',
    '팔공산 케이블카', '', 'constructor',
  ])('%s has no photo', (name) => {
    for (const city of [null, 'seoul', 'busan', 'gyeongju']) expect(guidePhotoFor(name, city, 'en')).toBeNull();
  });

  it('gives a name that other cities share only in its own city', () => {
    for (const city of ['seoul', 'Seoul', '서울', 'seoul_city', '서울특별시', 'ソウル', '首尔']) {
      expect(guidePhotoFor('명동', city, 'en')?.src).toBe('/plan-guide/myeongdong.webp');
      expect(guidePhotoFor('명동 쇼핑 거리', city, 'en')?.src).toBe('/plan-guide/myeongdong.webp');
    }
    for (const city of [null, '', 'chuncheon', '춘천', 'jeju']) {
      for (const name of ['명동', '명동거리', '북촌', '감천', '자유공원', '가로수길', '송도해수욕장']) expect(guidePhotoFor(name, city, 'en'), `${name} ${city}`).toBeNull();
    }
  });

  it('tells the two Songdo beaches and the two Udo islands apart', () => {
    expect(guidePhotoFor('송도해수욕장', 'busan', 'en')?.src).toBe('/plan-guide/busan-songdo-beach.webp');
    expect(guidePhotoFor('송도해수욕장', 'pohang', 'en')).toBeNull();
    expect(guidePhotoFor('우도', '제주', 'en')?.src).toBe('/plan-guide/jeju-udo.webp');
    expect(guidePhotoFor('우도', 'goseong', 'en')).toBeNull();
  });

  it('writes the source in the language of the guest', () => {
    const credits = (['en', 'ko', 'ja', 'zh'] as const).map((lang) => {
      const credit = guidePhotoFor('경복궁', 'seoul', lang)?.credit || '';
      expect(credit).toContain(KOGL_PHOTO_AGENCY[lang]);
      expect(credit).toMatch(lang === 'ko' ? /공공누리 제1유형/ : /KOGL Type 1/);
      return credit;
    });
    expect(new Set(credits).size).toBe(4);
  });

  it('is not downloaded by every visitor: the precache list takes no webp', () => {
    const config = readFileSync(resolve(__dirname, '../../vite.config.ts'), 'utf-8');
    const patterns = (config.match(/globPatterns: \[(.*)\]/) || [])[1] || '';
    expect(patterns).toContain('**/*.{js,css');
    expect(patterns).not.toMatch(/webp|plan-guide/);
  });
});
