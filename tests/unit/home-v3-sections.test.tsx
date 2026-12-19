import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { TOURS } from '@/data/tours';
import { whatsappUrl } from '@/lib/contact';
import { HOME_V3_COPY } from '@/sections/home/v3/homeV3Copy';
import { IdeaAndMoods, Routes, Ways } from '@/sections/home/v3/sections/Discover';
import { Drivers, Experiences, GROUPS_ID, PlanBand, RoadAndGroups } from '@/sections/home/v3/sections/Road';
import { PHOTOS } from '@/sections/home/v3/sections/photos';
import { filterSupportedRegions } from '@/components/WizardForm/cityKeys';

vi.stubGlobal('React', React); // vitest compiles JSX the classic way here

/** Home V3, package 2: where the sections lead, what they show, and whose photos they use. */
const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf-8');
const LANGS = ['en', 'ko', 'ja', 'zh'] as const;

const page = (lang: (typeof LANGS)[number]) => {
  const v3 = HOME_V3_COPY[lang];
  return renderToStaticMarkup(
    <MemoryRouter>
      <IdeaAndMoods v3={v3} lang={lang} />
      <Routes v3={v3} lang={lang} />
      <Ways v3={v3} cities={null} />
      <Experiences v3={v3} lang={lang} />
      <Drivers v3={v3} />
      <RoadAndGroups v3={v3} />
      <PlanBand v3={v3} />
    </MemoryRouter>,
  );
};
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

describe('links', () => {
  it('keep the three ways in, the planner cities, real tours and the group section', () => {
    const links = hrefs(page('en'));
    for (const to of ['/planner', '/tours', '/charter', `#${GROUPS_ID}`]) expect(links).toContain(to);
    expect(page('en')).toContain(`id="${GROUPS_ID}"`);
    const tours = links.filter((to) => to.startsWith('/tours/'));
    expect(tours.length).toBeGreaterThan(0);
    for (const to of tours) expect(TOURS.map((tour) => `/tours/${tour.slug}`)).toContain(to);
    for (const to of links.filter((link) => link.includes('prefillRegions='))) {
      const value = to.split('prefillRegions=')[1];
      expect(filterSupportedRegions(value), to).toEqual(value.split(','));
    }
  });

  it('send WhatsApp questions to the one published number with the greeting of the page language', () => {
    for (const lang of LANGS) {
      const { greeting } = HOME_V3_COPY[lang].group;
      const chat = hrefs(page(lang)).filter((to) => /wa\.me|whatsapp/i.test(to));
      expect(new Set(chat)).toEqual(new Set([whatsappUrl(greeting.concert), whatsappUrl(greeting.group)]));
    }
  });

  it('open outside pages in a new tab without handing over the window', () => {
    for (const tag of page('en').match(/<a [^>]*href="https?:[^>]*>/g) as string[]) {
      expect(tag).toContain('target="_blank"');
      expect(tag).toContain('rel="noopener noreferrer"');
    }
  });

  it('the first screen leads to the group section, and the page keeps the live home parts', () => {
    expect(read('src/sections/home/v3/HeroFilm.tsx')).toContain('href={`#${GROUPS_ID}`}');
    const home = read('src/sections/home/v3/HomeV3.tsx');
    for (const part of ['<HeroFilm', '<FirstTours', '<ItinerarySpecimen', '<CityRow', '<RegionLinks', '<ClosingSections', '<Credits']) {
      expect(home, part).toContain(part);
    }
  });
});

describe('words', () => {
  it('show no price and no half-filled slot in any language', () => {
    for (const lang of LANGS) {
      const text = page(lang).replace(/<[^>]+>/g, ' ');
      expect(text, lang).not.toMatch(/[$₩¥]\s?\d|\d[\d,]*\s?(원|円|元|KRW|USD)/);
      expect(text, lang).not.toMatch(/\{\w+\}|undefined|\[object/);
    }
  });
});

describe('photos', () => {
  const sources = read('public/home-v3/ASSET-SOURCES.md');

  it('exist and have their author and licence written down', () => {
    for (const { src } of Object.values(PHOTOS)) {
      expect(existsSync(resolve(ROOT, 'public', src.slice(1))), src).toBe(true);
      expect(sources, src).toContain(`\`${src}\``);
    }
  });

  it('are never the AI-made people', () => {
    expect(Object.values(PHOTOS).map((photo) => photo.src).join()).not.toContain('/tourists/');
  });

  it('are hidden from screen readers inside links and described beside text', () => {
    const html = page('en');
    for (const link of html.match(/<a [\s\S]*?<\/a>/g) as string[]) {
      for (const img of link.match(/<img [^>]*>/g) || []) expect(img).toContain('alt=""');
    }
    for (const alt of Object.values(HOME_V3_COPY.en.photoAlt)) expect(html).toContain(`alt="${alt}"`);
  });
});
