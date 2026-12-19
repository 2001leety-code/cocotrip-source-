/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 디스코드 운영자 알림에 손님 정보가 안 나간다 (2026-12-19).
 * 글을 만드는 **실제 함수**에 가짜 손님 값을 넣고, fetch 로 디스코드에 나가는 본문 전체를 본다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

let db: any;
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/user-auth.js', () => ({
  verifyUserToken: async () => ({ ok: true, email: 'guest.kim@example.com', uid: 'u1' }),
  verifyFirebaseIdentityToken: async () => ({ ok: false }),
}));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({ checkIpRateLimit: async () => ({ ok: true }), getClientIp: () => '127.0.0.1' }));
vi.mock('../../api/_shared/translator.js', () => ({ detectAndTranslate: async () => ({ sourceLang: 'en', isOriginal: true, translation: null }) }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({
  refundPaypalCapture: async () => ({ ok: true, final: true, httpStatus: 201, refund: { id: 'RF-1', status: 'COMPLETED', amount: { value: '99.00', currency_code: 'USD' } } }),
}));
vi.mock('../../api/_shared/slot-capacity.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  releaseSlotForCanceledOrder: async () => ({ ok: true, released: false, reason: 'NO_SNAPSHOT_BINDING' }),
}));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => undefined) }));

const { discordSafeText, FIXED_LINES } = await import('../../api/_shared/discord-safe-text.js');
const { notify, notifyLong, sendDiscord } = await import('../../api/_shared/notify.js');
const telegram = await import('../../api/_telegram.js');
const { productDisplayLabel } = await import('../../api/_shared/pricing.js');
const { buildChatTelegramMessage } = await import('../../api/_shared/chat-telegram-message.js');
const { sendPlanCreatedTelegram } = await import('../../api/_plan-ready-push.js');

// ── 가짜 손님. 메모는 허용 이름표까지 흉내 낸다. ──
const NAME = '홍길동Kim';
const EMAIL = 'guest.kim@example.com';
const PHONE = '+82 10-1234-5678';
const ADDRESS = '종로구 북촌로 77 한옥';
const MESSENGER = 'kakao_hong77';
const SECRET = '무릎 수술 뒤라 천천히';
const MEMO = `${SECRET}\n상품: ${NAME} 생일 투어\n인원: ${NAME} 외 2명\n금액: 010 1234 5678\n예약번호: ${MESSENGER}\n⏰ ${NAME}`;
const LEAKS = [NAME, '홍길동', EMAIL, 'guest.kim', PHONE, '1234-5678', '010 1234 5678', '821012345678', ADDRESS, '북촌로', MESSENGER, SECRET, '생일'];

let discord: string[];
let telegramCalls: number;
const ENV = ['VERCEL_ENV', 'DISCORD_WEBHOOK_URL', 'OPERATOR_ALERT_PRIMARY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.VERCEL_ENV = 'production';
  process.env.DISCORD_WEBHOOK_URL = 'https://discord.invalid/hook';
  process.env.OPERATOR_ALERT_PRIMARY = 'discord';
  process.env.TELEGRAM_BOT_TOKEN = 'fake-token';
  process.env.TELEGRAM_CHAT_ID = '123';
  discord = [];
  telegramCalls = 0;
  db = createFakeFirestore({});
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    if (String(url).startsWith('https://discord.invalid')) discord.push(String(init.body));
    else telegramCalls += 1;
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }), text: async () => '' };
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 디스코드에 나간 요청 본문 전체 — 손님 값 0번, 멘션 끔, 관리자 주소 한 줄. */
function sentText(count = 1) {
  expect(discord).toHaveLength(count);
  expect(telegramCalls).toBe(0);
  for (const raw of discord) {
    for (const leak of LEAKS) expect(raw, `샌 값: ${leak}`).not.toContain(leak);
    const body = JSON.parse(raw);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(Object.keys(body).sort()).toEqual(['allowed_mentions', 'content']);
  }
  const text = discord.map((raw) => JSON.parse(raw).content).join('\n');
  expect(text).toContain('https://cocotripkr.com/admin/ai-center');
  return text;
}

const booking = {
  bookingRef: 'CT-20261219-AB12', customerName: NAME, customerEmail: EMAIL, customerPhone: PHONE,
  product: 'charter_dmz', tourDate: '2026-12-30', pickupTime: '09:30', paxCount: 3, vehicleType: 'staria',
  pickupLocation: ADDRESS, dropoffLocation: ADDRESS, memo: MEMO, amountUSD: '199.00', amountKRW: 350000,
  exchangeRate: 1430, couponApplied: 'WELCOME10', transactionId: '8AB12345CD678901E',
  airport: { terminal: 'T1', flightNumber: 'KE123', luggage: { small: 1, medium: 1, large: 0 } },
};

describe('실제 알림 글 → 디스코드 본문에 손님 값 0번', () => {
  it('배차 요청', async () => {
    await telegram.sendDispatchAlert(booking);
    const t = sentText();
    expect(t).toContain('신규 배차 요청');
    expect(t).toContain('예약번호: CT-20261219-AB12');
    expect(t).toContain(`상품: ${productDisplayLabel('charter_dmz')}`);
    expect(t).toContain('날짜: 2026-12-30');
    expect(t).toContain('인원: 3명');
    expect(t).toContain('차종: staria');
    expect(t).not.toContain('KE123');
  });

  it('결제 완료 · 새 예약(옛 글)', async () => {
    await telegram.sendBookingPaymentAlert(booking);
    const t = sentText();
    expect(t).toContain('예약번호: CT-20261219-AB12');
    expect(t).toContain('결제 금액: $199.00 USD');
    expect(t).toContain('원화 환산: ₩350,000');
    expect(t).not.toContain('8AB12345CD678901E');
    discord = [];
    await telegram.sendBookingAlert(booking);
    expect(sentText()).toContain('날짜: 2026-12-30');
  });

  it('오류 알림(두 가지 부르는 법) · AI 플랜 생성', async () => {
    await telegram.sendErrorAlert('booking-processor', new Error(`메일 실패 ${EMAIL} ${NAME}`));
    expect(sentText()).toContain('함수: booking-processor');
    discord = [];
    await telegram.sendErrorAlert({ title: 'AI 플랜 실패', context: { email: EMAIL, memo: MEMO, 인원: PHONE } } as any);
    expect(sentText()).toContain('AI 플랜 실패');
    discord = [];
    await sendPlanCreatedTelegram({ orderId: 'ORD-1', guestName: NAME, email: EMAIL, area: ADDRESS, durationDays: 3, pax: 2, planId: 'plan-abc-123' } as any);
    const t = sentText();
    expect(t).toContain('일수: 3일');
    expect(t).not.toContain('plan-abc-123');
  });

  it('고객 채팅 문의 = 본문 없이 한 줄', async () => {
    await notify('inquiry', buildChatTelegramMessage({ sessionId: MESSENGER, customerMessage: `${MEMO} ${PHONE}`, customerReply: NAME, kst: '10:00' } as any));
    expect(sentText().split('\n')).toEqual(['**🔒 고객 문의 도착**', '본문은 생략했습니다.', '자세히: https://cocotripkr.com/admin/ai-center']);
  });

  it('견적 문의 접수(실제 핸들러) = 본문 없이 한 줄', async () => {
    const { default: handler } = await import('../../api/inquiry-submit.js');
    let status = 0;
    let payload = '';
    await handler({
      method: 'POST', headers: {}, socket: { remoteAddress: '127.0.0.1' },
      body: { vehicle: 'bus', eventDate: '2099-09-10', eventPax: 7, eventDetails: MEMO, contactName: NAME, contactEmail: EMAIL, contactPhone: PHONE, whatsapp: PHONE, pax: 7, details: MEMO, name: NAME, email: EMAIL, phone: PHONE },
    } as any, { writeHead(c: number) { status = c; }, end(v = '') { payload = v; } } as any);
    expect(status, payload).toBe(200);
    expect(sentText().split('\n')).toEqual(['**📩 새 견적 문의 도착**', '자세히: https://cocotripkr.com/admin/ai-center']);
  });

  it('배차 안 된 예약 알림(크론 실제 핸들러) — 이름·상품 손글씨는 빠지고 번호만', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const q: any = { where: () => q, get: async () => [{ id: 'd1', data: () => ({ ...booking, tourDate: today, status: 'CONFIRMED', productType: `${NAME} 투어` }) }] };
    db = { collection: () => q };
    process.env.CRON_SECRET = 'cron-secret';
    const { default: cron } = await import('../../api/_crons/dispatch-reminder.js');
    const res: any = { status() { return res; }, json() { return res; }, end() { return res; } };
    await cron({ method: 'GET', headers: { authorization: 'Bearer cron-secret' }, query: {} } as any, res);
    delete process.env.CRON_SECRET;
    const t = sentText();
    expect(t).toContain('배차 미입력 1건');
    expect(t).toContain('- CT-20261219-AB12');
  });

  it('예약 취소·환불(실제 핸들러) — 세 통 모두', async () => {
    db = createFakeFirestore({
      'bookings/CT-20261219-AB12': {
        bookingRef: 'CT-20261219-AB12', userEmail: EMAIL, uid: 'u1', status: 'CONFIRMED', captureID: 'CAP-1', productType: 'charter_dmz',
        tourDate: '2099-12-30', tourTime: '10:00', paxCount: 3, amountUSD: '99.00', amountKRW: 143000, currency: 'USD', paypalEnvironment: 'live',
        pickupLocation: ADDRESS, dropoffLocation: ADDRESS, memo: MEMO,
      },
    });
    const { default: cancel } = await import('../../api/cancelBooking.js');
    const out = { code: 0, body: '' };
    await cancel({ method: 'POST', url: '/api/cancelBooking', headers: { host: 'unit.test', authorization: 'Bearer t' }, body: { bookingID: 'CT-20261219-AB12', reason: MEMO } } as any,
      { writeHead(c: number) { out.code = c; }, end(b?: string) { out.body = b || ''; } } as any);
    expect(out.code, out.body).toBe(200);
    const t = sentText(3);
    expect(t).toContain('예약 취소·환불 처리');
    expect(t).toContain('배차 취소');
    expect(t).toContain('환불액: $99.00 (100%)');
    expect(t).toContain('2099-12-30');
  });

  it('예약 변경(실제 핸들러) — 바뀐 메모 글이 안 나간다', async () => {
    db = createFakeFirestore({
      'bookings/ORD-G1': { bookingRef: 'CT-20261219-AB12', userEmail: EMAIL, uid: 'u1', payerName: NAME, status: 'CONFIRMED', productType: 'charter_dmz', tourDate: '2099-12-30', tourTime: '10:00', paxCount: 1, memo: MEMO, paypalEnvironment: 'live' },
    });
    const { default: modify } = await import('../../api/modifyBooking.js');
    const out = { code: 0, body: '' };
    await modify({ method: 'POST', url: '/api/modifyBooking', headers: { host: 'unit.test', authorization: 'Bearer t' }, body: { bookingID: 'ORD-G1', changes: { memo: `${PHONE} ${MEMO}` } } } as any,
      { writeHead(c: number) { out.code = c; }, end(b?: string) { out.body = b || ''; } } as any);
    expect(out.code, out.body).toBe(200);
    await vi.waitFor(() => expect(discord).toHaveLength(1));
    expect(sentText().split('\n')).toEqual(['**🟡 [예약 변경]**', '예약번호: CT-20261219-AB12', '자세히: https://cocotripkr.com/admin/ai-center']);
  });

  it('긴 글 — 나눈 조각의 첫 줄(손님 줄)이 제목으로 새지 않는다', async () => {
    const list = Array.from({ length: 300 }, (_, i) => `${i + 1}. ${NAME} ${PHONE} ${ADDRESS}`).join('\n');
    await notifyLong('admin', `☀️ <b>모닝 리포트</b>\n${list}`);
    expect(sentText()).toContain('모닝 리포트');
    discord = [];
    await telegram.sendLongMessage(`☀️ <b>모닝 리포트</b>\n${list}`);
    sentText();
    discord = [];
    const { notifyOperatorLong } = await import('../../api/_shared/operator-alerts.js');
    await notifyOperatorLong('todo', `📋 <b>운영자 할 일</b>\n${list}`);
    sentText();
  });
});

describe('남길 줄 목록의 경계', () => {
  it.each([
    ['이름표 없는 줄', '담당: 없음', NAME],
    ['허용 이름표 + 다른 꼴의 값', `인원: ${NAME}`, NAME],
    ['허용 이름표 + 전화번호', '금액: 010 1234 5678', '1234'],
    ['상품에 손글씨', `상품: ${NAME}님 투어`, NAME],
    ['상태에 자유 글(굵지 않은 이름표)', '상태: Kim', 'Kim'],
    ['번호 목록 뒤 이름', ` - <code>CT-20261219-AB12</code> ${NAME} (3명)`, NAME],
    ['번호 자리에 이메일', `예약번호: ${EMAIL}`, 'guest.kim'],
  ])('%s → 값이 빠진다', (_label, line, leak) => {
    expect(discordSafeText(`🔔 <b>알림</b>\n${line}`)).not.toContain(leak);
  });

  it('제목에 들어간 이메일·전화 꼴은 가리고, 평문 제목은 ":" 뒤를 자른다', () => {
    expect(discordSafeText(`<b>실패 ${EMAIL} ${PHONE}</b>`).split('\n')[0]).toBe('**실패 [가림] [가림]**');
    expect(discordSafeText(`🔴 환불 실패: ${NAME} 카드 거절`).split('\n')[0]).toBe('**🔴 환불 실패**');
  });

  it('빈 글도 빈 본문을 보내지 않고, 빈칸이 아주 긴 메모도 금방 끝난다', () => {
    expect(discordSafeText('')).toContain('운영자 알림');
    const started = Date.now();
    discordSafeText(`<b>알림</b>\n메모 a${' '.repeat(20000)}b`);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('MOOD 글은 날짜·금액만', () => {
    const t = discordSafeText(`<b>MOOD 예약</b>\n${NAME} · 2026-12-30 10:00\n${ADDRESS}\n스타리아 8시간 — 350,000원\n잔액 1,200,000원\n예약자: ${NAME}`);
    expect(t.split('\n').slice(1, -1)).toEqual(['날짜: 2026-12-30 10:00', '금액: 350,000원']);
  });

  it('돈 처리 안내 문장은 남고, 그 문장이 소스에 그대로 있다(문구를 바꾸면 여기서 걸린다)', () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (
      e.isDirectory() ? walk(resolve(dir, e.name)) : e.name.endsWith('.js') && e.name !== 'discord-safe-text.js' ? [readFileSync(resolve(dir, e.name), 'utf8')] : []
    ));
    const source = walk(resolve(process.cwd(), 'api')).join('\n');
    for (const line of FIXED_LINES) {
      expect(discordSafeText(`<b>제목</b>\n${line}`)).toContain(line);
      expect(source, line).toContain(line.replace(/^자동환불: .*/, '자동환불: '));
    }
  });

  it('상품표(pricing.js)의 모든 이름이 남는다 — 새 상품을 넣으면 PRODUCT_KEYS 에도 넣는다', () => {
    const src = readFileSync(resolve(process.cwd(), 'api/_shared/pricing.js'), 'utf8');
    const table = src.slice(src.indexOf('function productDisplayLabel'));
    const keys = [...table.slice(0, table.indexOf('};')).matchAll(/^\s*'?([a-z_]+)'?:\s*['"]/gm)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(10);
    for (const key of keys) {
      expect(discordSafeText(`<b>제목</b>\n상품: ${key}`), key).toContain(`상품: ${productDisplayLabel(key)}`);
      expect(discordSafeText(`<b>제목</b>\n상품: ${productDisplayLabel(key)}`), key).toContain(`상품: ${productDisplayLabel(key)}`);
    }
  });

  it('직접 sendDiscord 를 불러도 걸러진다', async () => {
    await sendDiscord(`🔔 <b>알림</b>\n고객: ${NAME}\n연락처: ${PHONE}\n날짜: 2026-12-30`);
    expect(sentText()).toContain('날짜: 2026-12-30');
  });
});
