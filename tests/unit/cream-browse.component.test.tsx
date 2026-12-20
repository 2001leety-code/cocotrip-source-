// @vitest-environment jsdom
/**
 * Browse pages in cream (package B2): region, guide, map, assistant. The cream look may only move
 * wrappers and heads: the words, the links and what a click sends must be the ones the switch-off page has.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { translations } from '../../src/i18n';
import { GUIDE_COPY, type GuideDoc, type GuideMeta } from '../../src/sections/guide/guideCopy';
import guidesIndexRaw from '../../src/content/guides/_index.json';
void React;

type Lang = 'ko' | 'en' | 'ja' | 'zh';
const state = vi.hoisted(() => ({ on: true, language: 'en' as Lang, sent: vi.fn() }));
vi.mock('@/lib/homeV3Flag', () => ({ get HOME_V3() { return state.on; } }));
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: state.language, languages: ['en', 'ko', 'ja', 'zh'], changeLanguage: vi.fn(), t: translations[state.language] }),
}));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackChatOpen: vi.fn() }));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/region/RegionSeoInfo', () => ({ RegionSeoInfo: () => null }));
vi.mock('@/pages/PlanDetailPage/components/DayRouteMap', () => ({ DayRouteMap: () => null }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})), doc: vi.fn(() => ({})), getDoc: vi.fn(), getDocs: vi.fn(),
  limit: vi.fn(() => ({})), orderBy: vi.fn(() => ({})), query: vi.fn(() => ({})),
}));
vi.mock('@/hooks/useChatSession', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/hooks/useChatSession')>(),
  useChatSession: () => ({ user: null, messages: [], loading: false, sendMessage: state.sent, quickShown: true, sessionId: 's', guestQuestionCount: 0, guestGated: false }),
}));

const { RegionDetail } = await import('../../src/pages/RegionDetail');
const { GuideIndexBody } = await import('../../src/sections/guide/GuideIndexBody');
const { GuideArticleBody } = await import('../../src/sections/guide/GuideArticleBody');
const { default: MapPage } = await import('../../src/pages/MapPage');
const { default: AssistantPage } = await import('../../src/pages/AssistantPage');
const { FAQ_QUICK_REPLIES } = await import('../../src/hooks/useChatSession');

beforeEach(() => { state.on = true; state.language = 'en'; state.sent.mockReset(); });
afterEach(() => cleanup());

const text = (el: Element | null) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const inRouter = (ui: React.ReactNode, url: string, path = '*') => render(
  <MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={ui} /></Routes></MemoryRouter>,
);
/** Words (text nodes) and links of the page, the photo credit line left out: only the head draws it. */
function facts() {
  const nodes: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const value = (n.textContent || '').replace(/\s+/g, ' ').trim();
    if (value && !n.parentElement?.closest('.ph-credit')) nodes.push(value);
  }
  const links = [...document.querySelectorAll('[href]')].filter((a) => !a.closest('.ph-credit')).map((a) => a.getAttribute('href'));
  return { nodes: nodes.sort(), links };
}
/** The page once with the switch off and once on. */
function both(ui: () => React.ReactNode, url: string, path?: string) {
  state.on = false;
  const off = inRouter(ui(), url, path);
  const before = facts();
  off.unmount();
  state.on = true;
  inRouter(ui(), url, path);
  return { before, after: facts() };
}

describe('/region/:id', () => {
  const page = () => <RegionDetail />;
  it('cream: one h1, the main photo once (in the head), its name kept for screen readers, gallery unchanged', () => {
    state.on = false;
    const off = inRouter(page(), '/region/seoul', '/region/:regionId');
    const offGallery = off.container.querySelectorAll('.region-editorial-gallery img').length;
    const mainSrc = off.container.querySelector('.region-editorial-hero-media img')?.getAttribute('src');
    off.unmount();
    state.on = true;
    const { container } = inRouter(page(), '/region/seoul', '/region/:regionId');
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('.page-head h1')?.id).toBe('region-title');
    expect(container.querySelectorAll(`img[src="${mainSrc}"]`)).toHaveLength(1);
    expect(container.querySelector('.page-head .ph-photo')?.getAttribute('src')).toBe(mainSrc);
    expect(container.querySelector('.page-head .sr-only')?.textContent).toBe(translations.en.regionDetail.seoul.title);
    expect(container.querySelectorAll('.region-editorial-gallery img')).toHaveLength(offGallery);
    expect(container.querySelector('.region-editorial-hero-media')).toBeNull();
    expect(container.querySelector('.region-editorial[data-cream]')).not.toBeNull();
  });
  it.each(['en', 'ja', 'zh', 'ko'] as const)('same words and links with the switch on and off (%s)', (lang) => {
    state.language = lang;
    const { before, after } = both(page, '/region/busan', '/region/:regionId');
    expect(after.links).toEqual(before.links);
    // the head says the region name once more, for screen readers
    expect(after.nodes).toEqual(expect.arrayContaining(before.nodes));
    expect(after.nodes.length - before.nodes.length).toBeLessThanOrEqual(1);
  });
  it('region not found: contained state, one h1, both links', () => {
    state.on = true;
    const { container, getByTestId } = inRouter(page(), '/region/nowhere', '/region/:regionId');
    expect(getByTestId('region-detail-not-found')).toBeTruthy();
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/', '/#regions']);
  });
});

describe('/guide', () => {
  const GUIDES = guidesIndexRaw as GuideMeta[];
  it('index: same guides and links, one h1, head with the photo credit', () => {
    const copy = GUIDE_COPY.en;
    const { before, after } = both(() => <GuideIndexBody copy={copy} guides={GUIDES} />, '/guide');
    expect(after.links).toEqual(before.links);
    expect(after.nodes).toEqual(before.nodes);
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.querySelector('.page-head')).not.toBeNull();
    expect(document.querySelector('.ph-credit')).not.toBeNull();
  });
  const doc: GuideDoc = { slug: 'x', title: 'Seoul Cafe Guide 2026', description: 'd', published: '2026-07-14', updated: '2026-07-26', labels: ['Seoul Cafes'], words: 981, html: '<p>Body text <a href="/planner">planner</a>.</p>' };
  it('article: title and date in the dark band, the body untouched, one h1', () => {
    const ui = () => <GuideArticleBody copy={GUIDE_COPY.en} status="ready" doc={doc} words={981} />;
    state.on = false;
    const off = inRouter(ui(), '/guide/x');
    const body = off.container.querySelector('.ec-prose')?.innerHTML;
    off.unmount();
    state.on = true;
    const { container } = inRouter(ui(), '/guide/x');
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(text(container.querySelector('.page-head h1'))).toBe(doc.title);
    expect(text(container.querySelector('.page-head'))).toContain('2026-07-26');
    expect(container.querySelector('.ec-prose')?.innerHTML).toBe(body);
    expect(container.querySelector('[data-testid="guide-article"]')).not.toBeNull();
  });
  it.each(['loading', 'error', 'missing'] as const)('article state %s: one h1 and a way back', (status) => {
    const { container } = inRouter(<GuideArticleBody copy={GUIDE_COPY.en} status={status} doc={null} onRetry={() => {}} />, '/guide/x');
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('a[href="/guide"]')).not.toBeNull();
  });
});

describe('/map', () => {
  it('signed out: same words and links, head with the photo, one h1', () => {
    const { before, after } = both(() => <MapPage />, '/map');
    expect(after.links).toEqual(before.links);
    expect(after.nodes).toEqual(before.nodes);
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.querySelector('.page-head .ph-photo')).not.toBeNull();
  });
});

describe('/assistant', () => {
  const FIRST_EMOJI = /^\p{Extended_Pictographic}/u;
  it('cream: the question buttons have no leading emoji and still send the same question', () => {
    const { container } = inRouter(<AssistantPage />, '/assistant');
    const labels = [...container.querySelectorAll('.assistant-editorial-faq')].map((b) => text(b));
    expect(labels).toHaveLength(FAQ_QUICK_REPLIES.en.length);
    for (const label of labels) expect(label).not.toMatch(FIRST_EMOJI);
    fireEvent.click(container.querySelector('.assistant-editorial-faq') as Element);
    expect(state.sent).toHaveBeenCalledWith(FAQ_QUICK_REPLIES.en[0].q);
  });
  it('switch off: the labels keep their emoji', () => {
    state.on = false;
    const { container } = inRouter(<AssistantPage />, '/assistant');
    const labels = [...container.querySelectorAll('.assistant-editorial-faq')].map((b) => text(b));
    expect(labels).toEqual(FAQ_QUICK_REPLIES.en.map((f) => f.label));
  });
  it.each(['ja', 'zh', 'ko'] as const)('words are the same with the switch on and off apart from the emoji (%s)', (lang) => {
    state.language = lang;
    const strip = (s: string) => s.replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, '');
    const { before, after } = both(() => <AssistantPage />, '/assistant');
    expect(after.nodes).toEqual(before.nodes.map(strip).sort());
    expect(after.links).toEqual(before.links);
  });
});
