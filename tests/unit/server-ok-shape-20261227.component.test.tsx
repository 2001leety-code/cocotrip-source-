// @vitest-environment jsdom
// 서버의 성공 답은 { ok: true, data } 다. 화면이 없는 값(success)을 보면, 잘 된 일도 실패로 보인다.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const s = vi.hoisted(() => ({ authFetch: vi.fn(), success: vi.fn() }));
vi.mock('@/lib/authFetch', () => ({ authFetch: s.authFetch }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {}, storage: {} }));
vi.mock('firebase/storage', () => ({ ref: vi.fn(), uploadBytes: vi.fn(), getDownloadURL: vi.fn() }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(() => ({})), updateDoc: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'made-up', displayName: 'Coco', photoURL: null } }) }));
vi.mock('@/lib/analytics', () => ({ trackShare: vi.fn() }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn(async () => {}) }));
vi.mock('sonner', () => ({ toast: { success: s.success, error: vi.fn(), info: vi.fn() } }));

import { LanguageProvider } from '../../src/hooks/useLanguage';
import { ReviewWriteModal } from '../../src/components/ReviewWriteModal';
import { ShareButton } from '../../src/pages/PlanDetailPage/components/ShareButton';

const answer = (body: unknown) => s.authFetch.mockResolvedValue({ json: async () => body });
beforeEach(() => { localStorage.setItem('cocotrip_lang', 'en'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.clear(); });

async function writeReview() {
  render(<LanguageProvider><ReviewWriteModal targetType="tour" targetId="t1" surface="paper" onClose={vi.fn()} onCreated={vi.fn()} /></LanguageProvider>);
  const buttons = () => Array.from(document.querySelectorAll('button'));
  const stars = buttons().filter(b => b.querySelector('svg.lucide-star'));
  fireEvent.click(stars[4]);
  fireEvent.change(document.querySelector('#review-text')!, { target: { value: 'A made-up review text' } });
  const all = buttons();
  await act(async () => { fireEvent.click(all[all.length - 1]); });
  expect(s.authFetch).toHaveBeenCalledOnce();
}

it('후기가 저장되면 감사 글이 뜬다', async () => {
  answer({ ok: true, data: { reviewId: 'r1', newBalance: 50, reward: 50 } });
  await writeReview();
  expect(screen.getByText('Thanks! +50 Trip Coins earned')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('후기가 저장되지 않으면 감사 글이 안 뜬다', async () => {
  answer({ ok: false, error: 'alreadyReviewed', code: 'DUPLICATE_REVIEW' });
  await writeReview();
  expect(screen.queryByText('Thanks! +50 Trip Coins earned')).toBeNull();
  expect(screen.getByRole('alert')).toBeInTheDocument();
});

it.each([
  ['코인을 받으면 알린다', { ok: true, data: { alreadyRewarded: false, newBalance: 20, earnedCoins: 20 } }, 1],
  ['이미 받았으면 알리지 않는다', { ok: true, data: { alreadyRewarded: true, newBalance: null } }, 0],
  ['하루 한도를 넘으면 알리지 않는다', { ok: true, data: { alreadyRewarded: false, newBalance: 100, earnedCoins: 0, dailyLimitHit: true } }, 0],
  ['실패하면 알리지 않는다', { ok: false, error: 'x' }, 0],
])('일정 나누기: %s', async (_name, body, times) => {
  answer(body);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share: vi.fn(async () => {}) }));
  render(<LanguageProvider><ShareButton planId="p1" plan={{ isPublic: true, itinerary: { tour_title: 'Made-up plan' } } as never} isOwner /></LanguageProvider>);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /share/i })); });
  await vi.waitFor(() => expect(s.authFetch).toHaveBeenCalledOnce());
  await act(async () => { await Promise.resolve(); });
  expect(s.success.mock.calls.filter(c => c[0] === '+20 Trip Coins earned!')).toHaveLength(times);
});
