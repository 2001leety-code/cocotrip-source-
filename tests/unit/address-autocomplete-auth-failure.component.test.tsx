// @vitest-environment jsdom
// 네이버 지도 인증 실패(키·도메인 거절)를 주소 칸이 알아채 "Mini map unavailable" 을 보이는지.
// 모듈 깃발(authFailed)이 다른 시험으로 새지 않도록 이 시험만 따로 둔다.
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddressAutocomplete } from '../../src/components/charter/AddressAutocomplete';

const place = { name: 'Seoul Station', address: 'Seoul', lat: 37.55, lng: 126.97 };
const props = { label: 'Address', id: 'address', language: 'en' as const, onChange: vi.fn() };
const w = window as unknown as { naver?: unknown; navermap_authFailure?: () => void };

async function search(query: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: query } });
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_NAVER_MAP_CLIENT_ID', 'synthetic-client');
  // SDK 가 이미 떠 있는 것처럼 — 지도는 만들어지고, 인증 실패만 따로 알려 온다.
  // 진짜 SDK 처럼 지도 칸에 인라인 스타일을 쓴다(인증 실패 때 회색 배경 + auth_fail 그림).
  const Map = vi.fn(function Map(el: HTMLElement) { el.style.position = 'relative'; el.style.background = 'rgb(248, 249, 250)'; });
  w.naver = { maps: { Map, LatLng: vi.fn(function LatLng() {}), Marker: vi.fn(function Marker() {}) } };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [place] }))));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  delete w.naver;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('address mini map — SDK auth failure', () => {
  it('shows "Mini map unavailable" when the SDK rejects auth, and keeps showing it after re-selecting', async () => {
    render(<AddressAutocomplete {...props} />);
    await search('Seoul');
    fireEvent.click(screen.getByRole('button', { name: /Seoul Station/ }));
    await act(async () => {});
    expect(screen.queryByText('Mini map unavailable')).not.toBeInTheDocument();
    // SDK 가 지도 칸에 position: relative 를 직접 써서 absolute inset-0 이 풀린다 → 높이 180 은 h-full 이 지킨다.
    expect(screen.getByLabelText('Mini map preview')).toHaveClass('h-full', 'w-full');

    act(() => { w.navermap_authFailure!(); });
    const fallback = screen.getByText('Mini map unavailable');
    // 안내는 새 칸이어야 한다 — SDK 가 지도 칸에 쓴 회색 배경을 물려받으면 흰 글자가 안 보인다.
    expect(fallback.style.position).toBe('');
    expect(fallback.style.background).toBe('');

    // 인증 알림은 한 번만 온다 — 같은 줄을 다시 골라도 (깃발 덕에) 빈 칸이 아니라 안내가 떠야 한다.
    fireEvent.click(screen.getByRole('button', { name: 'Re-enter' }));
    fireEvent.click(screen.getByRole('button', { name: /Seoul Station/ }));
    await act(async () => {});
    expect(screen.getByText('Mini map unavailable')).toBeInTheDocument();
  });
});
