/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 관리 봇 수동 /dispatch 배차 글에도 손님 바우처·메일과 같은 시각 줄 (2026-12-10).
 * /dispatch 는 dispatch-helpers 와 따로 글을 만든다 → 진짜 처리 함수(handleDispatchCommand)로 잰다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const { callBot, sendBotMessage } = vi.hoisted(() => ({
  callBot: vi.fn(async (..._a: any[]) => ({ result: { message_id: 9 } })),
  sendBotMessage: vi.fn(async (..._a: any[]) => ({ ok: true })),
}));
let db: ReturnType<typeof createFakeFirestore>;
vi.mock('../../api/_shared/telegram-bot.js', () => ({
  callBot, sendBotMessage, verifyWebhookSecret: () => true, parseUpdate: () => null,
}));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: FakeFieldValue,
  Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n },
}));

const { handleDispatchCommand } = await import('../../api/telegram-webhook-admin.js');

const BOOKING = { productType: 'charter_airport', tourDate: '2026-12-20', paxCount: 2, pickupLocation: 'ICN T1' };

async function dispatchText(booking: Record<string, unknown>) {
  db = createFakeFirestore({ 'bookings/ORD1': booking, 'drivers/42': { name: '기사', active: true } });
  callBot.mockClear();
  await handleDispatchCommand('admin-token', { chatId: 1, args: ['ORD1', '42'] });
  expect(callBot).toHaveBeenCalledTimes(1);
  return String((callBot.mock.calls[0][2] as { text: string }).text);
}

beforeEach(() => { vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'driver-token'); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('관리 봇 /dispatch — 시간 줄', () => {
  it('문서 pickupTime 이 있으면 날짜 다음 줄 "시간: 19:30"', async () => {
    expect(await dispatchText({ ...BOOKING, pickupTime: '19:30' })).toContain('날짜: 2026-12-20\n시간: 19:30\n인원:');
  });

  it('문서에 pickupTime 이 없으면 투어 슬롯 memo 시각, "시각 없음"(\'\')이면 줄 없음', async () => {
    const memo = 'Tour: Seoul Night Tour | 2 pax | EN driver | Notes: x | Slot: s1 @ 18:00';
    expect(await dispatchText({ ...BOOKING, memo })).toContain('시간: 18:00\n');
    expect(await dispatchText({ ...BOOKING, pickupTime: '', memo: 'Inline booking from plan x | Time: 03:00' })).not.toContain('시간:');
    expect(await dispatchText(BOOKING)).not.toContain('시간:');
  });
});

// 2026-12-14 (PR 3): 서울 나이트투어 — 수동 /dispatch 글도 자동 배차 글과 같은 집합 줄(한쪽만 고침 방지).
describe('관리 봇 /dispatch — 서울 나이트투어 집합 줄', () => {
  it('예약 문서 productType 이 나이트투어면 "집합: 명동역 3번 출구 작은 공원 (18:00)", 손님 호텔 없음', async () => {
    const t = await dispatchText({ ...BOOKING, productType: 'tour_seoul_night', pickupLocation: 'L7 Myeongdong' });
    expect(t).toContain('집합: 명동역 3번 출구 작은 공원 (18:00)\n');
    expect(t).not.toContain('픽업:');
    expect(t).not.toContain('L7 Myeongdong');
    expect(await dispatchText(BOOKING)).toContain('픽업: 인천국제공항 1터미널\n');
  });
});

describe('관리 봇 /dispatch — 서울 나이트투어 메모에서 손님 호텔 조각 빼기', () => {
  // 2026-12-23: 수락 전 글에는 정해진 꼴의 조각만 남는다 — 자동 배차 글과 같다.
  it('손님 호텔·연락처·요청 글이 어느 상품에서도 안 보이고, 요청 글이 있다는 것만 알린다', async () => {
    const memo = 'Tour: Seoul Night Tour | 2 pax | EN driver | Phone: +1 555 0100 | Pickup: L7 Myeongdong | Messenger: none | Notes: late flight';
    const t = await dispatchText({ ...BOOKING, productType: 'tour_seoul_night', pickupLocation: 'L7 Myeongdong', memo });
    expect(t).not.toContain('L7 Myeongdong');
    expect(t).toContain('손님 요청 글 있음');
    expect(await dispatchText({ ...BOOKING, memo })).not.toMatch(/L7 Myeongdong|late flight|555 0100/);
  });
});
