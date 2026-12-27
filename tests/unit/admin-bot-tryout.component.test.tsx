// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBotTryout } from '@/components/AdminBotTryout';

void React;
const account = vi.hoisted(() => ({ user: { uid: 'admin', getIdToken: async () => 'token' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => account }));
const data = { raw: 'CHECK | entries=CAR-8', cut: false, model: 'fake-model', askedAi: true, reply: 'There is no WiFi.', korean: 'WiFi는 없습니다.', entries: ['CAR-8'], escalate: false, reason: '' };
const stub = (answer: (question: string) => unknown) => {
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const body = answer(JSON.parse(String(init.body)).question);
    return typeof body === 'string' ? { ok: false, json: async () => ({ ok: false, code: body }) } : { ok: true, json: async () => ({ ok: true, data: body }) };
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
};
const write = (value: string) => fireEvent.change(screen.getByLabelText('지어낸 질문'), { target: { value } });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('asking the bot made-up questions', () => {
  it('asks one after another, and shows the Korean answer and whether the team is told', async () => {
    const fetcher = stub(question => (question.startsWith('where') ? { ...data, escalate: true, reason: 'now' } : data));
    render(<AdminBotTryout language="ko" />);
    write('wifi?\n\n child seats? \nwhere is the driver');
    fireEvent.click(screen.getByRole('button', { name: '물어보기' }));
    expect(await screen.findByText('3개 중 3개 답함')).toBeTruthy();
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init.body)).question)).toEqual(['wifi?', 'child seats?', 'where is the driver']);
    expect(screen.getAllByText('WiFi는 없습니다.')).toHaveLength(3);
    expect(screen.getAllByText(/봇이 혼자 답함/)).toHaveLength(2);
    expect(screen.getByText(/담당자 확인이 필요한 답 \(now\)/)).toBeTruthy();
  });

  it('a failed question counts as failed, and the rest goes on', async () => {
    stub(question => (question === 'a' ? 'AI_FAILED' : data));
    render(<AdminBotTryout language="ko" />);
    write('a\nb');
    fireEvent.click(screen.getByRole('button', { name: '물어보기' }));
    expect(await screen.findByText('2개 중 1개 답함 · 1개 실패')).toBeTruthy();
    expect(screen.getByText('AI의 답을 받지 못했습니다. 봇의 판단이 아닙니다.')).toBeTruthy();
  });

  it.each([['LLM_DAILY_LIMIT', /오늘 시험할 수 있는 횟수/], ['LLM_DISABLED', /AI 사용이 꺼져/], ['ADMIN_REQUIRED', /다시 로그인/]])('%s ends the test and says why', async (code, words) => {
    const fetcher = stub(question => (question === 'b' ? code : data));
    render(<AdminBotTryout language="ko" />);
    write('a\nb\nc');
    fireEvent.click(screen.getByRole('button', { name: '물어보기' }));
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByText('3개 중 1개 답함 · 1개 실패')).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('stops when told to', async () => {
    let release = () => {};
    const fetcher = vi.fn(() => new Promise((_, reject) => { release = () => reject(new Error('aborted')); }));
    vi.stubGlobal('fetch', fetcher);
    render(<AdminBotTryout language="ko" />);
    write('a\nb\nc');
    fireEvent.click(screen.getByRole('button', { name: '물어보기' }));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '멈추기' }));
    release();
    await Promise.resolve();
    expect(screen.queryByRole('button', { name: '멈추기' })).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('takes at most 200 questions of 1,000 characters, and is not there in the preview', () => {
    const fetcher = stub(() => data);
    const { rerender } = render(<AdminBotTryout language="ko" />);
    write(Array(201).fill('a').join('\n'));
    expect((screen.getByRole('button', { name: '물어보기' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('한 번에 200개, 한 줄에 1000자까지 물어볼 수 있습니다.')).toBeTruthy();
    write('a'.repeat(1001));
    expect((screen.getByRole('button', { name: '물어보기' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<AdminBotTryout language="ko" previewMode />);
    expect(screen.queryByLabelText('지어낸 질문')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
