// @vitest-environment jsdom
/**
 * 2026-12-19 web-10-03: 위자드는 고른 도시를 표시 이름으로 들고 있다 — 언어를 바꾸면 칩이 풀려 보이고,
 * 대표 도시를 끄면 이름 비교가 어긋나 부산 일정이 서울 키로 나갈 수 있었다.
 * 진짜 LanguageProvider·도시 화면·확인 화면·저장(localStorage)으로 확인한다.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import ja from '../../src/i18n/locales/ja.json';

vi.hoisted(() => {
  (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0;
  (globalThis as unknown as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};
});

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/notify', () => ({ requestNotifyPermission: vi.fn() }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../../src/components/WizardForm/WizardStepHint', () => ({ WizardStepHint: () => null }));
vi.mock('../../src/components/WizardForm/WizardStep0Reservation', () => ({ WizardStep0Reservation: () => <p>reservation</p> }));
vi.mock('../../src/components/WizardForm/WizardStep1Food', () => ({ WizardStep1Food: () => <p>food</p> }));
vi.mock('../../src/components/WizardForm/WizardStep2Details', () => ({ WizardStep2Details: () => <p>details</p> }));

const { LanguageProvider, useLanguage } = await import('../../src/hooks/useLanguage');
const { WizardForm } = await import('../../src/components/WizardForm');

void React;

const FILLED = { reservationStatus: 'nothing' as const, categories: ['Food'], startDate: '2099-01-10', endDate: '2099-01-12', arrivalAirport: 'ICN_T1' };
const SNAPSHOT = {
  reservationStatus: 'nothing', mainCity: '서울', mainCityKey: 'seoul', extraCities: ['부산'], selectedActivities: ['Food'],
  freeText: '', dietPrefs: [], dietaryRestrictions: [], priceRange: 'Any', spiceLevel: 'medium', bucketDishes: [],
  dateRangeFrom: '2099-01-10', dateRangeTo: '2099-01-12', paxInput: '2', arrivalTerminal: 'ICN_T1', departureTerminal: '',
  hotelAddress: '', arrivalTime: '', departureTime: '', luggageSmall: 0, luggageMedium: 0, luggageLarge: 0,
  wantAccom: false, accomBudget: 'moderate', recommendedZones: {}, tourPace: 'full',
};

function ToJapanese() {
  const { changeLanguage } = useLanguage();
  return <button type="button" onClick={() => changeLanguage('ja')}>to-ja</button>;
}

function renderWizard(initialValues?: React.ComponentProps<typeof WizardForm>['initialValues']) {
  const onSubmit = vi.fn<React.ComponentProps<typeof WizardForm>['onSubmit']>(async () => ({ ok: true }));
  const { container } = render(
    <LanguageProvider><ToJapanese /><WizardForm onSubmit={onSubmit} isLoading={false} initialValues={initialValues} /></LanguageProvider>,
  );
  return { container, onSubmit };
}

const chip = (name: string) => screen.findByText(name, { selector: '.wizard-city-name' }).then((el) => el.closest('button')!);
const pressed = async (name: string) => (await chip(name)).getAttribute('aria-pressed');
const goTo = (container: HTMLElement, step: number) => fireEvent.click(container.querySelectorAll('ol > li > button')[step]);
async function submitFromReview(container: HTMLElement, onSubmit: ReturnType<typeof renderWizard>['onSubmit']) {
  goTo(container, 4);
  await waitFor(() => expect(container.querySelector('.wizard-dossier-group')).not.toBeNull());
  const review = container.textContent || '';
  await act(async () => { fireEvent.click(container.querySelector('.ec-btn-primary')!); });
  expect(onSubmit).toHaveBeenCalledTimes(1);
  return { review, sent: onSubmit.mock.calls[0][0] as unknown as Record<string, unknown> };
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window.navigator, 'languages', { configurable: true, value: ['en-US'] });
});
afterEach(cleanup);

/** en 화면에서 서울 + 부산을 누른 뒤 일본어로 바꾼다. */
async function pickTwoThenJapanese() {
  const w = renderWizard(FILLED);
  goTo(w.container, 1);
  fireEvent.click(await chip('Seoul'));
  fireEvent.click(await chip('Busan'));
  fireEvent.click(screen.getByText('to-ja'));
  await chip('済州'); // 번역 표가 늦게 온다 — 화면이 일본어가 된 뒤
  return w;
}

describe('언어를 바꿔도 고른 도시가 그대로다', () => {
  it('(가) en 에서 고르고 ja 로 바꿈 → 두 칩이 고른 상태, 확인 화면·요청의 이름이 ja, 키는 그대로', async () => {
    const { container, onSubmit } = await pickTwoThenJapanese();
    expect(await pressed('ソウル')).toBe('true');
    expect(await pressed('釜山')).toBe('true');
    const { review, sent } = await submitFromReview(container, onSubmit);
    expect(review).toContain('ソウル → 釜山');
    expect(review).not.toContain('Seoul');
    expect(sent).toMatchObject({ regions: ['ソウル', '釜山'], cityKey: 'seoul', cityKeys: ['seoul', 'busan'] });
  });

  it('(나) 바꾼 뒤 대표 도시(서울)를 끔 → 요청은 부산(서울 키로 나가지 않는다)', async () => {
    const { container, onSubmit } = await pickTwoThenJapanese();
    fireEvent.click(await chip('ソウル'));
    const { sent } = await submitFromReview(container, onSubmit);
    expect(sent).toMatchObject({ regions: ['釜山'], cityKey: 'busan', cityKeys: ['busan'] });
  });

  it('(다) ko 이름으로 저장된 이어 하기를 en 화면에서 → 요약·칩·요청이 en 이름', async () => {
    localStorage.setItem('cocotrip:wizard:planner', JSON.stringify({ values: SNAPSHOT, step: 1, ts: Date.now() }));
    const { container, onSubmit } = renderWizard();
    expect(await screen.findByText(/Seoul · /)).toBeInTheDocument();
    expect(container.ownerDocument.body.textContent).not.toContain('서울');
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    expect(await pressed('Seoul')).toBe('true');
    expect(await pressed('Busan')).toBe('true');
    const { sent } = await submitFromReview(container, onSubmit);
    expect(sent).toMatchObject({ regions: ['Seoul', 'Busan'], cityKey: 'seoul', cityKeys: ['seoul', 'busan'] });
  });

  // 다시 만들기(revision)는 만든 때의 언어로 저장된 도시 이름을 그대로 넘긴다. 번역 표가 늦게 오는 새로 고침에서도 같다.
  it.each([['부산', 'busan'], ['釜山', 'busan'], ['Busan', 'busan'], ['제주', 'jeju']])('(마) 다시 만들기 %s → 서울이 아니라 그 도시로 요청한다', async (name, key) => {
    const { container, onSubmit } = renderWizard({ ...FILLED, regions: [name] });
    const { sent } = await submitFromReview(container, onSubmit);
    expect(sent).toMatchObject({ cityKey: key, cityKeys: [key] });
  });

  it('(바) 예전 판이 도시 키 없이 저장한 이어 하기 → 이름으로 키를 되찾아 부산으로 요청한다', async () => {
    localStorage.setItem('cocotrip:wizard:planner', JSON.stringify({ values: { ...SNAPSHOT, mainCity: '부산', mainCityKey: '', extraCities: [] }, step: 1, ts: Date.now() }));
    const { container, onSubmit } = renderWizard();
    fireEvent.click(await screen.findByRole('button', { name: /Continue/ }));
    const { sent } = await submitFromReview(container, onSubmit);
    expect(sent).toMatchObject({ regions: ['Busan'], cityKey: 'busan', cityKeys: ['busan'] });
  });

  // 결제 지문의 area 는 첫 도시 이름에서 나온다 → 키로 되돌아가지 않는 이름으로는 절대 바꾸지 않는다.
  it('(라) 표에 없는 이름은 그대로 · 새 언어의 이름이 키로 안 돌아가면 옛 이름 그대로', async () => {
    const names = ja.planner as unknown as Record<string, string>;
    const real = names.city_busan;
    names.city_busan = '釜山広域市'; // 이름 → 키 표에 없는 철자
    try {
      localStorage.setItem('cocotrip:wizard:planner', JSON.stringify({ values: { ...SNAPSHOT, mainCity: 'Busan', mainCityKey: 'busan', extraCities: ['Daejeon'] }, step: 1, ts: Date.now() }));
      const { container, onSubmit } = renderWizard();
      fireEvent.click(await screen.findByRole('button', { name: /Continue/ }));
      await chip('Seoul');
      fireEvent.click(screen.getByText('to-ja'));
      await chip('済州');
      const { sent } = await submitFromReview(container, onSubmit);
      expect(sent.regions).toEqual(['Busan', 'Daejeon']);
    } finally {
      names.city_busan = real;
    }
  });
});
