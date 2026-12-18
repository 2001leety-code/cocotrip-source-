// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sameDayDispatchNotice, useSameDayDispatch } from '../../src/components/charter/useSameDayDispatch';

const MSG = {
  ko: '배차가 확정되는 대로 안내드립니다.',
  en: 'We’ll let you know as soon as your driver is confirmed.',
  ja: '配車が確定次第、お知らせします。',
  zh: '车辆安排确认后，我们会立即通知您。',
};

describe('useSameDayDispatch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // KST 2026-12-16 12:00
    vi.setSystemTime(new Date('2026-12-16T03:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(Object.entries(MSG))('당일 출발이면 %s 문구', (lang, text) => {
    const { result } = renderHook(() => useSameDayDispatch('2026-12-16', lang));
    expect(result.current).toBe(text);
  });

  it('다른 날·빈 날짜면 빈 문자열', () => {
    for (const d of ['2026-12-19', '2026-12-15', '', undefined, null]) {
      const { result } = renderHook(() => useSameDayDispatch(d, 'ko'));
      expect(result.current).toBe('');
    }
  });

  it('내일·모레 출발도 같은 안내, 3일 뒤는 빈 문자열', () => {
    for (const [d, want] of [['2026-12-17', MSG.ko], ['2026-12-18', MSG.ko], ['2026-12-19', '']]) {
      expect(renderHook(() => useSameDayDispatch(d, 'ko')).result.current).toBe(want);
    }
    expect(renderHook(() => useSameDayDispatch('2026-12-18', 'zh')).result.current).toBe(MSG.zh);
    expect(renderHook(() => useSameDayDispatch('2026-12-17T10:00:00', 'ja')).result.current).toBe(MSG.ja);
  });

  it('연말·월말·윤년 경계는 달력 날짜로 비교', () => {
    const cases: Array<[string, string, string[], string[]]> = [
      // [KST 정오 기준 UTC 시각, 안내 O, 안내 X]
      ['2026-12-30T03:00:00Z', 'year-end', ['2026-12-30', '2026-12-31', '2027-01-01'], ['2027-01-02', '2026-12-29']],
      ['2027-02-27T03:00:00Z', 'month-end', ['2027-02-27', '2027-02-28', '2027-03-01'], ['2027-03-02', '2027-02-29']],
      ['2028-02-28T03:00:00Z', 'leap', ['2028-02-28', '2028-02-29', '2028-03-01'], ['2028-03-02', '2028-02-27']],
      ['2028-02-27T03:00:00Z', 'leap-2', ['2028-02-27', '2028-02-28', '2028-02-29'], ['2028-03-01']],
    ];
    for (const [now, , yes, no] of cases) {
      vi.setSystemTime(new Date(now));
      for (const d of yes) expect(sameDayDispatchNotice(d, 'ko'), `${now} ${d}`).toBe(MSG.ko);
      for (const d of no) expect(sameDayDispatchNotice(d, 'ko'), `${now} ${d}`).toBe('');
    }
  });

  it('잘못된 날짜 값은 빈 문자열', () => {
    for (const d of ['2026-02-30', '2026-13-01', '2026-12-1', 'abc', '   ', '12/17/2026', '2026-12-', 'null']) {
      expect(sameDayDispatchNotice(d, 'ko'), d).toBe('');
    }
  });

  it('외국 시간대 시각이어도 KST 날짜 기준', () => {
    // 미국 서부 12-16 20:00 (UTC-8) = KST 12-17 13:00
    vi.setSystemTime(new Date('2026-12-16T20:00:00-08:00'));
    expect(sameDayDispatchNotice('2026-12-16', 'en')).toBe('');
    expect(sameDayDispatchNotice('2026-12-17', 'en')).toBe(MSG.en);
    expect(sameDayDispatchNotice('2026-12-19', 'en')).toBe(MSG.en);
    expect(sameDayDispatchNotice('2026-12-20', 'en')).toBe('');
    // 호주 동부 12-17 02:00 (UTC+11) = KST 12-17 00:00
    vi.setSystemTime(new Date('2026-12-17T02:00:00+11:00'));
    expect(sameDayDispatchNotice('2026-12-16', 'en')).toBe('');
    expect(sameDayDispatchNotice('2026-12-19', 'en')).toBe(MSG.en);
    expect(sameDayDispatchNotice('2026-12-20', 'en')).toBe('');
  });

  it('UTC 날짜가 아니라 KST 날짜 기준', () => {
    // UTC 12-16 15:30 = KST 12-17 00:30
    vi.setSystemTime(new Date('2026-12-16T15:30:00Z'));
    expect(renderHook(() => useSameDayDispatch('2026-12-17', 'en')).result.current).toBe(MSG.en);
    expect(renderHook(() => useSameDayDispatch('2026-12-16', 'en')).result.current).toBe('');
    expect(renderHook(() => useSameDayDispatch('2026-12-19', 'en')).result.current).toBe(MSG.en);
    expect(renderHook(() => useSameDayDispatch('2026-12-20', 'en')).result.current).toBe('');
  });

  it('화면을 열어 둔 채 KST 자정을 넘기면 갱신', () => {
    // KST 2026-12-16 23:59:59
    vi.setSystemTime(new Date('2026-12-16T14:59:59Z'));
    const d3 = renderHook(() => useSameDayDispatch('2026-12-19', 'ja'));
    const tomorrow = renderHook(() => useSameDayDispatch('2026-12-17', 'ja'));
    const today = renderHook(() => useSameDayDispatch('2026-12-16', 'ja'));
    expect(d3.result.current).toBe('');
    expect(tomorrow.result.current).toBe(MSG.ja);
    expect(today.result.current).toBe(MSG.ja);

    // D-3 → D-2 로 들어오고, 오늘은 과거가 되어 사라진다
    act(() => { vi.advanceTimersByTime(1000); });
    expect(d3.result.current).toBe(MSG.ja);
    expect(tomorrow.result.current).toBe(MSG.ja);
    expect(today.result.current).toBe('');

    // 다음 자정도 다시 예약됨
    act(() => { vi.advanceTimersByTime(24 * 60 * 60 * 1000); });
    expect(tomorrow.result.current).toBe('');
    expect(d3.result.current).toBe(MSG.ja);
  });

  it('자정 1ms 전에는 아직 D-3, 자정이 되면 D-2', () => {
    vi.setSystemTime(new Date('2026-12-16T14:59:59.999Z'));
    expect(sameDayDispatchNotice('2026-12-19', 'ko')).toBe('');
    expect(sameDayDispatchNotice('2026-12-16', 'ko')).toBe(MSG.ko);
    vi.setSystemTime(new Date('2026-12-16T15:00:00.000Z'));
    expect(sameDayDispatchNotice('2026-12-19', 'ko')).toBe(MSG.ko);
    expect(sameDayDispatchNotice('2026-12-16', 'ko')).toBe('');
  });

  it('출발일 변경 시 다시 계산', () => {
    const { result, rerender } = renderHook(({ d }) => useSameDayDispatch(d, 'zh'), {
      initialProps: { d: '2026-12-20' as string | undefined },
    });
    expect(result.current).toBe('');
    rerender({ d: '2026-12-16' });
    expect(result.current).toBe(MSG.zh);
    rerender({ d: undefined });
    expect(result.current).toBe('');
  });

  it('언마운트 시 자정 타이머 해제', () => {
    const { unmount } = renderHook(() => useSameDayDispatch('2026-12-16', 'ko'));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
