/**
 * 마장호수 8시간 새 코스 (운영자 2026-12-28 "그렇게해": 343,200원으로 화면 초안. 올리는 건 따로 묻기).
 * 잠그는 것: 팔기 전에는 화면·사이트맵·상담 값에 안 나오고 서버가 주문을 안 받음, 값은 가격표 한 칸, 시각이 앞뒤가 맞음, 쉬는 날.
 * 팔기 시작하는 날: 가격표 두 벌에서 on_sale 을 지우고 사이트맵·seoRoutes 에 더한 뒤, 아래 '팔기 전' 묶음을 지우고 new-tour-courses 시험의 COURSES 에 한 줄 넣는다.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import spec from '../../src/data/pricing_spec.json';
import { closedDayNote, courseSwap, isClosedDay } from '../../api/_shared/closed-days.js';
import { checkCourseDate } from '../../api/_shared/course-season.js';
import { resolveKrwAmount } from '../../api/_shared/resolve-line-item.js';
import { customerServiceLabel } from '../../api/_shared/customer-labels.js';
import { TOUR_ID_BY_EN_TITLE } from '../../api/_shared/tour-closure.js';
import { isKoglType1Photo } from '../../src/lib/koglPhotos';
import { TOUR_STOPS, bookingStops } from '../../api/_shared/stop-notes.js';

const ID = 'tour-majang-lake';
const SKU = 'charter_majang';
const price = spec.course_tour_prices['majang-lake'];
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const load = async (drafts: string) => { vi.resetModules(); vi.stubEnv('VITE_SHOW_DRAFT_TOURS', drafts); return import('../../src/data/tours'); };
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('팔기 전', () => {
  it('목록에 없고, 사이트맵에도 없다', async () => {
    expect(price.on_sale).toBe(false);
    const { TOURS } = await load('');
    expect(TOURS.some((t) => t.id === ID)).toBe(false);
    for (const path of ['public/sitemap.xml', 'src/lib/seoRoutes.ts']) expect(readFileSync(path, 'utf8'), path).not.toContain('majang-lake-north');
  });
  it('서버가 어느 날짜든 받지 않고 달력도 읽지 않는다', async () => {
    const getDb = vi.fn();
    for (const productType of [SKU, 'charter-majang']) {
      expect(await checkCourseDate({ getDb, spec, productType, date: '2027-04-13', now: undefined, tx: undefined })).toMatchObject({ ok: false, code: 'BOOKING_CLOSED' });
    }
    expect(getDb).not.toHaveBeenCalled();
  });
});

describe('초안 화면', () => {
  it('값은 가격표 한 칸에서 나온다', async () => {
    const { TOURS, getTourPriceKRW, getTourProductType } = await load('1');
    const tour = TOURS.find((t) => t.id === ID)!;
    expect(price).toMatchObject({ product_type: SKU, tour_id: ID, priceKRW: 343200, priceUSD: 254, hours: 8 });
    expect(Math.round(price.priceKRW / 1350)).toBe(price.priceUSD);
    expect(getTourProductType(ID)).toBe(SKU);
    expect(getTourPriceKRW(ID, tour.priceFrom, tour.priceUnit)).toBe(343200);
    expect(resolveKrwAmount(spec, SKU, 7, 1, undefined)).toBe(343200);
    expect(tour.priceFrom).toBe(254);
    expect(tour.durationHours).toBe(price.hours);
  });
  it('대표 사진은 한국관광공사 1유형 마장호수 사진 한 장이다(운영자가 고름)', async () => {
    const tour = (await load('1')).TOURS.find((t) => t.id === ID)!;
    expect(tour.images).toEqual([tour.thumbnail]);
    expect(tour.thumbnail).toContain('마장호수');
    expect(isKoglType1Photo(tour.thumbnail)).toBe(true);
    expect(createHash('md5').update(readFileSync(`public${tour.thumbnail}`)).digest('hex')).toBe('1ec7d6235cf677529ffeba8c5a93d95e');
  });
  it('시각이 앞뒤가 맞고 토요일 오후 길(79분)로도 8시간 안에 돌아온다', async () => {
    const tour = (await load('1')).TOURS.find((t) => t.id === ID)!;
    const stops = tour.stops!;
    expect(tour.startTime).toBe(price.start_time);
    expect(minutes(stops[0].time)).toBeGreaterThanOrEqual(minutes('09:00') + 76);
    stops.slice(1).forEach((s, i) => expect(minutes(s.time), s.name.ko).toBeGreaterThanOrEqual(minutes(stops[i].time) + stops[i].stay_min + s.transit_from_prev!.minutes!));
    const last = stops[stops.length - 1];
    expect(minutes(last.time) + last.stay_min + 79).toBeLessThanOrEqual(minutes('09:00') + 8 * 60);
  });
  it('이름이 메일·기사 안내·날짜 변경과 같고, DMZ 투어라고 부르지 않는다', async () => {
    const tour = (await load('1')).TOURS.find((t) => t.id === ID)!;
    const memo = `Tour: ${tour.title.en} | 2 pax | EN driver`;
    for (const lang of LANGS) {
      expect(customerServiceLabel({ productType: SKU, memo, tourDate: '2027-01-04' }, lang)).toBe(tour.title[lang]);
      expect(tour.title[lang]).not.toContain('DMZ');
    }
    expect(TOUR_ID_BY_EN_TITLE[tour.title.en as keyof typeof TOUR_ID_BY_EN_TITLE]).toBe(ID);
    expect(TOUR_STOPS[tour.title.en as keyof typeof TOUR_STOPS]).toEqual(['majang-lake', 'odusan-observatory', 'paju-outlet']);
    expect(bookingStops({ productType: SKU, memo, tourDate: '2027-04-13' })).toHaveLength(3);
  });
  it('쉬는 날: 월요일, 월요일 공휴일 다음 날, 1월 1일, 설·추석. 다른 평일 공휴일은 연다', () => {
    for (const day of ['2027-01-04', '2027-03-01', '2027-03-02', '2027-01-01', '2027-02-07', '2027-02-10', '2027-09-15']) expect(isClosedDay(SKU, day), day).toBe(true);
    for (const day of ['2027-01-05', '2027-05-05', '2027-05-13', '2027-04-17', '2027-01-19']) expect(isClosedDay(SKU, day), day).toBe(false);
    expect(courseSwap(SKU, '2027-01-04')).toBeNull();
    for (const lang of LANGS) expect(closedDayNote(SKU)![lang]).toBeTruthy();
  });
});
