// @vitest-environment jsdom
/**
 * 값이 없는 여정(배로만 가는 섬, 버스 등)을 결제 화면까지 가져가면 안내 자리에 내부 메모인 "패키지 미선택"이 모든 언어의 손님에게 한국어로 떴다.
 * 이제 손님 언어로 WhatsApp 문의를 안내한다.
 */
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import en from '../../src/i18n/locales/en.json';
import ko from '../../src/i18n/locales/ko.json';
import ja from '../../src/i18n/locales/ja.json';
import zh from '../../src/i18n/locales/zh.json';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';

const locales = { en, ko, ja, zh };
const page = vi.hoisted(() => ({ complete: null as unknown, language: 'en' }));
const empty = vi.hoisted(() => () => null);
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: page.language, t: locales[page.language as 'en'], changeLanguage: () => {} }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signOutUser: vi.fn() }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/sections/Header', () => ({ Header: empty }));
vi.mock('@/sections/Footer', () => ({ Footer: empty }));
vi.mock('@/components/CharterIntroModal', () => ({ CharterIntroModal: empty }));
vi.mock('@/components/charter/CharterSeoInfo', () => ({ CharterSeoInfo: empty }));
vi.mock('@/components/ConcertVanSection', () => ({ ConcertVanSection: empty }));
vi.mock('@/components/CartButton', () => ({ CartAddButton: () => <button type="button">Cart</button> }));
vi.mock('@/components/page-head/PageHead', () => ({ PageHead: empty }));
vi.mock('@/components/charter/CharterWizard', () => ({ CharterWizard: (props: { onComplete: unknown }) => { page.complete = props.onComplete; return null; } }));
vi.mock('@/components/PayPalBookingButton', () => ({ PayPalBookingButton: () => <button type="button">Pay</button> }));
vi.mock('@/components/tours/RefundPolicyModal', () => ({ RefundPolicyModal: empty }));

const { loadLocale } = await import('../../src/i18n');
const { default: CharterNewPage } = await import('../../src/pages/CharterNewPage');

const base = { ...INITIAL_WIZARD_STATE, service: 'day_tour', vehicle: 'staria_9', paxCount: 2, startDate: '2099-03-03', pickupTime: '09:00' } as WizardState;
const ULLEUNG = { ...base, origin: 'SEL_METRO', destinationCustom: '울릉군', destName: '울릉도', destAddress: '경상북도 울릉군 울릉읍', destLat: 37.4845, destLng: 130.9058 } as WizardState;
const BUS = { ...base, vehicle: 'bus', origin: 'SEL_METRO', destinationKey: 'seoul-city', paxCount: 30 } as WizardState;

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it.each(['en', 'ko', 'ja', 'zh'] as const)('%s: 값이 없으면 손님 언어로 WhatsApp 문의를 안내하고, 결제 단추와 담기 단추는 없다', async (language) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 502 })));
  await loadLocale(language);
  page.language = language;
  const text = locales[language].charterWizard;
  for (const state of [ULLEUNG, BUS]) {
    render(<MemoryRouter initialEntries={['/charter']}><CharterNewPage /></MemoryRouter>);
    act(() => (page.complete as (s: WizardState, c: undefined, at: number) => void)(state, undefined, Date.now()));
    expect((await screen.findByText(text.payCustomQuoteMsg)).textContent).toContain('WhatsApp');
    expect(screen.getByRole('link', { name: text.payWhatsappBtn }).getAttribute('href')).toContain('wa.me');
    expect(screen.queryByText(/미선택|\(협의\)/)).toBeNull();
    expect([screen.queryByText('Pay'), screen.queryByText('Cart')]).toEqual([null, null]);
    cleanup();
  }
});
