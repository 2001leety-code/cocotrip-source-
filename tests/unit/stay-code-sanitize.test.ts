/**
 * 숙소 소개 코드(?stay=) 값 규칙 — 서버(api/_shared/stay-code.js)와 화면(src/lib/stayCode.ts)에 같은 표.
 * 규칙: 앞뒤 공백 제거 + 소문자 → ^[a-z][a-z0-9-]{2,31}$ (3~32자, 영문 소문자로 시작) + 숫자 합계 6개까지.
 * 어기면 null. 어떤 값에도 오류를 던지지 않는다(결제 길을 막으면 안 됨).
 */
import { describe, expect, it } from 'vitest';
import { sanitizeStayCode as serverSanitize } from '../../api/_shared/stay-code.js';
import { sanitizeStayCode as clientSanitize } from '../../src/lib/stayCode';

const ACCEPT: Array<[unknown, string]> = [
  ['gh-test-01', 'gh-test-01'],
  ['GH-Test-01', 'gh-test-01'],
  ['  gh-test-01 ', 'gh-test-01'],
  ['abc', 'abc'],
  ['a'.repeat(32), 'a'.repeat(32)],
  ['h123456', 'h123456'], // 숫자 6개 = 허용 끝
];

const REJECT: unknown[] = [
  '', '   ', 'ab', 'a'.repeat(33),
  '1gh-test', '-gh-test',
  'a@b', 'gh@test.com',
  '+821012345678', '01012345678', '010-1234-5678',
  'http://x', 'https://cocotripkr.com',
  'gh 01', 'gh_01', 'gh.01', 'gh/01', 'gh%2001',
  'a-010-1234-5678', // 숫자 11개
  'h1234567', // 숫자 7개
  null, undefined, 123, 12.5, true, NaN,
  ['gh-test-01'], { code: 'gh-test-01' }, () => 'gh-test-01', Symbol('gh'),
];

describe.each([
  ['server', serverSanitize as (v: unknown) => string | null],
  ['client', clientSanitize as (v: unknown) => string | null],
])('sanitizeStayCode (%s)', (_side, sanitize) => {
  it.each(ACCEPT)('accepts %j', (raw, expected) => {
    expect(sanitize(raw)).toBe(expected);
  });

  it.each(REJECT.map((v) => [v]))('rejects %s without throwing', (raw) => {
    expect(() => sanitize(raw)).not.toThrow();
    expect(sanitize(raw)).toBeNull();
  });
});

it('server and client give the same answer for every table value', () => {
  for (const raw of [...ACCEPT.map(([v]) => v), ...REJECT]) {
    expect(clientSanitize(raw as string)).toBe(serverSanitize(raw));
  }
});
