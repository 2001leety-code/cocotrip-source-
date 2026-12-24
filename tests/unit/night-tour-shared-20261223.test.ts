/* eslint-disable @typescript-eslint/no-explicit-any -- ESM .js 모듈과 Firestore 문서 모양. */
/**
 * 서울 나이트투어 새 일정과 같이 타기(운영자 2026-12-23): 최소 3명, 이틀 전 안내, 집합 18:00 기준 예약 마감.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOURS } from '../../src/data/tours';
import { MEETING_POINT_UI_TIME } from '../../src/lib/meetingPoint';
import { isPastCutoff } from '../../src/lib/bookingCutoff';
import { isSharedTour, sharedTourBadge, sharedTourNotes } from '../../src/lib/sharedTour';
import { hasReliableEditorialTiming } from '../../src/lib/tourTiming';
import { MEETING_POINT_TIME } from '../../api/_shared/booking-details.js';
import { isPastCutoff as serverIsPastCutoff } from '../../api/_shared/booking-cutoff.js';
import { SHARED_TOUR } from '../../api/_shared/shared-tour.js';
import { buildMessage, buildSharedTourLines } from '../../api/_crons/morning-briefing.js';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const night = TOURS.find((t) => t.id === 'tour-seoul-night')!;
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

describe('일정 — 문 닫는 시간과 맞는다', () => {
  const at = (en: string) => night.stops!.find((s) => s.name.en.startsWith(en))!;
  it('도착 시각 = 앞 장소 도착 + 머무는 시간 + 이동 시간, 전체는 소요 시간 안', () => {
    night.stops!.slice(1).forEach((s, i) => {
      const prev = night.stops![i];
      expect(min(s.time), s.name.en).toBeGreaterThanOrEqual(min(prev.time) + prev.stay_min + s.transit_from_prev!.minutes);
    });
    const [first, last] = [night.stops![0], night.stops!.at(-1)!];
    expect(min(last.time) - min(first.time)).toBe(night.durationHours! * 60);
    expect(hasReliableEditorialTiming(night.id, night.stops!, night.durationHours, night.durationDays)).toBe(true);
  });
  it('세빛섬 카페(21:00 닫음)에 두 시간 넘게 앞서 닿는다', () => {
    expect(min(at('Banpo').time)).toBeLessThanOrEqual(min('19:00'));
  });
  it('3월 중순~10월 저녁 분수 19:30 공연(20분) 동안 반포에 있다', () => {
    expect(min(at('Banpo').time)).toBeLessThanOrEqual(min('19:30'));
    expect(min(at('Banpo').time) + at('Banpo').stay_min).toBeGreaterThanOrEqual(min('19:50'));
  });
  it('저녁은 식당의 마지막 주문(21:00) 40분 전에는 시작하고, 문 닫기(22:00) 전에 끝난다', () => {
    expect(min(at('Korean BBQ').time)).toBeLessThanOrEqual(min('20:20'));
    expect(min(at('Korean BBQ').time) + at('Korean BBQ').stay_min).toBeLessThanOrEqual(min('22:00'));
  });
  it('주차장을 닫은 팔각정과 뺀 광장시장이 어디에도 남지 않고, 돼지고기를 안 먹는 손님의 길을 네 언어로 알린다', () => {
    expect(JSON.stringify([night.summary, night.description, night.highlights, night.stops])).not.toMatch(/팔각정|북악|Palgakjeong|Bukak|八角|北岳|광장시장|Gwangjang|広蔵|广藏/);
    const other = { ko: /할랄·채식/, en: /halal or vegetarian/, ja: /ハラール/, zh: /清真、素食/ };
    for (const lang of LANGS) expect(at('Korean BBQ').tip![lang]).toMatch(other[lang]);
  });
  it('저녁 자리에 "무료"라고 붙지 않는다 — 식사비 별도', () => {
    expect(at('Korean BBQ').name.en).toMatch(/dinner/i); // 이름에 Dinner 가 있어야 화면(TourStopList mealStop)이 식사 자리로 본다
    expect(readFileSync('src/components/tours/TourStopList.tsx', 'utf8')).toContain('/lunch|dinner|');
  });
  it('해방촌은 빠졌고, 밥값은 손님이 낸다고 네 언어 모두 밝힌다', () => {
    const all = JSON.stringify([night.summary, night.description, night.highlights, night.stops]);
    expect(all).not.toMatch(/해방촌|Haebangchon|解放村/);
    const own = { ko: '밥값은 각자', en: 'pay for your own food', ja: '食事代は各自', zh: '餐费自付' };
    for (const lang of LANGS) expect(night.description[lang]).toContain(own[lang]);
  });
});

describe('같이 타기 — 최소 3명', () => {
  it('투어 자료와 아침 요약의 숫자가 같다', () => {
    expect([night.minPax, night.maxPax]).toEqual([3, 7]);
    expect(SHARED_TOUR).toEqual({ code: 'tour_seoul_night', min: night.minPax, max: night.maxPax });
    expect(TOURS.filter(isSharedTour).map((t) => t.id)).toEqual(['tour-seoul-night']);
  });
  it('안내 네 줄과 표지가 네 언어 모두 있고, 이틀 전·날짜 변경·전액 환불을 말한다', () => {
    const notes = sharedTourNotes(3);
    expect(notes).toHaveLength(4);
    for (const text of [...notes, sharedTourBadge(3)]) for (const lang of LANGS) expect(text[lang].length).toBeGreaterThan(5);
    const need = { ko: ['이틀 전', '날짜', '전액 환불'], en: ['two days before', 'new date', 'full refund'], ja: ['2日前', '日程', '全額返金'], zh: ['前两天', '改期', '全额退款'] };
    for (const lang of LANGS) for (const word of need[lang]) expect(notes[1][lang]).toContain(word);
  });
  it('나이트투어 글 어디에도 전용 차량이라고 하지 않는다', () => {
    expect(JSON.stringify([night.summary, night.description, night.highlights, night.stops])).not.toMatch(/전용|Private|private|専用|专属|专车/);
  });
});

describe('예약 마감 — 집합 18:00 의 8시간 전(그날 오전 10시)', () => {
  it('화면 시각 = 메일·바우처 집합 시각', () => expect(MEETING_POINT_UI_TIME).toBe(MEETING_POINT_TIME));
  it('화면과 서버가 같은 때에 닫는다', () => {
    const cases: [string, boolean][] = [['2027-01-10T01:30:00+09:00', false], ['2027-01-10T09:59:00+09:00', false], ['2027-01-10T10:01:00+09:00', true]];
    for (const [now, closed] of cases) {
      expect(isPastCutoff('tour_seoul_night', '2027-01-10', MEETING_POINT_UI_TIME, MEETING_POINT_UI_TIME, new Date(now)), now).toBe(closed);
      expect(serverIsPastCutoff('2027-01-10', MEETING_POINT_UI_TIME, 'tour_seoul_night', 1, new Date(now)), now).toBe(closed);
    }
  });
  it('예약 창이 서버에 보내는 시각도 달력 마감과 같은 값이다', () => {
    const dialog = readFileSync('src/components/tours/TourBookingDialog.tsx', 'utf8');
    expect(dialog).toContain('isMeetingPointProduct(getTourProductType(tour.id)) ? MEETING_POINT_UI_TIME : TOUR_DEFAULT_PICKUP_TIME');
    expect(dialog).toContain('pickupTime={startTime}');
    expect(dialog).toContain('isTourDateClosed(iso, productType, startTime)');
    expect(dialog).not.toContain('pickupTime="09:00"');
  });
});

describe('아침 요약 — 인원이 모자란 날을 태윤 님께만 알린다', () => {
  const days = ['2026-12-23', '2026-12-24', '2026-12-25'];
  const b = (id: string, tourDate: string, paxCount: number, over: any = {}) => ({ id, status: 'CONFIRMED', productType: 'tour_seoul_night', tourDate, paxCount, ...over });
  it('모레 1명 → 오늘 안내하라고 적는다. 여러 예약은 합친다', () => {
    expect(buildSharedTourLines([b('A', days[2], 1)], days)).toEqual(['12/25 야경 투어 <b>1명</b> · 최소 3명에서 2명 모자람 → 오늘 손님께 날짜 변경이나 전액 환불을 안내해 주세요']);
    expect(buildSharedTourLines([b('A', days[2], 1), b('B', days[2], 2, { productType: 'tour-seoul-night' })], days)).toEqual([]);
  });
  it('가까운 날에 모자란 것도 알리고, 7명을 넘으면 알린다', () => {
    const lines = buildSharedTourLines([b('A', days[1], 2), b('B', days[2], 5), b('C', days[2], 4)], days);
    expect(lines).toEqual(['12/24 야경 투어 <b>2명</b> · 최소 3명에서 1명 모자람', '12/25 야경 투어 <b>9명</b> · 한 차 7명을 넘음']);
  });
  it('취소·환불·시험 예약·다른 상품은 세지 않고, 확정 전은 따로 적는다', () => {
    const lines = buildSharedTourLines([
      b('A', days[2], 2), b('B', days[2], 5, { status: 'CANCELED' }), b('C', days[2], 5, { status: 'REFUNDED' }), b('H', days[2], 5, { status: 'REFUND_PENDING' }), b('I', days[2], 5, { status: 'CANCELING' }), b('TEST-D', days[2], 5),
      b('E', days[2], 5, { productType: 'charter_dmz' }), b('F', days[2], 1, { status: 'PENDING' }), b('G', '2026-12-26', 1),
    ], days);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('<b>2명</b> (확정 전 1명 따로) · 최소 3명에서 1명 모자람');
  });
  it('요약 글에 들어가고, 모자란 날이 없으면 줄이 없다', () => {
    const agg: any = {
      window: { todayStartMs: Date.parse('2026-12-22T15:00:00Z') }, revenue: { usd: 0, count: 0 }, trends: { month: { usd: 0, count: 0 } }, byProduct: {},
      aiPlanner: { paidCount: 0 }, newUsers: 0, errors: { total: 0, bySeverity: {}, top: [] }, customer: { newTickets: 0 },
    };
    const ph = { skipped: true, reason: 'not_configured' };
    expect(buildMessage(agg, 1450, ph, null, null, [], undefined, { sharedTourLines: ['줄'] })).toContain('🌙 야경 투어 인원 확인\n  · 줄');
    expect(buildMessage(agg, 1450, ph, null, null, [], undefined, {})).not.toContain('야경 투어');
  });
});
