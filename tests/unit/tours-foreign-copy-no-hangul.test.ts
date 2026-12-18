import { describe, expect, it } from 'vitest';
import * as tours from '@/data/tours';

// 일본어·중국어·영어 투어 화면에 한글 식당 이름이 그대로 나왔다(2026-12-19 운영 웹 검사). 손님은 읽지 못한다.
const HANGUL = /[가-힣]/;

function hangulIn(node: unknown, path: string): string[] {
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string'
      ? ['en', 'ja', 'zh'].includes(key) && HANGUL.test(value) ? [`${path}.${key}: ${value}`] : []
      : hangulIn(value, `${path}.${key}`));
}

describe('tours.ts foreign-language copy', () => {
  it('has no Hangul in any en / ja / zh text', () => {
    expect(tours.TOURS.length).toBeGreaterThan(0);
    expect(hangulIn({ ...tours }, 'tours')).toEqual([]);
  });

  it('the walker does catch Hangul inside nested copy', () => {
    expect(hangulIn({ stops: [{ tip: { ko: '토속촌', ja: '토속촌' } }] }, 't')).toEqual(['t.stops.0.tip.ja: 토속촌']);
  });
});
