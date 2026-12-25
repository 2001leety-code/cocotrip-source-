/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 운영자 알림의 주 길 스위치 OPERATOR_ALERT_PRIMARY (2026-12-19).
 *   없음·telegram·모르는 값 = 지금과 똑같이 텔레그램 / discord = 디스코드 결과를 돌려주고, 못 보내면 텔레그램으로 대신.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let db: any;
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn(), cert: vi.fn(), getApps: () => [{}] }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => db, FieldValue: { serverTimestamp: () => 'TS' } }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/marketing-optout.js', () => ({ isMarketingOptedOut: async () => false, buildUnsubscribeUrl: () => 'https://unit.invalid/unsub' }));

const { notify, notifyLong, sendDiscord, operatorAlertPrimary, discordMirrorText, sendPlainOperatorAlert } = await import('../../api/_shared/notify.js');
const { sendMessage, sendLongMessage } = await import('../../api/_telegram.js');
const { notifyOperator, notifyOperatorLong } = await import('../../api/_shared/operator-alerts.js');

const HOOK = 'https://discord.invalid/hook-secret';
const ENV = ['VERCEL_ENV', 'DISCORD_WEBHOOK_URL', 'DISCORD_MIRROR_INQUIRY_ENABLED', 'OPERATOR_ALERT_PRIMARY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'TELEGRAM_BOOKING_BOT_TOKEN', 'TELEGRAM_INQUIRY_BOT_TOKEN', 'CRON_SECRET', 'REVIEW_REQUEST_ENABLED', 'PREVIEW_RECOVERY_ENABLED'];
const saved: Record<string, string | undefined> = {};
let warn: ReturnType<typeof vi.spyOn>;
let calls: { to: 'discord' | 'telegram'; body: any }[];
let discordReply: (n: number) => any;
let telegramReply: (n: number) => any;
let urls: string[];

const reply = (status: number, body: any = null, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300, status, headers: { get: (k: string) => headers[k.toLowerCase()] || null }, json: async () => { if (body === null) throw new Error('no body'); return body; },
});
const saved200 = () => reply(200, { id: 'm1' }); // wait=true 일 때 디스코드가 돌려주는 글 번호
const to = (name: string) => calls.filter((c) => c.to === name);
const text = `🔔 <b>알림</b>\n날짜: 2026-12-30`;

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.VERCEL_ENV = 'production';
  process.env.DISCORD_WEBHOOK_URL = HOOK;
  process.env.TELEGRAM_BOT_TOKEN = 'fake-token';
  process.env.TELEGRAM_CHAT_ID = '123';
  calls = [];
  urls = [];
  discordReply = saved200;
  telegramReply = () => reply(200, { ok: true, result: { message_id: 7 } });
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    const kind = String(url).startsWith('https://discord.invalid') ? 'discord' : 'telegram';
    calls.push({ to: kind, body: JSON.parse(init.body) });
    urls.push(String(url));
    if (kind === 'discord') return discordReply(to('discord').length);
    return telegramReply(to('telegram').length);
  }));
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sendDiscord — 결과를 돌려준다', () => {
  it('글 번호가 와야 sent, 주소 없음 = skipped(요청 0번)', async () => {
    expect(await sendDiscord(text)).toEqual({ ok: true, delivery: 'sent' });
    expect(urls).toEqual([`${HOOK}?wait=true`]);
    process.env.DISCORD_WEBHOOK_URL = `${HOOK}?thread_id=9&wait=false`;
    await sendDiscord(text);
    expect(urls[1]).toBe(`${HOOK}?thread_id=9&wait=true`);
    for (const noId of [reply(204), reply(200, {})]) { // 저장했는지 모른다
      discordReply = () => noId;
      expect(await sendDiscord(text)).toEqual({ ok: false, delivery: 'unknown', error: 'discord_no_message_id' });
    }
    delete process.env.DISCORD_WEBHOOK_URL;
    calls = [];
    expect(await sendDiscord(text)).toEqual({ ok: false, delivery: 'skipped', error: 'no_webhook_url' });
    expect(calls).toHaveLength(0);
  });

  it.each([[400, 'rejected'], [401, 'rejected'], [403, 'rejected'], [404, 'rejected'], [500, 'unknown'], [503, 'unknown']])('HTTP %i = %s, 다시 보내지 않는다', async (status, delivery) => {
    discordReply = () => reply(status);
    expect(await sendDiscord(text)).toMatchObject({ ok: false, delivery });
    expect(to('discord')).toHaveLength(1);
  });

  it.each([
    ['본문 retry_after(초)', { retry_after: 0.5 }, {}, 500],
    ['머리글 Retry-After(초)', null, { 'retry-after': '1' }, 1000],
    ['2초까지는 기다린다', { retry_after: 2 }, {}, 2000],
  ])('429: %s 만큼 기다렸다 한 번 더', async (_l, body, headers, waitMs) => {
    vi.useFakeTimers();
    discordReply = (n) => (n === 1 ? reply(429, body, headers as any) : saved200());
    const p = sendDiscord(text);
    await vi.advanceTimersByTimeAsync(waitMs - 1);
    expect(to('discord')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ ok: true, delivery: 'sent' });
    expect(to('discord')).toHaveLength(2);
  });

  it('429 가 2초보다 더 기다리라면 다시 보내지 않고 바로 rejected', async () => {
    discordReply = () => reply(429, { retry_after: 60 });
    expect(await sendDiscord(text)).toMatchObject({ ok: false, delivery: 'rejected' });
    expect(to('discord')).toHaveLength(1);
  });

  it('첫 답이 늦은 429 여도 합쳐서 5초를 안 넘는다', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_u: any, init: any) => new Promise((resolve, reject) => {
      calls.push({ to: 'discord', body: null });
      const t = to('discord').length === 1 ? setTimeout(() => resolve(reply(429, { retry_after: 0.5 })), 3000) : undefined;
      init.signal.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
    })));
    const p = sendDiscord(text);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toMatchObject({ ok: false, delivery: 'unknown' });
    expect(to('discord')).toHaveLength(2);
  });

  it('429 가 두 번이면 rejected, 세 번째는 없다', async () => {
    discordReply = () => reply(429, { retry_after: 0.01 });
    expect(await sendDiscord(text)).toMatchObject({ ok: false, delivery: 'rejected' });
    expect(to('discord')).toHaveLength(2);
  });

  it('네트워크 오류·4초 초과 = unknown, 오류 글에 웹훅 주소가 안 섞인다', async () => {
    discordReply = () => { throw new TypeError(`fetch failed ${HOOK}`); };
    const net = await sendDiscord(text);
    expect(net).toMatchObject({ ok: false, delivery: 'unknown' });
    expect(JSON.stringify([net, warn.mock.calls])).not.toContain('hook-secret');

    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_u: any, init: any) => new Promise((_r, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })));
    const p = sendDiscord(text);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await p).toMatchObject({ ok: false, delivery: 'unknown' });
  });

  it.each([[500, 'unknown'], [404, 'unknown']])('두 번째 조각이 %i → sent 가 아니다(앞 조각은 이미 갔으므로 %s)', async (status, delivery) => {
    discordReply = (n) => (n === 1 ? saved200() : reply(status));
    const long = `<b>목록</b>\n${Array.from({ length: 150 }, (_, i) => ` - <code>CT-20261219-${1000 + i}</code> 이름`).join('\n')}`;
    expect(await sendDiscord(long)).toMatchObject({ ok: false, delivery });
    expect(to('discord')).toHaveLength(2);
  });
});

describe('기본값 = 지금과 똑같다', () => {
  it.each([undefined, '', 'telegram', 'slack'])('OPERATOR_ALERT_PRIMARY=%s → 텔레그램 결과·글 그대로, 디스코드는 사본', async (value) => {
    if (value !== undefined) process.env.OPERATOR_ALERT_PRIMARY = value;
    expect(operatorAlertPrimary()).toBe('telegram');
    const markup = { inline_keyboard: [[{ text: 'x', url: 'https://x.invalid' }]] };
    expect(await notify('admin', text, { replyMarkup: markup } as any)).toEqual({ ok: true, channel: 'admin', fallback: expect.anything(), messageId: 7, delivery: 'sent', truncated: false });
    expect(to('telegram').map((c) => c.body)).toEqual([{ chat_id: '123', text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: markup }]);
    expect(to('discord')).toHaveLength(1);

    calls = [];
    discordReply = () => reply(500); // 사본 실패는 결과에 영향 없음
    expect(await notifyOperator('refund', text)).toEqual({ ok: true, category: 'refund', messageId: 7 });
    expect(await sendMessage(text)).toEqual({ ok: true, result: { message_id: 7 } });
    expect(to('telegram')).toHaveLength(2);
  });

  it('지금 운영처럼 두 값이 다 없으면 디스코드 0번, 텔레그램만', async () => {
    delete process.env.DISCORD_WEBHOOK_URL;
    expect(await notify('booking', text)).toMatchObject({ ok: true, delivery: 'sent', messageId: 7 });
    await sendPlainOperatorAlert('🟡 [예약 변경]\nCT-20261219-AB12');
    expect(to('discord')).toHaveLength(0);
    expect(to('telegram').map((c) => c.body.text)).toEqual([text, '🟡 [예약 변경]\nCT-20261219-AB12']);
  });

  it('텔레그램 설정이 없을 때의 결과도 그대로: skipped / 오류 던짐 / no_token_or_chat', async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(await notify('booking', text)).toEqual({ ok: false, channel: 'booking', error: 'no_token_or_chat', delivery: 'skipped' });
    await expect(sendMessage(text)).rejects.toThrow('Telegram 환경변수가 설정되지 않았습니다.');
    expect(await notifyOperator('refund', text)).toEqual({ ok: false, category: 'refund', error: 'no_token_or_chat' });
  });

  it('긴 글은 텔레그램에 지금과 같은 조각으로 나뉘고 notifyLong 은 첫 조각 결과를 돌려준다', async () => {
    const long = `<b>제목</b>\n${'가'.repeat(9000)}`;
    telegramReply = (n) => (n === 1 ? reply(200, { ok: true, result: { message_id: 11 } }) : reply(400, { ok: false, description: 'x' }));
    expect(await notifyLong('admin', long)).toMatchObject({ ok: true, delivery: 'sent', messageId: 11 });
    telegramReply = (n) => (n === 1 ? reply(400, { ok: false, description: 'x' }) : reply(200, { ok: true, result: { message_id: 12 } }));
    calls = [];
    expect(await notifyLong('admin', long)).toMatchObject({ ok: false, delivery: 'rejected' });
    telegramReply = () => reply(200, { ok: true, result: { message_id: 7 } });
    calls = [];
    expect(await notifyLong('admin', long)).toMatchObject({ ok: true, delivery: 'sent' });
    expect(to('telegram').map((c) => c.body.text).join('')).toBe(long);
    expect(to('telegram')).toHaveLength(3);
    calls = [];
    await sendLongMessage(long);
    expect(to('telegram').map((c) => c.body.text).join('')).toBe(long);
    calls = [];
    expect(await notifyOperatorLong('todo', long)).toMatchObject({ ok: true, category: 'todo' });
    expect(to('telegram').map((c) => c.body.text).join('')).toBe(`<b>[운영자 알림 · ${to('telegram')[0].body.text.split(' · ')[1].split(']')[0]}]</b>\n${long}`);
  });

  it('문의는 켠 값이 없으면 디스코드로 안 간다', async () => {
    await notify('inquiry', text);
    expect(to('discord')).toHaveLength(0);
    expect(to('telegram')).toHaveLength(1);
    expect(discordMirrorText('inquiry', text, {})).toBeNull();
  });
});

describe('OPERATOR_ALERT_PRIMARY=discord', () => {
  beforeEach(() => { process.env.OPERATOR_ALERT_PRIMARY = 'discord'; });

  it('디스코드가 받으면 텔레그램 0번 — 네 가지 부르는 법 모두', async () => {
    expect(await notify('booking', text)).toEqual({ ok: true, channel: 'booking', delivery: 'sent' });
    expect(await sendMessage(text)).toMatchObject({ ok: true, delivery: 'sent' });
    expect(await notifyOperator('refund', text)).toEqual({ ok: true, category: 'refund', delivery: 'sent' });
    await sendPlainOperatorAlert('🟡 [예약 변경]\nCT-20261219-AB12');
    expect(to('discord')).toHaveLength(4);
    expect(to('telegram')).toHaveLength(0);
  });

  it.each([['rejected', 404], ['unknown', 500], ['skipped', 0]])('%s → 텔레그램 설정이 살아 있으면 대신 보내고 그 결과를 돌려준다', async (_d, status) => {
    if (status) discordReply = () => reply(status); else delete process.env.DISCORD_WEBHOOK_URL;
    expect(await notify('booking', text)).toMatchObject({ ok: true, channel: 'booking', delivery: 'sent', messageId: 7 });
    expect(await notifyOperator('refund', text)).toEqual({ ok: true, category: 'refund', messageId: 7 });
    expect(await sendMessage(text)).toEqual({ ok: true, result: { message_id: 7 } });
    expect(to('telegram')).toHaveLength(3);
  });

  it.each([['unknown', 500], ['rejected', 404]])('디스코드 %s + 텔레그램도 거절 → 디스코드가 몰랐으면 끝까지 unknown(다시 보내면 겹친다)', async (delivery, status) => {
    discordReply = () => reply(status);
    telegramReply = () => reply(400, { ok: false, description: 'blocked' });
    expect(await notify('booking', text)).toMatchObject({ ok: false, channel: 'booking', delivery });
    const plainError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await sendPlainOperatorAlert('🟡 [예약 변경]\nCT-20261219-AB12');
    expect(plainError).toHaveBeenCalledWith('[notify:plain] 운영자 알림 실패:', 'unknown');
  });

  it.each([
    ['notify', () => notify('booking', text)],
    ['notifyLong', () => notifyLong('booking', `<b>제목</b>\n${'가'.repeat(9000)}`)],
    ['notifyOperator', () => notifyOperator('refund', text)],
    ['sendMessage', () => sendMessage(text).catch((e: Error) => ({ ok: false, delivery: 'unknown', thrown: e.message }))],
  ])('%s: 대신 보내는 텔레그램이 답이 없으면 5초 뒤 unknown 으로 끝난다', async (_n, send) => {
    vi.useFakeTimers();
    discordReply = () => reply(404);
    telegramReply = () => new Promise(() => {});
    let done: any;
    void send().then((r: any) => { done = r; });
    await vi.advanceTimersByTimeAsync(4900);
    expect(done).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toMatchObject({ ok: false, delivery: 'unknown' });
  });

  it('잘못된 웹훅 주소 = 나간 적 없음(rejected), 요청 0번', async () => {
    process.env.DISCORD_WEBHOOK_URL = 'not a url';
    expect(await sendDiscord(text)).toEqual({ ok: false, delivery: 'rejected', error: 'discord_bad_url' });
    expect(to('discord')).toHaveLength(0);
  });

  it.each([['rejected', 404], ['unknown', 500], ['skipped', 0]])('%s + 텔레그램 설정 없음 → 디스코드 결과 그대로', async (delivery, status) => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    if (status) discordReply = () => reply(status); else delete process.env.DISCORD_WEBHOOK_URL;
    expect(await notify('booking', text)).toMatchObject({ ok: false, channel: 'booking', delivery });
    expect(await notifyOperator('refund', text)).toMatchObject({ ok: false, category: 'refund', delivery });
    await expect(sendMessage(text)).rejects.toThrow('Discord 전송 실패');
    expect(to('telegram')).toHaveLength(0);
  });

  it('문의도 늘 한 줄을 보내고, 대신 보낼 때만 텔레그램에 본문이 간다', async () => {
    expect(await notify('inquiry', '<b>웹 채팅 문의</b>\n비밀 본문')).toMatchObject({ delivery: 'sent' });
    expect(to('discord')[0].body.content).toContain('고객 문의 도착');
    expect(to('discord')[0].body.content).not.toContain('비밀');
    discordReply = () => reply(500);
    await notify('inquiry', '<b>웹 채팅 문의</b>\n비밀 본문');
    expect(to('telegram')[0].body.text).toContain('비밀 본문');
  });

  it('단추 달린 글은 단추 대신 관리자 주소', async () => {
    await notify('admin', text, { replyMarkup: { inline_keyboard: [[{ text: '승인', callback_data: 'dec:1:approve' }]] } } as any);
    expect(JSON.stringify(to('discord')[0].body)).not.toContain('callback_data');
    expect(to('discord')[0].body.content).toContain('https://cocotripkr.com/admin/ai-center');
  });

  it('미리보기에서는 두 길 모두 0번', async () => {
    process.env.VERCEL_ENV = 'preview';
    for (const r of [await notify('booking', text), await notifyLong('booking', text), await sendDiscord(text), await sendMessage(text), await sendLongMessage(text), await notifyOperator('refund', text), await notifyOperatorLong('refund', text)]) {
      expect(r).toMatchObject({ suppressed: true });
    }
    await sendPlainOperatorAlert(text);
    expect(calls).toHaveLength(0);
  });
});

describe('크론 요약 3개 — 텔레그램 설정이 없어도 디스코드로 간다', () => {
  it.each(['refund-reminder', 'review-request', 'preview-lead-recovery'])('%s', async (job) => {
    process.env.OPERATOR_ALERT_PRIMARY = 'discord';
    delete process.env.TELEGRAM_BOT_TOKEN;
    process.env.CRON_SECRET = 'cron-secret';
    process.env.REVIEW_REQUEST_ENABLED = 'true';
    process.env.PREVIEW_RECOVERY_ENABLED = 'true';
    const createdAt = new Date(Date.now() - 30 * 3600e3);
    const row = {
      bookingRef: 'CT-20261219-AB12', payerEmail: 'guest@example.com', emailLower: 'guest@example.com', payerName: 'Guest', status: 'CONFIRMED',
      productType: 'charter_dmz', tourTime: '10:00', paxCount: 2, language: 'en', createdAtMs: createdAt.getTime(), marketingConsent: true,
      tourDate: new Date(Date.now() + (job === 'refund-reminder' ? 105 : -15) * 3600e3).toISOString().slice(0, 10), // 한국 시각 나흘 뒤(환불 안내) · 어제(리뷰)
    };
    const doc = { id: 'd1', exists: true, data: () => row, ref: { get: async () => ({ exists: true, data: () => row }), update: async () => undefined, set: async () => undefined } };
    const q: any = { where: () => q, orderBy: () => q, limit: () => q, doc: () => ({ get: async () => ({ exists: false, data: () => undefined }), set: async () => undefined }), get: async () => ({ size: 1, empty: false, docs: [doc], forEach: (f: any) => [doc].forEach(f) }) };
    const none: any = { where: () => none, limit: () => none, get: async () => ({ empty: true, size: 0, docs: [] }) }; // 이탈 메일: 아직 예약으로 안 이어진 손님
    db = { collection: (name: string) => (job === 'preview-lead-recovery' && name === 'bookings' ? none : q) };
    const { default: cron } = await import(`../../api/_crons/${job}.js`);
    const out: any = { code: 0, body: null };
    const res: any = { status(c: number) { out.code = c; return res; }, json(b: any) { out.body = b; return res; }, end() { return res; } };
    await cron({ method: 'GET', headers: { authorization: 'Bearer cron-secret' }, query: {} }, res);
    expect(out.code, JSON.stringify(out.body)).toBe(200);
    expect(to('discord'), JSON.stringify(out.body)).toHaveLength(1);
    expect(to('discord')[0].body.content).toMatch(/발송( 성공)?: 1건/);
    expect(to('telegram')).toHaveLength(0);
  });
});
