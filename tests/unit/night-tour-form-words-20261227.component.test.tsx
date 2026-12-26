// @vitest-environment jsdom
/** 나이트투어 예약 창에 "항공편 지연 시 무료 대기"가 나오던 것 (2026-12-27 시험 결제에서 찾음). */
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../src/components/charter/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
vi.mock('../../src/components/booking/CountryDialPicker', () => ({ CountryDialPicker: () => null }));

import { BookingInfoForm } from '../../src/components/booking/BookingInfoForm';

const textOf = (lang: 'ko' | 'en' | 'ja' | 'zh', hideFlightWait?: boolean) => render(
  <MemoryRouter>
    <BookingInfoForm
      eyebrow="e" title="t" dateText="d" paxText="p" isAirport={false} meetingLabel="Hotel"
      baseStr="-" meetingStr="" childSeatStr="" totalStr="-" usdStr="" ctaLabel="Pay" lang={lang}
      hideFlightWait={hideFlightWait} hideAddons hideDiscount hideCta onSubmit={() => {}}
    />
  </MemoryRouter>,
).container.textContent || '';

afterEach(cleanup);

describe('항공편 대기 줄', () => {
  it.each([['ko', '항공편 지연'], ['en', 'flight delays'], ['ja', 'フライト遅延'], ['zh', '航班延误']] as const)('%s: 모이는 투어에서는 빠지고 나머지는 그대로', (lang, words) => {
    expect(textOf(lang, true)).not.toContain(words);
    cleanup();
    expect(textOf(lang)).toContain(words);
  });

  it('예약 창은 집합 장소 투어에만 켠다', () => {
    const dialog = readFileSync('src/components/tours/TourBookingDialog.tsx', 'utf8');
    expect(dialog).toContain('hideFlightWait={meetsAtPoint}');
  });
});
