// @vitest-environment jsdom
// 일정 화면의 날짜별 차 카드는 아이까지 센 인원으로 값을 보인다 — 어른 6 + 아이 2 = 8명에게 스타리아 한 대 값을 보이지 않게(Astra 4회차).
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CharterCTA } from '../../src/pages/PlanDetailPage/components/CharterCTA';
import { buildPlanInquiryContext } from '../../api/_shared/inquiry-quote.js';
import type { PlanDay, PlanDocument } from '../../src/pages/PlanDetailPage/types';

void React;
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko', t: { planner: {} } }) }));
vi.mock('../../src/pages/PlanDetailPage/lib/transitVsCharter', async (original) => ({ ...await original<object>(), isTransitVsCharterEnabled: () => true })); // 비교 카드 스위치 켬

const day = { day: 1, city: 'Seoul', stops: [{ name_ko: 'N서울타워', transit_from_prev: { method: 'subway', est_min: 130 } }] } as unknown as PlanDay;
const show = (input: object, only: PlanDay = day) => {
  const { container } = render(<CharterCTA day={only} plan={{ input: { regions: ['Seoul'], ...input } } as unknown as PlanDocument} />);
  const href = container.querySelector('a')!.getAttribute('href')!;
  return { text: container.textContent || '', pax: new URL(href, 'https://x').searchParams.get('pax') };
};

describe('날짜별 차 카드의 인원', () => {
  afterEach(cleanup);

  it.each([[{ adults: 6, children: 2 }], [{ adults: 8 }], [{ pax: 8, adults: 6 }]])('8명 %j: 스타리아 값이 어느 카드에도 없고 링크는 8명으로 연다', (input) => {
    const { text, pax } = show(input);
    expect(text).not.toContain('350,000');
    expect(pax).toBe('8');
  });

  it('7명까지는 추천 카드와 비교 카드가 같은 값을 보이고, 인당 값은 아이까지 나눈다', () => {
    const { text } = show({ adults: 4, children: 1 });
    expect(text.match(/350,000/g)).toHaveLength(2);
    expect(text).toContain('70,000');
  });

  it('여러 투어가 섞인 날은 비교 카드도 값을 보이지 않는다', () => {
    const mixed = { ...day, stops: [...(day.stops || []), { name: '임진각' }] } as unknown as PlanDay;
    expect(show({ adults: 2 }, mixed).text).not.toMatch(/\d{3},\d{3}/);
  });

  it('문의에 함께 적는 인원도 아이까지 센다', () => {
    const pax = (input: object) => buildPlanInquiryContext({ input }).pax;
    expect([pax({ adults: 6, children: 2 }), pax({ adults: 2 }), pax({ pax: 5, adults: 3 }), pax({})]).toEqual([8, 2, 5, null]);
  });
});
