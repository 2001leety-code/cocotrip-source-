// @vitest-environment jsdom
/**
 * 공항+투어 묶음 카드를 눌렀을 때 손님이 본 달러가 결제 단추까지 가는지 (2026-12-30).
 * 서버는 본 금액이 없는 묶음 주문을 만들지 않으므로(isUnseenComboPrice), 중간에서 빠지면 새 화면에서도 결제가 막힌다.
 */
import { readFileSync } from 'node:fs';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../src/i18n/locales/en.json';
import { resolveKrwAmount } from '../../api/_shared/resolve-line-item.js';
import { isUnseenComboPrice } from '../../api/_shared/day-tour-cards.js';

void React;
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: { email: 'guest@example.invalid' } }) }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en }) }));
vi.mock('../../src/components/PayPalBookingButton', () => ({
  PayPalBookingButton: (props: { productType: string; priceKRW: number; expectedUSD?: number }) => (
    <output data-testid="pay">{JSON.stringify([props.productType, props.priceKRW, props.expectedUSD])}</output>
  ),
}));

const { TourPackageInlineAd } = await import('../../src/pages/PlanDetailPage/components/ads/TourPackageInlineAd');
const spec = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8'));
afterEach(cleanup);

/** 묶음: [지역, 카드 이름, 달러] — 손으로 적은 값 */
it.each([
  ['combo_airport_seoul', 'Seoul', 'Seoul Combo Package', 321],
  ['combo_airport_nami', 'Seoul', 'Seoul + Nami Combo', 356],
  ['combo_airport_dmz', 'Seoul', 'DMZ Combo', 356],
  ['combo_airport_gangwon', 'Seoul', 'Chuncheon Combo', 379],
  ['combo_airport_busan', 'Busan', 'Busan Combo', 414],
] as const)('%s', async (productType, region, label, usd) => {
  render(<MemoryRouter><TourPackageInlineAd region={region} defaultDate="2027-02-09" defaultPax={2} planId="p" /></MemoryRouter>);
  fireEvent.click(screen.getByText(label).closest('button')!);
  fireEvent.click(screen.getByRole('button', { name: /Proceed to Payment/ }));
  const sent = JSON.parse((await screen.findByTestId('pay')).textContent!);
  expect(sent).toEqual([productType, resolveKrwAmount(spec, productType, 2, 1, undefined), usd]);
  expect(isUnseenComboPrice({ productType, expectedUSD: sent[2] })).toBe(false);
});
