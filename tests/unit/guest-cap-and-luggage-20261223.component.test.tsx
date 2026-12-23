// @vitest-environment jsdom
/**
 * Operator 2026-12-23: guests without the driver — Staria 7-seat 6, Staria 9-seat 7, from 8 the Sprinter.
 * Luggage: the Staria 9-seat takes six 28-inch suitcases, from seven we recommend the Sprinter (advice only).
 * New orders are refused over the cap; stored bookings of 8 or 9 guests are never judged by it.
 */
import React from 'react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GUEST_CAP, OVER_CAPACITY_CODE, exceededGuestCap, overCapacityText } from '../../src/lib/passengerCap.js';
import { groupCarLine, luggageAdvice, nameCarForParty } from '../../src/lib/luggageAdvice.js';
import { recommendVehicle, vehiclePassengerCap } from '../../src/components/charter/vehicleInfo';
import { PASSENGER_CAP } from '../../api/_shared/quick-book-form.js';
import { selectVehicle } from '../../api/_ai_core/vehicleAndPrice.js';
import { pickRecommendedTransport } from '../../api/_ai_core/agents/RouteAgent.js';
import { loadSupportManual } from '../../api/_shared/support-manual.js';
import spec from '../../src/data/pricing_spec.json';

void React;
const lang = vi.hoisted(() => ({ value: 'en' }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: lang.value, t: { planner: {} } }) }));
vi.mock('../../src/components/booking/PayConsentNote', () => ({ PayConsentNote: () => null }));
vi.mock('../../src/components/PayPalBookingButton', () => ({
  PayPalBookingButton: (props: { passengers: number }) => <div data-testid="pay">{props.passengers}</div>,
}));
import { InlineBookingCard } from '../../src/pages/PlanDetailPage/components/ads/InlineBookingCard';

afterEach(cleanup);
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('guests per vehicle: one rule everywhere', () => {
  it('charter screen, admin bot and AI planner use the same numbers', () => {
    expect(GUEST_CAP).toEqual({ staria: 6, staria_9: 7, sprinter: 15 });
    expect(PASSENGER_CAP).toBe(GUEST_CAP);
    for (const v of ['staria', 'staria_9', 'sprinter'] as const) expect(vehiclePassengerCap(v)).toBe(GUEST_CAP[v]);
    expect([7, 8, 9, 15, 16].map(recommendVehicle)).toEqual(['staria_9', 'sprinter', 'sprinter', 'sprinter', 'bus']);
    expect([7, 8, 9, 15, 16].map((n) => selectVehicle(n, 'auto'))).toEqual(['staria_8', 'sprinter', 'sprinter', 'sprinter', 'large_bus']);
    expect(selectVehicle(8, 'staria')).toBe('sprinter');
    expect(selectVehicle(4, 'sprinter')).toBe('sprinter');
  });
  it('the price book describes guests, and its prices did not move', () => {
    expect(spec.vehicles.staria.description_en).toContain('up to 6 guests');
    expect(spec.vehicles.staria_9.description_en).toContain('up to 7 guests');
    expect(spec.vehicles.sprinter.description_en).toContain('8-15');
    expect(spec.vehicles.staria.max_pax).toBe(7);
    expect(spec.vehicles.staria_9.max_pax).toBe(9);
  });
});

describe('order APIs refuse a new order over the cap', () => {
  const over = (productType: string, vehicle: string | undefined, passengers: unknown) => exceededGuestCap({ productType, vehicle, passengers });
  it('judges by the vehicle; a package without a vehicle is a Staria package', () => {
    expect(over('airport_seoul_central', 'staria', 6)).toBeNull();
    expect(over('airport_seoul_central', 'staria', 7)).toBe(6);
    expect(over('airport_seoul_central', 'staria_9', 7)).toBeNull();
    expect(over('airport_seoul_central', 'staria_9', 8)).toBe(7);
    expect(over('charter_multiday', 'sprinter', 15)).toBeNull();
    expect(over('charter_multiday', 'sprinter', 16)).toBe(15);
    expect(over('charter-seoul-city', undefined, 8)).toBe(7);
    expect(over('charter_seoul_city', undefined, '9')).toBe(7);
    expect(over('tour_seoul_night', undefined, 7)).toBeNull();
  });
  it('leaves digital goods, estimates without a vehicle and unknown vehicles to their own checks', () => {
    expect(over('ai_planner_full', undefined, 12)).toBeNull();
    expect(over('charter_custom_estimate', undefined, 12)).toBeNull();
    expect(over('charter_custom_estimate', 'staria_9', 9)).toBe(7);
    expect(over('airport_seoul_central', 'constructor', 12)).toBeNull();
    expect(over('airport_seoul_central', 'staria_9', undefined)).toBeNull();
  });
  it('only the two order-creating endpoints call it — capture, change, cancel and manual payment never do', () => {
    const files = (dir: string): string[] => readdirSync(join(process.cwd(), dir)).flatMap((name) => {
      const path = `${dir}/${name}`;
      return statSync(join(process.cwd(), path)).isDirectory() ? files(path) : /\.js$/.test(name) ? [path] : [];
    });
    expect(files('api').filter((path) => read(path).includes('exceededGuestCap')).sort()).toEqual(['api/createCartOrder.js', 'api/createPaypalOrder.js']);
    const single = read('api/createPaypalOrder.js');
    expect(single.indexOf('exceededGuestCap({')).toBeGreaterThan(0);
    expect(single.indexOf('exceededGuestCap({')).toBeLessThan(single.indexOf('/v2/checkout/orders`'));
  });
  it('tells the guest in their language that nothing was charged', () => {
    expect(OVER_CAPACITY_CODE).toBe('PASSENGERS_OVER_CAPACITY');
    expect(new Set(LANGS.map(overCapacityText)).size).toBe(4);
    expect(overCapacityText('en')).toContain('You have not been charged');
    expect(overCapacityText('constructor')).toBe(overCapacityText('en'));
  });
});

describe('plan page booking card sells Staria packages', () => {
  const card = (pax: number) => render(
    <MemoryRouter><InlineBookingCard title="t" subtitle="s" icon={null} options={[{ productType: 'airport_seoul_central', label: 'Seoul', priceKRW: 124800 }]}
      defaultDate="2027-02-01" defaultPax={pax} userEmail="guest@example.invalid" /></MemoryRouter>);
  it('7 guests can pay here', async () => {
    card(7);
    fireEvent.click(screen.getByText('Seoul'));
    fireEvent.click(screen.getByText('Proceed to Payment'));
    expect((await screen.findByTestId('pay')).textContent).toBe('7');
    expect(screen.queryByTestId('inline-sprinter-note')).toBeNull();
  });
  it('8 guests are sent to the charter page with their number, and cannot pay the Staria price', () => {
    const view = card(8);
    expect(view.container.textContent).not.toContain('₩'); // 고르기 전에도 스타리아 1대 값을 보이지 않는다
    expect(screen.getByTestId('inline-sprinter-note')).toBeTruthy();
    fireEvent.click(screen.getByText('Seoul'));
    expect(screen.queryByText('Proceed to Payment')).toBeNull();
    expect(screen.getByText('See the Sprinter price').getAttribute('href')).toBe('/charter?pax=8');
  });
  it('going from 7 to 8 with the payment open closes it', async () => {
    card(7);
    fireEvent.click(screen.getByText('Seoul'));
    fireEvent.click(screen.getByText('Proceed to Payment'));
    await screen.findByTestId('pay');
    fireEvent.change(screen.getByDisplayValue('7 pax'), { target: { value: '8' } });
    expect(screen.queryByTestId('pay')).toBeNull();
  });
});

describe('luggage advice', () => {
  it('six fit, seven get the Sprinter suggestion, in four languages', () => {
    for (const l of LANGS) {
      expect(luggageAdvice({ lang: l, total: 6, vehicle: 'staria_9' })).toBe(luggageAdvice({ lang: l, total: 0, vehicle: 'staria' }));
      expect(luggageAdvice({ lang: l, total: 7, vehicle: 'staria_9' })).toMatch(/스프린터|Sprinter|スプリンター/);
      expect(luggageAdvice({ lang: l, total: 7, vehicle: 'staria_9' })).not.toBe(luggageAdvice({ lang: l, total: 7, vehicle: 'sprinter' }));
    }
    expect(luggageAdvice({ lang: 'en', total: 7, vehicle: 'staria' })).toContain('do not change by themselves');
  });
  it('states no number that was not decided (Sprinter, 7-seat)', () => {
    for (const l of LANGS) {
      const numbers = luggageAdvice({ lang: l, total: 11, vehicle: 'sprinter' }).match(/\d+/g);
      expect(numbers).toEqual(['11']);
    }
  });
  it('plan texts name the car a large party needs', () => {
    const at = (paxCount: number) => pickRecommendedTransport({ leaveHHMM: '14:00', paxCount, luggage: {} });
    expect(at(5).reason_en).toContain('7–9 seat Staria');
    for (const key of ['reason_ko', 'reason_en', 'reason_ja', 'reason_zh'] as const) expect(at(8)[key]).not.toMatch(/7[~–〜]9/);
    expect(at(8).reason_en).toContain('(Sprinter)');
    expect(groupCarLine({ lang: 'en', bags: 7, pax: 4 })).toContain('(Sprinter)');
    expect(groupCarLine({ lang: 'ja', bags: 3, pax: 4 })).toContain('スタリア');
    expect(nameCarForParty('CocoTrip包车（7–9座Staria）', { pax: 20 })).toBe('CocoTrip包车（大巴）');
  });
});

describe('one Sprinter number and the 4-hour minimum (owner 2026-12-23, second answer)', () => {
  it('tour labels say the same 15 guests as the cap the server checks', () => {
    for (const l of LANGS) {
      const locale = JSON.parse(readFileSync(`src/i18n/locales/${l}.json`, 'utf8'));
      const label = JSON.stringify(locale).match(/"sprinter":"([^"]*\d+[^"]*)"/)?.[1] || '';
      expect(label, l).toContain(String(GUEST_CAP.sprinter));
    }
    for (const file of ['src/components/tours/TourCard.tsx', 'src/pages/TourDetailPage.tsx']) expect(readFileSync(file, 'utf8')).toContain('GUEST_CAP.sprinter');
  });
  it('airport waiting names both vehicles from the price book; the minimum is 4 hours in every language', () => {
    const manual = loadSupportManual();
    const wait = manual.find((item) => item.id === 'AIR-3');
    const minimum = manual.find((item) => item.id === 'CHAR-9');
    for (const l of LANGS) {
      expect(wait?.[l]).toContain('₩33,000');
      expect(wait?.[l]).toContain('₩55,000');
      expect(minimum?.[l].match(/\d+/g)).toEqual(['4']);
    }
  });
});
