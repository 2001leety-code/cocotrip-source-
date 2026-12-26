/* eslint-disable @typescript-eslint/no-explicit-any -- fake Firestore scaffold. */
/**
 * A question in a quote inquiry, answered inside the receipt mail (operator 2026-12-26). Fake store, fake model, fake sender: nothing leaves this test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { inquiryResponseSweepTask } from '../../api/_crons/inquiry-response-sweep.js';
import { AUTO_CHANNELS } from '../../api/_shared/auto-reply-center.js';
import { INQUIRY_ANSWER_INTRO } from '../../api/_shared/inquiry-auto-answer.js';
import { INQUIRY_AUTO_ACK_ELIGIBILITY_VERSION, INQUIRY_SUBMISSION_PROVENANCE } from '../../api/_shared/inquiry-auto-ack-constants.js';
import { loadChatEntries } from '../../api/_shared/support-chat.js';

const NOW = Date.UTC(2027, 1, 5, 6);
const MIN = 60_000;
class At { constructor(readonly ms: number) {} toMillis() { return this.ms; } valueOf() { return this.ms; } }
const byId = new Map(loadChatEntries().map((item: any) => [item.id, item]));
const guest = (extra: any = {}) => ({
  vehicle: 'tour_custom', language: 'en', email: 'guest@example.com', name: 'Guest Name', details: 'Is there WiFi in the van?', status: 'NEW', createdAt: new At(NOW - MIN),
  contractVersion: 'inquiry.v1', source: 'tour_custom_modal', submissionProvenance: INQUIRY_SUBMISSION_PROVENANCE,
  autoAckEligibilityVersion: null, rateLimitVerifiedForAutoAck: true, recipientVerifiedForAutoAck: false, autoAckCandidate: false, ...extra,
});
const signedIn = (extra: any = {}) => guest({ autoAckEligibilityVersion: INQUIRY_AUTO_ACK_ELIGIBILITY_VERSION, recipientVerifiedForAutoAck: true, autoAckCandidate: true, ...extra });
const ON = { inquiry_auto_ack_enabled: true, inquiry_ack_all_guests_enabled: true, inquiry_auto_answer_enabled: true };
const pick = (status: string, ids: string, money = 'no') => `CHECK | status=${status} | lang=en | money=${money} | entries=${ids}`;

const send = vi.fn<(mail: any) => Promise<any>>();
async function run(inquiry: any, { flags = ON, model = pick('answer', 'CAR-8') as string | Error, times = [NOW] } = {}) {
  const db = createFakeFirestore({ 'admin_config/runtime_flags': flags, 'charter_inquiries/a': inquiry }) as any;
  const asked: string[] = [];
  const createModel = async () => ({ modelId: 'fake', generateContent: async (input: string) => {
    asked.push(input);
    if (model instanceof Error) throw model;
    return { response: { candidates: [{ finishReason: 'STOP' }], text: () => model } };
  } });
  for (const now of times) await inquiryResponseSweepTask({ db, now, send, limit: 5, createModel });
  return { asked, row: db.__dump()['charter_inquiries/a'], mails: send.mock.calls.map(([mail]) => mail) };
}

let openDate = '';
beforeEach(() => {
  openDate = AUTO_CHANNELS.inquiry.openDate;
  AUTO_CHANNELS.inquiry.openDate = '2027-02-01';
  send.mockReset().mockResolvedValue({ messageId: 'fake' });
  for (const [key, value] of Object.entries({ INQUIRY_RESPONSE_WORKER_ENABLED: 'false', INQUIRY_RESPONSE_AUTO_ACK_ENABLED: 'true', INQUIRY_RESPONSE_AUTO_ACK_NOT_BEFORE: '2027-01-01T00:00:00.000Z',
    INQUIRY_RESPONSE_AUTO_ACK_MAX_AGE_MINUTES: '30', INQUIRY_RESPONSE_AUTO_ACK_DAILY_CAP: '20' })) vi.stubEnv(key, value);
});
afterEach(() => { AUTO_CHANNELS.inquiry.openDate = openDate; vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('one mail: the receipt with the answer inside', () => {
  it.each([['a guest whose address is not proven', guest()], ['a signed-in guest', signedIn()]])('%s', async (_, inquiry) => {
    const { mails, row } = await run(inquiry, { times: [NOW, NOW + 5 * MIN] });
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain(`${INQUIRY_ANSWER_INTRO.en}\n\n${byId.get('CAR-8').en}`);
    // The promise that a person answers stays, and it is said after the answer or before it, never taken back.
    expect(mails[0].text).toMatch(/A member of our team will read it and reply|A coordinator will review the details and reply/);
    expect(mails[0].text).not.toMatch(/Guest Name|WiFi in the van\?/);
    expect(row.autoAnswer).toMatchObject({ entries: ['CAR-8'], textKo: `${INQUIRY_ANSWER_INTRO.ko}\n\n${byId.get('CAR-8').ko}` });
    expect(row.ackWorkflow.deliveryStatus).toBe('sent');
    expect(row.status).toBe('NEW');
  });
  it('a quote with a question: the question is answered, the price is not', async () => {
    const { mails, row } = await run(guest({ details: 'How much is a 3 day trip? Is there WiFi in the van?' }), { model: pick('partial', 'QUOTE-1,CAR-8') });
    expect(row.autoAnswer.entries).toEqual(['CAR-8']);
    expect(mails[0].text).not.toMatch(/₩|\$\d|USD|KRW/);
  });
  it('the mail is written in the language of the form', async () => {
    const { mails } = await run(guest({ language: 'ja', details: '車内にWiFiはありますか？' }));
    expect(mails[0].text).toContain(byId.get('CAR-8').ja);
  });
  it('a mail that is tried again says the same', async () => {
    send.mockReset().mockRejectedValueOnce(Object.assign(new Error('x'), { preSend: true })).mockResolvedValue({ messageId: 'fake' });
    const { mails, asked } = await run(signedIn(), { times: [NOW, NOW + 6 * MIN] });
    expect(mails).toHaveLength(2);
    expect(mails[1].text).toBe(mails[0].text);
    expect(asked).toHaveLength(1);
  });
});

describe('only the receipt, as before', () => {
  const plain = async (inquiry: any, options: any = {}) => {
    const result = await run(inquiry, options);
    expect(result.mails).toHaveLength(1);
    expect(result.mails[0].text).not.toContain(INQUIRY_ANSWER_INTRO.en);
    return result;
  };
  it.each([
    ['the switch is off', { flags: { ...ON, inquiry_auto_answer_enabled: false } }], ['everything is paused', { flags: { ...ON, auto_reply_paused: true } }],
  ])('%s', async (_, options) => { expect((await plain(guest(), options)).asked).toEqual([]); });
  it('the privacy policy does not name it yet', async () => {
    AUTO_CHANNELS.inquiry.openDate = openDate;
    expect(openDate).toBe('');
    expect((await plain(guest())).asked).toEqual([]);
  });
  it.each([
    ['health', 'My mother uses a wheelchair. Is there WiFi?'], ['a diet', 'I am vegan. Is there WiFi?'], ['a person asked for', 'I want to talk to a person.'], ['a contact', 'Is there WiFi? My LINE is grace77'],
    ['an accident', 'There was an accident, he is bleeding'], ['no question', ''], ['a very long text', 'Is there WiFi in the van? '.repeat(60)],
  ])('no AI reads it: %s', async (_, details) => { expect((await plain(guest({ details }))).asked).toEqual([]); });
  it('no AI reads the note of a plan inquiry', async () => {
    const { asked } = await plain(guest({ vehicle: 'charter', contractVersion: 'inquiry.v2', source: 'plan_detail_charter_inquiry', details: '', notes: 'Is there WiFi in the van?' }));
    expect(asked).toEqual([]);
  });
  it.each([
    ['only a price', pick('answer', 'QUOTE-1')], ['cancelling', pick('answer', 'CXL-1')], ['an answer that our team must check', pick('answer', 'CAR-6')], ['nothing in the manual', pick('handoff', 'none')],
    ['no choice', 'Yes, there is WiFi.'], ['the model fails', new Error('x')],
  ])('%s', async (_, model) => { await plain(guest(), { model }); });
  it('the words for cancelling count, whatever the model picked', async () => { await plain(guest({ details: 'I want to cancel. Is there WiFi in the van?' })); });
  it('an inquiry that gets no receipt is not read either', async () => {
    const { asked, mails } = await run(guest({ createdAt: new At(NOW - 60 * MIN) }));
    expect([asked, mails]).toEqual([[], []]);
  });
});
