import { describe, expect, it } from 'vitest';
import { bookingDisplayTime } from '../../src/lib/bookingDisplayTime';

describe('bookingDisplayTime', () => {
  it('표시 시각이 있으면 예전 tourTime 대신 표시 시각 + KST', () => {
    expect(bookingDisplayTime('00:05', '21:35')).toBe('00:05 KST');
  });

  it('자정 시각도 변환 없이 그대로', () => {
    expect(bookingDisplayTime('00:00', '23:30')).toBe('00:00 KST');
  });

  it('명시적 빈 문자열이면 예전 시각을 살리지 않는다', () => {
    expect(bookingDisplayTime('', '21:35')).toBe('');
  });

  it('과거 응답(표시 시각 없음)이면 예전 tourTime 을 KST 없이', () => {
    expect(bookingDisplayTime(undefined, '21:35')).toBe('21:35');
  });

  it('회원 응답에 시각이 없으면 빈 문자열', () => {
    expect(bookingDisplayTime(undefined)).toBe('');
    expect(bookingDisplayTime()).toBe('');
  });

  it('날짜 join 시 시각이 없으면 날짜만 남는다', () => {
    expect(['2026-12-20', bookingDisplayTime(undefined)].filter(Boolean).join(' ')).toBe('2026-12-20');
    expect(['2026-12-20', bookingDisplayTime('00:05')].filter(Boolean).join(' ')).toBe('2026-12-20 00:05 KST');
  });
});
