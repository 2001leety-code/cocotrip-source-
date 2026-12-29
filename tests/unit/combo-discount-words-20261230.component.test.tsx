// @vitest-environment jsdom
/**
 * 공항+투어 묶음 카드에 적힌 할인율이 진짜 셈하는 할인율과 같은지 (2026-12-30).
 * 부산 묶음은 5%인데 큰 제목이 네 나라 말 모두 "10%"라고 적고 있었다.
 */
import { readFileSync } from 'node:fs';
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../src/i18n/locales/en.json';

void React;
const language = vi.hoisted(() => ({ now: 'en' }));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: language.now, t: en }) }));
vi.mock('../../src/components/PayPalBookingButton', () => ({ PayPalBookingButton: () => null }));

const { TourPackageInlineAd } = await import('../../src/pages/PlanDetailPage/components/ads/TourPackageInlineAd');
const spec = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8'));
afterEach(cleanup);

const text = (region: string, lang: string) => {
  language.now = lang;
  const { container } = render(<MemoryRouter><TourPackageInlineAd region={region} defaultDate="2027-02-09" defaultPax={2} planId="p" /></MemoryRouter>);
  return container.textContent!;
};

describe('묶음 카드의 할인율', () => {
  it.each([
    ['ko', 'Busan', 1, '공항 픽업 + 당일 투어 콤보 (5% 할인)', '공항 픽업 + 부산 1일 투어 (5% 할인)'],
    ['en', 'Busan', 1, 'Airport pickup + day tour combo (5% off)', 'Pickup + Busan tour (5% off)'],
    ['ja', 'Busan', 1, '空港送迎 + デーツアー (5%OFF)', '空港送迎 + 釜山 (5%OFF)'],
    ['zh', 'Busan', 1, '机场接送 + 一日游组合 (5%折扣)', '机场接送 + 釜山 (5%折扣)'],
    ['ko', 'Seoul', 4, '공항 픽업 + 당일 투어 콤보 (10% 할인)', '공항 픽업 + 춘천 투어 (10% 할인)'],
    ['en', 'Seoul', 4, 'Airport pickup + day tour combo (10% off)', 'Pickup + DMZ tour (10% off)'],
    ['ja', 'Seoul', 4, '空港送迎 + デーツアー (10%OFF)', '空港送迎 + 南怡島·加平 (10%OFF)'],
    ['zh', 'Seoul', 4, '机场接送 + 一日游组合 (10%折扣)', '机场接送 + 市内游 (10%折扣)'],
  ])('%s %s: 큰 제목과 카드 %i개가 진짜 할인율을 적는다', (lang, region, cards, header, card) => {
    const shown = text(region, lang);
    expect(shown).toContain(header);
    expect(shown).toContain(card);
    const percent = region === 'Busan' ? '5' : '10';
    expect(shown.match(/\d+(?=%)/g)).toEqual(Array(cards + 1).fill(percent));
  });

  it('적힌 할인율이 서버 가격표의 할인율이다', () => {
    const { discount_percent: base, packages } = spec.combo_packages;
    const real = Object.fromEntries(Object.entries<{ discount_percent?: number }>(packages).map(([k, v]) => [k, v.discount_percent || base]));
    expect(real).toEqual({
      combo_airport_seoul: 10, combo_airport_nami: 10, combo_airport_dmz: 10, combo_airport_gangwon: 10, combo_airport_busan: 5,
    });
  });
});
