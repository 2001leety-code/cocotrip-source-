// 운행 시간은 예약 판정(api/_shared/booking-state.js)과 같은 함수로 읽는다. 시간표에서는 안 끝난 운행이 운영센터에서는 끝나 있지 않게.
export { bookingRange } from '../../api/_shared/booking-state.js';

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
