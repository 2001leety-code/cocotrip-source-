/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 2026-12-23 검토 지적: 배차 요청 글은 활성 기사 모두가 받는데 메모째 실려 손님 전화번호·메신저·정확한 주소가 수락 전에 보였다.
 *   수락 전 글(자동·수동)에는 정해진 꼴의 운행 정보와 지역 이름만 남기고, 수락한 기사 한 명의 수락 글에서는 날짜·장소·연락처를 모두 보여 준다.
 * 합성 값만 쓴다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const { callBot } = vi.hoisted(() => ({ callBot: vi.fn() }));
let db: ReturnType<typeof createFakeFirestore>;
vi.mock('../../api/_shared/telegram-bot.js', () => ({
  callBot, sendBotMessage: vi.fn(async () => ({ ok: true })), verifyWebhookSecret: () => true, parseUpdate: () => null,
}));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/dispatch-sweep.js', async (original) => ({ ...(await original<object>()), sweepExpiredDispatches: vi.fn() }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: FakeFieldValue,
  Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n },
}));

import { notify } from '../../api/_shared/notify.js';
import { memoForDriverOffer } from '../../api/_shared/booking-details.js';
import { acceptedBookingLines, sendDispatchToDriver } from '../../api/_shared/dispatch-helpers.js';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { charterGuestMemo } from '../../src/components/charter/charterGuestMemo';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';
import { RETURN, ROUND, vanBooking } from './helpers/concert-van-fixture';

const { handleDispatchCommand } = await import('../../api/telegram-webhook-admin.js');
const { handleAccept, handleCallback } = await import('../../api/telegram-webhook-driver.js');

const STATE: WizardState = {
  ...INITIAL_WIZARD_STATE,
  origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', startDate: '2099-03-04', pickupTime: '10:30',
  customerName: 'FIXTURE GUEST', customerPhone: '+82 1000000000', customerMessenger: 'WhatsApp: fixture_id',
  meetingPlace: 'Fixture Hotel (1 Fixture-ro)', flightArrivalTime: '09:15',
  airport: { terminal: 'T1', flightNumber: 'KE001', luggage: { small: 1, medium: 0, large: 2 } },
};
const MEMO = `Add-ons: child_seat | ${charterGuestMemo(STATE)} | Notes: two strollers`;
const BOOKING = { productType: 'charter_airport', tourDate: '2099-03-04', paxCount: 2, pickupTime: '10:30', pickupLocation: 'ICN', dropoffLocation: 'seoul-central', memo: MEMO };
const PRIVATE = /1000000000|fixture_id|Fixture Hotel|FIXTURE GUEST/;

const sentTexts = (method: string) => callBot.mock.calls.filter((c: any[]) => c[1] === method).map((c: any[]) => String(c[2].text));

beforeEach(() => {
  callBot.mockReset();
  callBot.mockResolvedValue({ result: { message_id: 9 } });
  vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'driver-token');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('수락 전 메모', () => {
  it('바로 결제: 연락처와 주소만 빠지고 운행에 필요한 것은 남는다', () => {
    expect(memoForDriverOffer(MEMO)).toBe(
      'Add-ons: child_seat | Terminal: T1 | Flight: KE001 | Flight arrives: 09:15 | Luggage: S1 L2 | 손님 요청 글 있음 (수락하면 보입니다)',
    );
  });

  it('장바구니: 이름도 빠진다', () => {
    const memo = buildCharterCartItem(STATE, { payable: true, productType: 'airport_seoul_central', priceKRW: 124800, passengers: 2 })!.booking.memo!;
    expect(memo).toMatch(PRIVATE);
    expect(memoForDriverOffer(memo)).not.toMatch(PRIVATE);
    expect(memoForDriverOffer(memo)).toContain('Flight: KE001');
  });

  it('투어 예약 창이 쓰는 조각 이름도 같다', () => {
    const src = readFileSync('src/components/tours/TourBookingDialog.tsx', 'utf8');
    expect(src).toContain('`Phone: ${phone}`');
    expect(src).toContain('`Messenger: ${messenger}`');
    expect(memoForDriverOffer('Tour: X | 2 pax | EN driver | Phone: +82 1000000000 | Pickup: Hotel | Messenger: LINE: fixture_id | Notes: late <b>'))
      .toBe('2 pax | EN driver | 손님 요청 글 있음 (수락하면 보입니다)');
  });

  it('손님이 요청 글에 연락처를 적거나 조각을 흉내 내도 나가지 않는다', () => {
    for (const memo of ['Notes: call +82 1000000000', 'Notes: room 12 | +82 1000000000', 'call me +82 1000000000', 'Flight: KE001 call +82 1000000000', 'Stay: Fixture Hotel', 'Change request: Fixture Hotel | Slot: s1 @ 09:00']) {
      expect(memoForDriverOffer(memo), memo).not.toMatch(PRIVATE);
    }
    expect(memoForDriverOffer('Notes: ')).toBe('');
    expect(memoForDriverOffer('✈ 터미널 T1 · 편명 KE001 · 수하물 3개(S1·M0·L2) | Notes: x')).toContain('✈ 터미널 T1 · 편명 KE001');
  });

  it('차종은 정해진 네 가지와 옛 의전 차만, 투어 이름은 우리 목록에 있는 것만 보인다', () => {
    for (const v of ['staria', 'staria_9', 'sprinter', 'bus']) expect(memoForDriverOffer(`Vehicle: ${v}`)).toBe(`Vehicle: ${v}`);
    expect(memoForDriverOffer('Vehicle: call fixture_id')).not.toMatch(PRIVATE);
    // 상품 코드가 모두 charter_seoul_suburb 라 이름이 없으면 기사가 구별하지 못한다
    for (const name of ['Danyang Nature Day Tour', 'Incheon & Ganghwa Island Tour', 'Nami Island & Chuncheon Tour']) {
      expect(memoForDriverOffer(`Tour: ${name} | 2 pax | EN driver | Phone: +82 1000000000`)).toBe(`Tour: ${name} | 2 pax | EN driver`);
    }
    expect(memoForDriverOffer('Tour: Fixture Hotel | 2 pax | EN driver')).toBe('2 pax | EN driver');
  });

  it('편명 칸에 적은 금액·전화번호는 편명으로 읽지 않고, 두 편은 어떤 기호로 나눠도 보인다', () => {
    for (const typed of ['ABC123', 'ZZ001', '300000', '1248000', '010 1234', 'KRW 3000', 'USD300', 'usd 90', '300, 4000', '０１０ １２３４']) expect(memoForDriverOffer(`Flight: ${typed}`), typed).toBe('');
    for (const typed of ['KE001', '7C 0101', 'KE5760, OZ521', 'KE5760、OZ521', 'KE085 / 7C101', 'KE085 OZ521', 'KAL085A', 'ＫＥ０８５']) expect(memoForDriverOffer(`Flight: ${typed}`), typed).toBe(`Flight: ${typed}`);
    expect(memoForDriverOffer('Flight arrives: 09:15 (entered before the flight number changed)')).toBe('Flight arrives: 09:15 (entered before the flight number changed)');
    expect(memoForDriverOffer('Flight arrives: 09:15 (call +82 1000000000)')).not.toMatch(PRIVATE);
  });

  it('추가 선택은 우리가 파는 것만 보인다', () => {
    for (const sold of ['licensed_guide, airport_picket, child_seat', 'japanese_driver, hanbok_rental', 'none']) expect(memoForDriverOffer(`Add-ons: ${sold}`)).toBe(`Add-ons: ${sold}`);
    for (const typed of ['01000000000', 'child_seat, 821000000000', 'fixture_id']) expect(memoForDriverOffer(`Notes: x | Add-ons: ${typed}`), typed).toBe('손님 요청 글 있음 (수락하면 보입니다)');
  });

  it('메모가 없으면 빈 글', () => {
    expect(memoForDriverOffer(undefined)).toBe('');
  });
});

describe('배차 요청 글 두 곳', () => {
  it.each([
    ['L7 Fixture Myeongdong (137 Fixture-ro, Jung-gu, Seoul)', '서울 명동'],
    ['픽스처호텔 (서울특별시 마포구 픽스처로 1)', '서울 마포'],
    ['ICN', '인천국제공항'],
    ['Fixture Guesthouse', '지역 확인 필요'],
  ])('타는 곳·내리는 곳은 지역 이름만: %s → %s', async (place, area) => {
    const booking = { ...BOOKING, pickupLocation: place, dropoffLocation: place };
    db = createFakeFirestore({ 'bookings/ORD1': booking, 'drivers/42': { name: '기사', active: true } });
    await sendDispatchToDriver({ orderID: 'ORD1', booking, driverChatId: '42', driver: { name: '기사', active: true }, driverBotToken: 'tkn' });
    await handleDispatchCommand('admin-token', { chatId: 1, args: ['ORD1', '42'] });
    const texts = sentTexts('sendMessage');
    expect(texts).toHaveLength(2);
    for (const text of texts) {
      expect(text).toContain(`픽업: ${area}`);
      expect(text).toContain(`드롭오프: ${area}`);
      expect(text).not.toMatch(/Fixture|픽스처/);
    }
  });

  it('자동 배차 글에 연락처와 주소가 없다', async () => {
    db = createFakeFirestore({ 'drivers/42': { name: '기사', active: true } });
    const r = await sendDispatchToDriver({ orderID: 'ORD1', booking: BOOKING, driverChatId: '42', driver: { name: '기사', active: true }, driverBotToken: 'tkn' });
    expect(r.ok).toBe(true);
    const [text] = sentTexts('sendMessage');
    expect(text).toContain('Flight: KE001');
    expect(text).not.toMatch(PRIVATE);
  });

  it('수동 /dispatch 글에도 없고, 저장된 메모는 그대로다', async () => {
    db = createFakeFirestore({ 'bookings/ORD1': BOOKING, 'drivers/42': { name: '기사', active: true } });
    await handleDispatchCommand('admin-token', { chatId: 1, args: ['ORD1', '42'] });
    const [text] = sentTexts('sendMessage');
    expect(text).toContain('Flight: KE001');
    expect(text).not.toMatch(PRIVATE);
    expect((await db.collection('bookings').doc('ORD1').get()).data()!.memo).toBe(MEMO);
  });
});

describe('수락 전 글에 호텔·연락처·결제 금액이 없다', () => {
  const PAID = { amountKRW: 987654, amountUSD: 712.34, priceKRW: 987654, priceUSD: 712.34, totalKRW: 987654, customerPhone: '+82 1000000000', customerEmail: 'guest@example.test', customerName: 'FIXTURE GUEST', hotelAddress: 'Fixture Hotel' };
  const PAY = /987,?654|712\.34|guest@example/;
  it.each([
    ['일반 예약', { ...BOOKING, ...PAID, memo: `${MEMO} | Paid: KRW 987654 | $712.34` }],
    ['집합 장소 투어', { ...PAID, productType: 'tour_seoul_night', tourDate: '2099-03-04', paxCount: 2, pickupLocation: 'Fixture Hotel', memo: 'Tour: X | 2 pax | EN driver | Pickup: Fixture Hotel | Phone: +82 1000000000 | Notes: paid 987654' }],
    ['공연 밴 귀가', { ...vanBooking(RETURN), ...PAID, dropoffLocation: 'Fixture Hotel (서울특별시 마포구)', memo: 'Phone: +82 1000000000' }],
    ['공연 밴 왕복', { ...vanBooking(ROUND), ...PAID, pickupLocation: 'Fixture Hotel (서울특별시 마포구)', memo: 'Phone: +82 1000000000' }],
    ['공연 정보가 없는 공연 밴', { ...vanBooking(RETURN), ...PAID, concertVan: null, pickupLocation: 'Fixture Hotel', dropoffLocation: 'Fixture Hotel' }],
    ['봇 빠른 등록', { ...PAID, productType: 'charter_airport', tourDate: '2099-03-04', paxCount: 2, pickupLocation: 'Fixture Hotel', memo: null }],
  ])('%s: 자동 배차와 수동 배차 모두', async (_kind, booking) => {
    db = createFakeFirestore({ 'bookings/ORD1': booking, 'drivers/42': { name: '기사', active: true } });
    await sendDispatchToDriver({ orderID: 'ORD1', booking, driverChatId: '42', driver: { name: '기사', active: true }, driverBotToken: 'tkn' });
    await handleDispatchCommand('admin-token', { chatId: 1, args: ['ORD1', '42'] });
    expect(sentTexts('sendMessage')).toHaveLength(2);
    for (const text of sentTexts('sendMessage')) {
      expect(text).toContain('새 배차 요청');
      expect(text).not.toMatch(PRIVATE);
      expect(text).not.toMatch(PAY);
    }
  });
});

describe('수락한 기사의 글', () => {
  const DISPATCH = { orderID: 'ORD1', status: 'sent', driverName: '기사', driverChatId: 42, telegramMessageId: 7 };
  const accept = (booking: Record<string, unknown> | null, dispatch: Record<string, unknown> = DISPATCH) => {
    db = createFakeFirestore({ 'dispatch_messages/d1': dispatch, ...(booking ? { 'bookings/ORD1': booking } : {}) });
    return handleAccept('tok', { chatId: 42, callbackId: 'cb' }, db.collection('dispatch_messages').doc('d1'), dispatch, 'ORD1');
  };

  it('날짜·시간·장소와 손님 연락처·주소가 모두 보인다', async () => {
    await accept(BOOKING);
    const [text] = sentTexts('editMessageText');
    expect(text).toContain('날짜: 2099-03-04\n시간: 10:30\n인원: 2명\n픽업: ICN\n드롭오프: seoul-central\n메모: ');
    expect(text).toContain('Phone: +82 1000000000');
    expect(text).toContain('Messenger: WhatsApp: fixture_id');
    expect(text).toContain('Drop-off address: Fixture Hotel (1 Fixture-ro)');
    expect(sentTexts('sendMessage')).toEqual([]);
  });

  it('운영자의 배차 메모: 수락 전에는 있다는 것만, 수락하면 전문이 보인다', async () => {
    const booking = { ...BOOKING, dispatchMemo: 'Fixture Hotel 정문 앞' };
    db = createFakeFirestore({ 'bookings/ORD1': booking, 'drivers/42': { name: '기사', active: true } });
    await sendDispatchToDriver({ orderID: 'ORD1', booking, driverChatId: '42', driver: { name: '기사', active: true }, driverBotToken: 'tkn' });
    await handleDispatchCommand('admin-token', { chatId: 1, args: ['ORD1', '42'] });
    expect(sentTexts('sendMessage')).toHaveLength(2);
    for (const text of sentTexts('sendMessage')) {
      expect(text).toContain('운영자 안내 있음 (수락하면 보입니다)');
      expect(text).toContain('Luggage: S1 L2'); // 메모의 마지막 조각이 배차 메모와 붙어 사라지지 않는다
      expect(text).not.toMatch(PRIVATE);
    }
    await accept(booking);
    expect(sentTexts('editMessageText')[0]).toContain('운영자 안내: Fixture Hotel 정문 앞');
    // 배차 화면은 손님 메모에 이어 붙이지 않고 제 칸으로 넘긴다
    expect(readFileSync('api/admin-update-booking.js', 'utf8')).toContain('{ ...booking, dispatchMemo: String(dispatchMemo) }');
  });

  it('봇 빠른 등록 예약: 제 칸에 있는 이름·연락처·숙소·항공편도 보이고, 메모에 있는 값은 두 번 안 적는다', () => {
    const quick = { tourDate: '2099-03-04', customerName: 'FIXTURE GUEST', customerPhone: '+82 1000000000', hotelAddress: 'Fixture Hotel', terminal: 'T1', flightNumber: 'KE001', memo: null };
    expect(acceptedBookingLines(quick)).toEqual(['날짜: 2099-03-04', '손님: FIXTURE GUEST', '연락처: +82 1000000000', '숙소: Fixture Hotel', '터미널: T1', '편명: KE001']);
    expect(acceptedBookingLines({ ...BOOKING, customerPhone: '+82 1000000000' }).join('\n').match(/1000000000/g)).toHaveLength(1);
  });

  it('예약 창이 메모에 적는 시간대 추가 요금은 수락한 기사 글에도 나가지 않는다', () => {
    const lines = (slot: string) => acceptedBookingLines({ ...BOOKING, memo: `Tour: Fixture | ${slot} | Notes: 짐 (2개)` }).join('\n');
    expect(lines('Slot: am @ 09:00 "Morning" (+₩20,000)')).toContain('Slot: am @ 09:00 "Morning" | Notes: 짐 (2개)');
    expect(acceptedBookingLines({ ...BOOKING, memo: 'Tour: Fixture | Slot: pm @ 14:00 (-₩5,000)' }).join('\n')).not.toContain('₩');
  });

  it('수락한 기사가 다시 누르면 같은 정보를 다시 받고, 그 사이 취소됐으면 까닭만 받는다. 다른 기사는 아무 정보도 못 받는다', async () => {
    const press = (booking: Record<string, unknown>, chatId = 42) => {
      callBot.mockClear();
      db = createFakeFirestore({ [`dispatch_messages/ORD1_${chatId}`]: { ...DISPATCH, status: 'accepted' }, 'bookings/ORD1': { ...BOOKING, dispatchStatus: 'accepted', dispatchedDriverId: 42, ...booking } });
      return handleCallback('tok', { chatId, callbackId: 'cb', callbackData: 'accept:ORD1' });
    };
    await press({});
    expect(sentTexts('editMessageText')[0]).toContain('Phone: +82 1000000000');
    expect(sentTexts('answerCallbackQuery')).toEqual(['이미 수락됨']);
    await press({ status: 'CANCELED' });
    expect(sentTexts('editMessageText')).toEqual([]);
    expect(sentTexts('answerCallbackQuery')).toEqual(['취소되었거나 환불된 예약입니다']);
    // 다른 기사에게 넘어간 예약
    await press({}, 99);
    expect(JSON.stringify(callBot.mock.calls)).not.toMatch(PRIVATE);
    expect(sentTexts('answerCallbackQuery')[0]).toContain('담당 기사가 아닙니다');
  });

  it('손님 정보를 끝내 못 보내면 기사와 운영자 모두 안다', async () => {
    callBot.mockImplementation(async (_t: string, method: string) => {
      if (method !== 'answerCallbackQuery') throw new Error('blocked by the user');
      return {};
    });
    vi.mocked(notify).mockClear();
    await accept(BOOKING);
    expect(sentTexts('answerCallbackQuery')[0]).toContain('손님 정보를 보내지 못했습니다');
    expect(String(vi.mocked(notify).mock.calls[0][1])).toContain('기사에게 직접 알려 주세요');
    expect((await db.collection('bookings').doc('ORD1').get()).data()).toMatchObject({ dispatchStatus: 'accepted' });
  });

  it('요청 글을 못 바꾸면 새 글로 보낸다', async () => {
    callBot.mockImplementation(async (_t: string, method: string) => {
      if (method === 'editMessageText') throw new Error('message to edit not found');
      return { result: { message_id: 9 } };
    });
    await accept(BOOKING);
    expect(sentTexts('sendMessage')).toHaveLength(1);
    expect(sentTexts('sendMessage')[0]).toContain('Phone: +82 1000000000');
  });

  it('예약 문서가 없으면 수락되지 않는다', async () => {
    await accept(null);
    expect(sentTexts('editMessageText')).toEqual([]);
    expect(sentTexts('answerCallbackQuery')[0]).toContain('예약을 찾을 수 없습니다');
    expect((await db.collection('bookings').doc('ORD1').get()).exists).toBe(false);
  });

  it('요청 글이 아주 길어도 텔레그램 한 통(4096자)을 넘지 않고 연락처가 남는다', async () => {
    await accept({ ...BOOKING, memo: `${MEMO} ${'😀긴 글 '.repeat(2000)}` });
    const [text] = sentTexts('editMessageText');
    expect(text.length).toBeLessThan(4096);
    expect(text).toContain('Phone: +82 1000000000');
    expect(text).toContain('나머지는 운영자에게 확인해 주세요');
    expect(text.isWellFormed ? text.isWellFormed() : true).toBe(true);
  });

  it('손님 글의 꺾쇠는 바꿔 적는다', async () => {
    await accept({ ...BOOKING, memo: `${MEMO} <b>` });
    expect(sentTexts('editMessageText')[0]).toContain('two strollers &lt;b&gt;');
  });

  it('다른 기사가 먼저 수락했으면 손님 정보를 주지 않는다', async () => {
    await accept({ ...BOOKING, dispatchedDriverId: 99, dispatchStatus: 'accepted' });
    expect(JSON.stringify(callBot.mock.calls)).not.toMatch(PRIVATE);
  });

  it('예약이 없으면 빈 줄 목록', () => {
    expect(acceptedBookingLines(null)).toEqual([]);
    expect(acceptedBookingLines({ memo: MEMO })).toEqual([]);
  });
});
