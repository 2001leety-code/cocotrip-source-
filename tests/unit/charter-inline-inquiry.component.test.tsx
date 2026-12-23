// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAILY_TOUR_PRICES } from '../../src/data/charterPricing';
import { charterUsdFromKrw } from '../../src/lib/charterUsd';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';

void React;

const languageState = vi.hoisted(() => ({ value: 'ko' }));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({ user: { email: 'owner@example.com' } }),
}));

vi.mock('../../src/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: languageState.value, t: { planner: {} } }),
}));

interface MockOption {
  productType: string;
  label: string;
  priceKRW: number;
  expectedUSD?: number;
  detail?: string;
}

vi.mock('../../src/pages/PlanDetailPage/components/ads/InlineBookingCard', () => ({
  InlineBookingCard: (props: { title: string; subtitle: string; options: MockOption[] }) => (
    <div data-testid="inline-booking-card">
      <span data-testid="inline-title">{props.title}</span>
      <span data-testid="inline-subtitle">{props.subtitle}</span>
      {props.options.map((option) => (
        <span
          key={option.productType}
          data-testid={`option-${option.productType}`}
          data-price={String(option.priceKRW)}
          data-expected-usd={String(option.expectedUSD || '')}
        >
          {option.label} · {option.detail}
        </span>
      ))}
    </div>
  ),
}));

vi.mock('../../src/pages/PlanDetailPage/components/ads/CharterInquireModal', () => ({
  CharterInquireModal: (props: {
    open: boolean;
    tourKey: string;
    quotedKRW: number;
    hours: number;
    planId: string;
  }) => props.open ? (
    <div
      data-testid="charter-inquiry-modal"
      data-tour-key={props.tourKey}
      data-price={String(props.quotedKRW)}
      data-hours={String(props.hours)}
      data-plan-id={props.planId}
    />
  ) : null,
}));

const { CharterInlineAd } = await import(
  '../../src/pages/PlanDetailPage/components/ads/CharterInlineAd'
);
const { CharterBanner } = await import(
  '../../src/pages/PlanDetailPage/components/ads/CharterBanner'
);

function planWithStop(stop: Record<string, string>): PlanDocument {
  return {
    itinerary: {
      days: [{ day: 1, theme: 'sample', stops: [stop] }],
    },
  };
}

beforeEach(() => {
  languageState.value = 'ko';
});

afterEach(() => {
  cleanup();
});

describe('실제 노출 차터 카드 가격 정본', () => {
  it('서울 출발 경주 화면가는 정본 ₩630,000이고 서버 대조 USD도 함께 넘긴다', () => {
    render(<CharterInlineAd region="gyeongju" planId="plan-gj" />);
    const option = screen.getByTestId('option-charter_gyeongju_seoul');
    expect(option.getAttribute('data-price')).toBe(String(DAILY_TOUR_PRICES['gyeongju-day'].priceKRW));
    expect(option.getAttribute('data-price')).toBe('630000');
    expect(option.getAttribute('data-expected-usd')).toBe(String(charterUsdFromKrw(630000)));
    expect(screen.getByTestId('inline-subtitle').textContent).toContain('10시간/일');
  });

  it('부산은 busan-day 정본 키의 ₩450,000·10시간을 사용한다', () => {
    render(<CharterInlineAd region="busan" planId="plan-busan" />);
    const option = screen.getByTestId('option-charter_busan');
    expect(option.getAttribute('data-price')).toBe(String(DAILY_TOUR_PRICES['busan-day'].priceKRW));
    expect(option.textContent).toContain('10시간');
  });

  it.each([
    ['慶州', 'option-charter_gyeongju_seoul'],
    ['庆州', 'option-charter_gyeongju_seoul'],
    ['全州', 'option-charter_jeonju'],
    ['江陵', 'option-charter_gangneung'],
    ['ソウル', 'option-charter_seoul_city'],
    ['首尔', 'option-charter_seoul_city'],
  ])('번역된 주 지역 %s도 같은 가격표 상품으로 연결한다', (region, optionTestId) => {
    render(<CharterInlineAd region={region} planId="localized-region" />);
    expect(screen.getByTestId(optionTestId)).toBeTruthy();
  });

  it.each(['済州', '济州'])('지원 가격표가 없는 번역 지역 %s에는 서울 상품을 임의 노출하지 않는다', (region) => {
    render(<CharterInlineAd region={region} planId="unsupported-localized-region" />);
    expect(screen.queryByTestId('inline-booking-card')).toBeNull();
  });
});

// 값은 좌표로만 정한다(api/_shared/plan-tour-card.js).
const at = (lat: number, lng: number) => ({ name: 'spot', lat, lng });
const SEOUL_HOTEL = at(37.5636, 126.985);
const PALACE = at(37.5796, 126.977);
const NAMI = at(37.7915, 127.5251);
const HAEUNDAE = at(35.1601, 129.1603);
const BULGUKSA = at(35.7903, 129.3319);
const planOf = (stops: unknown[], input: Record<string, unknown> = { regions: ['Seoul'] }) => (
  { input, itinerary: { days: [{ day: 1, theme: 'day', stops }] } } as unknown as PlanDocument
);

describe('실제 노출 차터 카드 문의 연결', () => {
  it('플랜 추천을 보여주고 클릭하면 서버 검증용 키·가격으로 모달을 연다', () => {
    const plan = planOf([SEOUL_HOTEL, PALACE]);
    render(<CharterInlineAd region="seoul" planId="plan-seoul" plan={plan} />);

    fireEvent.click(screen.getByRole('button', { name: '이 일정으로 견적 문의' }));
    const modal = screen.getByTestId('charter-inquiry-modal');
    expect(modal.getAttribute('data-tour-key')).toBe('seoul-city');
    expect(modal.getAttribute('data-price')).toBe('350000');
    expect(modal.getAttribute('data-hours')).toBe('8');
    expect(modal.getAttribute('data-plan-id')).toBe('plan-seoul');
  });

  it('부산에서 떠나는 경주 하루는 부산 출발 카드 값을 연다', () => {
    render(<CharterInlineAd region="Seoul" planId="plan-busan" plan={planOf([HAEUNDAE, BULGUKSA], { area: 'busan' })} />);

    fireEvent.click(screen.getByRole('button', { name: '이 일정으로 견적 문의' }));
    const modal = screen.getByTestId('charter-inquiry-modal');
    expect(modal.getAttribute('data-tour-key')).toBe('gyeongju-jeonju');
    expect(modal.getAttribute('data-price')).toBe('600000');
    // 위의 결제 카드에도 같은 상품이 같은 값으로 있다 (Astra a0a3ccba 2번)
    expect(screen.getByTestId('option-charter_gyeongju').getAttribute('data-price')).toBe('600000');
  });

  it.each([['ko', '개별 견적'], ['en', 'Custom quote'], ['ja', '個別見積もり'], ['zh', '单独报价']])('%s: 확실하지 않은 일정은 값 대신 "%s"라고 적고 문의를 받는다', (language, text) => {
    languageState.value = language;
    const { container } = render(<CharterInlineAd region="seoul" planId="plan-mixed" plan={planOf([SEOUL_HOTEL, HAEUNDAE])} />);
    const section = container.querySelector('section')!;
    expect(section.textContent).toContain(text);
    expect(section.textContent).not.toContain('₩');
    fireEvent.click(section.querySelector('button')!);
    const modal = screen.getByTestId('charter-inquiry-modal');
    expect(modal.getAttribute('data-tour-key')).toBe('');
    expect(modal.getAttribute('data-price')).toBe('0');
  });

  it.each([
    ['ko', '이 일정으로 견적 문의'],
    ['en', 'Request a quote for this plan'],
    ['ja', 'この日程で見積もりを依頼'],
    ['zh', '按此行程申请报价'],
  ])('%s 문의 버튼이 읽을 수 있는 문구와 44px 터치 높이를 가진다', (language, buttonLabel) => {
    languageState.value = language;
    const plan = planOf([SEOUL_HOTEL, PALACE]);
    render(<CharterInlineAd region="seoul" planId="plan-lang" plan={plan} />);
    const button = screen.getByRole('button', { name: buttonLabel });
    expect(button.className).toContain('min-h-[44px]');
  });

  it('플랜이 없거나 8명부터는 스타리아 문의 값을 보이지 않는다', () => {
    const view = render(<CharterInlineAd region="seoul" planId="none" />);
    expect(view.container.querySelector('section')).toBeNull();
    view.unmount();
    render(<CharterInlineAd region="seoul" planId="eight" defaultPax={8} plan={planOf([SEOUL_HOTEL, PALACE])} />);
    expect(screen.queryByRole('button', { name: '이 일정으로 견적 문의' })).toBeNull();
  });
});

describe('전체 차터 배너 문의 연결', () => {
  const open = (plan: PlanDocument) => {
    const view = render(<CharterBanner days={plan.itinerary!.days!} plan={plan} />);
    const text = view.container.textContent || '';
    fireEvent.click(screen.getByRole('button', { name: /Request quote in-app/ }));
    return { text, modal: screen.getByTestId('charter-inquiry-modal') };
  };

  it('서울 호텔에서 가는 남이섬은 근교 값을, 어느 날의 값인지와 함께 보인다', () => {
    const { text, modal } = open(planOf([SEOUL_HOTEL, NAMI, SEOUL_HOTEL], { regions: ['ソウル'] }));
    expect(text).toContain('₩343,200');
    expect(text).toContain('Day 1');
    expect(modal.getAttribute('data-tour-key')).toBe('seoul-suburb');
  });

  it('확실하지 않은 일정도 배너는 남고 값 없이 문의를 받는다', () => {
    languageState.value = 'ko';
    const { text, modal } = open(planOf([SEOUL_HOTEL, { name: '좌표 없는 곳' }]));
    expect(text).toContain('개별 견적');
    expect(text).not.toContain('₩');
    expect(modal.getAttribute('data-tour-key')).toBe('');
  });

  it('차터 상품이 없는 제주 일정에는 전처럼 배너가 없다', () => {
    const plan = planOf([at(33.499, 126.531)], { regions: ['제주'] });
    const { container } = render(<CharterBanner days={plan.itinerary!.days!} plan={plan} />);
    expect(container.textContent).toBe('');
  });
});
