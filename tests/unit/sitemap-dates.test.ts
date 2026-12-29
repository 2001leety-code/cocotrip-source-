/**
 * 투어와 지역의 고친 날(lastmod)이 진짜인가 (2026-12-28).
 *
 * 12월 23~24일에 투어 코스를 바꾸고도 사이트맵 날짜가 10월이거나 비어 있어, 구글이 다시 볼 까닭을 몰랐다.
 * 그래서 쪽마다 영어 내용(구글이 보는 언어)의 지문을 config/sitemap-content.json 에 적어 두고, 내용이 바뀌었는데
 * 날짜를 그대로 두면 여기서 걸린다. 글(guide)은 글마다 updated 가 있어 sitemap-canonical-consistency 가 본다.
 *
 * 걸리면 한 줄로 고친다:
 *   SITEMAP_DATES=today npx vitest run tests/unit/sitemap-dates.test.ts    내용을 고쳤다 → 날짜를 오늘로
 *   SITEMAP_DATES=keep npx vitest run tests/unit/sitemap-dates.test.ts     오타처럼 작은 것이다 → 날짜는 그대로
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import en from '../../src/i18n/locales/en.json';
import { TOURS, getToursByRegion } from '../../src/data/tours';
import * as pass from '../../src/data/allInOnePass';
import { REGION_IDS } from '../../src/data/regions';
import { REGION_TOUR_SOURCE } from '../../src/components/region/regionTourSource';
import { getRegionDecisionGuide } from '../../src/components/region/regionDecisionContent';
import { TOUR_SCENES } from '../../src/components/tours/tourSceneData';
import { passCopy } from '../../src/pages/allInOnePassCopy';
import { INDEXABLE_ROUTES, SITE_ORIGIN } from '../../src/lib/seoRoutes';

const LEDGER = resolve(process.cwd(), 'config/sitemap-content.json');
const SITEMAP = resolve(process.cwd(), 'public/sitemap.xml');

/** 네 언어로 적힌 것은 영어만 남긴다. 사진 주소와 안에서만 쓰는 칸은 뺀다. */
function english(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(english);
  if (!value || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
  const entry = value as Record<string, unknown>;
  if ('en' in entry && 'ko' in entry) return english(entry.en);
  return Object.fromEntries(Object.keys(entry).sort()
    .filter((key) => !['images', 'photo', 'photos', 'image', 'tags', 'status'].includes(key))
    .map((key) => [key, english(entry[key])]));
}
const short = (tour: (typeof TOURS)[number]) => ({ title: tour.title, summary: tour.summary, price: tour.priceFrom, hours: tour.durationHours });

function contents(): Record<string, unknown> {
  const found: Record<string, unknown> = {
    '/tours': [TOURS.map(short), passCopy.en.title, passCopy.en.cardLine],
    '/tours/all-in-one-pass': [passCopy.en, Object.values(pass)],
  };
  for (const tour of TOURS) found[`/tours/${tour.slug}`] = [tour, TOUR_SCENES[tour.id]];
  for (const id of REGION_IDS) {
    const source = REGION_TOUR_SOURCE[id];
    found[`/region/${id}`] = [(en.regionDetail as Record<string, unknown>)[id], getRegionDecisionGuide(id), source ? getToursByRegion(source).map(short) : []];
  }
  return found;
}

const print = (value: unknown) => createHash('sha256').update(JSON.stringify(english(value))).digest('hex').slice(0, 16);

it('투어·지역의 내용이 바뀌면 사이트맵의 고친 날도 바뀐다', () => {
  const now = Object.fromEntries(Object.entries(contents()).map(([route, value]) => [route, print(value)]).sort());
  const wanted = INDEXABLE_ROUTES.filter((route) => /^\/(tours|region)(\/|$)/.test(route)).sort();
  expect(Object.keys(now), '내용을 어디서 읽는지 위 contents() 에 적는다').toEqual(wanted);

  const saved = JSON.parse(readFileSync(LEDGER, 'utf8')) as Record<string, string>;
  const changed = wanted.filter((route) => now[route] !== saved[route]);
  const mode = process.env.SITEMAP_DATES;
  if (mode === 'today' || mode === 'keep') {
    if (mode === 'today') {
      const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // 한국 날짜
      let sitemap = readFileSync(SITEMAP, 'utf8');
      for (const route of changed) {
        const loc = `<loc>${SITE_ORIGIN}${route}</loc>`;
        sitemap = sitemap.split(new RegExp(`${loc.replace(/[.?]/g, '\\$&')}(?:<lastmod>[^<]*</lastmod>)?`)).join(`${loc}<lastmod>${today}</lastmod>`);
      }
      writeFileSync(SITEMAP, sitemap);
    }
    writeFileSync(LEDGER, `${JSON.stringify(now, null, 2)}\n`);
    return;
  }
  expect(changed, '내용은 바뀌었는데 고친 날이 그대로다. 이 파일 머리의 한 줄을 돌린다').toEqual([]);
});
