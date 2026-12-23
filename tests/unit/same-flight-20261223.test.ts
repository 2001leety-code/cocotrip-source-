/**
 * 2026-12-23: 편명을 읽고 견주는 곳은 하나(src/lib/sameFlight.ts). 적는 모양만 다르면 같은 비행기다.
 *   경우마다 덧대다가 같은 지적이 세 번 돌아와, 적을 수 있는 모양을 표로 모아 한꺼번에 견준다.
 */
import { describe, expect, it } from 'vitest';
import { arrivalNeedsCheck, hasFlightNumber, sameFlight } from '../../src/lib/sameFlight';

/** 한 줄 = 같은 비행기를 적은 여러 모양. 줄이 다르면 다른 비행기다. */
const SAME: string[][] = [
  ['KE085', 'KE85', 'KE 085', 'KE 85', 'KE-085', 'KE-85', 'ke085', 'ke 85', ' KE0085 ', 'KE–085', 'KE.085', 'ＫＥ０８５', 'ＫＥ　８５', 'ｋｅ-085'],
  ['KE850', 'KE 850', 'KE0850'],
  ['KE086', 'KE86'],
  ['KE085A', 'KE85A', 'KE 085a', 'ke-85A'],
  ['KE085B', 'KE 85B'],
  ['OZ085', 'OZ85'],
  ['KAL085', 'KAL 85', 'kal-0085'],
  ['7C101', '7C0101', '7C 101', '7C 0101', '7c-101', '７Ｃ１０１', '７Ｃ　０１０１'],
  ['7C1101', '7C 1101'],
  ['B612', 'B6012', 'B6 012', 'B6-12'],
  ['B6120', 'B6 120'],
  // 두 편: 나누는 기호·띄어쓰기가 달라도 같다
  ['KE085、OZ521', 'KE85、OZ521', 'KE085, OZ521', 'KE85,OZ521', 'KE085，OZ521', 'ke85/oz 0521', 'KE 85 / OZ 521', 'KE085 & OZ521', 'KE085+OZ521',
    'KE085;OZ521', 'KE085・OZ521', 'KE085 OZ521', 'KE 85 OZ 521', 'KE085 → OZ521', 'KE-085、OZ-0521', 'ＫＥ０８５、ＯＺ５２１', 'KE085\nOZ521'],
  ['7C0101、KE085', '7C101, KE85', '7C 101 / KE 85'],
  ['OZ521, KE085', 'OZ521、KE85'],
  ['KE085, OZ522'],
  // 읽을 수 없는 글자는 적은 그대로 견준다
  ['대한항공 085', '대한항공085', '대한항공-085'],
  ['아시아나 085'],
  ['085'],
];

describe('sameFlight', () => {
  const all = SAME.flatMap((row, i) => row.map((typed) => ({ typed, i })));
  it.each(all)('$typed', ({ typed, i }) => {
    for (const other of all) expect(sameFlight(typed, other.typed), `${typed} / ${other.typed}`).toBe(i === other.i);
  });

  it('비었거나 적다 만 것은 다 적은 편명과 다르고, 둘 다 비었으면 같다', () => {
    for (const typed of ['', undefined, 'KE', 'KE0', '7C', 'KE08']) expect(sameFlight('KE085', typed)).toBe(false);
    expect(sameFlight('', undefined)).toBe(true);
  });
});

describe('hasFlightNumber', () => {
  it.each(SAME.flat())('다 적음: %s', (typed) => expect(hasFlightNumber(typed)).toBe(true));
  // 7C·B6·3U 는 코드에 숫자가 있어도 아직 운항 번호를 안 적은 것이다
  it.each(['', '  ', undefined, 'K', 'KE', 'ke ', 'KE-', 'KAL', '7', '7C', '７Ｃ', '7C ', 'B6', '3U', '대한항공'])('적는 중: %s', (typed) => expect(hasFlightNumber(typed)).toBe(false));
});

describe('arrivalNeedsCheck', () => {
  const check = (flightArrivalFor: string | undefined, flightNumber: string | undefined, flightArrivalTime = '09:15') =>
    arrivalNeedsCheck({ flightArrivalTime, flightArrivalFor, airport: { flightNumber } });
  it('같은 비행기면 어떻게 적어도 묻지 않고, 다른 비행기일 때만 묻는다', () => {
    for (const row of SAME) for (const now of row) expect(check(row[0], now), `${row[0]} / ${now}`).toBe(false);
    expect(check('KE085', 'KE086')).toBe(true);
    expect(check('7C101', '7C102')).toBe(true);
    expect(check('KE085、OZ521', 'KE085')).toBe(true);
  });
  it('시각이 없거나, 시각을 적을 때 편명이 없었거나, 편명을 지웠거나 적는 중이면 묻지 않는다', () => {
    expect(check('KE085', 'KE086', '')).toBe(false);
    for (const none of [undefined, '', 'KE', '7C']) {
      expect(check(none, 'KE086')).toBe(false);
      expect(check('KE085', none)).toBe(false);
    }
    expect(arrivalNeedsCheck({ flightArrivalTime: '09:15', flightArrivalFor: 'KE085' })).toBe(false);
  });
});
