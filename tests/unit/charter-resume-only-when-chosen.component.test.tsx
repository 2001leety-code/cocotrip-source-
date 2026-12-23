// @vitest-environment jsdom
// 2026-12-23 운영자 신고: /charter 를 열어만 봐도 다음에 "Continue where you left off? You filled out: 2 pax" 창이 떴다.
//   손님이 직접 고른 것이 있을 때만 저장하고, 있을 때만 창을 띄운다.
import React, { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WizardState } from '../../src/components/charter/types';

const fixture = vi.hoisted(() => ({
  profile: null as null | { name: string; phone: string; countryCode: string },
}));

vi.mock('@/hooks/useQuoteCalculator', () => ({
  useQuoteCalculator: () => ({ quote: null, loading: false, geocodingFailed: false, distanceSource: null }),
}));
vi.mock('@/lib/charterRouteKm', () => ({ useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: fixture.profile }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));
vi.mock('../../src/components/coco/CocoUI', () => ({ CocoStepper: () => null }));
vi.mock('../../src/components/ResumeWizardModal', () => ({
  ResumeWizardModal: ({ open, summary, onContinue, onRestart }: {
    open: boolean; summary?: string; onContinue: () => void; onRestart: () => void;
  }) => open
    ? (
      <div>
        <p data-testid="resume-summary">{summary}</p>
        <button type="button" onClick={onContinue}>Continue</button>
        <button type="button" onClick={onRestart}>Start over</button>
      </div>
    )
    : null,
}));
vi.mock('../../src/components/charter/Step1Origin', () => ({
  Step1Origin: ({ state, patch }: { state: WizardState; patch: (p: Partial<WizardState>) => void }) => (
    <div>
      <p>Origin: {state.origin || 'none'} / Guest: {state.customerName || 'none'}</p>
      <button type="button" onClick={() => patch({ origin: 'ICN' })}>Pick ICN</button>
      <button type="button" onClick={() => patch({ origin: undefined })}>Clear origin</button>
      <button type="button" onClick={() => patch({ origin: 'CUSTOM', originCustom: 'Fixture Street 1', originName: 'Fixture Home', originLat: 37.1, originLng: 127.1 })}>
        Search home address
      </button>
    </div>
  ),
}));

const { CharterWizard } = await import('../../src/components/charter/CharterWizard');
const { charterDraft, hasCharterChoices } = await import('../../src/components/charter/charterSnapshotContent');
const { INITIAL_WIZARD_STATE } = await import('../../src/components/charter/types');
const { clearExpiredWizardSnapshots } = await import('../../src/hooks/useWizardPersistence');

const KEY = 'cocotrip:wizard:charter';
const saved = () => {
  const raw = localStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as { values: { state: WizardState; manualKm: number | null }; step: number }) : null;
};
const store = (state: unknown, step = 1) =>
  localStorage.setItem(KEY, JSON.stringify({ values: { state, manualKm: null }, step, ts: Date.now() }));
const everything = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!)).join('\n');
const wait = () => act(() => { vi.advanceTimersByTime(1000); });
const open = (props: React.ComponentProps<typeof CharterWizard> = {}) =>
  render(<Suspense fallback={null}><CharterWizard {...props} /></Suspense>);
const resumeAsked = () => screen.queryByTestId('resume-summary') !== null;

beforeEach(() => {
  localStorage.clear();
  fixture.profile = null;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('차터 이어하기 창 — 고른 것이 있을 때만', () => {
  it('열어만 보고 나간 손님: 저장도 없고, 다시 와도 창이 없다', () => {
    open();
    wait();
    expect(saved()).toBeNull();
    cleanup();

    open();
    expect(resumeAsked()).toBe(false);
  });

  it('프로필이 이름·전화번호를 저절로 채운 것만으로는 저장하지 않는다', () => {
    fixture.profile = { name: 'Fixture Guest', phone: '010-0000-0000', countryCode: 'KR' };
    open();
    expect(screen.getByText('Origin: none / Guest: Fixture Guest')).toBeTruthy();
    wait();
    expect(saved()).toBeNull();
  });

  it('이미 브라우저에 남은 "2명뿐인" 옛 저장본은 창 없이 넘어간다', () => {
    store(INITIAL_WIZARD_STATE);
    open();
    expect(resumeAsked()).toBe(false);
    cleanup();

    store({ ...INITIAL_WIZARD_STATE, endDate: '', customerName: 'Fixture Guest', customerPhone: '+821000000000' });
    open();
    expect(resumeAsked()).toBe(false);
  });

  it('고르던 손님: 저장되고, 다시 오면 묻고, 이어서 하면 고른 것이 돌아온다', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Pick ICN' }));
    wait();
    expect(saved()?.values.state.origin).toBe('ICN');
    cleanup();

    open();
    expect(resumeAsked()).toBe(true);
    wait();
    expect(saved()?.values.state.origin).toBe('ICN'); // 묻는 동안 저장본을 덮지 않는다
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Origin: ICN / Guest: none')).toBeTruthy();
    wait();
    expect(saved()?.values.state.origin).toBe('ICN');
  });

  it('같은 기기의 다음 손님에게 앞 손님 정보가 보이지 않는다: 저장도 안 하고, 옛 저장본에 있어도 읽지 않는다', () => {
    const guest: Partial<WizardState> = {
      customerName: 'FIXTURE GUEST', customerLastName: 'FIXTURE', customerFirstName: 'GUEST', customerPhone: '+821000000000',
      customerEmail: 'guest@example.test', customerMessenger: 'LINE: fixture_id', meetingPlace: 'Fixture Hotel', notes: 'Fixture note',
      airport: { terminal: 'T1', flightNumber: 'ZZ0000', luggage: { large: 2 }, arrival: { scheduledTime: '10:00', lookedUp: true } },
    };
    store({ ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'airport_transfer', ...guest });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    wait();

    const { state } = saved()!.values;
    expect(state).toMatchObject({ origin: 'ICN', service: 'airport_transfer', airport: { luggage: { large: 2 } } });
    expect(state.airport?.terminal).toBeUndefined(); // 누가 골랐는지 모르는 옛 저장본의 터미널은 다시 고른다
    expect(JSON.stringify(state)).not.toMatch(/fixture|guest|\+8210|ZZ0000|10:00/i);
  });

  it('주소로 찾은 출발지는 저장하지 않는다: 그것만 고른 손님에게는 다음에 창도 없다', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Search home address' }));
    wait();
    expect(localStorage.getItem(KEY) || '').not.toMatch(/fixture|37\.1|127\.1/i);
    cleanup();

    open();
    expect(resumeAsked()).toBe(false);
  });

  it('옛 저장본에 앞 손님의 주소가 있으면: 창에도 화면에도 안 나오고, 출발지를 고르는 1단계부터 이어 간다', () => {
    store({
      ...INITIAL_WIZARD_STATE, service: 'transfer', startDate: '2099-09-01',
      origin: 'CUSTOM', originCustom: 'Fixture Street 1', originName: 'Fixture Home', originAddress: 'Fixture Street 1', originLat: 37.1, originLng: 127.1,
      destinationKey: 'BUS_METRO', destinationCustom: 'Fixture Road 2', destName: 'Fixture Office', destLat: 35.1, destLng: 129.1,
      waypoints: [{ lat: 36.1, lng: 128.1, name: 'Fixture Cafe' }],
    }, 5);
    open();
    expect(screen.getByTestId('resume-summary').textContent).not.toMatch(/fixture/i);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Origin: none / Guest: none')).toBeTruthy(); // 1단계 화면
    wait();
    expect(saved()?.step).toBe(1);
    expect(saved()?.values.state).toMatchObject({ service: 'transfer', startDate: '2099-09-01' });
    expect(localStorage.getItem(KEY)).not.toMatch(/fixture|BUS_METRO|3[567]\.1/i);
  });

  it('옛 저장본은 화면을 여는 순간 기기에서도 손님 정보가 지워진다: 저장 시각은 그대로라 보관이 늘지 않는다', () => {
    const ts = Date.now() - 20 * 60 * 60 * 1000;
    const old = {
      ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'transfer', customerName: 'Fixture Guest', meetingPlace: 'Fixture Hotel',
      destAddress: 'Fixture Road 2', waypoints: [{ lat: 36.1, lng: 128.1, name: 'Fixture Cafe' }],
    };
    const put = () => {
      localStorage.setItem(KEY, JSON.stringify({ values: { state: old, manualKm: 120 }, step: 5, ts }));
      localStorage.setItem(`${KEY}_paused`, JSON.stringify({ values: { state: old, manualKm: null }, step: 5, ts }));
    };
    const props: Array<React.ComponentProps<typeof CharterWizard>> = [{}, { initialState: { service: 'airport_transfer' } }]; // 링크로 열어도 지운다
    for (const p of props) {
      put();
      open(p); // 아무것도 누르지 않는다
      expect(everything()).not.toMatch(/fixture|36\.1|128\.1/i);
      const kept = JSON.parse(localStorage.getItem(KEY)!);
      expect(kept).toMatchObject({ ts, step: 3, values: { manualKm: null, stopsRemoved: true, state: { origin: 'ICN', service: 'transfer' } } });
      expect(localStorage.getItem(`${KEY}_paused`)).toBeNull();
      cleanup();
    }
  });

  it.each<[string, Partial<WizardState>]>([
    ['주소 글자만', { destAddress: 'Fixture Road 2' }],
    ['주소로 찾은 출발지만', { origin: 'CUSTOM', originCustom: 'Fixture Street 1', originLat: 37.1, originLng: 127.1 }],
    ['연락처만', { customerName: 'Fixture Guest', customerEmail: 'guest@example.test' }],
  ])('%s 남은 옛 저장본은 이어 갈 것이 없어 통째로 지운다', (_name, p) => {
    store({ ...INITIAL_WIZARD_STATE, ...p }, 3);
    open();
    expect(resumeAsked()).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  // Astra 4d6d596b: 창을 띄워 둔 채 24시간이 지나면 만료된 일정이 되살아났다.
  describe('24시간 보관', () => {
    const MIN = 60_000;
    const almostExpired = () => {
      const ts = Date.now() - (24 * 60 - 10) * MIN;
      localStorage.setItem(KEY, JSON.stringify({ values: { state: { ...INITIAL_WIZARD_STATE, origin: 'SEL_METRO', service: 'day_tour' }, manualKm: null }, step: 1, ts }));
      return ts;
    };
    const storedTs = () => (JSON.parse(localStorage.getItem(KEY)!) as { ts: number }).ts;

    it('창을 띄워 둔 사이 만료되면, 이어하기를 눌러도 되살리지 않고 저장본을 지운다', () => {
      almostExpired();
      open();
      expect(resumeAsked()).toBe(true);
      vi.setSystemTime(Date.now() + 20 * MIN); // 컴퓨터가 잠들어 타이머가 돌지 않은 사이
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(screen.getByText('Origin: none / Guest: none')).toBeTruthy();
      wait();
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('만료되면 창도 저절로 닫힌다', () => {
      almostExpired();
      open();
      act(() => { vi.advanceTimersByTime(9 * MIN); });
      expect(resumeAsked()).toBe(true);
      act(() => { vi.advanceTimersByTime(2 * MIN); });
      expect(resumeAsked()).toBe(false);
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('다른 탭에서 지운 저장본은 이어하기로 되살리지 않는다', () => {
      almostExpired();
      open();
      localStorage.removeItem(KEY);
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      wait();
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('이어서 하기만 하면 저장 시각이 그대로고, 고른 것을 바꾸면 그때부터 새로 센다', () => {
      const ts = almostExpired();
      fixture.profile = { name: 'Fixture Guest', phone: '01000000000', countryCode: '+82' };
      open();
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      wait();
      expect(screen.getByText(/Origin: SEL_METRO/)).toBeTruthy();
      expect(storedTs()).toBe(ts);
      fireEvent.click(screen.getByRole('button', { name: 'Pick ICN' }));
      wait();
      expect(storedTs()).toBeGreaterThan(ts);
      expect(saved()?.values.state.origin).toBe('ICN');
    });

    it('열어 둔 화면도 마지막으로 바꾼 지 24시간이 지나면 처음으로 돌아가고 저장본도 지워진다', () => {
      open();
      fireEvent.click(screen.getByRole('button', { name: 'Pick ICN' }));
      act(() => { vi.advanceTimersByTime(23 * 60 * MIN); });
      expect(screen.getByText(/Origin: ICN/)).toBeTruthy();
      expect(saved()?.values.state.origin).toBe('ICN');
      act(() => { vi.advanceTimersByTime(61 * MIN); });
      expect(screen.getByText('Origin: none / Guest: none')).toBeTruthy();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(resumeAsked()).toBe(false);
    });

    it('컴퓨터가 잠들었다 깨면, 누르는 순간 먼저 치운다', () => {
      open();
      fireEvent.click(screen.getByRole('button', { name: 'Pick ICN' }));
      wait();
      vi.setSystemTime(Date.now() + 30 * 60 * MIN);
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      wait();
      expect(screen.getByText('Origin: none / Guest: none')).toBeTruthy();
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('만료되면 부모 페이지에도 알려, 같은 여정을 함께 버리게 한다', () => {
      const onExpire = vi.fn();
      const trip = { ...INITIAL_WIZARD_STATE, origin: 'ICN' as const, customerName: 'Fixture Guest' };
      open({ onExpire, returning: { state: trip, manualKm: null, changedAt: Date.now() - 25 * 60 * MIN } });
      expect(onExpire).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Origin: none / Guest: none')).toBeTruthy();
    });

    it('단계 안의 글을 누르거나 다른 곳을 눌러서는 늘어나지 않는다', () => {
      const ts = almostExpired();
      open();
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      fireEvent.click(screen.getByText(/Origin: SEL_METRO/));
      wait();
      expect(storedTs()).toBe(ts);
    });

    it('앞선 시계로 찍힌 저장본은 나이를 알 수 없어 지운다', () => {
      localStorage.setItem(KEY, JSON.stringify({ values: { state: { ...INITIAL_WIZARD_STATE, origin: 'ICN' }, manualKm: null }, step: 1, ts: Date.now() + 48 * 60 * MIN }));
      open();
      expect(resumeAsked()).toBe(false);
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('차터를 다시 열지 않아도 앱을 열 때 기한이 지난 저장본만 지운다', () => {
      const put = (type: string, age: number) => localStorage.setItem(`cocotrip:wizard:${type}`, JSON.stringify({ values: {}, step: 1, ts: Date.now() - age * 60 * MIN }));
      put('charter', 25);
      put('planner', 2);
      clearExpiredWizardSnapshots();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(localStorage.getItem('cocotrip:wizard:planner')).not.toBeNull();
    });
  });

  it('새로 시작을 누르고 나가면 다음에 다시 묻지 않는다', () => {
    store({ ...INITIAL_WIZARD_STATE, origin: 'ICN' });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    wait();
    expect(saved()).toBeNull();
  });

  it('골랐다가 도로 지우면 지우기 전 저장본으로 묻지 않는다', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Pick ICN' }));
    wait();
    fireEvent.click(screen.getByRole('button', { name: 'Clear origin' }));
    wait();
    cleanup();

    open();
    expect(resumeAsked()).toBe(false);
  });

  it('링크가 미리 채운 화면을 보기만 하면, 전에 고르던 저장본을 덮지 않는다', () => {
    store({ ...INITIAL_WIZARD_STATE, origin: 'GMP', service: 'day_tour' }, 3);
    open({ initialState: { service: 'airport_transfer', destinationKey: 'seoul-central' } });
    wait();
    expect(saved()?.values.state.origin).toBe('GMP');

    fireEvent.click(screen.getByRole('button', { name: 'Pick ICN' }));
    wait();
    expect(saved()?.values.state).toMatchObject({ origin: 'ICN', service: 'airport_transfer' });
  });
});

describe('charterDraft — 주소로 찾은 곳을 빼고, 다시 고를 단계로 당긴다', () => {
  const trip = (p: Partial<WizardState>): WizardState => ({ ...INITIAL_WIZARD_STATE, service: 'transfer', origin: 'ICN', destinationKey: 'BUS_METRO', ...p });
  const typedDest: Partial<WizardState> = { destinationKey: undefined, destinationCustom: 'Fixture Road 2', destName: 'Fixture Office', destAddress: 'Fixture Road 2', destLat: 35.1, destLng: 129.1 };

  it('카드로 고른 곳은 그대로, 단계와 넣은 거리도 그대로', () => {
    const draft = charterDraft(trip({}), 120, 5);
    expect(draft).toEqual({ state: trip({}), manualKm: 120, step: 5 });
  });

  it('주소를 찾았다가 권역 카드로 바꿔 고른 도착지는 남는다', () => {
    const draft = charterDraft(trip({ destinationCustomMatched: 'BUS_METRO' }), null, 5);
    expect(draft).toMatchObject({ step: 5, state: { destinationKey: 'BUS_METRO' } });
  });

  it('도착지를 주소로 찾았으면 3단계로, 넣은 거리도 버린다', () => {
    const draft = charterDraft(trip(typedDest), 120, 5);
    expect(draft.step).toBe(3);
    expect(draft.manualKm).toBeNull();
    expect(draft.state.origin).toBe('ICN');
    expect(JSON.stringify(draft)).not.toMatch(/fixture|35\.1|129\.1/i);
  });

  it('경유지만 있어도 3단계로 — 경유지가 빠진 값으로 결제하지 않게', () => {
    const draft = charterDraft(trip({ waypoints: [{ lat: 36.1, lng: 128.1, name: 'Fixture Cafe' }] }), null, 5);
    expect(draft.step).toBe(3);
    expect(draft.state.waypoints).toBeUndefined();
    expect(draft.state.destinationKey).toBe('BUS_METRO');
    // 다시 저장해도 "경유지를 다시 넣어 달라"는 표시와 단계가 남는다
    expect(draft.stopsRemoved).toBe(true);
    expect(charterDraft(draft.state, null, 5, draft.stopsRemoved)).toEqual(draft);
    // 경유지를 안 쓰는 서비스로 바꿨으면 다시 넣을 것이 없다
    expect(charterDraft({ ...draft.state, service: 'day_tour' }, null, 5, true)).toMatchObject({ step: 5 });
    expect(charterDraft({ ...draft.state, service: 'day_tour' }, null, 5, true).stopsRemoved).toBeUndefined();
  });

  it('아직 그 단계 전이면 앞으로 밀지 않는다', () => {
    expect(charterDraft(trip(typedDest), null, 2).step).toBe(2);
  });
});

describe('hasCharterChoices', () => {
  const withInitial = (p: Partial<WizardState>): WizardState => ({ ...INITIAL_WIZARD_STATE, ...p });

  it.each<[string, Partial<WizardState>]>([
    ['출발지', { origin: 'ICN' }],
    ['서비스', { service: 'day_tour' }],
    ['목적지', { destinationKey: 'dmz' }],
    ['날짜', { startDate: '2099-09-01' }],
    ['픽업 시각', { pickupTime: '10:30' }],
    ['인원', { paxCount: 3, adultCount: 3 }],
    ['같은 2명이라도 어른 1·아이 1', { adultCount: 1, childCount: 1 }],
    ['차량', { vehicle: 'staria' }],
    ['옵션', { options: { childSeat: true } }],
    ['공항 정보', { airport: { terminal: 'T1' } }],
  ])('%s 를 바꾸면 고른 것이다', (_name, p) => {
    expect(hasCharterChoices(withInitial(p), null)).toBe(true);
  });

  it('직접 넣은 거리도 고른 것이다', () => {
    expect(hasCharterChoices(INITIAL_WIZARD_STATE, 120)).toBe(true);
  });

  it.each<[string, Partial<WizardState>]>([
    ['처음 값 그대로', {}],
    ['비어 있는 칸', { origin: undefined, endDate: '', waypoints: [] }],
    ['꺼 둔 옵션', { options: { night: false, childSeat: false }, airport: { luggage: { small: 0 } } }],
    ['손님 정보만', { customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel', notes: 'Fixture note' }],
    ['프로필이 채운 이름·전화번호', { customerName: 'Fixture Guest', customerPhone: '+821000000000' }],
  ])('%s 는 고른 것이 아니다', (_name, p) => {
    expect(hasCharterChoices(withInitial(p), null)).toBe(false);
  });

  it('칸이 몇 개 없는 옛 저장본도 인원 2명뿐이면 고른 것이 아니다', () => {
    expect(hasCharterChoices({ paxCount: 2 } as WizardState, null)).toBe(false);
    expect(hasCharterChoices({ paxCount: 3 } as WizardState, null)).toBe(true);
  });

  it('손님 정보를 빼도 화면이 들고 있는 값은 그대로다', () => {
    const state = withInitial({ origin: 'ICN', customerEmail: 'guest@example.test', airport: { flightNumber: 'ZZ0000' } });
    expect(charterDraft(state, null, 1).state.customerEmail).toBeUndefined();
    expect(state.customerEmail).toBe('guest@example.test');
    expect(state.airport?.flightNumber).toBe('ZZ0000');
  });

  it('저장본이 없거나 깨졌으면 고른 것이 없다', () => {
    expect(hasCharterChoices(null, null)).toBe(false);
    expect(hasCharterChoices(undefined, undefined)).toBe(false);
  });
});
