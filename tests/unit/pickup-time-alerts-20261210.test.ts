/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램 모킹 스캐폴딩. */
/**
 * 기사·운영자 쪽 시각 줄 (2026-12-10). 손님 바우처·메일에 찍히는 시각과 같은 값이
 * 배차 텔레그램(sendDispatchAlert)과 자동 배차 글(dispatch-helpers)에 간다 — 한쪽만 고침 방지.
 * 관리 봇 수동 /dispatch 글은 pickup-time-admin-dispatch-20261210.test.ts.
 * 시각이 없으면 줄이 없다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { notify, callBot } = vi.hoisted(() => ({
  notify: vi.fn(async (..._a: any[]) => ({ ok: true })),
  callBot: vi.fn(async (..._a: any[]) => ({ result: { message_id: 7 } })),
}));
vi.mock('../../api/_shared/notify.js', () => ({ notify, sendDiscord: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({ set: async () => {}, get: async () => ({ exists: false }) }) }) }),
}));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'ts' } }));

const { sendDispatchAlert } = await import('../../api/_telegram.js');
const { sendDispatchToDriver } = await import('../../api/_shared/dispatch-helpers.js');

const BOOKING = { bookingRef: 'CT-1', product: 'Seoul City Tour', tourDate: '2026-12-20', paxCount: 2, pickupLocation: 'Hotel' };

const alertText = async (b: Record<string, unknown>) => {
  notify.mockClear();
  await sendDispatchAlert(b);
  return String(notify.mock.calls[0][1]);
};
const driverText = async (b: Record<string, unknown>) => {
  callBot.mockClear();
  await sendDispatchToDriver({ orderID: 'ORD1', driverChatId: '42', driverBotToken: 'tkn', driver: { name: '기사', active: true }, booking: b });
  return String((callBot.mock.calls[0][2] as { text: string }).text);
};

beforeEach(() => {
  notify.mockClear();
  callBot.mockClear();
});

describe('배차 텔레그램 — 시간 줄', () => {
  it('처리기 예약의 pickupTime 이 있으면 날짜 바로 아래 "시간: 19:30"', async () => {
    const t = await alertText({ ...BOOKING, pickupTime: '19:30' });
    expect(t).toContain('날짜: <b>2026-12-20</b>\n시간: <b>19:30</b>\n인원:');
  });

  it('시각이 없거나 꼴이 틀리면 시간 줄이 없다', async () => {
    for (const pickupTime of [undefined, '', '24:00']) {
      expect(await alertText({ ...BOOKING, pickupTime })).not.toContain('시간:');
    }
  });
});

describe('자동 배차·/redispatch 글(dispatch-helpers) — 시간 줄', () => {
  it('bookings 문서의 pickupTime 이 있으면 날짜 다음 줄', async () => {
    expect(await driverText({ ...BOOKING, pickupTime: '19:30' })).toContain('날짜: 2026-12-20\n시간: 19:30\n인원:');
  });

  it('문서에 pickupTime 이 없어도 투어 슬롯 memo 시각을 같은 값으로', async () => {
    const memo = 'Tour: Seoul Night Tour | 2 pax | EN driver | Notes: x | Slot: s1 @ 18:00';
    expect(await driverText({ ...BOOKING, memo })).toContain('시간: 18:00\n');
  });

  it('시각이 없으면 시간 줄이 없다', async () => {
    expect(await driverText(BOOKING)).not.toContain('시간:');
  });
});
