/**
 * The books rate floor (sales, settlement, briefing) is written in one file only (2026-12-26).
 * It was typed in six files, so changing the rule in one left the other screens on the old rate.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyRatePolicy } from '../../api/_exchange-rate.js';
import { BOOKS_RATE_FLOOR } from '../../src/lib/booksRate.js';
import { DEFAULT_KRW_PER_USD } from '../../src/lib/profitSettlement';

const root = resolve(__dirname, '../..');
const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
  const path = `${dir}/${name}`;
  if (statSync(join(root, path)).isDirectory()) return files(path);
  return /\.(?:m?js|tsx?)$/.test(name) ? [path] : [];
});
const code = (path: string) => readFileSync(join(root, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

describe('books rate floor', () => {
  it('server policy and screen fallback are the same number', () => {
    expect(BOOKS_RATE_FLOOR).toBe(1450);
    expect(applyRatePolicy(1339)).toBe(BOOKS_RATE_FLOOR);
    expect(applyRatePolicy(NaN)).toBe(BOOKS_RATE_FLOOR);
    expect(DEFAULT_KRW_PER_USD).toBe(BOOKS_RATE_FLOOR);
  });

  it('no other file types the number as a rate', () => {
    const typed = new RegExp(`(?:rate|krw|usd)\\w*\\s*(?:=|\\|\\||:)\\s*${BOOKS_RATE_FLOOR}\\b`, 'i');
    expect('const FALLBACK_RATE = 1450;').toMatch(typed); // what the six files looked like
    expect('data?.exchangeRate || 1450').toMatch(typed);
    const found = [...files('api'), ...files('src'), 'scripts/jarvis-report.mjs'].filter((path) => path !== 'src/lib/booksRate.js' && typed.test(code(path)));
    expect(found).toEqual([]);
  });
});
