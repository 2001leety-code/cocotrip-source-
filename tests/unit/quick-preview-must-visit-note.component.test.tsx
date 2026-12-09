// @vitest-environment jsdom
/**
 * 꼭 갈 곳 1차 A5 (2026-12-09) — 무료 미리보기 아래 결제 전 한 줄 + 확인 화면.
 * 꼭 갈 곳이 있으면 "이번 일정표에는 넣지 않고…" 줄이 있고, 0곳이면 줄이 없다. 4개 언어 모두 "넣지 않는다" 뜻.
 * 확인 화면은 식이를 곳마다 다시 판정한다(우리 자료 식당 + 할랄 → 노란 줄).
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MustVisitPreviewNote } from '../../src/pages/PlannerPage/components/MustVisitPreviewNote';
import { WizardStep3Review } from '../../src/components/WizardForm/WizardStep3Review';
import ko from '../../src/i18n/locales/ko.json';
import en from '../../src/i18n/locales/en.json';
import ja from '../../src/i18n/locales/ja.json';
import zh from '../../src/i18n/locales/zh.json';
import type { MustVisitPlace } from '../../src/pages/PlannerPage/lib/mustVisitPlaces';

afterEach(cleanup);
void React;

const DICTS = { ko, en, ja, zh } as unknown as Record<string, { planner: Record<string, string> }>;
const NOT_ADDED = { ko: '넣지 않고', en: "aren't added", ja: '入れず', zh: '不会加进' } as const;
const NOT_ADDED_RE = { ko: /넣지 않/, en: /(aren't|won't be) added/, ja: /入れ(ず|ません)/, zh: /不会加进/ } as const;
const place = (o: Partial<MustVisitPlace> = {}): MustVisitPlace => ({
  id: 'naver:1', name: 'Onion Anguk', nameKo: '어니언 안국', category: '카페', address: '서울 종로구', lat: 37.578, lng: 126.986, city: 'seoul', source: 'naver', ...o,
});

describe('미리보기 아래 한 줄', () => {
  it.each(Object.keys(NOT_ADDED))('%s: 2곳 → 곳 수와 "넣지 않는다" 뜻, 0곳 → 줄 없음', (lang) => {
    const p = DICTS[lang].planner;
    const { unmount } = render(<MustVisitPreviewNote p={p} count={2} />);
    const text = screen.getByTestId('quick-preview-must-visit-note').textContent || '';
    expect(text).toContain('2');
    expect(text).toContain(NOT_ADDED[lang as keyof typeof NOT_ADDED]);
    unmount();
    render(<MustVisitPreviewNote p={p} count={0} />);
    expect(screen.queryByTestId('quick-preview-must-visit-note')).toBeNull();
  });

  it('4개 언어 안내 문구에 "일정에 넣어 드려요" 뜻이 없다', () => {
    for (const lang of Object.keys(NOT_ADDED)) {
      const p = DICTS[lang].planner;
      for (const key of ['mustVisitPreviewNote', 'mustVisitNotInPlanNote', 'linkPlacesDesc']) {
        expect(p[key], `${lang}.${key}`).toMatch(NOT_ADDED_RE[lang as keyof typeof NOT_ADDED_RE]);
        expect(p[key]).not.toMatch(/넣어 드려요|will be added|追加します|(?<!不)会加进/);
      }
    }
  });

  it('PlannerPage 가 제출 값(lastValues)의 곳 수로 그린다 — usePlannerHandlers 는 손대지 않는다', () => {
    const src = readFileSync('src/pages/PlannerPage/index.tsx', 'utf8');
    expect(src).toMatch(/<MustVisitPreviewNote[\s\S]*?count=\{lastValues\.current\?\.mustVisitPlaces\?\.length \|\| 0\}/);
  });
});

describe('확인 화면', () => {
  const p = (ko as unknown as { planner: Record<string, string> }).planner;
  const renderReview = (mustVisitPlaces: MustVisitPlace[], dietaryRestrictions: string[] = []) =>
    render(<WizardStep3Review p={p} language="ko" mustVisitPlaces={mustVisitPlaces} dietaryRestrictions={dietaryRestrictions}
      cityKeys={['seoul']} onEditStep={() => {}} onGenerate={() => {}} />);

  it('1곳 이상 → 이름 줄 + "이번 일정표에는 넣지 않고…" 안내', () => {
    renderReview([place(), place({ id: 'n:2', name: 'Bukchon', lat: 37.58 })]);
    expect(screen.getByText('Onion Anguk, Bukchon')).toBeTruthy();
    expect(screen.getByTestId('review-must-visit-note').textContent).toBe(p.mustVisitNotInPlanNote);
  });

  it('0곳 → 줄도 안내도 없다', () => {
    renderReview([]);
    expect(screen.queryByText(p.mustVisitReviewLabel)).toBeNull();
    expect(screen.queryByTestId('review-must-visit-note')).toBeNull();
  });

  it('식이를 나중에 골라도 곳마다 다시 판정: 우리 자료 식당 + 할랄 → 노란 줄, 하남돼지집 + 할랄 → 맞지 않는 곳 줄', () => {
    const ours = place({ id: 'food:x', source: 'our_data', name: 'Eid Halal Korean Food', nameKo: '이드 할랄 코리안 푸드', category: '음식점>한식' });
    const pork = place({ id: 'naver:7', name: 'Hanam Pig House', nameKo: '하남돼지집', category: '음식점>한식', lat: 37.5 });
    renderReview([ours, pork], ['Halal']);
    expect(screen.getAllByTestId('review-must-visit-diet-unverified')[0].textContent).toContain('Eid Halal Korean Food');
    expect(screen.getAllByTestId('review-must-visit-diet-conflict')[0].textContent).toContain('Hanam Pig House');
    // 운영자 2026-12-10: 안 맞음만 굵게 + 경고 아이콘(읽기 도구에서 숨김). 확인 못 함은 그대로.
    const conflict = screen.getByTestId('review-must-visit-diet-conflict');
    expect(conflict.className).toContain('font-semibold');
    expect(conflict.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const unverified = screen.getByTestId('review-must-visit-diet-unverified');
    expect(unverified.className).not.toContain('font-semibold');
    expect(unverified.querySelector('svg')).toBeNull();
  });

  it('식이 없음 → 식이 줄 없음', () => {
    renderReview([place()]);
    expect(screen.queryByTestId('review-must-visit-diet-unverified')).toBeNull();
    expect(screen.queryByTestId('review-must-visit-diet-conflict')).toBeNull();
  });
});
