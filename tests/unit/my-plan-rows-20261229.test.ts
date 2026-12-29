import { beforeEach, describe, expect, it, vi } from 'vitest';

const getDocs = vi.fn();
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...path: string[]) => path.join('/'), query: (c: string) => `where:${c}`, where: () => null,
  getDocs: (q: string) => getDocs(q),
}));
const { readMyPlanRows, rowCreatedMs } = await import('../../src/lib/myPlanRows');
const docs = (rows: Record<string, unknown>[]) => rows.map(({ id, ...data }) => ({ id, data: () => data }));

describe('readMyPlanRows', () => {
  beforeEach(() => { getDocs.mockReset(); });

  it('reads only the short list when it has rows', async () => {
    getDocs.mockResolvedValueOnce(docs([{ id: 'a', startDate: '2027-01-08' }]));
    expect(await readMyPlanRows('u')).toEqual([{ id: 'a', startDate: '2027-01-08' }]);
    expect(getDocs.mock.calls).toEqual([['users/u/plans']]);
  });

  it('an old plan that never reached the short list is still found', async () => {
    getDocs.mockResolvedValueOnce(docs([])).mockResolvedValueOnce(docs([
      { id: 'old', createdAt: '2026-05-01T00:00:00Z', input: { startDate: '2027-02-01', language: 'en' }, itinerary: { tour_title: 'Old trip' } }]));
    expect(await readMyPlanRows('u')).toEqual([expect.objectContaining({ id: 'old', startDate: '2027-02-01', tourTitle: 'Old trip', titleChecked: true })]);
  });

  it('stays empty, without an error, once the rules refuse the old way', async () => {
    getDocs.mockResolvedValueOnce(docs([])).mockRejectedValueOnce(new Error('permission-denied'));
    expect(await readMyPlanRows('u')).toEqual([]);
  });

  it('a failed short list is a failure, not "no plans"', async () => {
    getDocs.mockRejectedValueOnce(new Error('offline'));
    await expect(readMyPlanRows('u')).rejects.toThrow('offline');
  });

  it('sorts by any stored form of the created time', () => {
    expect(rowCreatedMs({ id: 'a', createdAt: '2026-05-01T00:00:00Z' })).toBe(Date.UTC(2026, 4, 1));
    expect(rowCreatedMs({ id: 'a', createdAt: { toMillis: () => 5 } })).toBe(5);
    expect(rowCreatedMs({ id: 'a' })).toBe(0);
  });
});
