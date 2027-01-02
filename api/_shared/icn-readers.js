import { seasonalAdvice, seasonQuery } from './icn-season.js';

const dayMs = 86400000;
const kstDay = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
const time = stamp => stamp.slice(8, 10) + ':' + stamp.slice(10);
const fields = new Set(['flightId', 'codeshare', 'masterflightid', 'typeOfFlight', 'fid', 'airportCode',
  'airport', 'airline', 'scheduleDateTime', 'estimatedDateTime', 'terminalid', 'exitnumber', 'gatenumber',
  'carousel', 'remark', 'fstandposition']);

// 15112968. A posted change is not a measured landing time. Never write
// a pickup terminal or arrival into the booking from this advisory.
export function detailAdvice(page, date, flightId, now) {
  const body = page?.response?.body;
  if (page?.response?.header?.resultCode !== '00' || body?.pageNo !== 1 || body.numOfRows !== 10
    || body.totalCount !== 1 || !Array.isArray(body.items) || body.items.length !== 1) return null;
  const [r] = body.items;
  const stamp = date.replaceAll('-', '');
  const onDay = value => typeof value === 'string' && /^\d{8}([01]\d|2[0-3])[0-5]\d$/.test(value)
    && value.startsWith(stamp);
  if (!/^(?:[A-Z][A-Z0-9]|[0-9][A-Z])\d{3,4}$/.test(flightId)
    || r?.flightId !== flightId || Object.keys(r).some(key => !fields.has(key))
    || r.codeshare !== 'Master' || r.masterflightid !== '' || r.typeOfFlight !== 'I'
    || typeof r.fid !== 'string' || !/^\d{22}$/.test(r.fid)
    || typeof r.airportCode !== 'string' || !/^[A-Z]{3}$/.test(r.airportCode) || r.airportCode === 'ICN'
    || !onDay(r.scheduleDateTime) || !onDay(r.estimatedDateTime)
    || !['P01', 'P02', 'P03'].includes(r.terminalid)
    || !['', null, 'A', 'B', 'C', 'D', 'E', 'F'].includes(r.exitnumber)) return null;
  const scheduled = time(r.scheduleDateTime);
  const changed = time(r.estimatedDateTime);
  const arrived = r.remark === '도착';
  const today = kstDay(now);
  const scheduledAt = Date.parse(date + 'T' + scheduled + ':00+09:00');
  // Either time may precede the other. Reject only when both are still ahead.
  if (arrived && scheduledAt > now && Date.parse(date + 'T' + changed + ':00+09:00') > now) return null;
  if (date < today || Date.parse(date) > Date.parse(today) + 6 * dayMs
    || (arrived ? date !== today : r.remark !== null || scheduled !== changed || scheduledAt <= now)) return null;
  const hallT1 = ['C', 'D', 'E', 'F'].includes(r.exitnumber);
  if (r.terminalid === 'P03' && hallT1) return null;
  const suggestion = r.terminalid === 'P03' ? 'T2' : r.terminalid === 'P01' || hallT1 ? 'T1' : null;
  return { date, flightId, scheduled, changed, arrived, suggestion };
}

// Inject one instance per shared store. No timers, network client or database.
// Recheck the page for each caller, even after a cache hit or a shared read.
export function createArrivalReaders({ detail, season, store = new Map(), now = Date.now }) {
  const pending = new Map();
  async function read(key, ttl, load, validate) {
    const start = now();
    const cached = store.get(key);
    if (cached && start >= cached.at && start < cached.until) {
      const value = await validate(cached.page, start);
      if (!value || now() >= cached.until) return null;
      return { ...value, expiresAt: cached.until };
    }
    store.delete(key);
    const active = pending.get(key);
    if (!active) {
      const until = Math.min(start + ttl, Date.parse(kstDay(start) + 'T00:00:00+09:00') + dayMs);
      pending.set(key, Promise.resolve().then(load).then(page => ({ at: start, until, page })));
    }
    const task = pending.get(key);
    try {
      const entry = await task;
      const value = await validate(entry.page, now());
      if (!value || now() < entry.at || now() >= entry.until) return null;
      if (store.size >= 512) store.delete(store.keys().next().value);
      store.set(key, entry);
      return { ...value, expiresAt: entry.until };
    } finally {
      if (pending.get(key) === task) pending.delete(key);
    }
  }
  return {
    detail: detail && ((date, flightId) => {
      if (!/^(?:[A-Z][A-Z0-9]|[0-9][A-Z])\d{3,4}$/.test(flightId)) return null;
      const query = { searchday: date.replaceAll('-', ''), flight_id: flightId, inqtimechcd: 'S',
        from_time: '0000', to_time: '2400', type: 'json', pageNo: 1, numOfRows: 10 };
      return read('15112968:ICN:S:' + date + ':' + flightId, date === kstDay(now()) ? 60000 : 300000,
        () => detail(query), (page, ms) => detailAdvice(page, date, flightId, ms));
    }),
    season: season && (async (date, flightId) => {
      const query = seasonQuery(date, flightId);
      if (!query) return null;
      const result = await read('15143060:ICN:' + query.season + ':' + flightId, dayMs,
        () => season(query), page => seasonalAdvice(date, flightId, () => page));
      return result;
    }),
  };
}
