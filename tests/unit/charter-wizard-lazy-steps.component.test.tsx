// @vitest-environment jsdom
import React, { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const fixture = vi.hoisted(() => {
  let releaseStep2 = () => {};
  const step2Promise = new Promise<void>((resolve) => { releaseStep2 = resolve; });
  return {
    snapshot: null as unknown,
    profile: null as unknown,
    step2Pending: true,
    step2Promise,
    releaseStep2: () => releaseStep2(),
  };
});

vi.mock('@/hooks/useQuoteCalculator', () => ({
  useQuoteCalculator: () => ({
    quote: { subtotalKRW: 123000, needsCustomQuote: false },
    loading: false,
    geocodingFailed: false,
    distanceSource: null,
  }),
}));
vi.mock('@/lib/charterRouteKm', () => ({ useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: fixture.profile }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));
vi.mock('@/hooks/useWizardPersistence', () => ({
  loadWizardSnapshot: () => fixture.snapshot,
  saveWizardSnapshot: vi.fn(),
  useWizardPersistence: () => ({ clear: vi.fn() }),
  clearWizardSnapshot: vi.fn(),
  clearOwnSnapshot: vi.fn(),
  ownSnapshot: () => ({ raw: null, values: '' }),
}));
vi.mock('../../src/components/coco/CocoUI', () => ({ CocoStepper: () => null }));
vi.mock('../../src/components/ResumeWizardModal', () => ({
  ResumeWizardModal: ({ open, summary, onContinue }: { open: boolean; summary?: string; onContinue: () => void }) => open
    ? (
      <div>
        <p data-testid="resume-summary">{summary}</p>
        <button type="button" onClick={onContinue}>Continue saved charter</button>
      </div>
    )
    : null,
}));
vi.mock('../../src/components/charter/Step1Origin', () => ({
  Step1Origin: ({ state, patch }: { state: { origin?: string }; patch: (value: { origin: string }) => void }) => (
    <div>
      <p>Step 1 origin</p>
      <button type="button" onClick={() => patch({ origin: 'ICN' })}>Set origin</button>
      <span>{state.origin}</span>
    </div>
  ),
}));
vi.mock('../../src/components/charter/Step2Service', () => ({
  Step2Service: ({ state }: { state: { origin?: string } }) => {
    if (fixture.step2Pending) throw fixture.step2Promise;
    return <p>Step 2 origin: {state.origin}</p>;
  },
}));
vi.mock('../../src/components/charter/Step3Destination', () => ({ Step3Destination: () => <p>Step 3</p> }));
vi.mock('../../src/components/charter/Step4PaxVehicle', () => ({ Step4PaxVehicle: () => <p>Step 4</p> }));
vi.mock('../../src/components/charter/Step5DateOptions', () => ({
  Step5DateOptions: ({ state, patch, termsAgreed, onTermsChange }: {
    state: { customerName?: string };
    patch: (value: Record<string, string>) => void;
    termsAgreed: boolean;
    onTermsChange: (agreed: boolean) => void;
  }) => (
    <div>
      <p>Step 5 guest: {state.customerName}</p>
      <button
        type="button"
        onClick={() => patch({
          customerName: 'Fixture Guest', customerLastName: 'Fixture', customerFirstName: 'Guest', customerPhone: '+821012345678', customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel',
        })}
      >
        Fill contact
      </button>
      <button type="button" aria-pressed={termsAgreed} onClick={() => onTermsChange(true)}>Agree to terms</button>
    </div>
  ),
}));
vi.mock('../../src/components/charter/Step6Quote', () => ({ Step6Quote: () => <p>Step 6 quote</p> }));
vi.mock('../../src/components/charter/InquiryForm', () => ({ InquiryForm: () => <p>Inquiry form</p> }));

const { CharterWizard } = await import('../../src/components/charter/CharterWizard');
const { loadLocale } = await import('../../src/i18n');

beforeEach(() => { fixture.snapshot = null; });
afterEach(cleanup);

// 2026-12-23: 저장본에는 손님 정보가 없다 — 이어서 온 손님은 5단계에서 연락처를 다시 적는다.
async function fillContact() {
  fireEvent.click(await screen.findByRole('button', { name: 'Fill contact' }));
  expect(screen.getByText('Step 5 guest: Fixture Guest')).toBeTruthy();
}

function renderWizard(props: React.ComponentProps<typeof CharterWizard> = {}) {
  return render(
    <Suspense fallback={<div role="status">Loading step</div>}>
      <CharterWizard {...props} />
    </Suspense>,
  );
}

describe('CharterWizard deferred steps', () => {
  it('keeps the current step controls out while the next chunk loads and carries edited state forward', async () => {
    const { container } = renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'Set origin' }));
    const next = screen.getByRole('button', { name: 'Next' });

    fireEvent.click(next);
    expect(screen.getByRole('status').textContent).toBe('Loading step');
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    fireEvent.click(next);

    fixture.step2Pending = false;
    fixture.releaseStep2();
    expect(await screen.findByText('Step 2 origin: ICN')).toBeTruthy();
    expect(container.textContent).not.toContain('Step 1 origin');
    expect(screen.queryByText('Step 3')).toBeNull();
  });

  it('does not offer to continue an estimate for the K-pop shuttle, which is no longer sold', () => {
    fixture.snapshot = { values: { state: { origin: 'SEL_METRO', service: 'kpop_shuttle', paxCount: 2, vehicle: 'staria' }, manualKm: null }, step: 5 };
    renderWizard();
    expect(screen.queryByRole('button', { name: 'Continue saved charter' })).toBeNull();
    expect(screen.getByText('Step 1 origin')).toBeTruthy();
  });

  it('restores at step 5, keeps the consent gate, and passes consent into payment completion', async () => {
    fixture.snapshot = {
      values: {
        state: {
          origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'seoul-central',
          startDate: '2099-09-01', pickupTime: '09:00', customerName: 'Fixture Guest',
          customerPhone: '+821012345678', customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel', paxCount: 2, vehicle: 'staria',
        },
        manualKm: null,
      },
      step: 5,
    };
    const onComplete = vi.fn();
    renderWizard({ onComplete });

    fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
    expect(screen.getByRole('status').textContent).toBe('Loading step');
    expect(await screen.findByText('Step 5 guest:')).toBeTruthy();
    await fillContact();
    const next = screen.getByRole('button', { name: 'Next' });
    expect(next.hasAttribute('disabled')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Agree to terms' }));
    expect(next.hasAttribute('disabled')).toBe(false);
    fireEvent.click(next);
    expect(await screen.findByText('Step 6 quote')).toBeTruthy();

    const pay = screen.getByRole('button', { name: 'Proceed to Pay' });
    expect(pay.hasAttribute('disabled')).toBe(false);
    fireEvent.click(pay);
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ customerName: 'Fixture Guest', origin: 'SEL_METRO' }),
      { termsAgreed: true, marketingConsent: false, guardian: null }, // 2026-11-22: 아이 0명 → 보호자 동의 기록 없음
      null, // 손으로 넣은 거리 없음 (2026-12-23 결제 화면에서 돌아올 때 되돌려 준다)
      expect.any(Number), // 마지막으로 값을 바꾼 때 — 결제 화면도 24시간을 이어 센다
    );
  });
  // Astra aa15b43d: 견적 화면에 앉아 있다 자리를 뜨면, 다음 손님이 "이전"을 눌러 앞 손님의 연락처를 봤다.
  it('견적 화면을 30분 넘게 비우면 여정만 남기고 5단계로 돌아가 연락처와 동의를 다시 받는다', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      fixture.snapshot = {
        values: { state: { origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'seoul-central', startDate: '2099-09-01', pickupTime: '09:00', paxCount: 2, vehicle: 'staria' }, manualKm: null },
        step: 5, ts: Date.now(),
      };
      const onComplete = vi.fn();
      renderWizard({ onComplete });
      fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
      await fillContact();
      fireEvent.click(screen.getByRole('button', { name: 'Agree to terms' }));
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      expect(await screen.findByText('Step 6 quote')).toBeTruthy();

      act(() => { vi.advanceTimersByTime(29 * 60_000); });
      expect(screen.getByText('Step 6 quote')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(2 * 60_000); });
      expect(await screen.findByText('Step 5 guest:')).toBeTruthy();
      expect(document.body.textContent).not.toContain('Fixture');
      expect(screen.getByText(/left for over 30 minutes/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Continue saved charter' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Agree to terms' }).getAttribute('aria-pressed')).toBe('false');

      // 다시 적으면 고른 여정 그대로 결제까지 간다.
      await fillContact();
      fireEvent.click(screen.getByRole('button', { name: 'Agree to terms' }));
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Proceed to Pay' }));
      expect(onComplete.mock.calls[0][0]).toMatchObject({ customerName: 'Fixture Guest', origin: 'SEL_METRO', destinationKey: 'seoul-central', startDate: '2099-09-01' });
    } finally {
      vi.useRealTimers();
    }
  });
  // Astra 776cdbad: 로그인한 손님이면 치운 이름과 번호를 프로필이 곧바로 다시 채우고, 30분 검사도 꺼졌다.
  it('로그인한 손님의 화면도 치운 뒤에는 프로필로 다시 채우지 않고, 어제 저장한 여정을 이어 온 손님은 채워 준다', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      fixture.profile = { name: 'Profile Guest', phone: '+821000000000' };
      fixture.snapshot = {
        values: { state: { origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'seoul-central', startDate: '2099-09-01', pickupTime: '09:00', paxCount: 2, vehicle: 'staria' }, manualKm: null },
        step: 5, ts: Date.now() - 10 * 60 * 60_000,
      };
      renderWizard();
      fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
      expect(await screen.findByText('Step 5 guest: Profile Guest')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(29 * 60_000); });
      expect(screen.getByText('Step 5 guest: Profile Guest')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(2 * 60_000); });
      expect(await screen.findByText('Step 5 guest:')).toBeTruthy();
      expect(screen.getByText(/left for over 30 minutes/)).toBeTruthy();
      expect(document.body.textContent).not.toContain('Profile Guest');
    } finally {
      fixture.profile = null;
      vi.useRealTimers();
    }
  });
  it.each([
    ['ICN', 'T1', true],
    ['ICN', undefined, false],
    ['GMP', undefined, true],
  ])('allows an omitted flight number but preserves required terminal/consent: %s %s', async (origin, terminal, allowed) => {
    fixture.snapshot = {
      values: {
        state: {
          origin, service: 'airport_transfer', destinationKey: 'seoul-central',
          startDate: '2099-09-01', pickupTime: '09:00', customerName: 'Fixture Guest',
          customerPhone: '+821012345678', customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel', paxCount: 2, vehicle: 'staria', airport: { terminal },
        },
        manualKm: null,
      },
      step: 5,
    };
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
    await fillContact();
    const next = screen.getByRole('button', { name: 'Next' });
    expect(next).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Agree to terms' }));
    expect(next.hasAttribute('disabled')).toBe(!allowed);
    if (allowed) {
      fireEvent.click(next);
      expect(await screen.findByText('Step 6 quote')).toBeTruthy();
    }
  });
});

// 2026-12-08: phones tap the fixed Next after scrolling down to the cards; the new step's
// top must come back on screen, and restoring a saved charter must not move the page.
describe('CharterWizard step reveal', () => {
  const scrollSpy = vi.fn();
  beforeEach(() => {
    scrollSpy.mockClear();
    fixture.step2Pending = false;
    fixture.releaseStep2();
    // jsdom has no scrollIntoView at all; install the spy (removed again in afterEach).
    Element.prototype.scrollIntoView = scrollSpy;
    // jsdom lays nothing out: getClientRects() is always empty, which revealStepTop reads as
    // "hidden" and would never scroll. Treat an element as laid out unless React's Suspense
    // has hidden it, and put every box above the viewport the way a scrolled-down reader sees it.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (this.closest('[style*="display: none"]') ? [] : [{}]) as unknown as DOMRectList;
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ top: -500, bottom: -100, left: 0, right: 375, width: 375, height: 400, x: 0, y: -500, toJSON: () => ({}) }) as DOMRect,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('Next brings the new step top back once', async () => {
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'Set origin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Step 2 origin: ICN')).toBeTruthy();
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it('continuing a saved charter does not move the page; the next Next does', async () => {
    fixture.snapshot = {
      values: {
        state: {
          origin: 'GMP', service: 'airport_transfer', destinationKey: 'seoul-central',
          startDate: '2099-09-01', pickupTime: '09:00', customerName: 'Fixture Guest',
          customerPhone: '+821012345678', customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel', paxCount: 2, vehicle: 'staria',
        },
        manualKm: null,
      },
      step: 5,
    };
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
    await fillContact();
    expect(scrollSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Agree to terms' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Step 6 quote')).toBeTruthy();
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });
});

// 2026-12-08: the resume modal printed internal codes ("SEL_METRO · day tour · seoul-city").
describe('CharterWizard resume summary', () => {
  it.each([
    ['en', 'Day Tour'],
    ['ko', '당일 투어'],
    ['ja', '日帰りツアー'],
    ['zh', '当日游'],
  ] as const)('%s: shows display names, not internal codes', async (language, serviceName) => {
    fixture.snapshot = {
      values: {
        state: { origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'seoul-city', paxCount: 2 },
        manualKm: null,
      },
      step: 3,
    };
    const { rerender } = renderWizard({ language });
    // Non-EN locales arrive after the first render (useLanguage then re-renders the page).
    await loadLocale(language);
    rerender(<Suspense fallback={null}><CharterWizard language={language} /></Suspense>);
    const summary = screen.getByTestId('resume-summary').textContent || '';
    expect(summary).not.toMatch(/SEL_METRO|day_tour|day tour|seoul-city/);
    expect(summary.split(' · ').length).toBe(4);
    expect(summary).toContain(serviceName); // the language's own name, not another language's

  });
});
