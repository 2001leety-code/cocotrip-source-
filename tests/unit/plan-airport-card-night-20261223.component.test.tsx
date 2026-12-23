// @vitest-environment jsdom
/**
 * 플랜 화면의 공항 픽업 카드 — 밤(18:00~05:59) 도착이면 밤 요금(+20%)을 보여 주고 그 값을 그대로 결제에 넘긴다.
 * 전에는 시각을 고를 수만 있고 값에도 주문에도 넣지 않아, 같은 길이 차터 화면보다 싸게 보였다(2026-12-23).
 */
import { readFileSync } from 'node:fs';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AirportPickupAd } from '../../src/pages/PlanDetailPage/components/ads/AirportPickupAd';
import { InlineBookingCard } from '../../src/pages/PlanDetailPage/components/ads/InlineBookingCard';
import { resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import en from '../../src/i18n/locales/en.json';
import { planArrivalDate, planArrivalTime, toHHMM } from '../../src/lib/planArrivalTime';
import SPEC from '../../api/_pricing_spec.json';

void React;
const paid = vi.hoisted(() => ({ props: null as null | { priceKRW: number; pickupTime?: string; productType: string; vehicle?: string; disabled?: boolean; passengers: number } }));
vi.mock('@/components/PayPalBookingButton', () => ({ PayPalBookingButton: (props: never) => { paid.props = props; return <i data-testid="pay" />; } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { email: 'guest@example.test' } }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en }) }));
afterEach(() => { cleanup(); paid.props = null; });

async function book(time: string, airport = 'ICN') {
  const view = render(<AirportPickupAd arrivalAirport={airport} defaultDate="2027-01-21" defaultTime={time} />);
  const text = view.container.textContent || '';
  fireEvent.click(screen.getAllByRole('button', { name: /Seoul City Center/ })[0]);
  fireEvent.click(screen.getByRole('button', { name: /Proceed to Payment/ }));
  await screen.findByTestId('pay');
  const props = paid.props!;
  const server = resolveLineItemKrw(SPEC, { productType: props.productType, passengers: 2, pickupTime: props.pickupTime });
  view.unmount();
  return { text, props, server };
}

describe('도착 시각 읽기 (칸 이름과 모양이 달라도 하나로)', () => {
  it.each([['23:50', '23:50'], ['5:30', '05:30'], ['23:50:00', '23:50'], ['11:50 PM', '23:50'], ['12:10 am', '00:10'], ['12:10 PM', '12:10'], ['2027-01-21T23:50:00+09:00', '23:50'], ['2027-01-21T14:50:00Z', '23:50'], ['2027-01-21T14:50:00.000+00:00', '23:50'], ['2027-01-21T14:50+0000', '23:50'], ['2027-01-21 23:50', '23:50'], ['24:00', ''], ['13:00 PM', ''], ['밤', ''], ['', ''], [undefined, '']])('%s → %s', (raw, want) => {
    expect(toHHMM(raw)).toBe(want);
    expect(planArrivalTime({ arrival_time: raw })).toBe(want);
    expect(planArrivalTime({ arrivalTime: raw })).toBe(want);
  });
  it.each([
    [{ arrival_time: '2027-01-20T15:10:00Z' }, '2027-01-21', '00:10'], [{ arrivalTime: '2027-01-21T14:50:00Z' }, '2027-01-21', '23:50'],
    [{ arrival_time: '2027-01-22 01:30' }, '2027-01-22', '01:30'], [{ arrival_time: '00:10' }, '2027-01-20', '00:10'], [{}, '2027-01-20', ''],
    [{ arrival_time: '', arrivalTime: '2027-01-20T15:10:00Z' }, '2027-01-21', '00:10'], [{ arrival_time: '2027-01-21' }, '2027-01-20', ''],
  ])('%j → 픽업 %s %s', (input, date, time) => {
    expect([planArrivalDate(input, '2027-01-20'), planArrivalTime(input)]).toEqual([date, time]);
  });
  it('플랜 화면의 어느 자리도 도착 시각을 따로 읽지 않는다', () => {
    for (const file of ['AirportToLodgingGuide', 'AdSlide', 'PreTripSlide', 'ads/InlineBookingCard', 'ads/AirportPickupAd']) {
      expect(readFileSync(`src/pages/PlanDetailPage/components/${file}.tsx`, 'utf8'), file).not.toMatch(/\.arrival_time|\.arrivalTime/);
    }
  });
});

describe('플랜 화면 공항 픽업 카드', () => {
  it.each([['23:50', 'ICN', 157200], ['18:00', 'ICN', 157200], ['05:59', 'GMP', 128400], ['06:00', 'ICN', 131000], ['17:59', 'GMP', 107000]] as const)('%s %s = %i, 화면 = 결제 = 서버', async (time, airport, krw) => {
    const { text, props, server } = await book(time, airport);
    expect(text).toContain(`₩${krw.toLocaleString('ko-KR')}`);
    expect(props).toMatchObject({ priceKRW: krw, pickupTime: time });
    expect(server).toBe(krw);
    expect(/Night surcharge \+20%/.test(text)).toBe(krw === 157200 || krw === 128400);
  });
  it('도착 시각이 없으면 낮 10시로 시작하고, 시각을 밤으로 바꾸면 값도 바뀐다', () => {
    const { container } = render(<AirportPickupAd arrivalAirport="ICN" defaultDate="2027-01-21" />);
    expect(container.textContent).toContain('₩131,000');
    fireEvent.click(screen.getAllByRole('button', { name: /Seoul City Center/ })[0]);
    fireEvent.change(container.querySelector('input[type="time"]')!, { target: { value: '22:30' } });
    expect(container.textContent).toContain('₩157,200');
    fireEvent.change(container.querySelector('input[type="time"]')!, { target: { value: '' } });
    expect(screen.getByRole('button', { name: /Proceed to Payment/ })).toBeDisabled();
  });
  it('결제 창을 연 채 시각을 지우면 결제는 멈추고, 값은 밤 요금 그대로다', async () => {
    const { container } = render(<AirportPickupAd arrivalAirport="ICN" defaultDate="2027-01-21" defaultTime="23:50" />);
    fireEvent.click(screen.getAllByRole('button', { name: /Seoul City Center/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Proceed to Payment/ }));
    await screen.findByTestId('pay');
    expect(paid.props).toMatchObject({ priceKRW: 157200, pickupTime: '23:50', disabled: false });
    fireEvent.change(container.querySelector('input[type="time"]')!, { target: { value: '' } });
    expect(paid.props).toMatchObject({ priceKRW: 157200, pickupTime: '23:50', disabled: true });
    fireEvent.change(container.querySelector('input[type="time"]')!, { target: { value: '09:00' } });
    expect(paid.props).toMatchObject({ priceKRW: 131000, pickupTime: '09:00', disabled: false });
  });
  it.each([[7, '10:00', 'staria_9', 131000], [8, '10:00', 'sprinter', 262000], [10, '23:50', 'sprinter', 314400], [15, '10:00', 'sprinter', 262000]] as const)('%i명 %s = %s %i, 화면 = 결제 = 서버', async (pax, time, vehicle, krw) => {
    const { container } = render(<AirportPickupAd arrivalAirport="ICN" defaultDate="2027-01-21" defaultPax={pax} defaultTime={time} />);
    expect(container.textContent).toContain(`₩${krw.toLocaleString('ko-KR')}`);
    expect(/Sprinter \(up to 15 travelers\)/.test(container.textContent || '')).toBe(vehicle === 'sprinter');
    fireEvent.click(screen.getAllByRole('button', { name: /Seoul City Center/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Proceed to Payment/ }));
    await screen.findByTestId('pay');
    expect(paid.props).toMatchObject({ priceKRW: krw, vehicle, passengers: pax });
    expect(resolveLineItemKrw(SPEC, { productType: paid.props!.productType, passengers: pax, vehicle, pickupTime: time })).toBe(krw);
  });
  it('짐이 스타리아 한 대를 넘으면 스프린터 한 대 값(스타리아 두 대와 같다)이고, 더 많으면 개별 견적이다', async () => {
    const { container } = render(<AirportPickupAd arrivalAirport="ICN" defaultDate="2027-01-21" defaultPax={4} defaultTime="10:00" defaultLuggage={{ small: 2, large: 5 }} />);
    expect(container.textContent).toContain('₩131,000');
    fireEvent.click(screen.getAllByRole('button', { name: /Seoul City Center/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Proceed to Payment/ }));
    await screen.findByTestId('pay');
    fireEvent.click(screen.getAllByRole('button', { name: '+' })[2]);
    expect(paid.props).toMatchObject({ priceKRW: 262000, vehicle: 'sprinter', passengers: 4, disabled: false });
    expect(container.textContent).toContain('₩262,000');
    for (let i = 0; i < 6; i += 1) fireEvent.click(screen.getAllByRole('button', { name: '+' })[2]);
    expect(paid.props).toMatchObject({ disabled: true });
    expect(container.textContent).toContain('Custom quote');
  });
  it('16명부터는 값을 내지 않고 결제도 열지 않는다', () => {
    const { container } = render(<AirportPickupAd arrivalAirport="ICN" defaultDate="2027-01-21" defaultPax={16} />);
    expect(container.textContent).not.toContain('₩');
    expect(container.textContent).toContain('Custom quote');
    fireEvent.click(screen.getAllByRole('button', { name: /Seoul City Center/ })[0]);
    expect(screen.getByRole('button', { name: /Proceed to Payment/ })).toBeDisabled();
  });
  it('요금표에 없는 공항에는 인천 요금을 내지 않는다', () => {
    expect(render(<AirportPickupAd arrivalAirport="TAE" />).container.textContent).toBe('');
  });
  it('공항이 아닌 상품은 그대로다(시각도 값도)', async () => {
    render(<InlineBookingCard title="t" subtitle="s" icon={null} options={[{ productType: 'charter_seoul_city', label: 'City', priceKRW: 350000 }]} defaultDate="2027-01-21" defaultTime="21:00" userEmail="g@example.test" />);
    fireEvent.click(screen.getByRole('button', { name: /City/ }));
    fireEvent.click(screen.getByRole('button', { name: /Proceed to Payment/ }));
    await screen.findByTestId('pay');
    expect(paid.props!.priceKRW).toBe(350000);
    expect(paid.props!.pickupTime).toBeUndefined();
  });
});
