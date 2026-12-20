/** @vitest-environment jsdom */
/** The per-person K-pop shuttle is off sale (owner, 2026-12-20): no card, no new PayPal order; a transfer already sent is still recorded. */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const recovery = vi.hoisted(() => ({ findUnfinishedCheckout: vi.fn() }));
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => store.db, initAdminApp: () => undefined }));
vi.mock('../../api/_shared/payment-fulfillment-recovery.js', async (original) => ({ ...(await original<object>()), ...recovery }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({ checkIpRateLimit: async () => ({ ok: true, allowed: true }), getClientIp: () => '192.0.2.1' }));
import { Step2Service } from '../../src/components/charter/Step2Service';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
const { default: createOrder } = await import('../../api/createPaypalOrder.js');
const { default: manualPayment } = await import('../../api/manual-payment-request.js');

beforeEach(() => { recovery.findUnfinishedCheckout.mockResolvedValue(null); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); store.db = null; });

it.each(['en', 'ja', 'zh', 'ko'] as const)('step 2 (%s) offers the other rides and no K-pop shuttle', (language) => {
  render(<Step2Service state={INITIAL_WIZARD_STATE} patch={() => {}} language={language} />);
  const services = screen.getAllByRole('button').map((button) => button.dataset.service);
  expect(services).toEqual(expect.arrayContaining(['airport_transfer', 'day_tour', 'multi_day']));
  expect(services).not.toContain('kpop_shuttle');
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

it('even when earlier payments cannot be checked, the guest is told not to pay', async () => {
  recovery.findUnfinishedCheckout.mockRejectedValue(new Error('offline'));
  const { status, body } = await order('kpop_shuttle_roundtrip');
  expect([status, body.code]).toEqual([503, 'RECOVERY_CHECK_UNAVAILABLE']);
  expect(body.error).toMatch(/do not send a payment/);
  expect((await order('charter_seoul_city')).body.error).toMatch(/please retry/); // other products keep the retry text
});

it('a QR transfer already sent from an old tab is recorded for the operator, not confirmed', async () => {
  const db = createFakeFirestore({});
  store.db = db;
  const out = { status: 0, text: '' };
  await manualPayment({ method: 'POST', headers: {}, body: { bookingRef: 'CT-20270102-001', productType: 'kpop_shuttle_roundtrip', passengers: 2, priceKRW: 130_000, customerEmail: 'g@example.invalid' } }, {
    setHeader() {}, writeHead: (code: number) => { out.status = code; }, end: (text?: string) => { out.text = text || ''; },
  });
  expect(out.status, out.text).toBe(200);
  expect((await db.collection('pending_bookings').doc('CT-20270102-001').get()).data()).toMatchObject({ productType: 'kpop_shuttle_roundtrip', status: 'AWAITING_VERIFICATION' });
});
