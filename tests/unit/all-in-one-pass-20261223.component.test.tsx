/** @vitest-environment jsdom
 *
 * 올인원 패스 (운영자 2026-12-23, 값 2026-12-24): 짜여진 코스 = 이 코스의 찻값 + 가이드 6일 + 입장료 한 사람 20달러, 가이드가 한 자리,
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
import { FREE_HOTEL_CITIES, PASS_DAYS, PASS_MAX_BAGS, PASS_MAX_GUESTS, PASS_NIGHTS, PASS_PRICING, passQuote } from '@/data/allInOnePass';
import { savePassGroup } from '@/lib/passGroup';
import spec from '@/data/pricing_spec.json';
import apiSpec from '../../api/_pricing_spec.json';
import { PLACE_FACTS } from '../../api/_shared/place-facts.js';
import { loadSupportManual } from '../../api/_shared/support-manual.js';
import { CHARTER_USD_FIX_RATE } from '@/data/charterPricing';

const show = (path = '/tours/all-in-one-pass') =>
  render(<MemoryRouter initialEntries={[path]}><AllInOnePassPage /></MemoryRouter>);

beforeEach(() => { language = 'en'; savePassGroup({ guests: 6, bags: 6 }); vi.stubEnv('VITE_FEATURE_DISCOUNT_V2', 'true'); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('값', () => {
  it('6명 9인승 = 찻값 3,287 + 가이드 1,333 + 입장권 120 = 4,740달러, 한 사람 790달러', () => {
    expect(passQuote(6, 6)).toEqual({ vehicle: 'staria_9', carUsd: 3287, guideUsd: 1333, ticketsUsd: 120, totalUsd: 4740, perGuestUsd: 790 });
  });

  it('8명 쏠라티 리무진 = 찻값 6,499 + 가이드 1,333 + 입장권 160 = 7,992달러, 한 사람 999달러', () => {
    expect(passQuote(8, 8)).toEqual({ vehicle: 'solati', carUsd: 6499, guideUsd: 1333, ticketsUsd: 160, totalUsd: 7992, perGuestUsd: 999 });
  });

  it('8명을 고르면 화면에 7,992와 999가 그대로 보이고 문의 글에도 7,992가 들어간다', () => {
    savePassGroup({ guests: 8, bags: 8 });
    show();
    expect(screen.getByTestId('pass-total').textContent).toBe('$7,992');
    expect(screen.getByTestId('pass-price').textContent).toContain('about $999 per guest');
    expect(new URL(screen.getByTestId('pass-ask').getAttribute('href')!).searchParams.get('text')).toContain('US$7,992');
  });

  it('찻값은 가격표 한 곳에만 있고, 안내문이 말하는 값은 계산한 값과 같다', () => {
    const pass = spec.all_in_one_pass;
    expect(apiSpec.all_in_one_pass).toEqual(pass);
    expect(passQuote(8, 0).carUsd).toBe(pass.vehicle_usd.solati);
    const q = passQuote(pass.example_guests, PASS_PRICING.vanSuitcases);
    expect([pass.example_total_usd, pass.example_per_guest_usd]).toEqual([q.totalUsd, q.perGuestUsd]);
    const manual = loadSupportManual().find((item) => item.id === 'PASS-1')!;
    for (const lang of ['en', 'ko', 'ja', 'zh'] as const) {
      for (const usd of ['US$4,740', 'US$790']) expect(manual[lang], lang).toContain(usd);
      // 큰 캐리어가 6개를 넘으면 쏠라티 값이라, 안내문도 그 조건을 말한다.
      expect(manual[lang], lang).toMatch(new RegExp(`${PASS_PRICING.vanSuitcases}( large|개까지|個まで|个大行李箱)`));
    }
  });

  it('할인 설정이 바뀌어도 이 코스 값은 그대로다', () => {
    vi.stubEnv('VITE_FEATURE_DISCOUNT_V2', 'false');
    expect(passQuote(6, 6).totalUsd).toBe(4740);
  });

  it('7명부터, 또는 큰 캐리어 7개부터 쏠라티 리무진. 11석에서 기사와 가이드를 빼면 손님 9명까지', () => {
    expect(passQuote(6, 6).vehicle).toBe('staria_9');
    expect(passQuote(7, 0).vehicle).toBe('solati');
    expect(passQuote(1, 7).vehicle).toBe('solati');
    expect([PASS_MAX_GUESTS, PASS_MAX_BAGS]).toEqual([11 - 1 - PASS_PRICING.guideSeats, 8]);
  });

  it('일정에 표시된 입장권을 다 더하면 한 사람에게 받는 20달러와 같다', () => {
    const won = PASS_DAYS.flatMap((d) => d.stops).reduce((sum, s) => sum + (s.ticketKrw || 0), 0);
    expect(won).toBe(PASS_PRICING.ticketsUsdPerGuest * CHARTER_USD_FIX_RATE);
    // 돈을 내는 여섯 곳은 모두 입장료 한 목록에 확인한 날과 함께 있다.
    expect(PASS_DAYS.flatMap((d) => d.stops).filter((s) => s.ticketKrw !== undefined).map((s) => s.ticketKrw)).toEqual([3000, 4000, 11000, 3000, 3000, 3000]);
    for (const place of ['경복궁', '만천하스카이워크', '고수동굴', '경기전', '대릉원·천마총', '동궁과 월지 (안압지)', '전동성당', '전주한옥마을', '첨성대', '해동용궁사', '국제시장', '서울숲', '불국사', '감천문화마을'] as const) {
      expect(PLACE_FACTS[place].checkedOn, place).toBeTruthy();
    }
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

  it.each(['en', 'ko', 'ja', 'zh'] as const)('%s: 2명을 골라도 790달러가 6명일 때의 한 사람 값임을 밝힌다', (lang) => {
    language = lang;
    savePassGroup({ guests: 2, bags: 2 });
    show();
    const c = passCopy[lang];
    expect(screen.getByTestId('pass-example').textContent).toBe(c.exampleNote.replace('{n}', '790').replace('{g}', '6'));
    expect(screen.getByTestId('pass-total').textContent).toBe('$4,660');
    expect(screen.getByTestId('pass-price').textContent).toContain(c.perGuest.replace('{n}', '2,330'));
  });

  it.each(['en', 'ko', 'ja', 'zh'] as const)('%s: 큰 차는 화면과 안내문 어디서나 쏠라티 리무진이고, 9명이나 큰 캐리어 8개를 넘으면 견적으로 보낸다', (lang) => {
    language = lang;
    savePassGroup({ guests: PASS_MAX_GUESTS, bags: PASS_MAX_BAGS });
    show();
    const c = passCopy[lang];
    const page = screen.getByTestId('all-in-one-pass').textContent!;
    const manual = loadSupportManual().find((item) => item.id === 'PASS-1')![lang];
    expect(screen.getByTestId('pass-vehicle').textContent).toBe(c.solati);
    for (const text of [page, manual]) {
      expect(text).toContain(c.solati);
      expect(text).not.toMatch(/sprinter|스프린터|スプリンター/i);
    }
    for (const label of [c.guests, c.suitcases]) expect((screen.getByRole('button', { name: `${label}: ${c.more}` }) as HTMLButtonElement).disabled).toBe(true);
    expect(page).toContain(c.biggerNote.replace('{guests}', '9').replace('{bags}', '8'));
    expect(new URL(screen.getByTestId('pass-bigger').getAttribute('href')!).searchParams.get('text')).toBe(c.waBigger);
  });

  it('인원을 늘리면 값과 차가 바뀌고 문의 글에도 그 값이 들어간다', () => {
    show();
    expect(screen.getByTestId('pass-total').textContent).toBe('$4,740');
    fireEvent.click(screen.getByRole('button', { name: 'Guests: More' }));
    expect(screen.getByTestId('pass-vehicle').textContent).toBe('Solati limousine');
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
    expect(total).not.toBe('$4,740');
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
    expect(screen.getByTestId('pass-vehicle').textContent).toBe('Solati limousine');
    fireEvent.click(screen.getByRole('radio', { name: /Your own course/ }));
    fireEvent.click(screen.getByTestId('pass-build'));
    expect(screen.queryByTestId('all-in-one-pass')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    fireEvent.click(screen.getByRole('radio', { name: /Our planned course/ }));
    const total = passQuote(6, 7).totalUsd.toLocaleString('en-US');
    expect(screen.getByTestId('pass-suitcases').textContent).toBe('7');
    expect(screen.getByTestId('pass-vehicle').textContent).toBe('Solati limousine');
    expect(screen.getByTestId('pass-total').textContent).toBe(`$${total}`);
    expect(new URL(screen.getByTestId('pass-ask').getAttribute('href')!).searchParams.get('text')).toContain(`US$${total}`);
  };

  it('차터 화면에 다녀와도 6명, 캐리어 7개와 쏠라티 리무진 값, 문의 글이 남는다', goToCharterAndBack);

  it('저장이 막힌 브라우저에서도 남는다', () => {
    const blocked = () => { throw new Error('blocked'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    goToCharterAndBack();
  });

  it.each(['{', '{"guests":10,"bags":6}', '{"guests":6,"bags":9}', '{"guests":6,"bags":-1}', '{"guests":"7","bags":6}', '{"guests":2.5,"bags":6}'])('저장된 값이 이상하면(%s) 쓰지 않는다', (raw) => {
    sessionStorage.setItem('cocotrip_pass_group', raw);
    show();
    expect(screen.getByTestId('pass-total').textContent).toBe('$4,740');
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
