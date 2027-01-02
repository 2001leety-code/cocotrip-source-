// PC 검수(2027-01-02) 11~15: 날짜 옆 연락처, 첫 출발 뒤의 결제, 고친 뒤의 판단, 아직 안 나간 메일, 들르는 곳마다의 시간. 지어낸 것만 쓴다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_QUOTES, autoQuoteId, followRetries } from '../../api/_shared/auto-quote-run.js';
import { hideContacts } from '../../api/_shared/auto-quote-hide.js';
import { letterOf } from '../../api/_shared/auto-quote-letter.js';
import { quoteFrom, readEdit, sendReady, sendToInquiry, shownReady } from '../../api/_shared/auto-quote-send.js';
import { createQuotePay, guestQuote, hasLeft } from '../../api/_shared/quote-pay.js';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { NOW } from '../helpers/auto-quote-inquiries';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const at = (time: string) => Date.parse(`${time}:00+09:00`);
const ride = (more: Any = {}) => ({ date: '2027-01-20', time: '13:30', arrival: false, from: 'Incheon airport', to: 'Myeongdong', fromKo: '인천공항', toKo: '명동', stops: [], priceKRW: 131_000, lines: [], km: null, driveMinutes: null, found: [], ...more });
const filled = (more: Any = {}) => ({ schemaVersion: 1, status: 'ready', rev: 1, channel: 'inquiry', sourceId: 'one', caseId: '', quoteId: autoQuoteId('inq-one'), sourceAtMs: NOW - 600_000, createdAtMs: NOW, updatedAtMs: NOW, expiresAtMs: NOW + 7 * 86_400_000,
  guestName: 'Mina Test', language: 'en', pax: 3, bags: 2, childSeats: 0, vehicle: 'staria_9', tour: null, asks: [], reasons: [], missing: [], rides: [ride()], ...more });

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => { throw new Error('REAL_NETWORK_FORBIDDEN'); })); vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('11 연락처는 날짜 옆에서도, 표 없이 써도 가린다', () => {
  it.each([
    ['2027-01-20 010-1234-5678', '2027-01-20 [phone]'], ['010-1234-5678 2027.01.20', '[phone] 2027.01.20'], ['20/01/2027 010 1234 5678', '20/01/2027 [phone]'], ['January 20, 2027 +82 10 1234 5678', 'January 20, 2027 [phone]'],
    ['010–1234–5678', '[phone]'], ['010/1234/5678', '[phone]'], ['call 9123 4567', 'call [phone]'],
    ['my WeChat is mina88', 'my WeChat is [contact]'], ['WhatsApp mina88', 'WhatsApp [contact]'], ['mina88 on LINE', '[contact] on LINE'], ['카톡 아이디는 mina88', '카톡 아이디는 [contact]'], ['카톡 mina88 로 주세요', '카톡 [contact] 로 주세요'], ['微信号是 mina88', '微信号是 [contact]'], ['ラインは mina88 です', 'ラインは [contact] です'], ['find me: mina_trip', 'find me: [contact] [more]'], ['t.me/mina', '[link]'], ['wa.me/821012345678', '[link]'],
  ])('%s', (text, want) => { expect(hideContacts(text)).toBe(want); });
  it.each(['2027-01-20, 10:00 - 4 people', '20270120 9am', '1/20/2027 1/25/2027', '2027/01/20 - 2027/01/25', '10.30 - 12.30 on 2027-01-20', 'flight KE642 on January 20, 4 people, 2 suitcases', 'WhatsApp me please'])('값을 내는 데 쓰는 것은 남는다: %s', (text) => { expect(hideContacts(text)).toBe(text); });
});

describe('12 첫 차가 떠나면 결제를 닫는다', () => {
  const link = 'q' + 'c'.repeat(32) + '.' + 'K'.repeat(22);
  const quote = (more: Any = {}) => ({ guestName: 'Mina Test', guestEmail: '', language: 'en', pax: 3, totalKRW: 131_000, depositKRW: 26_000, depositUsdCents: 1926, krwPerUsd: 1350, days: [{ date: '2027-01-20', place: 'x', balanceKRW: 105_000, state: 'due', method: null, atMs: null }], rides: [ride()], payByMs: null, daysOk: true, fromInquiry: 'email', vehicle: 'staria_9',
    status: 'sent', rev: 2, payKey: 'K'.repeat(22), env: 'sandbox', createdAtMs: NOW, updatedAtMs: NOW, ...more });
  function open(now: () => number, more: Any = {}) {
    const db = createFakeFirestore({ [`deposit_quotes/q${'c'.repeat(32)}`]: quote(more) });
    const paypal = { create: vi.fn(async () => 'ORDER1'), lookup: vi.fn(async () => ({ id: 'ORDER1', status: 'CREATED', purchase_units: [] })), capture: vi.fn(async () => { throw new Error('CHARGED'); }), captured: vi.fn(), refund: vi.fn() };
    return { db, paypal, pay: createQuotePay({ db, env: 'sandbox', paypal, tell: async () => true, stamp: () => 1, now } as Any) };
  }
  it('당일 13:30 차의 견적은 13:29까지만 낸다', async () => {
    let now = at('2027-01-20T13:29');
    const { pay, paypal } = open(() => now);
    expect(await pay.order(link, true)).toEqual({ state: 'open', orderID: 'ORDER1' });
    now = at('2027-01-20T14:00');
    // 이미 연 결제 창에서 눌러도 청구하지 않는다
    expect(await pay.capture(link, 'ORDER1')).toEqual({ state: 'late' });
    expect(await pay.order(link, true)).toEqual({ state: 'late' });
    expect(await pay.view(link)).toEqual({ state: 'late', language: 'en' });
    expect([paypal.create.mock.calls.length, paypal.capture.mock.calls.length]).toEqual([1, 0]);
  });
  it('이동이 여럿이면 가장 이른 것, 시각을 모르는 견적은 날짜로만 본다', () => {
    expect(hasLeft(quote({ rides: [ride({ date: '2027-01-25' }), ride()] }), at('2027-01-20T13:30'))).toBe(true);
    expect(hasLeft(quote({ rides: undefined }), at('2027-01-20T23:00'))).toBe(false);
    expect(guestQuote(quote({ rides: undefined }), '2027-01-20', at('2027-01-20T23:00')).state).toBe('open');
  });
});

describe('13 고친 뒤 다시 본다', () => {
  const edit = (row: Any, more: Any = {}) => readEdit(row, { guestName: row.guestName, pax: row.pax, bags: row.bags, vehicle: row.vehicle, rides: row.rides.map(({ date, time, from, to, priceKRW }: Any) => ({ date, time, from, to, priceKRW })), ...more }, NOW) as Any;
  it('3명을 12명으로 고치면 스타리아로는 못 보낸다', () => {
    expect(edit(filled(), { pax: 12 })).toMatchObject({ ok: false, code: 'CAP', error: expect.stringContaining('7명까지') });
    const van = edit(filled(), { pax: 12, vehicle: 'sprinter' });
    expect(van.row.reasons).toEqual(['GROUP', 'PRICE_KEPT']); // 차는 바꿨는데 금액이 그대로다
    expect(shownReady('a', van.row, NOW).reasons).toContain('내용을 고쳤는데 금액은 그대로예요');
    expect(edit(van.row, { rides: [{ ...van.row.rides[0], priceKRW: 262_000 }] }).row.reasons).toEqual(['GROUP']);
    expect(edit(filled(), { pax: 16, vehicle: 'sprinter' })).toMatchObject({ ok: false, code: 'CAP' });
  });
  it.each([['캐리어', { bags: 9 }, ['BAGS_MANY', 'PRICE_KEPT']], ['밤 시각', { rides: [{ ...ride(), time: '23:00' }] }, ['PRICE_KEPT']], ['내일', { rides: [{ ...ride(), date: '2027-01-12' }] }, ['SOON', 'PRICE_KEPT']], ['설 연휴', { rides: [{ ...ride(), date: '2027-02-08' }] }, ['HOLIDAY', 'PRICE_KEPT']], ['다른 곳', { rides: [{ ...ride(), to: 'Busan' }] }, ['PRICE_KEPT']]])('%s', (_name, more, want) => {
    expect(edit(filled(), more).row.reasons).toEqual(want);
  });
  it('이름만 고치면 걸리지 않고, 줄이면 옛 까닭이 사라진다', () => {
    expect(edit(filled(), { guestName: 'Mina Two' }).row.reasons).toEqual([]);
    expect(edit(filled({ pax: 9, vehicle: '', reasons: ['GROUP'], rides: [ride({ priceKRW: null })] }), { pax: 5, vehicle: 'staria_9', rides: [ride()] }).row.reasons).toEqual([]);
  });
});

describe('14 아직 안 나간 메일은 나간 것으로 적지 않는다', () => {
  const ID = 'inq-one';
  const QUOTE = `deposit_quotes/${autoQuoteId(ID)}`;
  async function pressed(row: Any = filled()) {
    const db = createFakeFirestore({ [`${AUTO_QUOTES}/${ID}`]: row, 'charter_inquiries/one': { name: 'Mina Test', email: 'guest@example.invalid', vehicle: 'tour_custom', status: 'new' } });
    const fail = async () => { throw Object.assign(new Error('x'), { preSend: true }); };
    const done = await sendReady(db, { id: ID, rev: 1 }, { now: () => NOW, uid: 'owner', by: 'owner', payEnv: 'sandbox', origin: 'https://cocotripkr.com', channels: { inquiry: ({ row: one, letter, by }: Any) => sendToInquiry(db, { row: one, letter, by, now: () => NOW, deliver: { send: fail } } as Any) } } as Any) as Any;
    const ends = (deliveryStatus: string, more: Any = {}) => { const old = db.__get('charter_inquiries/one'); db.__patch('charter_inquiries/one', { responseWorkflow: { ...old.responseWorkflow, deliveryStatus, ...more } }); return followRetries(db, NOW + 300_000); };
    return { db, done, ends };
  }
  async function admin(db: Any, input: Any = null) {
    db.__patch('admin_config/runtime_flags', { deposit_quote_enabled: true, auto_quote_ready_enabled: true });
    const handler = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'a', email: 'a@test.invalid' }), loadDb: async () => db, now: () => NOW + 60_000 } as Any);
    let text = '';
    await handler({ method: input ? 'POST' : 'GET', headers: {}, query: {}, body: input }, { writeHead: () => {}, end: (value: string) => { text = value; } });
    return JSON.parse(text);
  }
  it('다시 보내는 동안은 기다리는 견적이 아니고, 그만두거나 보냈다고 적을 수 없다', async () => {
    const { db, done, ends } = await pressed();
    expect(done).toMatchObject({ ok: true, later: true });
    expect(db.__get(QUOTE)).toMatchObject({ status: 'draft', sendWait: true });
    expect(db.__get(QUOTE).sentAtMs || null).toBeNull();
    expect(db.__get(`${AUTO_QUOTES}/${ID}`)).toMatchObject({ status: 'retrying' });
    expect(db.__get(`${AUTO_QUOTES}/${ID}`).guestName).toBeUndefined();
    const [shown] = (await admin(db)).quotes;
    expect(shown).toMatchObject({ status: 'draft', sendWait: true });
    for (const action of ['sent', 'cancel']) expect(await admin(db, { action, id: autoQuoteId(ID), rev: shown.rev })).toMatchObject({ ok: false, code: 'SEND_WAIT' });
    await ends('retryable');
    expect(db.__get(QUOTE)).toMatchObject({ status: 'draft', sendWait: true });
  });
  it.each([['sent', { status: 'sent', sentAtMs: NOW + 200_000 }, 'sent'], ['manual_required', { status: 'draft', sendFailed: true }, 'person'], ['outcome_unknown', { status: 'draft', maybeSent: true }, 'unknown']])('끝이 %s 이면 그대로 적는다', async (state, want, row) => {
    const { db, ends } = await pressed();
    await ends(state, { deliveredAtMs: NOW + 200_000 });
    expect(db.__get(QUOTE)).toMatchObject(want);
    expect(db.__get(QUOTE)).not.toHaveProperty('sendWait');
    expect(db.__get(`${AUTO_QUOTES}/${ID}`).status).toBe(row);
  });
  it('그사이 손님이 냈으면 받은 견적을 되돌리지 않고, 되물은 글은 되물은 것으로 끝난다', async () => {
    const paid = await pressed();
    paid.db.__patch(QUOTE, { status: 'paid' });
    await paid.ends('sent');
    expect(paid.db.__get(QUOTE).status).toBe('paid');
    const ask = await pressed(filled({ missing: [{ what: 'bags', date: '' }], bags: null }));
    expect(ask.done).toMatchObject({ ok: true, later: true, quoteId: '' });
    await ask.ends('sent');
    expect(ask.db.__get(`${AUTO_QUOTES}/${ID}`).status).toBe('asked');
  });
});

describe('15 들르는 곳마다 시간을 따로 적는다', () => {
  const made = (more: Any) => (quoteFrom(filled({ rides: [ride(more)] }), { nowMs: NOW }) as Any).quote;
  it('10분과 30분', () => {
    const quote = made({ stops: [{ name: 'Lotte Mart', ko: '롯데마트', minutes: 10 }, { name: 'Namdaemun', ko: '남대문', minutes: 30 }] });
    const text = (language: string) => letterOf({ ...quote, language }).guest.text;
    expect(text('en')).toContain('Stops: Lotte Mart (up to 10 minutes), Namdaemun (up to 30 minutes)');
    expect(text('ja')).toContain('Lotte Mart（10分まで）、Namdaemun（30分まで）');
    expect(text('zh')).toContain('Lotte Mart（最多10分钟），Namdaemun（最多30分钟）');
    expect(letterOf(quote).korean.text).toContain('들르는 곳: 롯데마트 (10분까지), 남대문 (30분까지)');
  });
  it('비행기가 아닌 도착을 비행기라고 하지 않는다', () => {
    expect(letterOf(made({ arrival: true })).guest.text).toContain('flight arrival 13:30');
    const train = letterOf(made({ arrival: true, from: 'Seoul station', fromKo: '서울역' }));
    expect(train.guest.text).toContain(', arrival 13:30');
    expect(train.guest.text + train.korean.text).not.toMatch(/flight|비행기/);
  });
});
