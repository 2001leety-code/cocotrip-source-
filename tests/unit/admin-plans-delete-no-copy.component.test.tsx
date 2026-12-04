// @vitest-environment jsdom
/**
 * 2026-12-04: 어드민 플랜 삭제 화면의 "손님이 삭제를 요구함" 칸 → keepCopy:false (처리방침 제3조 "삭제 요구로 지우는
 * 일정은 복구용 사본을 남기지 않습니다", 개인정보 보호법 제36조). 서버 쪽은 admin-plan-lookup-delete-20261203.test.ts.
 * 잠그는 것: 칸 끔 = keepCopy:true · 칸 켬 = keepCopy:false · 다른 일정을 고르면 칸이 꺼짐 · 서버가 사본을 남겼으면 오류 알림.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

void React;

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ Toaster: () => null, toast }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { getIdToken: async () => 'token' }, loading: false }) }));

const { default: AdminPlans } = await import('../../src/pages/AdminPlans');

const plan = (planId: string) => ({
  planId, title: `plan ${planId}`, userEmail: null, days: 3, revisionCredits: 0, paymentStatus: null,
  complaints: [], itinerary: null, complaintsCount: 0,
});

let posts: Array<Record<string, unknown>> = [];
let backedUpTo: string | null = null;

beforeEach(() => {
  posts = [];
  backedUpTo = null;
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      posts.push(body);
      return { json: async () => ({ ok: true, data: { planId: body.planId, deleted: true, backedUpTo } }) };
    }
    const planId = new URL(url, 'http://x').searchParams.get('planId') || '';
    return { json: async () => ({ ok: true, data: plan(planId) }) };
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.values(toast).forEach((f) => f.mockReset());
});

async function open(planId: string) {
  fireEvent.change(screen.getByPlaceholderText('planId...'), { target: { value: planId } });
  fireEvent.click(screen.getByRole('button', { name: /조회/ }));
  await screen.findByText(planId, { selector: 'p' });
}
const box = () => screen.getByRole('checkbox', { name: /손님이 삭제를 요구함/ }) as HTMLInputElement;
const remove = () => fireEvent.click(screen.getByRole('button', { name: /플랜 영구 삭제/ }));

describe('admin plan delete — no copy on a deletion request', () => {
  beforeEach(() => { render(<MemoryRouter><AdminPlans /></MemoryRouter>); });

  it('box off: keeps the 30-day copy', async () => {
    await open('p1');
    backedUpTo = 'admin_delete_audit';
    remove();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ planId: 'p1', action: 'delete', confirm: true, keepCopy: true });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('30일')));
  });

  it('box on: sends keepCopy:false and says no copy', async () => {
    await open('p1');
    fireEvent.click(box());
    expect(box().checked).toBe(true);
    remove();
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('복구용 사본을 남기지 않습니다'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ planId: 'p1', keepCopy: false });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('삭제 완료 — 사본 없음'));
  });

  it('opening another plan turns the box off', async () => {
    await open('p1');
    fireEvent.click(box());
    await open('p2');
    expect(box().checked).toBe(false);
  });

  it('box on but the server kept a copy: error tells the admin to delete it', async () => {
    await open('p1');
    fireEvent.click(box());
    backedUpTo = 'admin_delete_audit';
    remove();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('사본이 남았어요')));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
