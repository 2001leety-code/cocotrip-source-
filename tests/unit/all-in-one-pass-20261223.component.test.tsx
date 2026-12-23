/** @vitest-environment jsdom
 *
 * 올인원 패스 (운영자 2026-12-23): 짜여진 코스 = 찻값 + 가이드 6일 + 입장료 한 사람 20달러, 가이드가 한 자리,
 * 9인승은 손님 6명과 큰 캐리어 6개까지. 자유 코스는 여러 날 차터로 보낸다. 호텔은 언제나 별도.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

void React;
let language = 'en';
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language, t: {}, changeLanguage: vi.fn() }) }));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));

import AllInOnePassPage from '@/pages/AllInOnePassPage';
import { passCopy } from '@/pages/allInOnePassCopy';
import { AllInOnePassCard } from '@/components/tours/AllInOnePassCard';
import { FREE_HOTEL_CITIES, PASS_DAYS, PASS_MAX_GUESTS, PASS_NIGHTS, PASS_PRICING, passQuote } from '@/data/allInOnePass';
import { savePassGroup } from '@/lib/passGroup';
import { calcMultiDayCharterKrw } from '@/lib/multidayQuote';
import { CHARTER_USD_FIX_RATE } from '@/data/charterPricing';

const show = (path = '/tours/all-in-one-pass') =>
  render(<MemoryRouter initialEntries={[path]}><AllInOnePassPage /></MemoryRouter>);

beforeEach(() => { language = 'en'; savePassGroup({ guests: 6, bags: 6 }); vi.stubEnv('VITE_FEATURE_DISCOUNT_V2', 'true'); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('값', () => {
  it('6명 9인승 = 찻값 2,294 + 가이드 1,333 + 입장권 120 = 3,747달러', () => {
    expect(passQuote(6, 6)).toEqual({ vehicle: 'staria_9', carUsd: 2294, guideUsd: 1333, ticketsUsd: 120, totalUsd: 3747, perGuestUsd: 625 });
  });

  it('찻값은 여러 날 차터 계산식 그대로다', () => {
    const krw = calcMultiDayCharterKrw({ vehicle: 'sprinter', km: PASS_PRICING.routeKm, durationDays: 6 }, { discountV2: true })!;
    expect(passQuote(7, 0).carUsd).toBe(Math.round(krw / CHARTER_USD_FIX_RATE));
  });

  it('7명부터, 또는 큰 캐리어 7개부터 스프린터', () => {
    expect(passQuote(6, 6).vehicle).toBe('staria_9');
    expect(passQuote(7, 0).vehicle).toBe('sprinter');
    expect(passQuote(1, 7).vehicle).toBe('sprinter');
    expect(PASS_MAX_GUESTS).toBe(14);
  });

  it('일정에 표시된 입장권을 다 더하면 한 사람에게 받는 20달러와 같다', () => {
    const won = PASS_DAYS.flatMap((d) => d.stops).reduce((sum, s) => sum + (s.ticketKrw || 0), 0);
    expect(won).toBe(PASS_PRICING.ticketsUsdPerGuest * CHARTER_USD_FIX_RATE);
  });
});

describe('일정', () => {
  it('6일 5박이고 들르는 곳 사이에 옮겨 갈 시간이 10분 넘게 있다', () => {
    expect(PASS_DAYS).toHaveLength(6);
    expect(PASS_NIGHTS.reduce((sum, n) => sum + n.nights, 0)).toBe(PASS_DAYS.filter((d) => d.stay).length);
    const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    for (const day of PASS_DAYS) {
      day.stops.forEach((s, i) => {
        const next = day.stops[i + 1];
        if (next) expect(min(s.time) + (s.stay || 0), s.name.ko).toBeLessThanOrEqual(min(next.time) - (s.stay ? 10 : 60));
      });
    }
    const [market, dropOff] = PASS_DAYS[5].stops.slice(-2);
    expect(min(dropOff.time) - min(market.time) - market.stay!, '김해공항까지 40분').toBeGreaterThanOrEqual(40);
  });
});

describe('화면', () => {
  it.each(['en', 'ko', 'ja', 'zh'] as const)('%s: 제목 옆에 호텔 별도가 보인다', (lang) => {
    language = lang;
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(`${passCopy[lang].title} ${passCopy[lang].hotelBadge}`);
    expect(screen.getAllByTestId('pass-day')).toHaveLength(6);
  });

  it('인원을 늘리면 값과 차가 바뀌고 문의 글에도 그 값이 들어간다', () => {
    show();
    expect(screen.getByTestId('pass-total').textContent).toBe('$3,747');
    fireEvent.click(screen.getByRole('button', { name: 'Guests: More' }));
    expect(screen.getByTestId('pass-vehicle').textContent).toBe('Sprinter van');
    const total = passQuote(7, 6).totalUsd.toLocaleString('en-US');
    expect(screen.getByTestId('pass-total').textContent).toBe(`$${total}`);
    const text = new URL(screen.getByTestId('pass-ask').getAttribute('href')!).searchParams.get('text')!;
    expect(text).toContain('Guests: 7');
    expect(text).toContain(`US$${total}`);
  });

  it('코스를 바꿨다 돌아와도 넣은 인원과 캐리어, 그 값이 남는다', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Guests: More' }));
    fireEvent.click(screen.getByRole('button', { name: /^Large suitcases.*: More$/ }));
    const total = screen.getByTestId('pass-total').textContent;
    expect(total).not.toBe('$3,747');
    fireEvent.click(screen.getByRole('radio', { name: /Your own course/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Our planned course/ }));
    expect(screen.getByTestId('pass-guests').textContent).toBe('7');
    expect(screen.getByTestId('pass-suitcases').textContent).toBe('7');
    expect(screen.getByTestId('pass-total').textContent).toBe(total);
  });

  const Charter = () => {
    const go = useNavigate();
    return <button type="button" onClick={() => go(-1)}>back</button>;
  };
  const goToCharterAndBack = () => {
    render(
      <MemoryRouter initialEntries={['/tours/all-in-one-pass']}>
        <Routes>
          <Route path="/tours/all-in-one-pass" element={<AllInOnePassPage />} />
          <Route path="/charter" element={<Charter />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Large suitcases.*: More$/ }));
    expect(screen.getByTestId('pass-vehicle').textContent).toBe('Sprinter van');
    fireEvent.click(screen.getByRole('radio', { name: /Your own course/ }));
    fireEvent.click(screen.getByTestId('pass-build'));
    expect(screen.queryByTestId('all-in-one-pass')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    fireEvent.click(screen.getByRole('radio', { name: /Our planned course/ }));
    const total = passQuote(6, 7).totalUsd.toLocaleString('en-US');
    expect(screen.getByTestId('pass-suitcases').textContent).toBe('7');
    expect(screen.getByTestId('pass-vehicle').textContent).toBe('Sprinter van');
    expect(screen.getByTestId('pass-total').textContent).toBe(`$${total}`);
    expect(new URL(screen.getByTestId('pass-ask').getAttribute('href')!).searchParams.get('text')).toContain(`US$${total}`);
  };

  it('차터 화면에 다녀와도 6명, 캐리어 7개와 스프린터 값, 문의 글이 남는다', goToCharterAndBack);

  it('저장이 막힌 브라우저에서도 남는다', () => {
    const blocked = () => { throw new Error('blocked'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    goToCharterAndBack();
  });

  it.each(['{', '{"guests":99,"bags":6}', '{"guests":6,"bags":-1}', '{"guests":"7","bags":6}', '{"guests":2.5,"bags":6}'])('저장된 값이 이상하면(%s) 쓰지 않는다', (raw) => {
    sessionStorage.setItem('cocotrip_pass_group', raw);
    show();
    expect(screen.getByTestId('pass-total').textContent).toBe('$3,747');
  });

  it('자유 코스를 고르면 값 대신 여러 날 차터로 이어진다', () => {
    show();
    fireEvent.click(screen.getByRole('radio', { name: /Your own course/ }));
    expect(screen.queryByTestId('pass-price')).toBeNull();
    expect(screen.getByTestId('pass-build').getAttribute('href')).toBe('/charter?service=multi_day');
  });

  it.each(['en', 'ko', 'ja', 'zh'] as const)('%s: 자유 코스에는 짜여진 코스의 도시 순서와 밤 수가 안 나온다', (lang) => {
    language = lang;
    const { container } = show('/tours/all-in-one-pass?course=free');
    const text = container.textContent!;
    const c = passCopy[lang];
    expect(text).toContain(c.freeLead);
    for (const words of [c.lead, c.route, c.extraNight, c.hotelBody, ...[1, 2].map((n) => c.nights.replace('{n}', String(n)))]) expect(text).not.toContain(words);
    expect(container.querySelectorAll('.pass-hotels li')).toHaveLength(FREE_HOTEL_CITIES.length);
  });

  it.each(['en', 'ko', 'ja', 'zh'] as const)('%s: 투어 목록의 카드가 입장권이 들어 있는 코스를 밝힌다', (lang) => {
    render(<MemoryRouter><AllInOnePassCard language={lang} /></MemoryRouter>);
    expect(screen.getByTestId('all-in-one-pass-entry').textContent).toContain(passCopy[lang].cardLine);
  });

  it('제휴 번호가 없으면 호텔 링크를 걸지 않고, 있으면 다섯 도시에 광고 표시와 함께 건다', () => {
    const first = show();
    expect(first.container.querySelector('a[href*="trip.com"]')).toBeNull();
    first.unmount();
    vi.stubEnv('VITE_TRIPCOM_AFFILIATE_ID', '1234567');
    vi.stubEnv('VITE_TRIPCOM_SID', '7654321');
    const links = Array.from(show().container.querySelectorAll<HTMLAnchorElement>('a[href*="trip.com"]'));
    expect(links.map((a) => new URL(a.href).searchParams.get('city'))).toEqual(['274', '61294', '61380', '3675', '253']);
    for (const a of links) expect(a.rel).toContain('sponsored');
    expect(screen.getByText(passCopy.en.ad)).toBeTruthy();
  });

  it('네 나라 말의 목록 길이가 같고 빈 말이 없다', () => {
    for (const copy of Object.values(passCopy)) {
      for (const [key, value] of Object.entries(copy)) {
        const english = passCopy.en[key as keyof typeof passCopy.en];
        if (Array.isArray(value)) expect(value, key).toHaveLength(english.length);
        expect(value.length, key).toBeGreaterThan(0);
      }
    }
  });
});
