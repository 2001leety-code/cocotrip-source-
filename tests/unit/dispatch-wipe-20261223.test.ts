/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 기사 텔레그램 글에 남은 손님 정보 (2026-12-23 검토).
 *   1) 재배차하면 앞서 수락한 기사의 글도 지운다  2) 지우기가 실패하면 지워질 때까지 다시 한다
 *   3) 같은 기사에게 다시 보내면 옛 글의 단추로는 새 요청을 수락·거절하지 못한다
 * 합성 값만 쓴다. 텔레그램 대역은 기사 폰에 지금 떠 있는 글을 들고 있다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const { callBot } = vi.hoisted(() => ({ callBot: vi.fn() }));
let db: ReturnType<typeof createFakeFirestore>;
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot, sendBotMessage: vi.fn(async () => ({ ok: true })), verifyWebhookSecret: () => true, parseUpdate: () => null }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue, Timestamp: { fromDate: (d: Date) => d } }));

import { notify } from '../../api/_shared/notify.js';
import { sendDispatchToDriver } from '../../api/_shared/dispatch-helpers.js';
import { sweepExpiredDispatches } from '../../api/_shared/dispatch-sweep.js';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { createDriverOffers, dispatchKey } from '../../api/_shared/driver-offer.js';
const { handleCallback } = await import('../../api/telegram-webhook-driver.js');

const BOOKING = { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2099-03-04', tourTime: '10:30', paxCount: 2, pickupLocation: 'Fixture Hotel', customerPhone: '+82 1000000000', memo: '' };
const GUEST = /1000000000|Fixture Hotel/;
/** 기사 폰: `${chat}:${글번호}` → 글 */
let phone: Map<string, string>;
let down: string[]; // 지금 실패하는 텔레그램 기능
let nextId: number;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2099-03-01T00:00:00Z'), toFake: ['Date'] });
  vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'tok');
  vi.mocked(notify).mockClear();
  phone = new Map(); down = []; nextId = 100;
  callBot.mockReset().mockImplementation(async (_token: string, method: string, body: any) => {
    if (down.includes(method)) throw new Error(`Telegram ${method} failed: Bad Gateway`);
    const key = `${body.chat_id}:${body.message_id}`;
    if (method === 'sendMessage') { phone.set(`${body.chat_id}:${++nextId}`, body.text); return { result: { message_id: nextId } }; }
    if (method === 'editMessageText' || method === 'deleteMessage') {
      if (!phone.has(key)) throw new Error('Bad Request: message to delete not found');
      if (method === 'deleteMessage') phone.delete(key); else phone.set(key, body.text);
    }
    return {};
  });
  db = createFakeFirestore({ 'bookings/ORD1': BOOKING });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const send = (chatId = 42) => sendDispatchToDriver({ orderID: 'ORD1', booking: BOOKING, driverChatId: chatId, driver: { name: '기사', active: true } });
const press = (action: string, messageId: number, chatId = 42) => handleCallback('tok', { chatId, messageId, callbackId: 'cb', callbackData: `${action}:ORD1` });
const sweep = () => sweepExpiredDispatches({ driverBotToken: 'tok' });
const doc = async (path: string) => (await db.collection(path.split('/')[0]).doc(path.split('/')[1]).get()).data() as any;
const dispatch = (chatId = 42) => doc(`dispatch_messages/ORD1_${chatId}`);
const toasts = () => callBot.mock.calls.filter((c: any[]) => c[1] === 'answerCallbackQuery').map((c: any[]) => c[2].text);
const replace = async () => createDriverOffers({ db, FieldValue: FakeFieldValue, orderID: 'ORD1', drivers: [{ name: '새기사', phone: '010-0000-0000' }], payKrw: 50_000, replace: dispatchKey(await doc('bookings/ORD1')), origin: 'https://x.test' });

describe('재배차하면 앞 기사 글이 지워진다', () => {
  it('수락하며 글 바꾸기가 실패해 새 글로 간 손님 정보까지 지운다', async () => {
    await send();
    down = ['editMessageText'];
    await press('accept', 101);
    expect([...phone.values()].some((t) => GUEST.test(t))).toBe(true);
    down = [];
    expect((await replace()).ok).toBe(true);
    await sweep();
    expect(phone.size).toBe(0);
    expect(await dispatch()).toMatchObject({ status: 'expired', wipePending: false, wipeIds: [] });
    expect(notify).toHaveBeenCalledTimes(1); // 수락 알림뿐, '무응답' 알림은 없다
  });

  it('손님 정보를 보내는 사이 배차가 풀렸어도 그 글을 지운다', async () => {
    await send();
    const real = callBot.getMockImplementation()!;
    callBot.mockImplementation(async (token: string, method: string, body: any) => {
      if (method === 'editMessageText' && GUEST.test(body.text)) {
        callBot.mockImplementation(real);
        await replace();
        await sweep(); // 글이 도착하기 전에 점검이 먼저 돌았다
        phone.set('42:101', body.text);
        return {};
      }
      return real(token, method, body);
    });
    await press('accept', 101);
    await sweep();
    expect([...phone.values()].filter((t) => GUEST.test(t))).toEqual([]);
  });
});

describe('지우기가 실패하면 다시 한다', () => {
  it('텔레그램이 되살아나면 지운다. 무응답 알림은 한 번뿐이다', async () => {
    await send();
    vi.setSystemTime(Date.now() + 11 * 60_000);
    down = ['deleteMessage', 'editMessageText'];
    await sweep(); await sweep();
    expect(await dispatch()).toMatchObject({ status: 'expired', wipePending: true, wipeIds: [101] });
    expect(phone.size).toBe(1);
    down = ['deleteMessage']; // 48시간이 지나 삭제는 안 되고 바꾸기만 된다
    await sweep();
    expect([...phone.values()]).toEqual([expect.stringContaining('고객 정보는 파기되었습니다')]);
    expect((await dispatch()).wipePending).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('사흘 동안 못 지우면 그만두고 운영자에게 한 번 알린다', async () => {
    await send();
    vi.setSystemTime(Date.now() + 11 * 60_000);
    down = ['deleteMessage', 'editMessageText'];
    await sweep();
    vi.setSystemTime(Date.now() + 73 * 3_600_000);
    await sweep(); await sweep();
    const told = vi.mocked(notify).mock.calls.map((c: any[]) => c[1]).filter((t) => t.includes('지우지 못했어요'));
    expect(told).toHaveLength(1);
  });

  it('거절한 글을 못 바꾸면 점검이 지운다', async () => {
    await send();
    down = ['editMessageText', 'answerCallbackQuery']; // 단추 응답이 늦어 거절당해도 이어 간다
    await press('reject', 101);
    expect((await dispatch()).status).toBe('rejected');
    await sweep();
    expect(phone.size).toBe(0);
  });
});

describe('같은 기사에게 다시 보내기', () => {
  it('옛 글의 단추로는 새 요청을 수락도 거절도 못 하고, 옛 글은 지워진다', async () => {
    await send(); await send();
    for (const action of ['accept', 'reject']) await press(action, 101);
    expect(toasts()).toEqual(Array(2).fill('지난 배차 요청입니다. 새로 온 글에서 눌러 주세요.'));
    expect((await dispatch()).status).toBe('sent');
    expect((await doc('bookings/ORD1')).dispatchStatus).toBeUndefined();
    await sweep();
    expect([...phone.keys()]).toEqual(['42:102']);
    await press('accept', 102);
    expect((await doc('bookings/ORD1')).dispatchStatus).toBe('accepted');
  });

  it('이미 수락한 기사에게 다시 보낸 요청이 만료돼도 운행 정보가 든 글은 남고, 배차를 풀 때 지워진다', async () => {
    await send();
    await press('accept', 101);
    await send();
    await press('accept', 102);
    expect(toasts().at(-1)).toContain('이미 기사님이 맡은 배차입니다');
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await sweep();
    expect([...phone.keys()]).toEqual(['42:101']);
    await replace();
    await sweep();
    expect(phone.size).toBe(0);
  });

  /** 101 수락의 손님 정보가 전달되는 순간 during 을 끼워 넣는다 */
  const acceptWhile = async (during: () => Promise<unknown>, editFails: boolean) => {
    const real = callBot.getMockImplementation()!;
    callBot.mockImplementation(async (token: string, method: string, body: any) => {
      if (method !== 'editMessageText' || body.message_id !== 101 || !GUEST.test(body.text)) return real(token, method, body);
      callBot.mockImplementation(real);
      await during();
      if (editFails) throw new Error('Bad Gateway');
      phone.set('42:101', body.text);
      return {};
    });
    await press('accept', 101);
  };
  for (const editFails of [false, true]) {
    it(`수락 글이 가는 사이 배차를 풀고 같은 기사에게 다시 보내 수락해도, 지금 운행의 글은 남는다 (글 바꾸기 ${editFails ? '실패' : '성공'})`, async () => {
      await send();
      await acceptWhile(async () => { await replace(); await send(); }, editFails);
      await press('accept', 102);
      await sweep(); await sweep();
      expect([...phone.keys()]).toEqual(['42:102']);
      expect(phone.get('42:102')).toMatch(GUEST);
      expect((await dispatch()).status).toBe('accepted');
    });

    it(`수락 글이 가는 사이 배차를 풀지 않고 다시 보내도, 운행의 손님 정보가 남는다 (글 바꾸기 ${editFails ? '실패' : '성공'})`, async () => {
      await send();
      await acceptWhile(send, editFails);
      await press('reject', 102);
      await sweep();
      expect([...phone.values()].filter((t) => GUEST.test(t))).toHaveLength(1);
      await replace();
      await sweep();
      expect([...phone.values()].filter((t) => GUEST.test(t))).toEqual([]);
    });
  }

  it('점검이 도는 사이 새로 보낸 요청은 만료되지 않는다', async () => {
    await send();
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const real = db.runTransaction.bind(db);
    let resent = false;
    db.runTransaction = (async (fn: any, ...rest: any[]) => {
      if (!resent) { resent = true; await send(); }
      return (real as any)(fn, ...rest);
    }) as any;
    await sweep();
    expect((await dispatch()).status).toBe('sent');
    await press('accept', 102);
    expect((await doc('bookings/ORD1')).dispatchStatus).toBe('accepted');
  });
});
