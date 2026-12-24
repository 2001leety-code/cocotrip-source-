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
  initAdminDb: () => ({
    runTransaction: async (fn: (tx: unknown) => unknown) => fn({ get: async () => ({ exists: false }), set: (ref: { set: (d: unknown) => unknown }, d: unknown) => ref.set(d) }),
    collection: () => ({ doc: () => ({ set: async () => {}, get: async () => ({ exists: false }) }) }) }),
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

// 2026-12-14 (PR 3): 서울 나이트투어 — 기사 배차 글·운영 배차 알림이 손님 메일과 같은 집합 장소·시각(손님 호텔로 가지 않게).
describe('서울 나이트투어 — 배차 글·배차 알림 = 집합 장소', () => {
  const NIGHT = { ...BOOKING, product: 'tour_seoul_night', pickupLocation: 'L7 Myeongdong' };
  it('자동 배차 글: 픽업(손님 호텔) 대신 "집합: 명동역 3번 출구 작은 공원 (18:00)" — 예약 문서 productType 꼴도', async () => {
    for (const b of [NIGHT, { ...NIGHT, product: undefined, productType: 'tour-seoul-night' }]) {
      const t = await driverText(b);
      expect(t).toContain('인원: 2명\n집합: 명동역 3번 출구 작은 공원 (18:00)\n');
      expect(t).not.toContain('픽업:');
      expect(t).not.toContain('L7 Myeongdong');
    }
    // 2026-12-23: 수락 전 글은 지역 이름만 — 지역을 모르는 'Hotel' 은 그대로 내보내지 않는다.
    expect(await driverText(BOOKING)).toContain('픽업: 지역 확인 필요');
    expect(await driverText({ ...BOOKING, pickupLocation: 'L7 Myeongdong' })).toContain('픽업: 서울 명동\n');
  });
  it('운영 배차 알림 경로: 집합 시각·장소가 먼저, 손님이 적은 숙소는 괄호 참고', async () => {
    expect(await alertText(NIGHT)).toContain('경로: 집합 18:00 명동역 3번 출구 작은 공원 (숙소: L7 Myeongdong)');
    expect(await alertText({ ...NIGHT, pickupLocation: '' })).toContain('경로: 집합 18:00 명동역 3번 출구 작은 공원');
    expect(await alertText(BOOKING)).toContain('경로: Hotel');
  });
});

describe('서울 나이트투어 — 기사 글 메모에서 손님 호텔 조각 빼기', () => {
  const MEMO = 'Tour: Seoul Night Tour | 2 pax | EN driver | Phone: +1 555 0100 | Pickup: L7 Myeongdong | Messenger: none | Notes: late flight';
  // 2026-12-23: 수락 전 글에는 정해진 꼴의 조각만 남는다(수락한 기사 글에는 전부 — driver-offer-hides-guest-contact-20261223).
  it('자동 배차 글: 손님 호텔·연락처·요청 글이 어느 상품에서도 안 보이고, 요청 글이 있다는 것만 알린다', async () => {
    const t = await driverText({ ...BOOKING, product: 'tour_seoul_night', pickupLocation: 'L7 Myeongdong', memo: MEMO });
    expect(t).not.toContain('L7 Myeongdong');
    expect(t).toContain('메모: Tour: Seoul Night Tour | 2 pax | EN driver | 손님 요청 글 있음 (수락하면 보입니다)');
    expect(t).not.toContain('555 0100');
    expect(await driverText({ ...BOOKING, memo: MEMO })).not.toMatch(/L7 Myeongdong|late flight|555 0100/);
  });
});
