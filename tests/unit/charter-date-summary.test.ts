import { describe, expect, it } from 'vitest';
import { charterEndDateSuffix } from '../../src/components/charter/charterDateSummary';
import type { ServiceMode } from '../../src/components/charter/types';

const s = (startDate?: string, endDate?: string, service: ServiceMode = 'multi_day') =>
  charterEndDateSuffix({ service, startDate, endDate });

describe('charterEndDateSuffix', () => {
  it('다일 정상', () => {
    expect(s('2099-06-19', '2099-06-21')).toBe(' – 2099-06-21');
    expect(`2099-06-19 10:00${s('2099-06-19', '2099-06-21')}`).toBe('2099-06-19 10:00 – 2099-06-21');
  });
  it('연도 넘김', () => expect(s('2099-12-31', '2100-01-02')).toBe(' – 2100-01-02'));
  it('역순', () => expect(s('2099-06-21', '2099-06-19')).toBe(''));
  it('같은 날', () => expect(s('2099-06-19', '2099-06-19')).toBe(''));
  it('시작 또는 종료 없음', () => {
    expect(s(undefined, '2099-06-21')).toBe('');
    expect(s('2099-06-19', undefined)).toBe('');
    expect(s('', '')).toBe('');
  });
  it('다른 서비스 남은 초안', () => {
    expect(s('2099-06-19', '2099-06-21', 'airport_transfer')).toBe('');
    expect(s('2099-06-19', '2099-06-21', 'day_tour')).toBe('');
  });
});
