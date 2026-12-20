// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

/** Community in cream: what the page draws when the theme says cream, and that the old look is untouched when it does not. */
const state = vi.hoisted(() => ({
  theme: 'ec-cream' as 'ec-cream' | 'ec-night',
  user: null as null | { getIdToken: () => Promise<string> },
}));
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', languages: ['en'], changeLanguage: vi.fn() }) }));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user, loading: false, error: null }) }));
vi.mock('../../src/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('../../src/lib/appReady', () => ({ signalAppReady: vi.fn() }));
vi.mock('../../src/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../../src/lib/posthog', () => ({ track: vi.fn() }));
const authFetchMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/authFetch', () => ({ authFetch: authFetchMock }));
vi.mock('../../src/lib/storage-upload', () => ({ uploadCommunityPhoto: vi.fn() }));
vi.mock('../../src/lib/customerNight', () => ({ customerThemeClass: () => state.theme }));
vi.stubGlobal('fetch', fetchMock);

const { default: CommunityPage, CommunityPostPage, CommunityModerationPage } = await import('../../src/pages/CommunityPage');
void React;

const json = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ ok: true, data }) });
const post = { id: 'p1', title: 'T', body: 'B', lang: 'en', type: 'question', category: 'tips', authorName: 'Mina', likeCount: 1, replyCount: 0, createdAt: 1, translations: {} };
const unreadLike = { id: 'n1', type: 'like', postId: 'p1', postTitle: 'T', fromName: 'A', read: false, createdAt: Date.now() };

function renderAt(entry: string, element: React.ReactNode, path?: string) {
  return render(<MemoryRouter initialEntries={[entry]}>{path ? <Routes><Route path={path} element={element} /></Routes> : element}</MemoryRouter>);
}

beforeEach(() => {
  cleanup();
  state.theme = 'ec-cream';
  state.user = null;
  fetchMock.mockReset();
});

describe('community in cream', () => {
  it('feed: the photo head sits first inside <main>, with the only h1 and the write link', async () => {
    fetchMock.mockResolvedValue(json({ posts: [] }));
    const { container } = renderAt('/community', <CommunityPage />);
    await screen.findByTestId('community-feed-empty');
    const main = container.querySelector('main')!;
    expect(container.querySelectorAll('main')).toHaveLength(1);
    // The wrapper keeps the old title row's class (route-transition.component.test.tsx waits for it).
    expect(main.firstElementChild?.classList.contains('community-intro')).toBe(true);
    expect(main.firstElementChild?.firstElementChild?.classList.contains('page-head')).toBe(true);
    expect(main.querySelector('.page-head--overlay')).toBeNull();
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(main.querySelector('.page-head h1.ph-title')).toHaveTextContent('Community');
    expect(main.querySelector('.page-head a.ph-btn')).toHaveAttribute('href', '/community/new');
    expect(container.querySelector('section.community-intro')).toBeNull();
  });

  it('post gets no photo head and alerts keep their title row', async () => {
    fetchMock.mockResolvedValue(json({ post, replies: [] }));
    const postView = renderAt('/community/post/p1', <CommunityPostPage />, '/community/post/:postId');
    await screen.findByText('B');
    expect(postView.container.querySelector('.page-head')).toBeNull();
    expect(postView.container.querySelectorAll('main')).toHaveLength(1);
    cleanup();
    fetchMock.mockResolvedValue(json({ items: [], unread: 0 }));
    const alerts = renderAt('/community?tab=alerts', <CommunityPage />);
    expect(alerts.container.querySelector('.page-head')).toBeNull();
    expect(alerts.container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('an unread alert and the sign-in note carry classes, not inline colours', async () => {
    state.user = { getIdToken: async () => 't' };
    fetchMock.mockResolvedValue(json({ items: [unreadLike], unread: 1 }));
    const alerts = renderAt('/community?tab=alerts', <CommunityPage />);
    const row = (await screen.findByText(/liked/)).closest('a')!;
    expect(row.classList.contains('is-unread')).toBe(true);
    expect(row.getAttribute('style')).toBeNull();
    alerts.unmount();

    state.user = null;
    fetchMock.mockResolvedValue(json({ post, replies: [] }));
    renderAt('/community/post/p1', <CommunityPostPage />, '/community/post/:postId');
    const note = await screen.findByText('Sign in to join the conversation.');
    expect(note.classList.contains('community-login-note')).toBe(true);
    expect(note.getAttribute('style')).toBeNull();
  });
});

describe('community with the cream switch off', () => {
  beforeEach(() => { state.theme = 'ec-night'; });

  it('keeps the old title row, the old <main> and the inline colours', async () => {
    fetchMock.mockResolvedValue(json({ posts: [] }));
    const feed = renderAt('/community', <CommunityPage />);
    await screen.findByTestId('community-feed-empty');
    expect(feed.container.querySelector('.page-head')).toBeNull();
    expect(feed.container.querySelector('main.community-main')).not.toBeNull();
    expect(feed.container.querySelector('section.community-intro h1')).toHaveTextContent('Community');
    feed.unmount();

    state.user = { getIdToken: async () => 't' };
    fetchMock.mockResolvedValue(json({ items: [unreadLike], unread: 1 }));
    const alerts = renderAt('/community?tab=alerts', <CommunityPage />);
    const row = (await screen.findByText(/liked/)).closest('a')!;
    expect(row.classList.contains('is-unread')).toBe(false);
    expect(row.getAttribute('style')).toContain('background');
    alerts.unmount();

    state.user = null;
    fetchMock.mockResolvedValue(json({ post, replies: [] }));
    renderAt('/community/post/p1', <CommunityPostPage />, '/community/post/:postId');
    expect((await screen.findByText('Sign in to join the conversation.')).getAttribute('style')).toContain('color');
  });
});

describe('admin review screen (/admin/community) is the same in both looks', () => {
  const queue = [{ postId: 'q1', title: 'Held', body: 'Body', lang: 'en', category: 'tips', authorName: 'A', authorEmail: null, images: [], createdAt: 1 }];
  async function adminHtml(theme: 'ec-cream' | 'ec-night') {
    state.theme = theme;
    state.user = { getIdToken: async () => 't' };
    authFetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { queue, reports: [], stats: { pendingReview: 1, openReports: 0 } } }) });
    const view = render(<MemoryRouter><CommunityModerationPage /></MemoryRouter>);
    await screen.findByText('Held');
    const html = view.container.innerHTML;
    view.unmount();
    return html;
  }

  it('draws the same markup with the switch on and off, and wears no cream class', async () => {
    const on = await adminHtml('ec-cream');
    const off = await adminHtml('ec-night');
    expect(on).toBe(off);
    expect(on).toContain('community-moderation-app');
    expect(on).not.toMatch(/ec-cream|page-head|is-unread|community-cream/);
  });

  it('the cream sheet names no moderation class', () => {
    const css = readFileSync(resolve(__dirname, '../../src/styles/cream-community.css'), 'utf8');
    expect(css).not.toMatch(/community-(moderation|mod-|risk|danger)/);
  });
});

describe('cream-community.css', () => {
  it('forces no colour with !important', () => {
    // Every selector starting with .ec-cream, no written-out colour: tests/unit/cream-pages-foundation.test.ts.
    expect(readFileSync(resolve(__dirname, '../../src/styles/cream-community.css'), 'utf8')).not.toContain('!important');
  });
});
