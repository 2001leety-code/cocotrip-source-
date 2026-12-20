/** Manual transfer keeps the price the screen sent, so the concert van may not use it. (Old shuttle transfers already sent: kpop-shuttle-not-on-sale test.) */
import { expect, it, vi } from 'vitest';

const db = vi.hoisted(() => vi.fn(() => null));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: db, initAdminApp: () => undefined }));
const { default: handler } = await import('../../api/manual-payment-request.js');

it.each(['concert_van_return', 'concert_van_roundtrip', 'concert-van-return'])('%s is refused before anything is stored', async (productType) => {
  const out = { status: 0, text: '' };
  await handler({ method: 'POST', headers: {}, body: { bookingRef: 'CT-20270102-001', productType, customerEmail: 'g@example.invalid', priceKRW: 65_000, passengers: 1 } }, {
    writeHead: (code: number) => { out.status = code; }, end: (text?: string) => { out.text = text || ''; },
  });
  expect(out.status).toBe(400);
  expect(JSON.parse(out.text)).toMatchObject({ ok: false, code: 'PAYPAL_CHECKOUT_ONLY' });
  expect(db).not.toHaveBeenCalled();
});
