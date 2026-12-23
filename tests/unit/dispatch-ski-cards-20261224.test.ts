import { describe, expect, it } from 'vitest';
import { bookingRange } from '@/lib/dispatchSchedule';

describe('배차 시간표: 나눈 스키 카드도 옛 스키 카드와 같은 시간을 잡는다', () => {
  it.each(['charter_ski', 'charter_yongpyong', 'charter_high1', 'charter_vivaldi'])('%s', (productType) => {
    expect(bookingRange({ productType })).toEqual({ start: 7, end: 19, estimated: true });
  });
});
