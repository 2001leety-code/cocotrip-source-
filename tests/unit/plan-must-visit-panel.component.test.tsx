// @vitest-environment jsdom
/**
 * 꼭 갈 곳 1차 A6 (2026-12-09) — 일정 화면 "꼭 갈 곳" 칸.
 * 한글 이름·한글 주소·지도 2개 / 식이 줄은 위자드 카드와 같은 결과(우리 자료 식당 + 할랄 → 노란 줄) /
 * 옛 일정·빈 목록·깨진 값 → 칸 없음 / 이름은 글자로만.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MustVisitPanel } from '../../src/pages/PlanDetailPage/components/MustVisitPanel';
import { mustVisitDietLine } from '../../src/components/WizardForm/mustVisitDietLine';
import ko from '../../src/i18n/locales/ko.json';
import en from '../../src/i18n/locales/en.json';
import ja from '../../src/i18n/locales/ja.json';
import zh from '../../src/i18n/locales/zh.json';
import type { MustVisitPlace } from '../../src/pages/PlannerPage/lib/mustVisitPlaces';

afterEach(cleanup);
void React;

const DICTS = { ko, en, ja, zh } as unknown as Record<string, { planner: Record<string, string> }>;
const P = DICTS.ko.planner;
const place = (o: Partial<MustVisitPlace> = {}): MustVisitPlace => ({
  id: 'naver:1', name: 'Onion Anguk', nameKo: '어니언 안국', category: '카페,디저트', address: '서울 종로구 계동길 5',
  lat: 37.578, lng: 126.986, city: 'seoul', source: 'naver', ...o,
});
const input = (mustVisitPlaces: unknown, extra: Record<string, unknown> = {}) => ({ planner_intent_v1: { mustVisitPlaces }, ...extra });

describe('칸 내용', () => {
  it('2곳 → 이름, 한글 이름, 한글 주소, 지도 열기 2개씩(한글은 주소 글자로 바뀜)', () => {
    const second = place({ id: 'naver:2', name: 'Bukchon Hanok Village', nameKo: '북촌한옥마을', address: '서울 종로구 계동길 37', category: '관광명소', lat: 37.582, lng: 126.983 });
    render(<MustVisitPanel p={P} input={input([place(), second])} />);
    const items = screen.getAllByTestId('must-visit-panel-item');
    expect(items).toHaveLength(2);
    const first = within(items[0]);
    expect(first.getByText('Onion Anguk')).toBeTruthy();
    expect(first.getByText('어니언 안국').getAttribute('lang')).toBe('ko');
    expect(first.getByText('서울 종로구 계동길 5').getAttribute('lang')).toBe('ko');
    const links = first.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      `https://map.naver.com/p/search/${encodeURIComponent('어니언 안국')}`,
      'https://www.google.com/maps?q=37.578,126.986',
    ]);
    expect(links[0].getAttribute('href')).toContain('%EC%96%B4%EB%8B%88%EC%96%B8');
    // .ec-night .ec-btn(44) 에 지지 않게 인라인 48 (A8 실측에서 44 로 나왔던 것)
    expect(links.map((a) => a.style.minHeight)).toEqual(['48px', '48px']);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
    }
    expect(within(items[1]).getByText('북촌한옥마을')).toBeTruthy();
  });

  it('한글 이름이 없으면 그 줄을 빼고, 네이버 지도는 주소로 찾는다', () => {
    render(<MustVisitPanel p={P} input={input([place({ nameKo: '' })])} />);
    const item = screen.getByTestId('must-visit-panel-item');
    expect(item.querySelectorAll('[lang="ko"]')).toHaveLength(1);
    expect(within(item).getAllByRole('link')[0].getAttribute('href')).toBe(`https://map.naver.com/p/search/${encodeURIComponent('서울 종로구 계동길 5')}`);
  });

  it('머리와 "이번 일정표에는 넣지 않았어요" 뜻의 설명', () => {
    render(<MustVisitPanel p={P} input={input([place()])} />);
    expect(screen.getByRole('heading', { name: P.mustVisitReviewLabel })).toBeTruthy();
    expect(screen.getByText(P.mustVisitPanelDesc)).toBeTruthy();
    expect(P.mustVisitPanelDesc).toContain('이번 일정표에는 넣지 않았어요');
  });
});

describe('식이 줄 — 위자드 카드와 같은 함수·같은 문구', () => {
  const ours = place({ id: 'food:x', source: 'our_data', name: 'Eid Halal Korean Food', nameKo: '이드 할랄 코리안 푸드', category: '음식점>한식' });
  const pork = place({ id: 'naver:7', name: 'Hanam Pig House', nameKo: '하남돼지집', category: '음식점>한식', lat: 37.5 });
  const unknown = place({ id: 'naver:8', name: 'Somewhere', nameKo: '어딘가', category: '', lat: 37.51 });

  it.each(Object.keys(DICTS))('%s: 할랄 일정 → 모르는 곳·우리 자료 식당 = 노란 줄, 하남돼지집 = 맞지 않는 곳 줄', (lang) => {
    const p = DICTS[lang].planner;
    render(<MustVisitPanel p={p} input={input([unknown, ours, pork], { dietary: ['Seafood', 'Halal'], dietaryRestrictions: ['Halal'] })} />);
    const unverified = screen.getAllByTestId('must-visit-panel-diet-unverified');
    expect(unverified).toHaveLength(2);
    expect(unverified[1].textContent).toBe(mustVisitDietLine(p, ours, ['Seafood', 'Halal', 'Halal'])?.text);
    expect(screen.getAllByTestId('must-visit-panel-diet-conflict')).toHaveLength(1);
    expect(screen.getByTestId('must-visit-panel-diet-conflict').textContent).toContain(p.dietaryRestrictionHalal);
    // 운영자 2026-12-10: 안 맞음만 굵게 + 경고 아이콘(읽기 도구에서 숨김). 문구는 그대로, 확인 못 함은 그대로.
    const conflict = screen.getByTestId('must-visit-panel-diet-conflict');
    expect(conflict.className).toContain('font-semibold');
    expect(conflict.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(conflict.textContent).toBe(mustVisitDietLine(p, pork, ['Seafood', 'Halal', 'Halal'])?.text);
    for (const u of unverified) {
      expect(u.className).not.toContain('font-semibold');
      expect(u.querySelector('svg')).toBeNull();
    }
  });

  it('식이 없는 일정 → 줄 없음', () => {
    render(<MustVisitPanel p={P} input={input([unknown, pork])} />);
    expect(screen.queryByTestId('must-visit-panel-diet-unverified')).toBeNull();
    expect(screen.queryByTestId('must-visit-panel-diet-conflict')).toBeNull();
  });
});

describe('칸이 안 그려지는 경우 — 화면이 고치기 전과 같다', () => {
  it.each([
    ['칸 없는 옛 일정', { regions: ['seoul'] }],
    ['input 없음', undefined],
    ['빈 목록', input([])],
    ['깨진 값(글자)', input('junk')],
    ['깨진 값(모양 틀림)', input([{ id: 1 }, null])],
    ['planner_intent_v1 가 글자', { planner_intent_v1: 'x' }],
  ])('%s', (_l, inp) => {
    const { container } = render(<MustVisitPanel p={P} input={inp} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('이름·주소는 글자로만', () => {
  it('<script>·줄바꿈이 든 이름 → 글자 그대로, 요소로 안 바뀐다', () => {
    const evil = place({ name: '<script>alert(1)</script>\nX', nameKo: '<img src=x onerror=alert(1)>', address: '서울\n종로' });
    const { container } = render(<MustVisitPanel p={P} input={input([evil])} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });
});
