// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filterSupportedRegions } from '@/components/WizardForm/cityKeys';
import { TOURS } from '@/data/tours';
import { whatsappUrl } from '@/lib/contact';
import { DetailPanel } from '@/sections/home/v3/DetailPanel';
import { DETAILS, type DetailKey } from '@/sections/home/v3/details';
import { HOME_V3_COPY } from '@/sections/home/v3/homeV3Copy';
import { IdeaAndMoods, Routes } from '@/sections/home/v3/sections/Discover';

vi.stubGlobal('React', React); // vitest compiles JSX the classic way here

/** Home V3, package 4: the address opens a panel, three ways close it, and its links are real pages. */
const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
const KEYS = Object.keys(DETAILS) as DetailKey[];

function Probe() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <button type="button" data-testid="browser-back" onClick={() => navigate(-1)}>{pathname + search}</button>;
}
const home = (address: string | string[], lang: (typeof LANGS)[number] = 'en') => {
  const v3 = HOME_V3_COPY[lang];
  const entries = [address].flat();
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Probe />
      <IdeaAndMoods v3={v3} />
      <Routes v3={v3} lang={lang} />
      <DetailPanel v3={v3} lang={lang} />
    </MemoryRouter>,
  );
};
const address = () => screen.getByTestId('browser-back').textContent;

afterEach(cleanup);

describe('opening and closing', () => {
  it('a mood card opens its panel, Esc closes it and the card has the focus again', async () => {
    const { container } = home(['/tours', '/?homeV3=1']);
    const card = container.querySelector('a[href*="detail=taste-table"]') as HTMLAnchorElement;
    fireEvent.click(card);
    expect(address()).toBe('/?homeV3=1&detail=taste-table');
    const panel = screen.getByRole('dialog', { name: HOME_V3_COPY.en.moods.items.taste.name });
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(panel, { key: 'Escape' });
    fireEvent.keyDown(panel, { key: 'Escape' }); // an impatient second press must not leave the home
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(address()).toBe('/?homeV3=1');
    await waitFor(() => expect(document.activeElement).toBe(card));
  });

  it('an example button opens its panel and the back button closes it', async () => {
    const { container } = home('/');
    const button = container.querySelector('.v3-route a[href*="detail=busan-2-days"]') as HTMLAnchorElement;
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: HOME_V3_COPY.en.routes.items.busan.title })).toBeTruthy();
    fireEvent.click(screen.getByTestId('browser-back'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(address()).toBe('/');
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('opened by its address, the close button stays on the home', async () => {
    home(['/tours', '/?homeV3=1&detail=sea-stone']);
    fireEvent.click(screen.getByRole('button', { name: 'Close Sea & Stone' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(address()).toBe('/?homeV3=1');
  });

  it('an unknown name in the address opens nothing', () => {
    home('/?detail=toString');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('what a panel says, in every language', () => {
  it.each(KEYS.flatMap((key) => LANGS.map((lang) => [key, lang] as const)))('%s %s', (key, lang) => {
    home(`/?detail=${DETAILS[key]}`, lang);
    const v3 = HOME_V3_COPY[lang];
    const panel = screen.getByRole('dialog');
    const text = panel.textContent as string;
    expect(text).not.toMatch(/[$₩¥]\s?\d|\d[\d,]*\s?(원|円|元|KRW|USD)/);
    expect(text).not.toMatch(/\{\w+\}|undefined|\[object/);
    expect(panel.querySelector('img')?.alt).toBe(v3.photoAlt[key]);
    if (key === 'seoul' || key === 'busan') expect(text).toContain(v3.details.exampleTag);

    const links = [...panel.querySelectorAll('a')].map((a) => a.getAttribute('href') as string);
    expect(links.length).toBeGreaterThan(0);
    for (const to of links) {
      if (to.startsWith('/planner?prefillRegions=')) {
        const value = to.split('=')[1];
        expect(filterSupportedRegions(value)).toEqual(value.split(','));
      } else if (to.startsWith('/tours/')) {
        expect(TOURS.map((tour) => `/tours/${tour.slug}`)).toContain(to);
      } else {
        // Jeju has no tour page, so it alone offers the chat.
        expect(to).toBe(key === 'sea' ? whatsappUrl(v3.group.greeting.jeju) : '/charter');
      }
    }
  });
});
