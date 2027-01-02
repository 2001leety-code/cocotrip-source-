import { afterEach, expect, it, vi } from 'vitest';
import { createArrivalReaders, detailAdvice } from '../../api/_shared/icn-readers.js';
import { flightStatus } from '../../api/flight-status.js';

const date = '2026-12-31';
const now = Date.parse(date + 'T16:00:00+09:00');
const base = { codeshare: 'Master', masterflightid: '', typeOfFlight: 'I', remark: '도착' };
const ke = { ...base, flightId: 'KE2198', scheduleDateTime: '202612311405', estimatedDateTime: '202612311354',
  airportCode: 'KIJ', terminalid: 'P03', exitnumber: 'A', fid: '2026122500000008066399', gatenumber: '219' };
const jeju = { ...base, flightId: '7C1202', scheduleDateTime: '202612311415', estimatedDateTime: '202612311357',
  airportCode: 'NGO', terminalid: 'P02', exitnumber: 'D', fid: '2026122500000008065569', gatenumber: '124' };
const cx = { ...base, flightId: 'CX410', scheduleDateTime: '202612311350', estimatedDateTime: '202612311402',
  airportCode: 'HKG', terminalid: 'P01', exitnumber: 'E', fid: '2026122500000008066484', gatenumber: '40' };
const future = { ...cx, scheduleDateTime: '202701021350', estimatedDateTime: '202701021350', exitnumber: '',
  gatenumber: null, carousel: '', fstandposition: '', remark: null, fid: '2026122700000008070876' };
const page = (...items: object[]) => ({ response: { header: { resultCode: '00' },
  body: { items, pageNo: 1, totalCount: items.length, numOfRows: 10 } } });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it.each([[ke, 'T2', '14:05', '13:54'], [jeju, 'T1', '14:15', '13:57'], [cx, 'T1', '13:50', '14:02']] as const)(
  'reports arrival separately from changed time %#', (r, suggestion, scheduled, changed) => {
    expect(detailAdvice(page(r), date, r.flightId, now)).toEqual({
      date, flightId: r.flightId, scheduled, changed, arrived: true, suggestion,
    });
  });
it.each(['', null, 'A', 'B', 'C', 'D', 'E', 'F'])('P02 and hall %s', exitnumber => {
  expect(detailAdvice(page({ ...jeju, exitnumber }), date, jeju.flightId, now)?.suggestion)
    .toBe(exitnumber && 'CDEF'.includes(exitnumber) ? 'T1' : null);
});
it.each([{ terminalid: 'P03' }, { terminalId: 'P01' }, { masterFlightId: '' }, { fid: '' },
  { flightId: '7C1202A' }, { codeshare: 'Share' }, { masterflightid: 'KE2198' }, { typeOfFlight: 'D' },
  { remark: '취소' }, { remark: '지연' }, { remark: null }, { remark: undefined }, { terminalid: '' },
  { scheduleDateTime: '202612301415' }, { estimatedDateTime: '202701010035' }, { estimatedDateTime: '1357' },
  { estimatedDateTime: '202612312400' }, { airportCode: '' }, { exitnumber: 'G' }, { flightId: undefined },
])('rejects incomplete or conflicting detail %#', change => {
  expect(detailAdvice(page({ ...jeju, ...change }), date, jeju.flightId, now)).toBeNull();
});
it('rejects past schedules, incomplete pages, duplicates and date mismatches', () => {
  const partial = page(cx);
  partial.response.body.totalCount = 2;
  for (const data of [partial, page(), page(cx, cx), page({ ...cx, remark: null, estimatedDateTime: cx.scheduleDateTime })]) {
    expect(detailAdvice(data, date, cx.flightId, now)).toBeNull();
  }
  expect(detailAdvice(page(cx), '2027-01-01', cx.flightId, now)).toBeNull();
});
it('accepts future null gate and null remark without manufacturing a gate', () => {
  expect(detailAdvice(page(future), '2027-01-02', cx.flightId, now)).toEqual({
    flightId: cx.flightId, date: '2027-01-02', arrived: false, scheduled: '13:50', changed: '13:50', suggestion: 'T1',
  });
});
it('coalesces today, rechecks expiry and never falls back to stale or live data', async () => {
  let ms = now;
  vi.spyOn(Date, 'now').mockImplementation(() => ms);
  vi.stubGlobal('fetch', vi.fn());
  const detail = vi.fn().mockResolvedValueOnce(page(jeju)).mockRejectedValueOnce(Error()).mockResolvedValue(page(jeju, jeju));
  const readers = createArrivalReaders({ detail, season: undefined });
  const call = () => flightStatus({ query: { date, flightId: jeju.flightId } },
    { status: () => ({ json: (x: unknown) => x }) }, null, readers);
  const results = await Promise.all([call(), call()]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({ found: false, flight: null, reason: 'detail_advice',
    advice: { suggestion: 'T1', expiresAt: now + 60000 } });
  expect(detail).toHaveBeenCalledWith({ searchday: '20261231', flight_id: '7C1202', inqtimechcd: 'S',
    from_time: '0000', to_time: '2400', type: 'json', pageNo: 1, numOfRows: 10 });
  ms += 59999;
  await call();
  expect(detail).toHaveBeenCalledTimes(1);
  ms++;
  for (let i = 0; i < 2; i++) expect(await call()).toMatchObject({ found: false, reason: 'ambiguous_arrival' });
  expect(detail).toHaveBeenCalledTimes(3);
  expect(fetch).not.toHaveBeenCalled();
});
it('shares future pages for five minutes across readers but never across KST midnight', async () => {
  let ms = now;
  const detail = vi.fn(async () => page(future));
  const store = new Map();
  const call = () => createArrivalReaders({ detail, season: undefined, now: () => ms, store }).detail('2027-01-02', 'CX410');
  await call(); ms += 299999; await call();
  expect(detail).toHaveBeenCalledTimes(1);
  ms++; await call();
  expect(detail).toHaveBeenCalledTimes(2);
  ms = Date.parse('2027-01-01T23:59:59+09:00');
  expect((await call()).expiresAt).toBe(ms + 1000);
  ms += 1000;
  expect((await call()).expiresAt).toBe(ms + 60000);
  expect(detail).toHaveBeenCalledTimes(4);
});
it('reuses seasonal rows across dates but applies weekday and date checks again', async () => {
  let ms = now;
  const row = { flightId: '7C1202', season: 'W26', codeshare: 'Master', masterFlightId: '', st: '1415',
    terminalId: 'P02', airportCode: 'NGO', firstdate: '20261123', lastdate: '20270327',
    ynSun: 'N', ynMon: 'Y', ynTue: 'Y', ynWed: 'Y', ynThu: 'Y', ynFri: 'Y', ynSat: 'Y' };
  const season = vi.fn(async () => page(row));
  const readers = createArrivalReaders({ season, detail: undefined, now: () => ms });
  expect(await readers.season('2027-01-15', row.flightId)).toMatchObject({ time: '14:15' });
  expect(await readers.season('2027-01-17', row.flightId)).toBeNull();
  expect(season).toHaveBeenCalledTimes(1);
  ms += 86400000;
  await readers.season('2027-01-16', row.flightId);
  expect(season).toHaveBeenCalledTimes(2);
});

it('returns manual without caching an arrived report before both KST times', async () => {
  const ms = Date.parse(date + 'T19:00:00+09:00');
  vi.spyOn(Date, 'now').mockReturnValue(ms);
  const store = new Map();
  const detail = async () => page({ ...cx, scheduleDateTime: '202612312350', estimatedDateTime: '202612312355' });
  const readers = createArrivalReaders({ detail, season: undefined, store, now: () => ms });
  const result = await flightStatus({ query: { date, flightId: cx.flightId } },
    { status: () => ({ json: (x: unknown) => x }) }, null, readers);
  expect(result).toEqual({ ok: true, found: false, flight: null, reason: 'ambiguous_arrival' });
  expect(store.size).toBe(0);
});
it.each([
  ['2026-12-31T00:00:00+09:00', false],
  ['2026-12-31T13:53:59+09:00', false],
  ['2026-12-31T13:54:00+09:00', true],
  ['2026-12-31T13:55:00+09:00', true],
  ['2026-12-31T23:59:59+09:00', true],
  ['2027-01-01T00:00:00+09:00', false],
])('checks reported arrival against KST at %s without treating the estimate as touchdown', (at, allowed) => {
  const result = detailAdvice(page(ke), date, ke.flightId, Date.parse(at));
  if (allowed) expect(result).toMatchObject({ arrived: true, scheduled: '14:05', changed: '13:54' });
  else expect(result).toBeNull();
});
