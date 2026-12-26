// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KoreanFirst, KoreanReply } from '@/components/admin/KoreanReply';
import { forgetReplyKorean, rememberKorean, useKorean } from '@/lib/replyKorean';

void React;
const token = () => Promise.resolve('server-token');
type Body = { action: string; texts?: string[]; korean?: string; language?: string };
let enabled = true;
let answer: (body: Body) => unknown;
const posts: Body[] = [];

beforeEach(() => {
  forgetReplyKorean();
  enabled = true;
  posts.length = 0;
  answer = (body) => (body.action === 'meaning' ? { korean: body.texts!.map((text) => `뜻(${text})`) } : { text: 'Pickup at 09:00.', korean: '9시에 모시러 갑니다.' });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === 'GET') return { ok: true, json: async () => ({ ok: true, data: { enabled } }) };
    const body: Body = JSON.parse(String(init.body));
    posts.push(body);
    const data = answer(body);
    return { ok: Boolean(data), json: async () => ({ ok: Boolean(data), data }) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Box({ start = '', language = 'en' }: { start?: string; language?: string }) {
  const [text, setText] = useState(start);
  return (
    <KoreanReply value={text} onChange={setText} onWriting={() => {}} language={language} disabled={false} token={token}>
      <textarea aria-label="나가는 글" value={text} onChange={(event) => setText(event.target.value)} />
    </KoreanReply>
  );
}
const outgoing = () => screen.getByLabelText<HTMLTextAreaElement>('나가는 글');
const later = { timeout: 3000 };

describe('답장을 한국어로 먼저 보기', () => {
  it('꺼져 있으면 지금까지의 글 상자만 보인다', async () => {
    enabled = false;
    render(<Box start="Hello" />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('손님이 받는 뜻')).toBeNull();
    expect(outgoing().closest('details')!.open).toBe(true);
    expect(posts).toHaveLength(0);
  });

  it('외국어 글은 한국어 뜻을 먼저 보이고 나가는 글은 접어 둔다', async () => {
    render(<Box start="Hello" />);
    expect(await screen.findByText('뜻(Hello)', {}, later)).toBeTruthy();
    const box = outgoing().closest('details')!;
    expect(box.open).toBe(false);
    fireEvent.click(screen.getByText('영어로 이렇게 나가요'));
    expect(box.open).toBe(true);
    expect(posts).toEqual([{ action: 'meaning', texts: ['Hello'] }]);
  });

  it('매뉴얼 초안처럼 뜻을 이미 알면 다시 묻지 않는다', async () => {
    rememberKorean('Hello', '안녕하세요');
    render(<Box start="Hello" />);
    expect(await screen.findByText('안녕하세요')).toBeTruthy();
    await new Promise((done) => setTimeout(done, 1300));
    expect(posts).toHaveLength(0);
  });

  it('뜻을 못 옮기면 못 옮겼다고 하고 다시 옮길 수 있다', async () => {
    answer = () => null;
    render(<Box start="Hello" />);
    expect((await screen.findByRole('alert', {}, later)).textContent).toContain('한국어로 옮기지 못했어요');
    answer = () => ({ korean: ['안녕하세요'] });
    fireEvent.click(screen.getByRole('button', { name: '다시 옮기기' }));
    expect(await screen.findByText('안녕하세요', {}, later)).toBeTruthy();
  });

  it('한국어로 쓰면 외국어로 바꾸고, 다시 옮긴 뜻과 달라진 숫자를 보인다', async () => {
    render(<Box />);
    fireEvent.change(await screen.findByLabelText('한국어로 쓰기'), { target: { value: '9시 30분에 모시러 갑니다.' } });
    fireEvent.click(screen.getByRole('button', { name: '영어로 바꾸기' }));
    expect(await screen.findByText('9시에 모시러 갑니다.')).toBeTruthy();
    expect(outgoing().value).toBe('Pickup at 09:00.');
    expect(screen.getByRole('alert').textContent).toContain('30');
    expect(posts).toEqual([{ action: 'write', korean: '9시 30분에 모시러 갑니다.', language: 'en' }]);
    fireEvent.click(screen.getByRole('button', { name: '한국어로 고치기' }));
    expect(screen.getByLabelText<HTMLTextAreaElement>('한국어로 쓰기').value).toBe('9시 30분에 모시러 갑니다.');
  });

  it('바꾸지 못하면 쓴 글도 나가는 글도 그대로다', async () => {
    render(<Box language="ja" />);
    answer = () => null;
    fireEvent.change(await screen.findByLabelText('한국어로 쓰기'), { target: { value: '감사합니다' } });
    fireEvent.click(screen.getByRole('button', { name: '일본어로 바꾸기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('바꾸지 못했어요');
    expect(screen.getByLabelText<HTMLTextAreaElement>('한국어로 쓰기').value).toBe('감사합니다');
    expect(outgoing().value).toBe('');
  });

  it('한국어로 답하는 손님이면 글 상자만 있고, 쓰는 도중에 상자가 바뀌지 않는다', async () => {
    render(<Box language="ko" />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const box = outgoing();
    expect(screen.queryByLabelText('한국어로 쓰기')).toBeNull();
    fireEvent.change(box, { target: { value: 'Hello' } });
    fireEvent.change(outgoing(), { target: { value: '안녕하세요' } });
    expect(outgoing()).toBe(box);
  });

  it('오간 글은 뜻 먼저, 원문 아래. 한국어 글은 그대로 한 번만', async () => {
    const texts = ['Hi there', '네 알겠습니다'];
    function List() {
      const korean = useKorean(texts, token);
      return <>{texts.map((text) => <KoreanFirst key={text} text={text} meaning={korean.of(text)} onRetry={korean.retry} className="plain" />)}</>;
    }
    render(<List />);
    const meaning = await screen.findByText('뜻(Hi there)');
    expect(meaning.compareDocumentPosition(screen.getByText('Hi there')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText('네 알겠습니다')).toHaveLength(1);
    expect(posts).toEqual([{ action: 'meaning', texts: ['Hi there'] }]);
  });
});
