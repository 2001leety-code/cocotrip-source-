// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminManualGaps } from '@/components/AdminManualGaps';

void React;
const account = vi.hoisted(() => ({ user: { uid: 'admin', getIdToken: async () => 'token' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => account }));
const item = { id: 'm1', source: 'whatsapp', createdAtMs: Date.parse('2026-12-28T03:00:00Z'), text: 'Do you rent bikes?', textKo: '자전거를 빌려주나요?', entries: ['CAR-8'] };
const answer = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('questions the bot could not answer', () => {
  it('loads only when asked, and shows the Korean text above the original', async () => {
    answer({ ok: true, data: { items: [item], more: false } });
    render(<AdminManualGaps language="ko" />);
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '목록 보기' }));
    const korean = await screen.findByText('자전거를 빌려주나요?');
    expect(korean.compareDocumentPosition(screen.getByText('Do you rent bikes?')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/일부만 답함 \(CAR-8\)/)).toBeTruthy();
  });
  it('a Korean place name inside a foreign question does not hide the translation', async () => {
    answer({ ok: true, data: { items: [{ ...item, text: 'Do you rent bikes at 경복궁?', textKo: '경복궁에서 자전거를 빌려주나요?' }], more: false } });
    render(<AdminManualGaps language="ko" />);
    fireEvent.click(screen.getByRole('button', { name: '목록 보기' }));
    expect(await screen.findByText('경복궁에서 자전거를 빌려주나요?')).toBeTruthy();
  });
  it('questions that cannot be shown do not read as "none"', async () => {
    answer({ ok: true, data: { items: [], more: true } });
    render(<AdminManualGaps language="ko" />);
    fireEvent.click(screen.getByRole('button', { name: '목록 보기' }));
    expect(await screen.findByText(/최근 글에서는 보여 드릴 질문이 없습니다/)).toBeTruthy();
    expect(screen.queryByText('못 답한 질문이 없습니다.')).toBeNull();
  });
  it('a failed read is not an empty list', async () => {
    answer({ ok: false }, false);
    render(<AdminManualGaps language="ko" />);
    fireEvent.click(screen.getByRole('button', { name: '목록 보기' }));
    expect(await screen.findByText('목록을 불러오지 못했습니다.')).toBeTruthy();
    expect(screen.queryByText('못 답한 질문이 없습니다.')).toBeNull();
  });
});
