/* eslint-disable @typescript-eslint/no-explicit-any -- 처리기·Firestore 모킹 스캐폴딩. */
/**
 * 예약 손님 메신저 (2026-12-29).
 * 잠그는 것: 다른 사람의 예약 대화는 어떤 길로도 안 열린다 · 꺼져 있거나 처리방침 날 전이면 아무것도 안 된다 ·
 *   사람이 답하면 AI 가 쉬고 급한 글에는 119·112 가 그대로 · 손님께 가는 알림에 이름도 글도 없다 · 대화는 여행 뒤 한 달까지 남는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue } from '../helpers/fake-firestore.js';

const s = vi.hoisted(() => ({ db: null as any, auth: null as any, generate: vi.fn(), notify: vi.fn(), mail: vi.fn(), push: vi.fn(), account: vi.fn() }));
s.db = createFakeFirestore({}) as any;
vi.mock('firebase-admin/firestore', async () => ({ FieldValue: (await import('../helpers/fake-firestore.js')).FieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => s.db }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => s.auth || { ok: false, status: 401 }, verifyFirebaseIdentityToken: async () => s.auth || { ok: false } }));
vi.mock('../../api/_shared/sentry.js', () => ({ wrapHandler: (h: unknown) => h, captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/llm/index.js', () => ({ resolveLlmApiKey: () => 'k', createLlmModel: () => ({ modelId: 'm', generateContent: s.generate }) }));
vi.mock('../../api/_shared/apiUsageRecorder.js', () => ({ recordUsageFromResponse: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: s.notify }));
vi.mock('../../api/_shared/translator.js', () => ({ detectAndTranslate: async () => ({ sourceLang: 'en', isOriginal: true }), translate: async (t: string) => t }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: s.mail }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ getUser: s.account }) }));
vi.mock('../../api/_send-push.js', () => ({ sendPushToPhones: s.push }));

const { default: chat } = await import('../../api/booking-chat.js');
const { default: siteChat } = await import('../../api/chat.js');
const { default: manage } = await import('../../api/booking-manage.js');
const { createAdminWebchatInboxHandler } = await import('../../api/admin-webchat-inbox.js');
const { default: cancel } = await import('../../api/cancelBooking.js');
const { createBookingManageToken } = await import('../../api/_shared/booking-manage-token.js');
const { createBookingViewToken } = await import('../../api/_shared/booking-view-link.js');
const { tellGuest, sendReplyMails, buildReplyMail, ALERT_TEXT } = await import('../../api/_shared/guest-reply-alert.js');
const { MESSENGER_HOURS, withMessengerHours } = await import('../../api/_shared/messenger-hours.js');
const { CHAT_REST, HANDOFF_REPLY, chatFailureReply, loadChatEntries } = await import('../../api/_shared/support-chat.js');
const { BOOKING_CHAT_COPY } = await import('../../src/pages/bookingChatCopy');
const { chatIdFor, createChatToken, canChat, MESSENGER_OPEN_DATE, AI_REST_MS, MAIL_AFTER_MS, guestPhone } = await import('../../api/_shared/guest-messenger.js');

const NOW = Date.parse('2027-03-01T03:00:00Z');
const MIN = 60_000;
const booking = (over: Record<string, any> = {}) => ({ status: 'CONFIRMED', captureID: 'CAP', bookingRef: 'CT-1', productType: 'charter_dmz', tourDate: '2027-03-10', paxCount: 3,
  amountUSD: '321.00', currency: 'USD', paypalEnvironment: 'live', uid: 'uid-m', userEmail: 'member@example.invalid', payerEmail: 'member@example.invalid', payerName: 'Mia Member', ...over });
const guestBooking = (over = {}) => booking({ uid: null, userEmail: '', payerEmail: 'guest@example.invalid', payerName: 'Gus Guest', ...over });
const member = { ok: true, uid: 'uid-m', email: 'member@example.invalid', emailVerified: true };
const stranger = { ok: true, uid: 'uid-x', email: 'stranger@example.invalid', emailVerified: true };
const M = chatIdFor('MEM1');
const G = chatIdFor('GST1');
const phone = (n = 1) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/phone-${'x'.repeat(30)}${n}`, keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(20) } });

async function call(handler: any, body: any, { auth = null as any, cookie = '', method = 'POST' } = {}) {
  s.auth = auth;
  const out = { status: 0, cookie: '', body: '' };
  const res = { writeHead(c: number) { out.status = c; return res; }, end(b?: string) { out.body = b || ''; return res; }, setHeader(k: string, v: string) { if (k === 'Set-Cookie') out.cookie = v; },
    status(c: number) { out.status = c; return res; }, json(b: any) { out.body = JSON.stringify(b); return res; } };
  await handler({ method, url: '/x', headers: { host: 'unit.test', 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer t' } : {}), ...(cookie ? { cookie } : {}) }, body }, res);
  return { ...out, json: out.body ? JSON.parse(out.body) : null };
}
const ask = (body: any, who?: any) => call(chat, { language: 'en', ...body }, who);
const cookieOf = (setCookie: string) => setCookie.split(';')[0];
const manageToken = (id = 'GST1', version = 0) => createBookingManageToken({ orderID: id, version, paypalEnvironment: 'live', deployment: 'development', tourDate: '2027-03-10', nowMs: NOW }).token;
const session = (id: string) => s.db.__get(`chat_sessions/${id}`);
const texts = (id: string, from: string) => Object.entries(s.db.__dump()).filter(([p]) => p.startsWith(`chat_sessions/${id}/messages/`)).map(([, d]: any) => d).filter((d) => d.from === from).map((d) => d.text);
const flags = (on: Record<string, boolean>) => s.db.__set('admin_config/runtime_flags', on);
const staffReplies = (sessionId: string, text = 'The driver comes at 9.') => {
  const tell = vi.fn(async () => {});
  const handler = createAdminWebchatInboxHandler({ authenticate: async () => ({ ok: true, uid: 'admin-1' }), loadDb: async () => s.db, tellGuest: tell } as any);
  return call(handler, { requestId: '12345678-1234-4123-8123-123456789abc', sessionId, text, expectedLastMessageAtMs: Number(session(sessionId).lastMessageAt) }).then((result) => ({ ...result, tell }));
};

const ENV = ['VERCEL_ENV', 'PAYPAL_ENV', 'BOOKING_MANAGE_SIGNING_SECRET', 'CHAT_SESSION_SIGNING_SECRET'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, { PAYPAL_ENV: 'live', BOOKING_MANAGE_SIGNING_SECRET: 'm'.repeat(40), CHAT_SESSION_SIGNING_SECRET: 'c'.repeat(40) });
  for (const path of Object.keys(s.db.__dump())) s.db.__delete(path);
  s.db.__set('bookings/MEM1', booking()); s.db.__set('bookings/GST1', guestBooking()); s.db.__set('bookings/GST2', guestBooking({ payerEmail: 'other@example.invalid' }));
  flags({ guest_messenger_enabled: true });
  for (const mock of [s.generate, s.notify, s.mail, s.push, s.account]) mock.mockReset();
  const text = 'CHECK | status=answer | lang=en | money=no | entries=INFO-1';
  s.generate.mockResolvedValue({ response: { text: () => text, candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] } });
  s.notify.mockResolvedValue({ ok: true, messageId: 7 });
  s.mail.mockResolvedValue({ messageId: 'm' });
  s.push.mockResolvedValue({ sent: 1, gone: [] });
});
afterEach(() => { vi.useRealTimers(); for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe('another person’s conversation never opens', () => {
  beforeEach(async () => {
    await ask({ action: 'send', bookingID: 'MEM1', text: 'member secret' }, { auth: member });
    await ask({ action: 'send', manageToken: manageToken(), text: 'guest secret' });
  });
  it('the owner reads it: by login, by the manage link, and again by the cookie', async () => {
    expect((await ask({ action: 'open', chatId: M }, { auth: member })).json.data.messages[0].text).toBe('member secret');
    const first = await ask({ action: 'open', manageToken: manageToken() });
    expect(first.cookie).toMatch(/HttpOnly; SameSite=Lax/);
    expect((await ask({ action: 'open', chatId: G }, { cookie: cookieOf(first.cookie) })).json.data.messages[0].text).toBe('guest secret');
  });
  it('the first message works right after opening an empty conversation, by login and by cookie', async () => {
    const empty = await ask({ action: 'open', manageToken: manageToken('GST2') });
    expect((await ask({ action: 'send', chatId: chatIdFor('GST2'), text: 'First' }, { cookie: cookieOf(empty.cookie) })).status).toBe(200);
    s.db.__set('bookings/MEM2', booking());
    expect((await ask({ action: 'open', bookingID: 'MEM2' }, { auth: member })).json.data.messages).toEqual([]);
    expect((await ask({ action: 'send', bookingID: 'MEM2', text: 'First' }, { auth: member })).status).toBe(200);
  });
  it('every other proof gets the same 401 and no word of it', async () => {
    const gst2 = await ask({ action: 'open', manageToken: manageToken('GST2') });
    const otherCookie = cookieOf(gst2.cookie);
    const forged = otherCookie.replace(/^[^=]+/, cookieOf((await ask({ action: 'open', manageToken: manageToken() })).cookie).split('=')[0]);
    const view = createBookingViewToken({ orderID: 'GST1', paypalEnvironment: 'live', deployment: 'development', nowMs: NOW });
    const tries: [string, any, any?][] = [
      ['no proof', { chatId: M }], ['no proof, guest', { chatId: G }], ['a booking number alone', { bookingID: 'MEM1' }], ['a guest booking number alone', { bookingID: 'GST1' }],
      ['another account by booking', { bookingID: 'MEM1' }, { auth: stranger }], ['another account by chat', { chatId: M }, { auth: stranger }],
      ['a member on a guest booking', { bookingID: 'GST1' }, { auth: stranger }], ['a member on a guest chat', { chatId: G }, { auth: member }],
      ['the cookie of another booking', { chatId: G }, { cookie: otherCookie }], ['another booking’s token under this cookie name', { chatId: G }, { cookie: forged }],
      ['the shareable view link as manage', { manageToken: view }], ['the shareable view link as chat', { chatToken: view }],
      ['a manage token as chat', { chatToken: manageToken() }], ['an old manage link', { manageToken: manageToken('GST1', 3) }],
      ['a manage link for a member booking', { manageToken: manageToken('MEM1') }], ['a changed token', { manageToken: `${manageToken().slice(0, -3)}abc` }],
      ['a booking that is not there', { bookingID: 'NOPE' }, { auth: member }], ['a path in the number', { bookingID: 'x/y' }, { auth: member }],
      ['a site chat number', { chatId: `sess_${'a'.repeat(32)}` }, { auth: member }],
    ];
    for (const [name, proof, who] of tries) for (const action of ['open', 'poll', 'send', 'person', 'alerts']) {
      const result = await ask({ action, text: 'x', on: true, phone: phone(), ...proof }, who);
      expect([result.status, result.body], `${name} / ${action}`).toEqual([401, '{"ok":false,"code":"AUTH_REQUIRED"}']);
      expect(result.cookie, name).toBe('');
    }
    expect(texts(M, 'customer')).toEqual(['member secret']);
    expect(texts(G, 'customer')).toEqual(['guest secret']);
  });
  it('the cookie of a guest link belongs to the login that got it', async () => {
    const open = (cookie: string, auth?: any) => ask({ action: 'open', chatId: G }, { cookie, auth }).then((r) => r.status);
    const payer = { ok: true, uid: 'uid-g', email: 'guest@example.invalid', emailVerified: true };
    const signedOut = cookieOf((await ask({ action: 'open', manageToken: manageToken() })).cookie);
    expect(await open(signedOut)).toBe(200);
    expect(await open(signedOut, stranger)).toBe(401); // 같은 브라우저에서 다른 회원이 로그인했다
    expect(await open(signedOut, { ...payer, emailVerified: false })).toBe(401);
    expect(await open(signedOut, payer)).toBe(200);
    const asMember = cookieOf((await ask({ action: 'open', manageToken: manageToken() }, { auth: member })).cookie);
    expect(await open(asMember, member)).toBe(200);
    expect(await open(asMember, stranger)).toBe(401);
    expect(await open(asMember)).toBe(401);
    expect(Buffer.from(asMember.split('=')[1].split('.')[0], 'base64url').toString()).not.toContain('uid-m');
  });
  it('a different login expires the guest cookie, but the owner and the mail link still work', async () => {
    const chatToken = createChatToken({ bookingID: 'GST1', booking: guestBooking(), nowMs: NOW });
    const cookie = cookieOf((await ask({ action: 'open', chatToken })).cookie);
    const open = { action: 'open', chatId: G };
    const owner = { ...member, email: 'guest@example.invalid' };
    expect(await ask(open, { cookie, auth: owner })).toMatchObject({ status: 200, cookie: '' });
    const denied = await ask(open, { cookie, auth: stranger });
    expect(denied.status).toBe(401);
    expect(denied.cookie).toContain(`${cookie.split('=')[0]}=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0`);
    expect((await ask(open, { cookie: cookieOf(denied.cookie) })).status).toBe(401);
    expect((await ask({ action: 'open', chatToken })).status).toBe(200);
  });
  it('the old site-chat poll does not open it either', async () => {
    const { default: poll } = await import('../../api/chat-poll.js');
    s.auth = member;
    const out = { status: 0 };
    await (poll as any)({ method: 'GET', url: `/api/chat-poll?sessionId=${M}&since=0`, headers: { authorization: 'Bearer t' } }, { writeHead(c: number) { out.status = c; }, end() {}, setHeader() {} });
    expect(out.status).toBe(401);
  });
  it('the chat token cannot cancel, change or read the booking', async () => {
    const token = createChatToken({ bookingID: 'GST1', booking: guestBooking(), nowMs: NOW });
    expect((await call(manage, { manageToken: token })).status).toBe(401);
    expect((await call(cancel, { manageToken: token, bookingID: 'GST1', tourDate: '2027-03-10' })).status).toBe(401);
    expect(s.db.__get('bookings/GST1').status).toBe('CONFIRMED');
  });
  it('the answer carries no booking number, mail, amount or phone address', async () => {
    await ask({ action: 'alerts', on: true, phone: phone(), manageToken: manageToken() });
    const { body } = await ask({ action: 'open', manageToken: manageToken() });
    expect(body).not.toMatch(/GST1|example\.invalid|321|CAP|googleapis|p256dh|Gus/);
  });
});

describe('forget guest chats on sign-in', () => {
  it('cannot reopen a live guest cookie after sign-in and sign-out with no storage mark', async () => {
    const { JSDOM } = await import('jsdom');
    const { closeGuestChats } = await import('../../src/lib/guestChatCookies');
    const url = 'https://unit.test/api/booking-chat';
    const { window, cookieJar } = new JSDOM('', { url });
    const jar = () => ({ cookie: cookieJar.getCookieStringSync(url) });
    const reopen = () => ask({ action: 'open', chatId: G }, jar());
    cookieJar.setCookieSync((await ask({ action: 'open', manageToken: manageToken() })).cookie, url);
    expect((await reopen()).status).toBe(200);
    vi.stubGlobal('localStorage', window.localStorage);
    vi.stubGlobal('navigator', window.navigator);
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const result = await call(chat, init.body, jar());
      for (const line of [result.cookie].flat()) cookieJar.setCookieSync(line, url);
      return new Response(result.body, { status: result.status });
    });
    try {
      expect(await closeGuestChats(true)).toBe(true);
      expect((await reopen()).status).toBe(401);
    } finally { vi.unstubAllGlobals(); window.close(); }
  });
  it('expires both guest cookies and unreadable tokens together, keeping the login-bound cookie', async () => {
    const guest = await ask({ action: 'open', manageToken: manageToken() });
    const other = await ask({ action: 'open', manageToken: manageToken('GST2') });
    s.db.__set('bookings/GST3', guestBooking());
    const mine = await ask({ action: 'open', manageToken: manageToken('GST3') }, { auth: member });
    const jar = [guest, other, mine].map(r => cookieOf(r.cookie));
    const result = await ask({ action: 'forget' }, { cookie: [...jar, 'ct_bchat_bad=%zz', 'other=1'].join('; ') });
    expect(result.status).toBe(200);
    const expired = result.cookie as unknown as string[];
    expect(expired).toEqual([jar[0], jar[1], 'ct_bchat_bad='].map(pair =>
      pair.split('=')[0] + '=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0' + (guest.cookie.endsWith('; Secure') ? '; Secure' : '')));
    const cookie = jar.filter(pair => !expired.some(line => line.startsWith(pair.split('=')[0] + '='))).join('; ');
    for (const chatId of [G, chatIdFor('GST2')]) expect((await ask({ action: 'open', chatId }, { cookie })).status).toBe(401);
    expect((await ask({ action: 'open', chatId: chatIdFor('GST3') }, { cookie, auth: member })).status).toBe(200);
  });
  it('bounds the work without claiming a partial cleanup succeeded', async () => {
    const cookie = Array.from({ length: 257 }, (_, i) => `ct_bchat_${i}=broken`).join('; ');
    expect(await ask({ action: 'forget' }, { cookie })).toMatchObject({ status: 431, cookie: '' });
  });
  it('works without the messenger or cookies, but never for GET or a cross-site POST', async () => {
    flags({});
    const cookie = 'ct_bchat_bad=broken';
    expect(await ask({ action: 'forget' })).toMatchObject({ status: 200, json: { ok: true } });
    expect(await ask({ action: 'forget' }, { cookie })).toMatchObject({ status: 200, cookie: [expect.stringContaining('Max-Age=0')] });
    expect(await ask({ action: 'forget' }, { method: 'GET', cookie })).toMatchObject({ status: 405, cookie: '' });
    const crossSite = (req: any, res: any) => chat({ ...req, headers: { ...req.headers, origin: 'https://other.test' } }, res);
    expect(await call(crossSite, { action: 'forget' }, { cookie })).toMatchObject({ status: 403, cookie: '' });
    for (const action of ['open', 'poll', 'send', 'person', 'alerts']) {
      expect((await ask({ action, text: 'hello' }, { cookie })).status).toBe(404);
    }
  });
});

describe('closed until it is allowed', () => {
  it('off: 404 for everybody, nothing read or written, no button', async () => {
    flags({});
    const before = JSON.stringify(s.db.__dump());
    expect((await ask({ action: 'open', bookingID: 'MEM1' }, { auth: member })).status).toBe(404);
    expect((await call(manage, { manageToken: manageToken() })).json.data).not.toHaveProperty('chat');
    expect(JSON.stringify(s.db.__dump())).toBe(before);
    expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ off: true, sent: 0 });
  });
  it('on in production before the policy names it: still closed', async () => {
    expect(MESSENGER_OPEN_DATE).toBe('');
    process.env.VERCEL_ENV = 'production';
    expect((await ask({ action: 'open', bookingID: 'MEM1' }, { auth: member })).status).toBe(404);
  });
  it('on: the manage page gets the button and shows a new reply', async () => {
    expect((await call(manage, { manageToken: manageToken() })).json.data.chat).toEqual({ unread: false });
    s.db.__set(`chat_sessions/${G}`, { staffReplyAtMs: NOW });
    expect((await call(manage, { manageToken: manageToken() })).json.data.chat).toEqual({ unread: true });
  });
  it('closes seven days after the trip; no conversation for a product without a ride', async () => {
    vi.setSystemTime(Date.parse('2027-03-17T14:00:00Z'));
    expect((await ask({ action: 'open', bookingID: 'MEM1' }, { auth: member })).status).toBe(200);
    vi.setSystemTime(Date.parse('2027-03-17T16:00:00Z'));
    expect((await ask({ action: 'open', bookingID: 'MEM1' }, { auth: member })).json).toEqual({ ok: false, code: 'CHAT_CLOSED' });
    expect(canChat(booking({ productType: 'ai_planner_full' }), NOW)).toBe(false);
    expect(canChat(booking({ tourDate: '' }), NOW)).toBe(false);
  });
  describe('a late answer still reaches the guest', () => {
    const late = Date.parse('2027-03-17T13:30:00Z'); // 여행 뒤 7일째 밤 10시 반
    const next = Date.parse('2027-03-18T01:00:00Z');
    it.each([['member', M, () => ({ bookingID: 'MEM1' }), { auth: member }], ['guest', G, () => ({ manageToken: manageToken() }), undefined]] as const)('%s', async (_who, id, proof, who) => {
      vi.setSystemTime(late);
      s.db.__set('bookings/GST1', guestBooking());
      await ask({ action: 'person', ...proof() }, who as any);
      vi.setSystemTime(next);
      expect((await staffReplies(id, 'We have your bag.')).status).toBe(201);
      vi.setSystemTime(next + 4 * MIN);
      expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ sent: 1 });
      const link = /\/messages(?:#t=([\w.-]+)|\/(\w[\w-]+))/.exec(s.mail.mock.calls[0][0].text)!;
      const opened = await ask({ action: 'open', ...(link[1] ? { chatToken: link[1] } : { chatId: link[2] }) }, who as any);
      expect(opened.json.data.messages.at(-1)).toMatchObject({ from: 'admin', text: 'We have your bag.' });
      expect((await ask({ action: 'send', text: 'Thank you!', ...(link[1] ? { chatToken: link[1] } : { chatId: link[2] }) }, who as any)).status).toBe(200);
      vi.setSystemTime(next + 8 * 24 * 60 * MIN);
      expect((await ask({ action: 'open', ...proof() }, who as any)).status).not.toBe(200);
    });
    it('the button stays on the booking for it; a conversation nobody waits in closes on the day', async () => {
      vi.setSystemTime(late);
      s.db.__set(`chat_sessions/${M}`, { bookingID: 'MEM1', lastMessageAt: late });
      const { chatDoors } = await import('../../api/_shared/guest-messenger.js');
      const doors = () => chatDoors(s.db, [{ id: 'MEM1', booking: booking() }]);
      vi.setSystemTime(next);
      expect((await doors()).size).toBe(0);
      s.db.__patch(`chat_sessions/${M}`, { staffReplyAtMs: next });
      expect((await doors()).get('MEM1')).toEqual({ unread: true });
    });
  });
  it('a canceled booking can still talk about it', async () => {
    const { cookie } = await ask({ action: 'open', manageToken: manageToken() });
    s.db.__patch('bookings/GST1', { status: 'CANCELED', manageTokenVersion: 1 });
    expect((await ask({ action: 'open', chatId: G }, { cookie: cookieOf(cookie) })).status).toBe(200);
  });
});

describe('the AI and the person take turns', () => {
  const say = (text: string) => ask({ action: 'send', bookingID: 'MEM1', text }, { auth: member });
  it('the AI answers first; after a staff reply it is silent for a day and the message waits for staff', async () => {
    expect((await say('When do you answer?')).json.data.turn).toBe('ai');
    expect(s.generate).toHaveBeenCalledTimes(1);
    expect((await staffReplies(M)).status).toBe(201);
    vi.setSystemTime(NOW + 5 * MIN);
    const answer = await say('Can we also stop at a market?');
    expect(answer.json.data).toMatchObject({ turn: 'staff' });
    expect(s.generate).toHaveBeenCalledTimes(1);
    expect(texts(M, 'ai')).toHaveLength(1);
    expect(session(M).staffNeededAtMs).toBe(NOW + 5 * MIN);
    expect(s.notify.mock.lastCall![1]).toContain('담당자가 맡은 대화');
    vi.setSystemTime(NOW + AI_REST_MS + MIN);
    await say('When do you answer?');
    expect(s.generate).toHaveBeenCalledTimes(2);
  });
  it('"thank you" after a staff reply does not wait for an answer', async () => {
    await say('When do you answer?'); await staffReplies(M);
    const before = session(M).staffNeededAtMs;
    await say('Thank you so much!');
    expect(session(M).staffNeededAtMs).toBe(before);
  });
  it('while the AI rests, somebody in trouble gets 119 and 112 at once and staff is told', async () => {
    await say('When do you answer?'); await staffReplies(M);
    await say('We had a car accident, my wife is bleeding');
    expect(texts(M, 'ai').at(-1)).toMatch(/119[\s\S]*112|112[\s\S]*119/);
    expect(session(M).staffUrgentAtMs).toBe(NOW);
    expect(s.generate).toHaveBeenCalledTimes(1);
  });
  it('"Talk to a person" tells staff without asking the AI, and says when they answer', async () => {
    const { json } = await ask({ action: 'person', bookingID: 'MEM1' }, { auth: member });
    expect(json.data.turn).toBe('waiting');
    expect(json.data.messages.at(-1)).toMatchObject({ from: 'ai', text: expect.stringContaining('every day, 9:00 to 21:00 Korea time') });
    expect(s.generate).not.toHaveBeenCalled();
    expect(s.notify).toHaveBeenCalledTimes(1);
  });
  it('Control sees whose booking it is and hands the turn over; the reply receipt keeps no name', async () => {
    await say('When do you answer?');
    const control = createAdminWebchatInboxHandler({ authenticate: async () => ({ ok: true, uid: 'admin-1' }), loadDb: async () => s.db } as any);
    expect((await call(control, { sessionId: M, turn: 'staff' })).json.data.session).toMatchObject({ turn: 'staff', trip: { name: 'Mia Member', date: '2027-03-10', pax: 3 } });
    expect((await call(control, { sessionId: M, turn: 'ai' })).json.data.session.turn).toBe('ai');
    expect((await call(control, { sessionId: M, turn: 'nobody' })).status).toBe(400);
    const replied = await staffReplies(M);
    expect(replied.tell).toHaveBeenCalledWith(M);
    expect(JSON.stringify(Object.entries(s.db.__dump()).filter(([p]) => p.startsWith('admin_webchat_reply_receipts')))).not.toContain('Mia');
  });
  it('a message that was not saved is not shown as sent', async () => {
    await say('When do you answer?'); await staffReplies(M);
    const collection = s.db.collection;
    s.db.collection = (name: string) => { const c = collection(name); return name !== 'chat_sessions' ? c : { ...c, doc: (id: string) => { const d = c.doc(id); return { ...d, set: async () => { throw new Error('down'); } }; } }; };
    try { expect((await say('Is it cold there?')).json).toEqual({ ok: false, code: 'NOT_SAVED' }); } finally { s.db.collection = collection; }
  });
  it('the site chat rests only when its own switch is on', async () => {
    const send = () => call(siteChat, { message: 'When do you answer?', language: 'en' }, { cookie });
    let cookie = '';
    cookie = cookieOf((await send()).cookie);
    const id = Object.keys(s.db.__dump()).find((p) => /^chat_sessions\/sess_[^/]+$/.test(p))!.split('/')[1];
    s.db.__patch(`chat_sessions/${id}`, { staffTurnAtMs: NOW });
    expect((await send()).json.data.reply).not.toBe('');
    flags({ chat_ai_rest_enabled: true });
    expect((await send()).json.data).toMatchObject({ reply: '', staffAnswering: true });
  });
});

describe('the guest hears about a reply', () => {
  const pause = async () => {};
  beforeEach(async () => {
    await ask({ action: 'send', manageToken: manageToken(), text: 'Hello?' });
    await ask({ action: 'alerts', on: true, phone: phone(), manageToken: manageToken() });
    await staffReplies(G, 'Secret answer for Gus');
  });
  it('phone: one alert without a name or a word of the reply', async () => {
    expect(await tellGuest(s.db, G, { pause } as any)).toEqual({ sent: 1 });
    const [phones, payload] = s.push.mock.calls[0];
    expect(phones).toHaveLength(1);
    expect(payload).toEqual({ title: 'CocoTrip', body: 'You have a new message.', url: `/messages/${G}`, tag: 'guest-messenger' });
  });
  it('nothing at all when the guest is looking', async () => {
    const reply = (await ask({ action: 'open', manageToken: manageToken() })).json.data.messages.at(-1);
    await tellGuest(s.db, G, { pause: async () => { await ask({ action: 'poll', manageToken: manageToken(), looking: true, after: NOW, seen: NOW, seenIds: [reply.id] }); } } as any);
    expect(s.push).not.toHaveBeenCalled();
    vi.setSystemTime(NOW + 60 * MIN);
    expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ due: 0, sent: 0 });
  });
  it('a reply that was sent but never confirmed counts as not seen', async () => {
    let seenIds: string[] = [];
    const poll = (after: number, seen = after) => ask({ action: 'poll', manageToken: manageToken(), looking: true, after, seen, seenIds: seen ? seenIds : [] });
    expect((await poll(NOW - 1)).json.data.messages.at(-1).from).toBe('admin'); // 보내다 끊겼을 수 있다
    const opened = await ask({ action: 'open', manageToken: manageToken(), looking: true });
    seenIds = [opened.json.data.messages.at(-1).id];
    expect(session(G).guestMailDueAtMs).toBeGreaterThan(NOW);
    expect(await tellGuest(s.db, G, { pause } as any)).toEqual({ sent: 1 });
    await poll(NOW, 0); // 다른 글만 갖고 있다
    expect(session(G).guestMailDueAtMs).toBeGreaterThan(NOW);
    await poll(NOW); // 화면이 그 답장까지 갖고 다시 물었다
    expect(session(G).guestMailDueAtMs).toBeUndefined();
    s.db.__patch(`chat_sessions/${G}`, { staffReplyAtMs: NOW + 1, guestMailDueAtMs: NOW + 9 });
    expect(session(G).guestSeenAtMs).toBeLessThan(session(G).staffReplyAtMs); // 뒤에 온 답장은 다시 안 본 것이다
  });
  it('more than a page of new messages: a reply that is not on the screen yet is not seen', async () => {
    const at = (n: number) => ({ from: 'customer', text: `m${n}`, ts: new Date(NOW + 1000 + n) });
    for (let n = 0; n < 130; n += 1) s.db.__set(`chat_sessions/${G}/messages/more${String(n).padStart(3, '0')}`, at(n));
    s.db.__set(`chat_sessions/${G}/messages/late`, { from: 'admin', text: 'late reply', ts: new Date(NOW + 5000) });
    s.db.__patch(`chat_sessions/${G}`, { staffReplyAtMs: NOW + 5000, staffReplyId: 'late' });
    let afterId = ''; let seenIds: string[] = [];
    let after = NOW; let seen = NOW; const steps: boolean[] = [];
    for (let n = 0; n < 3; n += 1) {
      const { messages } = (await ask({ action: 'poll', manageToken: manageToken(), looking: true, after, seen, afterId, seenIds })).json.data;
      steps.push(session(G).guestSeenAtMs === NOW + 5000);
      afterId = messages.at(-1)?.id || afterId;
      seenIds = messages.filter((m: any) => m.from === 'admin').map((m: any) => m.id);
      after = Math.max(after, ...messages.map((m: any) => m.ts)); seen = Math.max(seen, ...messages.filter((m: any) => m.from === 'admin').map((m: any) => m.ts));
    }
    expect(steps).toEqual([false, false, true]);
  });
  it('two replies in the same millisecond across pages: only receiving the second clears the alert', async () => {
    const previous = (await ask({ action: 'open', manageToken: manageToken() })).json.data.messages.at(-1);
    const at = NOW + 5000;
    const add = (id: string, from: string, ts: number) => s.db.__set(`chat_sessions/${G}/messages/${id}`, { from, text: id, ts: new Date(ts) });
    for (let n = 1; n <= 99; n += 1) add(`m${n}`, 'customer', NOW + n);
    add('reply-a', 'admin', at); add('reply-b', 'admin', at);
    s.db.__patch(`chat_sessions/${G}`, { staffReplyAtMs: at, staffReplyId: 'reply-b' });
    const poll = async (after: number, afterId: string, seenIds: string[]) => (await ask({
      action: 'poll', manageToken: manageToken(), looking: true, after, afterId, seen: after, seenIds,
    })).json.data.messages;
    const first = await poll(previous.ts, previous.id, [previous.id]);
    expect(first).toHaveLength(100);
    expect(first.at(-1).id).toBe('reply-a');
    const second = await poll(at, first.at(-1).id, ['reply-a']);
    expect(session(G).guestMailDueAtMs).toBeGreaterThan(NOW);
    expect(second.map((m: any) => m.id)).toEqual(['reply-b']);
    await poll(at, second[0].id, ['reply-a', second[0].id]);
    expect(session(G).guestMailDueAtMs).toBeUndefined();
    expect(session(G).guestSeenId).toBe('reply-b');
  });
  it('a reply nobody could read is refused, in Control and in Telegram, and nothing is saved', async () => {
    const { relayAdminReply } = await import('../../api/_shared/chat-relay.js');
    s.db.__delete('admin_webchat_reply_receipts/12345678-1234-4123-8123-123456789abc');
    s.db.__set('inquiry_messages/99', { sessionId: G, language: 'en' });
    const before = () => JSON.stringify([session(G), texts(G, 'admin')]);
    const was = before();
    const refused = async () => {
      expect((await staffReplies(G, 'Lost words')).json).toEqual({ ok: false, code: 'GUEST_CANNOT_READ' });
      expect(await relayAdminReply({ replyToMessageId: 99, text: 'Lost words' } as any)).toEqual({ relayed: false, guestCannotRead: true });
      expect(before()).toBe(was);
    };
    flags({}); await refused();
    flags({ guest_messenger_enabled: true }); s.db.__delete('bookings/GST1'); await refused();
    s.db.__set('bookings/GST1', guestBooking());
    expect((await staffReplies(G, 'Now it works')).status).toBe(201);
    expect((await relayAdminReply({ replyToMessageId: 99, text: 'This too' } as any)).relayed).toBe(true);
  });
  it('a member without a mail on the booking: the account, never the person who paid; staff hears when there is nobody to write to', async () => {
    s.db.__patch('bookings/MEM1', { userEmail: '', payerEmail: 'friend@example.invalid' });
    await ask({ action: 'send', bookingID: 'MEM1', text: 'Hi' }, { auth: member });
    const receipt = 'admin_webchat_reply_receipts/12345678-1234-4123-8123-123456789abc';
    s.db.__patch(`chat_sessions/${G}`, { guestMailDueAtMs: FieldValue.delete() });
    s.db.__delete(receipt); await staffReplies(M);
    s.account.mockRejectedValueOnce(new Error('down'));
    vi.setSystemTime(NOW + 4 * MIN); expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ failed: 1 });
    s.account.mockResolvedValue({ email: 'account@example.invalid', emailVerified: true });
    vi.setSystemTime(NOW + 15 * MIN); expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ sent: 1 });
    expect(s.mail.mock.calls.map(([m]) => m.to)).toEqual(['account@example.invalid']);
    s.account.mockResolvedValue({ email: 'account@example.invalid', emailVerified: false });
    s.db.__delete(receipt); await staffReplies(M, 'Again');
    s.notify.mockClear();
    vi.setSystemTime(NOW + 60 * MIN); expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ sent: 0, noAddress: 1 });
    expect(s.notify.mock.calls).toEqual([['inquiry', expect.stringContaining('메일 주소가 없어')]]);
    expect(s.notify.mock.calls[0][1]).not.toMatch(/Mia|example|MEM1/);
  });
  it('a dead phone is forgotten; the mail then comes on time', async () => {
    s.push.mockResolvedValue({ sent: 0, gone: [guestPhone(phone())!.id] });
    await tellGuest(s.db, G, { pause } as any);
    expect(session(G).guestPhones).toEqual([]);
    expect(session(G).guestMailDueAtMs).toBe(NOW + MAIL_AFTER_MS);
  });
  it('mail: one, only after three minutes, to the payer, with a link that opens this conversation only', async () => {
    vi.setSystemTime(NOW + 2 * MIN);
    expect((await sendReplyMails({ db: s.db, FieldValue })).sent).toBe(0);
    vi.setSystemTime(NOW + 4 * MIN);
    expect((await sendReplyMails({ db: s.db, FieldValue })).sent).toBe(1);
    expect((await sendReplyMails({ db: s.db, FieldValue })).sent).toBe(0);
    const mail = s.mail.mock.calls[0][0];
    expect(mail.to).toBe('guest@example.invalid');
    expect(JSON.stringify(mail)).not.toMatch(/Secret answer|Gus|CT-1|GST1/);
    const chatToken = /\/messages#t=([\w.-]+)/.exec(mail.text)![1];
    expect((await ask({ action: 'open', chatToken })).json.data.chatId).toBe(G);
  });
  it('replies within half an hour share the next mail', async () => {
    vi.setSystemTime(NOW + 4 * MIN); await sendReplyMails({ db: s.db, FieldValue });
    s.db.__delete('admin_webchat_reply_receipts/12345678-1234-4123-8123-123456789abc');
    await staffReplies(G, 'One more thing');
    vi.setSystemTime(NOW + 10 * MIN); expect((await sendReplyMails({ db: s.db, FieldValue })).sent).toBe(0);
    vi.setSystemTime(NOW + 35 * MIN); expect((await sendReplyMails({ db: s.db, FieldValue })).sent).toBe(1);
  });
  it('a sure failure is tried again, an unclear one never', async () => {
    vi.setSystemTime(NOW + 4 * MIN);
    s.mail.mockRejectedValueOnce(Object.assign(new Error('quota'), { preSend: true }));
    expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ failed: 1 });
    vi.setSystemTime(NOW + 15 * MIN);
    s.mail.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ failed: 1 });
    vi.setSystemTime(NOW + 90 * MIN);
    expect(await sendReplyMails({ db: s.db, FieldValue })).toMatchObject({ due: 0 });
  });
  it('a member’s mail needs the login', async () => {
    await ask({ action: 'send', bookingID: 'MEM1', text: 'Hi' }, { auth: member });
    s.db.__delete('admin_webchat_reply_receipts/12345678-1234-4123-8123-123456789abc');
    await staffReplies(M);
    vi.setSystemTime(NOW + 4 * MIN); await sendReplyMails({ db: s.db, FieldValue });
    const mail = s.mail.mock.calls.map(([m]) => m).find((m) => m.to === 'member@example.invalid');
    expect(mail.text).toContain(`/messages/${M}`);
    expect(mail.text).not.toContain('#t=');
  });
  it('four languages, no exclamation marks, no emoji', () => {
    for (const language of Object.keys(ALERT_TEXT)) {
      const mail = buildReplyMail({ language, url: 'https://example.invalid/messages#t=a', guest: true });
      expect(mail.html).toContain(`<html lang="${language}">`);
      expect(mail.text).not.toMatch(/[!！]|\p{Extended_Pictographic}/u);
    }
  });
  it('only Google and Apple addresses, five phones at most, and off means off', async () => {
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://googleapis.com.evil.example/x', 'x']) {
      expect((await ask({ action: 'alerts', on: true, manageToken: manageToken(), phone: { ...phone(), endpoint } })).status, endpoint).toBe(400);
    }
    for (let n = 2; n < 9; n += 1) await ask({ action: 'alerts', on: true, phone: phone(n), manageToken: manageToken() });
    expect(session(G).guestPhones).toHaveLength(5);
    const { json } = await ask({ action: 'alerts', on: false, phone: phone(8), manageToken: manageToken() });
    expect(json.data.phones).toHaveLength(4);
  });
  it('no phone is kept for a conversation without a message: nothing would ever delete it', async () => {
    expect((await ask({ action: 'alerts', on: true, phone: phone(), bookingID: 'MEM1' }, { auth: member })).json).toEqual({ ok: false, code: 'NO_MESSAGES' });
    expect(session(M)).toBeUndefined();
  });
});

it('the conversation is kept from the end of the trip, not from a message weeks before it', async () => {
  await ask({ action: 'send', bookingID: 'MEM1', text: 'Hi' }, { auth: member });
  expect(new Date(session(M).keepFromMs).toISOString()).toBe('2027-03-10T14:59:00.000Z');
});

/** 운영자 2026-12-29 "매일 9시~21시로", "메신저만 바꿔": 같은 화면에서 두 시간이 보이지 않는다. 다른 곳은 평일 10~18시 그대로다. */
describe('the messenger answers every day from 9 to 21, only the messenger', () => {
  const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
  const NEW = { ko: '매일 9:00~21:00', en: 'very day, 9:00 to 21:00 Korea time', ja: '毎日9:00～21:00（韓国時間）', zh: '每天9:00至21:00（韩国时间）' };
  /** 담당자의 시간을 평일이나 18시로 말하는 글. 환불의 "영업일", 투어가 쉬는 "평일 공휴일"은 아니다. */
  const OLD = /10:00\D{1,6}18:00|10[~～-]18|on weekdays|lunch break|점심시간|昼休み|午休|(?:담당자|상담)[^.]{0,20}평일|対応時間[^。]{0,6}平日|(?:人工|工作人员)[^。]{0,12}工作日/;
  it.each(LANGS)('the line on the screen (%s)', (lang) => {
    expect(BOOKING_CHAT_COPY[lang].staffHours).toBe(MESSENGER_HOURS[lang]);
    expect(MESSENGER_HOURS[lang]).toMatch(/9:00\D{1,4}21:00/);
  });
  it.each(LANGS)('every sentence the AI can send (%s)', (lang) => {
    const manual = loadChatEntries() as any[];
    const said = [HANDOFF_REPLY[lang], CHAT_REST[lang], ...manual.map((entry) => entry[lang]).filter(Boolean)];
    expect(said.length).toBeGreaterThan(150);
    expect(said.filter((text) => OLD.test(text)).length).toBeGreaterThan(4); // 정규식이 옛 글을 알아본다
    expect(said.map((text) => withMessengerHours(text, manual)).filter((text) => OLD.test(text))).toEqual([]);
    for (const text of [HANDOFF_REPLY[lang], CHAT_REST[lang]]) expect(withMessengerHours(text, manual)).toContain(NEW[lang]);
    const untouched = manual.find((entry) => entry.id === 'CXL-3')[lang];
    expect(withMessengerHours(untouched, manual)).toBe(untouched);
  });
  it.each([['ko', '언제 답을 받을 수 있나요?'], ['en', 'When do you answer?'], ['ja', 'いつ返事をもらえますか？'], ['zh', '你们什么时候回复？']] as const)('a real answer in %s, and what staff sees of it', async (language, question) => {
    const text = `CHECK | status=answer | lang=${language} | money=no | entries=INFO-1`;
    s.generate.mockResolvedValue({ response: { text: () => text, candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] } });
    const { json } = await ask({ action: 'send', bookingID: 'MEM1', text: question, language }, { auth: member });
    const reply = json.data.messages.at(-1).text;
    expect(reply).toMatch(language === 'ko' ? /매일 9:00~21:00/ : /9:00\D{1,4}21:00/);
    expect(reply).not.toMatch(OLD);
    expect(s.notify.mock.lastCall![1]).not.toMatch(OLD);
    s.generate.mockRejectedValue(new Error('down')); // AI 가 멈췄을 때 넘기는 글
    const failed = await ask({ action: 'send', bookingID: 'MEM1', text: question, language }, { auth: member });
    expect(failed.json.data.messages.at(-1).text).toContain(NEW[language]);
  });
  it('the site chat still says weekdays 10 to 18', async () => {
    const { json } = await call(siteChat, { message: 'When do you answer?', language: 'en' });
    expect(json.data.reply).toContain('weekdays 10:00 to 18:00 Korea time');
    expect(chatFailureReply('en', 'x', [], true).reply).toContain('on weekdays, 10:00 to 18:00 Korea time');
  });
});
