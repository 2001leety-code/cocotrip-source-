// @vitest-environment jsdom
/**
 * 플랜 화면의 공항 픽업 카드 — 밤(18:00~05:59) 도착이면 밤 요금(+20%)을 보여 주고 그 값을 그대로 결제에 넘긴다.
 * 전에는 시각을 고를 수만 있고 값에도 주문에도 넣지 않아, 같은 길이 차터 화면보다 싸게 보였다(2026-12-23).
 */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AirportPickupAd } from '../../src/pages/PlanDetailPage/components/ads/AirportPickupAd';
import { InlineBookingCard } from '../../src/pages/PlanDetailPage/components/ads/InlineBookingCard';
import { resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import en from '../../src/i18n/locales/en.json';
import SPEC from '../../api/_pricing_spec.json';

void React;
const paid = vi.hoisted(() => ({ props: null as null | { priceKRW: number; pickupTime?: string; productType: string } }));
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
