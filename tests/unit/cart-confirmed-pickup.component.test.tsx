// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { snapshotCartPickups, cartPickupsForOrder } from '../../src/lib/confirmedPickup';
import { CartConfirmedPickups } from '../../src/components/CartConfirmedPickups';
import { MEETING_POINT_UI } from '../../src/lib/meetingPoint';
import { cartPickupTime, cartPickupLabel } from '../../src/lib/cartPickupTime';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { originCodeLabel } from '../../src/components/charter/destinationDisplayLabels';
void React;

afterEach(cleanup);

const items = () => [
  {
    id: 'a', displayName: 'Test Tour A', addedAt: 0, priceKRW: 99999,
    booking: { productType: 'tour_test', pickupLocation: 'Test Hotel A', memo: 'Tour: X | 2 pax | EN driver | Email: test@example.com | Tel: 010-0000-0000 | Slot: AB @ 8:30' },
  },
  {
    id: 'b', displayName: 'Test Night Tour', addedAt: 0,
    booking: { productType: 'tour_seoul_night', pickupLocation: 'Test Hotel B', memo: 'Slot: CD @ 9:00' },
  },
  {
    id: 'c', displayName: 'Test Charter C', addedAt: 0,
    booking: { productType: 'charter_seoul_city', pickupLocation: '', memo: '' },
  },
];

describe('snapshotCartPickups / cartPickupsForOrder', () => {
  it('order mismatch gives empty list; bad input never throws', () => {
    const snap = snapshotCartPickups('ORD-CART-1', items(), 'en');
    expect(cartPickupsForOrder(snap, 'ORD-OTHER')).toEqual([]);
    expect(cartPickupsForOrder(null, 'ORD-CART-1')).toEqual([]);
    expect(snapshotCartPickups('', items(), 'en')).toBeNull();
    expect(snapshotCartPickups('ORD-X', null, 'en')).toBeNull();
    const evil = [{ get booking() { throw new Error('boom'); } }];
    expect(() => snapshotCartPickups('ORD-E', evil as never, 'en')).not.toThrow();
  });

  it('later cart changes do not alter snapshot', () => {
    const list = items();
    const snap = snapshotCartPickups('ORD-CART-1', list, 'en');
    list[0].booking.pickupLocation = 'Changed Place';
    list[0].displayName = 'Changed Name';
    list.length = 0;
    const rides = cartPickupsForOrder(snap, 'ORD-CART-1');
    expect(rides[0]).toEqual({ no: 1, name: 'Test Tour A', ride: { time: '08:30 KST', place: 'Test Hotel A' } });
  });

  it('keeps only number, name, pickup — no memo/contact/price, no guessed time', () => {
    const snap = snapshotCartPickups('ORD-CART-1', items(), 'en');
    const json = JSON.stringify(snap);
    for (const leak of ['example.com', '010-0000', 'Email', 'Slot', '99999', 'Test Hotel B', 'Test Charter C']) expect(json).not.toContain(leak);
    expect(cartPickupsForOrder(snap, 'ORD-CART-1')).toEqual([
      { no: 1, name: 'Test Tour A', ride: { time: '08:30 KST', place: 'Test Hotel A' } },
      { no: 2, name: 'Test Night Tour', ride: { meeting: true } },
    ]);
  });

  it('malformed memo (Slot not last, missing pax/driver) never exposes time', () => {
    const bad = [{ ...items()[0], booking: { ...items()[0].booking, memo: 'Tour: X | Slot: AB @ 8:30 | Notes: demo' } }];
    const snap = snapshotCartPickups('ORD-BAD', bad, 'en');
    expect(JSON.stringify(snap)).not.toContain('08:30');
    for (const r of cartPickupsForOrder(snap, 'ORD-BAD')) expect(r.ride).not.toHaveProperty('time');
  });
});

describe('CartConfirmedPickups', () => {
  it('multiple items: numbered titles, night tour meeting point, skips item without time/place', () => {
    const rides = cartPickupsForOrder(snapshotCartPickups('ORD-CART-1', items(), 'ko'), 'ORD-CART-1');
    const { container } = render(<CartConfirmedPickups rides={rides} lang="ko" />);
    expect(screen.getByText('1. Test Tour A')).toBeTruthy();
    expect(screen.getByText('2. Test Night Tour')).toBeTruthy();
    expect(screen.getByText('08:30 KST')).toBeTruthy();
    expect(screen.getByText('Test Hotel A')).toBeTruthy();
    expect(screen.getByText(MEETING_POINT_UI.ko.note)).toBeTruthy();
    const txt = container.textContent || '';
    for (const leak of ['Test Charter C', 'Test Hotel B', '09:00', 'example.com', '010-0000']) expect(txt).not.toContain(leak);
    expect(container.querySelector('button, form, input, a')).toBeNull();
  });

  it('same-day charter item shows dispatch notice fixed at order creation; tours unchanged', () => {
    const JA = '配車が確定次第、お知らせします。';
    vi.useFakeTimers({ toFake: ['Date'] });
    let snap;
    try {
      vi.setSystemTime(new Date('2098-12-31T15:01:00Z')); // KST 2099-01-01 00:01
      snap = snapshotCartPickups('ORD-CART-D', items().map((i) => ({ ...i, booking: { ...i.booking, dateStart: '2099-01-01' } })), 'ja');
    } finally {
      vi.useRealTimers();
    }
    const rides = cartPickupsForOrder(snap, 'ORD-CART-D');
    expect(rides).toEqual([
      { no: 1, name: 'Test Tour A', ride: { time: '08:30 KST', place: 'Test Hotel A' } },
      { no: 2, name: 'Test Night Tour', ride: { meeting: true } },
      { no: 3, name: 'Test Charter C', ride: { dispatch: JA } },
    ]);
    expect(cartPickupsForOrder(snap, 'ORD-OTHER')).toEqual([]);
    render(<CartConfirmedPickups rides={rides} lang="ja" />);
    expect(screen.getAllByText(JA)).toHaveLength(1);
  });

  it('single item shows plain name; order mismatch renders nothing', () => {
    const one = [items()[0]];
    render(<CartConfirmedPickups rides={cartPickupsForOrder(snapshotCartPickups('ORD-1', one, 'en'), 'ORD-1')} lang="en" />);
    expect(screen.getByText('Test Tour A')).toBeTruthy();
    cleanup();
    const { container } = render(<CartConfirmedPickups rides={cartPickupsForOrder(snapshotCartPickups('ORD-1', one, 'en'), 'ORD-2')} lang="en" />);
    expect(container.innerHTML).toBe('');
  });
});

const ride = (productType: string, pickupTime?: unknown, memo = '') => ({
  id: `${productType}-${String(pickupTime)}`, displayName: `Test ${productType} ${String(pickupTime)}`, addedAt: 0,
  booking: { productType, pickupLocation: 'Test Hotel V', memo, pickupTime },
});
const ridesOf = (list: ReturnType<typeof ride>[], order = 'ORD-V') => cartPickupsForOrder(snapshotCartPickups(order, list, 'en'), order);

describe('cart vehicle pickup time', () => {
  it('same vehicle, different times: separate cart ids and rows; same time dedupes', () => {
    const resolved = { payable: true, productType: 'charter_seoul_city', priceKRW: 100000, passengers: 2 } as never;
    const make = (pickupTime?: string) => buildCharterCartItem({ vehicle: 'staria', startDate: '2099-01-02', origin: 'TEST', pickupTime } as never, resolved)!;
    const a = make('9:05'), b = make('18:40'), none = make(undefined), bad = make('25:00');
    expect(a.booking.pickupTime).toBe('09:05');
    expect(a.id.endsWith('-0905')).toBe(true);
    expect(b.id).not.toBe(a.id);
    expect(make('09:05').id).toBe(a.id);
    expect('pickupTime' in none.booking).toBe(false);
    expect('pickupTime' in bad.booking).toBe(false);
    expect(bad.id).toBe(none.id);
    expect(a.booking.dateStart).toBe(none.booking.dateStart);
    expect(a.booking.options).toEqual(none.booking.options);
    expect(a.priceKRW).toBe(none.priceKRW);
    expect(ridesOf([ride('charter_seoul_city', '9:05'), ride('charter_seoul_city', '18:40')]).map((r) => r.ride.time)).toEqual(['09:05 KST', '18:40 KST']);
  });

  it('slot tour ignores default 09:00 and keeps only the chosen slot', () => {
    const slot = 'Tour: X | 2 pax | EN driver | Slot: AB @ 8:30';
    expect(ridesOf([ride('tour_test', '09:00', slot), ride('tour_test', '09:00', 'Tour: X | 2 pax | EN driver')]).map((r) => r.ride)).toEqual([
      { time: '08:30 KST', place: 'Test Hotel V' },
      { place: 'Test Hotel V' },
    ]);
    expect(cartPickupTime({ productType: 'tour_seoul_night', pickupTime: '09:00' })).toBe('');
    expect(cartPickupTime(null)).toBe('');
  });

  it('invalid time and legacy line without time show no time', () => {
    const rides = ridesOf([ride('charter_seoul_city', '24:00'), ride('airport_icn_pickup', 7), ride('charter_transfer')]);
    expect(rides).toHaveLength(3);
    for (const r of rides) expect(r.ride).toEqual({ place: 'Test Hotel V' });
  });

  it('wrong order hides vehicle times', () => {
    const snap = snapshotCartPickups('ORD-V', [ride('charter_seoul_city', '10:15')], 'en');
    expect(cartPickupsForOrder(snap, 'ORD-OTHER')).toEqual([]);
    expect(cartPickupsForOrder(snap, undefined)).toEqual([]);
  });

  it('tour_hourly uses cart time over memo; labels by language', () => {
    expect(ridesOf([ride('tour_hourly', '14:30', 'Inline booking from plan p1 | Time: 10:00')])[0].ride).toEqual({ time: '14:30 KST', place: 'Test Hotel V' });
    expect(ridesOf([ride('tour_hourly', 'x', 'Inline booking from plan p1 | Time: 10:00')])[0].ride.time).toBe('10:00 KST');
    expect(['ko', 'en', 'ja', 'zh', 'fr'].map(cartPickupLabel)).toEqual(['픽업 시간', 'Pickup time', 'お迎え時間', '接送时间', 'Pickup time']);
  });

  it('cart ride built from an origin code shows the customer place name, never the internal code', () => {
    const resolved = { payable: true, productType: 'charter_seoul_city', priceKRW: 100000, passengers: 2 } as never;
    const item = buildCharterCartItem({ vehicle: 'staria', startDate: '2099-01-02', origin: 'SEL_METRO', pickupTime: '10:00' } as never, resolved)!;
    expect(item.booking.pickupLocation).toBe('SEL_METRO');
    for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
      const [row] = cartPickupsForOrder(snapshotCartPickups('ORD-P', [item], lang), 'ORD-P');
      expect(row.ride.place).toBe(originCodeLabel('SEL_METRO', lang, 'SEL_METRO'));
      expect(row.ride.place).not.toMatch(/SEL_METRO/);
    }
    // tours keep the customer text as typed; unknown all-caps names and CUSTOM never turn into a city
    const placed = (productType: string, pickupLocation: string) =>
      cartPickupsForOrder(snapshotCartPickups('ORD-Q', [{ displayName: 'T', booking: { productType, pickupLocation, memo: '' } }], 'ko'), 'ORD-Q')[0]?.ride.place;
    expect(placed('tour_test', 'SEL_METRO')).toBe('SEL_METRO');
    expect(placed('charter_seoul_city', 'LOTTE')).toBe('LOTTE');
    expect(placed('charter_seoul_city', 'CUSTOM')).toBeUndefined();
  });
});
