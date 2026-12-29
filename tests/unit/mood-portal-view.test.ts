import { describe, expect, it } from 'vitest';
import {
  bookingFlow, clockLabel, dayLabel, moodSpendByMonth, shortPlace, sketchRoute, sortMoodBookings, type MoodBooking,
} from '../../src/components/mood/moodPortalData';
import { hasMoodBookingEnded, movesMoodBookingToPast } from '../../src/lib/moodBookingDates';
import { decodeRouteSnapshotForList } from '../../api/_shared/mood-route-snapshot.js';

const kst = (text: string) => Date.parse(`${text}:00+09:00`);
const booking = (overrides: Partial<MoodBooking> = {}): MoodBooking => ({
  id: 'b1', date: '2026-12-29', startTime: '18:30', durationHours: 4, serviceType: 'vehicle', amountKRW: 120_000,
  status: 'confirmed', createdByEmail: 'staff@example.test', createdAt: 0, ...overrides,
});
const STAFF = { isAdmin: false, canApprove: false };
const BOSS = { isAdmin: false, canApprove: true };
const ADMIN = { isAdmin: true, canApprove: false };

describe('끝난 운행과 정산 차례', () => {
  it('오늘 저녁 운행은 끝나기 전까지 직원 화면에서 "운행 완료"가 아니다', () => {
    const b = booking();
    for (const at of ['2026-12-29T09:00', '2026-12-29T19:00', '2026-12-29T22:29']) {
      expect(bookingFlow(b, STAFF, kst(at)).awaitingOperator).toBe(false);
      expect(sortMoodBookings([b], STAFF, kst(at)).settle).toHaveLength(0);
      expect(sortMoodBookings([b], STAFF, kst(at)).upcoming).toHaveLength(1);
    }
    expect(bookingFlow(b, STAFF, kst('2026-12-29T22:30')).awaitingOperator).toBe(true);
    expect(sortMoodBookings([b], STAFF, kst('2026-12-29T22:30')).settle).toHaveLength(1);
  });

  it('운영자는 운행이 시작되면 정산할 수 있고, 시작 전에는 없다', () => {
    expect(bookingFlow(booking(), ADMIN, kst('2026-12-29T18:29')).canSettle).toBe(false);
    expect(bookingFlow(booking(), ADMIN, kst('2026-12-29T18:30')).canSettle).toBe(true);
    expect(bookingFlow(booking({ serviceType: 'airport' }), ADMIN, kst('2027-01-29T18:30')).canSettle).toBe(false);
  });

  it('자정을 넘기는 운행은 다음 날 끝난다', () => {
    expect(hasMoodBookingEnded('2026-12-31', '22:00', 5, kst('2027-01-01T02:59'))).toBe(false);
    expect(hasMoodBookingEnded('2026-12-31', '22:00', 5, kst('2027-01-01T03:00'))).toBe(true);
  });

  it('확인할 금액은 승인 담당자에게만 내 차례로 뜬다', () => {
    const b = booking({ settlementApproval: { status: 'awaiting_mood', finalAmountKRW: 150_000 } as MoodBooking['settlementApproval'] });
    expect(bookingFlow(b, BOSS).myTurn).toBe(true);
    expect(bookingFlow(b, STAFF).myTurn).toBe(false);
    expect(bookingFlow(b, ADMIN).myTurn).toBe(false);
    expect(sortMoodBookings([b], BOSS).myTurn).toHaveLength(1);
  });

  it('취소된 예약은 어느 묶음에도 없다', () => {
    const out = sortMoodBookings([booking({ status: 'cancelled' })], STAFF, kst('2026-12-29T09:00'));
    expect([out.active, out.upcoming, out.settle].flat()).toHaveLength(0);
    expect(out.byDate).toEqual({});
  });
});

describe('이미 지난 시각으로 옮기기', () => {
  const from = { date: '2026-12-29', startTime: '18:30' };
  it('낮에 오늘 아침으로 옮기면 알린다', () => {
    expect(movesMoodBookingToPast(from, { date: '2026-12-29', startTime: '10:00' }, kst('2026-12-29T12:00'))).toBe(true);
    expect(movesMoodBookingToPast(from, { date: '2026-12-29', startTime: '20:00' }, kst('2026-12-29T12:00'))).toBe(false);
  });
  it('이미 시작한 예약을 그대로 두는 것은 옮기기가 아니다', () => {
    expect(movesMoodBookingToPast(from, from, kst('2026-12-30T12:00'))).toBe(false);
  });
});

describe('표지판 글자', () => {
  it.each([
    ['서울특별시 강남구 신사동 643-18', '강남구 신사동'],
    ['경기도 이천시 마장면 덕평로 12 이천스튜디오', '이천스튜디오'],
    ['인천광역시 중구 공항로 272 인천국제공항 제1여객터미널', '인천공항'],
    ['서울 강서구 하늘길 112 김포공항', '김포공항'],
    ['성수동', '성수동'],
    ['서울 성동구 성수이로 77, 3층 (성수동2가)', '성동구 성수이로'],
    ['', ''],
  ])('%s → %s', (address, expected) => { expect(shortPlace(address)).toBe(expected); });

  it('날과 시각을 말로 바꾼다', () => {
    expect(dayLabel('2026-12-29', '2026-12-29')).toBe('오늘');
    expect(dayLabel('2027-01-01', '2026-12-31')).toBe('내일');
    expect(dayLabel('2027-01-01', '2026-12-29')).toBe('1/1 금');
    expect([clockLabel('00:00'), clockLabel('12:05'), clockLabel('18:30')]).toEqual(['오전 12시', '오후 12시 5분', '오후 6시 30분']);
  });
});

describe('자정을 넘기는 운행', () => {
  it('어제 밤에 시작해 아직 달리는 운행은 끝날 때까지 예정에 남는다', () => {
    const b = booking({ date: '2026-12-28', startTime: '22:00', durationHours: 4 });
    expect(sortMoodBookings([b], STAFF, kst('2026-12-29T00:30')).upcoming).toHaveLength(1);
    expect(sortMoodBookings([b], STAFF, kst('2026-12-29T02:00')).upcoming).toHaveLength(0);
    expect(sortMoodBookings([b], STAFF, kst('2026-12-29T02:00')).settle).toHaveLength(1);
    expect(dayLabel('2026-12-28', '2026-12-29')).toBe('어제');
  });
});

describe('달마다 쓴 돈', () => {
  it('목록이 잘리면 서버가 모두 센 값을 쓴다', () => {
    const months = moodSpendByMonth([booking()], '2026-12-29', true, { '2026-12': 900_000, '2026-11': 300_000 });
    expect(months).toHaveLength(12);
    expect(months.slice(-2).map((m) => m.amountKRW)).toEqual([300_000, 900_000]);
  });
  it('정산이 끝난 것은 최종 금액으로, 열두 달을 센다', () => {
    const months = moodSpendByMonth([
      booking({ date: '2026-11-02', finalAmountKRW: 150_000, status: 'completed' }), booking(), booking({ date: '2026-12-01' }),
    ], '2026-12-29');
    expect(months).toHaveLength(12);
    expect(months.slice(-2)).toEqual([{ month: '2026-11', amountKRW: 150_000 }, { month: '2026-12', amountKRW: 240_000 }]);
  });
  it('목록이 잘렸으면 덜 센 달을 보이지 않는다', () => {
    const months = moodSpendByMonth([booking({ date: '2026-11-02' }), booking()], '2026-12-29', true);
    expect(months).toEqual([{ month: '2026-12', amountKRW: 120_000 }]);
  });
});

describe('길 그림과 목록용 길', () => {
  it('좌표를 칸 안에 맞춘다', () => {
    const line = sketchRoute([[126.9, 37.6], [127.0, 37.55], [127.06, 37.54]], 354, 250);
    const numbers = (line?.d || '').match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
    expect(numbers).toHaveLength(6);
    expect(numbers.every((n, i) => n >= 0 && n <= (i % 2 ? 250 : 354))).toBe(true);
    expect(sketchRoute([[127, 37]], 354, 250)).toBeNull();
    expect(sketchRoute([[127, 37], [127, 37]], 354, 250)?.d).not.toMatch(/NaN|Infinity/);
  });
  it('목록에는 점을 200개까지만 싣고 양 끝과 거리는 그대로 둔다', () => {
    const path = Array.from({ length: 600 }, (_, i) => ({ lng: 127 + i / 10_000, lat: 37 + i / 10_000 }));
    const out = decodeRouteSnapshotForList({ km: 33, tollKRW: 0, durationMin: 40, path, points: [], calculatedAt: 1 });
    expect(out?.path).toHaveLength(200);
    expect(out?.path[0]).toEqual([127, 37]);
    expect(out?.path[199]).toEqual([127.0599, 37.0599]);
    expect(out?.km).toBe(33);
    expect(decodeRouteSnapshotForList(null)).toBe(null);
  });
});
