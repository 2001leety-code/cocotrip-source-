/**
 * 2026-12-19 카카오톡 배차 — 운영자가 붙여 보내는 글과 배차 기록(admin-update-booking).
 * 글: 손님 이름·연락처·메신저 ID 0번(처리방침 제7조 제공 항목), 1개월 삭제 부탁은 남는다.
 * 기록: 텔레그램·drivers 모음 없이 적고, 취소·환불된 예약은 막는다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  booking: {} as Record<string, unknown> | null,
  update: vi.fn<(u: Record<string, unknown>) => Promise<void>>(async () => {}),
  collections: [] as string[],
  callBot: vi.fn(async () => ({ result: { message_id: 7 } })),
  notify: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot: h.callBot }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: h.notify }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, uid: 'admin1', email: 'op@example.test' }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => {
      h.collections.push(name);
      return { doc: () => ({ get: async () => ({ exists: h.booking !== null, data: () => h.booking }), update: h.update }) };
    },
  }),
}));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'ts', delete: () => 'DEL' } }));

import { buildDispatchRoomText, buildDispatchShareText, DISPATCH_RETENTION_NOTICE } from '../../api/_shared/dispatch-helpers.js';
import handler from '../../api/admin-update-booking.js';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';

const CUSTOMER = { customerName: 'MINSU TESTER', customerPhone: '+82 10-1234-5678', customerEmail: 'guest@example.test', payerName: 'PAYER X', userEmail: 'guest2@example.test' };
const TOUR = {
  ...CUSTOMER, bookingRef: 'CT-TEST-1', productType: 'seoul-city', tourDate: '2027-03-04', pickupTime: '09:00', paxCount: 2,
  pickupLocation: 'Lotte Hotel Myeongdong',
  // TourBookingDialog.tsx fullMemo 와 같은 모양
  memo: 'Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Phone: +82 10-1234-5678 | Pickup: Lotte Hotel Myeongdong | Messenger: WhatsApp: guest_wa_id | Add-ons: japanese_driver, private_guide | Hanbok: 2 pax'
    + ' | Notes: wheelchair | call 010-1234-5678 or guest@example.test on 2027-03-04 | Terms agreed: yes | Marketing: no | Child under 14: yes | Guardian consent: yes @ 2026-12-19T00:00:00Z (v1)',
};

async function post(body: Record<string, unknown>) {
  const out = { status: 0, json: {} as { ok?: boolean; code?: string; data?: { text?: string; roomText?: string } } };
  const res = { writeHead: (s: number) => { out.status = s; }, end: (t?: string) => { out.json = t ? JSON.parse(t) : {}; } };
  await handler({ method: 'POST', headers: {}, body }, res);
  return out;
}

beforeEach(() => { vi.clearAllMocks(); h.collections.length = 0; h.booking = { ...TOUR }; });

describe('카카오톡 배차 글', () => {
  it('운행에 필요한 줄만 평문으로 만든다', () => {
    const text = buildDispatchShareText('PAYPAL-ORDER-1', TOUR);
    for (const part of ['예약번호: CT-TEST-1', '날짜: 2027-03-04', '시간: 09:00', '인원: 2명', '픽업: Lotte Hotel Myeongdong', 'on 2027-03-04']) expect(text).toContain(part);
    expect(text.endsWith(DISPATCH_RETENTION_NOTICE)).toBe(true);
    expect(text).not.toMatch(/<\/?(b|code)>|10분 내|PAYPAL-ORDER-1/);
  });

  it('손님 이름·전화·이메일·메신저 ID 가 한 번도 안 나온다', () => {
    const text = buildDispatchShareText('X', TOUR);
    for (const secret of ['MINSU', 'PAYER X', '1234-5678', 'example.test', 'guest_wa_id', 'Messenger', 'Terms', 'Guardian', 'under 14']) expect(text).not.toContain(secret);
  });

  it('투어 메모에서 기사에게 필요한 줄만 한국말로 옮긴다', () => {
    const text = buildDispatchShareText('X', { ...TOUR, vehicleType: 'sprinter' });
    for (const line of ['차종: 스프린터', '투어: Seoul City Full-Day Tour', '기사 언어: 영어', '추가 선택: 일본어 가능 기사, 전문 가이드 동행', '한복: 2명', '요청사항: wheelchair | call (연락처 생략) or (연락처 생략) on 2027-03-04']) {
      expect(text.split('\n')).toContain(line);
    }
  });

  // 2026-12-19 검토: 전세 장바구니 메모에는 손님 이름·전화 조각이 있다. 진짜 만드는 함수로 시험해 모양이 바뀌면 잡힌다.
  it('전세 장바구니가 만든 메모에서 이름·전화·메신저·보호자 줄이 빠지고 요청사항은 남는다', () => {
    const item = buildCharterCartItem(
      { service: 'charter', origin: 'SEOUL', destinationKey: 'nami', startDate: '2027-03-04', passengers: 2, vehicle: 'staria', pickupTime: '09:00', customerName: 'MINSU TESTER', customerPhone: '+82 10-1234-5678', customerMessenger: 'WhatsApp: guest_wa_id', notes: '유모차 1대' } as never,
      { payable: true, productType: 'charter_seoul_suburb', priceKRW: 400000, passengers: 2 } as never,
      { guardian: { minor: true, agreed: true, at: '2026-12-19T00:00:00Z', version: '1' } } as never,
    );
    const memo = item!.booking.memo!;
    expect(memo).toContain('Name: MINSU TESTER'); // 이 조각이 정말 있을 때만 뜻이 있는 시험이다
    const text = buildDispatchShareText('X', { ...TOUR, productType: 'charter_seoul_suburb', memo });
    for (const secret of ['MINSU', 'Name:', 'Phone:', '1234-5678', 'guest_wa_id', 'Guardian', 'under 14']) expect(text).not.toContain(secret);
    expect(text.split('\n')).toContain('요청사항: 유모차 1대');
  });

  it('모르는 꼴의 메모는 버리고, 관리자가 손으로 넣은 예약의 메모와 카시트는 남긴다', () => {
    expect(buildDispatchShareText('X', { ...TOUR, memo: 'Full itinerary for: guest@example.test | New field: MINSU' })).not.toMatch(/요청사항|MINSU|itinerary/);
    const text = buildDispatchShareText('X', { ...TOUR, createdBy: 'admin', memo: '뒷문에서 대기, 010-1234-5678', requireCarSeat: true });
    expect(text.split('\n')).toContain('요청사항: 뒷문에서 대기, (연락처 생략) · 카시트');
  });

  it('공항 예약은 편명·터미널·짐, 운영자 전달 사항은 그대로', () => {
    const text = buildDispatchShareText('X', { ...TOUR, memo: '', airport: { terminal: 'T2', flightNumber: 'KE123', luggage: { small: 1, large: 2 } } }, '기사님 010-0000-0000 으로 연락');
    expect(text).toContain('공항: 터미널 T2 · 편명 KE123 · 짐 3개');
    expect(text).toContain('전달 사항: 기사님 010-0000-0000 으로 연락');
    expect(text).not.toContain('요청사항:');
  });

  it('집합 장소 상품은 픽업 대신 집합', () => {
    const text = buildDispatchShareText('X', { ...TOUR, productType: 'tour_seoul_night', memo: 'Tour: seoul-night | Pickup: Some Hotel' });
    expect(text).toContain('집합: ');
    expect(text).not.toContain('Some Hotel');
    expect(text).not.toContain('픽업:');
  });
});

// 대표님이 단체방에 올리는 꼴(2026-12-19): 제목 / 시각 / 길 / 인원·짐·가격. 무 = 수수료 없음.
describe('단체방에 올리는 짧은 글', () => {
  const PICKUP = {
    ...CUSTOMER, bookingRef: 'CT-TEST-9', productType: 'airport_pickup', tourDate: '2026-12-19', pickupTime: '10:30', paxCount: 3, vehicleType: 'staria',
    pickupLocation: 'ICN', dropoffLocation: 'Lotte Hotel Seoul, 30 Eulji-ro, Myeong-dong', airport: { terminal: 'T1', flightNumber: 'KE123', luggage: { small: 2, medium: 1, large: 2 } },
    memo: 'Add-ons: airport_picket, child_seat | Name: MINSU TESTER | Phone: +82 10-1234-5678 | Notes: 천천히 운전해 주세요',
  };

  it('공항 픽업 = 네 줄', () => {
    expect(buildDispatchRoomText(PICKUP).split('\n')).toEqual(['12/19 인공픽업 / 피켓', '오전 10:30 픽업', '인공 > 명동', '3명 / 5캐리어 / (가격)k무']);
  });

  it('공항 샌딩 · 새벽 · 짐차 이름', () => {
    expect(buildDispatchRoomText({ ...PICKUP, memo: '', airport: undefined, vehicleType: 'sprinter', pickupTime: '04:20', pickupLocation: '서울 송파구 올림픽로 300 잠실 롯데월드타워', dropoffLocation: 'Gimpo International Airport' }).split('\n'))
      .toEqual(['12/19 김공샌딩 / 스프린터', '새벽 04:20 출발', '잠실 > 김공', '3명 / (가격)k무']);
  });

  it('하루 투어와 집합 장소 상품', () => {
    const day = buildDispatchRoomText(TOUR).split('\n');
    expect(day[0].startsWith('3/4 ')).toBe(true);
    expect(day.slice(1)).toEqual(['오전 09:00 출발', '명동', '2명 / (가격)k무']);
    expect(buildDispatchRoomText({ ...TOUR, productType: 'tour_seoul_night', pickupLocation: 'Some Hotel' }).split('\n')[2]).toBe('명동');
  });

  it('모르는 장소는 (지역), 주소는 구까지만 — 호텔 이름을 그대로 올리지 않는다', () => {
    expect(buildDispatchRoomText({ ...PICKUP, dropoffLocation: 'Hidden Guesthouse 12-3' })).toContain('인공 > (지역)');
    expect(buildDispatchRoomText({ ...PICKUP, dropoffLocation: '서울 성동구 왕십리로 1' })).toContain('인공 > 성동구');
    // 예약 창이 주소 대신 남기는 지역 코드(charterPickupPlace·charterDropoffPlace)
    expect(buildDispatchRoomText({ ...PICKUP, productType: 'charter_seoul_suburb', pickupLocation: 'SEOUL', dropoffLocation: 'GAPYEONG' })).toContain('서울 > 가평');
    expect(buildDispatchRoomText({ ...PICKUP, pickupLocation: '仁川国際空港', dropoffLocation: 'SEL_METRO' })).toContain('인공 > 서울');
    expect(buildDispatchRoomText({ ...PICKUP, pickupLocation: '', dropoffLocation: '' })).toContain('\n(지역)\n');
    expect(buildDispatchRoomText({})).toContain('(날짜)');
  });

  it('예약번호·이름·연락처·편명·터미널·호텔 이름·요청사항이 한 번도 안 나온다', () => {
    const text = buildDispatchRoomText(PICKUP);
    for (const secret of ['CT-TEST', 'MINSU', 'PAYER', '1234-5678', 'example.test', 'KE123', 'T1', 'Lotte', 'Eulji', '천천히', 'Name', 'Phone']) expect(text).not.toContain(secret);
  });

  it('맡은 기사님 글에는 전세에서 돈 낸 선택 항목이 나온다', () => {
    const lines = buildDispatchShareText('X', { ...PICKUP, memo: `Add-ons: licensed_guide, airport_picket, child_seat | ${PICKUP.memo.split(' | ').slice(1).join(' | ')}` }).split('\n');
    expect(lines).toContain('추가 선택: 면허 가이드, 이름 피켓, 카시트');
    expect(lines).toContain('요청사항: 천천히 운전해 주세요');
  });
});

describe('admin-update-booking 카카오톡 배차', () => {
  it('dispatch-text 는 읽기만 한다', async () => {
    const r = await post({ orderID: 'O1', action: 'dispatch-text', dispatchMemo: '주차장 B1' });
    expect(r.status).toBe(200);
    expect(r.json.data?.text).toContain('전달 사항: 주차장 B1');
    expect(r.json.data?.roomText).toContain('(가격)k무');
    expect(h.update).not.toHaveBeenCalled();
  });

  it('dispatch-manual 은 텔레그램·drivers 없이 적고, 옛 텔레그램 기사 번호를 지운다', async () => {
    const r = await post({ orderID: 'O1', action: 'dispatch-manual', driverName: ' 김기사 ', driverVehicle: '스타리아', extraCost: 5000 });
    expect(r.status).toBe(200);
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(h.update.mock.calls[0][0]).toMatchObject({ driver: '김기사', driverName: '김기사', vehicleType: '스타리아', driverChatId: 'DEL', dispatchedVia: 'messenger', dispatchedAt: 'ts', extraCost: 5000 });
    expect(h.collections).toEqual(['bookings']);
    expect(h.callBot).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('기사 이름이 없으면 400, 예약이 없으면 404', async () => {
    expect((await post({ orderID: 'O1', action: 'dispatch-manual', driverName: '  ' })).status).toBe(400);
    h.booking = null;
    expect((await post({ orderID: 'O1', action: 'dispatch-text' })).status).toBe(404);
    expect(h.update).not.toHaveBeenCalled();
  });

  it.each([{ status: 'CANCELED' }, { status: 'cancelled' }, { status: 'CONFIRMED', adminStatus: 'cancelled' }, { status: 'REFUNDED' }])('닫힌 예약 %o 은 글도 기록도 409', async (s) => {
    h.booking = { ...TOUR, ...s };
    for (const action of ['dispatch-text', 'dispatch-manual']) expect((await post({ orderID: 'O1', action, driverName: '김기사' })).status).toBe(409);
    expect(h.update).not.toHaveBeenCalled();
  });
});
