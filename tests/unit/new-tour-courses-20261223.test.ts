/**
 * 새 코스 4개 (2026-12-23) — 설악산·속초, 부산 출발 경주, 수원화성·한국민속촌, 겨울 눈썰매·별빛정원.
 * 잠그는 것: 화면 값 = 서버 값, 출발 시각과 정류장 시각이 앞뒤가 맞음, 네 언어, 겨울 코스 마지막 날,
 *            차터 화면 목록에 안 섞임, 사진은 관광공사 제1유형만(겨울은 사진 없음).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import spec from '../../src/data/pricing_spec.json';
import { SLOT_REJECT_LABELS } from '../../src/lib/tourSlotBooking';
import { TOURS, GLOBAL_EXCLUDED, getTourPriceKRW, getTourProductType } from '../../src/data/tours';
import { checkAvailability } from '../../src/data/tour-availability';
import { isKoglType1Photo } from '../../src/lib/koglPhotos';
import { bookingRange } from '../../src/lib/dispatchSchedule';
import { formatFeeRange } from '../../src/lib/tourFeeRange';
import { SUPPORT_MANUAL } from '../../api/_shared/support-manual.js';
import { MANUAL_JA_ZH } from '../../api/_shared/support-manual-ja-zh.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { resolveKrwAmount } from '../../api/_shared/resolve-line-item.js';
import { checkCourseDate, isAfterCourseSeason } from '../../api/_shared/course-season.js';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
// [투어 id, 상품 코드, 가격표 칸, 출발 시각, 첫 정류장까지 잰 운전 시간(분, 카카오맵 평일)]
const COURSES = [
  ['tour-seoraksan-sokcho', 'charter_seoraksan', 'seoraksan-sokcho', '07:30', 148],
  ['tour-gyeongju-busan', 'charter_gyeongju_busan', 'gyeongju-from-busan', '09:00', 79],
  ['tour-suwon-folk-village', 'charter_suwon', 'suwon-folk-village', '09:00', 59],
  ['tour-winter-snow', 'charter_winter_snow', 'winter-snow', '10:00', 99],
] as const;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

describe.each(COURSES)('%s', (id, sku, key, startTime, driveMin) => {
  const tour = TOURS.find((t) => t.id === id)!;
  const price = spec.course_tour_prices[key];

  it('화면 값과 서버 값이 가격표 한 칸에서 나온다', () => {
    expect(getTourProductType(id)).toBe(sku);
    expect(price.product_type).toBe(sku);
    expect(getTourPriceKRW(id, tour.priceFrom, tour.priceUnit)).toBe(price.priceKRW);
    expect(resolveKrwAmount(spec, sku, 1, 1, undefined)).toBe(price.priceKRW);
    expect(resolveKrwAmount(spec, sku, 7, 1, undefined)).toBe(price.priceKRW); // 차 한 대 값이라 인원과 무관
    expect(tour.priceFrom).toBe(price.priceUSD);
    expect(price.priceUSD).toBe(Math.round(price.priceKRW / 1350));
    expect(tour.priceUnit || 'group').toBe('group');
  });

  it('차터 화면이 읽는 daily_tour_prices 에는 넣지 않는다', () => {
    expect(Object.keys(spec.daily_tour_prices)).not.toContain(key);
  });

  it('출발 시각과 정류장 시각이 앞뒤가 맞는다 (이동 + 머무는 시간)', () => {
    expect(tour.startTime).toBe(startTime);
    expect(price.start_time).toBe(startTime); // 서버의 예약 마감 기준
    expect(price.tour_id).toBe(id); // 운영자가 닫은 날을 찾는 문서 이름
    const stops = tour.stops!;
    expect(stops.length).toBeGreaterThanOrEqual(2);
    expect(minutes(stops[0].time)).toBeGreaterThanOrEqual(minutes(startTime) + driveMin);
    for (let i = 1; i < stops.length; i += 1) {
      const leave = minutes(stops[i - 1].time) + stops[i - 1].stay_min;
      expect(minutes(stops[i].time), `${stops[i].name.ko} 도착`).toBeGreaterThanOrEqual(leave + stops[i].transit_from_prev!.minutes);
    }
    const last = stops[stops.length - 1];
    expect(minutes(last.time) + last.stay_min).toBeLessThan(minutes(startTime) + price.hours * 60); // 돌아올 시간이 남는다
  });

  it('글이 네 언어로 다 있다', () => {
    for (const l of LANGS) {
      for (const text of [tour.title, tour.summary, tour.description]) expect(text[l].trim(), `${id} ${l}`).not.toBe('');
      for (const h of tour.highlights) expect(h.text[l].trim()).not.toBe('');
      for (const s of tour.stops!) {
        expect(s.name[l].trim()).not.toBe('');
        expect(s.description[l].trim()).not.toBe('');
      }
    }
  });

  it('사진은 관광공사 제1유형만 쓰고, 맞는 사진이 없는 겨울 코스는 사진 없이 둔다', () => {
    if (id === 'tour-winter-snow') {
      expect([tour.thumbnail, ...tour.images]).toEqual(['']); // 운영자 2026-12-23: 그림도 다른 곳 사진도 쓰지 않는다
    } else {
      expect(tour.images.length).toBeGreaterThan(1);
      for (const p of tour.images) {
        expect(isKoglType1Photo(p), p).toBe(true);
        expect(existsSync(resolve(process.cwd(), `public${p}`)), p).toBe(true);
      }
    }
    expect(tour.stops!.some((s) => s.photo)).toBe(false);
  });
});

describe('겨울 코스 마지막 날', () => {
  const last = spec.course_tour_prices['winter-snow'].last_date;
  it('화면 달력과 서버가 같은 날까지만 받는다', () => {
    expect(isAfterCourseSeason(spec, 'charter_winter_snow', last)).toBe(false);
    expect(isAfterCourseSeason(spec, 'charter-winter-snow', '2027-02-15')).toBe(true);
    expect(checkAvailability('tour-winter-snow', '2099-01-05')).toMatchObject({ available: false, reason: 'season_ended' });
  });
  it('다른 코스와 상품에는 마지막 날이 없다', () => {
    for (const sku of ['charter_seoraksan', 'charter_gyeongju_busan', 'charter_suwon', 'charter_seoul_city', '', undefined]) {
      expect(isAfterCourseSeason(spec, sku, '2099-01-05')).toBe(false);
    }
    expect(checkAvailability('tour-seoraksan-sokcho', '2099-01-05').available).toBe(true);
  });
});

describe('checkCourseDate — 결제·장바구니·날짜 변경이 함께 쓰는 날짜 검사', () => {
  const check = (over: Record<string, unknown> = {}, docs: Record<string, unknown> = {}) => checkCourseDate({
    getDb: () => createFakeFirestore(docs), spec, productType: 'charter_seoraksan', date: '2027-04-10', now: new Date('2027-04-01T00:00:00Z'), ...over,
  });
  const day = 'tour_availability/tour-seoraksan-sokcho/dates/2027-04-10';

  it('열린 날은 받고, 운영자가 닫았거나 마감한 날은 거절한다', async () => {
    expect(await check()).toEqual({ ok: true });
    expect(await check({}, { [day]: { status: 'available' } })).toEqual({ ok: true });
    expect(await check({}, { [day]: { status: 'blackout' } })).toMatchObject({ ok: false, status: 410, code: 'DATE_CLOSED' });
    expect(await check({}, { [day]: { status: 'fully_booked' } })).toMatchObject({ ok: false, status: 410, code: 'DATE_UNAVAILABLE' });
    expect(await check({ productType: 'charter_winter_snow', date: '2027-04-10' })).toMatchObject({ ok: false, status: 410, code: 'SEASON_ENDED' });
  });

  it('쉬는 날과 기간이 끝난 날을 만석이라고 하지 않는다 (네 언어, 이유마다 다른 말)', () => {
    const FULL = { ko: /만석|마감/, en: /fully booked|sold out/i, ja: /満席/, zh: /订满|已满/ };
    for (const l of LANGS) {
      const { DATE_UNAVAILABLE, DATE_CLOSED, SEASON_ENDED } = SLOT_REJECT_LABELS[l];
      expect(DATE_UNAVAILABLE).toMatch(FULL[l]);
      expect(DATE_CLOSED).not.toMatch(FULL[l]);
      expect(SEASON_ENDED).not.toMatch(FULL[l]);
      expect(DATE_CLOSED).not.toBe(SEASON_ENDED);
    }
    for (const file of ['CartCheckout', 'PayPalBookingButton']) {
      const src = readFileSync(resolve(process.cwd(), `src/components/${file}.tsx`), 'utf8');
      for (const code of ['DATE_CLOSED', 'SEASON_ENDED']) expect(src, `${file} ${code}`).toContain(`json.code === '${code}'`);
    }
  });

  it('마감은 가격표의 출발 시각(07:30) 8시간 전 — 화면이 보낸 시각은 보지 않는다', async () => {
    expect(await check({ now: new Date('2027-04-09T23:29:00+09:00') })).toEqual({ ok: true });
    expect(await check({ now: new Date('2027-04-09T23:31:00+09:00') })).toMatchObject({ status: 400, code: 'BOOKING_CLOSED' });
  });

  it('닫은 날을 못 읽거나 날짜가 없으면 받지 않는다', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await check({ getDb: () => null })).toMatchObject({ status: 503, code: 'TOUR_DATE_CHECK_UNAVAILABLE' });
    expect(await check({ date: '' })).toMatchObject({ status: 400, code: 'INVALID_DATE' });
    quiet.mockRestore();
  });

  it('정해진 코스가 아니면 아무것도 읽지 않고 통과한다', async () => {
    const getDb = vi.fn();
    expect(await check({ productType: 'charter_seoul_city', date: '', getDb })).toEqual({ ok: true });
    expect(getDb).not.toHaveBeenCalled();
  });
});

it('AI 응대 매뉴얼이 서울 출발 경주와 부산 출발 경주를 섞지 않는다', () => {
  const manual = (id: string) => {
    const e = (SUPPORT_MANUAL as Array<Record<string, string>>).find((x) => x.id === id)!;
    return [JSON.stringify(e), ...(MANUAL_JA_ZH as Record<string, string[]>)[id]];
  };
  const [koEn, ja, zh] = manual('TOUR-12');
  expect(koEn).toContain('서울 출발 경주(부산 출발 경주 투어와 다른 상품');
  expect(koEn).toContain('Gyeongju from Seoul (a different tour');
  expect(ja).toContain('釜山発の慶州ツアーとは別の商品');
  expect(zh).toContain('与釜山出发的庆州一日游是不同商品');
  const [koEn16, ja16, zh16] = manual('TOUR-18');
  expect(koEn16).toContain('석굴암은 가지 않으며');
  expect(koEn16).toContain('does not go to Seokguram');
  expect(ja16).toContain('石窟庵には行きません');
  expect(zh16).toContain('不去石窟庵');
});

it('주말이 더 비싼 눈썰매장은 두 요금을 다 보여 준다 (소노호텔앤리조트 요금표 2026-12-24 확인)', () => {
  const snow = TOURS.find((t) => t.id === 'tour-winter-snow')!.stops![0];
  expect(formatFeeRange(snow.entry_fee_krw!, snow.entry_fee_max_krw)).toBe('₩43,000~48,000');
  expect(snow.tip!.ko).toContain('48,000원');
  expect(formatFeeRange(3000)).toBe('₩3,000');
});

it('배차 화면은 시각이 없는 옛 예약도 코스의 출발 시각과 길이로 그린다', () => {
  for (const [productType, id] of [['charter_seoraksan', 'tour-seoraksan-sokcho'], ['charter_gyeongju_busan', 'tour-gyeongju-busan'], ['charter_suwon', 'tour-suwon-folk-village'], ['charter_winter_snow', 'tour-winter-snow']]) {
    const tour = TOURS.find((t) => t.id === id)!;
    const [h, m] = tour.startTime!.split(':').map(Number);
    expect(bookingRange({ productType }), id).toEqual({ start: h + m / 60, end: h + m / 60 + tour.durationHours!, estimated: true });
  }
});

it('무료인 대릉원은 무료로 보이고, 돈 드는 천마총과 민속촌 2027년 요금은 네 언어로 말한다 (2026-12-24 확인)', () => {
  const stop = (id: string, name: string) => TOURS.find((t) => t.id === id)!.stops!.find((s) => s.name.ko === name)!;
  const tombs = stop('tour-gyeongju-busan', '대릉원·첨성대');
  expect(tombs.entry_fee_krw).toBe(0);
  expect(stop('tour-gyeongju', '대릉원·천마총').entry_fee_krw).toBe(3000);
  const village = stop('tour-suwon-folk-village', '한국민속촌');
  expect(village.entry_fee_krw).toBe(22000);
  for (const l of LANGS) {
    expect(tombs.tip![l]).toContain('3,000');
    for (const word of ['22,000', '2026', '2027', '37,000', '39,000']) expect(village.tip![l], l).toContain(word);
  }
});

it('팔지 않는 입장권 묶음을 있다고 하지 않는다 (가격표에 그런 옵션이 없다)', () => {
  expect(spec.addons.items.map((a: { id: string }) => a.id)).not.toContain('attraction_pass');
  const ticket = GLOBAL_EXCLUDED.find((item) => item.icon === 'Ticket')!.text;
  expect(ticket).toEqual({ ko: '입장료·액티비티 (현장 결제)', en: 'Attraction entry fees (paid on site)', ja: '入場料・アクティビティ（現地払い）', zh: '景点门票（现场支付）' });
});

describe('떠나는 시각을 정한 여섯 투어 (운영자 2026-12-29)', () => {
  it.each([
    ['tour-seoul-city', '09:00', '9 AM', '7:30 PM'], ['tour-ganghwa', '09:00', '9 AM', '6 PM'], ['tour-busan-day', '09:00', '9 AM', '7 PM'],
    ['tour-nami-chuncheon', '08:00', '8 AM', '8 PM'], ['tour-danyang', '07:00', '7 AM', '7:30 PM'], ['tour-gyeongju', '06:00', '6 AM', '10 PM'],
  ])('%s: 화면, 만나는 곳 글, 정류장, 배차 화면이 같은 시각', (id, startTime, leave, back) => {
    const tour = TOURS.find((t) => t.id === id)!;
    expect(tour.startTime).toBe(startTime);
    const text = tour.meeting_point!.instructions!;
    for (const l of LANGS) expect(text[l].trim()).not.toBe('');
    expect(text.en).toContain(`leave at ${leave}`);
    expect(text.en).toContain(`at about ${back}`);
    const range = bookingRange({ productType: getTourProductType(id)! })!;
    expect(range.start).toBe(minutes(startTime) / 60);
    const stops = tour.stops!;
    const last = stops[stops.length - 1];
    expect(minutes(stops[0].time)).toBeGreaterThanOrEqual(minutes(startTime));
    expect((minutes(last.time) + last.stay_min) / 60, '마지막 정류장 뒤에 돌아올 시간이 남는다').toBeLessThan(range.end);
    if (id !== 'tour-nami-chuncheon') expect(range.end - range.start).toBe(tour.durationHours); // 남이섬은 춘천 닭갈비가 선택이라 10시간 또는 12시간
  });
});
