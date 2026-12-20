/** @vitest-environment jsdom */
/** The per-person K-pop shuttle is off sale (owner, 2026-12-20): no card, and no new PayPal order. */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const recovery = vi.hoisted(() => ({ findUnfinishedCheckout: vi.fn() }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => null, initAdminApp: () => undefined }));
vi.mock('../../api/_shared/payment-fulfillment-recovery.js', async (original) => ({ ...(await original<object>()), ...recovery }));
import { Step2Service } from '../../src/components/charter/Step2Service';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
const { default: createOrder } = await import('../../api/createPaypalOrder.js');

beforeEach(() => { recovery.findUnfinishedCheckout.mockResolvedValue(null); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(['en', 'ja', 'zh', 'ko'] as const)('step 2 (%s) offers the other rides and no K-pop shuttle', (language) => {
  render(<Step2Service state={INITIAL_WIZARD_STATE} patch={() => {}} language={language} />);
  const services = screen.getAllByRole('button').map((button) => button.dataset.service);
  expect(services).toEqual(expect.arrayContaining(['airport_transfer', 'day_tour', 'multi_day']));
  expect(services).not.toContain('kpop_shuttle');
  expect(document.body.textContent).not.toMatch(/k-?pop/i);
});

async function order(productType: string) {
  const paypal = vi.fn();
  vi.stubGlobal('fetch', paypal);
  const out = { status: 0, text: '' };
  await createOrder({ method: 'POST', headers: {}, body: { productType, passengers: 2, dateStart: '2027-01-02', expectedUSD: 96 } }, {
    setHeader() {}, writeHead: (code: number) => { out.status = code; }, end: (text?: string) => { out.text = text || ''; },
  });
  expect(paypal).not.toHaveBeenCalled();
  return { status: out.status, body: JSON.parse(out.text) };
}

it.each(['kpop_shuttle_oneway', 'kpop_shuttle_roundtrip', 'kpop-shuttle-roundtrip', 'KPOP_SHUTTLE_ROUNDTRIP'])('%s: no PayPal order is made', async (productType) => {
  expect(await order(productType)).toMatchObject({ status: 400, body: { ok: false, code: 'PRODUCT_NOT_ON_SALE' } });
});

it('a guest with an unfinished payment is told about that payment first', async () => {
  const unfinished = { ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'OFFLINE-1' };
  recovery.findUnfinishedCheckout.mockResolvedValue(unfinished);
  expect(await order('kpop_shuttle_roundtrip')).toEqual({ status: 409, body: unfinished });
});
