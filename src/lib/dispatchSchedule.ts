import { seoulCitySchedule } from '../../api/_shared/seoul-city-schedule.js';
import { bookingPickupTime } from '../../api/_shared/pickup-time.js';
import { concertVanName } from '@/lib/concertVanAdmin';
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';

export interface ScheduleBooking {
  productType?: string;
  createdAt?: unknown;
  bookedAt?: unknown;
  bookingRef?: string;
  tourTime?: string;
  pickupTime?: string;
  memo?: string;
  tourDuration?: number;
  itineraryData?: unknown;
}

/** 시(소수). estimated = 예약에 시각이 없어 상품으로 어림한 시간대. */
export interface ScheduleRange { start: number; end: number; estimated: boolean }

// 시각이 없을 때 쓰는 [시작, 길이]. 공항 이동은 하루 중 언제든 있어 어림하지 않는다.
const USUAL: [string, number, number][] = [
  ['kpop', 18, 4], ['ai_planner', 9, 12], ['charter_ski', 7, 12], ['charter_yongpyong', 7, 12], ['charter_high1', 7, 12], ['charter_vivaldi', 7, 12],
  // 정해진 코스 — 출발 시각과 길이는 src/data/tours.ts startTime·durationHours 와 같다.
  ['charter_seoraksan', 7.5, 11.5], ['charter_gyeongju_busan', 9, 10], ['charter_winter_snow', 10, 10],
  ['charter_danyang', 7, 12.5], ['charter_nami_chuncheon', 8, 12], ['charter_gyeongju_seoul', 6, 16], ['charter_busan', 9, 10],
  ['charter_seoul_city', 9, DAILY_TOUR_PRICES['seoul-city'].hours], // 자유 전세차
  ['charter', 9, 9], ['combo', 8, 10],
];

/** 예약이 차지하는 시간. 공항 이동인데 시각이 없으면 null (아무 시간에나 그리지 않는다). */
export function bookingRange(booking: ScheduleBooking | null | undefined): ScheduleRange | null {
  if (!booking) return null;
  const productType = booking.productType || '';
  // 공연 전용 밴: 시작은 예약에 적힌 호텔 픽업(왕복) 또는 공연 시작(귀가만)부터, 끝은 화면 끝(공연 뒤 귀가)까지. 겹침 검사가 저녁을 비었다고 보지 않게.
  if (concertVanName(productType)) {
    return { start: Math.min(22, Math.max(6, Number((booking.tourTime || '18').slice(0, 2)) || 18)), end: 23, estimated: false };
  }
  const airport = productType.startsWith('airport');
  const [, usualStart, usualHours] = USUAL.find(([prefix]) => productType.startsWith(prefix)) || ['', 9, 9];
  const hours = airport ? 2 : Number(booking.tourDuration) > 0 ? Number(booking.tourDuration) : seoulCitySchedule(booking, true)?.hours || usualHours;
  const time = bookingPickupTime(booking);
  if (time) {
    const [h, m] = time.split(':').map(Number);
    const start = h + m / 60;
    return { start, end: Math.min(24, start + hours), estimated: false };
  }
  return airport ? null : { start: usualStart, end: Math.min(24, usualStart + hours), estimated: true };
}

/** 겹치는 막대를 서로 다른 줄에 놓는다. 앞에서부터 비어 있는 첫 줄. */
export function assignLanes(ranges: { start: number; end: number }[]): number[] {
  const laneEnds: number[] = [];
  const lanes = new Array<number>(ranges.length).fill(0);
  ranges.map((range, index) => ({ ...range, index })).sort((a, b) => a.start - b.start).forEach(({ start, end, index }) => {
    const free = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    const lane = free === -1 ? laneEnds.length : free;
    laneEnds[lane] = end;
    lanes[index] = lane;
  });
  return lanes;
}

export const clockLabel = (hours: number): string => {
  const minutes = Math.round(hours * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
