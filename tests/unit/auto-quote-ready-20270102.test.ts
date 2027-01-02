// 문의에서 견적 미리 채우기와 한 번 눌러 보내기 (2027-01-02). 손님, 주소, 번호는 모두 지어낸 것이고 밖으로 나가는 것은 없다.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_QUOTES, autoQuoteId, measureRide, personReason, readyQuotes } from '../../api/_shared/auto-quote-run.js';
import { hideContacts } from '../../api/_shared/auto-quote-hide.js';
import { askLetter, letterOf } from '../../api/_shared/auto-quote-letter.js';
import { kindOf, listReady, payByFor, sendReady, sendToInquiry, shownReady } from '../../api/_shared/auto-quote-send.js';
import { quoteBookings } from '../../api/_shared/deposit-quote.js';
import { createQuotePay } from '../../api/_shared/quote-pay.js';
import { EXTERNAL_INBOX_REPLY_POLICY_VERSION } from '../../api/_shared/external-inbox-reply-policy.js';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { INQUIRIES, NOW } from '../helpers/auto-quote-inquiries';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const SPEC = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8'));
const FLAGS = { transferEnabled: true, discountV2: true };
const MIN = 60_000;
const ON = { 'admin_config/runtime_flags': { auto_quote_ready_enabled: true, deposit_quote_enabled: true, quote_pay_enabled: true } };
const MAIL = 'a'.repeat(64);
const row = (id: string) => INQUIRIES.find((item) => item.id.startsWith(id))!;

const mailDoc = (more: Any = {}) => ({ channel: 'email', accountId: 'company@example.invalid', providerMessageId: 'mail123', providerThreadId: 'thread123', sourceAtMs: NOW - 6 * MIN, receivedAtMs: NOW - 5 * MIN, sender: 'guest@example.invalid', subject: 'Airport pickup January 20', text: 'Hello', kind: 'email', caseId: 'case1',
  gmailReply: { contextVerified: true, recipient: 'guest@example.invalid', references: [], subject: 'Airport pickup January 20' }, ...more });
const mailText = (text: string, more: Any = {}) => ({ text, whole: text, cut: false, hasAttachment: false, unclear: false, labelIds: ['INBOX'],
  headers: [{ name: 'From', value: 'Mina Test <guest@example.invalid>' }, { name: 'To', value: 'cocotripkr@gmail.com' }, { name: 'Authentication-Results', value: 'mx.google.com; dkim=pass header.i=@example.invalid; dmarc=pass header.from=example.invalid' }], ...more });
const body = (item: Any) => item.text.slice(item.text.indexOf('\n') + 1);

function models(reading: Any) {
  const asked: string[] = [];
  return { asked, createModel: async () => ({ modelId: 'fake', generateContent: async (prompt: string) => { asked.push(prompt); return { response: { text: () => JSON.stringify(reading), candidates: [{ finishReason: 'STOP' }] } }; } }) };
}
async function run(db: Any, { item, mail, now = NOW, ...more }: Any) {
  const ai = models(item?.read);
  const alert = vi.fn(async () => true);
  const on = (key: string) => db.collection('admin_config').doc('runtime_flags').get().then((snap: Any) => snap.data()?.[key] === true);
  const result = await readyQuotes({ db, isOn: on, now: () => now, spec: SPEC, flags: FLAGS, readMail: async () => mail || mailText(body(item)), createModel: ai.createModel, searchPlaces: async () => null, drive: async () => null, alert, ...more } as Any);
  return { result, asked: ai.asked, alert };
}
const saved = (db: Any, id = MAIL) => db.__get(`${AUTO_QUOTES}/${id}`);
function noUndefined(value: Any, at = ''): void {
  if (value === undefined) throw new Error(`undefined at ${at}`);
  if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) noUndefined(inner, `${at}.${key}`);
}

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => { throw new Error('REAL_NETWORK_FORBIDDEN'); })); vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('연락처 가리기', () => {
  it('전화, 메일, 링크, 아이디, 이름은 가리고 날짜와 시각과 인원은 남긴다', () => {
    const text = hideContacts('Name: Mina Test\nWhatsApp: +82 10-0000-0000\nPhone 010 0000 0000\nmina@example.invalid https://x.invalid/a?b=1\nkakao id: mina_1\n2027-01-20 17:30, 20/01/2027, KE123, 3 adults, 2 suitcases');
    expect(text).not.toMatch(/Mina|0000|example|x\.invalid|mina_1/);
    for (const kept of ['2027-01-20 17:30', '20/01/2027', 'KE123', '3 adults', '2 suitcases']) expect(text).toContain(kept);
  });
  it.each(INQUIRIES.map((item) => [item.id, item]))('%s: 가려도 AI 가 옮긴 말이 글에 남아 있다', (_id, item: Any) => {
    const text = hideContacts(item.text);
    for (const trip of item.read.trips) for (const words of [trip.date.words, trip.time.words, trip.from.words, trip.to.words]) expect(text).toContain(words.normalize('NFKC'));
  });
});

describe('사람이 읽을 글', () => {
  it.each([
    ['My father was injured and is in hospital. How much is a car?', 'PERSONAL'], ['Price? Please let me talk to a real person.', 'PERSON_ASKED'], ['I want to cancel my booking and get a price for another day', 'CHANGE_ASKED'],
  ])('%s', (text, why) => expect(personReason(text)).toBe(why));
  it.each(['Please confirm the total price, payment and cancellation terms, drive time.', 'What is your cancellation policy?', 'キャンセルポリシーも教えてください。料金はいくらですか。', '请问取消政策和包车价格？'])('조건을 묻는 것은 괜찮다: %s', (text) => expect(personReason(text)).toBe(''));
});

describe('미리 채우기', () => {
  it('스위치가 하나라도 꺼져 있으면 글도 AI 도 부르지 않는다', async () => {
    for (const key of ['auto_quote_ready_enabled', 'deposit_quote_enabled']) {
      const db = createFakeFirestore({ 'admin_config/runtime_flags': { ...ON['admin_config/runtime_flags'], [key]: false }, [`external_inbox_messages/${MAIL}`]: mailDoc() });
      const { result, asked } = await run(db, { item: row('1 ') });
      expect(result).toEqual({ code: 'CLOSED' });
      expect([asked.length, saved(db)]).toEqual([0, undefined]);
    }
  });

  it('메일 한 통이 견적 하나가 되고, 두 번 돌아도 하나이며, 알림은 한 번이다', async () => {
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc() });
    const first = await run(db, { item: row('1 ') });
    expect(first.result).toEqual({ code: 'DONE', read: 1, ready: 1, sent: 0 });
    const made = saved(db);
    expect(made).toMatchObject({ status: 'ready', rev: 1, guestName: 'Mina Test', language: 'en', pax: 3, bags: 2, missing: [], reasons: [], quoteId: autoQuoteId(MAIL) });
    expect(made.rides).toMatchObject([{ date: '2027-01-20', time: '17:30', arrival: true, priceKRW: 131_000 }]);
    noUndefined(made);
    expect(JSON.stringify(made)).not.toContain('guest@example.invalid');
    expect(first.alert).toHaveBeenCalledTimes(1);
    const again = await run(db, { item: row('1 ') });
    expect([again.result.read, again.asked.length, again.alert.mock.calls.length]).toEqual([0, 0, 0]);
  });

  it('AI 에는 가린 글만 간다', async () => {
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc() });
    const { asked } = await run(db, { item: row('1 '), mail: mailText(`${body(row('1 '))}\nWhatsApp: +82 10-0000-0000\nmina@example.invalid`) });
    expect(asked[0]).toContain('Incheon Terminal 2');
    expect(asked[0]).not.toMatch(/0000|example\.invalid|Mina/);
  });

  it.each([
    ['아픈 이야기', mailText('My mother is in hospital with a broken leg. Price for a car?'), 'PERSONAL', 0],
    ['이어진 대화', mailText('Price please', { headers: [...mailText('').headers, { name: 'In-Reply-To', value: '<x@example.invalid>' }] }), 'CONVERSATION', 0],
  ])('%s: AI 없이 사람에게 남기고 손님 정보는 적지 않는다', async (_name, mail, why, calls) => {
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc() });
    const { asked, alert } = await run(db, { item: row('1 '), mail });
    expect(saved(db)).toMatchObject({ status: 'person', reasons: [why] });
    expect(Object.keys(saved(db))).not.toContain('guestName');
    expect([asked.length, alert.mock.calls.length]).toEqual([calls, 0]);
  });

  it('견적이 아닌 글과 한국어 글은 사람에게 남긴다', async () => {
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc() });
    await run(db, { item: row('8 ') });
    expect(saved(db)).toMatchObject({ status: 'person' });
  });

  it('자동 답장이 이미 답했으면 건드리지 않고, 답하는 중이면 다음에 본다', async () => {
    const { AUTO_REPLIES } = await import('../../api/_shared/auto-reply-center.js');
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc(), [`${AUTO_REPLIES}/${MAIL}`]: { status: 'answering' } });
    await run(db, { item: row('1 ') });
    expect(saved(db)).toBeUndefined();
    db.__set(`${AUTO_REPLIES}/${MAIL}`, { status: 'sent', needsStaff: false });
    await run(db, { item: row('1 ') });
    expect(saved(db)).toBeUndefined();
    db.__set(`${AUTO_REPLIES}/${MAIL}`, { status: 'handed', needsStaff: true });
    await run(db, { item: row('1 ') });
    expect(saved(db).status).toBe('ready');
  });

  it('WhatsApp 은 짧은 글을 모아 읽고, 말이 멎기 전에는 기다리고, 새 글이 오면 앞 견적을 갈아 끼운다', async () => {
    const item = row('1 ');
    const cut = item.text.indexOf('with 2');
    const text = (id: string, words: string, ago: number) => ({ [`external_inbox_messages/${id.repeat(64)}`]: { channel: 'whatsapp', accountId: '1', kind: 'text', text: words, caseId: 'talk', sourceAtMs: NOW - ago, receivedAtMs: NOW - ago } });
    const db = createFakeFirestore({ ...ON, ...text('b', item.text.slice(0, cut), 3 * MIN), ...text('c', item.text.slice(cut), 1 * MIN) });
    const read = JSON.parse(JSON.stringify(item.read));
    expect((await run(db, { item: { ...item, read } })).result.read).toBe(0);
    const later = await run(db, { item: { ...item, read }, now: NOW + 2 * MIN });
    expect(later.result.ready).toBe(1);
    expect(saved(db, 'b'.repeat(64))).toBeUndefined();
    expect(saved(db, 'c'.repeat(64))).toMatchObject({ channel: 'whatsapp', status: 'ready', guestName: '' });
    db.__set(`external_inbox_messages/${'d'.repeat(64)}`, { channel: 'whatsapp', accountId: '1', kind: 'text', text: 'Thank you!', caseId: 'talk', sourceAtMs: NOW + 3 * MIN, receivedAtMs: NOW + 3 * MIN });
    await run(db, { item: { ...item, read }, now: NOW + 6 * MIN });
    expect([saved(db, 'c'.repeat(64)).status, saved(db, 'd'.repeat(64)).status]).toEqual(['replaced', 'ready']);
  });

  it.each([['받을 때 잘렸다고 적힌 글', { truncated: true }], ['4,000자를 꽉 채운 글', { pad: 4000 }]])('WhatsApp %s은 뒤를 못 읽었으니 까닭을 적고 사람이 본다', async (_, { truncated = false, pad = 0 }: Any) => {
    const item = row('1 ');
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${'b'.repeat(64)}`]: { channel: 'whatsapp', accountId: '1', kind: 'text', text: item.text.padEnd(pad, ' '), truncated, caseId: 'talk', sourceAtMs: NOW - 4 * MIN, receivedAtMs: NOW - 4 * MIN } });
    await run(db, { item });
    expect(saved(db, 'b'.repeat(64)).reasons).toContain('LONG');
  });

  it('사이트 문의: 버스와 맞춤 투어만, 답이 나간 것은 빼고', async () => {
    const form = (more: Any) => ({ name: 'Mina Test', email: 'guest@example.invalid', phone: '+82 10-0000-0000', vehicle: 'tour_custom', language: 'en', details: body(row('1 ')), createdAt: new Date(NOW - 5 * MIN), ...more });
    const db = createFakeFirestore({ ...ON, 'charter_inquiries/one': form({}), 'charter_inquiries/two': form({ vehicle: 'charter' }), 'charter_inquiries/three': form({ status: 'responded' }), 'charter_inquiries/four': form({ responseWorkflow: { deliveryStatus: 'sent' } }), 'charter_inquiries/five': form({ isTest: true }) });
    const { result } = await run(db, { item: row('1 ') });
    expect(result).toMatchObject({ read: 1, ready: 1 });
    expect(saved(db, 'inq-one')).toMatchObject({ channel: 'inquiry', sourceId: 'one', guestName: 'Mina Test' });
  });

  it('기한이 지난 것은 스위치가 꺼져도 지우고, 보내다 멈춘 것은 갔는지 모르는 것으로 둔다', async () => {
    const base = { channel: 'email', sourceId: MAIL, caseId: 'c', sourceAtMs: NOW, quoteId: 'q1', rev: 1, createdAtMs: NOW, guestName: 'Mina Test' };
    const db = createFakeFirestore({ 'auto_quotes/old': { ...base, status: 'ready', expiresAtMs: NOW - 1 }, 'auto_quotes/stuck': { ...base, status: 'sending', updatedAtMs: NOW - 5 * MIN, expiresAtMs: NOW + 1 }, 'deposit_quotes/q1': { status: 'draft', hidden: true, rev: 1 } });
    const hour = Math.ceil(NOW / 3_600_000) * 3_600_000;
    db.__patch('auto_quotes/stuck', { expiresAtMs: hour + 9 * MIN });
    await run(db, { item: row('1 '), now: hour });
    expect(saved(db, 'old')).toBeUndefined();
    expect(saved(db, 'stuck')).toMatchObject({ status: 'unknown' });
    expect(saved(db, 'stuck').guestName).toBeUndefined();
    expect(db.__get('deposit_quotes/q1')).toMatchObject({ maybeSent: true, status: 'draft' });
    expect(db.__get('deposit_quotes/q1').hidden).toBeUndefined();
  });

  it('문의 화면에서 이미 답했으면 보낼 것에서 치운다', async () => {
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc() });
    await run(db, { item: row('1 ') });
    const { externalInboxReplyDocId, EXTERNAL_INBOX_REPLY_WORKFLOWS } = await import('../../api/_shared/external-inbox-reply-workflow.js');
    const reply = `${EXTERNAL_INBOX_REPLY_WORKFLOWS}/${externalInboxReplyDocId({ channel: 'email', messageId: MAIL })}`;
    db.__set(reply, { status: 'draft' });
    await run(db, { item: row('1 ') });
    expect(saved(db).status).toBe('ready');
    db.__set(reply, { status: 'provider_accepted' });
    await run(db, { item: row('1 ') });
    expect(saved(db)).toMatchObject({ status: 'person', reasons: ['STAFF'] });
  });

  it('하루에 읽는 글에는 끝이 있다', async () => {
    const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc(), 'whatsapp_auto_reply_counters/quote-day-2027-01-11': { count: 60 } });
    const { result, asked } = await run(db, { item: row('1 ') });
    expect([result.code, asked.length]).toEqual(['LIMIT', 0]);
  });
});

describe('주소로 재기', () => {
  const seoul = { title: '명동', lat: 37.56, lng: 126.98 }; const sokcho = { title: '속초 호텔', lat: 38.2, lng: 128.59 }; const jeju = { title: '제주', lat: 33.5, lng: 126.53 };
  const ride = { from: 'Myeongdong', to: 'hotel', fromKo: '명동', toKo: '속초 호텔', fromKey: '', toKey: '', stops: [] };
  const measure = (places: Any, km: number) => measureRide(ride as Any, { searchPlaces: async (query: string) => places[query] || null, drive: async () => ({ km, minutes: 140 }) } as Any);
  it('한 곳으로 정해지고 길이가 말이 될 때만 값이 된다', async () => {
    expect(await measure({ 명동: [seoul], '속초 호텔': [sokcho] }, 190)).toMatchObject({ km: 190, minutes: 140, names: ['명동', '속초 호텔'] });
    expect(await measure({ 명동: [seoul], '속초 호텔': [sokcho, { ...sokcho, lat: 35 }] }, 190)).toBeNull();
    expect(await measure({ 명동: [seoul] }, 190)).toBeNull();
    expect(await measure({ 명동: [seoul], '속초 호텔': [sokcho] }, 20)).toBeNull();
    expect(await measure({ 명동: [seoul], '속초 호텔': [sokcho] }, 900)).toBeNull();
    expect(await measure({ 명동: [seoul], '속초 호텔': [jeju] }, 480)).toBeNull();
  });
});

// ── 보내기 ──
const envelope = { messageId: MAIL, channel: 'email', accountId: 'company@example.invalid', providerMessageId: 'mail123', recipient: 'guest@example.invalid', sourceAtMs: NOW - 6 * MIN, receivedAtMs: NOW - 5 * MIN, captureStartAtMs: NOW - 86_400_000, expiresAtMs: NOW + 30 * 86_400_000, consentVersion: 'support-reply.v1',
  policy: { version: EXTERNAL_INBOX_REPLY_POLICY_VERSION, accountId: 'company@example.invalid', accountVerified: true, recipientVerified: true, direction: 'inbound', live: true, isEcho: false, email: { contextVerified: true, singleMailbox: true, headerControls: false, autoSubmitted: false, listHeader: false, noReply: false, ambiguous: false, threadId: 'thread123', rfcMessageId: '<mail123@example.invalid>', subject: 'Airport pickup January 20', references: [] as string[] } } };
const ACCEPTED = { status: 'provider_accepted', receiptVerified: true, providerMessageId: 'receipt.synthetic' };
async function filled(id = '1 ', seed: Any = {}) {
  const db = createFakeFirestore({ ...ON, [`external_inbox_messages/${MAIL}`]: mailDoc(), ...seed });
  await run(db, { item: row(id) });
  return db;
}
function sender(answer: Any = ACCEPTED) {
  const send = vi.fn<(payload: Any) => Promise<Any>>(async () => { if (answer instanceof Error) throw answer; return { ...answer }; });
  return { send, channels: { email: { ready: true, resolveEnvelope: async () => structuredClone(envelope), send, flags: { replyEnabled: true, dispatchEnabled: true } } } };
}
const press = (db: Any, out: Any, more: Any = {}, at = NOW + MIN) => sendReady(db, { id: MAIL, rev: saved(db).rev, ...more }, { now: () => at, uid: 'owner', by: 'owner@example.invalid', payEnv: 'sandbox', origin: 'https://cocotripkr.com', channels: out.channels } as Any) as Promise<Any>;
const QUOTE = `deposit_quotes/${autoQuoteId(MAIL)}`;

describe('한 번 눌러 보내기', () => {
  it('첫 차가 떠난 뒤에는 처음 보내는 것도 막는다', async () => {
    const db = await filled();
    const leaves = Date.parse(`${saved(db).rides[0].date}T${saved(db).rides[0].time}:00+09:00`);
    const out = sender();
    expect(await press(db, out, {}, leaves + MIN)).toMatchObject({ ok: false });
    expect([out.send.mock.calls.length, db.__get(QUOTE)]).toEqual([0, undefined]);
  });
  it('화면에 보인 글 그대로, 그 문의의 손님께, 링크만 채워 한 번 나간다', async () => {
    const db = await filled();
    const [shown] = await listReady(db, NOW) as Any[];
    expect(shown).toMatchObject({ kind: 'quote', totalKRW: 131_000, depositKRW: 26_000, reasons: [], missing: [], channel: '메일' });
    const out = sender();
    const done = await press(db, out);
    expect(done).toMatchObject({ ok: true, gone: MAIL, quoteId: autoQuoteId(MAIL) });
    const [{ text, envelope: to }] = out.send.mock.calls[0];
    expect(to.recipient).toBe('guest@example.invalid');
    const quote = db.__get(QUOTE);
    expect(text).toContain(`https://cocotripkr.com/quote`);
    expect(text.replace(/https:\/\/\S+/, '[deposit link]').split('\n').filter((line: string) => !line.includes('2027 '))).toEqual(shown.letter.guest.split('\n').filter((line: string) => !line.includes('2027 ')));
    expect(quote).toMatchObject({ status: 'sent', guestName: 'Mina Test', guestEmail: 'guest@example.invalid', totalKRW: 131_000, depositKRW: 26_000, env: 'sandbox', rev: 2 });
    expect(quote.hidden).toBeUndefined();
    noUndefined(quote);
    expect(saved(db)).toMatchObject({ status: 'sent' });
    expect(JSON.stringify(saved(db))).not.toContain('Mina');
    expect(await press(db, out, { rev: 1 })).toMatchObject({ ok: false, code: 'ALREADY' });
    expect(out.send).toHaveBeenCalledTimes(1);
  });

  it('두 번 겹쳐 눌러도 한 통이다', async () => {
    const db = await filled();
    const out = sender();
    const both = await Promise.all([press(db, out), press(db, out)]);
    expect(both.filter((one) => one.ok)).toHaveLength(1);
    expect(out.send).toHaveBeenCalledTimes(1);
  });

  it('갔는지 모르면 다시 보내지 않고, 견적은 갔는지 봐 달라는 표시로 남는다', async () => {
    const db = await filled();
    const out = sender(new Error('socket'));
    expect(await press(db, out)).toMatchObject({ ok: false, code: 'UNSURE', gone: MAIL });
    expect(db.__get(QUOTE)).toMatchObject({ status: 'draft', maybeSent: true });
    expect(saved(db).status).toBe('unknown');
    await press(db, out, { rev: 1 });
    expect(out.send).toHaveBeenCalledTimes(1);
  });

  it('확실히 안 나갔고 글이 장부에 남았으면 그 글의 링크가 살아 있게 견적을 남긴다', async () => {
    const db = await filled();
    const out = sender({ status: 'failed_pre_send', preSendVerified: true });
    const done = await press(db, out);
    expect(done).toMatchObject({ ok: false, code: 'PRE_SEND_FAILURE', gone: MAIL });
    expect(saved(db).status).toBe('person');
    expect(db.__get(QUOTE)).toMatchObject({ status: 'draft' });
    expect([db.__get(QUOTE).hidden, db.__get(QUOTE).maybeSent]).toEqual([undefined, undefined]);
  });

  it('장부에 적기도 전에 막혔으면 견적을 치우고 다시 누를 수 있다', async () => {
    const db = await filled();
    const out = sender();
    (out.channels.email as Any).resolveEnvelope = async () => null;
    expect((await press(db, out)).ok).toBe(false);
    expect([saved(db).status, db.__get(QUOTE), out.send.mock.calls.length]).toEqual(['ready', undefined, 0]);
  });

  it('링크 스위치, 답장 길, 판(rev)이 맞지 않으면 아무것도 하지 않는다', async () => {
    const db = await filled();
    const out = sender();
    expect(await sendReady(db, { id: MAIL, rev: 1 }, { now: () => NOW, uid: 'o', by: 'o', payEnv: null, origin: 'https://cocotripkr.com', channels: out.channels } as Any)).toMatchObject({ code: 'PAY_OFF' });
    expect(await press(db, out, { rev: 9 })).toMatchObject({ code: 'CHANGED' });
    (out.channels.email as Any).ready = false;
    expect(await press(db, out)).toMatchObject({ code: 'REPLY_DISABLED' });
    expect([db.__get(QUOTE), out.send.mock.calls.length]).toEqual([undefined, 0]);
  });

  it('손님이 그 뒤에 글을 더 보냈으면 먼저 읽게 한다', async () => {
    const db = await filled();
    db.__set(`external_inbox_messages/${'e'.repeat(64)}`, mailDoc({ sourceAtMs: NOW, receivedAtMs: NOW, providerMessageId: 'later' }));
    const out = sender();
    expect(await press(db, out)).toMatchObject({ code: 'NEWER' });
    expect(await press(db, out, { newer: true })).toMatchObject({ ok: true });
  });

  it('채운 뒤에 그날이 막혔거나 예약이 들어왔으면 한 번 더 보게 한다', async () => {
    const db = await filled();
    db.__set('bookings/other', { tourDate: '2027-01-20', status: 'confirmed', adminStatus: 'confirmed' });
    const out = sender();
    const held = await press(db, out);
    expect(held).toMatchObject({ code: 'DAYS' });
    expect(held.ready.reasons).toHaveLength(1);
    expect(out.send).not.toHaveBeenCalled();
    expect(await press(db, out)).toMatchObject({ ok: true });
  });

  it('빠진 것이 있으면 견적 대신 되묻는 글이 나가고 링크는 없다', async () => {
    const db = await filled('5 ', { [`external_inbox_messages/${MAIL}`]: mailDoc({ subject: 'DMZ tour' }) });
    const [shown] = await listReady(db, NOW) as Any[];
    expect(shown).toMatchObject({ kind: 'ask', totalKRW: null });
    const out = sender();
    expect(await press(db, out)).toMatchObject({ ok: true, quoteId: '' });
    expect(out.send.mock.calls[0][0].text).toBe(shown.letter.guest);
    expect(out.send.mock.calls[0][0].text).not.toMatch(/https?:|cancel/i);
    expect([saved(db).status, db.__get(QUOTE)]).toEqual(['asked', undefined]);
  });

  it('되물은 글의 답장은 앞 글과 이어 읽는다', async () => {
    const db = await filled('5 ', { [`external_inbox_messages/${MAIL}`]: mailDoc({ subject: 'DMZ tour' }) });
    await press(db, sender());
    const reply = 'f'.repeat(64);
    db.__set(`external_inbox_messages/${reply}`, mailDoc({ subject: 'Re: DMZ tour', sourceAtMs: NOW + 5 * MIN, receivedAtMs: NOW + 5 * MIN, providerMessageId: 'reply1', gmailReply: { contextVerified: true, recipient: 'guest@example.invalid', references: ['<a@example.invalid>'], subject: 'Re: DMZ tour' } }));
    const texts: Any = { mail123: mailText(body(row('5 '))), reply1: mailText('Our hotel is in Myeongdong.', { headers: [...mailText('').headers, { name: 'In-Reply-To', value: '<a@example.invalid>' }] }) };
    await run(db, { item: row('5-2'), now: NOW + 7 * MIN, readMail: async (data: Any) => texts[data.providerMessageId] });
    expect(saved(db, reply)).toMatchObject({ status: 'ready', missing: [], rides: [{ priceKRW: 403_000 }] });
  });

  it('사이트 문의에는 그 문의의 메일로 간다. 안 나간 것이 확실하면 문의 일꾼이 다시 보낸다', async () => {
    const letter = { subject: 'Your CocoTrip price', text: 'Hi Mina,\n\nHere is your price for a private car with a driver.' };
    const go = async (send: Any, more: Any = {}) => {
      const db = createFakeFirestore({ 'charter_inquiries/one': { name: 'Mina Test', email: 'guest@example.invalid', vehicle: 'tour_custom', status: 'new', ...more } });
      const sent = await sendToInquiry(db, { row: { sourceId: 'one', language: 'en' }, letter, by: 'owner', now: () => NOW, deliver: { send } } as Any);
      return { sent, doc: db.__get('charter_inquiries/one') };
    };
    const mail = vi.fn(async () => ({ messageId: 'x' }));
    const good = await go(mail);
    expect(mail.mock.calls).toMatchObject([[{ to: 'guest@example.invalid', subject: letter.subject, text: letter.text }]]);
    expect([good.sent, good.doc.status, good.doc.responseWorkflow.draftSource]).toEqual([{ result: 'sent' }, 'responded', 'quote']);
    expect((await go(async () => { throw Object.assign(new Error('x'), { preSend: true }); })).sent).toEqual({ result: 'later' });
    expect((await go(async () => { throw new Error('x'); })).sent).toEqual({ result: 'unknown' });
    expect((await go(mail, { status: 'closed' })).sent).toMatchObject({ result: 'not_sent', kept: false, code: 'INQUIRY_CLOSED' });
    expect(mail).toHaveBeenCalledTimes(1);
  });
});

describe('관리자 화면의 단추', () => {
  async function call(db: Any, input: Any, channels = sender().channels) {
    const handler = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'owner', email: 'owner@example.invalid' }), loadDb: async () => db, now: () => NOW + MIN, loadChannels: async () => channels } as Any);
    let status = 0; let text = '';
    await handler({ method: input ? 'POST' : 'GET', headers: {}, query: {}, body: input }, { writeHead: (code: number) => { status = code; }, end: (value: string) => { text = value; } });
    return { status, body: JSON.parse(text) };
  }
  const edit = (row: Any, more: Any = {}) => ({ guestName: row.guestName, pax: row.pax, bags: row.bags, vehicle: row.vehicle, rides: row.rides.map(({ date, time, from, to, priceKRW }: Any) => ({ date, time, from, to, priceKRW })), ...more });

  it('목록에 보이고, 고치면 금액을 서버가 다시 더한다', async () => {
    const db = await filled();
    const [first] = (await call(db, null)).body.ready;
    const changed = edit(first); changed.rides[0].priceKRW = 150_000; changed.rides[0].time = '18:10';
    const done = await call(db, { action: 'ready-edit', id: MAIL, rev: 1, quote: { ...changed, totalKRW: 1 } });
    expect(done.body.ready).toMatchObject({ rev: 2, totalKRW: 150_000, edited: true });
    expect(done.body.ready.letter.guest).toContain('18:10');
    expect((await call(db, { action: 'ready-edit', id: MAIL, rev: 1, quote: changed })).status).toBe(409);
  });
  it.each([['지난 날', { date: '2026-01-01' }], ['없는 시각', { time: '25:00' }], ['음수 금액', { priceKRW: -1 }]])('%s은 받지 않는다', async (_name, bad) => {
    const db = await filled();
    const [first] = (await call(db, null)).body.ready;
    const changed = edit(first); Object.assign(changed.rides[0], bad);
    expect((await call(db, { action: 'ready-edit', id: MAIL, rev: 1, quote: changed })).status).toBe(409);
    expect(saved(db).rev).toBe(1);
  });
  it('금액이 비어 있는 버스는 차와 금액을 넣어야 견적이 된다', async () => {
    const db = await filled('7 ');
    const [first] = (await call(db, null)).body.ready;
    expect(first).toMatchObject({ kind: 'ask', vehicle: '' });
    const changed = edit(first, { vehicle: 'bus' }); changed.rides[0].time = '09:00';
    const half = (await call(db, { action: 'ready-edit', id: MAIL, rev: 1, quote: changed })).body.ready;
    expect(half.kind).toBe('fill');
    expect((await call(db, { action: 'ready-send', id: MAIL, rev: 2 })).body.code).toBe('FILL');
    changed.rides[0].priceKRW = 900_000;
    const full = (await call(db, { action: 'ready-edit', id: MAIL, rev: 2, quote: changed })).body.ready;
    expect(full).toMatchObject({ kind: 'quote', totalKRW: 900_000 });
  });
  it('보내지 않기는 손님 정보를 지우고 다시 만들지 않는다', async () => {
    const db = await filled();
    expect((await call(db, { action: 'ready-skip', id: MAIL, rev: 1 })).body).toMatchObject({ ok: true, gone: MAIL });
    expect(JSON.stringify(saved(db))).not.toContain('Mina');
    await run(db, { item: row('1 ') });
    expect(saved(db).status).toBe('skipped');
  });
  it('채우기 스위치가 꺼지면 보내지 못하고, 보내는 중인 견적은 목록에 없다', async () => {
    const db = await filled();
    db.__patch('admin_config/runtime_flags', { auto_quote_ready_enabled: false });
    expect((await call(db, { action: 'ready-send', id: MAIL, rev: 1 })).status).toBe(403);
    db.__set('deposit_quotes/qhidden', { hidden: true, status: 'draft', updatedAtMs: NOW });
    expect((await call(db, null)).body.quotes).toEqual([]);
  });
  it('문의에서 채운 견적: 보증금 뒤에 차와 기사님을 정했다고 적는다', async () => {
    const db = await filled();
    await press(db, sender());
    const id = autoQuoteId(MAIL);
    const early = await call(db, { action: 'arranged', id, rev: 2 });
    expect(early.body).toMatchObject({ already: true });
    db.__patch(QUOTE, { status: 'paid' });
    expect((await call(db, { action: 'arranged', id, rev: 2 })).body.quote).toMatchObject({ arranged: true, fromInquiry: true });
  });
  it('이상한 번호는 받지 않는다', async () => {
    const db = await filled();
    expect((await call(db, { action: 'ready-send', id: '../x', rev: 1 })).status).toBe(400);
  });
});

describe('결제 기한과 예약', () => {
  it('가까운 날에는 짧게, 너무 가까우면 기한을 말하지 않는다', () => {
    const hours = (date: string, time: string) => { const by = payByFor({ date, time }, NOW); return by === null ? null : (by - NOW) / 3_600_000; };
    expect(hours('2027-01-20', '17:30')).toBe(48);
    expect(hours('2027-01-13', '09:00')).toBe(12);
    expect(hours('2027-01-11', '20:00')).toBe(7);
    expect(hours('2027-01-11', '13:30')).toBeNull();
  });
  it('기한이 지나면 새로 낼 수 없고, 시작한 결제는 그대로 받는다', async () => {
    const db = await filled();
    await press(db, sender());
    const quote = db.__get(QUOTE);
    const link = `${autoQuoteId(MAIL)}.${quote.payKey}`;
    let at = NOW + 2 * MIN;
    const paypal = { create: vi.fn(async () => 'ORDER000001'), lookup: vi.fn(async () => ({ id: 'ORDER000001', status: 'CREATED', purchase_units: [] })), capture: vi.fn(async () => ({ status: 0 })), captured: vi.fn(), refund: vi.fn() };
    const pay = createQuotePay({ db, env: 'sandbox', paypal, tell: async () => true, stamp: () => 0, now: () => at } as Any);
    const open = await pay.view(link) as Any;
    if (!open) throw new Error('link format changed');
    expect(open.state).toBe('open');
    at = quote.payByMs + 1;
    expect(await pay.view(link)).toEqual({ state: 'late', language: 'en' });
    expect(await pay.order(link, true)).toEqual({ state: 'late' });
    expect(paypal.create).not.toHaveBeenCalled();
  });
  it('보증금이 들어오면 시각과 곳과 차가 예약에 들어간다', async () => {
    const db = await filled();
    await press(db, sender());
    const [booking] = quoteBookings('q1', db.__get(QUOTE)) as Any[];
    expect(booking.data).toMatchObject({ tourDate: '2027-01-20', pickupTime: '17:30', vehicleType: '스타리아 9인승', paxCount: 3, requireCarSeat: false });
    expect(booking.data.pickupLocation).toContain('Incheon Terminal 2');
    expect(booking.data.memo).toContain('비행기 도착 시각');
    expect(booking.data.memo).toContain('캐리어 2개');
  });
});

describe('손님 글', () => {
  const quote = async () => { const db = await filled(); await press(db, sender()); return db.__get(QUOTE); };
  it('네 언어에서 금액과 날짜가 같고, 취소 말은 물었을 때만 나온다', async () => {
    const made = await quote();
    for (const language of ['en', 'ja', 'zh']) {
      const letter = letterOf({ ...made, language });
      for (const text of [letter.guest.text, letter.korean.text]) { expect(text).toContain('131,000'); expect(text).toContain('26,000'); expect(text).toContain('105,000'); expect(text).not.toMatch(/cancel|キャンセル|取消|취소/i); expect(text).not.toMatch(/undefined|null|NaN|—|–/); }
      const asked = letterOf({ ...made, language, asks: ['cancel_terms'] });
      expect(asked.guest.text).toMatch(/cancel|キャンセル|取消/i);
    }
  });
  it('이름이 없으면 이름 없이 부른다', async () => {
    const made = await quote();
    expect(letterOf({ ...made, guestName: 'Guest', noName: true }).guest.text.split('\n')[0]).toBe('Hello,');
  });
  it('되묻는 글에는 빠진 것만 있다', () => {
    const letter = askLetter({ language: 'ja', guestName: '', missing: [{ what: 'pax', date: '' }], auto: false });
    expect(letter.guest.text).not.toMatch(/undefined|キャンセル/);
    expect(letter.korean.text).toContain('몇 ');
  });
  it('채울 것이 남은 줄에는 글이 없다', () => {
    const empty = { rev: 1, channel: 'email', sourceId: MAIL, language: 'en', guestName: '', rides: [{ date: '2027-01-20', time: '09:00', from: 'a', to: 'b', priceKRW: null, stops: [], lines: [] }], tour: null, pax: 20, bags: 20, childSeats: 0, vehicle: 'bus', reasons: ['BUS'], missing: [], asks: [] };
    expect(kindOf(empty)).toBe('fill');
    expect(shownReady(MAIL, empty, NOW)).toMatchObject({ kind: 'fill', letter: null, totalKRW: null });
  });
});
