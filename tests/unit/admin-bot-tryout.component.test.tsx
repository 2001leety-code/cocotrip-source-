// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBotTryout } from '@/components/AdminBotTryout';

void React;
const account = vi.hoisted(() => ({ user: { uid: 'admin', getIdToken: async () => 'token' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => account }));
const data = { raw: 'CHECK | entries=CAR-8', askedAi: true, reply: 'There is no WiFi.', korean: 'WiFi는 없습니다.', entries: ['CAR-8'], escalate: false, reason: '' };
const stub = (answer: (body: { says: string[] }) => unknown) => {
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => { const body = answer(JSON.parse(String(init.body))); return { ok: Boolean(body), json: async () => ({ ok: Boolean(body), data: body }) }; });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
};
const write = (value: string) => fireEvent.change(screen.getByLabelText('지어낸 질문'), { target: { value } });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('asking the bot made-up questions', () => {
  it('asks one after another, and shows the Korean answer and whether the team is told', async () => {
    const fetcher = stub(({ says }) => (says[0].startsWith('where') ? { ...data, escalate: true, reason: 'now' } : data));
    render(<AdminBotTryout language="ko" />);
    write('wifi?\n\nIs there wifi? → child seats?\nwhere is the driver');
    fireEvent.click(screen.getByRole('button', { name: '물어보기' }));
    expect(await screen.findByText('3개 중 3개 답함')).toBeTruthy();
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init.body)).says)).toEqual([['wifi?'], ['Is there wifi?', 'child seats?'], ['where is the driver']]);
    expect(screen.getAllByText('WiFi는 없습니다.')).toHaveLength(3);
    expect(screen.getAllByText(/봇이 혼자 답함/)).toHaveLength(2);
    expect(screen.getByText(/담당자에게도 알림 \(now\)/)).toBeTruthy();
  });

  it('a question without an answer is shown as such and the rest goes on', async () => {
    stub(({ says }) => (says[0] === 'a' ? null : data));
    render(<AdminBotTryout language="ko" />);
    write('a\nb');
    fireEvent.click(screen.getByRole('button', { name: '물어보기' }));
    expect(await screen.findByText('2개 중 2개 답함')).toBeTruthy();
    expect(screen.getByText('답을 받지 못했습니다.')).toBeTruthy();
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

  it('takes at most 200 questions, and is not there in the preview', () => {
    const fetcher = stub(() => data);
    const { rerender } = render(<AdminBotTryout language="ko" />);
    write(Array(201).fill('a').join('\n'));
    expect((screen.getByRole('button', { name: '물어보기' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('한 번에 200개까지 물어볼 수 있습니다.')).toBeTruthy();
    rerender(<AdminBotTryout language="ko" previewMode />);
    expect(screen.queryByLabelText('지어낸 질문')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
