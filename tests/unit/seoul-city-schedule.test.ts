import { describe, expect, it } from 'vitest';
import { TOURS, getMatchedOwnTours, getTourPriceKRW } from '../../src/data/tours';
import { bookingRange } from '../../src/lib/dispatchSchedule';
import { SEOUL_CITY_9H_FROM_MS, seoulCitySchedule } from '../../api/_shared/seoul-city-schedule.js';
import { tourStops } from '../../api/_shared/stop-notes.js';
import { buildDispatchText, acceptedBookingLines } from '../../api/_shared/dispatch-helpers.js';
import { loadChatEntries } from '../../api/_shared/support-chat.js';
import { buildDefaultConfirmationEmail } from '../../api/_send-email.js';
import { buildVoucherHtml } from '../../api/_generate-voucher.js';

const city = TOURS.find((t) => t.id === 'tour-seoul-city')!;
const booking = {
  productType: 'charter_seoul_city', memo: 'Tour: Seoul City Full-Day Tour | 2 pax | EN driver',
  tourDate: '2027-02-01', pickupTime: '09:00', paxCount: 2,
};
const before = SEOUL_CITY_9H_FROM_MS - 1;
const old = { ...booking, createdAt: { toMillis: () => before } };
const current = { ...booking, createdAt: new Date(SEOUL_CITY_9H_FROM_MS).toISOString() };

describe('서울 시티 종일 투어', () => {
  it('가격, 출발, 체류 시간과 광장시장 17:45 종료를 유지한다', () => {
    expect(city.priceFrom).toBe(259);
    expect(getTourPriceKRW(city.id, city.priceFrom, city.priceUnit)).toBe(350000);
    expect(city.startTime).toBe('09:00');
    expect(city.durationHours).toBe(9);
    expect(city.stops!.map((s) => [s.time, s.stay_min])).toEqual([
      ['09:30', 90], ['11:00', 60], ['12:00', 75], ['13:30', 90], ['15:00', 90], ['16:45', 60],
    ]);
    expect(getMatchedOwnTours(['경복궁', '한강공원 (반포)'], 'unmatched')).not.toContain(city);
    expect(getMatchedOwnTours(['경복궁', '광장시장'], 'unmatched')).toContain(city);
  });

  const answers = loadChatEntries('2026-12-31');
  it.each([
    ['ko', '9시간', '오후 6시쯤', '반포', '광장시장'],
    ['en', '9 hours', 'about 6 PM', 'Banpo', 'Gwangjang Market'],
    ['ja', '9時間', '午後6時ごろ', '盤浦', '広蔵市場'],
    ['zh', '9小时', '下午6点左右', '盘浦', '广藏市场'],
  ] as const)('%s 안내와 재발급 메일이 예약 당시의 코스를 따른다', (lang, hours, end, river, market) => {
    const answer = answers.find((a) => a.id === 'TOUR-6')![lang];
    expect(answer).toContain(hours);
    expect(answer).toContain(end);
    expect(answer).toContain(market);
    expect(answer).not.toContain(river);
    expect(city.meeting_point!.instructions![lang]).toContain(
      lang === 'ja' ? '18時ごろ' : lang === 'zh' ? '约18:00' : end);
    const email = buildDefaultConfirmationEmail(current, null, null, lang);
    for (const part of [email.html, email.text]) {
      expect(part).toContain(market);
      expect(part).toContain(hours);
      expect(part).not.toContain(river);
    }
    const resent = buildDefaultConfirmationEmail({ ...booking, bookedAt: before }, null, null, lang);
    expect(resent.text).toContain(river);
    expect(resent.html).toContain(river);
  });

  it('예약한 시각을 기준으로 배차, 정류장, 바우처를 함께 바꾼다', () => {
    expect(bookingRange(old)).toMatchObject({ start: 9, end: 19.5 });
    expect(bookingRange(current)).toMatchObject({ start: 9, end: 18 });
    expect(bookingRange({ ...old, tourDuration: 11 })!.end).toBe(20);
    expect(tourStops(old)).toHaveLength(7);
    expect(tourStops(current)).toHaveLength(6);
    expect(buildDispatchText('test', old)).toContain('반포');
    expect(buildDispatchText('test', current)).not.toContain('반포');
    expect(acceptedBookingLines(old).join(' ')).toContain('10.5시간');
    expect(acceptedBookingLines(current).join(' ')).toContain('9시간');
    expect(buildVoucherHtml(old, '')).toMatch(/10\.5 hours.*Banpo Hangang Park.*7:30 PM/);
    expect(buildVoucherHtml(current, '')).toMatch(/9 hours.*Gwangjang Market.*6 PM/);
  });

  it('전환 당일 번호가 같아도 신청 시각에 따라 일정을 구분한다', () => {
    // 실제 전환은 한국 자정이므로 같은 날의 전후를 시험할 때만 정오로 둔다.
    const noon = Date.parse('2026-12-31T12:00:00+09:00');
    const sameDay = { ...booking, bookingRef: 'CT-20261231-123' };
    expect(seoulCitySchedule({ ...sameDay, createdAt: noon - 1 }, false, noon)!.hours).toBe(10.5);
    expect(seoulCitySchedule({ ...sameDay, createdAt: noon + 1 }, false, noon)!.hours).toBe(9);
  });

  it('전날 신청한 QR은 전환 뒤 입금을 확인해도 이전 코스를 유지한다', () => {
    const confirmed = { ...current, bookingRef: 'CT-20261230-123', createdAt: '2026-12-31T10:00:00+09:00' };
    expect(seoulCitySchedule(confirmed)!.hours).toBe(10.5);
  });

  it('서울 자유 전세차는 예약 시간이나 기본 8시간으로 배차한다', () => {
    const charter = { ...old, memo: 'Charter: Hotel → Seoul | 2 pax | Vehicle: staria' };
    expect(bookingRange(charter)!.end).toBe(17);
    expect(bookingRange({ ...charter, tourDuration: 6 })!.end).toBe(15);
    expect(bookingRange({ ...current, memo: 'Phone: 123 | Pickup address: Hotel' })!.end).toBe(17);
    expect(bookingRange({ productType: booking.productType, itineraryData: { wizard: { pickupTime: '10:30' } } })!.end).toBe(18.5);
  });

  it('예약이 없으면 일정도 없다', () => {
    for (const empty of [null, undefined]) {
      expect(seoulCitySchedule(empty)).toBeNull();
      expect(bookingRange(empty)).toBeNull();
    }
  });

  it('직렬화된 생성 시각과 처음 예약한 코스를 보존한다', () => {
    expect(bookingRange({ ...booking, createdAt: { _seconds: Math.floor(before / 1000) } })!.end).toBe(19.5);
    const changed = { ...old, memo: 'Changed', modifications: [{ changes: { memo: { from: booking.memo } } }] };
    expect(tourStops(changed)).toHaveLength(7);
    expect(seoulCitySchedule({ ...old, memo: 'Charter: Hotel → Seoul' })).toBeNull();
    expect(seoulCitySchedule({ ...old, productType: 'combo_airport_seoul' })).toBeNull();
  });
});
