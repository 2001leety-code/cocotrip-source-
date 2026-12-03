import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error — ESM .mjs script, no type decls
import { kindOf, scan, ROLE } from '../../scripts/scrub-zone-course-verified-by.mjs';

// 2026-12-03: 게시된 zone_courses 는 누구나 읽는다 → verified_by 는 역할 이름('operator'), 이메일 금지.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const jsonFiles = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? jsonFiles(p) : p.endsWith('.json') ? [p] : [];
});
const EMAIL_VERIFIED_BY = /"verified_by"\s*:\s*"[^"]*@/;

describe('코스 verified_by 에 이메일 없음', () => {
  it('저장소 코스 JSON·템플릿·로컬 시험 자료', () => {
    const files = [...jsonFiles(join(ROOT, 'src/data/zone_courses')), join(ROOT, 'scripts/plan-local/fixtures/sample-blocks.json')];
    expect(files.length).toBeGreaterThan(60);
    const bad = files.filter((f) => EMAIL_VERIFIED_BY.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  it('kindOf: 이메일·빈 값·역할 이름', () => {
    expect(kindOf('someone@example.test')).toBe('email');
    expect(kindOf('')).toBe('none');
    expect(kindOf(undefined)).toBe('none');
    expect(kindOf(ROLE)).toBe('operator');
    expect(kindOf('Real Name')).toBe('other');
  });

  it('scan: 이메일 문서만 바꿀 대상, 셈에 값은 없음', async () => {
    const docs = [
      { id: 'a', verified_by: 'someone@example.test' },
      { id: 'b', verified_by: 'operator' },
      { id: 'c' },
    ];
    const db = { collection: () => ({ select: () => ({ get: async () => ({
      size: docs.length,
      docs: docs.map(({ id, ...data }) => ({ id, ref: { id }, data: () => data })),
    }) }) }) };
    const { counts, targets } = await scan(db, 'zone_courses');
    expect(counts).toEqual({ total: 3, email: 1, none: 1, operator: 1, other: 0 });
    expect(targets.map((r: { id: string }) => r.id)).toEqual(['a']);
    expect(JSON.stringify(counts)).not.toContain('example.test');
  });
});
