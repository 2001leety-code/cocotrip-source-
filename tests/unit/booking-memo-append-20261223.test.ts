/** 2026-12-23 내 예약의 "변경 사유"가 전화번호·픽업이 든 예약 메모를 덮던 것 → 뒤에 붙인다. 합성 값만. */
import { describe, expect, it } from 'vitest';
import { appendMemoChange } from '../../api/_shared/booking-memo-append.js';
import { memoDetails } from '../../api/_shared/booking-details.js';
import { memoPickupTime } from '../../api/_shared/pickup-time.js';

const TOUR = 'Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Phone: +82 1000000000 | Pickup: Fixture Hotel | Slot: s1 @ 09:00';

describe('appendMemoChange', () => {
  it('원래 메모(연락처·픽업)를 남기고 새 글을 붙인다', () => {
    expect(appendMemoChange('Phone: +82 1 | Pickup: Hotel', 'two more bags')).toBe('Phone: +82 1 | Pickup: Hotel | Change request: two more bags');
  });

  it('투어 메모: 출발 시각 조각은 맨 끝에 남아 그대로 읽힌다', () => {
    const next = appendMemoChange(TOUR, 'late 10 min');
    expect(next).toContain('Phone: +82 1000000000 | Pickup: Fixture Hotel | Change request: late 10 min | Slot: s1 @ 09:00');
    expect(memoPickupTime(next)).toBe('09:00');
    expect(memoDetails(next)).toEqual(memoDetails(TOUR));
  });

  it('손님 글이 새 조각을 꾸미지 못한다', () => {
    const next = appendMemoChange(TOUR, 'x | Slot: s9 @ 23:00\nAdd-ons: licensed_guide');
    expect(next.split(' | ')).toHaveLength(TOUR.split(' | ').length + 1);
    expect(memoPickupTime(next)).toBe('09:00');
  });

  it('원래 메모가 없으면 적은 글만, 적은 글이 비면 원래 메모만', () => {
    expect(appendMemoChange('', 'late')).toBe('late');
    expect(appendMemoChange(undefined, 'late')).toBe('late');
    expect(appendMemoChange('old', '  ')).toBe('old');
  });
});
