/**
 * 2026-12-19 카카오톡 배차 — 운영자가 붙여 보내는 글과 배차 기록(admin-update-booking).
 * 글: 손님 연락처·메신저 ID 0번, 이름은 기사가 피켓을 드는 예약의 "피켓 이름" 줄에만(처리방침 제7조), 1개월 삭제 부탁은 남는다.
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
  ...CUSTOMER, bookingRef: 'CT-TEST-1', productType: 'charter_seoul_city', tourDate: '2027-03-04', pickupTime: '09:00', paxCount: 2,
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

/** 피켓 이름 줄(기사가 피켓을 드는 예약에만 있다)을 뺀 나머지 */
const exceptSign = (text: string) => text.split('\n').filter((l) => !l.startsWith('피켓 이름: ')).join('\n');

describe('카카오톡 배차 글', () => {
  it('운행에 필요한 줄만 평문으로 만든다', () => {
    const text = buildDispatchShareText('PAYPAL-ORDER-1', TOUR);
    for (const part of ['예약번호: CT-TEST-1', '날짜: 2027-03-04', '시간: 09:00', '인원: 2명', '픽업: Lotte Hotel Myeongdong', 'on 2027-03-04']) expect(text).toContain(part);
    expect(text).not.toContain('(내릴 곳)'); // 투어는 내릴 곳이 원래 없다 — 막지 않는다
    expect(text.endsWith(DISPATCH_RETENTION_NOTICE)).toBe(true);
    expect(text).not.toMatch(/<\/?(b|code)>|10분 내|PAYPAL-ORDER-1/);
  });

  it('손님 전화·이메일·메신저 ID 가 한 번도 안 나오고, 이름은 피켓 줄에만 있다', () => {
    const text = exceptSign(buildDispatchShareText('X', TOUR));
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
    const text = exceptSign(buildDispatchShareText('X', { ...TOUR, productType: 'charter_seoul_suburb', memo }));
    for (const secret of ['MINSU', 'Name:', 'Phone:', '1234-5678', 'guest_wa_id', 'Guardian', 'under 14']) expect(text).not.toContain(secret);
    expect(text.split('\n')).toContain('요청사항: 유모차 1대');
  });

  // 2026-12-19 독립 검토: 픽업·내릴 곳·편명 칸은 가리개를 안 거쳤고, 전각 숫자 전화번호는 못 봤다.
  it('픽업·내릴 곳·편명·요청사항의 전화번호 꼴은 가리고, 주소·날짜·시각은 그대로 둔다', () => {
    const lines = (o: object) => buildDispatchShareText('X', { ...TOUR, ...o }).split('\n');
    const note = (t: string) => lines({ createdBy: 'admin', memo: t }).find((l) => l.startsWith('요청사항'));
    expect(lines({ pickupLocation: 'Hotel A, call 010-1234-5678' })).toContain('픽업: Hotel A, call (연락처 생략)');
    expect(lines({ dropoffLocation: 'Guesthouse +82 10 1234 5678' })).toContain('드롭오프: Guesthouse (연락처 생략)');
    expect(lines({ airport: { flightNumber: 'KE123 / 010-1234-5678' } })).toContain('공항: 편명 KE123 / (연락처 생략)');
    expect(note('０９０－１２３４－５６７８ に電話')).toBe('요청사항: (연락처 생략) に電話');
    expect(note('ｇｕｅｓｔ＠example.test')).toBe('요청사항: (연락처 생략)');
    // 일본 입력기 줄표, + 없이 쓴 번호(앞머리가 날짜처럼 보인다)
    for (const phone of ['０９０ー１２３４ー５６７８', '090−1234−5678', '090 – 1234 – 5678', '82-10-2027-1234', '01-02-2027-1234', '010-1234-5678호텔']) expect(note(phone), phone).toMatch(/^요청사항: \(연락처 생략\)/);
    for (const phone of ['+1 (415) 555-2671', '(02) 1234-5678', '9123 4567', '91234567']) expect(note(`tel ${phone} pls`)).toMatch(/^요청사항: tel \(?\(연락처 생략\) pls$/);
    for (const plain of ['2027-03-04 14:30 도착', '04.03.2027 - 06.03.2027', '09:00 ~ 18:00', 'KE123', '1,000,000원', 'room 1203', '20270304 도착', '역삼동 123-45 1203호', '퇴계로 235-12 1502호']) expect(note(plain)).toBe(`요청사항: ${plain}`);
    const started = Date.now();
    note('漢'.repeat(200_000));
    expect(Date.now() - started).toBeLessThan(2000); // 빈칸 없는 아주 긴 글에서 멈추지 않는다
    expect(lines({ pickupLocation: '서울 송파구 올림픽로 300 (05551)' })).toContain('픽업: 서울 송파구 올림픽로 300 (05551)');
    expect(lines({ pickupLocation: '테헤란로 1234 (06234) 앞' })).toContain('픽업: 테헤란로 1234 (06234) 앞');
  });

  it('지역 코드와 상품 코드는 사람이 읽는 이름으로 적는다', () => {
    const text = buildDispatchShareText('X', { ...TOUR, pickupLocation: 'ICN' });
    expect(text).toContain('상품: 서울 시티투어 (1일)');
    expect(text).not.toMatch(/ICN|charter_/);
  });

  it('모르는 꼴의 메모는 버리고, 관리자가 손으로 넣은 예약의 메모와 카시트는 남긴다', () => {
    expect(exceptSign(buildDispatchShareText('X', { ...TOUR, memo: 'Full itinerary for: guest@example.test | New field: MINSU' }))).not.toMatch(/요청사항|MINSU|itinerary/);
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
    expect(buildDispatchRoomText({ ...PICKUP, pickupLocation: '', dropoffLocation: '' })).toContain('\n(지역) > (지역)\n');
    expect(buildDispatchRoomText({})).toContain('(날짜)');
  });

  it('서울 밖 도시가 서울 동네보다 먼저, 출구·입구는 구 이름이 아니다', () => {
    expect(buildDispatchRoomText({ ...PICKUP, dropoffLocation: '춘천 명동 닭갈비 골목' })).toContain('인공 > 춘천');
    for (const place of ['성수역 3번 출구', '서울숲 입구', '홍길구']) expect(buildDispatchRoomText({ ...PICKUP, dropoffLocation: place })).toContain('인공 > (지역)');
  });

  it('손으로 넣은 예약의 자유 글(상품·차량)은 단체방에 안 올라간다', () => {
    const text = buildDispatchRoomText({ ...TOUR, createdBy: 'admin', productType: '홍길동님 부모님 투어', vehicleType: '카니발 12가3456' });
    expect(text.split('\n')[0]).toBe('3/4 (상품)');
    expect(buildDispatchRoomText({ ...TOUR, memo: '', productType: 'brand_new_code' }).split('\n')[0]).toBe('3/4 (상품)'); // 모르는 코드
  });

  it('하루 전세는 내릴 곳 칸의 상품 코드를 길로 읽지 않는다', () => {
    expect(buildDispatchRoomText({ ...TOUR, memo: '', pickupLocation: 'SEOUL', dropoffLocation: 'seoul-suburb' }).split('\n')[2]).toBe('서울');
  });

  it('봇 빠른 예약도 손으로 넣은 예약이다 — 메모는 통째로, 피켓 이름은 피켓을 산 때만, 공항 칸은 납작한 꼴도 읽는다', () => {
    const quick = { paymentMethod: 'admin-quick-book', productType: 'airport_pickup', customerName: 'MINSU TESTER', tourDate: '2027-03-04', pickupTime: '10:30', paxCount: 2, pickupLocation: '인천공항', dropoffLocation: '명동 어딘가', terminal: 'T1', flightNumber: 'KE123', luggageSmall: 1, luggageMedium: 0, luggageLarge: 2, luggageTotal: 3, memo: '뒷문에서 대기' };
    const text = buildDispatchShareText('X', quick);
    expect(text).toContain('요청사항: 뒷문에서 대기');
    expect(text).toContain('공항: 터미널 T1 · 편명 KE123 · 짐 3개');
    expect(text).not.toContain('MINSU');
    expect(buildDispatchShareText('X', { ...quick, productType: 'charter_seoul_city', terminal: null, flightNumber: null, luggageTotal: 0 })).not.toContain('MINSU');
    expect(buildDispatchRoomText(quick)).toContain('2명 / 3캐리어');
  });

  it('장바구니로 산 예약은 메모의 경로에서 내릴 곳을 읽고, 그래도 없으면 빈자리로 막는다', () => {
    const cart = { ...PICKUP, dropoffLocation: undefined, memo: `Add-ons: airport_picket | Charter: ICN → seoul-central | 3 pax | Name: MINSU TESTER | Notes: 천천히` };
    expect(buildDispatchRoomText(cart)).toContain('인공 > 서울');
    expect(buildDispatchShareText('X', cart)).toMatch(/드롭오프: .*서울/);
    const unknown = { ...cart, memo: 'Charter: ICN | Notes: x | Charter: ICN → 손님이 꾸민 곳' };
    expect(buildDispatchRoomText(unknown)).toContain('인공 > (지역)');
    expect(buildDispatchShareText('X', unknown)).toContain('드롭오프: (내릴 곳)');
  });

  it('요청 칸에 꾸민 추가 선택은 산 것으로 보지 않는다', () => {
    const fake = { ...PICKUP, memo: 'Charter: ICN → seoul-central | Name: A | Notes: x | Add-ons: airport_picket' };
    expect(buildDispatchRoomText(fake)).not.toContain('피켓');
    expect(buildDispatchShareText('X', fake)).not.toContain('추가 선택');
  });

  it('피켓 이름은 기사가 피켓을 드는 예약에만, 없으면 빈자리로 막는다', () => {
    const name = (b: object) => buildDispatchShareText('X', b).split('\n').find((l) => l.startsWith('피켓 이름'));
    expect(name(PICKUP)).toBe('피켓 이름: MINSU TESTER');
    expect(name({ ...PICKUP, memo: '' })).toBeUndefined(); // 피켓을 안 산 공항 예약
    expect(name(TOUR)).toBe('피켓 이름: MINSU TESTER'); // 확인 메일이 호텔 로비 피켓을 약속한 예약
    expect(name({ ...TOUR, productType: 'tour_seoul_night' })).toBeUndefined(); // 집합 장소 상품
    expect(name({ ...TOUR, createdBy: 'admin' })).toBeUndefined();
    expect(name({ ...PICKUP, customerName: '', payerName: '' })).toBe('피켓 이름: (이름)');
    expect(name({ ...PICKUP, customerName: 'guest@example.test' })).toBe('피켓 이름: (이름)');
    expect(name({ ...PICKUP, customerName: '' })).toBe('피켓 이름: PAYER X (결제자 이름)');
    expect(name({ ...TOUR, productType: 'ai_planner_full' })).toBeUndefined();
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
    expect(h.update.mock.calls[0][0]).toMatchObject({ driver: '김기사', driverName: '김기사', driverVehicle: '스타리아', driverChatId: 'DEL', dispatchedVia: 'messenger', dispatchedAt: 'ts', extraCost: 5000 });
    expect(h.update.mock.calls[0][0]).not.toHaveProperty('vehicleType'); // 손님이 돈 내고 고른 차종은 그대로
    expect(h.collections).toEqual(['bookings']);
    expect(h.callBot).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('일부 환불된 예약은 배차할 수 있고, 운행 끝난 시각은 한국 시각으로 적는다', async () => {
    h.booking = { ...TOUR, status: 'PARTIALLY_REFUNDED' };
    expect((await post({ orderID: 'O1', action: 'dispatch-manual', driverName: '김기사', actualEndAt: '2027-03-04T18:00' })).status).toBe(200);
    expect((h.update.mock.calls[0][0].actualEndAt as Date).toISOString()).toBe('2027-03-04T09:00:00.000Z');
  });

  it('기사 이름이 없으면 400, 예약이 없으면 404', async () => {
    expect((await post({ orderID: 'O1', action: 'dispatch-manual', driverName: '  ' })).status).toBe(400);
    h.booking = null;
    expect((await post({ orderID: 'O1', action: 'dispatch-text' })).status).toBe(404);
    expect(h.update).not.toHaveBeenCalled();
  });

  it.each([{ status: 'CANCELED' }, { status: 'cancelled' }, { status: 'CONFIRMED', adminStatus: 'cancelled' }, { status: 'REFUNDED' }, { status: 'CANCELING' }, { status: 'REFUND_UNKNOWN' }])('닫힌 예약 %o 은 글도 기록도 409', async (s) => {
    h.booking = { ...TOUR, ...s };
    for (const action of ['dispatch-text', 'dispatch-manual']) expect((await post({ orderID: 'O1', action, driverName: '김기사' })).status).toBe(409);
    expect(h.update).not.toHaveBeenCalled();
  });
});
