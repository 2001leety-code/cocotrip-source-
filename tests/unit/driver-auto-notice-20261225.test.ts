/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 Firestore·텔레그램 스캐폴딩 */
/**
 * 기사님께 저절로 묻기·알리기 (2026-12-25). 두 스위치 모두 처음엔 꺼짐. 이름·번호는 모두 지어낸 것이다.
 * 가짜 Firestore 와 가짜 텔레그램(fetch)만 쓰고, 그 사이의 코드는 모두 진짜다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

let db: any;
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));

const { handleCallback } = await import('../../api/telegram-webhook-driver.js') as any;
const { handleDriverOrder } = await import('../../api/telegram-webhook-admin.js') as any;
const { sweepExpiredDispatches } = await import('../../api/_shared/dispatch-sweep.js') as any;
const { askTimeMs, sweepNextDrivers, askNextDriver, queueNextDriver } = await import('../../api/_shared/driver-auto-next.js') as any;
const { sweepOpenNotices, tellDriverOfChange } = await import('../../api/_shared/driver-change-notice.js') as any;
const { sendDispatchToDriver } = await import('../../api/_shared/dispatch-helpers.js') as any;
const { dispatchState } = await import('../../api/_shared/dispatch-state.js') as any;

const ID = 'CT-MADEUP-1';
const at = (iso: string) => Date.parse(`${iso}:00+09:00`);
const NOON = at('2027-01-04T12:00');
let sent: { bot: string; method: string; chat: number; text: string; buttons: boolean }[];
/** 기사 chat 번호 → 텔레그램이 할 답. 없으면 잘 받는다. */
let telegram: Record<string, 'blocked' | 'down'>;
let messageId = 100;

const booking = (over: any = {}) => ({
  status: 'CONFIRMED', productType: 'charter_seoul', tourDate: '2027-01-08', pickupTime: '09:00', paxCount: 4, userEmail: 'guest@example.com',
  pickupLocation: 'Made-up Hotel, Myeongdong, Seoul', customerPhone: '+1 555 0100', dispatchedAt: NOON - 60_000, dispatchedTo: { chatId: 11, name: '가나다' }, dispatchStatus: '',
  createdAt: NOON - 86_400_000, updatedAt: NOON - 60_000, driverName: '가나다', driver: '가나다', driverChatId: 11, ...over,
});
const row = (chat: number, name: string, over: any = {}) => ({
  orderID: ID, driverChatId: chat, driverName: name, status: 'sent', telegramMessageId: 7, sentAt: NOON - 60_000, expiresAt: new Date(NOON + 540_000), ...over,
});
const drivers = {
  'drivers/11': { name: '가나다', vehicle: '차1', active: true, autoOrder: 1 },
  'drivers/22': { name: '라마바', vehicle: '차2', active: true, autoOrder: 2 },
  'drivers/33': { name: '사아자', vehicle: '차3', active: true, autoOrder: 3 },
  'drivers/44': { name: '순서없음', vehicle: '차4', active: true },
};
const NEXT = { driver_auto_next_enabled: true };
const NOTICE = { driver_change_notice_enabled: true };
function world(seed: any = {}, flags: any = NEXT, nowMs = NOON) {
  vi.setSystemTime(nowMs);
  db = createFakeFirestore({
    'admin_config/runtime_flags': flags, ...drivers, [`bookings/${ID}`]: booking(), [`dispatch_messages/${ID}_11`]: row(11, '가나다'), ...seed,
  }, { startMs: nowMs });
}
const get = () => db.__get(`bookings/${ID}`);
const toDriver = (chat?: number) => sent.filter((m) => m.bot === 'drv' && m.method === 'sendMessage' && (!chat || m.chat === chat));
const toOwner = () => sent.filter((m) => m.bot === 'adm').map((m) => m.text);
const press = (chat: number, action: string, message = 7) => handleCallback('drv', { chatId: chat, callbackId: 'cb', callbackData: `${action}:${ID}`, messageId: message });
const sweep = async () => { await sweepExpiredDispatches({ driverBotToken: 'drv', maxBatch: 50, wipeBatch: 50 }); await sweepNextDrivers({ db }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  sent = [];
  telegram = {};
  vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'drv');
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'adm');
  vi.stubEnv('TELEGRAM_CHAT_ID', '1');
  for (const key of ['TELEGRAM_DISPATCH_BOT_TOKEN', 'DISCORD_WEBHOOK_URL', 'VERCEL_ENV', 'OPERATOR_ALERT_PRIMARY']) vi.stubEnv(key, '');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    const [, bot, method] = /\/bot([^/]+)\/(\w+)$/.exec(String(url)) || [];
    const body = JSON.parse(init.body);
    sent.push({ bot, method, chat: Number(body.chat_id), text: body.text || '', buttons: Boolean(body.reply_markup) });
    const mood = bot === 'drv' && method === 'sendMessage' ? telegram[body.chat_id] : undefined;
    if (mood === 'down') throw new Error('network');
    if (mood === 'blocked') return { ok: false, status: 403, json: async () => ({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }) };
    messageId += 1;
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: messageId } }) };
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('다음 기사님께 묻기', () => {
  it('꺼져 있으면 거절도 만료도 전과 똑같다: 예약에 새 칸 0, 다른 기사님께 글 0, 운영자 알림 그대로', async () => {
    world({}, {});
    await press(11, 'reject');
    expect(toDriver()).toHaveLength(0);
    expect(toOwner()).toHaveLength(2);
    expect(toOwner().join()).toContain('수동 재배차 필요');
    expect(Object.keys(get()).sort()).toEqual(Object.keys(booking()).sort());

    sent = [];
    world({}, {});
    vi.setSystemTime(NOON + 600_000);
    await sweep();
    expect(toOwner()).toEqual([`⏰ 배차 만료\n${ID} ← 가나다\n10분 무응답으로 자동 취소. 재배차 필요.`]);
    expect(toDriver()).toHaveLength(0);
    expect(get()).toEqual(booking());
  });

  it('거절하면 순서의 다음 분께 바로 묻고, 배차 칸은 손으로 보낸 것과 같아 답 기다리는 중으로 보인다. 알림은 한 줄', async () => {
    world();
    await press(11, 'reject');
    expect(toDriver().map((m) => m.chat)).toEqual([22]);
    expect(toDriver()[0].buttons).toBe(true);
    expect(toDriver()[0].text).toContain('서울 명동');
    expect(toDriver()[0].text).not.toMatch(/Made-up Hotel|555 0100|guest@example/);
    expect(toOwner()).toEqual([`<b>다음 기사님께 물었어요.</b> 가나다 기사님이 거절해서 라마바 기사님께 물었어요.\n<code>${ID}</code>`]);
    const b = get();
    expect(b).toMatchObject({ driver: '라마바', driverName: '라마바', driverChatId: 22, driverVehicle: '차2', vehicleType: '차2', dispatchedTo: { chatId: 22, name: '라마바' }, autoNextAsked: ['22'] });
    expect(b.autoNext).toBeUndefined();
    expect(dispatchState(b, NOON + 1000)).toMatchObject({ state: 'waiting', driver: '라마바' });
    expect(db.__get(`dispatch_messages/${ID}_22`).status).toBe('sent');
    // 그분이 수락하면 평소 배차와 같다
    await press(22, 'accept', db.__get(`dispatch_messages/${ID}_22`).telegramMessageId);
    expect(dispatchState(get())).toMatchObject({ state: 'accepted', driver: '라마바' });
  });

  it('답이 없으면 5분 점검이 묻고, 마지막 분까지 답이 없으면 전과 같은 만료 알림 하나만 간다', async () => {
    world();
    vi.setSystemTime(NOON + 600_000);
    await sweep();
    expect(toOwner()).toEqual([`<b>다음 기사님께 물었어요.</b> 가나다 기사님이 답이 없어서 라마바 기사님께 물었어요.\n<code>${ID}</code>`]);
    vi.setSystemTime(NOON + 1_260_000);
    await sweep();
    expect(toDriver().map((m) => m.chat)).toEqual([22, 33]);
    sent = [];
    vi.setSystemTime(NOON + 1_920_000);
    await sweep();
    expect(toDriver()).toHaveLength(0); // 순서 없는 44 와 이미 물은 분께는 안 묻는다
    expect(toOwner()).toEqual([`⏰ 배차 만료\n${ID} ← 사아자\n10분 무응답으로 자동 취소. 재배차 필요.`]);
  });

  it('점검 두 개가 겹쳐도, 거절과 점검이 겹쳐도 한 분께 한 번만 묻는다', async () => {
    world();
    await Promise.all([press(11, 'reject'), press(11, 'reject')]);
    await Promise.all([sweepNextDrivers({ db }), sweepNextDrivers({ db }), askNextDriver({ db, orderID: ID })]);
    expect(toDriver().map((m) => m.chat)).toEqual([22]);

    sent = [];
    world({ [`bookings/${ID}`]: booking({ autoNext: { atMs: NOON, queuedAtMs: NOON, fromId: '11', nowId: '11', why: 'expired', missed: [] } }), [`dispatch_messages/${ID}_11`]: row(11, '가나다', { status: 'expired' }) });
    await Promise.all([sweepNextDrivers({ db }), sweepNextDrivers({ db }), askNextDriver({ db, orderID: ID })]);
    expect(toDriver().map((m) => m.chat)).toEqual([22]);
    expect(toOwner()).toHaveLength(1);
  });

  it.each([
    ['쉬는 기사', { 'drivers/22': { ...drivers['drivers/22'], active: false } }],
    ['이미 거절한 기사', { [`dispatch_messages/${ID}_22`]: row(22, '라마바', { status: 'rejected' }) }],
    ['인원이 넘치는 차', { 'drivers/22': { ...drivers['drivers/22'], autoMaxPax: 3 } }],
    ['그날 이미 수락한 운행이 있는 기사', { 'bookings/OTHER': booking({ dispatchStatus: 'accepted', dispatchedDriverId: 22, driver: '라마바' }) }],
    ['여러 날 운행 중인 기사', { 'bookings/OTHER': booking({ tourDate: '2027-01-06', tourEndDate: '2027-01-09', dispatchStatus: 'accepted', dispatchedDriverId: 22, driver: '라마바' }) }],
    ['이름만 적어 둔 운행이 있는 기사', { 'bookings/OTHER': { status: 'confirmed', tourDate: '2027-01-08', driver: '라마바' } }],
  ])('%s에게는 묻지 않고 그다음 분께 묻는다', async (_name, seed) => {
    world(seed);
    await press(11, 'reject');
    expect(toDriver().map((m) => m.chat)).toEqual([33]);
  });

  it('취소된 다른 예약은 그날 운행으로 치지 않는다', async () => {
    world({ 'bookings/OTHER': booking({ status: 'CANCELED', dispatchStatus: 'accepted', dispatchedDriverId: 22, driver: '라마바' }) });
    await press(11, 'reject');
    expect(toDriver().map((m) => m.chat)).toEqual([22]);
  });

  it.each([
    ['전 기사에게 보낸 배차', { [`bookings/${ID}`]: booking({ dispatchBroadcast: { attemptedAt: NOON - 60_000 } }) }],
    ['운영자가 이 기사님께 보낸 기록이 없는 배차', { [`bookings/${ID}`]: booking({ dispatchedTo: undefined }) }],
    ['취소한 예약', { [`bookings/${ID}`]: booking({ status: 'CANCELED' }) }],
    ['캘린더에서 취소한 예약', { [`bookings/${ID}`]: booking({ adminStatus: 'cancelled' }) }],
    ['운행이 끝난 예약', { [`bookings/${ID}`]: booking({ adminStatus: 'completed' }) }],
    ['이미 떠난 예약', { [`bookings/${ID}`]: booking({ tourDate: '2027-01-04' }) }],
    ['시험 예약', { [`bookings/${ID}`]: booking({ paypalEnvironment: 'sandbox' }) }],
    ['다른 기사님이 아직 답할 수 있는 예약', { [`dispatch_messages/${ID}_44`]: row(44, '순서없음') }],
    ['열린 배차 링크가 있는 예약', { 'driver_offers/x': { orderID: ID, status: 'sent', sentAtMs: NOON - 1, expiresAtMs: NOON + 60_000 } }],
  ])('%s은 저절로 묻지 않고 전처럼 운영자에게 알린다', async (_name, seed) => {
    world(seed);
    await press(11, 'reject');
    expect(toDriver()).toHaveLength(0);
    expect(toOwner().join()).toContain('재배차');
  });

  it('밤에는 미뤘다가 아침 7시에 묻고, 출발이 12시간 안이면 밤에도 묻는다', async () => {
    const late = at('2027-01-04T23:30');
    world({ [`dispatch_messages/${ID}_11`]: row(11, '가나다', { expiresAt: new Date(late + 60_000) }) }, NEXT, late);
    await press(11, 'reject');
    expect(toDriver()).toHaveLength(0);
    expect(toOwner()).toEqual([expect.stringContaining('<b>아침 7시에 다음 기사님께 물을게요.</b> 가나다 기사님이 거절해서')]);
    vi.setSystemTime(at('2027-01-05T06:55'));
    await sweep();
    expect(toDriver()).toHaveLength(0);
    vi.setSystemTime(at('2027-01-05T07:00'));
    await sweep();
    expect(toDriver().map((m) => m.chat)).toEqual([22]);

    expect(askTimeMs(booking(), at('2027-01-05T06:59'))).toBe(at('2027-01-05T07:00'));
    expect(askTimeMs(booking(), at('2027-01-05T21:59'))).toBe(at('2027-01-05T21:59'));
    expect(askTimeMs(booking(), at('2027-01-07T22:00'))).toBe(at('2027-01-07T22:00')); // 다음 날 9시 출발 = 11시간
  });

  it('밤에 미룬 사이 운영자가 직접 배차했거나 취소됐으면 조용히 거두고, 스위치를 껐으면 운영자에게 돌려준다', async () => {
    const held = { atMs: NOON, queuedAtMs: NOON - 1000, fromId: '11', nowId: '11', why: 'rejected', missed: [] };
    const over = { [`dispatch_messages/${ID}_11`]: row(11, '가나다', { status: 'rejected' }) };
    for (const extra of [
      { [`bookings/${ID}`]: booking({ autoNext: held, dispatchedTo: { chatId: 44, name: '순서없음' } }) },
      { [`bookings/${ID}`]: booking({ autoNext: held, status: 'CANCELED' }) },
      { [`bookings/${ID}`]: booking({ autoNext: held }), [`dispatch_messages/${ID}_44`]: row(44, '순서없음', { sentAt: NOON - 500 }) },
    ]) {
      world({ ...over, ...extra });
      await sweepNextDrivers({ db });
      expect(sent).toHaveLength(0);
      expect(get().autoNext).toBeUndefined();
    }
    world({ ...over, [`bookings/${ID}`]: booking({ autoNext: held }) }, {});
    await sweepNextDrivers({ db });
    expect(toDriver()).toHaveLength(0);
    expect(toOwner()).toEqual([`<b>⚠️ 다시 배차해 주세요.</b> 저절로 물어볼 기사님이 더 없어요.\n<code>${ID}</code>`]);
  });

  it.each([
    ['관리자가 일부만 환불', { status: 'REFUNDED', refundedByAdminUid: 'u', amountKRW: 100, refundedKRW: 30 }],
    ['PayPal 에서 일부만 환불', { status: 'PARTIALLY_REFUNDED' }],
  ])('밤에 미룬 사이 %s했어도 운행하는 예약이라 아침에 다음 분께 묻는다', async (_name, over) => {
    const held = { atMs: NOON, queuedAtMs: NOON - 1000, fromId: '11', nowId: '11', why: 'rejected', missed: [] };
    world({ [`dispatch_messages/${ID}_11`]: row(11, '가나다', { status: 'rejected' }), [`bookings/${ID}`]: booking({ autoNext: held, ...over }) });
    await sweepNextDrivers({ db });
    expect(toDriver().map((m) => m.chat)).toEqual([22]);
    expect(toOwner()).toEqual([expect.stringContaining('라마바 기사님께 물었어요')]);
  });

  it('미룬 사이 환불 결과를 모르게 됐으면 묻지 않고 운영자에게 한 번 알리고, 전액 환불이면 조용히 거둔다', async () => {
    const held = { atMs: NOON, queuedAtMs: NOON - 1000, fromId: '11', nowId: '11', why: 'rejected', missed: [] };
    const over = { [`dispatch_messages/${ID}_11`]: row(11, '가나다', { status: 'rejected' }) };
    for (const [status, alerts] of [['REFUND_UNKNOWN', 1], ['REFUND_FAILED', 1], ['REFUNDED', 0]] as const) {
      sent = [];
      world({ ...over, [`bookings/${ID}`]: booking({ autoNext: held, status }) });
      await sweepNextDrivers({ db });
      await sweepNextDrivers({ db });
      expect(toDriver()).toHaveLength(0);
      expect(toOwner()).toHaveLength(alerts);
      if (alerts) expect(toOwner()[0]).toContain('운행하는 예약이면 다시 배차해 주세요.</b>');
      expect(get().autoNext).toBeUndefined();
    }
  });

  it('봇을 막은 기사님은 건너뛰고, 갔는지 모르면 다른 분께 묻지 않고 운영자에게 묻는다', async () => {
    world();
    telegram = { 22: 'blocked' };
    await press(11, 'reject');
    expect(toDriver().map((m) => m.chat)).toEqual([22, 33]);
    expect(toOwner()).toEqual([`<b>다음 기사님께 물었어요.</b> 가나다 기사님이 거절해서 사아자 기사님께 물었어요. 라마바 기사님께는 글이 안 가서 건너뛰었어요.\n<code>${ID}</code>`]);

    sent = [];
    world();
    telegram = { 22: 'down' };
    await press(11, 'reject');
    await sweep();
    expect(toDriver().map((m) => m.chat)).toEqual([22]);
    expect(toOwner()).toEqual([expect.stringContaining('배차 요청이 갔는지 기사님께 직접 확인해 주세요.</b> 라마바 기사님께')]);
  });

  it('잡은 채 끊겼으면 다시 보내지 않는다: 보낸 기록이 있으면 그대로 끝맺고, 없으면 운영자에게 묻는다', async () => {
    const stuck = booking({ dispatchedTo: { chatId: 22, name: '라마바' }, autoNextAsked: ['22'], autoNext: { atMs: NOON, askedAtMs: NOON - 600_000, askingId: '22', queuedAtMs: NOON - 600_000, fromId: '11', nowId: '11', why: 'expired', missed: [] } });
    const old = { [`dispatch_messages/${ID}_11`]: row(11, '가나다', { status: 'expired' }), [`bookings/${ID}`]: stuck };
    world({ ...old, [`dispatch_messages/${ID}_22`]: row(22, '라마바', { sentAt: NOON - 599_000 }) });
    await sweepNextDrivers({ db });
    expect(toDriver()).toHaveLength(0);
    expect(toOwner()).toEqual([expect.stringContaining('라마바 기사님께 물었어요')]);
    sent = [];
    world(old);
    await sweepNextDrivers({ db });
    expect(toDriver()).toHaveLength(0);
    expect(toOwner()).toEqual([expect.stringContaining('직접 확인해 주세요')]);
  });

  it('미리보기 배포에서는 아무것도 적지도 보내지도 않는다', async () => {
    world();
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(await queueNextDriver({ db, orderID: ID, driverChatId: 11, why: 'rejected' })).toBe(false);
    expect(get()).toEqual(booking());
    expect(sent).toHaveLength(0);
  });

  it('기사순서: 끼워 넣으면 뒤로 밀리고, 끄면 당겨지며, 인원 한도를 적을 수 있다', async () => {
    world();
    const order = (...args: string[]) => handleDriverOrder('adm', { chatId: 1, args });
    const now = () => ['11', '22', '33', '44'].map((id) => db.__get(`drivers/${id}`).autoOrder);
    await order('1', '44', '7');
    expect(now()).toEqual([2, 3, 4, 1]);
    expect(db.__get('drivers/44').autoMaxPax).toBe(7);
    expect(toOwner().at(-1)).toContain('1번 (7명까지) · 순서없음');
    await order('끄기', '11');
    expect(now()).toEqual([undefined, 2, 3, 1]);
    const before = db.__dump();
    await order();
    await order('0', '44');
    await order('1', '99');
    expect(db.__dump()).toEqual(before);
    expect(toOwner().at(-1)).toContain('등록되지 않은');
  });
});

describe('기사님께 취소와 변경 알리기', () => {
  const accepted = (over: any = {}) => booking({ dispatchStatus: 'accepted', dispatchedDriverId: 11, acceptedAt: NOON - 30_000, memo: 'WhatsApp +1 555 0100', ...over });
  const acceptedRow = { [`dispatch_messages/${ID}_11`]: row(11, '가나다', { status: 'accepted' }) };
  const cancel = () => tellDriverOfChange({ db, bookingID: ID });
  const change = (before: any, changeId = 'c1') => tellDriverOfChange({ db, bookingID: ID, before, changeId });

  it('꺼져 있으면 쓰기 0, 발송 0', async () => {
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ status: 'CANCELED' }) }, {});
    const before = db.__dump();
    await cancel();
    await change(accepted({ tourDate: '2027-01-05' }));
    await sweepOpenNotices({ db });
    expect(db.__dump()).toEqual(before);
    expect(sent).toHaveLength(0);
  });

  it('취소: 수락한 기사님께 한 번, 까닭·연락처·금액 없이. 잘 갔으면 운영자에게는 할 일이 없어 알리지 않는다', async () => {
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ status: 'CANCELED', canceledReason: 'secret reason', refundedUSD: '123.00' }) }, NOTICE);
    await cancel();
    await cancel();
    expect(toDriver().map((m) => m.text)).toEqual([`<b>이 예약은 취소됐어요. 가지 않으셔도 돼요.</b>\n예약번호: <code>${ID}</code>\n날짜: 2027-01-08\n픽업: 서울 명동`]);
    expect(toOwner()).toHaveLength(0);
    expect(get().driverNotice.openAtMs).toBeUndefined();
    expect(get().dispatchStatus).toBe('accepted');
  });

  it('일부 환불, 결과를 모르는 환불, 아직 확정인 예약, 시험 예약은 알리지 않는다', async () => {
    for (const over of [
      { status: 'REFUNDED', refundedByAdminUid: 'u', amountKRW: 100, refundedKRW: 30 }, { status: 'REFUND_UNKNOWN' }, { status: 'REFUND_FAILED' }, {}, { status: 'CANCELED', paypalEnvironment: 'sandbox' },
    ]) {
      world({ ...acceptedRow, [`bookings/${ID}`]: accepted(over) }, NOTICE);
      await cancel();
      expect(sent).toHaveLength(0);
    }
  });

  it('답하지 않은 요청은 거두고 알린다. 그 뒤 [수락] 을 눌러도 배정되지 않고, 만료 알림도 따로 가지 않는다', async () => {
    world({ [`bookings/${ID}`]: booking({ status: 'CANCELED' }) }, NOTICE);
    await cancel();
    expect(toDriver(11)[0].text).toContain('이 배차 요청은 취소됐어요. 답하지 않으셔도 돼요.');
    await press(11, 'accept');
    expect(get().dispatchStatus).toBe('');
    vi.setSystemTime(NOON + 900_000);
    await sweep();
    expect(toOwner()).toHaveLength(0);
    expect(sent.some((m) => m.method === 'deleteMessage')).toBe(true);
  });

  it('날짜 변경: 옛 날짜와 새 날짜를 알리고 확정이 아니라고 말한다. 배차 상태는 그대로 두고 운영자에게 다시 확인하라고 한다', async () => {
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ tourDate: '2027-01-10' }) }, NOTICE);
    await change(accepted());
    const [msg] = toDriver(11);
    expect(msg.text).toContain('원래 날짜: 2027-01-08\n바뀐 날짜: 2027-01-10');
    expect(msg.text).toContain('그때까지는 확정이 아니에요');
    expect(msg.text).not.toMatch(/555 0100|guest@/);
    expect(toOwner()).toEqual([`<b>기사님께 알렸어요. 갈 수 있는지 다시 확인해 주세요.</b> 손님이 날짜를 바꿨어요(2027-01-08 → 2027-01-10). 가나다 기사님\n<code>${ID}</code>`]);
    expect(get()).toMatchObject({ dispatchStatus: 'accepted', dispatchedDriverId: 11, updatedAt: NOON - 60_000 });
  });

  it('날짜 변경인데 아직 답이 없으면 요청을 거두고 다시 배차하라고 한다', async () => {
    world({ [`bookings/${ID}`]: booking({ tourDate: '2027-01-10' }) }, NOTICE);
    await change(booking());
    expect(toDriver(11)[0].text).toContain('날짜가 바뀌어 이 배차 요청은 거뒀어요');
    expect(toOwner()[0]).toContain('새 날짜로 다시 배차해 주세요');
    expect(db.__get(`dispatch_messages/${ID}_11`)).toMatchObject({ status: 'expired', closedReason: 'DATE_CHANGED' });
  });

  it('바꾼 뒤 새 날짜로 보낸 요청은 그대로 두고 옛 날짜로 보낸 것만 거둔다. 이미 다시 배차했으니 다시 배차하라고 하지 않는다', async () => {
    world({ [`bookings/${ID}`]: booking({ tourDate: '2027-01-10', lastModifiedAt: NOON - 5000 }), [`dispatch_messages/${ID}_11`]: row(11, '가나다', { tourDate: '2027-01-08' }) }, NOTICE);
    await sendDispatchToDriver({ orderID: ID, booking: get(), driverChatId: 22 }); // 확인 메일이 나가는 사이 운영자가 새 날짜로 보냈다
    sent = [];
    await change(booking());
    expect(db.__get(`dispatch_messages/${ID}_11`).status).toBe('expired');
    expect(db.__get(`dispatch_messages/${ID}_22`)).toMatchObject({ status: 'sent', tourDate: '2027-01-10' });
    expect(toDriver().map((m) => m.chat)).toEqual([11]);
    expect(toOwner()).toHaveLength(0);
    // 그 요청을 벌써 수락했어도 "날짜가 바뀌었다, 확정이 아니다" 라고 하지 않는다
    await press(22, 'accept', db.__get(`dispatch_messages/${ID}_22`).telegramMessageId);
    sent = [];
    await change(booking(), 'c2');
    expect(sent).toHaveLength(0);
  });

  it.each(['sent', 'rejected', 'expired'])('수락한 기사님께 새 날짜로 다시 묻기만 했으면(%s) 옛 날짜는 안 간다고 알리고, 운영자에게 다시 확인하라고 한다', async (status) => {
    world({ [`bookings/${ID}`]: accepted({ tourDate: '2027-01-10', lastModifiedAt: NOON - 5000 }), [`dispatch_messages/${ID}_11`]: row(11, '가나다', { tourDate: '2027-01-10', sentAt: NOON - 1000, status }) }, NOTICE);
    await change(accepted());
    expect(toDriver(11)).toHaveLength(1);
    expect(toDriver(11)[0].text).toContain('원래 날짜: 2027-01-08');
    expect(toOwner()[0]).toContain('갈 수 있는지 다시 확인해 주세요');
    expect(db.__get(`dispatch_messages/${ID}_11`).status).toBe(status); // 새 날짜로 물은 것은 거두지 않는다
  });

  it('바꾸기 전에 보낸 요청(8일)은 날짜를 두 번 바꿔 늦게 온 알림에서도 거둔다', async () => {
    world({ [`bookings/${ID}`]: booking({ tourDate: '2027-01-12' }), [`dispatch_messages/${ID}_11`]: row(11, '가나다', { tourDate: '2027-01-08' }), [`dispatch_messages/${ID}_22`]: row(22, '라마바', { tourDate: '2027-01-10' }) }, NOTICE);
    await change(booking());
    expect([11, 22].map((id) => db.__get(`dispatch_messages/${ID}_${id}`).status)).toEqual(['expired', 'expired']);
  });

  it.each([
    ['전화번호', { flightNumber: '010-0000-0000' }],
    ['편명 뒤에 붙인 전화번호', { flightNumber: 'KE100 call +1 555 0100' }],
    ['금액', { flightNumber: 'USD 451' }],
    ['터미널 칸에 적은 글', { terminal: 'paid $451, +1 555 0100' }],
    ['짐 칸에 적은 큰 숫자', { luggage: { small: 15550100 } }],
  ])('공항 칸에 정해진 꼴이 아닌 것(%s)을 적으면 기사님께 보내지 않고, 바뀌었다고만 하고 운영자에게 맡긴다', async (_name, airport) => {
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ airport }) }, NOTICE);
    await change(accepted());
    expect(toDriver(11)[0].text).toContain('운영자가 알려 드릴게요');
    expect(toDriver(11)[0].text).not.toMatch(/0000|0100|451|call|paid/);
    expect(toOwner()).toEqual([`<b>기사님께 항공편이나 짐이 바뀌었다고만 알렸어요. 내용은 직접 전해 주세요.</b> 가나다 기사님\n<code>${ID}</code>`]);

    sent = [];
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ airport, tourDate: '2027-01-10' }) }, NOTICE);
    await change(accepted());
    expect(toDriver(11)[0].text).not.toMatch(/0000|0100|451|call|paid/);
    expect(toOwner()[0]).toContain('바뀐 항공편이나 짐도 직접 전해 주세요.');
  });

  it('항공편은 바뀐 값을, 요청 글은 바뀌었다는 것만 알린다. 답 기다리는 요청은 그대로 둔다', async () => {
    const air = { terminal: 'T1', flightNumber: 'KE100', luggage: { small: 0, medium: 1, large: 2 } };
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ airport: air }) }, NOTICE);
    await change(accepted({ airport: { terminal: 'T2', flightNumber: 'KE100' } }));
    expect(toDriver(11)[0].text).toContain('바뀐 항공편과 짐: 1터미널 · KE100 · 짐 3개');
    expect(toOwner()).toHaveLength(0);
    expect(db.__get(`dispatch_messages/${ID}_11`).extraMessageIds).toHaveLength(1); // 배차를 풀 때 함께 지운다

    sent = [];
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ memo: 'private words' }) }, NOTICE);
    await change(accepted());
    expect(toDriver(11)[0].text).toContain('손님이 요청 글을 바꿨어요');
    expect(toDriver(11)[0].text).not.toContain('private words');
    expect(toOwner()[0]).toContain('내용은 직접 전해 주세요');

    sent = [];
    world({ [`bookings/${ID}`]: booking({ memo: 'x' }) }, NOTICE);
    await change(booking());
    expect(sent).toHaveLength(0);
    expect(db.__get(`dispatch_messages/${ID}_11`).status).toBe('sent');
  });

  it.each([
    ['봇을 막았을 때', { 11: 'blocked' }, {}, '가나다'],
    ['갔는지 모를 때', { 11: 'down' }, {}, '가나다'],
    ['링크로 수락해 텔레그램이 없을 때', {}, { dispatchedDriverId: undefined, driver: '링크기사' }, '링크기사'],
    ['운영자가 이름만 적었을 때', {}, { dispatchedDriverId: undefined, dispatchStatus: '', dispatchedAt: undefined, dispatchedTo: undefined, driver: '직접적음', driverName: '' }, '직접적음'],
  ])('%s 운영자에게 직접 알려 달라고 한다. 다시 보내지 않는다', async (_name, mood, over, who) => {
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ status: 'CANCELED', ...over }) }, NOTICE);
    telegram = mood as any;
    await cancel();
    await cancel();
    expect(toDriver().length).toBeLessThanOrEqual(1);
    expect(toOwner()).toEqual([`<b>⚠️ 기사님께 직접 알려 주세요.</b> 예약이 취소됐어요. ${who} 기사님께는 글을 못 보냈어요.\n<code>${ID}</code>`]);
  });

  it('보내다가 끊긴 알림은 5분 점검이 운영자에게 한 번만 알린다', async () => {
    world({ ...acceptedRow, [`bookings/${ID}`]: accepted({ status: 'CANCELED', driverNotice: { key: 'cancelled:1', openAtMs: NOON - 400_000 } }) }, NOTICE);
    await Promise.all([sweepOpenNotices({ db }), sweepOpenNotices({ db })]);
    await sweepOpenNotices({ db });
    expect(toDriver()).toHaveLength(0);
    expect(toOwner()).toEqual([`<b>⚠️ 기사님께 직접 알려 주세요.</b> 예약이 취소된 것을 가나다 기사님께 알렸는지 확인하지 못했어요.\n<code>${ID}</code>`]);
  });
});
