// @vitest-environment jsdom
/**
 * 2026-12-23: 편명을 다른 비행기로 고쳐도 옛 도착 시각이 남아 운영자에게 갔다. 편명을 고치면 그 비행기의 시각을 지운다.
 *   글자를 치는 중에는 지우지 않고(칸을 나갈 때), 편명보다 먼저 적은 시각은 그대로 둔다. 합성 값만 쓴다.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../src/components/charter/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
vi.mock('../../src/components/booking/CountryDialPicker', () => ({ CountryDialPicker: () => null }));

import { BookingInfoForm } from '../../src/components/booking/BookingInfoForm';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network disabled in unit test'))));
  if (typeof window.matchMedia !== 'function') {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: false, media: q, onchange: null, addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    }));
  }
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const form = (extra: Record<string, unknown> = {}) => (
  <MemoryRouter>
    <BookingInfoForm
      eyebrow="e" title="t" dateText="d" paxText="p" isAirport meetingLabel="Drop-off"
      baseStr="-" meetingStr="" childSeatStr="" totalStr="-" usdStr="" ctaLabel="Pay" lang="en"
      onSubmit={() => {}} {...extra}
    />
  </MemoryRouter>
);
const flight = () => screen.getByLabelText(/^Flight number/) as HTMLInputElement;
const time = () => document.querySelector('input[type="time"]') as HTMLInputElement;
const typeFlight = (value: string, leave = true) => {
  fireEvent.change(flight(), { target: { value } });
  if (leave) fireEvent.blur(flight());
};

describe('편명을 고치면 옛 도착 시각을 지운다', () => {
  it('돌아온 손님이 편명을 고치면: 치는 중에는 남고 칸을 나가면 비워진다', () => {
    render(form({ initialFlightNo: 'ZZ001', initialArrivalTime: '09:15' }));
    typeFlight('ZZ002', false);
    expect(time().value).toBe('09:15');
    fireEvent.blur(flight());
    expect(time().value).toBe('');
  });

  it('같은 편명으로 되돌리거나 그냥 지나가면 그대로', () => {
    render(form({ initialFlightNo: 'ZZ001', initialArrivalTime: '09:15' }));
    fireEvent.blur(flight());
    typeFlight('ZZ00', false);
    typeFlight('ZZ001');
    expect(time().value).toBe('09:15');
  });

  it('띄어쓰기만 고치면 같은 비행기라 그대로, 그 뒤에 다른 편명으로 바꾸면 비운다', () => {
    render(form({ initialFlightNo: 'ZZ 001', initialArrivalTime: '09:15' }));
    typeFlight('ZZ001');
    expect(time().value).toBe('09:15');
    typeFlight('ZZ-001');
    expect(time().value).toBe('09:15');
    typeFlight('ZZ002');
    expect(time().value).toBe('');
  });

  it('앞자리 0 만 고치거나, 비운 채 칸을 나갔다가 같은 편명을 다시 적어도 그대로', () => {
    render(form({ initialFlightNo: 'ZZ085', initialArrivalTime: '09:15' }));
    typeFlight('ZZ85');
    expect(time().value).toBe('09:15');
    typeFlight('');
    expect(time().value).toBe('09:15');
    typeFlight('ZZ');
    expect(time().value).toBe('09:15');
    typeFlight('zz 0085');
    expect(time().value).toBe('09:15');
    typeFlight('');
    typeFlight('ZZ86');
    expect(time().value).toBe('');
  });

  it('시각을 먼저 적고 편명을 처음 적으면 그대로, 그 뒤에 편명을 바꾸면 비운다', () => {
    render(form());
    fireEvent.change(time(), { target: { value: '09:15' } });
    typeFlight('ZZ001');
    expect(time().value).toBe('09:15');
    typeFlight('ZZ002');
    expect(time().value).toBe('');
  });

  it('비운 뒤에는 새 비행기의 조회 시각이 채워진다', () => {
    const view = render(form({ initialFlightNo: 'ZZ001', initialArrivalTime: '09:15' }));
    typeFlight('ZZ002');
    view.rerender(form({ initialFlightNo: 'ZZ001', initialArrivalTime: '09:15', externalArrivalTime: '14:40:00' }));
    expect(time().value).toBe('14:40');
  });
});
