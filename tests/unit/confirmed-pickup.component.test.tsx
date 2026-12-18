// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { snapshotPickup, pickupForOrder } from '../../src/lib/confirmedPickup';
import { ConfirmedPickupRows } from '../../src/components/ConfirmedPickupRows';
import { MEETING_POINT_UI } from '../../src/lib/meetingPoint';
void React;

afterEach(cleanup);

const TOUR = {
  productType: 'tour_test',
  pickupTime: '09:00',
  pickupLocation: 'Test Hotel Lobby',
  itineraryData: null,
  memo: 'Tour: X | 2 pax | EN driver | Slot: AB @ 8:30',
  airport: null,
  lang: 'en',
};

describe('snapshotPickup / pickupForOrder', () => {
  it('tour uses memo slot time, ignores deadline pickupTime', () => {
    const snap = snapshotPickup('ORD-TEST-1', TOUR);
    expect(pickupForOrder(snap, 'ORD-TEST-1')).toEqual({ time: '08:30 KST', place: 'Test Hotel Lobby' });
    const noSlot = snapshotPickup('ORD-TEST-2', { ...TOUR, memo: 'Tour: X | 2 pax' });
    expect(pickupForOrder(noSlot, 'ORD-TEST-2')).toEqual({ place: 'Test Hotel Lobby' });
  });

  it('wizard airport T2 at midnight, terminal not duplicated', () => {
    const base = { ...TOUR, productType: 'airport_pickup', pickupTime: '', pickupLocation: '', memo: '', airport: 'ICN T2', lang: 'ko' };
    const a = pickupForOrder(snapshotPickup('ORD-W1', { ...base, itineraryData: { wizard: { pickupTime: '00:05', origin: 'ICN' } } }), 'ORD-W1');
    expect(a?.time).toBe('00:05 KST');
    expect(a?.place?.match(/T2/g)).toHaveLength(1);
    expect(a?.place).not.toBe('-');
    const b = pickupForOrder(snapshotPickup('ORD-W2', { ...base, itineraryData: { wizard: { pickupTime: '00:05', origin: 'ICN', originName: 'Test Airport T2' } } }), 'ORD-W2');
    expect(b?.place).toBe('Test Airport T2');
  });

  it('wizard explicit empty pickupTime is not replaced', () => {
    const snap = snapshotPickup('ORD-W3', {
      ...TOUR, productType: 'airport_pickup', pickupTime: '10:00', memo: '',
      itineraryData: { wizard: { pickupTime: '', startTime: '07:00', origin: 'CUSTOM', originCustom: 'Test Street 1' } },
    });
    expect(pickupForOrder(snap, 'ORD-W3')).toEqual({ place: 'Test Street 1' });
  });

  it('airport without wizard accepts direct hhmm; CUSTOM/"-" never shown', () => {
    const snap = snapshotPickup('ORD-A1', { ...TOUR, productType: 'airport_send', pickupTime: '23:40', pickupLocation: '-', memo: '' });
    expect(pickupForOrder(snap, 'ORD-A1')).toEqual({ time: '23:40 KST' });
    expect(snapshotPickup('ORD-A2', { ...TOUR, memo: '', pickupLocation: '', itineraryData: { wizard: { origin: 'CUSTOM' } } })).toBeNull();
  });

  it('order mismatch, AI planner, bad input give null without throwing', () => {
    const snap = snapshotPickup('ORD-TEST-1', TOUR);
    expect(pickupForOrder(snap, 'ORD-OTHER')).toBeNull();
    expect(pickupForOrder(null, 'ORD-TEST-1')).toBeNull();
    expect(snapshotPickup('', TOUR)).toBeNull();
    expect(snapshotPickup(123, TOUR)).toBeNull();
    expect(snapshotPickup('ORD-AI', { ...TOUR, productType: 'ai_planner_day' })).toBeNull();
    const evil = { get wizard() { throw new Error('boom'); } };
    expect(() => snapshotPickup('ORD-E', { ...TOUR, itineraryData: evil })).not.toThrow();
  });

  it('later input changes do not alter snapshot', () => {
    const input = { ...TOUR };
    const snap = snapshotPickup('ORD-TEST-1', input);
    input.pickupLocation = 'Changed Place';
    input.memo = 'Slot: ZZ @ 11:00';
    expect(pickupForOrder(snap, 'ORD-TEST-1')).toEqual({ time: '08:30 KST', place: 'Test Hotel Lobby' });
  });

  it('night tour keeps only meeting flag, ignores typed hotel/time', () => {
    for (const productType of ['tour_seoul_night', 'tour-seoul-night']) {
      const snap = snapshotPickup('ORD-N1', { ...TOUR, productType });
      expect(pickupForOrder(snap, 'ORD-N1')).toEqual({ meeting: true });
      expect(pickupForOrder(snap, 'ORD-OTHER')).toBeNull();
    }
  });

  it('JSON string itineraryData: wizard time parsed, not lost to memo', () => {
    const snap = snapshotPickup('ORD-J1', {
      ...TOUR, productType: 'airport_pickup', pickupTime: '', pickupLocation: '', memo: 'Slot: AB @ 11:00', airport: null,
      itineraryData: JSON.stringify({ wizard: { pickupTime: '00:05', origin: 'CUSTOM', originCustom: 'Test Street 2' } }),
    });
    expect(pickupForOrder(snap, 'ORD-J1')).toEqual({ time: '00:05 KST', place: 'Test Street 2' });
  });

  it('wizard.airport.terminal and itinerary.airport.terminal, no duplicate', () => {
    const base = { ...TOUR, productType: 'airport_pickup', pickupTime: '', pickupLocation: '', memo: '', airport: null, lang: 'en' };
    const a = pickupForOrder(snapshotPickup('ORD-T1', { ...base, itineraryData: { wizard: { origin: 'ICN', airport: { terminal: 'T2' } } } }), 'ORD-T1');
    expect(a?.place?.match(/T2/g)).toHaveLength(1);
    const b = pickupForOrder(snapshotPickup('ORD-T2', { ...base, itineraryData: { wizard: { origin: 'ICN' }, airport: { terminal: 'T1' } } }), 'ORD-T2');
    expect(b?.place?.match(/T1/g)).toHaveLength(1);
  });

  it('airport code pickupLocation without wizard shows language name', () => {
    const base = { ...TOUR, productType: 'airport_send', pickupTime: '23:40', pickupLocation: 'ICN', memo: '', airport: 'ICN T1' };
    const en = pickupForOrder(snapshotPickup('ORD-C1', { ...base, lang: 'en' }), 'ORD-C1');
    const ko = pickupForOrder(snapshotPickup('ORD-C1', { ...base, lang: 'ko' }), 'ORD-C1');
    expect(en?.time).toBe('23:40 KST');
    expect(en?.place).not.toBe('ICN');
    expect(en?.place?.match(/T1/g)).toHaveLength(1);
    expect(ko?.place).not.toBe(en?.place);
    const tour = pickupForOrder(snapshotPickup('ORD-C2', { ...TOUR, pickupLocation: 'ICN', memo: '' }), 'ORD-C2');
    expect(tour).toEqual({ place: 'ICN' });
  });
});

describe('ConfirmedPickupRows', () => {
  it('renders ko labels with both rows', () => {
    render(<ConfirmedPickupRows ride={{ time: '00:05 KST', place: 'Test Place' }} lang="ko" />);
    expect(screen.getByText('픽업 시간')).toBeTruthy();
    expect(screen.getByText('00:05 KST')).toBeTruthy();
    expect(screen.getByText('픽업 장소')).toBeTruthy();
  });

  it('renders only the present row per language', () => {
    render(<ConfirmedPickupRows ride={{ place: 'Test Place' }} lang="ja" />);
    expect(screen.getByText('お迎え場所')).toBeTruthy();
    expect(screen.queryByText('お迎え時間')).toBeNull();
    cleanup();
    render(<ConfirmedPickupRows ride={{ time: '08:30 KST' }} lang="zh" />);
    expect(screen.getByText('接送时间')).toBeTruthy();
    expect(screen.queryByText('上车地点')).toBeNull();
  });

  it('meeting ride renders meeting point label and note per language, no pickup rows', () => {
    render(<ConfirmedPickupRows ride={{ meeting: true }} lang="ko" />);
    expect(screen.getByText(MEETING_POINT_UI.ko.label)).toBeTruthy();
    expect(screen.getByText(MEETING_POINT_UI.ko.note)).toBeTruthy();
    expect(screen.queryByText('픽업 시간')).toBeNull();
    expect(screen.queryByText('픽업 장소')).toBeNull();
    cleanup();
    render(<ConfirmedPickupRows ride={{ meeting: true }} lang="ja" />);
    expect(screen.getByText(MEETING_POINT_UI.ja.note)).toBeTruthy();
  });

  it('same-day dispatch: car product only, fixed at order creation, same order only', () => {
    const KO = '배차가 확정되는 대로 안내드립니다.';
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2098-12-31T15:01:00Z')); // KST 2099-01-01 00:01
      const ride = { ...TOUR, productType: 'airport_pickup', pickupTime: '', pickupLocation: '', memo: '', lang: 'ko', dateStart: '2099-01-01' };
      const snap = snapshotPickup('ORD-D1', ride);
      const wiz = snapshotPickup('ORD-D2', { ...ride, dateStart: undefined, lang: 'en', itineraryData: { wizard: { pickupTime: '09:00', origin: 'CUSTOM', originCustom: 'Test Street 3', startDate: '2099-01-01' } } });
      const other = snapshotPickup('ORD-D3', { ...ride, pickupTime: '23:40', dateStart: '2099-01-02' });
      const tour = snapshotPickup('ORD-D4', { ...TOUR, dateStart: '2099-01-01' });
      const night = snapshotPickup('ORD-D5', { ...TOUR, productType: 'tour_seoul_night', dateStart: '2099-01-01' });
      vi.setSystemTime(new Date('2099-01-05T00:00:00Z'));
      expect(pickupForOrder(snap, 'ORD-D1')).toEqual({ dispatch: KO });
      expect(pickupForOrder(snap, 'ORD-OTHER')).toBeNull();
      expect(pickupForOrder(wiz, 'ORD-D2')).toEqual({ time: '09:00 KST', place: 'Test Street 3', dispatch: 'We’ll let you know as soon as your driver is confirmed.' });
      expect(pickupForOrder(other, 'ORD-D3')).toEqual({ time: '23:40 KST', dispatch: KO });
      expect(pickupForOrder(tour, 'ORD-D4')).toEqual({ time: '08:30 KST', place: 'Test Hotel Lobby' });
      expect(pickupForOrder(night, 'ORD-D5')).toEqual({ meeting: true });
      render(<ConfirmedPickupRows ride={pickupForOrder(snap, 'ORD-D1')} lang="ko" />);
      expect(screen.getByText(KO)).toBeTruthy();
      expect(screen.queryByText('픽업 시간')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('dispatch notice for car product departing 1 or 2 days later, not 3, never tours', () => {
    const KO = '배차가 확정되는 대로 안내드립니다.';
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2098-12-31T15:01:00Z')); // KST 2099-01-01 00:01
      const car = { ...TOUR, productType: 'airport_pickup', pickupTime: '23:40', pickupLocation: '', memo: '', lang: 'ko' };
      const d1 = snapshotPickup('ORD-L1', { ...car, dateStart: '2099-01-02' });
      const d2 = snapshotPickup('ORD-L2', { ...car, dateStart: '2099-01-03' });
      const d3 = snapshotPickup('ORD-L3', { ...car, dateStart: '2099-01-04' });
      const tour1 = snapshotPickup('ORD-L4', { ...TOUR, dateStart: '2099-01-02' });
      const tour2 = snapshotPickup('ORD-L5', { ...TOUR, dateStart: '2099-01-03' });
      vi.setSystemTime(new Date('2099-01-05T00:00:00Z'));
      expect(pickupForOrder(d1, 'ORD-L1')).toEqual({ time: '23:40 KST', dispatch: KO });
      expect(pickupForOrder(d2, 'ORD-L2')).toEqual({ time: '23:40 KST', dispatch: KO });
      expect(pickupForOrder(d3, 'ORD-L3')).toEqual({ time: '23:40 KST' });
      expect(pickupForOrder(tour1, 'ORD-L4')).toEqual({ time: '08:30 KST', place: 'Test Hotel Lobby' });
      expect(pickupForOrder(tour2, 'ORD-L5')).toEqual({ time: '08:30 KST', place: 'Test Hotel Lobby' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders nothing for null ride', () => {
    const { container } = render(<ConfirmedPickupRows ride={null} lang="en" />);
    expect(container.innerHTML).toBe('');
  });
});
