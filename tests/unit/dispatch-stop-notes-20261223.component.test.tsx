// @vitest-environment jsdom
/** 배차 창의 "가는 곳 안내"와 안내 고치기 화면 (2026-12-23). */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const user = { getIdToken: async () => 'token' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/components/admin/BackToAdminHome', () => ({ BackToAdminHome: () => null }));

import { DispatchStopNotes } from '@/components/admin/DispatchStopNotes';
import AdminStopNotes from '@/pages/AdminStopNotes';

const fetchMock = vi.fn();
const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('배차 창', () => {
  it('수락한 기사님께 갈 말을 보여 준다', async () => {
    fetchMock.mockResolvedValue(answer({ ok: true, full: ['1. 경복궁\n주차: 지상'], closed: '가는 날에 쉬는 곳이 있어요: 경복궁' }));
    render(<MemoryRouter><DispatchStopNotes orderID="ORD1" /></MemoryRouter>);
    expect(await screen.findByText(/1곳 보기/)).toBeInTheDocument();
    expect(screen.getByText(/주차: 지상/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('쉬는 곳이 있어요: 경복궁');
  });
  it('못 읽으면 그렇다고 말한다', async () => {
    fetchMock.mockResolvedValue(answer({ ok: false }, 500));
    render(<MemoryRouter><DispatchStopNotes orderID="ORD1" /></MemoryRouter>);
    expect(await screen.findByText(/못 읽었어요/)).toBeInTheDocument();
  });
});

describe('들르는 곳 안내 화면', () => {
  const stop = { id: 'tower', name: 'N서울타워', van: 'no', tell: '', parking: '지상', vanWhy: '못 올라감', dropoff: '정문', aliases: ['서울타워'], ask: ['지하 높이'], src: ['https://royal.khs.go.kr/a'], checkedOn: '2026-12-23' };
  it('보이는 칸을 모두 저장하고, 큰 차 자리를 바꾸면 옛 까닭을 비운다', async () => {
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) => (init?.method === 'POST'
      ? answer({ ok: true, id: stop.id, stop: { ...stop, tell: '동문으로', edited: true } }) : answer({ ok: true, stops: [stop] })));
    render(<MemoryRouter><AdminStopNotes /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /N서울타워/ }));
    expect(screen.getByText('지하 높이')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/기사님께 꼭 알릴 말/), { target: { value: '동문으로' } });
    expect(screen.getByText(/손님 이름, 연락처, 주소는 적지 마세요/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '큰 차 됨' }));
    expect(screen.getByText(/주차와 큰 차 글을 비웠어요/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '큰 차 못 댐' }).pop()!);
    expect(screen.getByLabelText('주차')).toHaveValue('지상');
    fireEvent.click(screen.getByRole('button', { name: '큰 차 됨' }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText(/저장했어요/)).toBeInTheDocument();
    const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
    expect(JSON.parse(post[1].body)).toEqual({ id: 'tower', fields: { tell: '동문으로', parking: '', vanWhy: '', dropoff: '정문', closed: '', works: '', limits: '', van: 'ok' } });
  });
  it.each([['no', '큰 차 못 댐'], ['unknown', '큰 차 확인 못 함']])('이미 고친 곳(%s)도 큰 차 자리를 바꾸면 옛 주차 글이 남지 않고, 누르면 다시 넣는다', async (van) => {
    fetchMock.mockResolvedValue(answer({ ok: true, stops: [{ ...stop, van, edited: true, parking: '주차장 닫음' }] }));
    render(<MemoryRouter><AdminStopNotes /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /N서울타워/ }));
    fireEvent.click(screen.getByRole('button', { name: '큰 차 됨' }));
    expect(screen.getByLabelText('주차')).toHaveValue('');
    expect(screen.getByLabelText('내려 줄 곳')).toHaveValue('정문');
    fireEvent.click(screen.getByRole('button', { name: /다시 넣기/ }));
    expect(screen.getByLabelText('주차')).toHaveValue('주차장 닫음');
    fireEvent.change(screen.getByLabelText('주차'), { target: { value: '새 주차장' } });
    fireEvent.click(screen.getByRole('button', { name: '큰 차 빠듯' }));
    expect(screen.getByLabelText('주차')).toHaveValue('새 주차장');
  });
});
