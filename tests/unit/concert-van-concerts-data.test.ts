/** The concert list the van is sold from (src/data/kpopConcerts.json): every row must be bookable as it stands. */
import { describe, expect, it } from 'vitest';
import rawConcerts from '../../src/data/kpopConcerts.json';
import { SPEC } from './helpers/concert-van-fixture';

type Row = { id: string; artist: string; tourName: string; venueKey: string; venue: string; venueKo: string; dates: string[]; startTimes: Record<string, string>; sourceUrl: string };
const rows = rawConcerts as unknown as Row[];
const venues = () => SPEC.concert_van.venues;

describe('kpopConcerts.json for the concert van', () => {
  it.each(rows.map((r) => [r.id, r] as const))('%s: a start time for every date and for no other, a known venue, a source', (_id, row) => {
    expect(Object.keys(row.startTimes || {}).sort()).toEqual([...row.dates].sort());
    for (const [date, time] of Object.entries(row.startTimes || {})) {
      expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), 'a real calendar day').toBe(date);
      expect(time).toMatch(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
    }
    const venue = venues()[row.venueKey];
    expect(venue, `venueKey ${row.venueKey}`).toBeTruthy();
    expect([row.venue, row.venueKo]).toEqual([venue.name_en, venue.name_ko]);
    expect(row.artist && row.tourName).toBeTruthy();
    expect(row.sourceUrl).toMatch(/^https:\/\//);
  });

  it('holds no price: the price table is the only place', () => {
    expect(JSON.stringify(rows)).not.toMatch(/price|₩|KRW|USD/i);
  });

  it('every venue in the table belongs to a zone with two prices', () => {
    for (const [key, venue] of Object.entries(venues())) {
      const zone = SPEC.concert_van.zones[venue.zone];
      expect(zone, key).toBeTruthy();
      expect(zone.price_return).toBeGreaterThan(0);
      expect(zone.price_roundtrip).toBeGreaterThan(zone.price_return);
    }
  });

  it('zones as the owner listed them', () => {
    const byZone: Record<string, string[]> = {};
    for (const venue of Object.values(venues())) (byZone[venue.zone] ||= []).push(venue.name_en);
    expect(byZone).toEqual({
      seoul: ['KSPO DOME', 'Gocheok Sky Dome', 'Ticketlink Live Arena', 'Korea University Hwajeong Tiger Dome', 'KBS Arena'],
      goyang: ['KINTEX', 'Goyang Stadium'],
      incheon_city: ['Namdong Gymnasium', 'Munhak Stadium'],
      inspire: ['NAVER ARENA at INSPIRE'],
    });
  });

  it('the start times the owner asked for by name', () => {
    const times = (id: string) => rows.find((r) => r.id === id)?.startTimes;
    expect(times('kenshi-yonezu-inspire-jan')).toEqual({ '2027-01-14': '19:30', '2027-01-16': '19:00', '2027-01-17': '19:00' });
    expect(times('akmu-kintex-jan')).toEqual({ '2027-01-02': '17:00', '2027-01-03': '16:00' });
    expect(times('yoasobi-goyang-apr')).toEqual({ '2027-04-17': '19:30' });
    expect(times('bruno-mars-goyang-may')).toEqual(Object.fromEntries(['21', '22', '25', '26', '29', '30'].map((d) => [`2027-05-${d}`, '19:45'])));
    expect(rows.map((r) => r.artist).join(' ')).not.toMatch(/maroon|nouer|rescene|kessoku|asian kung|ONEW|BABYMONSTER|BOYNEXTDOOR/i);
  });
});
