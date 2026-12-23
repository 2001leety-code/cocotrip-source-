// @vitest-environment jsdom
//
// 2026-11-19: what the traveller sees for the charter-first rule — arrival / departure charter card,
// the airport → lodging guide at dawn, and the always-visible WhatsApp night line.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ArrivalGuide } from '../../src/pages/PlanDetailPage/components/ArrivalGuide';
import { DepartureGuide } from '../../src/pages/PlanDetailPage/components/DepartureGuide';
import { AirportToLodgingGuide } from '../../src/pages/PlanDetailPage/components/AirportToLodgingGuide';
import { TransitArrow } from '../../src/pages/PlanDetailPage/components/TransitArrow';

void React;

let lang = 'en';
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: lang, t: { planDetail: { ui: {}, transit: {} } }, changeLanguage: () => {} }),
}));
vi.mock('@/lib/analytics', () => ({ trackAdClick: () => {} }));

const charter = { key: 'cocotrip_charter', reason_en: 'Late-night arrival — book a charter', dawn: true, cta_link: '/charter' };
const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('charter card on failed routes', () => {
  it('arrival: a charter pick on a failed route still shows the charter card', () => {
    wrap(<ArrivalGuide guide={{ airport: 'ICN', route_to_hotel: { _failed: true, method: 'unknown', recommended_option: charter } as never }} />);
    expect(screen.getByText('CocoTrip Private Charter')).toBeTruthy();
    expect(screen.getByText(/Late-night arrival — book a charter/)).toBeTruthy();
  });
  it('arrival: a non-charter pick on a failed route stays hidden (no "undefined min")', () => {
    wrap(<ArrivalGuide guide={{ airport: 'ICN', route_to_hotel: { _failed: true, method: 'unknown', recommended_option: { key: 'taxi' } } as never }} />);
    expect(screen.queryByText('CocoTrip Private Charter')).toBeNull();
  });
  it('departure: dawn charter pick → charter card, airport bus card hidden', () => {
    const plan = { input: { hotel_address: '명동 호텔' } } as never;
    wrap(<DepartureGuide guide={{ airport: 'ICN', route_to_airport: { _failed: true, recommended_option: charter } } as never} plan={plan} />);
    expect(screen.getByText('CocoTrip Private Charter')).toBeTruthy();
    expect(screen.queryByText(/Airport Bus \(Direct\)/)).toBeNull();
  });
  it('departure: no charter pick → bus card as before', () => {
    const plan = { input: { hotel_address: '명동 호텔' } } as never;
    wrap(<DepartureGuide guide={{ airport: 'ICN', route_to_airport: { _failed: true } } as never} plan={plan} />);
    expect(screen.queryByText('CocoTrip Private Charter')).toBeNull();
    expect(screen.getByText(/Airport Bus \(Direct\)/)).toBeTruthy();
  });
});

describe('airport → lodging guide', () => {
  const base = { arrival_airport: 'ICN', hotel_address: 'Myeongdong', pax: 2, luggage: { large: 1, small: 1 } };
  it('23:50 landing → dawn banner, trains/buses marked not running', () => {
    lang = 'en';
    wrap(<AirportToLodgingGuide plan={{ input: { ...base, arrival_time: '23:50' } } as never} />);
    expect(screen.getByText(/Late-night arrival/)).toBeTruthy();
    expect(screen.getAllByText('Not running by the time you clear immigration.')).toHaveLength(2);
  });
  it('14:00 landing, 2 people → no dawn banner, AREX note as before', () => {
    lang = 'en';
    wrap(<AirportToLodgingGuide plan={{ input: { ...base, arrival_time: '14:00' } } as never} />);
    expect(screen.queryByText(/Late-night arrival/)).toBeNull();
    expect(screen.getByText(/Best value for light luggage/)).toBeTruthy();
  });
  it('4 people by day → heavy banner (taxi seats 4)', () => {
    lang = 'en';
    wrap(<AirportToLodgingGuide plan={{ input: { ...base, pax: 4, arrival_time: '14:00' } } as never} />);
    expect(screen.getByText(/Korean taxis seat 4/)).toBeTruthy();
    expect(screen.getByText(/7–9 seat Staria\)\. Korean taxis/)).toBeTruthy();
  });
  it('dawn at any airport (Daegu too) → charter banner', () => {
    lang = 'en';
    wrap(<AirportToLodgingGuide plan={{ input: { ...base, arrival_airport: 'TAE', arrival_time: '23:50' } } as never} />);
    expect(screen.getByText(/waits for you/)).toBeTruthy();
  });
  it('the fare belongs to the arrival airport; Incheon-only trains, buses and taxis stay at Incheon (2026-12-23)', () => {
    const show = (arrival_airport: string) => {
      const view = wrap(<AirportToLodgingGuide plan={{ input: { ...base, arrival_airport, arrival_time: '14:00' } } as never} />);
      const text = view.container.textContent || '';
      view.unmount();
      return text;
    };
    for (const l of ['en', 'ja', 'zh']) {
      lang = l;
      for (const icn of ['ICN', 'ICN_T1', 'ICN_T2']) { expect(show(icn)).toContain('₩131,000'); expect(show(icn)).toContain('₩11,000'); }
      for (const [code, fare] of [['GMP', '₩107,000'], ['PUS', '₩77,000'], ['CJU', '₩72,800']]) {
        expect(show(code), code).toContain(fare);
        expect(show(code), code).not.toMatch(/₩131,000|₩11,000|₩17,000|₩60,000|AREX/);
      }
      expect(show('TAE')).not.toContain('₩');
      expect(show('TAE')).toMatch(/CocoTrip/);
    }
    lang = 'en';
  });
  it('a night landing shows the night fare (+20%), a day landing says what night costs', () => {
    const show = (arrival_airport: string, arrival_time: string) => {
      const view = wrap(<AirportToLodgingGuide plan={{ input: { ...base, arrival_airport, arrival_time } } as never} />);
      const text = view.container.textContent || '';
      view.unmount();
      return text;
    };
    lang = 'en';
    for (const at of ['18:00', '23:50', '05:59']) { expect(show('ICN', at), at).toContain('₩157,200'); expect(show('ICN', at)).toContain('Night surcharge 20% included'); }
    expect(show('GMP', '21:00')).toContain('₩128,400');
    // Whatever way the arrival time was saved, the same landing gives the same fare and the same dawn banner.
    for (const input of [{ arrival_time: '23:50' }, { arrivalTime: '23:50' }, { arrivalTime: '11:50 PM' }, { arrival_time: '2027-01-21T23:50:00' }, { arrival_time: '', arrivalTime: '23:50' }]) {
      const view = wrap(<AirportToLodgingGuide plan={{ input: { ...base, ...input } } as never} />);
      expect(view.container.textContent, JSON.stringify(input)).toContain('₩157,200');
      expect(view.container.textContent).toMatch(/Late-night arrival/);
      view.unmount();
    }
    expect(show('ICN', '5:30')).toContain('₩157,200');
    // 8명부터는 그 인원이 타는 차의 값과 이름(차터 화면과 같다), 16명부터는 개별 견적.
    const group = (pax: number) => { const view = wrap(<AirportToLodgingGuide plan={{ input: { ...base, pax, arrival_time: '23:50' } } as never} />); const text = view.container.textContent || ''; view.unmount(); return text; };
    expect(group(7)).toContain('₩157,200');
    expect(group(10)).toContain('₩314,400');
    expect(group(10)).toContain('Sprinter, up to 15 travelers');
    expect(group(10)).not.toContain('Staria');
    expect(group(16)).not.toMatch(/₩(131|157|262|314),/);
    expect(group(16)).toContain('larger vehicles, quoted individually');
    // 짐 8개 = 권하는 차 한 대와 그 차의 값이 같은 말을 한다.
    const bags = (large: number) => { const view = wrap(<AirportToLodgingGuide plan={{ input: { ...base, luggage: { large }, arrival_time: '10:00' } } as never} />); const text = view.container.textContent || ''; view.unmount(); return text; };
    expect(bags(7)).toContain('₩131,000');
    expect(bags(8)).toContain('1 vehicle recommended (Sprinter, up to 15 travelers)');
    expect(bags(8)).toContain('₩262,000');
    expect(bags(14)).toContain('2 vehicles recommended (larger vehicles, quoted individually)');
    expect(bags(14)).not.toMatch(/₩(131|262),/);
    for (const at of ['06:00', '14:00', '17:59']) { expect(show('ICN', at), at).toContain('₩131,000'); expect(show('ICN', at)).toContain('Night surcharge +20% (18:00–05:59)'); }
  });
  it('Korean at dawn → dawn line', () => {
    lang = 'ko';
    wrap(<AirportToLodgingGuide plan={{ input: { ...base, arrival_time: '23:50' } } as never} />);
    expect(screen.getByText(/7~9인승 코코트립 차량/)).toBeTruthy();
    wrap(<AirportToLodgingGuide plan={{ input: { ...base, pax: 10, arrival_time: '23:50' } } as never} />);
    expect(screen.getByText(/기사가 기다리는 스프린터\(최대 15명\)를 추천해요/)).toBeTruthy();
    lang = 'en';
  });
});

describe('WhatsApp night line', () => {
  it('TransitArrow shows night_contact as a visible link', () => {
    render(<TransitArrow transit={{ method: 'taxi', est_min: 20, night_contact: { text: 'Message CocoTrip on WhatsApp', url: 'https://wa.me/821087140611' } } as never} />);
    const a = screen.getByText('Message CocoTrip on WhatsApp').closest('a');
    expect(a?.getAttribute('href')).toBe('https://wa.me/821087140611');
  });
});
