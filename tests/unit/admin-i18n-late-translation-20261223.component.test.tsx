// @vitest-environment jsdom
/** 번역을 기다리는 동안 원문을 고치면, 늦게 온 옛 글의 번역이 외국 손님 안내로 들어가면 안 된다. */
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Text = { ko: string; en: string; ja: string; zh: string };
const state = vi.hoisted(() => ({ answer: null as null | ((value: unknown) => void), errors: [] as string[], done: [] as string[] }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'fake' }, loading: false }) }));
vi.mock('sonner', () => ({ toast: { error: (text: string) => state.errors.push(text), success: (text: string) => state.done.push(text) } }));
vi.mock('@/lib/admin-translate', () => {
  const wait = () => new Promise((resolve) => { state.answer = resolve; });
  return { translateKoreanToOthers: wait, translateFromSource: wait };
});

import { I18nField } from '@/components/admin/ProductEditor/I18nField';

void React;
const changes: Text[] = [];
function Editor({ start }: { start: Text }) {
  const [value, setValue] = useState(start);
  return <I18nField label="만나는 장소" value={value} onChange={(next) => { changes.push(next); setValue(next); }} />;
}
const answer = (value: Partial<Text>) => act(async () => { state.answer!(value); });
afterEach(() => { cleanup(); state.errors = []; state.done = []; changes.length = 0; });

describe('늦게 온 번역', () => {
  it('한국어를 고쳤으면 옛 번역을 넣지 않고 다시 누르라고 말한다', async () => {
    render(<Editor start={{ ko: '서울역 1번 출구', en: '', ja: '', zh: '' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 번역' }));
    fireEvent.change(screen.getByDisplayValue('서울역 1번 출구'), { target: { value: '서울역 3번 출구' } });
    await answer({ en: 'Exit 1', ja: '1番出口', zh: '1号出口' });
    expect(changes.at(-1)).toEqual({ ko: '서울역 3번 출구', en: '', ja: '', zh: '' });
    expect(state.errors[0]).toContain('원문이 바뀌어');
    expect(state.done).toEqual([]);
  });

  it('영어를 원문으로 쓸 때도 같다', async () => {
    render(<Editor start={{ ko: '', en: 'Exit 1', ja: '', zh: '' }} />);
    fireEvent.click(screen.getByRole('button', { name: '4언어' }));
    fireEvent.click(screen.getByRole('button', { name: '영어 → 나머지 3 언어 자동 (Gemini)' }));
    fireEvent.change(screen.getByDisplayValue('Exit 1'), { target: { value: 'Exit 3' } });
    await answer({ ko: '1번 출구', ja: '1番出口', zh: '1号出口' });
    expect(changes.at(-1)).toEqual({ ko: '', en: 'Exit 3', ja: '', zh: '' });
    // 위쪽 'AI 번역' 은 한국어를 원문으로 쓴다. 고친 영어로 다시 번역하는 버튼을 가리켜야 한다.
    expect(state.errors[0]).toContain('영어 칸 옆의 번역 버튼');
  });

  it('번역하는 사이 지운 안내는 되살아나지 않는다', async () => {
    const view = render(<Editor start={{ ko: '날씨 사유는 100% 환불', en: '', ja: '', zh: '' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 번역' }));
    view.unmount();
    await answer({ en: 'Full refund for weather', ja: '全額返金', zh: '全额退款' });
    expect(changes).toEqual([]);
    expect(state.errors[0]).toContain('화면이 바뀌어');
  });

  it('원문이 그대로면 번역을 넣는다', async () => {
    render(<Editor start={{ ko: '서울역 1번 출구', en: '', ja: '', zh: '' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 번역' }));
    await answer({ en: 'Exit 1', ja: '1番出口', zh: '1号出口' });
    expect(changes.at(-1)?.en).toBe('Exit 1');
  });
});
