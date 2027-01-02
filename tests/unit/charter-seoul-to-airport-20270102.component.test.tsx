// @vitest-environment jsdom
/**
 * 서울에서 공항 가기 카드 (2027-01-02). 서울 호텔 → 공항 이동에 강릉·속초·부산만 나오고 공항이 없어 주소를 직접 쳐야 했다.
 * 카드는 주소 검색에서 그 공항을 고른 것과 같은 길, 같은 값이다. 새 값도, 공항에서 오는 값도 쓰지 않는다.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));

import { loadLocale } from '@/i18n';
import { AIRPORT_TRANSFER_PRICES, DISTANCE_MATRIX } from '@/data/charterPricing';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { AIRPORT_PLACES, airportAddress, dropStaleAirport } from '@/components/charter/airportPlaces';
import { charterDraft } from '@/components/charter/charterSnapshotContent';
import { Step3Destination } from '@/components/charter/Step3Destination';
import { CharterWizard } from '@/components/charter/CharterWizard';
import type { WizardState } from '@/components/charter/types';

const AIRPORTS = ['ICN_T1', 'ICN_T2', 'GMP'];
const MYEONGDONG: Partial<WizardState> = { origin: 'CUSTOM', originCustom: '서울 중구 명동길 1', originName: 'Fixture Hotel', originAddress: '서울 중구 명동길 1', originLat: 37.5636, originLng: 126.985 };
const trip = (over: Partial<WizardState>): WizardState => ({ service: 'airport_transfer', origin: 'SEL_METRO', vehicle: 'staria_9', paxCount: 2, startDate: '2030-01-08', pickupTime: '09:00', options: {}, ...over }) as WizardState;

/** 도로 거리 조회: 좌표마다 다른 값을 돌려준다(가까운 어림). */
const fetchMock = vi.fn(async (_url: string, init?: { body?: string }) => {
  const { origin, dest } = JSON.parse(init?.body || '{}').routeCoords || {};
  if (!origin) return { ok: false, json: async () => ({}) };
  const km = Math.hypot((origin.lat - dest.lat) * 111, (origin.lng - dest.lng) * 88) * 1.25;
  return { ok: true, json: async () => ({ ok: true, data: { km } }) };
});

beforeEach(() => {
  for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true');
  fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock); window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const keysOf = (root: ParentNode) => [...root.querySelectorAll('[data-testid="charter-destination-card"]')].map((el) => el.getAttribute('data-destination-key'));
function cards(state: WizardState, language: 'ko' | 'en' | 'ja' | 'zh' = 'en') {
  const patch = vi.fn();
  const view = render(<Step3Destination state={state} patch={patch} language={language} />);
  return { ...view, patch, keys: keysOf(view.container) };
}
const card = (root: ParentNode, key: string) => root.querySelector(`[data-destination-key="${key}"]`) as HTMLButtonElement;

describe('어디에 나오나', () => {
  it('서울 시내와 서울 호텔 주소에서 떠나면 공항이 맨 위다. 도시 카드는 그대로 뒤에 남는다', () => {
    const seoul = cards(trip({}));
    expect(seoul.keys.slice(0, 3)).toEqual(AIRPORTS);
    expect(seoul.keys.slice(3)).toEqual(Object.keys(DISTANCE_MATRIX).filter((k) => k.startsWith('SEL_METRO→')).map((k) => k.split('→')[1]));
    cleanup();
    expect(cards(trip(MYEONGDONG)).keys).toEqual(AIRPORTS);
  });

  it('공항이나 부산에서 떠나는 목록, 다른 서비스에는 나오지 않는다', () => {
    for (const state of [
      trip({ origin: 'ICN' }), trip({ origin: 'GMP' }), trip({ origin: 'BUS_METRO' }), trip({ origin: 'PUS' }),
      trip({ origin: 'CUSTOM', originLat: 35.1587, originLng: 129.1604 }),
      trip({ service: 'day_tour' }), trip({ service: 'transfer' }), trip({ service: 'multi_day' }),
    ]) { for (const key of AIRPORTS) expect(cards(state).keys).not.toContain(key); cleanup(); }
  });

  it('카드에 값을 적지 않고, 네 언어 이름이 있다', async () => {
    for (const language of ['ko', 'en', 'ja', 'zh'] as const) {
      await loadLocale(language);
      const { container } = cards(trip({}), language);
      AIRPORTS.forEach((key, i) => expect(card(container, key).textContent).toBe(AIRPORT_PLACES[i].name[language]));
      expect(new Set(AIRPORT_PLACES.map((p) => p.name[language])).size).toBe(3);
      cleanup();
    }
  });
});

describe('주소로 고른 것과 같다', () => {
  const quote = async (state: WizardState) => {
    const { result } = renderHook(() => useQuoteCalculator(state));
    await waitFor(() => expect(result.current.loading).toBe(false));
    return result.current.quote!;
  };
  /** 주소 검색이 2027-01-02 에 돌려준 결과를 그대로 골랐을 때 3단계가 넣는 값 (Step3Destination 이 고치기 전에 넣던 칸 그대로). */
  const TYPED: Record<string, Partial<WizardState>> = {
    ICN_T1: { destinationCustom: '271 Gonghang-ro, Yeongjong-gu, Incheon Incheon International Airport Station', destName: 'Incheon International Airport Terminal 1', destLat: 37.4493294, destLng: 126.4508231 },
    ICN_T2: { destinationCustom: '446 Jeil Terminal-daero, Yeongjong-gu, Incheon', destName: 'Incheon International Airport Terminal 2', destLat: 37.4689736, destLng: 126.4333888 },
    GMP: { destinationKey: 'SEL_METRO', destinationCustomMatched: 'SEL_METRO', destinationCustom: '38 Haneul-gil, Gangseo-gu, Seoul', destName: 'Gimpo International Airport', destLat: 37.5668999, destLng: 126.8012509 },
  };
  const pressed = (key: string, from: Partial<WizardState>, language: 'ko' | 'en' | 'ja' | 'zh' = 'en') => {
    const { container, patch } = cards(trip(from), language);
    fireEvent.click(card(container, key));
    cleanup();
    return trip({ ...from, ...patch.mock.calls[0][0] });
  };

  it.each(AIRPORTS)('%s: 화면 값과 결제 판정이 주소로 친 것과 같다 (서울 시내, 호텔 주소, 세 차종, 네 언어)', async (key) => {
    for (const from of [{}, MYEONGDONG]) for (const vehicle of ['staria', 'staria_9', 'sprinter'] as const) for (const language of ['ko', 'en', 'ja', 'zh'] as const) {
      await loadLocale(language);
      const byCard = pressed(key, { ...from, vehicle }, language);
      const typed = trip({ ...from, vehicle, ...TYPED[key] });
      const [a, b] = [await quote(byCard), await quote(typed)];
      expect(a).toEqual(b);
      expect(a.subtotalKRW).toBeGreaterThan(0);
      expect(a.needsCustomQuote).toBe(false);
      expect(resolveProductType(byCard)).toEqual(resolveProductType(typed));
      expect([byCard.destinationKey, byCard.destinationCustomMatched]).toEqual([typed.destinationKey, typed.destinationCustomMatched]);
    }
  });

  it('서울 시내 카드에서는 지금처럼 예약 전에 값을 확인한다. 공항에서 오는 상품으로 바뀌지 않는다', async () => {
    const state = pressed('ICN_T1', {});
    expect((await quote(state)).askToBook).toBe(true);
    expect(resolveProductType(state)).toMatchObject({ productType: null, payable: false });
    expect(Object.keys(AIRPORT_TRANSFER_PRICES)).not.toContain(state.destinationKey);
    for (const k of ['ICN', 'GMP', 'ICN_T1', 'ICN_T2']) expect(DISTANCE_MATRIX).not.toHaveProperty(`SEL_METRO→${k}`);
  });
});

describe('위저드에서', () => {
  const open = (over: Partial<WizardState>, step = 3) =>
    render(<CharterWizard language="en" returning={{ step, ts: Date.now(), values: { state: trip(over) } } as never} />);

  it('카드를 누르면 고른 것으로 보이고, 값과 WhatsApp 확인 글이 나오고, 다음으로 갈 수 있다', async () => {
    const { container } = open({});
    const t2 = await waitFor(() => { const el = card(container, 'ICN_T2'); expect(el).toBeTruthy(); return el; });
    fireEvent.click(t2);
    await waitFor(() => expect(card(container, 'ICN_T2').textContent).toMatch(/We confirm the fare on WhatsApp before you book/)); // 폰에서는 주소 칸이 목록 아래라 카드에도 적는다
    expect(screen.getAllByText(/We confirm the fare on WhatsApp before you book/)).toHaveLength(2);
    expect(card(container, 'ICN_T2').getAttribute('aria-pressed')).toBe('true');
    expect([...container.querySelectorAll('[data-testid="charter-destination-card"][aria-pressed="true"]')]).toHaveLength(1);
    expect(screen.getAllByText('Incheon International Airport Terminal 2').length).toBeGreaterThan(1);
    expect(document.body.textContent).not.toContain('SEL_METRO');
  });

  it('1단계에서 출발지를 부산으로 바꾸면 고른 공항이 지워진다. 서울 안에서 바꾸면 남는다', () => {
    const picked = trip({ ...TYPED_T1(), destAirport: 'ICN_T1' });
    const moved = dropStaleAirport({ ...picked, origin: 'BUS_METRO' });
    for (const k of ['destinationKey', 'destinationCustom', 'destinationCustomMatched', 'destAirport', 'destLat', 'destLng', 'destAddress', 'destName', 'destCategory'] as const) expect(moved[k], k).toBeUndefined();
    expect(dropStaleAirport({ ...picked, origin: 'ICN' }).destName).toBeUndefined();
    expect(dropStaleAirport({ ...picked, service: 'day_tour' }).destName).toBeUndefined();
    expect(dropStaleAirport({ ...picked, ...MYEONGDONG } as WizardState).destAirport).toBe('ICN_T1');
    // 손님이 주소로 친 공항은 전처럼 그대로다.
    const typed = trip({ ...TYPED_T1(), origin: 'BUS_METRO' });
    expect(dropStaleAirport(typed)).toBe(typed);
  });

  it('실제로 1단계에서 부산을 누르면 요약에서도 공항이 사라진다', async () => {
    const { container } = open({ ...TYPED_T1(), destAirport: 'ICN_T1' }, 1);
    expect(container.textContent).toContain('Incheon International Airport Terminal 1');
    fireEvent.click(await waitFor(() => { const el = container.querySelector('[data-origin-code="BUS_METRO"]'); expect(el).toBeTruthy(); return el!; }));
    await waitFor(() => expect(container.textContent).not.toContain('Incheon International Airport Terminal 1'));
  });

  it('다른 도시 카드를 누르거나 주소를 바꾸면 공항 표시가 함께 지워진다', () => {
    const state = trip({ ...TYPED_T1(), destAirport: 'ICN_T1' });
    const { container, patch } = cards(state);
    expect(within(container).queryByText(/Price available/)).toBeNull();
    fireEvent.click(card(container, 'SOKCHO'));
    expect(patch.mock.calls[0][0]).toMatchObject({ destinationKey: 'SOKCHO' });
    expect(patch.mock.calls[0][0]).toHaveProperty('destAirport', undefined);
    fireEvent.click(within(container).getByRole('button', { name: /Change/ }));
    expect(patch.mock.calls[1][0]).toHaveProperty('destAirport', undefined);
  });

  it('이어하기 저장본에는 남기지 않는다 (주소로 고른 곳과 같은 규칙)', () => {
    const draft = charterDraft(trip({ ...TYPED_T1(), destAirport: 'ICN_T1' }), 5);
    expect(draft.step).toBe(3);
    expect(Object.keys(draft.state).filter((k) => k.startsWith('dest'))).toEqual([]);
  });
});

function TYPED_T1(): Partial<WizardState> {
  const a = airportAddress('ICN_T1', 'en')!;
  return { destinationCustom: a.address, destName: a.name, destAddress: a.address, destLat: a.lat, destLng: a.lng, destCategory: a.category };
}
