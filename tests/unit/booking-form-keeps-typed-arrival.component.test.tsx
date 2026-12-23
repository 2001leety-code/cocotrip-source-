// @vitest-environment jsdom
/**
 * 2026-12-23: 편명을 다른 비행기로 고치면 옛 도착 시각이 말없이 운영자에게 갔다. 그래서 지웠더니 같은 비행기를 다르게 적은 손님의 시각까지 지워졌다.
 *   → 손님이 적은 시각은 어떤 경우에도 지우지 않고, 다른 비행기일 때만 확인해 달라고 보여 준다. 조회가 채운 시각은 조회 결과를 따라간다. 합성 값만 쓴다.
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

const notice = () => screen.queryByTestId('booking-arrival-check');
const NOTICE = 'This arrival time was entered for ZZ001. Please check that it is right for ZZ002.';

describe('손님이 적은 도착 시각은 지우지 않는다', () => {
  // [처음 편명, 고친 편명들, 물어보는가]
  it.each([
    ['ZZ085', ['ZZ85'], false],
    ['ZZ 001', ['ZZ001', 'ZZ-001', 'zz 01'], false],
    ['ZZ085、OZ521', ['ZZ85、OZ521'], false],
    ['ZZ085、OZ521', ['ZZ85, OZ 521'], false],
    ['7C0101', ['7C', '7C101'], false],
    ['7C0101', ['', '７Ｃ１０１'], false],
    ['ＺＺ０８５', ['ZZ085'], false],
    ['ZZ085', ['', 'ZZ', 'zz 0085'], false],
    ['ZZ085A', ['ZZ85A'], false],
    ['ZZ001', ['ZZ002'], true],
    ['ＺＺ０８５', ['ＯＺ５２１'], true],
    ['7C101', ['7C102'], true],
    ['ZZ085、OZ521', ['ZZ085'], true],
    ['ZZ001', ['ZZ002', 'ZZ001'], false],
  ] as Array<[string, string[], boolean]>)('%s → %j', (first, edits, asks) => {
    render(form({ initialFlightNo: first, initialArrivalTime: '09:15' }));
    for (const value of edits) {
      typeFlight(value);
      expect(time().value, value).toBe('09:15');
    }
    expect(!!notice()).toBe(asks);
  });

  it('치는 중에는 묻지 않고 칸을 나가면 묻는다. "이 시간이 맞습니다"를 누르면 사라지고 새 편명의 시각이 된다', () => {
    const onFieldsChange = vi.fn();
    render(form({ initialFlightNo: 'ZZ001', initialArrivalTime: '09:15', onFieldsChange }));
    fireEvent.focus(flight());
    typeFlight('ZZ002', false);
    expect(notice()).toBeNull();
    fireEvent.blur(flight());
    expect(notice()!.textContent).toContain(NOTICE);
    expect(notice()!.closest('[role="status"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'This time is right' }));
    expect(notice()).toBeNull();
    expect(onFieldsChange).toHaveBeenLastCalledWith(expect.objectContaining({ flightNo: 'ZZ002', arrivalTime: '09:15', arrivalTimeFor: 'ZZ002' }));
  });

  it('시각을 다시 적어도 안내가 사라진다', () => {
    render(form({ initialFlightNo: 'ZZ001', initialArrivalTime: '09:15' }));
    typeFlight('ZZ002');
    fireEvent.change(time(), { target: { value: '11:20' } });
    expect(notice()).toBeNull();
    expect(time().value).toBe('11:20');
  });

  it('시각을 먼저 적고 편명을 처음 적으면 묻지 않고, 그 뒤에 편명을 바꾸면 묻는다', () => {
    render(form());
    fireEvent.change(time(), { target: { value: '09:15' } });
    typeFlight('ZZ001');
    expect(notice()).toBeNull();
    typeFlight('ZZ002');
    expect(notice()!.textContent).toContain(NOTICE);
    expect(time().value).toBe('09:15');
  });

  it('다른 화면에 갔다 와도(다시 그려도) 확인하지 않은 것은 계속 묻는다', () => {
    render(form({ initialFlightNo: 'ZZ002', initialArrivalTime: '09:15', initialArrivalTimeFor: 'ZZ001' }));
    expect(notice()!.textContent).toContain(NOTICE);
  });

  it.each(['ko', 'ja', 'zh'])('안내 글은 화면 언어로: %s', (lang) => {
    render(form({ lang, initialFlightNo: 'ZZ002', initialArrivalTime: '09:15', initialArrivalTimeFor: 'ZZ001' }));
    expect(notice()!.textContent).toMatch(/ZZ001.*ZZ002/);
    expect(notice()!.textContent).not.toMatch(/arrival|This time/);
  });
});

describe('조회가 채운 도착 시각', () => {
  const at = (externalArrivalTime?: string, extra: Record<string, unknown> = {}) => form({ initialFlightNo: 'ZZ001', externalArrivalTime, ...extra });

  it('조회 결과가 무효가 되면(편명·날짜 변경) 함께 비우고, 결과가 돌아오면 다시 채운다', () => {
    const view = render(at('14:40:00'));
    expect(time().value).toBe('14:40');
    view.rerender(at(undefined));
    expect(time().value).toBe('');
    view.rerender(at('14:40:00'));
    expect(time().value).toBe('14:40');
  });

  it('손님이 적은 시각은 조회 결과가 와도 사라져도 그대로다', () => {
    const view = render(at());
    fireEvent.change(time(), { target: { value: '09:15' } });
    view.rerender(at('14:40'));
    expect(time().value).toBe('09:15');
    view.rerender(at(undefined));
    expect(time().value).toBe('09:15');
  });

  it('조회한 시각이 적은 시각과 다르면 보여 주기만 하고, 손님이 누르면 바꾼다', () => {
    const onFieldsChange = vi.fn();
    const view = render(at(undefined, { initialArrivalTime: '09:15', onFieldsChange }));
    typeFlight('ZZ002');
    view.rerender(at('14:40:00', { initialArrivalTime: '09:15', onFieldsChange }));
    expect(time().value).toBe('09:15');
    expect(notice()!.textContent).toContain(NOTICE);
    expect(notice()!.textContent).toContain('The flight lookup shows 14:40.');
    fireEvent.click(screen.getByRole('button', { name: 'Use 14:40' }));
    expect(time().value).toBe('14:40');
    expect(notice()).toBeNull();
    expect(onFieldsChange).toHaveBeenLastCalledWith(expect.objectContaining({ arrivalTime: '14:40', arrivalTimeFor: 'ZZ002', arrivalTimeTyped: true }));
    // 손님이 고른 시각이므로 조회 결과가 사라져도 남는다
    view.rerender(at(undefined, { onFieldsChange }));
    expect(time().value).toBe('14:40');
  });

  it('조회한 시각과 적은 시각이 같으면 아무것도 묻지 않는다', () => {
    const view = render(at());
    fireEvent.change(time(), { target: { value: '14:40' } });
    view.rerender(at('14:40:00'));
    expect(notice()).toBeNull();
  });

  it.each(['', '-', '1440', undefined])('조회 답에 읽을 시각이 없으면 칸을 건드리지 않는다: %s', (external) => {
    render(at(external));
    expect(time().value).toBe('');
    fireEvent.change(time(), { target: { value: '09:15' } });
    expect(notice()).toBeNull();
  });
});
