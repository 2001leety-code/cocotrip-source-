/** @vitest-environment jsdom */
/** The per-person K-pop shuttle is off sale (owner, 2026-12-20): no card, and neither order path takes a new one. */
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => vi.fn(() => null));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: db, initAdminApp: () => undefined }));
import { Step2Service } from '../../src/components/charter/Step2Service';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
const { default: createOrder } = await import('../../api/createPaypalOrder.js');
const { default: manualPayment } = await import('../../api/manual-payment-request.js');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(['en', 'ja', 'zh', 'ko'] as const)('step 2 (%s) offers the three rides and no K-pop shuttle', (language) => {
  render(<Step2Service state={INITIAL_WIZARD_STATE} patch={() => {}} language={language} />);
  expect(screen.getAllByRole('button')).toHaveLength(3);
  expect(document.body.textContent).not.toMatch(/k-?pop/i);
});

const paths = [['createPaypalOrder', createOrder], ['manual-payment-request', manualPayment]] as const;
const codes = ['kpop_shuttle_oneway', 'kpop_shuttle_roundtrip', 'kpop-shuttle-roundtrip', 'KPOP_SHUTTLE_ROUNDTRIP'];
it.each(paths.flatMap(([name, handler]) => codes.map((code) => [name, code, handler] as const)))('%s refuses %s before any order or record', async (_name, productType, handler) => {
  const paypal = vi.fn();
  vi.stubGlobal('fetch', paypal);
  const out = { status: 0, text: '' };
  await handler({ method: 'POST', headers: {}, body: { productType, passengers: 2, dateStart: '2027-01-02', expectedUSD: 96, bookingRef: 'CT-20270102-001', customerEmail: 'g@example.invalid', priceKRW: 130_000 } }, {
    setHeader() {}, writeHead: (code: number) => { out.status = code; }, end: (text?: string) => { out.text = text || ''; },
  });
  expect(out.status).toBe(400);
  expect(JSON.parse(out.text)).toMatchObject({ ok: false, code: 'PRODUCT_NOT_ON_SALE' });
  expect(paypal).not.toHaveBeenCalled();
  expect(db).not.toHaveBeenCalled();
});
