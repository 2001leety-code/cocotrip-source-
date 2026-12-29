// @vitest-environment jsdom
// 네이버 지도 인증 실패(키·도메인 거절)를 주소 칸이 알아채 "Mini map unavailable" 을 보이는지.
// 모듈 깃발(authFailed)이 다른 시험으로 새지 않도록 이 시험만 따로 둔다.
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddressAutocomplete } from '../../src/components/charter/AddressAutocomplete';

// place-search 응답 꼴: 화면 칸(번역)과 original* 칸(한글 원문).
const place = {
  name: 'Seoul Station', address: 'Yongsan-gu, Seoul', roadAddress: '405 Hangang-daero, Seoul',
  originalName: '서울역', originalAddress: '서울특별시 용산구 동자동 43-205', originalRoadAddress: '서울특별시 용산구 한강대로 405',
  lat: 37.55, lng: 126.97,
};
const searchUrl = (q: string) => `https://map.naver.com/p/search/${encodeURIComponent(q)}`;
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
    // 지도가 없으면 눈으로 확인할 길 = 네이버 지도 링크(한글 원문 주소로 검색).
    const link = screen.getByRole('link', { name: 'View on Naver Map' });
    expect(link).toHaveAttribute('href', searchUrl('서울특별시 용산구 한강대로 405'));
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    // 인증 알림은 한 번만 온다 — 같은 줄을 다시 골라도 (깃발 덕에) 빈 칸이 아니라 안내가 떠야 한다.
    fireEvent.click(screen.getByRole('button', { name: 'Re-enter' }));
    fireEvent.click(screen.getByRole('button', { name: /Seoul Station/ }));
    // 고른 바로 그 순간부터 안내 — 지도 칸·로딩이 한 번 스치지 않는다.
    expect(screen.queryByLabelText('Mini map preview')).not.toBeInTheDocument();
    expect(screen.getByText('Mini map unavailable')).toBeInTheDocument();
    await act(async () => {});
    expect(screen.getByText('Mini map unavailable')).toBeInTheDocument();
    // 링크 검색어와 예약에 실리는 한글 주소는 같은 값.
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(props.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ originalAddress: '서울특별시 용산구 한강대로 405' }));
  });

  it.each([
    ['no Korean original', { name: 'Gyeongbokgung', address: 'Jongno-gu', roadAddress: '161 Sajik-ro' }, '161 Sajik-ro'],
    ['no address at all', { name: 'Nameless Spot', address: '', roadAddress: '' }, 'Nameless Spot'],
  ])('never links to an empty search (%s)', async (_case, row, query) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [{ ...row, lat: 37.5, lng: 127 }] }))));
    render(<AddressAutocomplete {...props} />);
    await search(row.name);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(row.name) }));
    await act(async () => {});
    act(() => { w.navermap_authFailure!(); });
    expect(screen.getByRole('link', { name: 'View on Naver Map' })).toHaveAttribute('href', searchUrl(query));
  });

  it('in the concert van section the Yes button keeps its own word colour, not the one of its background', async () => {
    const sheet = document.head.appendChild(document.createElement('style'));
    sheet.textContent = readFileSync('src/styles/concert-van.css', 'utf8');
    render(<div className="concert-van"><div className="cv-hotel"><AddressAutocomplete {...props} /></div></div>);
    await search('Seoul');
    fireEvent.click(screen.getByRole('button', { name: /Seoul Station/ }));
    await act(async () => {});
    // jsdom drops !important and lets inline colours win, unlike a browser: count the word colours of this sheet that reach each button.
    const forced = (name: string) => [...sheet.sheet!.cssRules].filter((rule): rule is CSSStyleRule =>
      'selectorText' in rule && Boolean((rule as CSSStyleRule).style.color) && screen.getByRole('button', { name }).matches((rule as CSSStyleRule).selectorText)).length;
    expect(forced('Re-enter')).toBe(1);
    expect(forced('Yes')).toBe(0);
    sheet.remove();
  });
});

describe('결과를 누르면 바로 정하는 주소 칸 (무드)', () => {
  it('"맞음"을 따로 누르지 않아도 고른 주소가 정해진다', async () => {
    const onChange = vi.fn();
    render(<AddressAutocomplete {...props} onChange={onChange} pickAtOnce />);
    await search('Seoul');
    fireEvent.click(screen.getByRole('button', { name: /Seoul Station/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toMatchObject({ name: 'Seoul Station', originalAddress: '서울특별시 용산구 한강대로 405', lat: 37.55, lng: 126.97 });
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
  });
  it('검색어를 고치면 앞 결과를 곧바로 치워, 옛 결과가 정해지지 않는다', async () => {
    render(<AddressAutocomplete {...props} pickAtOnce />);
    await search('Seoul');
    expect(screen.getByRole('button', { name: /Seoul Station/ })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Seoul Forest' } });
    expect(screen.queryByRole('button', { name: /Seoul Station/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/No results/)).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(screen.getByRole('button', { name: /Seoul Station/ })).toBeInTheDocument();
  });
  it('다른 화면에서는 지금처럼 확인을 묻는다', async () => {
    const onChange = vi.fn();
    render(<AddressAutocomplete {...props} onChange={onChange} />);
    await search('Seoul');
    fireEvent.click(screen.getByRole('button', { name: /Seoul Station/ }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
