// @vitest-environment jsdom
// 2026-12-23 검토 지적: 결제 화면에서 "수정"을 누르면 적은 예약이 모두 사라졌다.
//   같은 페이지 안에서는 메모리로 돌려주고, 기기 저장소에는 손님 정보를 쓰지 않는다. 합성 값만 쓴다.
import React, { Suspense, useState } from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';
import { charterDraft } from '../../src/components/charter/charterSnapshotContent';

vi.mock('@/hooks/useQuoteCalculator', () => ({
  useQuoteCalculator: (_state: unknown, manualKm: number | null) => ({
    quote: {
      mode: 'airport_transfer', source: 'matrix', vehicle: 'staria', vehicleChargeKRW: 124800, addons: [], subtotalKRW: 124800, surchargeKRW: 0, surchargePercent: 0,
      multiDayDiscountKRW: 0, multiDayDiscountPercent: 0, vatExcluded: true, vatPercent: 10, estimatedMealsKRW: 0, estimatedAttractionsKRW: 0,
      showMeals: false, showAttractions: false, includes: [], excludes: [], warnings: [], needsCustomQuote: false,
    },
    loading: false, geocodingFailed: false, distanceSource: manualKm ? 'manual' : null,
  }),
}));
vi.mock('@/lib/charterRouteKm', () => ({ useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }), charterWaypointsEnabled: () => true }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));
vi.mock('../../src/components/charter/Step6Quote', () => ({ Step6Quote: () => <p>Step 6 quote</p> }));
vi.mock('../../src/components/coco/CocoUI', () => ({ CocoStepper: () => null }));
vi.mock('../../src/components/ResumeWizardModal', () => ({ ResumeWizardModal: ({ open }: { open: boolean }) => (open ? <p>resume?</p> : null) }));
vi.mock('../../src/components/charter/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
vi.mock('../../src/components/booking/CountryDialPicker', () => ({ CountryDialPicker: () => null }));

const { CharterWizard } = await import('../../src/components/charter/CharterWizard');
const { Step3Destination } = await import('../../src/components/charter/Step3Destination');
const { ownSnapshot, saveOwnSnapshot } = await import('../../src/hooks/useWizardPersistence');

const TYPED: WizardState = {
  ...INITIAL_WIZARD_STATE, vehicle: 'staria',
  origin: 'ICN', service: 'airport_transfer', startDate: '2099-09-01', pickupTime: '10:30',
  destinationCustom: 'Fixture Road 2', destName: 'Fixture Office', destAddress: 'Fixture Road 2', destLat: 35.1, destLng: 129.1,
  customerName: 'FIXTURE GUEST', customerLastName: 'FIXTURE', customerFirstName: 'GUEST', customerPhone: '+82 1012345678',
  customerEmail: 'guest@example.test', customerMessenger: 'LINE: fixture_id', meetingPlace: 'Fixture Hotel', notes: 'Fixture note',
  flightArrivalTime: '09:15', flightArrivalFor: 'ZZ001', flightArrivalTyped: true, airport: { terminal: 'T1', flightNumber: 'ZZ001', luggage: { large: 2 } },
};
/** 도착지를 주소가 아니라 카드로 골랐다. */
const CARD: WizardState = {
  ...TYPED, destinationKey: 'seoul-central',
  destinationCustom: undefined, destName: undefined, destAddress: undefined, destLat: undefined, destLng: undefined,
};

const CHANGED_AT = Date.now() - 23 * 60 * 60 * 1000;
/** CharterNewPage 의 배선과 같은 꼴: 결제 화면 ↔ 위저드. 배선 자체는 아래 원문 시험이 잠근다. */
function Page({ start }: { start: WizardState }) {
  type Paid = { state: WizardState; manualKm: number | null; changedAt: number };
  const [paid, setPaid] = useState<Paid | null>({ state: start, manualKm: 120, changedAt: CHANGED_AT });
  const [returning, setReturning] = useState<React.ComponentProps<typeof CharterWizard>['returning']>(null);
  const edit = ({ state, manualKm, changedAt }: Paid) => {
    const { step, ...values } = charterDraft(state, manualKm, 5);
    setReturning({ values, step, ts: changedAt });
    setPaid(null);
  };
  return paid
    ? (
      <div>
        <output data-testid="payment">{JSON.stringify(paid)}</output>
        <button type="button" onClick={() => edit(paid)}>Edit</button>
      </div>
    )
    : <CharterWizard initialState={{ origin: 'GMP' }} returning={returning} onComplete={(state, _c, km, at) => setPaid({ state, manualKm: km || null, changedAt: at || 0 })} />;
}
const value = (placeholder: string | RegExp) => (screen.getByPlaceholderText(placeholder) as HTMLInputElement).value;

beforeEach(() => {
  localStorage.clear();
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

describe('결제 화면에서 "수정"', () => {
  const page = (start: WizardState) => render(<MemoryRouter><Suspense fallback={null}><Page start={start} /></Suspense></MemoryRouter>);
  const KEY = 'cocotrip:wizard:charter';
  const everything = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!)).join();
  const pause = () => act(() => new Promise((resolve) => { setTimeout(resolve, 800); }));
  const phoneBox = () => document.querySelector<HTMLInputElement>('input[inputmode="tel"]')!;
  const pickDate = (date: string) => fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: date } });

  // Astra 420c238d·aeaf99ef: 자리를 뜬 손님 다음에 온 손님이 "수정"을 누르면 앞 손님의 연락처가 다시 채워졌다.
  it('5단계로 열리고 고른 여정은 그대로지만, 연락처는 비어 있어 다시 적어야 결제에 돌아간다', async () => {
    page(CARD);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
    expect(screen.queryByText('resume?')).toBeNull();
    for (const box of ['you@email.com', 'HONG', 'GILDONG', /^e\.g\. L7 Myeongdong/, /KE5760|OZ521/, /specific pickup time/i]) expect(value(box)).toBe('');
    expect(phoneBox().value).toBe('');
    expect(document.body.innerHTML).not.toMatch(/fixture|guest@|1012345678|ZZ001/i);
    expect(document.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe('2099-09-01');
    expect(screen.getByRole('button', { name: 'T1' }).getAttribute('aria-pressed')).toBe('true');

    const next = screen.getByRole('button', { name: 'Next' });
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect(next.hasAttribute('disabled')).toBe(true);
    const type = (box: string | RegExp, text: string) => fireEvent.change(screen.getByPlaceholderText(box), { target: { value: text } });
    type('HONG', 'SECOND');
    type('GILDONG', 'GUEST');
    fireEvent.change(phoneBox(), { target: { value: '1099998888' } });
    type('you@email.com', 'second@example.test');
    type(/^e\.g\. L7 Myeongdong/, 'Second Hotel');
    expect(next.hasAttribute('disabled')).toBe(false);
    fireEvent.click(next);
    await screen.findByText('Step 6 quote');
    fireEvent.click(screen.getByRole('button', { name: 'Proceed to Pay' }));

    const paid = JSON.parse(screen.getByTestId('payment').textContent!) as { state: WizardState; manualKm: number };
    expect(paid.manualKm).toBe(120);
    expect(paid.state).toMatchObject({
      origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', vehicle: 'staria', startDate: '2099-09-01', pickupTime: '10:30',
      airport: { terminal: 'T1', luggage: { large: 2 } }, customerEmail: 'second@example.test', meetingPlace: 'Second Hotel',
    });
  });

  it('주소로 찾은 도착지도 돌려주지 않는다: 다시 고르게 3단계로 연다', async () => {
    page(TYPED);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(document.body.textContent).toMatch(/3 \/ 6/), { timeout: 5000 });
    expect(document.body.innerHTML).not.toMatch(/fixture/i);
  });

  it('돌아온 뒤 여정을 바꾸면 저장되고, 저장본에는 손님 정보가 없다. 연락처를 적어도 그때부터 다시 24시간을 센다', async () => {
    page(CARD);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
    await pause();
    expect(localStorage.getItem(KEY)).toBeNull(); // 결제로 넘어가며 지운 저장본은 손님이 여정을 바꿔야 다시 생긴다
    pickDate('2099-09-02');
    await pause();
    const ts = () => (JSON.parse(localStorage.getItem(KEY)!) as { ts: number }).ts;
    const first = ts();
    expect(first).toBeGreaterThan(CHANGED_AT);
    fireEvent.change(phoneBox(), { target: { value: '1099998888' } });
    await pause();
    expect(ts()).toBeGreaterThan(first);
    expect(localStorage.getItem(KEY)).toContain('2099-09-02');
    expect(everything()).not.toMatch(/fixture|guest@|1012345678|1099998888|ZZ001|09:15/i);
  });

  it('단계만 옮기면 저장 시각은 그대로다 — 손님이 값을 바꾼 때부터 24시간만 남는다', async () => {
    page(CARD);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
    pickDate('2099-09-02');
    await pause();
    const stored = () => JSON.parse(localStorage.getItem(KEY) || '{}') as { step?: number; ts?: number };
    const { ts } = stored();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(stored().step).toBe(4), { timeout: 5000 });
    expect(stored().ts).toBe(ts);
  });

  // Astra 1b585f8d: 오래된 탭이 단계만 옮겨도, 다른 탭에서 나중에 고른 일정을 덮어쓰고 지웠다.
  //   38127879: 전화번호 칸을 누르기만 해도 그랬다. 여정을 바꿨을 때만 이 탭의 것이 남는다.
  it.each<[string, () => void, string, Partial<WizardState>?]>([
    ['단계를 옮겨도', () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); }, 'GMP'],
    ['전화번호 칸을 누르기만 해도', () => { fireEvent.click(phoneBox()); }, 'GMP'],
    ['전화번호를 고쳐도', () => { fireEvent.change(phoneBox(), { target: { value: '1099998888' } }); }, 'GMP'],
    ['이미 고른 터미널을 다시 눌러도', () => { fireEvent.click(screen.getByRole('button', { name: 'T1' })); }, 'GMP'],
    ['터미널을 고르기 전에 편명만 적어도', () => { fireEvent.change(screen.getByPlaceholderText(/KE5760|OZ521/), { target: { value: 'ZZ002' } }); }, 'GMP', { airport: undefined }],
    ['(여정을 바꾸면 이 탭의 것으로 바뀐다) 터미널을 바꾸면', () => { fireEvent.click(screen.getByRole('button', { name: 'T2' })); }, 'ICN'],
  ])('다른 탭에서 나중에 고른 저장본: 이 탭에서 %s', async (_name, act1, origin, start) => {
    render(<MemoryRouter><Suspense fallback={null}><Page start={{ ...CARD, ...start }} /></Suspense></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
    pickDate('2099-09-02');
    await pause(); // 이 탭의 것이 먼저 저장된다
    const stored = () => (JSON.parse(localStorage.getItem('cocotrip:wizard:charter')!) as { values: { state: WizardState } }).values.state.origin;
    expect(stored()).toBe('ICN');
    localStorage.setItem('cocotrip:wizard:charter', JSON.stringify({ values: { state: { ...INITIAL_WIZARD_STATE, origin: 'GMP' }, manualKm: null }, step: 2, ts: Date.now() }));
    act1();
    await pause();
    expect(stored()).toBe(origin);
  });

  // Astra 420c238d: 다른 탭에서 "새로 시작"으로 지운 여정이, 이 탭에서 단계만 옮겨도 되살아났다.
  it('다른 탭에서 지운 저장본은 이 탭에서 여정을 바꿀 때까지 되살아나지 않는다', async () => {
    render(<MemoryRouter><Suspense fallback={null}><Page start={CARD} /></Suspense></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
    pickDate('2099-09-02');
    await pause();
    expect(localStorage.getItem('cocotrip:wizard:charter')).toBeTruthy();
    localStorage.removeItem('cocotrip:wizard:charter');
    fireEvent.change(phoneBox(), { target: { value: '1099998888' } });
    await pause();
    expect(localStorage.getItem('cocotrip:wizard:charter')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'T2' }));
    await pause();
    expect(localStorage.getItem('cocotrip:wizard:charter')).toBeTruthy();
  });

  it('손님이 손대지 않았는데 화면이 스스로 바꾼 값은 다른 탭에서 지운 저장본을 되살리지 않는다', () => {
    const key = 'charter-own-test';
    const own = ownSnapshot(key, { a: 1 }, false);
    const raw = () => localStorage.getItem(`cocotrip:wizard:${key}`);
    saveOwnSnapshot(key, { a: 1 }, 3, 1000, own);
    expect(raw()).toBeTruthy();
    localStorage.removeItem(`cocotrip:wizard:${key}`);
    saveOwnSnapshot(key, { a: 2 }, 3, 1000, own); // 저절로
    expect(raw()).toBeNull();
    saveOwnSnapshot(key, { a: 3 }, 3, 2000, own); // 손님이 손대서
    expect(raw()).toBeTruthy();
  });

  it('이미 고른 편도를 다시 누르는 것은 바꾼 것이 아니다', async () => {
    render(<MemoryRouter><Suspense fallback={null}><Page start={{ ...CARD, service: 'transfer', tripType: undefined }} /></Suspense></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
    pickDate('2099-09-02');
    await pause();
    localStorage.setItem('cocotrip:wizard:charter', JSON.stringify({ values: { state: { ...INITIAL_WIZARD_STATE, origin: 'GMP' }, manualKm: null }, step: 2, ts: Date.now() }));
    const oneway = screen.getByRole('button', { name: /one.?way/i });
    expect(oneway.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(oneway);
    await pause();
    expect(localStorage.getItem('cocotrip:wizard:charter')).toContain('"origin":"GMP"');
  });

  it('24시간이 지난 여정으로는 열리지 않는다: 1단계부터 시작하고, 원본을 든 페이지에도 알린다', async () => {
    const onExpire = vi.fn();
    render(
      <MemoryRouter><Suspense fallback={null}>
        <CharterWizard onExpire={onExpire} returning={{ values: { state: CARD, manualKm: null }, step: 5, ts: Date.now() - 25 * 60 * 60 * 1000 }} />
      </Suspense></MemoryRouter>,
    );
    await screen.findByPlaceholderText(/Search airport/);
    expect(onExpire).toHaveBeenCalled();
    expect(screen.queryByPlaceholderText('you@email.com')).toBeNull();
  });

  it('페이지 배선: "수정"은 연락처·주소를 뺀 여정을 위저드에 돌려준다', () => {
    const page = readFileSync('src/pages/CharterNewPage.tsx', 'utf8');
    expect(page).toMatch(/returning=\{returning\}\s*onExpire=\{onExpire\}\s*onComplete=\{\(state, c, km, at\) => \{\s*setCompletedState\(state\);\s*setManualKm\(km \|\| null\);\s*setChangedAt\(at \|\| Date\.now\(\)\);/);
    expect(page).toMatch(/useTripExpiry\(changedAt, onTouchedAt, onExpire\)/);
    expect(page).toMatch(/onBack=\{\(cleared\) => \{\s*const \{ step, \.\.\.values \} = charterDraft\(completedState, manualKm, 5\);\s*setReturning\(\{ values, step, ts: changedAt, cleared \}\);/);
  });
});

describe('저장본에서 뺀 경유지', () => {
  const trip: WizardState = { ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'transfer', destinationKey: 'BUS_METRO' };
  it('3단계에서 다시 넣으라고 알리고, 넣으면 사라진다', () => {
    const view = render(<Step3Destination state={trip} patch={() => {}} language="en" stopsRemoved />);
    expect(screen.getByTestId('charter-stops-removed').textContent).toMatch(/add them again/);
    view.rerender(<Step3Destination state={{ ...trip, waypoints: [{ lat: 36.1, lng: 128.1 }] }} patch={() => {}} language="en" stopsRemoved />);
    expect(screen.queryByTestId('charter-stops-removed')).toBeNull();
    view.rerender(<Step3Destination state={trip} patch={() => {}} language="en" />);
    expect(screen.queryByTestId('charter-stops-removed')).toBeNull();
  });
});
