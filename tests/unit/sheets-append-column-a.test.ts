/**
 * 2026-12-07: the live bookings ledger had every row since 2026-05 written from column Q
 * (the top test row had an empty P cell, so Google's append picked Q:R as "the table").
 * appendBooking now logs SHEETS_APPEND_MISALIGNED when the append does not start at column A.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isAppendAtColumnA } from '../../api/_google-sheets.js';

describe('isAppendAtColumnA', () => {
  it('column A ranges pass', () => {
    expect(isAppendAtColumnA("'시트1'!A9:R9")).toBe(true);
    expect(isAppendAtColumnA('시트1!A2:R2')).toBe(true);
    expect(isAppendAtColumnA("'시트1'!$A$12:$R$12")).toBe(true);
  });
  it('misaligned or unknown ranges fail (the 2026-12-07 ledger shape)', () => {
    expect(isAppendAtColumnA("'시트1'!Q9:AH9")).toBe(false);
    expect(isAppendAtColumnA("'시트1'!AA3:AR3")).toBe(false);
    expect(isAppendAtColumnA(undefined)).toBe(false);
    expect(isAppendAtColumnA('')).toBe(false);
  });
  it('appendBooking checks the append response', () => {
    const src = readFileSync(resolve(process.cwd(), 'api/_google-sheets.js'), 'utf8');
    expect(src).toMatch(/if \(!isAppendAtColumnA\(updatedRange\)\)/);
    expect(src).toContain('SHEETS_APPEND_MISALIGNED');
  });
});
