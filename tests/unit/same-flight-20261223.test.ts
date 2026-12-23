/** 2026-12-23: 편명을 적는 모양만 다르면 같은 비행기 — 도착 시각을 지우지 않는다. 다른 비행기는 다르다. */
import { describe, expect, it } from 'vitest';
import { sameFlight } from '../../src/lib/sameFlight';

describe('sameFlight', () => {
  const SHAPES = ['KE085', 'KE85', 'KE 085', 'KE 85', 'KE-085', 'KE-85', 'ke085', 'ke 85', ' KE0085 ', 'KE–085', 'ＫＥ０８５'];
  it('띄어쓰기·하이픈·앞자리 0·대소문자·전각: 어느 둘을 견줘도 같다', () => {
    for (const a of SHAPES) for (const b of SHAPES) expect(sameFlight(a, b), `${a} / ${b}`).toBe(true);
  });

  it.each([
    ['KE085', 'KE086'], ['KE085', 'KE850'], ['KE085', 'OZ085'], ['KE085', 'KE085A'], ['KE085', ''], ['KE085', 'KE0'],
    ['7C101', '7C1101'], ['B6012', 'B6120'], ['KE085, OZ521', 'KE085'], ['KE085', undefined],
  ])('%s 와 %s 는 다르다', (a, b) => expect(sameFlight(a, b)).toBe(false));

  it.each([
    ['7C 0101', '7C101'], ['B6 012', 'B612'], ['KAL085', 'KAL 85'], ['KE085, OZ521', 'ke85/oz 0521'], ['', undefined], ['KE085a', 'KE85A'],
  ])('%s 와 %s 는 같다', (a, b) => expect(sameFlight(a, b)).toBe(true));
});
