// 견적과 되묻기를 저절로 보내기, 결제 직전의 날짜 확인 (2027-01-02). 손님은 모두 지어냈고 밖으로 나가는 것은 없다.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_REPLIES } from '../../api/_shared/auto-reply-center.js';
import { AUTO_SEND, createAutoSend, replyByItself } from '../../api/_shared/auto-quote-auto.js';
import { AUTO_QUOTES, autoQuoteId, readyQuotes } from '../../api/_shared/auto-quote-run.js';
import { payRows } from '../../api/_shared/auto-quote-letter.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS, externalInboxReplyDocId } from '../../api/_shared/external-inbox-reply-workflow.js';
import { createQuotePay } from '../../api/_shared/quote-pay.js';
import { daysFree } from '../../api/_shared/quote-pay-live.js';
import { RUNTIME_FLAG_KEYS } from '../../api/_shared/runtime-flags.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { INQUIRIES, NOW } from '../helpers/auto-quote-inquiries';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const SPEC = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8'));
const MIN = 60_000;
const FLAG_DOC = 'admin_config/runtime_flags';
const FLAGS = { auto_quote_ready_enabled: true, auto_quote_send_enabled: true, deposit_quote_enabled: true, quote_pay_enabled: true };
const MAIL = 'a'.repeat(64);
const MESSAGE = `external_inbox_messages/${MAIL}`;
const QUOTE = `deposit_quotes/${autoQuoteId(MAIL)}`;
const row = (id: string) => INQUIRIES.find((item) => item.id.startsWith(id))!;
const mailDoc = (more: Any = {}) => ({ channel: 'email', accountId: 'company@example.invalid', providerMessageId: 'mail123', providerThreadId: 'thread123', sourceAtMs: NOW - 6 * MIN, receivedAtMs: NOW - 5 * MIN, subject: 'Airport pickup January 20', text: 'Hello', kind: 'email', caseId: 'case1',
  gmailReply: { contextVerified: true, recipient: 'guest@example.invalid', references: [], subject: 'Airport pickup January 20' }, ...more });
const HEADERS = [{ name: 'From', value: 'Mina Test <guest@example.invalid>' }, { name: 'To', value: 'cocotripkr@gmail.com' }, { name: 'Authentication-Results', value: 'mx.google.com; dkim=pass header.i=@example.invalid; spf=pass smtp.mailfrom=guest@example.invalid; dmarc=pass header.from=example.invalid' }];
const mailText = (text: string, more: Any = {}) => ({ text, whole: text, cut: false, below: '', differs: false, hasAttachment: false, unclear: false, labelIds: ['INBOX'], headers: HEADERS, ...more });
const body = (item: Any) => item.text.slice(item.text.indexOf('\n') + 1);
const OK = { status: 'provider_accepted', receiptVerified: true, providerMessageId: 'receipt.synthetic' };

function world(seed: Any = {}, flags: Any = {}) { return createFakeFirestore({ [FLAG_DOC]: { ...FLAGS, ...flags }, [MESSAGE]: mailDoc(), ...seed }); }
async function run(db: Any, { item = row('1 '), mail = undefined as Any, now = NOW, answer = OK as Any, openDate = '2027-01-11', alone = async () => true, payEnv = 'sandbox' as Any, limits = AUTO_SEND, inquiry = 'sent', ...more }: Any = {}) {
  if (!more.readMail && db.__get(MESSAGE) && !state(db)) db.__patch(MESSAGE, { subject: item.text.split('\n')[0] });
  const sent: Any[] = [];
  const send = vi.fn(async (payload: Any) => { sent.push(payload); if (answer instanceof Error) throw answer; return { ...answer }; });
  const clock = () => now;
  const resolve = async (_tx: Any, { channel }: Any) => ({ channel, recipient: 'guest@example.invalid' });
  const by = (job: Any) => replyByItself({ db, ...job, resolve, send, now: clock } as Any);
  const auto = createAutoSend({ db, now: clock, alone, payEnv, origin: 'https://cocotripkr.com', openDate, limits, channels: { email: by, whatsapp: by, inquiry: async ({ letter }: Any) => { sent.push(letter); return { result: inquiry }; } } } as Any);
  const alert = vi.fn(async () => true);
  const on = (key: string) => db.collection('admin_config').doc('runtime_flags').get().then((snap: Any) => snap.data()?.[key] === true);
  const generateContent = async () => ({ response: { text: () => JSON.stringify(item.read), candidates: [{ finishReason: 'STOP' }] } });
  const result = await readyQuotes({ db, isOn: on, now: clock, spec: SPEC, flags: { transferEnabled: true, discountV2: true }, readMail: async () => mail || mailText(body(item)), createModel: async () => ({ modelId: 'fake', generateContent }), searchPlaces: async () => null, drive: async () => null, alert, auto, ...more } as Any);
  return { result, sent, alert, auto };
}
const state = (db: Any, id = MAIL) => db.__get(`${AUTO_QUOTES}/${id}`)?.status;

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => { throw new Error('REAL_NETWORK_FORBIDDEN'); })); vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('모두 꺼진 채로 나간다', () => {
  it('새 스위치는 기본 꺼짐이고, 시행일이 비어 있어 켜도 나가지 않는다', async () => {
    expect([RUNTIME_FLAG_KEYS.auto_quote_ready_enabled, RUNTIME_FLAG_KEYS.auto_quote_send_enabled, RUNTIME_FLAG_KEYS.auto_quote_address_enabled].map((flag) => flag.default)).toEqual([false, false, false]);
    expect(AUTO_SEND.openDate).toBe('');
    const db = world();
    const { sent } = await run(db, { openDate: AUTO_SEND.openDate });
    expect([sent.length, state(db)]).toEqual([0, 'ready']);
  });
  it.each(['auto_quote_send_enabled', 'quote_pay_enabled'])('%s 가 꺼지면 채우기만 한다', async (key) => {
    const db = world({}, { [key]: false });
    const { sent } = await run(db);
    expect([sent.length, state(db)]).toEqual([0, 'ready']);
  });
  it('모두 멈추기가 켜져 있으면 나가지 않는다', async () => {
    const db = world({}, { auto_reply_paused: true });
    expect((await run(db)).sent).toHaveLength(0);
  });
  it('시행일 전에 온 글에는 나가지 않는다', async () => {
    const db = world();
    const { sent } = await run(db, { openDate: '2027-01-12' });
    expect([sent.length, state(db)]).toEqual([0, 'ready']);
  });
});

describe('저절로 나가는 것', () => {
  it('조건이 모두 맞으면 견적과 링크가 한 번 나가고, 봇의 답으로 적힌다', async () => {
    const db = world();
    const { sent, result, alert } = await run(db);
    expect(result).toMatchObject({ read: 1, sent: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('https://cocotripkr.com/quote');
    expect(sent[0].text).toContain('131,000');
    expect(sent[0].text).toContain('worked out automatically');
    expect(db.__get(QUOTE)).toMatchObject({ status: 'sent', auto: true, createdBy: 'auto-quote', guestEmail: 'guest@example.invalid' });
    expect(db.__get(`${AUTO_QUOTES}/${MAIL}`)).toMatchObject({ status: 'sent', auto: true });
    const mark = db.__get(`${AUTO_REPLIES}/${MAIL}`);
    expect(mark).toMatchObject({ status: 'sent', sentMessageId: 'receipt.synthetic', needsStaff: false, channel: 'email' });
    expect(`${mark.text}${mark.textKo}`).not.toContain('https://');
    expect(alert).toHaveBeenCalledTimes(1);
    expect((await run(db)).sent).toHaveLength(0);
  });
  it('빠진 것이 있으면 한 번만 되묻고, 값과 링크와 취소 이야기는 없다', async () => {
    const db = world();
    const { sent } = await run(db, { item: row('5 ') });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).not.toMatch(/https?:|KRW|cancel/i);
    expect(sent[0].text).toContain('sent automatically');
    expect([state(db), db.__get(QUOTE)]).toEqual(['asked', undefined]);
    // 그 답장: 견적까지 저절로. 되묻기와 견적은 저마다 하루 한 번이다.
    const reply = 'f'.repeat(64);
    db.__set(`external_inbox_messages/${reply}`, mailDoc({ subject: 'Re: DMZ tour', sourceAtMs: NOW + 5 * MIN, receivedAtMs: NOW + 5 * MIN, providerMessageId: 'reply1', gmailReply: { contextVerified: true, recipient: 'guest@example.invalid', references: ['<a@example.invalid>'], subject: 'Re: DMZ tour' } }));
    const texts: Any = { mail123: mailText(body(row('5 '))), reply1: mailText('Our hotel is in Myeongdong.', { headers: [...HEADERS, { name: 'In-Reply-To', value: '<a@example.invalid>' }] }) };
    const next = await run(db, { item: row('5-2'), now: NOW + 7 * MIN, readMail: async (data: Any) => texts[data.providerMessageId] });
    expect(next.sent).toHaveLength(1);
    expect(next.sent[0].text).toContain('403,000');
  });
});

describe('나가지 않고 눌러 보낼 것으로 남는 것', () => {
  const stays = async (options: Any, seed: Any = {}) => { const db = world(seed); const { sent } = await run(db, options); return [sent.length, state(db)]; };
  it.each(INQUIRIES.filter((item) => item.act === 'press' && !['15', '17'].includes(item.id.slice(0, 2))).map((item) => [item.id, item]))('%s', async (_id, item: Any) => {
    const [count] = await stays({ item });
    expect(count).toBe(0);
  });
  it.each([
    ['보낸 사람이 확인되지 않음', { mail: mailText(body(row('1 ')), { headers: HEADERS.slice(0, 2) }) }], ['함께 받은 사람이 있음', { mail: mailText(body(row('1 ')), { headers: [...HEADERS, { name: 'Cc', value: 'b@example.invalid' }] }) }],
    ['첨부가 있음', { mail: mailText(body(row('1 ')), { hasAttachment: true }) }], ['링크가 있음', { mail: mailText(`${body(row('1 '))}\nhttps://x.invalid/a`) }], ['서명 아래에 더 쓴 말이 있음', { mail: mailText(body(row('1 ')), { below: 'Also, can you book a restaurant?' }) }],
    ['메일함의 대화에 다른 글이 있음', { alone: async () => false }], ['결제 환경을 모름', { payEnv: null }], ['하루 한도', { limits: { day: 0, month: 300 } }],
  ])('%s', async (_name, options) => expect(await stays(options)).toEqual([0, 'ready']));
  it('그날 다른 예약이 있거나, 담당자가 그 대화에서 답을 쓰고 있으면 나가지 않는다', async () => {
    expect(await stays({}, { 'bookings/x': { tourDate: '2027-01-20', status: 'confirmed' } })).toEqual([0, 'ready']);
    const other = 'e'.repeat(64);
    expect(await stays({}, { [`external_inbox_messages/${other}`]: mailDoc({ sourceAtMs: NOW - 60 * 60 * MIN, receivedAtMs: NOW - 60 * 60 * MIN }), [`${EXTERNAL_INBOX_REPLY_WORKFLOWS}/${externalInboxReplyDocId({ channel: 'email', messageId: other })}`]: { status: 'draft' } })).toEqual([0, 'ready']);
  });
  it('같은 손님께 하루에 견적은 한 번뿐이다', async () => {
    const db = world();
    await run(db);
    const second = 'b'.repeat(64);
    db.__set(`external_inbox_messages/${second}`, mailDoc({ caseId: 'case2', providerMessageId: 'mail2', sourceAtMs: NOW + MIN, receivedAtMs: NOW + MIN }));
    const { sent } = await run(db, { item: row('2 '), now: NOW + 5 * MIN });
    expect([sent.length, state(db, second)]).toEqual([0, 'ready']);
  });
  it('주소로 잰 길은 그 스위치까지 켜야 나간다', async () => {
    const item = row('3 해운대에서 홍천, 주소 스위치 켬');
    const spots = [{ title: '해운대', lat: 35.163, lng: 129.163 }, { title: '비발디파크', lat: 37.645, lng: 127.683 }];
    const options = { item, searchPlaces: async (query: string) => [/비발디|Vivaldi/.test(query) ? spots[1] : spots[0]], drive: async () => ({ km: 385, minutes: 290 }) };
    const off = world();
    expect([(await run(off, options)).sent.length, state(off)]).toEqual([0, 'ready']);
    const on = world({}, { auto_quote_address_enabled: true });
    const { sent } = await run(on, options);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('583,350');
  });
  it('사이트 문의는 로그인으로 확인된 주소에만', async () => {
    const form = (ok: boolean) => ({ name: 'Mina Test', email: 'guest@example.invalid', vehicle: 'tour_custom', language: 'en', details: body(row('1 ')), createdAt: new Date(NOW - 5 * MIN), recipientVerifiedForAutoAck: ok });
    for (const ok of [true, false]) {
      const db = createFakeFirestore({ [FLAG_DOC]: FLAGS, 'charter_inquiries/one': form(ok) });
      const { sent } = await run(db);
      expect([sent.length, state(db, 'inq-one')]).toEqual(ok ? [1, 'sent'] : [0, 'ready']);
    }
  });
});

describe('보낸 결과를 모를 때', () => {
  it('다시 보내지 않고, 견적과 봇의 기록에 모른다고 남는다', async () => {
    const db = world();
    const { sent } = await run(db, { answer: new Error('socket') });
    expect(sent).toHaveLength(1);
    expect([state(db), db.__get(QUOTE).maybeSent, db.__get(`${AUTO_REPLIES}/${MAIL}`).status]).toEqual(['unknown', true, 'unknown']);
    expect((await run(db)).sent).toHaveLength(0);
  });
  it('안 나간 것이 확실하면 눌러 보낼 것으로 남고, 그 손님의 하루 한 번도 돌려준다', async () => {
    const db = world();
    await run(db, { answer: { status: 'failed_pre_send', preSendVerified: true } });
    expect([state(db), db.__get(QUOTE)]).toEqual(['ready', undefined]);
    expect(Object.entries(db.__dump()).filter(([path]) => path.startsWith('inquiry_auto_ack_recipients/')).every(([, mark]: Any) => mark.reservedAtMs === 0)).toBe(true);
  });
});

describe('다 읽지 못한 글은 저절로 나가지 않는다', () => {
  const talk = (texts: string[]) => Object.fromEntries(texts.map((text, i) => [`external_inbox_messages/${String(i).padStart(64, 'b')}`, { channel: 'whatsapp', accountId: 'wa', providerMessageId: `wa${i}`, sourceAtMs: NOW - 60 * MIN + i * MIN, receivedAtMs: NOW - 60 * MIN + i * MIN, text, kind: 'text', caseId: 'talk1' }]));
  async function chat(texts: string[]) {
    const db = createFakeFirestore({ [FLAG_DOC]: FLAGS, ...talk(texts) });
    const id = String(texts.length - 1).padStart(64, 'b');
    const done = await run(db);
    return { ...done, db, row: db.__get(`${AUTO_QUOTES}/${id}`) };
  }
  const ask = body(row('1 '));
  const hello = (count: number) => Array.from({ length: count }, () => 'Hello');
  it('WhatsApp 글이 12개까지면 나가고, 13개면 앞 글을 못 봤으니 눌러 보낸다', async () => {
    const twelve = await chat([...hello(11), ask]);
    expect([twelve.sent.length, twelve.row.status]).toEqual([1, 'sent']);
    const more = await chat([...hello(12), ask]);
    expect([more.sent.length, more.row.status, more.row.reasons]).toEqual([0, 'ready', ['LONG']]);
  });
  it('WhatsApp 글이 4,000자를 넘어 잘려도', async () => {
    const long = await chat([ask, 'thank you '.repeat(420)]);
    expect([long.sent.length, long.row?.status, long.row?.reasons]).toEqual([0, 'ready', expect.arrayContaining(['LONG'])]);
  });
  it('WhatsApp 으로 나눠 쓴 글의 앞부분이 처리방침 시행일보다 먼저 왔으면 눌러 보낸다', async () => {
    const split = async (firstAt: number) => {
      const seed: Any = talk(['Hello', ask]);
      const [first] = Object.keys(seed);
      seed[first].sourceAtMs = firstAt; seed[first].receivedAtMs = firstAt;
      const db = createFakeFirestore({ [FLAG_DOC]: FLAGS, ...seed });
      const { sent } = await run(db);
      return [sent.length, db.__get(`${AUTO_QUOTES}/${'1'.padStart(64, 'b')}`).status];
    };
    const opens = Date.parse('2027-01-11T00:00:00+09:00');
    expect(await split(opens - 1)).toEqual([0, 'ready']);
    expect(await split(opens)).toEqual([1, 'sent']);
  });
  it('사이트 문의도 4,000자를 넘으면', async () => {
    const db = createFakeFirestore({ [FLAG_DOC]: FLAGS, 'charter_inquiries/one': { name: 'Mina Test', email: 'guest@example.invalid', vehicle: 'tour_custom', language: 'en', details: `${ask}\n${'thank you '.repeat(420)}`, createdAt: new Date(NOW - 5 * MIN), recipientVerifiedForAutoAck: true } });
    const { sent } = await run(db);
    expect([sent.length, db.__get(`${AUTO_QUOTES}/inq-one`).reasons]).toEqual([0, expect.arrayContaining(['LONG'])]);
  });
});

describe('저절로 보낸 메일이 막혀 다시 보내는 중일 때', () => {
  it('보냈다고 알리지 않고, 끝이 났을 때 한 번 알린다', async () => {
    for (const [state_, end] of [['sent', { status: 'sent', auto: true }], ['manual_required', { status: 'person', sendFailed: true }]] as Any[]) {
      const db = createFakeFirestore({ [FLAG_DOC]: FLAGS, 'charter_inquiries/one': { name: 'Mina Test', email: 'guest@example.invalid', vehicle: 'tour_custom', language: 'en', details: body(row('1 ')), createdAt: new Date(NOW - 5 * MIN), recipientVerifiedForAutoAck: true } });
      const first = await run(db, { inquiry: 'later' });
      expect([first.result.sent, first.alert.mock.calls.length, state(db, 'inq-one'), db.__get(`deposit_quotes/${autoQuoteId('inq-one')}`).status]).toEqual([0, 0, 'retrying', 'draft']);
      db.__patch('charter_inquiries/one', { responseWorkflow: { deliveryStatus: state_ }, status: state_ === 'sent' ? 'responded' : 'new' });
      const second = await run(db, { now: NOW + 5 * MIN });
      expect(second.alert.mock.calls).toEqual([[{ id: 'inq-one', once: 'inq-one-end' }]]);
      expect(db.__get(`${AUTO_QUOTES}/inq-one`)).toMatchObject(end);
      expect((await run(db, { now: NOW + 10 * MIN })).alert).not.toHaveBeenCalled();
    }
  });
});

describe('결제 직전에 그날을 다시 본다', () => {
  async function paying(more: Any = {}, hooks: Any = {}) {
    let clock = NOW + 60 * MIN;
    const db = world();
    await run(db);
    db.__patch(QUOTE, more);
    const link = `${autoQuoteId(MAIL)}.${db.__get(QUOTE).payKey}`;
    const told: string[] = [];
    const paypal = { create: vi.fn(async () => 'ORDER000001'), lookup: vi.fn(async () => null), capture: vi.fn(), captured: vi.fn(), refund: vi.fn() };
    const pay = createQuotePay({ db, env: 'sandbox', paypal, stamp: () => 0, now: () => clock, tell: async (kind: string) => { told.push(kind); return true; }, daysFree: async (id: string, quote: Any) => { const free = await daysFree(db, id, quote); await hooks.looked?.(); return free; } } as Any);
    return { db, link, pay, paypal, told, pass: (ms: number) => { clock += ms; } };
  }
  it('비어 있으면 주문을 만들고, 그사이 예약이 들어왔으면 만들지 않고 한 번만 알린다', async () => {
    const open = await paying();
    expect(await open.pay.order(open.link, true)).toMatchObject({ state: 'open', orderID: 'ORDER000001' });
    const full = await paying();
    full.db.__set('bookings/other', { tourDate: '2027-01-20', status: 'confirmed' });
    expect(await full.pay.order(full.link, true)).toEqual({ state: 'held' });
    expect(await full.pay.order(full.link, true)).toEqual({ state: 'held' });
    expect([full.paypal.create.mock.calls.length, full.told]).toEqual([0, ['held']]);
    full.db.__patch(QUOTE, { daysOk: true });
    expect(await full.pay.order(full.link, true)).toMatchObject({ state: 'open' });
  });
  it('결제 창을 연 뒤에 그날이 찼거나 다른 창에서 멈췄으면 청구하지 않는다', async () => {
    const orderID = 'ORDER000001';
    const full = await paying();
    expect(await full.pay.order(full.link, true)).toMatchObject({ state: 'open', orderID });
    full.db.__set('bookings/other', { tourDate: '2027-01-20', status: 'confirmed' });
    expect(await full.pay.capture(full.link, orderID)).toEqual({ state: 'held' });
    expect(await full.pay.capture(full.link, orderID)).toEqual({ state: 'held' });
    expect([full.paypal.capture.mock.calls.length, full.told, full.db.__get(QUOTE).pay.state]).toEqual([0, ['held'], 'open']);
    // 달력을 못 읽어도 청구하지 않고, 사람이 괜찮다고 하면 청구한다
    const blind = await paying();
    await blind.pay.order(blind.link, true);
    const real = blind.db.collection.bind(blind.db);
    const broken = vi.spyOn(blind.db, 'collection').mockImplementation(((name: string) => { if (name === 'bookings') throw new Error('down'); return real(name); }) as Any);
    expect(await blind.pay.capture(blind.link, orderID)).toEqual({ state: 'busy' });
    expect(blind.paypal.capture).not.toHaveBeenCalled();
    broken.mockRestore();
    full.db.__patch(QUOTE, { daysOk: true });
    full.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    await full.pay.capture(full.link, orderID);
    expect(full.paypal.capture).toHaveBeenCalledTimes(1);
  });
  const ORDER = 'ORDER000001';
  it('한 번 멈춘 견적도 날짜가 다시 비면, 손님이 승인한 대로 낼 수 있다', async () => {
    const one = await paying();
    await one.pay.order(one.link, true);
    one.db.__set('bookings/other', { tourDate: '2027-01-20', status: 'confirmed' });
    expect(await one.pay.capture(one.link, ORDER)).toEqual({ state: 'held' });
    one.pass(MIN);
    one.db.__patch('bookings/other', { status: 'canceled' });
    one.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    one.paypal.lookup.mockResolvedValue({ id: ORDER, status: 'APPROVED', purchase_units: [] } as Any);
    expect(await one.pay.order(one.link, true)).toMatchObject({ state: 'open' });
    await one.pay.capture(one.link, ORDER);
    expect([one.paypal.capture.mock.calls.length, one.db.__get(QUOTE).heldAtMs]).toEqual([1, null]);
  });
  it('이 창이 달력을 본 뒤에 다른 창에서 멈췄으면 청구하지 않는다', async () => {
    const hooks: Any = {};
    const one = await paying({}, hooks);
    await one.pay.order(one.link, true);
    hooks.looked = () => { one.pass(1000); one.db.__patch(QUOTE, { heldAtMs: NOW + 60 * MIN + 500 }); };
    expect(await one.pay.capture(one.link, ORDER)).toEqual({ state: 'held' });
    expect(one.paypal.capture).not.toHaveBeenCalled();
  });
  it('달력을 보는 사이 다른 창에서 이미 냈으면 멈췄다고 하지 않는다', async () => {
    const hooks: Any = {};
    const one = await paying({}, hooks);
    await one.pay.order(one.link, true);
    one.db.__set('bookings/other', { tourDate: '2027-01-20', status: 'confirmed' });
    hooks.looked = () => one.db.__patch(QUOTE, { status: 'paid', depositAtMs: NOW, pay: { ...one.db.__get(QUOTE).pay, state: 'paid' } });
    const got = await one.pay.capture(one.link, ORDER) as Any;
    expect(got.state).not.toBe('held');
    expect([one.db.__get(QUOTE).heldAtMs, one.told, one.paypal.capture.mock.calls.length]).toEqual([undefined, [], 0]);
  });
  it('그날을 보지 못한 창은, 그사이 주문이 다시 열려도 청구하지 않는다', async () => {
    const one = await paying();
    await one.pay.order(one.link, true);
    const pay = one.db.__get(QUOTE).pay;
    one.db.__patch(QUOTE, { pay: { ...pay, state: 'charging', tries: 1, chargingAtMs: NOW } });
    const real = one.db.runTransaction.bind(one.db);
    vi.spyOn(one.db, 'runTransaction').mockImplementationOnce(((work: Any) => { one.db.__patch(QUOTE, { pay: { ...pay, state: 'open', tries: 1, declinedTry: 1, chargingAtMs: NOW } }); return real(work); }) as Any);
    expect(await one.pay.capture(one.link, ORDER)).toEqual({ state: 'busy' });
    expect(one.paypal.capture).not.toHaveBeenCalled();
  });
  it('두 손님이 같은 날을 같은 순간에 내면 한 사람만 청구하고, 거절되면 그날을 바로 놓는다', async () => {
    const one = await paying();
    await one.pay.order(one.link, true);
    const other = `q${'d'.repeat(32)}`;
    one.db.__set(`deposit_quotes/${other}`, { ...one.db.__get(QUOTE), pay: { ...one.db.__get(QUOTE).pay, orderID: 'ORDER000002' } });
    const otherLink = `${other}.${one.db.__get(QUOTE).payKey}`;
    let second: Any;
    one.paypal.capture.mockImplementationOnce((async () => { second = await one.pay.capture(otherLink, 'ORDER000002'); return { status: 422, body: { details: [{ issue: 'INSTRUMENT_DECLINED' }] }, parseError: false }; }) as Any);
    expect(await one.pay.capture(one.link, ORDER)).toEqual({ state: 'declined' });
    expect([second, one.paypal.capture.mock.calls.length]).toEqual([{ state: 'busy' }, 1]);
    one.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    await one.pay.capture(otherLink, 'ORDER000002');
    expect(one.paypal.capture).toHaveBeenCalledTimes(2);
  });
  it('카드가 거절되면 90초를 기다리지 않고 바로 다시 낼 수 있다', async () => {
    const { db, link, pay, paypal } = await paying();
    const orderID = 'ORDER000001';
    paypal.lookup.mockResolvedValue({ id: orderID, status: 'APPROVED', purchase_units: [] } as Any);
    const declined = { status: 422, body: { details: [{ issue: 'INSTRUMENT_DECLINED' }] }, parseError: false };
    expect(await pay.order(link, true)).toMatchObject({ state: 'open', orderID });
    paypal.capture.mockResolvedValueOnce(declined as Any);
    expect(await pay.capture(link, orderID)).toEqual({ state: 'declined' });
    expect(await pay.order(link, true)).toEqual({ state: 'open', orderID }); // 같은 주문이라 두 번 받을 수 없다
    paypal.capture.mockResolvedValueOnce(declined as Any);
    expect(await pay.capture(link, orderID)).toEqual({ state: 'declined' });
    expect(await pay.order(link, true)).toEqual({ state: 'open', orderID });
    // 그날이 그사이 찼으면 거절된 뒤에도 막는다
    db.__set('bookings/other', { tourDate: '2027-01-20', status: 'confirmed' });
    expect(await pay.order(link, true)).toEqual({ state: 'held' });
    expect([paypal.create.mock.calls.length, paypal.capture.mock.calls.map((call: Any[]) => call[1])]).toEqual([1, [1, 2]]);
  });
  it('앞 청구의 답을 모르면, 그 뒤 것이 거절돼도 90초는 기다린다', async () => {
    const { link, pay, paypal } = await paying();
    const orderID = 'ORDER000001';
    paypal.lookup.mockResolvedValue({ id: orderID, status: 'APPROVED', purchase_units: [] } as Any);
    await pay.order(link, true);
    paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    await pay.capture(link, orderID);
    expect(await pay.order(link, true)).toEqual({ state: 'busy' });
    paypal.capture.mockResolvedValueOnce({ status: 422, body: { details: [{ issue: 'INSTRUMENT_DECLINED' }] }, parseError: false } as Any);
    await pay.capture(link, orderID);
    expect(await pay.order(link, true)).toEqual({ state: 'busy' });
  });
  it('첫 차가 떠난 견적은 "그날 괜찮아요" 로도 다시 열지 못한다', async () => {
    const { createAdminQuotesHandler } = await import('../../api/admin-quotes.js');
    const one = await paying({ heldAtMs: NOW });
    const allow = async (nowMs: number) => {
      let text = '';
      const handler = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'a', email: 'a@test.invalid' }), loadDb: async () => one.db, now: () => nowMs } as Any);
      await handler({ method: 'POST', headers: {}, query: {}, body: { action: 'allow', id: autoQuoteId(MAIL), rev: one.db.__get(QUOTE).rev } } as Any, { writeHead: () => undefined, end: (value: string) => { text = value; }, setHeader: () => undefined } as Any);
      return JSON.parse(text);
    };
    expect(await allow(Date.parse('2027-01-20T23:00:00+09:00'))).toMatchObject({ ok: false, code: 'LATE' });
    expect(one.db.__get(QUOTE).daysOk).toBeUndefined();
    expect(await allow(NOW)).toMatchObject({ ok: true });
  });
  it('막은 날과, 달력을 읽지 못할 때', async () => {
    const blocked = await paying();
    blocked.db.__set('calendar_blocks/x', { date: '2027-01-20' });
    expect(await blocked.pay.order(blocked.link, true)).toEqual({ state: 'held' });
    const broken = await paying();
    const real = broken.db.collection;
    broken.db.collection = ((name: string) => { if (name === 'bookings') throw new Error('down'); return real(name); }) as Any;
    expect(await broken.pay.order(broken.link, true)).toEqual({ state: 'busy' });
    expect(broken.paypal.create).not.toHaveBeenCalled();
  });
  it('손으로 만든 견적과, 겹치는 날인 것을 알고 보낸 견적은 지금까지와 같다', async () => {
    for (const more of [{ rides: undefined }, { daysOk: true }]) {
      const made = await paying(more);
      made.db.__set('bookings/other', { tourDate: '2027-01-20', status: 'confirmed' });
      expect(await made.pay.order(made.link, true)).toMatchObject({ state: 'open' });
    }
  });
  it('결제 화면에 일정과 인원이 네 언어로 보인다', async () => {
    const { pay, link, db } = await paying();
    const view = await pay.view(link) as Any;
    for (const language of ['en', 'ja', 'zh', 'ko']) {
      expect(view.rows[language].trip.join('\n')).toContain('17:30');
      expect(view.rows[language].trip.join('\n')).not.toMatch(/undefined|null/);
    }
    expect(view.rows.en.trip.join('\n')).toContain('Incheon Terminal 2');
    expect(JSON.stringify(view)).not.toMatch(/guest@example|case1/);
    expect(payRows({ ...db.__get(QUOTE), rides: undefined })).toBeNull();
  });
});
