// @vitest-environment jsdom
// K2 (2026-12-12): the charter option name must read the same on the option button,
// the payment-card amount line (Step 5) and the Step 6 receipt, in all four languages.
// Before this, Step 5 kept its own copy of the label table and the amount line said
// "Airport pickup sign" next to a "Name sign (meet & greet)" button.
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { charterAddonLabel, charterExtrasKrw } from '../../src/lib/charterExtras';
import { paxWithUnit } from '../../src/components/charter/wizard-i18n';
import { Step5DateOptions } from '../../src/components/charter/Step5DateOptions';
import type { QuoteBreakdown, WizardState } from '../../src/components/charter/types';
import ko from '../../src/i18n/locales/ko.json';
import en from '../../src/i18n/locales/en.json';
import ja from '../../src/i18n/locales/ja.json';
import zh from '../../src/i18n/locales/zh.json';

void React;

const LOCALES = { ko, en, ja, zh } as const;
const BUTTON_KEY = { licensed_guide: 'licensedGuide', airport_picket: 'picket', child_seat: 'childSeat' } as const;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

describe('charter option names: one source', () => {
  for (const [lang, locale] of Object.entries(LOCALES)) {
    for (const [addonKey, buttonKey] of Object.entries(BUTTON_KEY)) {
      it(`${lang} ${addonKey} amount line equals the option button`, () => {
        const button = (locale.charterWizard as Record<string, string>)[buttonKey];
        expect(button).toBeTruthy();
        expect(charterAddonLabel(addonKey, lang)).toBe(button);
      });
    }
  }

  it('the Korean label stored with the quote is the button name', () => {
    const { addons } = charterExtrasKrw(100_000, 'staria_9', { airportPicket: true });
    expect(addons.map((a) => [a.key, a.label])).toEqual([['airport_picket', ko.charterWizard.picket]]);
    expect(addons[0].amountKRW).toBe(20_000);
  });

  it('an unknown key falls back to the given label, then to the key', () => {
    expect(charterAddonLabel('mystery', 'en', 'Mystery option')).toBe('Mystery option');
    expect(charterAddonLabel('mystery', 'en')).toBe('mystery');
  });

  it('Step 5 has no private copy of the label table', () => {
    const source = readFileSync('src/components/charter/Step5DateOptions.tsx', 'utf8');
    expect(source).not.toMatch(/airport_picket['"]?\s*[:)=]/);
    expect(source).not.toMatch(/Airport pickup sign|공항 픽켓|空港ピケット|机场举牌/);
  });
});

describe('party size text', () => {
  it('spaces only a Latin unit and shows a dash without a count', () => {
    expect(paxWithUnit(2, en.charterWizard.maxUnit)).toBe('2 pax');
    expect(paxWithUnit(2, ko.charterWizard.maxUnit)).toBe('2인');
    expect(paxWithUnit(2, ja.charterWizard.maxUnit)).toBe('2名');
    expect(paxWithUnit(2, zh.charterWizard.maxUnit)).toBe('2人');
    expect(paxWithUnit(undefined, en.charterWizard.maxUnit)).toBe('-');
  });
});

describe('Step 5 payment card header', () => {
  const state: WizardState = {
    origin: 'ICN',
    service: 'airport_transfer',
    destinationKey: 'seoul-central',
    vehicle: 'staria_9',
    paxCount: 2,
    startDate: '',
    pickupTime: '09:00',
    options: { airportPicket: true },
    airport: { terminal: 'T1' },
  };

  const renderStep5 = (s: WizardState, quote: QuoteBreakdown | null = null) => {
    render(
      <MemoryRouter>
        <Step5DateOptions state={s} quote={quote} patch={() => {}} language="en" termsAgreed={false} onTermsChange={() => {}} />
      </MemoryRouter>,
    );
    return document.body.textContent || '';
  };

  // The wizard starts with no startDate (undefined); clearing the date input leaves ''.
  // One start date only, no range here, so no inclusive/exclusive end-date rule applies.
  // Old code showed "- 09:00" for the first and " 09:00" for the second.
  for (const startDate of [undefined, '']) {
    it(`date chip is a plain dash before a date is chosen (startDate=${JSON.stringify(startDate)})`, () => {
      const text = renderStep5({ ...state, startDate });
      expect(screen.getAllByText('-', { exact: true })).toHaveLength(1);
      expect(screen.queryByText(/09:00/)).toBeNull();
      expect(text).not.toContain('2pax');
      expect(text).toContain('2 pax');
    });
  }

  it('names the picket amount line like the button once the quote shows', () => {
    // Same add-on rows the wizard's quote carries (Korean label stored with the quote).
    const { addons } = charterExtrasKrw(124_800, 'staria_9', { airportPicket: true });
    const quote = {
      needsCustomQuote: false, vehicleChargeKRW: 124_800, subtotalKRW: 144_800, addons,
      surchargeKRW: 0, surchargePercent: 0, multiDayDiscountKRW: 0, multiDayDiscountPercent: 0,
    } as unknown as QuoteBreakdown;
    const text = renderStep5({ ...state, startDate: '2099-06-15' }, quote);
    expect(text).toContain('2099-06-15 09:00');
    expect(text).toContain(`+ ${en.charterWizard.picket}`);
    expect(text).not.toContain('Airport pickup sign');
  });
});
