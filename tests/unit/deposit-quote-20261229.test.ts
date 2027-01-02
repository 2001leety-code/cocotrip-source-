// 견적 손님의 보증금과 현장 잔금: 셈(api/_shared/deposit-quote.js)과 저장(api/admin-quotes.js).
import { describe, expect, it, vi } from 'vitest';
import pricing from '../../src/data/pricing_spec.json';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { bookingBalance, collectedKRW, depositOf, dueKRW, quoteBookings, quoteLetter, QUOTE_KRW_PER_USD, readQuote, splitBalance, splitCents, stepQuote, usdCentsOf, usdText } from '../../api/_shared/deposit-quote.js';
import { recordedUSD } from '../../api/_shared/booking-amount.js';
import { createFakeFirestore, FieldValue } from '../helpers/fake-firestore.js';

const TODAY = '2027-04-01';
const NOW = Date.parse('2027-04-01T03:00:00Z');
const ID = 'q0123456789abcdef01234567';
const input = { guestName: 'Mina Test', guestEmail: 'mina@example.test', language: 'en', pax: 4, totalKRW: 700_000, depositKRW: 140_000, days: [{ date: '2027-05-04', place: '속초', balanceKRW: 280_000 }, { date: '2027-05-03', place: '설악산', balanceKRW: 280_000 }] };
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('견적의 셈', () => {
  it('70만원은 보증금 14만원과 하루 28만원씩이 된다', () => {
    expect(depositOf(700_000, 20)).toBe(140_000);
    expect(splitBalance(560_000, 2)).toEqual([280_000, 280_000]);
    expect(usdText(usdCentsOf(140_000))).toBe('$103.70');
    expect(QUOTE_KRW_PER_USD).toBe(pricing.charter_usd_fix_rate);
  });

  it('어떻게 나눠도 1원도 1센트도 사라지지 않는다', () => {
    for (const total of [10_000, 333_300, 700_000, 1_234_567, 9_999_999]) for (const percent of [20, 30, 50]) for (let days = 1; days <= 10; days += 1) {
      const deposit = depositOf(total, percent);
      const parts = splitBalance(total - deposit, days);
      expect(parts.reduce((a: number, b: number) => a + b, deposit)).toBe(total);
      expect(Math.min(...parts)).toBeGreaterThanOrEqual(0);
      const cents = splitCents(usdCentsOf(deposit), days);
      expect(cents.reduce((a: number, b: number) => a + b, 0)).toBe(usdCentsOf(deposit));
    }
  });

  it('합이 틀리거나, 지난 날이거나, 같은 날이 두 번이면 받지 않는다', () => {
    const code = (patch: Any) => (readQuote({ ...input, ...patch }, { today: TODAY }) as Any).code;
    expect(code({ totalKRW: 700_001 })).toBe('SUM');
    expect(code({ depositKRW: 700_000 })).toBe('DEPOSIT');
    expect(code({ depositKRW: 140_000.5 })).toBe('DEPOSIT');
    expect(code({ days: [{ ...input.days[0], date: '2027-03-31' }] })).toBe('DATE');
    expect(code({ days: [{ ...input.days[0], date: '2027-02-30' }] })).toBe('DATE');
    expect(code({ days: [input.days[0], input.days[0]] })).toBe('SAME_DATE');
    expect(code({ days: [{ ...input.days[0], balanceKRW: -1 }] })).toBe('BALANCE');
    expect(code({ guestName: ' ' })).toBe('NAME');
    expect(code({ guestEmail: 'no-mail' })).toBe('EMAIL');
    expect(code({ language: 'ko' })).toBe('LANGUAGE');
    expect(code({ totalKRW: '700000' })).toBe('TOTAL');
  });

  it('달러와 환율은 화면이 보낸 것을 쓰지 않고, 날짜는 앞선 날부터 놓는다', () => {
    const read = readQuote({ ...input, depositUsdCents: 1, krwPerUsd: 1 }, { today: TODAY }) as Any;
    expect(read.quote).toMatchObject({ depositUsdCents: 10_370, krwPerUsd: 1350 });
    expect(read.quote.days.map((day: Any) => day.date)).toEqual(['2027-05-03', '2027-05-04']);
  });

  it('손님 글과 한국어 뜻에 같은 금액과 날짜가 있고, 우리만 보는 장소는 없다', () => {
    const { quote } = readQuote(input, { today: TODAY }) as Any;
    for (const language of ['en', 'ja', 'zh']) {
      const letter = quoteLetter({ ...quote, language });
      for (const text of [letter.guest.text, letter.korean.text]) {
        for (const part of ['700,000', '140,000', '$103.70', '280,000', 'Mina Test']) expect(text).toContain(part);
        expect(text).not.toMatch(/속초|설악산|[\u{1F300}-\u{1FAFF}]|–|—/u);
      }
    }
    expect(quoteLetter(quote).guest.text).toContain('May 3: KRW 280,000 on the day, by card or cash');
    expect(quoteLetter(quote).korean.text).toContain('5월 4일: 그날 280,000원');
  });

  it('상태는 정해진 순서로만 가고, 보증금을 받은 뒤에는 그냥 그만둘 수 없다', () => {
    const { quote } = readQuote(input, { today: TODAY }) as Any;
    const at = { nowMs: NOW, by: 'op' };
    const draft = { ...quote, status: 'draft' };
    expect((stepQuote(draft, 'deposit', at) as Any).code).toBe('STATE');
    expect((stepQuote({ ...draft, status: 'paid' }, 'cancel', at) as Any).code).toBe('DEPOSIT_IN');
    expect((stepQuote({ ...draft, status: 'sent' }, 'collect', { ...at, date: '2027-05-03', method: 'card' }) as Any).code).toBe('STATE');
    expect((stepQuote({ ...draft, status: 'paid' }, 'collect', { ...at, date: '2027-05-03', method: 'paypal' }) as Any).code).toBe('METHOD');
    const missed = { ...draft, status: 'paid', ...(stepQuote({ ...draft, status: 'paid' }, 'missed', { ...at, date: '2027-05-03' }) as Any).patch };
    expect(dueKRW(missed)).toBe(280_000);
    expect(collectedKRW(missed)).toBe(0);
    // 못 받은 날을 받음으로 바꾸려면 먼저 되돌린다.
    expect((stepQuote(missed, 'collect', { ...at, date: '2027-05-03', method: 'card' }) as Any).code).toBe('STATE');
  });

  it('캘린더에 넣는 예약은 날마다 하나이고, 달러를 더하면 보증금과 같다', () => {
    const { quote } = readQuote(input, { today: TODAY }) as Any;
    const rows = quoteBookings(ID, quote);
    expect(rows.map((row: Any) => [row.id, row.data.tourDate, row.data.balanceDueKRW, row.data.productType])).toEqual([[`MANUAL-${ID}-1`, '2027-05-03', 280_000, '설악산'], [`MANUAL-${ID}-2`, '2027-05-04', 280_000, '속초']]);
    expect(rows.reduce((sum: number, row: Any) => sum + (recordedUSD(row.data) as number), 0)).toBeCloseTo(103.7, 2);
    expect(rows[0].data).toMatchObject({ createdBy: 'admin', userEmail: '', guestEmail: 'mina@example.test', status: 'confirmed' });
    expect(bookingBalance({ state: 'due' })).toEqual({ balancePaidKRW: 0, balancePaidMethod: '', balancePaidAtMs: null, balanceMissed: false });
    expect(bookingBalance({ state: 'missed' })).toMatchObject({ balancePaidKRW: 0, balanceMissed: true }); // 못 받은 잔금은 매출에서 빠진다
  });
});

function server({ on = true, admin = true, seed = {} as Any } = {}) {
  const db = createFakeFirestore({ ...(on ? { 'admin_config/runtime_flags': { deposit_quote_enabled: true } } : {}), ...seed }) as Any;
  const handler = createAdminQuotesHandler({ authenticate: async () => (admin ? { ok: true, uid: 'u', email: 'op@example.test' } : { ok: false, status: 403, error: 'no' }), loadDb: async () => db, loadStamp: async () => () => FieldValue.serverTimestamp(), now: () => NOW } as unknown as Parameters<typeof createAdminQuotesHandler>[0]);
  const call = async (body?: Any, query: Any = {}) => {
    let status = 0; let text = '';
    await handler({ method: body ? 'POST' : 'GET', headers: {}, body, query }, { writeHead: (code: number) => { status = code; }, end: (value: string) => { text = value; } });
    return { status, body: JSON.parse(text) as Any };
  };
  const doc = async (path: string) => { const [name, id] = path.split('/'); const snap = await db.collection(name).doc(id).get(); return snap.exists ? snap.data() : null; };
  return { call, doc, db };
}

describe('견적 저장', () => {
  it('꺼져 있으면 읽지도 쓰지도 않고, 관리자가 아니면 막는다', async () => {
    const off = server({ on: false });
    expect((await off.call()).body).toEqual({ ok: true, enabled: false });
    expect(await off.call({ action: 'create', id: ID, quote: input })).toMatchObject({ status: 403, body: { code: 'QUOTE_DISABLED' } });
    expect(await off.doc(`deposit_quotes/${ID}`)).toBeNull();
    expect((await server({ admin: false }).call()).status).toBe(403);
  });

  it('만들기부터 잔금 끝까지 간다', async () => {
    const { call, doc } = server();
    let quote = (await call({ action: 'create', id: ID, quote: input })).body.quote;
    expect(quote).toMatchObject({ status: 'draft', rev: 1, depositUsdCents: 10_370 });
    quote = (await call({ action: 'sent', id: ID, rev: quote.rev })).body.quote;
    expect(await doc(`bookings/MANUAL-${ID}-1`)).toBeNull();
    quote = (await call({ action: 'deposit', id: ID, rev: quote.rev })).body.quote;
    expect(quote.status).toBe('paid');
    expect(await doc(`bookings/MANUAL-${ID}-2`)).toMatchObject({ tourDate: '2027-05-04', balanceDueKRW: 280_000, quoteId: ID });
    quote = (await call({ action: 'collect', id: ID, rev: quote.rev, date: '2027-05-03', method: 'card' })).body.quote;
    expect(quote.status).toBe('paid');
    expect(await doc(`bookings/MANUAL-${ID}-1`)).toMatchObject({ balancePaidKRW: 280_000, balancePaidMethod: 'card' });
    quote = (await call({ action: 'collect', id: ID, rev: quote.rev, date: '2027-05-04', method: 'cash' })).body.quote;
    expect(quote.status).toBe('done');
    quote = (await call({ action: 'undo', id: ID, rev: quote.rev, date: '2027-05-04' })).body.quote;
    expect(quote.status).toBe('paid');
    expect(await doc(`bookings/MANUAL-${ID}-2`)).toMatchObject({ balancePaidKRW: 0 });
    expect((await call()).body.quotes).toHaveLength(1);
  });

  it('같은 단추를 두 번 눌러도 한 번만 되고, 옛 화면에서 누른 것은 받지 않는다', async () => {
    const { call, doc, db } = server();
    await call({ action: 'create', id: ID, quote: input });
    // 답이 끊겨 다시 만든 것: 먼저 저장된 것이 남는다.
    expect((await call({ action: 'create', id: ID, quote: { ...input, guestName: 'Other' } })).body.quote.guestName).toBe('Mina Test');
    await call({ action: 'sent', id: ID, rev: 1 });
    const both = await Promise.all([call({ action: 'deposit', id: ID, rev: 2 }), call({ action: 'deposit', id: ID, rev: 2 })]);
    expect(both.map((one) => one.status)).toEqual([200, 200]);
    expect((await doc(`deposit_quotes/${ID}`)).rev).toBe(3);
    // 캘린더에서 고친 예약을 덮지 않는다.
    await db.collection('bookings').doc(`MANUAL-${ID}-1`).set({ driver: '김기사' }, { merge: true });
    await call({ action: 'deposit', id: ID, rev: 3 });
    expect((await doc(`bookings/MANUAL-${ID}-1`)).driver).toBe('김기사');
    expect(await call({ action: 'collect', id: ID, rev: 2, date: '2027-05-03', method: 'card' })).toMatchObject({ status: 409, body: { code: 'CHANGED' } });
  });

  it('그만둔 견적에 뒤늦게 돈이 들어오면 되살려 적고, 끝난 견적이 많아도 할 일이 남은 옛 견적은 목록에 있다', async () => {
    const { call, doc, db } = server();
    await call({ action: 'create', id: ID, quote: input });
    await call({ action: 'cancel', id: ID, rev: 1 });
    expect((await call({ action: 'deposit', id: ID, rev: 2 })).body.quote.status).toBe('paid');
    expect(await doc(`bookings/MANUAL-${ID}-1`)).toMatchObject({ tourDate: '2027-05-03' });
    const saved = await doc(`deposit_quotes/${ID}`);
    for (let i = 0; i < 205; i += 1) await db.collection('deposit_quotes').doc(`q${String(i).padStart(24, '0')}`).set({ ...saved, status: 'done', updatedAtMs: saved.updatedAtMs + 1 + i });
    const { quotes } = (await call()).body;
    expect(quotes).toHaveLength(201);
    expect(quotes.filter((quote: Any) => quote.id === ID)).toHaveLength(1);
  });

  it('캘린더에서 지운 예약이어도 잔금 기록은 남는다', async () => {
    const { call, doc, db } = server();
    await call({ action: 'create', id: ID, quote: input });
    await call({ action: 'sent', id: ID, rev: 1 });
    await call({ action: 'deposit', id: ID, rev: 2 });
    await db.collection('bookings').doc(`MANUAL-${ID}-1`).delete();
    expect((await call({ action: 'collect', id: ID, rev: 3, date: '2027-05-03', method: 'cash' })).status).toBe(200);
    expect(await doc(`bookings/MANUAL-${ID}-1`)).toBeNull();
  });

  it('이상한 번호와 모르는 일은 받지 않고, 오류에 손님 정보를 남기지 않는다', async () => {
    const { call } = server();
    expect((await call({ action: 'create', id: '../bookings/x', quote: input })).status).toBe(400);
    expect((await call({ action: 'refund', id: ID })).status).toBe(400);
    expect((await call({ action: 'sent', id: ID, rev: 1 })).status).toBe(404);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'u' }), loadDb: async () => { throw new Error('mina@example.test'); } } as unknown as Parameters<typeof createAdminQuotesHandler>[0]);
    let status = 0;
    await broken({ method: 'GET', headers: {}, query: {} }, { writeHead: (code: number) => { status = code; }, end: () => undefined });
    expect(status).toBe(500);
    expect(JSON.stringify(log.mock.calls)).not.toContain('mina');
    log.mockRestore();
  });
});
