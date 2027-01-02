import { expect, it, vi, afterEach } from 'vitest';
import handler, { flightStatus } from '../../api/flight-status.js';
import { seasonalAdvice } from '../../api/_shared/icn-season.js';

const days = ['ynSun', 'ynMon', 'ynTue', 'ynWed', 'ynThu', 'ynFri', 'ynSat'];
const range = (firstdate: string, lastdate: string, active = '0123456') => ({
  firstdate, lastdate, season: 'W26', flightId: 'KE2198', codeshare: 'Master', masterFlightId: '',
  st: '1405', airportCode: 'KIJ', terminalId: 'P03', tmp1: null, tmp2: null,
  ...Object.fromEntries(days.map((key, i) => [key, active.includes(String(i)) ? 'Y' : 'N'])),
});
const ke = [
  range('20261025', '20261231'), range('20270101', '20270102', '56'), range('20270103', '20270222'),
  range('20270223', '20270228', '20'), range('20270224', '20270227', '3456'), range('20270301', '20270327'),
];
const cx = { ...range('20261025', '20270327'), flightId: 'CX410', airportCode: 'HKG', terminalId: 'P01', st: '1350' };
const jeju = { ...range('20261123', '20270327'), flightId: '7C1202', airportCode: 'NGO', terminalId: 'P02', st: '1415' };
function page(items: object[], extra = {}, resultCode = '00') {
  return { response: { header: { resultCode }, body: { pageNo: 1, numOfRows: 10, totalCount: items.length, items, ...extra } } };
}
const read = (date: string, rows: object[], flight = 'KE2198') => seasonalAdvice(date, flight, async () => page(rows));
it.each(['2026-10-25', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-02-22', '2027-02-23', '2027-02-24', '2027-02-27', '2027-02-28', '2027-03-01', '2027-03-27'])(
  'one W26 service by date and weekday %s', async date => {
    for (const rows of [ke, [...ke].reverse()]) {
      expect(await read(date, rows)).toEqual({ date, flightId: 'KE2198', season: 'W26', time: '14:05' });
    }
  });
it.each([cx, jeju])('does not infer pickup terminal from $terminalId', async row => {
  expect(await read('2027-01-12', [row], row.flightId)).toEqual({ date: '2027-01-12', flightId: row.flightId,
    season: 'W26', time: row === cx ? '13:50' : '14:15' });
});
it.each(['S26', 'W27', '', ' W26'])('rejects season %s across all three flights', async season => {
  for (const row of [cx, jeju, ke[2]]) expect(await read('2027-01-15', [{ ...row, season }], row.flightId)).toBeNull();
});
it.each(['2026-10-24', '2027-03-28', '2027-10-31', '2027-02-29'])('does not guess season %s', async date => {
  const reader = vi.fn();
  expect(await seasonalAdvice(date, 'KE2198', reader)).toBeNull();
  expect(reader).not.toHaveBeenCalled();
});
it.each([{ season: 'S26' }, { flightId: '' }, { flightId: 'KE2198A' }, { masterFlightId: 'KE2198' },
  { codeshare: 'Share' }, { codeshare: undefined }, { st: '2400' }, { st: '14:05' }, { airportCode: '' },
  { firstdate: '20270230' }, { lastdate: '20270328' }, { ynMon: null }, { terminalId: '' },
  { status: 'cancelled' }, { tmp1: 'changed' }])('rejects bad evidence even on another day %#', async change => {
  expect(await read('2027-01-15', [{ ...ke[0], ...change }, ...ke.slice(1)])).toBeNull();
});
it('rejects gaps, same-day duplicates and wrong weekdays', async () => {
  expect(await read('2027-02-24', ke.filter(r => r !== ke[4]))).toBeNull();
  expect(await read('2027-02-24', [...ke, ke[4]])).toBeNull();
  expect(await read('2027-02-24', [ke[3]])).toBeNull();
});
it.each([{ totalCount: 7 }, { totalCount: 5 }, { totalCount: undefined }, { pageNo: 2 }, { numOfRows: 5 },
  { items: null }, { items: [] }])('requires complete page %#', async extra => {
  expect(await seasonalAdvice('2027-01-15', 'KE2198', () => page(ke, extra))).toBeNull();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it('only an injected reader enables advice, with no real request', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-31T12:00:00+09:00'));
  vi.stubEnv('AIRPORT_API_KEY', 'synthetic');
  vi.stubGlobal('fetch', vi.fn());
  const req = { query: { date: '2027-01-07', flightId: 'KE2198', season: 'W26', enabled: 'true' } };
  const res = { status: () => ({ json: (x: unknown) => x }) };
  const reader = vi.fn(async () => page(ke));
  expect(await handler(req, res)).toMatchObject({ reason: 'beyond_window' });
  expect(await flightStatus(req, res, reader)).toEqual({ ok: true, found: false, flight: null,
    reason: 'seasonal_schedule', advice: { date: req.query.date, flightId: 'KE2198', season: 'W26', time: '14:05' } });
  expect(reader).toHaveBeenCalledWith({ flightId: 'KE2198', season: 'W26', type: 'json', pageNo: 1, numOfRows: 10 });
  for (const bad of [() => page(ke, {}, '99'), () => page(Array(11).fill(ke[2])), () => { throw Error(); }]) {
    expect(await flightStatus(req, res, bad)).toMatchObject({ found: false, reason: 'beyond_window' });
  }
  expect(fetch).not.toHaveBeenCalled();
});
