// Only the W26 interval evidenced by the supplied ICN arrival schedules.
// Do not extrapolate another season from month, year or a returned row.
const winter = { season: 'W26', first: '20261025', last: '20270327' };
const weekdays = ['ynSun', 'ynMon', 'ynTue', 'ynWed', 'ynThu', 'ynFri', 'ynSat'];
const fields = new Set(['flightId', 'season', 'codeshare', 'masterFlightId', 'airportCode', 'terminalId',
  'firstdate', 'lastdate', 'st', 'airline', 'airlineCode', 'airport', 'tmp1', 'tmp2', ...weekdays]);
const validDay = value => {
  if (typeof value !== 'string' || !/^\d{8}$/.test(value)) return false;
  const iso = value.replace(/^(....)(..)(..)$/, '$1-$2-$3');
  return Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso);
};

// Called only beyond D+6. No transport or credentials. A page must be
// complete before filtering by date: overlapping ranges can alternate days.
export function seasonQuery(date, flightId) {
  const day = date.replaceAll('-', '');
  if (!validDay(day) || day < winter.first || day > winter.last
    || !/^(?:[A-Z][A-Z0-9]|[0-9][A-Z])\d{3,4}$/.test(flightId)) return null;
  return { flightId, season: winter.season, type: 'json', pageNo: 1, numOfRows: 10 };
}

export async function seasonalAdvice(date, flightId, readPage) {
  const query = seasonQuery(date, flightId);
  if (!query) return null;
  const day = date.replaceAll('-', '');
  const { response } = await readPage(query);
  const body = response?.body;
  if (response?.header?.resultCode !== '00' || body?.pageNo !== 1 || body.numOfRows !== 10
    || !Array.isArray(body.items) || body.totalCount !== body.items.length
    || !body.totalCount || body.totalCount > body.numOfRows) return null;
  const weekday = weekdays[new Date(date).getUTCDay()];
  let match;
  for (const row of body.items) {
    if (row?.flightId !== flightId || row.season !== winter.season
      || Object.keys(row).some(key => !fields.has(key)) || row.tmp1 != null || row.tmp2 != null
      || row.codeshare !== 'Master' || row.masterFlightId !== ''
      || typeof row.airportCode !== 'string' || !/^[A-Z]{3}$/.test(row.airportCode)
      || row.airportCode === 'ICN' || row.airportCode !== body.items[0].airportCode
      || !['P01', 'P02', 'P03'].includes(row.terminalId)
      || typeof row.st !== 'string' || !/^([01]\d|2[0-3])[0-5]\d$/.test(row.st)
      || !validDay(row.firstdate) || !validDay(row.lastdate)
      || row.firstdate < winter.first || row.lastdate > winter.last || row.firstdate > row.lastdate
      || weekdays.some(key => !['Y', 'N'].includes(row[key]))
      || !weekdays.some(key => row[key] === 'Y')) return null;
    if (day < row.firstdate || day > row.lastdate || row[weekday] !== 'Y') continue;
    if (match) return null;
    match = row;
  }
  // A scheduled stand/concourse is not a confirmed pickup terminal.
  return match ? { flightId, date, season: winter.season, time: match.st.slice(0, 2) + ':' + match.st.slice(2) } : null;
}
