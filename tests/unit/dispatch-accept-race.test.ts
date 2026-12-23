/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * dispatch accept 경합 회귀 (2026-06-13 버그헌트 — booking-dispatch-race FIX1).
 *
 * 결함: handleAccept 의 status 확인~쓰기가 비원자 read-then-write → 같은 배차에 콜백 2건
 *   동시 진입(Telegram 재전송/기사 더블탭) 또는 broadcast 시 두 기사 동시 수락하면 둘 다
 *   통과 → bookings.dispatchedDriverId last-write-wins = 한 예약에 기사 2명 배정.
 * fix: accept claim 을 runTransaction 으로 원자화 — 단 1명만 'sent'→'accepted' 통과.
 *   2026-12-23: 수락하는 순간 예약이 없거나 취소·환불됐거나 요청이 만료됐으면 배정하지 않는다(dispatch-eligibility).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const callBotMock = vi.fn();
vi.mock('../../api/_shared/telegram-bot.js', () => ({
  callBot: (...a: any[]) => callBotMock(...a),
  sendBotMessage: vi.fn(), verifyWebhookSecret: vi.fn(), parseUpdate: vi.fn(),
}));
const notifyMock = vi.fn();
vi.mock('../../api/_shared/notify.js', () => ({ notify: (...a: any[]) => notifyMock(...a) }));
vi.mock('../../api/_shared/dispatch-sweep.js', () => ({ sweepExpiredDispatches: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'TS' } }));

let dbImpl: any;
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => dbImpl }));

// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { handleAccept, handleReject } from '../../api/telegram-webhook-driver.js';
import { RETURN, ROUND, vanBooking } from './helpers/concert-van-fixture';

// 상태 저장 firestore mock — dispatch_messages(여러 건 id별) + bookings 1건 in-memory.
// runTransaction 은 콜백 동기 실행(순차 호출 = 첫 commit 후 둘째가 갱신 상태를 본다 → 가드 검증).
function makeWorld(initialBooking: any = null) {
  const dispatches: Record<string, any> = {};
  let booking: any = initialBooking;
  function dispatchRef(id: string) {
    if (!(id in dispatches)) dispatches[id] = { status: 'sent' };
    // handleReject 는 dispatchRef.update 를 직접(non-tx) 호출 → .update 제공.
    return { __kind: 'dispatch', __id: id, update: async (patch: any) => { Object.assign(dispatches[id], patch); } };
  }
  const bookingRef = { __kind: 'booking' };
  const db: any = {
    collection: (name: string) => ({ get: async () => ({ docs: [] }), doc: (id?: string) => (name === 'bookings' ? bookingRef : { __kind: 'dispatch', __id: id }) }),
    runTransaction: async (fn: any) => {
      const tx = {
        get: async (ref: any) => {
          if (ref.__kind === 'dispatch') {
            const d = dispatches[ref.__id];
            return d ? { exists: true, data: () => ({ ...d }) } : { exists: false, data: () => ({}) };
          }
          return booking ? { exists: true, data: () => ({ ...booking }) } : { exists: false, data: () => ({}) };
        },
        update: (ref: any, patch: any) => {
          if (ref.__kind === 'dispatch') Object.assign(dispatches[ref.__id], patch);
          else booking = { ...(booking || {}), ...patch };
        },
        set: (ref: any, patch: any, opts: any) => {
          if (ref.__kind === 'booking') booking = opts?.merge ? { ...(booking || {}), ...patch } : { ...patch };
          else dispatches[ref.__id] = { ...(opts?.merge ? dispatches[ref.__id] : {}), ...patch };
        },
      };
      return fn(tx);
    },
  };
  return { db, dispatchRef, getDispatch: (id: string) => dispatches[id], getBooking: () => booking };
}

const drvA = { driverName: '기사A', driverChatId: 111, driverVehicle: 'staria', telegramMessageId: null };
const drvB = { driverName: '기사B', driverChatId: 222, driverVehicle: 'sprinter', telegramMessageId: null };

describe('dispatch accept 경합 — runTransaction first-to-accept (FIX1)', () => {
  beforeEach(() => { callBotMock.mockReset(); notifyMock.mockReset(); });

  it('같은 배차 더블탭 → 첫 수락만 배정, 둘째는 ALREADY_TAKEN', async () => {
    const w = makeWorld({ status: 'CONFIRMED' });
    dbImpl = w.db;
    const ref = w.dispatchRef('d1');

    await handleAccept('tok', { chatId: 111, callbackId: 'cbA' }, ref, drvA, 'ord1');
    expect(w.getDispatch('d1').status).toBe('accepted');
    expect(w.getBooking().dispatchedDriverId).toBe(111);
    expect(w.getBooking().dispatchStatus).toBe('accepted');

    // 같은 dispatch 재진입(이미 accepted) → 차단
    await handleAccept('tok', { chatId: 111, callbackId: 'cbA2' }, ref, drvA, 'ord1');
    const lastToast = JSON.stringify(callBotMock.mock.calls.at(-1));
    expect(lastToast).toContain('이미 다른 기사가 수락');
  });

  it('broadcast 두 기사 동시 수락(다른 dispatch 행) → 한 예약에 1명만 (덮어쓰기 없음)', async () => {
    const w = makeWorld({ status: 'CONFIRMED' });
    dbImpl = w.db;
    const refA = w.dispatchRef('d1');
    const refB = w.dispatchRef('d2'); // 둘 다 status='sent'

    await handleAccept('tok', { chatId: 111, callbackId: 'cbA' }, refA, drvA, 'ord1');
    expect(w.getBooking().dispatchedDriverId).toBe(111);

    // 기사B 가 자기 dispatch(여전히 sent)로 수락 시도 → bookings.dispatchStatus='accepted' 가드
    await handleAccept('tok', { chatId: 222, callbackId: 'cbB' }, refB, drvB, 'ord1');
    expect(w.getBooking().dispatchedDriverId).toBe(111); // 여전히 기사A
    expect(w.getBooking().driver).toBe('기사A');
    expect(w.getDispatch('d2').status).toBe('sent'); // B 의 dispatch 는 accepted 로 안 바뀜
  });

  it('예약 문서가 없으면 배정하지 않고 문서도 만들지 않는다. 저장이 늦은 것이면 다시 눌러 수락한다', async () => {
    const w = makeWorld(null);
    dbImpl = w.db;
    await handleAccept('tok', { chatId: 111, callbackId: 'cb' }, w.dispatchRef('d1'), { ...drvA, telegramMessageId: 9 }, 'ord2');
    expect(w.getBooking()).toBeNull();
    expect(w.getDispatch('d1').status).toBe('sent');
    expect(callBotMock.mock.calls.map((c) => c[1])).toEqual(['answerCallbackQuery']); // 단추는 남는다
    expect(callBotMock.mock.calls[0][2].text).toContain('예약을 찾을 수 없습니다');
    expect(notifyMock).not.toHaveBeenCalled();
  });

  const booked = { tourDate: '2099-03-04', customerPhone: '+82 1000000000', pickupLocation: 'Fixture Hotel' };
  it.each([
    ['CANCELED', {}], ['CANCELLED', {}], ['canceled', {}], ['REFUNDED', {}], ['REFUND_PENDING', {}], ['REFUND_UNKNOWN', {}], ['REFUND_FAILED', {}],
    ['CONFIRMED', { paymentStatus: 'REFUNDED' }],
    // 관리자가 전액을 돌려줬거나, 얼마를 돌려줬는지 모르거나, PayPal 이 전액으로 확인한 것
    ['REFUNDED', { refundedByAdminUid: 'a', amountKRW: 300000, refundedKRW: 300000 }], ['REFUNDED', { refundedByAdminUid: 'a', amountKRW: 300000 }],
    ['REFUNDED', { amountKRW: 300000, refundedKRW: 50000 }],
    ['REFUNDED', { refundedByAdminUid: 'a', amountKRW: 300000, refundedKRW: 200000, amountUSD: 210, refundedUSDTotal: 210 }],
  ])('배차 글을 보낸 뒤 %s 가 된 예약은 수락되지 않고 손님 정보도 안 나간다 %j', async (status, extra) => {
    const booking = { ...booked, status, ...extra };
    const w = makeWorld(booking);
    dbImpl = w.db;
    await handleAccept('tok', { chatId: 111, callbackId: 'cb' }, w.dispatchRef('d1'), { ...drvA, telegramMessageId: 9 }, 'ord1');
    expect(w.getBooking()).toEqual(booking);
    expect(w.getDispatch('d1')).toMatchObject({ status: 'expired', closedReason: 'STOPPED' });
    const edited = callBotMock.mock.calls.find(([, method]) => method === 'editMessageText')![2];
    expect(edited.text).toContain('취소되었거나 환불된 예약입니다');
    expect(edited.reply_markup).toBeUndefined();
    expect(JSON.stringify(callBotMock.mock.calls)).not.toMatch(/1000000000|Fixture Hotel|수락 완료/);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock.mock.calls[0][1]).toContain('취소·환불된 예약이라');
    expect(notifyMock.mock.calls[0][1]).not.toContain('재배차');
  });

  it('취소를 처리하는 중이면 요청을 닫지 않고, 예약이 되살아나면 다시 눌러 수락한다', async () => {
    const w = makeWorld({ ...booked, status: 'CANCELING' });
    dbImpl = w.db;
    const ref = w.dispatchRef('d1');
    await handleAccept('tok', { chatId: 111, callbackId: 'cb' }, ref, { ...drvA, telegramMessageId: 9 }, 'ord1');
    expect(w.getDispatch('d1').status).toBe('sent');
    expect(w.getBooking().dispatchStatus).toBeUndefined();
    expect(callBotMock.mock.calls.map((c) => c[1])).toEqual(['answerCallbackQuery']);
    w.getBooking().status = 'CONFIRMED';
    await handleAccept('tok', { chatId: 111, callbackId: 'cb2' }, ref, { ...drvA, telegramMessageId: 9 }, 'ord1');
    expect(w.getBooking().dispatchStatus).toBe('accepted');
  });

  it('단추 응답을 텔레그램이 거절해도 수락한 기사는 연락처를 받고 운영자도 안다', async () => {
    const w = makeWorld({ ...booked, status: 'CONFIRMED' });
    dbImpl = w.db;
    callBotMock.mockImplementation(async (_t: string, method: string) => {
      if (method === 'answerCallbackQuery') throw new Error('query is too old');
      return {};
    });
    await handleAccept('tok', { chatId: 111, callbackId: 'cb' }, w.dispatchRef('d1'), { ...drvA, telegramMessageId: 9 }, 'ord1');
    expect(callBotMock.mock.calls.find(([, method]) => method === 'editMessageText')![2].text).toContain('Fixture Hotel');
    expect(notifyMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Date', new Date(Date.now() - 1000)], ['Timestamp', { toMillis: () => Date.now() - 1000 }], ['밀리초', Date.now() - 1000],
  ])('10분이 지난 요청(%s)은 수락되지 않고 운영자에게 재배차를 알린다', async (_kind, expiresAt) => {
    const w = makeWorld({ ...booked, status: 'CONFIRMED' });
    dbImpl = w.db;
    const ref = w.dispatchRef('d1');
    w.getDispatch('d1').expiresAt = expiresAt;
    await handleAccept('tok', { chatId: 111, callbackId: 'cb' }, ref, { ...drvA, telegramMessageId: 9 }, 'ord1');
    expect(w.getBooking().dispatchStatus).toBeUndefined();
    expect(w.getDispatch('d1')).toMatchObject({ status: 'expired', closedReason: 'EXPIRED' });
    expect(JSON.stringify(callBotMock.mock.calls)).not.toMatch(/1000000000|Fixture Hotel|수락 완료/);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock.mock.calls[0][1]).toContain('재배차 필요');
  });

  it.each([
    ['CONFIRMED', {}], ['PARTIALLY_REFUNDED', {}], [undefined, {}], ['confirmed', {}], ['CONFIRMED', { expiresAt: new Date(Date.now() + 60_000) }], ['CONFIRMED', { expiresAt: { toMillis: () => Date.now() + 60_000 } }],
  ])('운행하는 예약은 그대로 수락된다: %s %j', async (status, extra) => {
    const w = makeWorld({ ...booked, status });
    dbImpl = w.db;
    const ref = w.dispatchRef('d1');
    Object.assign(w.getDispatch('d1'), extra);
    await handleAccept('tok', { chatId: 111, callbackId: 'cb' }, ref, drvA, 'ord1');
    expect(w.getBooking()).toMatchObject({ dispatchStatus: 'accepted', dispatchedDriverId: 111 });
    expect(w.getDispatch('d1').status).toBe('accepted');
  });

  // 관리자 화면은 일부만 돌려줘도 REFUNDED 로 적는다 — 손님은 그대로 탄다
  it.each([
    [{ amountKRW: 300000, refundedKRW: 50000 }],
    [{ amountKRW: 300000, refundedKRW: 50000, amountUSD: 210, refundedUSDTotal: 35 }],
  ])('관리자가 일부만 환불한 예약은 수락된다: %j', async (money) => {
    const w = makeWorld({ ...booked, status: 'REFUNDED', refundedByAdminUid: 'admin', ...money });
    dbImpl = w.db;
    await handleAccept('tok', { chatId: 111, callbackId: 'cb' }, w.dispatchRef('d1'), drvA, 'ord1');
    expect(w.getBooking()).toMatchObject({ dispatchStatus: 'accepted', dispatchedDriverId: 111 });
  });

  it('차단된(ALREADY_TAKEN) 수락은 부수효과 없음 — notify 미발화', async () => {
    const w = makeWorld({ status: 'CONFIRMED' });
    dbImpl = w.db;
    const ref = w.dispatchRef('d1');
    await handleAccept('tok', { chatId: 111, callbackId: 'cb1' }, ref, drvA, 'ord3');
    notifyMock.mockReset();
    await handleAccept('tok', { chatId: 333, callbackId: 'cb2' }, ref, drvA, 'ord3');
    expect(notifyMock).not.toHaveBeenCalled();
  });
});

describe('dispatch reject 경합 — runTransaction (accepted 덮어쓰기 차단)', () => {
  beforeEach(() => { callBotMock.mockReset(); notifyMock.mockReset(); });

  it('이미 accepted 인 예약을 다른 기사가 reject → accepted 유지(안 덮음)', async () => {
    const w = makeWorld({ dispatchStatus: 'accepted', dispatchedDriverId: 111, driver: '기사A' });
    dbImpl = w.db;
    await handleReject('tok', { chatId: 222, callbackId: 'cbR' }, w.dispatchRef('d2'), drvB, 'ord1');
    expect(w.getBooking().dispatchStatus).toBe('accepted'); // reject 가 accepted 안 덮음
    expect(w.getBooking().dispatchedDriverId).toBe(111);
  });

  it('미수락 예약 reject → dispatchStatus=rejected', async () => {
    const w = makeWorld({ dispatchStatus: 'sent' });
    dbImpl = w.db;
    await handleReject('tok', { chatId: 222, callbackId: 'cbR' }, w.dispatchRef('d2'), drvB, 'ord1');
    expect(w.getBooking().dispatchStatus).toBe('rejected');
  });

  it('booking 문서 미존재 → no-op (throw 없음)', async () => {
    const w = makeWorld(null);
    dbImpl = w.db;
    await handleReject('tok', { chatId: 222, callbackId: 'cbR' }, w.dispatchRef('d2'), drvB, 'ord1');
    expect(w.getBooking()).toBeNull();
  });
});

describe('공연 전용 밴 수락 글', () => {
  it.each([[RETURN, 2], [ROUND, 7]] as const)('%s: 수락한 뒤에도 공연장과 공연 뒤 탑승 안내가 남는다', async (code, paxCount) => {
    const world = makeWorld({ ...vanBooking(code), paxCount });
    dbImpl = world.db;
    callBotMock.mockReset();
    await handleAccept('tok', { callbackId: 'cb', chatId: 111 }, world.dispatchRef('d1'), { ...drvA, telegramMessageId: 9 }, 'ORD');
    const text = callBotMock.mock.calls.find(([, method]) => method === 'editMessageText')![2].text;
    expect(text).toContain('고척스카이돔');
    expect(text).toContain('공연이 끝난 뒤 공연장에서 탑승');
    expect(text.includes('호텔 픽업: 2027-01-02 14:30')).toBe(code === ROUND);
    expect(text.includes('9인승 필요')).toBe(paxCount === 7);
    expect(text).not.toContain('당일 정시에 픽업 장소');
  });
});
