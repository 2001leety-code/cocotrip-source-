// PayPal 로 들어온 돈(api/_shared/paypal-money.js, api/admin-paypal-money.js). 이름은 모두 지어낸 것이다.
import { describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createPaypalMoneyHandler } from '../../api/admin-paypal-money.js';
import { moneyRow, moneyTotals, moneyWindow } from '../../api/_shared/paypal-money.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const NOW = Date.parse('2027-01-20T00:00:00Z');
const usd = (value: string) => ({ currency_code: 'USD', value });
const tx = (id: string, code: string, value: string, fee: string | null, status = 'S', day = '10') => ({
  transaction_info: { transaction_id: id, transaction_event_code: code, transaction_initiation_date: `2027-01-${day}T05:00:00+0000`, transaction_amount: usd(value), ...(fee ? { fee_amount: usd(fee) } : {}), transaction_status: status },
  payer_info: { email_address: 'test@example.com', payer_name: { given_name: 'Test', surname: 'Guest' } },
});
const LIST = [tx('A1', 'T0006', '103.70', '-4.85'), tx('B1', 'T1107', '-20.00', '0.50', 'S', '12'), tx('C1', 'T0400', '-80.00', null), tx('D1', 'T0200', '-10.00', null), tx('E1', 'T0006', '50.00', '-2.00', 'P', '13')];

async function call({ on = true, admin = true, back = '0', answer = [{ status: 200, body: { transaction_details: LIST, total_pages: 1, last_refreshed_datetime: '2027-01-19T23:00:00+0000' } }] as Any[] } = {}) {
  const db = createFakeFirestore(on ? { 'admin_config/runtime_flags': { paypal_money_enabled: true } } : {});
  const queue = [...answer];
  const fetchImpl = vi.fn(async () => { const next = queue.shift(); return { ok: next.status < 300, status: next.status, json: async () => next.body }; });
  let status = 0; let out = ''; let headers: Any = {};
  const handler = createPaypalMoneyHandler({ authenticate: async () => (admin ? { ok: true } : { ok: false, status: 403 }), loadDb: async () => db, envOf: () => 'sandbox', getToken: async () => ({ accessToken: 't', baseUrl: 'https://pp.test' }), fetchImpl, now: () => NOW } as Any);
  await handler({ method: 'GET', headers: {}, query: { back } } as Any, { writeHead: (code: number, h: Any) => { status = code; headers = h; }, end: (text: string) => { out = text; } } as Any);
  return { status, headers, text: out, json: JSON.parse(out), fetchImpl };
}

describe('PayPal 로 들어온 돈', () => {
  it('받은 돈과 돌려준 돈만 새것부터 보이고, 인출과 환전은 뺀다', async () => {
    const { json, text, headers, fetchImpl } = await call();
    expect(json.rows.map((row: Any) => [row.id, row.name, row.cents, row.feeCents, row.status])).toEqual([['E1', 'Test Guest', 5000, 200, 'wait'], ['B1', 'Test Guest', -2000, 50, 'back'], ['A1', 'Test Guest', 10_370, 485, 'in']]);
    expect(json.totals).toEqual([{ currency: 'USD', inCents: 10_370, feeCents: 485, backCents: 2000, count: 1 }]);
    expect(text).not.toContain('example.com');
    expect(headers['Cache-Control']).toBe('no-store');
    const url = new URL((fetchImpl.mock.calls as Any)[0][0]);
    expect([url.pathname, url.searchParams.get('start_date'), url.searchParams.get('end_date')]).toEqual(['/v1/reporting/transactions', '2026-12-21T00:00:00Z', '2027-01-20T00:00:00Z']);
  });
  it('여러 쪽이면 이어 읽고 같은 거래는 한 번만 보인다', async () => {
    const page = (rows: Any[]) => ({ status: 200, body: { transaction_details: rows, total_pages: 2 } });
    const { json, fetchImpl } = await call({ answer: [page([LIST[0]]), page([LIST[0], LIST[4]])] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(json.rows.map((row: Any) => row.id)).toEqual(['E1', 'A1']);
  });
  it('꺼져 있거나 관리자가 아니면 PayPal 에 묻지 않는다', async () => {
    const off = await call({ on: false });
    expect([off.json, off.fetchImpl.mock.calls.length]).toEqual([{ ok: true, enabled: false }, 0]);
    const other = await call({ admin: false });
    expect([other.status, other.fetchImpl.mock.calls.length]).toEqual([403, 0]);
    expect((await call({ back: '-1' })).status).toBe(400);
  });
  it('권한이 없으면 무엇을 켜야 하는지, 못 읽으면 없다는 뜻이 아니라고 말한다', async () => {
    const denied = await call({ answer: [{ status: 403, body: { name: 'NOT_AUTHORIZED' } }] });
    expect(denied.json).toMatchObject({ ok: false, code: 'PERMISSION' });
    expect(denied.json.error).toContain('Transaction Search');
    expect((await call({ answer: [{ status: 500, body: null }] })).json).toMatchObject({ ok: false, code: 'PAYPAL' });
  });
  it('이상한 줄은 버리고, 한 묶음은 PayPal 한도 31일 안이다', () => {
    expect(moneyRow(null)).toBeNull();
    expect(moneyRow(tx('', 'T0006', '1.00', null))).toBeNull();
    expect(moneyTotals([])).toEqual([]);
    const [a, b] = [moneyWindow(NOW, 0), moneyWindow(NOW, 1)];
    expect(a.fromMs).toBe(b.toMs);
    expect(a.toMs - a.fromMs).toBeLessThan(31 * 86_400_000);
  });
});
