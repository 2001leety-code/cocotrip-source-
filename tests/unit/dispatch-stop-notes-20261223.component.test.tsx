// @vitest-environment jsdom
/** 배차 창의 "가는 곳 안내"와 안내 고치기 화면 (2026-12-23). */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  it('쉬는 곳이 있으면 막고, "그래도 보내기"를 켜면 본 곳만 넘긴다', async () => {
    fetchMock.mockResolvedValue(answer({ ok: true, brief: [], full: ['1. 경복궁\n주차: 지상'], closed: [{ id: 'gyeongbokgung', name: '경복궁', why: '1/12(화) 쉬는 날' }] }));
    const onChange = vi.fn();
    render(<MemoryRouter><DispatchStopNotes orderID="ORD1" memo="" onChange={onChange} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('경복궁: 1/12(화) 쉬는 날');
    expect(onChange).toHaveBeenLastCalledWith({ blocked: true, okIds: [] });
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ blocked: false, okIds: ['gyeongbokgung'] }));
  });
  it('못 읽으면 막지 않되, 확인한 것으로 치지 않는다(서버가 다시 묻는다)', async () => {
    fetchMock.mockResolvedValue(answer({ ok: false }, 500));
    const onChange = vi.fn();
    render(<MemoryRouter><DispatchStopNotes orderID="ORD1" memo="" onChange={onChange} /></MemoryRouter>);
    expect(await screen.findByText(/못 읽었어요/)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({ blocked: false, okIds: [] });
  });
});

describe('들르는 곳 안내 화면', () => {
  const stop = { id: 'gyeongbokgung', name: '경복궁', van: 'ok', tell: '', parking: '지상', aliases: ['경복궁'], ask: ['지하 높이'], src: ['https://royal.khs.go.kr/a'], checkedOn: '2026-12-23' };
  it('바꾼 칸만 저장한다', async () => {
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) => (init?.method === 'POST'
      ? answer({ ok: true, id: stop.id, stop: { ...stop, tell: '동문으로', edited: ['tell'] } }) : answer({ ok: true, stops: [stop] })));
    render(<MemoryRouter><AdminStopNotes /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /경복궁/ }));
    expect(screen.getByText('지하 높이')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/기사님께 꼭 알릴 말/), { target: { value: '동문으로' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText(/저장했어요/)).toBeInTheDocument();
    const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
    expect(JSON.parse(post[1].body)).toEqual({ id: 'gyeongbokgung', fields: { tell: '동문으로' } });
  });
});
