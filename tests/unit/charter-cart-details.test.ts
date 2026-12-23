// @vitest-environment jsdom
// 2026-12-16: 장바구니 공항 짐·터미널, 직접 입력 픽업 장소 — 담기 → 자식 doc/payload → 확정 표시. 합성 값만.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';
import { buildCharterCartItem, charterDropoffPlace, charterPickupPlace } from '../../src/components/charter/charterCartItem';
import { stripUndefined } from '../../src/lib/cart-types';
import { cartPickupsForOrder, snapshotCartPickups } from '../../src/lib/confirmedPickup';
import { buildCartChildBookings } from '../../api/_shared/cart-capture.js';
import { cartAirportDetails } from '../../api/_shared/cart-ride-details.js';
import { cleanPickupText } from '../../api/_shared/booking-contact.js';

// iso-customer-flow 진단과 같은 위저드 모양.
const make = (service: string, pickupTime = '12:00', more: Record<string, unknown> = {}) => {
  const airport = service === 'airport_transfer';
  return { ...INITIAL_WIZARD_STATE, service, origin: airport ? 'ICN' : 'SEOUL', destinationKey: airport ? 'seoul-central' : 'seoul-city', vehicle: 'staria_9',
    paxCount: 2, adultCount: 2, childCount: 0, startDate: '2099-06-15', pickupTime,
    airport: airport ? { terminal: 'T2', luggage: { small: 2, medium: 0, large: 5 } } : undefined,
    options: {}, ...more } as unknown as WizardState;
};
const withoutAirport = (b: object) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'airport'));
const build = (w) => stripUndefined({ ...buildCharterCartItem(w, resolveProductType(w))!, addedAt: 1 });
const children = (booking) => buildCartChildBookings('SYNTHORDER', {
  usdAmount: '50.00', lines: [{ lineId: 'L0', productType: booking.productType, amountKRW: 70000, amountUSD: '50.00', booking }],
}, { payerEmail: 'guest@example.invalid', userEmail: 'guest@example.invalid', captureID: 'CAP' })[0];
const place = (items) => cartPickupsForOrder(snapshotCartPickups('O1', items, 'en'), 'O1')[0]?.ride.place || '';

describe('airport luggage + terminal', () => {
  it('selected counts incl. zero and T2 → cart, child doc and payload equal', () => {
    const item = build(make('airport_transfer'));
    expect(item.booking.pickupLocation).toBe('ICN');
    expect(item.booking.airport).toEqual({ terminal: 'T2', luggage: { small: 2, medium: 0, large: 5 } });
    const c = children(item.booking);
    expect(c.bookingDoc.airport).toEqual(item.booking.airport);
    expect(c.processorPayload.airport).toEqual(c.bookingDoc.airport);
    expect(c.bookingDoc.pickupLocation).toBe('ICN');
    expect(c.bookingDoc).not.toHaveProperty('userEmail');
    expect(c.bookingDoc).not.toHaveProperty('payerEmail');
  });

  it('genuine all-zero kept; Step5-cleared count stays missing (not inferred as 0)', () => {
    expect(build(make('airport_transfer', '12:00', { airport: { terminal: 'T1', luggage: { small: 0, medium: 0, large: 0 } } })).booking.airport)
      .toEqual({ terminal: 'T1', luggage: { small: 0, medium: 0, large: 0 } });
    expect(build(make('airport_transfer', '12:00', { airport: { luggage: { small: 0, medium: 1, large: undefined } } })).booking.airport)
      .toEqual({ luggage: { small: 0, medium: 1 } });
  });

  it('price, id and options do not change with luggage/terminal', () => {
    const a = build(make('airport_transfer'));
    const b = build(make('airport_transfer', '12:00', { airport: { terminal: 'T1', luggage: { small: 0 } } }));
    expect(b.priceKRW).toBe(a.priceKRW);
    expect(b.id).toBe(a.id);
    expect(b.booking.options).toEqual(a.booking.options);
  });

  it('stale airport details on another service never carried', () => {
    const item = build(make('day_tour', '12:00', { airport: { terminal: 'T1', flightNumber: 'ZZ001', luggage: { small: 3, medium: 0, large: 1 } } }));
    expect(item.booking).not.toHaveProperty('airport');
    expect(item.booking.memo).not.toMatch(/Terminal|Flight|ZZ001/);
    expect(children(item.booking).bookingDoc).not.toHaveProperty('airport');
  });

  it('invalid terminal/counts and non-ICN dropped; no phantom object', () => {
    expect(build(make('airport_transfer', '12:00', { airport: { terminal: 'T3', luggage: { small: -1, medium: 1.5, large: '2' } } })).booking).not.toHaveProperty('airport');
    for (const code of ['GMP', 'PUS', 'CJU', 'TAE']) {
      expect(cartAirportDetails('airport_seoul_central', code, { terminal: 'T1', luggage: { small: 1, medium: 0, large: 120 } }))
        .toEqual({ luggage: { small: 1, medium: 0, large: 120 } });
      expect(cartAirportDetails('airport_seoul_central', code, { terminal: 'T2' })).toBeUndefined();
    }
    expect(cartAirportDetails('charter_transfer', 'ICN', { terminal: 'T1' })).toBeUndefined();
    expect(cartAirportDetails('airport_seoul_central', 'ICN', { terminal: ' t1 ' })).toEqual({ terminal: 'T1' });
    expect(cartAirportDetails('airport_seoul_central', 'ICN', {})).toBeUndefined();
    expect(cartAirportDetails('airport_seoul_central', 'ICN', [])).toBeUndefined();
  });

  it('server whitelists untrusted snapshot airport; old cart has no airport key', () => {
    const base = build(make('airport_transfer')).booking;
    const c = children({ ...base, airport: { terminal: 'T1', evil: 'x', userEmail: 'x@example.invalid', luggage: { small: 1, medium: 2, extra: 9, large: Number.MAX_SAFE_INTEGER + 2 } } });
    expect(c.bookingDoc.airport).toEqual({ terminal: 'T1', luggage: { small: 1, medium: 2 } });
    expect(c.processorPayload.airport).toEqual(c.bookingDoc.airport);
    const old = withoutAirport(base);
    const o = children(old);
    expect(o.bookingDoc).not.toHaveProperty('airport');
    expect(o.processorPayload).not.toHaveProperty('airport');
    expect(children({ ...base, productType: 'charter_seoul_city', airport: base.airport }).bookingDoc).not.toHaveProperty('airport');
  });

  it('cart confirmation shows T1 / T2 once; old cart and stale product show none', () => {
    for (const t of ['T1', 'T2']) {
      const item = build(make('airport_transfer', '12:00', { airport: { terminal: t } }));
      const p = place([item]);
      expect(p.match(new RegExp(t, 'g'))).toHaveLength(1);
      expect(p).not.toMatch(t === 'T1' ? /T2/ : /T1/);
    }
    const old = withoutAirport(build(make('airport_transfer')).booking);
    expect(place([{ displayName: 'old', booking: old }])).not.toMatch(/T[12]/);
    expect(place([{ displayName: 'x', booking: { productType: 'charter_transfer', pickupLocation: 'ICN', airport: { terminal: 'T2' } } }])).not.toMatch(/T[12]/);
  });
});

describe('custom pickup place', () => {
  // 권역을 아는 출발지여야 카드 값이 있다(2026-12-24) — 한글 주소 원문은 픽업 글에 안 쓰인다.
  const custom = (more) => build(make('day_tour', '12:00', { origin: 'CUSTOM', originAddressKo: '서울 중구 을지로 30', ...more }));

  it('direct entry → sanitized place in pickupLocation, name, memo, child doc and confirmation', () => {
    const raw = '  Demo Hotel Gate  ';
    const item = custom({ originCustom: raw, originName: 'Other Name' });
    const want = String(cleanPickupText(raw)).trim();
    expect(want).toContain('Demo Hotel Gate');
    expect(item.booking.pickupLocation).toBe(want);
    expect(item.displayName).toContain(want);
    expect(item.booking.memo).toContain(`Charter: ${want}`);
    for (const s of [item.booking.pickupLocation, item.displayName, item.booking.memo]) expect(s).not.toMatch(/\bCUSTOM\b/);
    const c = children(item.booking);
    expect(c.bookingDoc.pickupLocation).toBe(want);
    expect(c.processorPayload.pickupLocation).toBe(c.bookingDoc.pickupLocation);
    expect(place([item])).toContain('Demo Hotel Gate');
  });

  it('falls back to name; nothing entered → empty, never invented or CUSTOM', () => {
    expect(custom({ originCustom: '', originName: 'Synthetic Inn' }).booking.pickupLocation).toBe('Synthetic Inn');
    const none = custom({ originCustom: '', originName: '' });
    expect(none.booking.pickupLocation).toBe('');
    expect(none.booking.memo).not.toMatch(/CUSTOM/);
    expect(none.displayName).not.toMatch(/CUSTOM/);
  });

  it('address never enters id, route keys or price', () => {
    const a = custom({ originCustom: 'Synthetic Address A' });
    const b = custom({ originCustom: 'Synthetic Address B' });
    expect(a.id).toBe(b.id);
    expect(a.id).not.toMatch(/Synthetic/);
    expect(a.priceKRW).toBe(b.priceKRW);
    expect([a.booking.originKey, a.booking.destKey]).toEqual([b.booking.originKey, b.booking.destKey]);
    expect(JSON.stringify([a.booking.originKey, a.booking.destKey])).not.toMatch(/Synthetic/);
    expect(children(a.booking).childOrderID).toBe('SYNTHORDER__L0');
  });

  it('originAddress used before name; missing origin code keeps raw text out of id', () => {
    expect(custom({ originCustom: '', originAddress: 'Synthetic Addr Row', originName: 'Synthetic Inn' }).booking.pickupLocation).toBe('Synthetic Addr Row');
    const a = build(make('day_tour', '12:00', { origin: '', originCustom: 'Synthetic Raw Place' }));
    expect(a.booking.pickupLocation).toBe('Synthetic Raw Place');
    expect(a.id).not.toMatch(/Synthetic/);
  });

  it('known preset ignores stale direct entry', () => {
    const item = build(make('day_tour', '12:00', { originCustom: 'Old Hotel', originName: 'Old Hotel' }));
    expect(item.booking.pickupLocation).toBe('SEOUL');
    expect(JSON.stringify(item)).not.toMatch(/Old Hotel/);
  });

  it('old cart with literal CUSTOM → empty server place, not CUSTOM', () => {
    const c = children({ productType: 'charter_seoul_city', passengers: 2, dateStart: '2099-06-15', pickupLocation: 'CUSTOM', memo: 'Charter: CUSTOM → seoul-city' });
    expect(c.bookingDoc.pickupLocation).toBe('');
    expect(c.processorPayload.pickupLocation).toBe('');
  });
});

describe('single checkout uses the same pickup place as the cart', () => {
  it.each([
    [{ origin: 'SEL_METRO' }, 'SEL_METRO'],
    [{ origin: 'ICN', originCustom: 'Old Hotel' }, 'ICN'],
    [{ origin: 'CUSTOM', originCustom: 'Synthetic Guesthouse, 12 Test-ro' }, 'Synthetic Guesthouse, 12 Test-ro'],
    [{ origin: 'CUSTOM', originCustom: '', originAddress: '12 Test-ro', originName: 'Synthetic' }, '12 Test-ro'],
    [{ origin: 'CUSTOM', originCustom: 'Synthetic https://example.invalid/x' }, 'Synthetic'],
    [{ origin: 'CUSTOM' }, ''],
    [{ origin: 'CUSTOM', originCustom: 'custom' }, ''],
  ])('%j → %s', (more, expected) => {
    const state = make('day_tour', '12:00', more);
    expect(charterPickupPlace(state)).toBe(expected);
    const item = buildCharterCartItem(state, resolveProductType(state));
    if (item) expect(item.booking.pickupLocation).toBe(expected);
  });

  // 2026-12-19: 주소를 고르면 가격용 지역 코드(destinationKey)도 같이 채워진다 → 코드가 주소를 가리면 안 된다.
  it.each([
    [{ destinationKey: 'GANGNEUNG' }, 'GANGNEUNG'],
    [{ destinationKey: 'GANGNEUNG', destinationCustom: 'Synthetic Beach Hotel, 1 Test-ro' }, 'Synthetic Beach Hotel, 1 Test-ro'],
    [{ destinationKey: undefined, destinationCustom: '1 Test-ro' }, '1 Test-ro'],
    [{ destinationKey: 'CUSTOM', destinationCustom: 'Station Exit 1' }, 'Station Exit 1'],
    [{ destinationKey: 'CUSTOM' }, ''],
    [{ destinationKey: undefined }, ''],
  ])('drop-off %j → %s', (more, expected) => {
    expect(charterDropoffPlace(make('day_tour', '12:00', more))).toBe(expected);
  });

  it('both PayPal buttons and the WhatsApp text call it', () => {
    const page = readFileSync('src/pages/CharterNewPage.tsx', 'utf8');
    expect(page.split('pickupLocation={charterPickupPlace(state)}')).toHaveLength(3);
    // 2026-12-23: 왓츠앱 글은 링크 주소에 실린다 → 같은 장소를 지역 이름으로 바꿔 싣는다(적은 주소는 싣지 않는다).
    expect(page).toContain('출발: ${quotePlace(charterPickupPlace(state), state.origin)}');
    expect(page.split('dropoffLocation={charterDropoffPlace(state)}')).toHaveLength(3);
    expect(page).toContain('목적지: ${quotePlace(charterDropoffPlace(state), state.destinationKey)}');
    expect(page).not.toMatch(/pickupLocation=\{state\.origin\b/);
  });
});
