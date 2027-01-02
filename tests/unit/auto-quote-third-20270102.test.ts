// 두 번째 PC 검수(2027-01-02)의 11, 13, 14와 적어만 둔 것: 연락처, 고친 뒤의 판단, 아직 안 끝난 견적, 실제 연결 파일. 지어낸 것만 쓴다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import spec from '../../src/data/pricing_spec.json';
import { readDays, workOut } from '../../api/_shared/auto-quote-run.js';
import { hideContacts } from '../../api/_shared/auto-quote-hide.js';
import { editReady, readEdit, shownReady } from '../../api/_shared/auto-quote-send.js';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { NOW, reading } from '../helpers/auto-quote-inquiries';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ride = (more: Any = {}) => ({ date: '2027-01-20', time: '13:30', arrival: false, from: 'Incheon airport', to: 'Myeongdong', fromKo: '인천공항', toKo: '명동', stops: [], priceKRW: 131_000, lines: [], km: null, driveMinutes: null, found: [], ...more });
const filled = (more: Any = {}) => ({ schemaVersion: 1, status: 'ready', rev: 1, channel: 'inquiry', sourceId: 'one', caseId: '', sourceAtMs: NOW, createdAtMs: NOW, updatedAtMs: NOW, guestName: 'Mina Test', language: 'en', pax: 3, bags: 2, childSeats: 0, vehicle: 'staria_9', tour: null, asks: [], reasons: [], missing: [], rides: [ride()], ...more });
const edit = (row: Any, rides: Any[] = [], more: Any = {}) => {
  const got = readEdit(row, { guestName: row.guestName, pax: row.pax, bags: row.bags, vehicle: row.vehicle, rides: row.rides.map(({ date, time, from, to, priceKRW }: Any, i: number) => ({ date, time, from, to, priceKRW, ...rides[i] })), ...more }, NOW, spec) as Any;
  expect(got.ok).toBe(true);
  return got.row;
};
beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => { throw new Error('REAL_NETWORK_FORBIDDEN'); })); });
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('11 연락처는 AI 로 가지 않고, 호텔 이름은 지워지지 않는다', () => {
  it.each(['06.00.00.10.30', '06 12 34 56 78', '9123.4567', 'call 9123 4567.', 'call 9123-4567, thanks', '010.1234.5678', '0 9 1 2 3 4 5 6', '555 01 234', 'zero one zero, one two three four, five six seven eight', '공일공 일이삼사 오육칠팔', '一三八 一二三四 五六七八', 'ＴＥＬ ９１２３４５６７', 'mina at gmail dot com', 'mina88 (at) naver.com', 'IG: mina.travels', 'my Facebook is mina88', 'FB mina88', 'Zalo: 0912345678', 'discord mina_88'])('가린다: %s', (text) => {
    const got = hideContacts(text);
    expect(got).toMatch(/\[(phone|contact|email)\]/);
    expect(got).not.toMatch(/mina|\d{3}|three|삼사|三四/i);
  });
  it.each(['Our hotel is Skypark in Myeongdong', 'hotel: Skypark Myeongdong', 'The airline is Korean Air', 'Booked online: two rooms', 'We land at 10.30 - 12.30 on 2027-01-20', '01/20 - 01/25', '20 January 2027, 10:30, 4 people', '2027-01-20 10:00', '4 people 4 bags 2027'])('그대로 둔다: %s', (text) => { expect(hideContacts(text)).toBe(text); });
});

describe('11 연락처를 가리면서 같은 줄의 다른 말까지 지우지 않는다', () => {
  it.each([
    ['Name: Mina Test + 1 infant', 'Name: [name] + 1 infant'], ['Name: Mina Test, also need a car on January 25', 'Name: [name], also need a car on January 25'], ['Name: Mina Test', 'Name: [name]'], ['Name: Mina and baby', 'Name: [name] [more]'],
    ['WhatsApp: +65 9123 4567 (we also need the return on 25 Jan)', 'WhatsApp: [contact] (we also need the return on 25 Jan)'], ['Phone: +65 9123 4567 and please quote 2 vans', 'Phone: [contact] and please quote 2 vans'], ['Contact: +65 9123 4567 / 2 child seats please', 'Contact: [contact] / 2 child seats please'],
    ['お名前：テスト、他に乳児1名', 'お名前:[name]、他に乳児1名'], ['電話：090-1234-5678（25日の帰りも）', '電話:[contact](25日の帰りも)'], ['微信：mina88 25号还要送机', '微信:[contact] 25号还要送机'], ['姓名：王小明还有两个孩子', '姓名:[name] [more]'],
  ])('%s', (text, want) => { expect(hideContacts(text)).toBe(want); });
});

describe('13 고친 견적도 처음 읽은 것과 같은 눈으로 본다', () => {
  const what = (row: Any) => row.missing.map((item: Any) => item.what);
  it('서울만 적힌 공항 길이나 호텔이라고만 적힌 곳은 비어 있는 것이다', () => {
    expect(what(edit(filled(), [{ to: 'Seoul' }]))).toEqual(['to']);
    expect(what(edit(filled(), [{ to: 'our hotel' }]))).toEqual(['to']);
    expect(what(edit(filled({ rides: [ride({ from: 'Myeongdong', to: 'Gimpo airport' })] }), [{ from: 'Seoul' }]))).toEqual(['from']);
    expect(what(edit(filled(), [{ to: 'Hongdae' }]))).toEqual([]);
    expect(what(edit(filled({ rides: [ride({ from: 'Myeongdong', to: 'Busan' })] }), [{ from: 'Seoul' }]))).toEqual([]);
  });
  it('투어를 쉬는 날로 옮기면 다시 말하고, 여는 날로 옮기면 사라진다', () => {
    const tour = filled({ tour: { type: 'charter_dmz', start: '09:00', name: 'DMZ tour', ko: 'DMZ 투어' }, bags: null, rides: [ride({ date: '2027-01-27', time: '09:00', from: 'Myeongdong', to: '', priceKRW: 403_000 })] });
    const closed = edit(tour, [{ date: '2027-01-25' }]); // 월요일
    expect(closed.reasons).toEqual(expect.arrayContaining(['TOUR_CLOSED', 'PRICE_KEPT']));
    expect(edit(closed, [{ date: '2027-01-27' }]).reasons).not.toContain('TOUR_CLOSED');
  });
  const two = () => filled({ rides: [ride(), ride({ date: '2027-01-25', from: 'Myeongdong', to: 'Incheon airport' })] });
  it('첫 이동을 밤으로 바꾸고 둘째 금액만 고치면 첫 금액은 그대로라고 말한다', () => {
    const night = edit(two(), [{ time: '23:30' }, { priceKRW: 140_000 }]);
    expect(night.reasons).toEqual(['PRICE_KEPT']);
    expect(edit(night, [{ priceKRW: 157_000 }]).reasons).toEqual([]);
  });
  it('금액을 비웠다가 같은 값을 다시 넣어도, 다른 것을 고쳐도 말이 사라지지 않는다', () => {
    const night = edit(filled(), [{ time: '23:30' }]);
    const empty = edit(night, [{ priceKRW: null }]);
    expect(edit(empty, [{ priceKRW: 131_000 }]).reasons).toEqual(['PRICE_KEPT']);
    expect(edit(night, [], { guestName: 'Mina Two' }).reasons).toEqual(['PRICE_KEPT']);
    expect(edit(empty, [{ priceKRW: 157_000 }]).reasons).toEqual([]);
    expect(edit(two(), [{ priceKRW: 140_000 }], { pax: 5 }).reasons).toEqual(['PRICE_KEPT']); // 사람이 늘면 모든 이동의 값을 다시 본다
  });
});

describe('14 아직 안 끝난 견적도 그날의 예약으로 센다', () => {
  const quote = (more: Any) => ({ status: 'draft', days: [{ date: '2027-01-20' }], ...more });
  const busy = async (more: Any) => (await readDays(createFakeFirestore({ 'deposit_quotes/other': quote(more) }), ['2027-01-20'], NOW, 'mine') as Any).busy;
  it.each([['보낸 것', { status: 'sent' }, true], ['다시 보내는 중', { sendWait: true }, true], ['갔는지 모르는 것', { maybeSent: true }, true], ['쓰다 만 것', {}, false], ['못 나간 것', { sendFailed: true }, false], ['그만둔 것', { status: 'canceled', maybeSent: true }, false], ['기한이 지난 것', { sendWait: true, payByMs: NOW - 1 }, false]])('%s', async (_name, more, want) => { expect(await busy(more)).toEqual(want ? ['2027-01-20'] : []); });
});

describe('고친 시각과 금액이면 밤 요금의 말도 그 시각을 따른다', () => {
  const words = (row: Any) => shownReady('one', row, NOW).letter!.korean;
  const night = filled({ rides: [ride({ time: '22:30', priceKRW: 157_200, lines: [{ key: 'night', krw: 26_200 }] })] });
  it('밤에서 낮으로 고치면 밤 요금을 말하지 않고, 낮에서 밤으로 고치면 말한다', () => {
    expect(words(night)).toMatch(/야간|밤/);
    expect(words(edit(night, [{ time: '14:00' }]))).not.toMatch(/야간|밤/);
    expect(words(edit(night, [{ priceKRW: 160_000 }]))).toMatch(/야간|밤/);
    expect(words(edit(filled(), [{ time: '22:30', priceKRW: 157_200 }]))).toMatch(/야간|밤/);
  });
});

describe('글을 다 읽지 못했거나 이름이 글에 있을 때', () => {
  const TEXT = 'How much is a van from Incheon airport to Myeongdong on January 20, 2027? Pickup at 10:00, 4 people, 4 suitcases.';
  const work = (text: string, more: Any = {}) => workOut({ db: createFakeFirestore({}), text, guestName: 'Mina Test', quoteId: 'q', spec, flags: { transferEnabled: true, discountV2: true }, nowMs: NOW, recordUsage: () => {},
    createModel: async () => ({ generateContent: async () => ({ response: { text: () => JSON.stringify(reading({ trips: [{ date: { value: '2027-01-20', words: 'January 20, 2027' }, time: { value: '10:00', kind: 'pickup', words: '10:00' }, from: { words: 'Incheon airport' }, to: { words: 'Myeongdong' }, stops: [] }], people: { adults: [], children: [], total: [{ count: 4, words: '4 people' }] }, bags: [{ count: 4, words: '4 suitcases' }] })) } }) }), ...more } as Any) as Any;
  it('보낸 사람의 이름은 모르는 말이 아니고, 다른 이름은 모르는 말이다', async () => {
    expect(await work(`${TEXT}\nMina Test`)).toMatchObject({ act: 'auto' });
    expect((await work(`${TEXT}\nTom Other`)).act).toBe('press');
  });
  it.each(['Name: Mina Test + 1 infant', 'Name: Mina Test, also need a car on January 25 back to the airport', 'WhatsApp: +65 9123 4567 (we also need the return on 25 Jan)', 'Phone: +65 9123 4567 and please quote 2 vans', 'WhatsApp: +65 9123 4567. Please stop at Hongdae on the way'])('이름이나 번호 뒤에 이어 쓴 말이 있으면 눌러 보낸다: %s', async (line) => { expect((await work(`${TEXT}\n${line}`)).act).toBe('press'); });
  it('이름과 번호만 적은 줄은 그대로 나간다', async () => { expect((await work(`${TEXT}\nName: Mina Test\nWhatsApp: +65 9123 4567`)).act).toBe('auto'); });
  it('4천 자가 넘는 글은 뒤를 못 읽었다고 적는다', async () => { expect((await work(`${TEXT}\n${'Hello '.repeat(900)}We also need a bus.`)).reasons).toContain('LONG'); });
});

describe('실제 연결 파일', () => {
  it('메일, WhatsApp, 지도, AI 에 잇는 파일이 열리고, 열쇠가 없으면 보내지 못하는 것으로 답한다', async () => {
    const live = await import('../../api/_shared/auto-quote-live.js') as Any;
    expect(Object.keys(live.pricingSpec()).length).toBeGreaterThan(10);
    expect(Object.keys(live.readyDeps({ db: {}, env: {} }))).toEqual(expect.arrayContaining(['spec', 'flags', 'readMail', 'createModel', 'searchPlaces', 'drive', 'alert']));
    const channels = live.replyChannels({}, { env: {} });
    expect([channels.email.ready, channels.whatsapp.ready, typeof channels.inquiry]).toEqual([false, false, 'function']);
  });
  it('컨트롤에서 고치기를 누르면 가격표까지 읽어 저장한다', async () => {
    const row = filled();
    const db = createFakeFirestore({ 'auto_quotes/inq-one': row, 'admin_config/runtime_flags': { deposit_quote_enabled: true } });
    const handler = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'a', email: 'a@test.invalid' }), loadDb: async () => db, now: () => NOW } as Any);
    let text = '';
    await handler({ method: 'POST', headers: {}, query: {}, body: { action: 'ready-edit', id: 'inq-one', rev: 1, quote: { guestName: 'Mina Test', pax: 3, bags: 2, vehicle: 'staria_9', rides: [{ date: '2027-01-20', time: '23:30', from: 'Incheon airport', to: 'Myeongdong', priceKRW: 131_000 }] } } }, { writeHead: () => {}, end: (value: string) => { text = value; } });
    expect(JSON.parse(text)).toMatchObject({ ok: true, ready: { rev: 2 } });
    expect(shownReady('inq-one', db.__get('auto_quotes/inq-one'), NOW).reasons).toEqual(['내용을 고쳤는데 금액은 그대로예요']);
  });
  it('옛 판으로 고치면 받지 않는다', async () => { expect(await editReady(createFakeFirestore({ 'auto_quotes/a': filled({ rev: 3 }) }), { id: 'a', rev: 1, quote: {} } as Any, { nowMs: NOW, by: 'x', spec } as Any)).toMatchObject({ ok: false }); });
});
