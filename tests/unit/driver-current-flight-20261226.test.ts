/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 손님이 내 예약에서 편명·터미널을 바꾸면 새 값은 booking.airport 에만 적히고 예약 메모는 처음 그대로다.
 * 기사 텔레그램 글은 메모를 읽어서 옛 편명과 옛 터미널이 나갔다(2026-12-26).
 * 손님 변경 → 배차 요청 → 수락을 진짜 핸들러로 잇는다. 모두 합성 값이고 밖으로 나가는 것은 없다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { kstDatePlusDays } from '../../api/_shared/calendar-date.js';

const { callBot } = vi.hoisted(() => ({ callBot: vi.fn() }));
let db: ReturnType<typeof createFakeFirestore>;
vi.mock('../../api/_shared/telegram-bot.js', () => ({
  callBot, sendBotMessage: vi.fn(async () => ({ ok: true })), verifyWebhookSecret: () => true, parseUpdate: () => null,
}));
vi.mock('../../api/_shared/notify.js', async (original) => ({
  ...(await original<object>()), notify: vi.fn(async () => ({ ok: true })), sendPlainOperatorAlert: vi.fn(async () => undefined),
}));
vi.mock('../../api/_shared/dispatch-sweep.js', async (original) => ({ ...(await original<object>()), sweepExpiredDispatches: vi.fn() }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, uid: 'u1', email: 'm@example.com' }) }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: FakeFieldValue,
  Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n },
}));

import { memoForDriverOffer, withCurrentAirport } from '../../api/_shared/booking-details.js';
import { acceptedBookingLines, buildDispatchText, sendDispatchToDriver } from '../../api/_shared/dispatch-helpers.js';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { offerDetails } from '../../api/_shared/driver-offer.js';

const { default: modifyBooking } = await import('../../api/modifyBooking.js');
const { handleAccept } = await import('../../api/telegram-webhook-driver.js');

const LUGGAGE = { small: 1, medium: 0, large: 2 };
const AIRPORT = { terminal: 'T1', flightNumber: 'KE001', luggage: LUGGAGE };
const NOTE = '✈ 터미널 T1 · 편명 KE001 · 수하물 3개(S1·M0·L2)';
const TYPED = 'Phone: +82 1000000000 | Terminal: T1 | Flight: KE001 | Flight arrives: 09:15 | Luggage: S1 L2';
const BOOKING = {
  status: 'CONFIRMED', uid: 'u1', userEmail: 'm@example.com', orderID: 'ORD1', productType: 'charter_airport', paypalEnvironment: 'live',
  tourDate: kstDatePlusDays(Date.now(), 30), pickupTime: '10:30', paxCount: 2, pickupLocation: 'ICN', dropoffLocation: 'seoul-central',
  airport: AIRPORT, memo: `${NOTE} | Add-ons: child_seat | ${TYPED} | Notes: two strollers`,
};
const OLD = /KE001|\bT1\b/;

/** 손님이 내 예약에서 고친 뒤의 예약 문서 */
async function guestChanges(booking: any, ...changes: any[]) {
  db = createFakeFirestore({ 'bookings/ORD1': booking });
  for (const change of changes) {
    let status = 0;
    await modifyBooking(
      { method: 'POST', url: '/api/modifyBooking', headers: { authorization: 'Bearer x' }, body: { bookingID: 'ORD1', changes: change } } as any,
      { writeHead: (c: number) => { status = c; }, end: () => undefined } as any,
    );
    expect(status).toBe(200);
  }
  return (await db.collection('bookings').doc('ORD1').get()).data() as any;
}
const texts = (method: string) => callBot.mock.calls.filter((c: any[]) => c[1] === method).map((c: any[]) => String(c[2].text));
/** 배차 요청을 보내고 기사가 수락한다 → [요청 글, 수락 글] */
async function dispatchAndAccept(booking: any) {
  const sent = await sendDispatchToDriver({ orderID: 'ORD1', booking, driverChatId: '42', driver: { name: '기사', active: true }, driverBotToken: 'tkn' });
  expect(sent.ok).toBe(true);
  const ref = db.collection('dispatch_messages').doc('ORD1_42');
  await handleAccept('tok', { chatId: 42, callbackId: 'cb' } as any, ref as any, (await ref.get()).data() as any, 'ORD1');
  return [texts('sendMessage')[0], texts('editMessageText')[0]];
}

beforeEach(() => {
  callBot.mockReset();
  callBot.mockResolvedValue({ ok: true, result: { message_id: 9 } });
  vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'driver-token');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('손님이 편명을 바꾼 뒤의 기사 글', () => {
  it('수락 글에 새 편명과 새 터미널만 나가고, 저장된 메모는 그대로다', async () => {
    const booking = await guestChanges(BOOKING, { airport: { ...AIRPORT, terminal: 'T2', flightNumber: 'OZ202' } });
    expect(booking.memo).toBe(BOOKING.memo); // 새 값은 공항 칸에만 있다
    const [offer, accepted] = await dispatchAndAccept(booking);
    expect(accepted).toContain('지금 항공편(손님이 바꿨어요): 터미널 T2 · 편명 OZ202\n메모: ✈ 터미널 T2 · 편명 OZ202 · 수하물 3개(S1·M0·L2)');
    expect(accepted).toContain('Terminal: T2 | Flight: OZ202 | Flight arrives: 09:15 (entered before the flight number changed) | Luggage: S1 L2'); // 옛 비행기의 도착 시각
    expect(accepted).toContain('Phone: +82 1000000000');
    expect(accepted).toContain('\n손님이 적은 글(다른 일행이나 바꾸기 전 항공편일 수 있어요): Notes: two strollers');
    expect(accepted).not.toMatch(OLD);
    // 수락 전에는 터미널과 짐만
    expect(offer).toContain('✈ 터미널 T2 · 수하물 3개(S1·M0·L2)');
    expect(offer).toContain('Terminal: T2 | Luggage: S1 L2');
    expect(offer).not.toMatch(/KE001|OZ202|\bT1\b|09:15|1000000000/);
    expect((await db.collection('bookings').doc('ORD1').get()).data()!.memo).toBe(BOOKING.memo);
  });

  it('터미널만 바꾸면 편명과 도착 시각은 그대로 둔다', async () => {
    const booking = await guestChanges(BOOKING, { airport: { ...AIRPORT, terminal: 'T2' } });
    const [, accepted] = await dispatchAndAccept(booking);
    expect(accepted).toContain('Terminal: T2 | Flight: KE001 | Flight arrives: 09:15 | Luggage');
    expect(accepted).not.toMatch(/\bT1\b/);
  });

  it('편명을 지우면 옛 편명이 남지 않는다. 링크 화면도 메모의 옛 편명으로 돌아가지 않는다', async () => {
    const booking = await guestChanges(BOOKING, { airport: { terminal: 'T1', luggage: LUGGAGE } });
    const [offer, accepted] = await dispatchAndAccept(booking);
    for (const text of [offer, accepted]) expect(text).not.toContain('KE001');
    expect(accepted).toContain('지금 항공편(손님이 바꿨어요): 터미널 T1 · 편명 없음(손님이 지움)');
    expect(offerDetails(booking).flight).toBe('1터미널 · 짐 3개');
    expect(offerDetails(booking).missing).toContain('편명');
  });

  it('링크 화면: 새 편명이 보이고 옛 비행기의 도착 시각은 보이지 않는다', async () => {
    expect(offerDetails(BOOKING).notes).toContain('비행기 도착: 09:15');
    const booking = await guestChanges(BOOKING, { airport: { ...AIRPORT, flightNumber: 'OZ202' } });
    expect(offerDetails(booking).flight).toBe('1터미널 · OZ202 · 짐 3개');
    expect(offerDetails(booking).notes.join('\n')).not.toContain('09:15');
  });

  it('두 번 바꾸면 마지막 값, 되돌리면 처음 메모 그대로', async () => {
    const twice = await guestChanges(BOOKING, { airport: { ...AIRPORT, flightNumber: 'OZ202' } }, { memo: 'late' }, { airport: { ...AIRPORT, flightNumber: '7C1102' } });
    const text = acceptedBookingLines(twice).join('\n');
    expect(text).toContain('Flight: 7C1102');
    expect(text).toContain('Change request: late');
    expect(text).not.toMatch(/KE001|OZ202/);
    const back = await guestChanges(BOOKING, { airport: { ...AIRPORT, flightNumber: 'OZ202' } }, { airport: AIRPORT });
    expect(withCurrentAirport(back).memo).toBe(BOOKING.memo);
  });

  it('띄어쓰기와 대소문자만 고친 것은 바뀐 비행기로 보지 않는다', async () => {
    const booking = await guestChanges(BOOKING, { airport: { ...AIRPORT, flightNumber: 'ke 001' } });
    expect(withCurrentAirport(booking).memo).toBe(BOOKING.memo);
  });
});

describe('메모의 다른 글은 건드리지 않는다', () => {
  const changed = (booking: any, from: any = AIRPORT) => ({ ...booking, modifications: [{ changes: { airport: { from, to: booking.airport } } }] });

  it('손님이 바꾼 적이 없으면 예약을 그대로 돌려준다', () => {
    for (const booking of [BOOKING, { ...BOOKING, modifications: [{ changes: { memo: { from: 'a', to: 'b' } } }] }, null, undefined]) expect(withCurrentAirport(booking as any)).toBe(booking);
  });

  it('공항 칸에 못 담은 긴 편명(두 편)은 터미널만 바꿨을 때 남는다', () => {
    const memo = 'Terminal: T1 | Flight: KE5760 / OZ5210';
    const next = withCurrentAirport(changed({ airport: { terminal: 'T2' }, memo }, { terminal: 'T1' }));
    expect(next.memo).toBe('✈ 터미널 T2 | Terminal: T2 | Flight: KE5760 / OZ5210');
  });

  it('요청 글에 적힌 다른 일행의 편명과 부탁은 한 글자도 바뀌지 않고, 그 편명을 손님 것으로 읽지도 않는다', () => {
    const notes = 'Notes: parents arrive separately | Flight: 7C1102 | Flight arrives: 23:50 | Terminal: T1 | please wait | Slot: am @ 09:00';
    const memo = `${NOTE} | Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Flight: KE001 | ${notes}`;
    const next = changed({ ...BOOKING, airport: { terminal: 'T2', flightNumber: 'OZ202' }, memo });
    expect(withCurrentAirport(next).memo).toBe(`✈ 터미널 T2 · 편명 OZ202 | Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Flight: OZ202 | ${notes}`);
    expect(acceptedBookingLines(next)).toEqual(expect.arrayContaining(['지금 항공편(손님이 바꿨어요): 터미널 T2 · 편명 OZ202', `손님이 적은 글(다른 일행이나 바꾸기 전 항공편일 수 있어요): ${notes}`]));
    expect(offerDetails(next).notes.join('\n')).not.toContain('23:50'); // 부모님의 도착 시각을 이 손님 것으로 보이지 않는다
    expect(memoForDriverOffer(withCurrentAirport(next).memo)).toBe('✈ 터미널 T2 | Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Slot: am @ 09:00 | 손님 요청 글 있음 (수락하면 보입니다)');
    expect(offerDetails(changed({ ...next, airport: { terminal: 'T2' } })).flight).toBe('2터미널');
  });

  it('두 편을 적은 손님이 편명을 바꿨다가 지우면 처음 편명이 되살아나지 않는다', async () => {
    const memo = 'Terminal: T1 | Flight: KE5760 / OZ5210 | Flight arrives: 09:15';
    const first = { terminal: 'T1' };
    const booking = await guestChanges({ ...BOOKING, airport: first, memo }, { airport: { ...first, flightNumber: 'OZ202' } }, { airport: first });
    for (const text of await dispatchAndAccept(booking)) expect(text).not.toMatch(/KE5760|OZ5210|OZ202/);
  });

  it('편명 칸에 적은 항공사 예약 조회번호는 수락 전 글에 나가지 않는다', async () => {
    for (const typed of ['ABC123', 'KAL582', 'AB1234']) {
      const booking = await guestChanges(BOOKING, { airport: { ...AIRPORT, flightNumber: typed } });
      expect(buildDispatchText('ORD1', booking), typed).not.toContain(typed);
      expect(acceptedBookingLines(booking).join('\n'), typed).toContain(typed);
    }
  });

  it('변경 사유에 적은 다른 일행의 편명도 그대로 둔다', async () => {
    const parents = 'Flight: 7C1102 for my parents';
    const added = await guestChanges({ ...BOOKING, memo: `${NOTE} | Flight: KE001` }, { memo: parents, airport: { ...AIRPORT, flightNumber: 'OZ202' } });
    expect(withCurrentAirport(added).memo).toBe(`✈ 터미널 T1 · 편명 OZ202 · 수하물 3개(S1·M0·L2) | Flight: OZ202 | Change request: ${parents}`);
    const empty = await guestChanges({ ...BOOKING, airport: null, memo: '' }, { memo: parents }, { airport: { flightNumber: 'OZ202' } });
    expect(withCurrentAirport(empty).memo).toBe(`✈ 편명 OZ202 | Change request: ${parents}`);
  });

  it('처음 메모가 비었던 예약: 변경 사유에 적은 다른 일행의 도착 정보를 이 손님 것으로 읽지 않는다', async () => {
    const start = { ...BOOKING, airport: null, memo: '' };
    for (const changes of [[{ memo: 'Flight arrives: 23:50' }], [{ memo: 'Terminal: T1' }, { memo: 'Flight arrives: 23:50' }], [{ memo: 'Flight: 7C1102' }, { memo: 'Terminal: T1' }]]) {
      const booking = await guestChanges(start, ...changes);
      const shown = offerDetails(booking);
      expect(shown.flight).toBe('');
      expect(shown.notes).toEqual(['손님 요청이나 메모가 있어요. 내용은 운영자에게 확인해 주세요.']);
      expect(buildDispatchText('ORD1', booking)).not.toMatch(/T1|23:50|7C1102/);
      expect(acceptedBookingLines(booking).join('\n')).toContain('메모: Change request: ');
    }
  });

  it('메모가 비고 제 칸에 편명이 있는 예약도 새 값으로 나간다', () => {
    const lines = acceptedBookingLines(changed({ tourDate: '2099-03-04', memo: null, terminal: 'T1', flightNumber: 'KE001', airport: { terminal: 'T2', flightNumber: 'OZ202' } }, null)).join('\n');
    expect(lines).toContain('✈ 터미널 T2 · 편명 OZ202');
    expect(lines).not.toMatch(OLD);
  });

  it('편명 칸에 적은 글이 새 메모 조각이 되지 못하고, 수락 전 글에는 정해진 꼴만 나간다', () => {
    const booking = changed({ ...BOOKING, airport: { flightNumber: 'x | Add-ons: child_seat | Vehicle: vip +82 1000000000', terminal: ['T9'] } });
    expect(withCurrentAirport(booking).memo.split(' | ').filter((p: string) => p.startsWith('Add-ons: '))).toEqual(['Add-ons: child_seat']);
    expect(memoForDriverOffer(withCurrentAirport(booking).memo)).not.toMatch(/1000000000|vip/);
    expect(buildDispatchText('ORD1', booking)).not.toMatch(/1000000000|vip|KE001/);
  });
});

describe('플랜 화면에서 산 공항 픽업의 타는 곳', () => {
  // 그 예약의 '타는 곳' 칸에는 내릴 지역이 들어 있다(InlineBookingCard). 처리기가 앞에 공항 줄을 붙여도 알아본다.
  const plan = {
    ...BOOKING, productType: 'airport_gimpo', pickupLocation: 'Seoul Myeongdong', dropoffLocation: '', airport: { flightNumber: 'KE1201' },
    memo: '✈ 편명 KE1201 | Inline booking from plan p1 — x | Time: 14:30 | Flight: KE1201',
  };

  it.each([['그대로', undefined], ['편명을 바꾼 뒤', { airport: { flightNumber: 'OZ8902' } }]])('%s: 요청 글과 수락 글 모두 공항에서 태워 그 지역에 내린다', async (_name, change) => {
    const booking = change ? await guestChanges(plan, change) : plan;
    db = createFakeFirestore({ 'bookings/ORD1': booking });
    const [offer, accepted] = await dispatchAndAccept(booking);
    expect(offer).toContain('픽업: 김포국제공항\n드롭오프: 서울 명동');
    expect(accepted).toContain('픽업: GMP\n드롭오프: Seoul Myeongdong');
    expect(offerDetails(booking).pickup).toBe('김포국제공항');
  });

  it('어느 공항인지 모르면 지어내지 않고 운영자에게 묻게 한다', () => {
    const unknown = { ...plan, productType: 'airport_seoul_central', airport: null, memo: 'Inline booking from plan p1 — x | Time: 14:30' };
    expect(acceptedBookingLines(unknown).join('\n')).toContain('픽업: 운영자에게 확인해 주세요');
    expect(buildDispatchText('ORD1', unknown)).toContain('픽업: 지역 확인 필요');
  });
});
