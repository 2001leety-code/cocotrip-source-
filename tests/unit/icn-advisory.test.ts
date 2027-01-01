import { afterEach, expect, it, vi } from 'vitest';
import handler from '../../api/flight-status.js';
import { snapshotPickup } from '../../src/lib/confirmedPickup';
import { charterGuestMemo } from '../../src/components/charter/charterGuestMemo';
import * as lookup from '../../src/components/charter/flightLookup';
import type { WizardState } from '../../src/components/charter/types';

const normal = { flightId: 'ZZ082', scheduleDateTime: '209906152350', terminalId: 'P01' };
const late = { ...normal, scheduleDateTime: '209906142350', estimatedDateTime: '209906150035', terminalId: 'P03' };
const relisted = { ...late, flightId: 'ZZ082A' };
async function check(daily: object[], weekly: object[], date = '2099-06-15', flightId = 'ZZ82') {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2099-06-15T00:00:00+09:00'));
  vi.stubEnv('AIRPORT_API_KEY', 'synthetic');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json({ response: { body: {
    items: url.includes('DSOdp') ? weekly : daily,
  } } })));
  return handler({ query: { flightId, date } }, { status: () => ({ json: (x: unknown) => x }) });
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const manual = { found: false, flight: null, reason: 'ambiguous_arrival' };
it.each([
  [[late], [normal]], [[normal], [late]], [[], [normal, late]], [[], [late, normal]],
  [[relisted], [normal]], [[normal], [relisted]], [[], [normal, relisted]], [[normal, relisted], []],
  [[{ ...relisted, scheduleDateTime: '209906150035' }], [normal]],
  [[{ ...normal, scheduleDateTime: '2350', estimatedDateTime: '0035' }], [normal]],
  [[normal], [{ ...normal, terminalId: 'P03' }]],
  [[normal], [{ ...normal, scheduleDateTime: '209906151200' }]],
])('manual for conflicting daily and weekly evidence %#', async (a, b) => {
  expect(await check(a, b)).toMatchObject(manual);
});
it.each([{ terminalId: 'P02' }, { terminalId: 'P03' }, { terminalId: 'T1' }, { terminalId: '', terminalid: 'P01' },
  { terminalid: 'P03' }, { scheduleDateTime: '209906152460' }, { estimatedDateTime: '209906160035' },
  { remark: 'Cancelled' }, { scheduleDateTime: '2350' }])('no automatic selection %#', async fields => {
  expect(await check([{ ...normal, ...fields }], [])).toMatchObject(manual);
});
it('keeps an exact P01 when both sources agree', async () => {
  expect(await check([normal], [normal])).toMatchObject({ found: true, flight: { terminal: 'T1', scheduledTime: '23:50', date: '2099-06-15' } });
});
it('does not infer cancellation or use a different flight', async () => {
  expect(await check([{ ...normal, flightId: 'ZZ083' }], [])).toMatchObject({ found: false, reason: 'not_found', flight: null });
});
it('never chooses a suffix for the original number or vice versa', async () => {
  expect(await check([normal], [relisted], '2099-06-15', 'ZZ82A')).toMatchObject(manual);
});
const state: WizardState = { origin: 'ICN', service: 'airport_transfer', paxCount: 2, options: {},
  startDate: '2099-06-15', pickupTime: '01:30', flightArrivalTime: '00:35', flightArrivalTyped: false,
  airport: { flightNumber: 'ZZ82', arrival: { scheduledTime: '00:35', lookedUp: true }, terminal: 'T1', terminalLookedUp: true } };
it('unknown origin at restore is not a change', () => {
  const restored = { ...state, origin: undefined };
  expect(lookup.applyScope(restored, restored)).toEqual(restored);
});
it.each([{ origin: 'GMP' }, { service: 'transfer' }] as const)('drops scoped automatic data only %#', change => {
  const next = lookup.applyScope(state, { ...state, ...change });
  expect(next.airport?.arrival).toBeUndefined();
  expect(next.airport?.terminal).toBeUndefined();
  expect(next.flightArrivalTime).toBe('');
  expect(next).toMatchObject({ startDate: state.startDate, pickupTime: '01:30', airport: { flightNumber: 'ZZ82' } });
});
it('preserves manual time and ICN choice without exporting T2 to GMP', () => {
  const picked: WizardState = { ...state, flightArrivalTyped: true, airport: { ...state.airport, terminal: 'T2', terminalLookedUp: undefined } };
  const gmp = lookup.applyScope(picked, { ...picked, origin: 'GMP' });
  expect(gmp.airport?.terminal).toBe('T2');
  const out = lookup.forBooking(gmp);
  expect(out.airport?.terminal).toBeUndefined();
  expect(out.flightArrivalTime).toBe('00:35');
  expect(charterGuestMemo(out)).not.toContain('T2');
  expect(lookup.forBooking(picked).airport?.terminal).toBe('T2');
});
it('protects the confirmed ICN snapshot and rejects stale terminal fields for GMP', () => {
  const snap = (origin: string) => snapshotPickup('synthetic', { productType: 'airport_transfer', lang: 'en',
    itineraryData: { wizard: { origin, airport: { terminal: 'T2' } }, airport: { terminal: 'T2' } } });
  const old = snap('ICN');
  expect(snap('GMP')?.place).not.toContain('T2');
  expect(old?.place).toContain('T2');
});

it('a delay crossing from today into tomorrow blocks the ordinary next-day flight', async () => {
  const today = { ...normal, estimatedDateTime: '209906160035', flightId: 'ZZ082A' };
  const tomorrow = { ...normal, scheduleDateTime: '209906162350' };
  expect(await check([today], [tomorrow], '2099-06-16')).toMatchObject(manual);
});
it('no date, invalid date or unsupported airport cannot authorize an autofill', async () => {
  expect(await check([normal], [], '')).toMatchObject(manual);
  expect(await check([normal], [], '2099-02-30')).toMatchObject(manual);
  expect(await check([{ ...normal, arrivalAirportCode: 'GMP' }], [])).toMatchObject(manual);
});
it('keeps the requested future date distinct from a normal earlier flight', async () => {
  const tomorrow = { ...normal, scheduleDateTime: '209906161025' };
  expect(await check([normal], [normal, tomorrow], '2099-06-16')).toMatchObject({
    found: true, flight: { date: '2099-06-16', scheduledTime: '10:25', terminal: 'T1' },
  });
});
it('a GMP draft never persists an ICN terminal or prints a stale automatic time', async () => {
  const { charterDraft } = await import('../../src/components/charter/charterSnapshotContent');
  const gmp: WizardState = { ...state, origin: 'GMP', airport: { ...state.airport, terminal: 'T2', terminalLookedUp: undefined } };
  expect(charterDraft(gmp, 5).state.airport?.terminal).toBeUndefined();
  expect(charterGuestMemo(gmp)).not.toContain('00:35');
  expect(charterGuestMemo({ ...gmp, flightArrivalTyped: true })).toContain('00:35');
});

const original = { ...normal, scheduleDateTime: '209906142350', airportCode: 'AAA', remark: 'Scheduled' };
const repeat = { ...original, scheduleDateTime: '209906152350' };
const sibling = { ...original, flightId: 'ZZ082A', scheduleDateTime: '209906150035', terminalId: 'P03', remark: 'Delayed' };
const dates = ['2099-06-14', '2099-06-15'];
async function adjacent(daily: object[], weekly: object[], date: string, flightId = 'ZZ82', truncated = false, today = '2099-06-14') {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(today + 'T11:00:00+09:00'));
  vi.stubEnv('AIRPORT_API_KEY', 'synthetic');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const items = url.includes('DSOdp') ? weekly : daily;
    return Response.json({ response: { body: { items, totalCount: truncated ? 3001 : items.length } } });
  }));
  return handler({ query: { date, flightId } }, { status: (status: number) => ({ json: (body: object) => ({ status, ...body }) }) });
}

for (const date of dates) {
  it.each([
    [[original], [original, sibling, repeat]],
    [[sibling], [repeat, original]],
    [[], [repeat, sibling, original]],
    [[original, sibling], [repeat]],
    [[original], [{ ...sibling, terminalId: 'P01', remark: 'Scheduled' }, repeat]],
    [[original], [{ ...sibling, airportCode: undefined }, repeat]],
  ])('adjacent relisting ' + date + ' split %#', async (daily, weekly) => {
    expect(await adjacent(daily, weekly, date)).toMatchObject(manual);
  });
  it('does not substitute a direct suffix query ' + date, async () => {
    expect(await adjacent([original], [sibling, repeat], date, 'ZZ82A')).toMatchObject(manual);
  });
  it('allows daily repeats without a related suffix ' + date, async () => {
    const other = [{ ...sibling, flightId: 'YZ082A' }, { ...sibling, flightId: 'ZZ083A' },
      { ...sibling, scheduleDateTime: '209906170035' }];
    expect(await adjacent([original], [repeat, ...other], date)).toMatchObject({
      found: true, flight: { flightId: 'ZZ082', date, scheduledTime: '23:50', terminal: 'T1' },
    });
  });
}
it('accepts a unique exact suffix and never substitutes it for an absent base flight', async () => {
  const exact = { ...original, flightId: 'ZZ082A' };
  expect(await adjacent([exact], [], dates[0], 'ZZ82A')).toMatchObject({ found: true, flight: { flightId: 'ZZ082A' } });
  expect(await adjacent([exact], [], dates[0])).toMatchObject(manual);
});
it('refuses incomplete results even with an otherwise exact match', async () => {
  expect(await adjacent([original], [repeat], dates[0], 'ZZ82', true)).toMatchObject({ status: 502, ok: false });
});
it('does not pick between conflicting origin labels without codes', async () => {
  const a = { ...normal, airport: 'AAA' };
  expect(await adjacent([a], [{ ...a, airport: 'BBB' }], dates[1])).toMatchObject(manual);
  expect(await adjacent([a], [{ ...a, airport: ' aaa ' }], dates[1])).toMatchObject({ found: true });
  expect(await adjacent([{ ...repeat, airport: 'Seoul' }], [{ ...repeat, airport: '서울' }], dates[1])).toMatchObject({ found: true });
});

// No third row or relative ordering can establish the identity of a relisting.
async function familyLookup(rows: object[], split: number, date: string, id = 'ZZ82') {
  return adjacent(rows.slice(0, split), rows.slice(split), date, id, false, date);
}
for (const [day, next] of [dates, ['2099-12-31', '2100-01-01']]) {
  const d = day.replaceAll('-', '');
  const n = next.replaceAll('-', '');
  const first = { ...original, scheduleDateTime: d + '2350' };
  const later = { ...sibling, scheduleDateTime: n + '0035' };
  for (const booking of [day, next]) {
    for (const order of [[first, later], [later, first]]) {
      it.each([0, 1, 2])('two rows ' + booking + ' first ' + order[0].flightId + ' split %i', async split => {
        expect(await familyLookup(order, split, booking)).toMatchObject(manual);
      });
    }
    it.each(['0005', '0035', '2350'])('regular at %s is not identity evidence ' + booking, async clock => {
      const regular = { ...repeat, scheduleDateTime: n + clock };
      expect(await familyLookup([regular, later, first], 1, booking)).toMatchObject(manual);
    });
    it('normal repeated flight stays automatic ' + booking, async () => {
      const regular = { ...repeat, scheduleDateTime: n + '0005' };
      expect(await familyLookup([first, regular], 1, booking)).toMatchObject({
        found: true, flight: { terminal: 'T1', date: booking, scheduledTime: booking === day ? '23:50' : '00:05' },
      });
    });
  }
  it('no automatic substitution in either direction ' + day, async () => {
    const exact = { ...later, terminalId: 'P01', remark: 'Scheduled' };
    expect(await familyLookup([first, exact], 1, next, 'ZZ82A')).toMatchObject(manual);
    expect(await familyLookup([exact], 1, next, 'ZZ82A')).toMatchObject({ found: true, flight: { flightId: 'ZZ082A' } });
    expect(await familyLookup([first, { ...exact, airportCode: undefined }], 1, day)).toMatchObject(manual);
  });
}
it.each([{ airportCode: 'BBB' }, { arrivalAirportCode: 'GMP' }, { flightId: 'ZY082A' },
  { flightId: 'ZZ083A' }, { scheduleDateTime: '209906160035' }])('unrelated suffix does not block the original %#', async fields => {
  expect(await adjacent([original], [{ ...sibling, ...fields }, repeat], dates[0])).toMatchObject({
    found: true, flight: { terminal: 'T1', date: dates[0], scheduledTime: '23:50' },
  });
});
it('a preceding adjacent suffix also needs confirmation', async () => {
  expect(await adjacent([original], [{ ...sibling, scheduleDateTime: '209906132355' }], dates[0])).toMatchObject(manual);
});
