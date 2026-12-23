// @vitest-environment jsdom
/**
 * 차량 예약 화면 손질(2026-12-09 묶음 2) — 문구·표시 잠금.
 *  - 8·9명: 스프린터 범위 8~15, 상한(7)에서 안내 한 줄, 아래 안내 글의 인원은 손님 상한 함수 값.
 *  - 버스: 법 문장 없이 사실만("가이드 포함 · 차량만 예약 가능"), 상담 신청 안내.
 *  - 옵션 이름 "Picket" 이 화면에 남지 않는다.
 * 값·결제 파일은 이 시험이 건드리지 않는다.
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { Step4PaxVehicle } from '../../src/components/charter/Step4PaxVehicle';
import { CharterSeoInfo } from '../../src/components/charter/CharterSeoInfo';
import {
  BUS_INQUIRY_NOTE,
  BUS_SUMMARY_HEAD,
  recommendVehicle,
  vehiclePassengerCap,
} from '../../src/components/charter/vehicleInfo';
import type { WizardState } from '../../src/components/charter/types';
import type { Translations } from '../../src/i18n';
import { getCutoffHours } from '../../src/lib/bookingCutoff';
import ko from '../../src/i18n/locales/ko.json';
import en from '../../src/i18n/locales/en.json';
import ja from '../../src/i18n/locales/ja.json';
import zh from '../../src/i18n/locales/zh.json';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const LOCALES = { ko, en, ja, zh } as unknown as Record<(typeof LANGS)[number], { charterWizard: Record<string, string> }>;

function step4(state: Partial<WizardState>, lang: (typeof LANGS)[number] = 'en') {
  return render(<Step4PaxVehicle state={state as WizardState} patch={() => {}} language={lang} />);
}

describe('8·9명 안내 (손님 상한 7)', () => {
  it('8명부터 스프린터 추천, 9인승 손님 상한은 7', () => {
    expect(recommendVehicle(7)).toBe('staria_9');
    expect(recommendVehicle(8)).toBe('sprinter');
    expect(vehiclePassengerCap('staria_9')).toBe(7);
  });

  it('스프린터 카드는 8-15 pax (10-15 아님)', () => {
    const { container, unmount } = step4({ paxCount: 2, adultCount: 2, childCount: 0, vehicle: 'staria_9' });
    const text = container.textContent || '';
    expect(text).toContain('8-15 pax');
    expect(text).not.toContain('10-15 pax');
    unmount();
  });

  it('9인승에서 상한 7명이면 스프린터 안내 한 줄이 뜨고, 그 아래 인원이면 안 뜬다', () => {
    const full = step4({ paxCount: 7, adultCount: 7, childCount: 0, vehicle: 'staria_9' });
    const hint = full.container.querySelector('[data-testid="charter-sprinter-from-hint"]');
    expect(hint?.textContent).toContain('8');
    expect(hint?.textContent).toContain('Sprinter');
    full.unmount();

    const few = step4({ paxCount: 6, adultCount: 6, childCount: 0, vehicle: 'staria_9' });
    expect(few.container.querySelector('[data-testid="charter-sprinter-from-hint"]')).toBeNull();
    few.unmount();

    const sprinter = step4({ paxCount: 8, adultCount: 8, childCount: 0, vehicle: 'sprinter' });
    expect(sprinter.container.querySelector('[data-testid="charter-sprinter-from-hint"]')).toBeNull();
    sprinter.unmount();
  });

  // 2026-12-23: 6명(프리미엄 비즈니스)과 15명(스프린터)에서도 + 가 아무 말 없이 멈췄다.
  it.each([
    ['staria', 6, '7'],
    ['sprinter', 15, '16'],
  ] as const)('%s 상한 %i명에서 다음 차 안내가 뜬다', (vehicle, cap, next) => {
    for (const lang of LANGS) {
      const full = step4({ paxCount: cap, adultCount: cap, childCount: 0, vehicle }, lang);
      expect(full.container.querySelector('[data-testid="charter-vehicle-cap-hint"]')?.textContent, lang).toContain(next);
      full.unmount();
    }
    const few = step4({ paxCount: cap - 1, adultCount: cap - 1, childCount: 0, vehicle });
    expect(few.container.querySelector('[data-testid="charter-vehicle-cap-hint"]')).toBeNull();
    few.unmount();
  });

  it('큰 차 → 작은 차 → 큰 차: 손님이 적은 원래 인원으로 돌아온다', () => {
    function Host() {
      const [state, setState] = React.useState({ paxCount: 10, adultCount: 8, childCount: 2, vehicle: 'sprinter' } as Partial<WizardState>);
      return (<>
        <Step4PaxVehicle state={state as WizardState} patch={(p) => setState((s) => ({ ...s, ...p }))} language="en" />
        <output data-testid="now">{JSON.stringify([state.vehicle, state.adultCount, state.childCount, state.paxCount])}</output>
      </>);
    }
    const view = render(<Host />);
    const now = () => JSON.parse(view.getByTestId('now').textContent || '[]');
    const card = (text: RegExp) => Array.from(view.container.querySelectorAll('[role="group"] button')).find((b) => text.test(b.textContent || '')) as HTMLElement;
    fireEvent.click(card(/Premium Business/));
    expect(now()).toEqual(['staria', 4, 2, 6]);
    fireEvent.click(card(/Sprinter/));
    expect(now()).toEqual(['sprinter', 8, 2, 10]);
    expect(view.container.querySelector('[data-testid="charter-pax-reduced-note"]')).toBeNull();
    // 정원이 찬 작은 차에서 + 를 눌러 숫자가 그대로면, 줄었다는 안내도 원래 인원도 남는다(어른 +, 아이 +).
    fireEvent.click(card(/Premium Business/));
    const plus = Array.from(view.container.querySelectorAll('button')).filter((b) => /Increase/i.test(b.getAttribute('aria-label') || ''));
    expect(plus).toHaveLength(2);
    plus.forEach((button) => fireEvent.click(button));
    expect(now()).toEqual(['staria', 4, 2, 6]);
    expect(view.container.querySelector('[data-testid="charter-pax-reduced-note"]')?.textContent).toContain('10');
    fireEvent.click(card(/Sprinter/));
    expect(now()).toEqual(['sprinter', 8, 2, 10]);
    // 줄어든 뒤 손님이 직접 고친 인원은 그 값을 따른다.
    fireEvent.click(card(/Premium Business/));
    fireEvent.click(view.container.querySelectorAll('button')[0]);
    expect(now()).toEqual(['staria', 3, 2, 5]);
    fireEvent.click(card(/Sprinter/));
    expect(now()).toEqual(['sprinter', 3, 2, 5]);
    view.unmount();
  });

  it('작은 차로 바꿔 인원이 줄면 줄었다고 알린다', () => {
    const { container, getByRole, unmount } = step4({ paxCount: 10, adultCount: 8, childCount: 2, vehicle: 'sprinter' });
    expect(container.querySelector('[data-testid="charter-pax-reduced-note"]')).toBeNull();
    fireEvent.click(getByRole('button', { name: /^Premium Business/ }));
    const note = container.querySelector('[data-testid="charter-pax-reduced-note"]')?.textContent || '';
    expect(note).toContain('10');
    expect(note).toContain('6');
    unmount();
  });

  it.each(LANGS)('%s: 안내 한 줄에 8 과 15 가 들어 있다', (lang) => {
    const { container, unmount } = step4({ paxCount: 7, adultCount: 7, childCount: 0, vehicle: 'staria_9' }, lang);
    const text = container.querySelector('[data-testid="charter-sprinter-from-hint"]')?.textContent || '';
    expect(text).toContain('8');
    expect(text).toContain('15');
    unmount();
  });
});

describe('아래 안내 칸(CharterSeoInfo) 인원은 손님 상한을 쓴다', () => {
  it('en: up to 7 passengers · more than 7 people (9 아님)', () => {
    const { container, unmount } = render(<CharterSeoInfo language="en" t={en as unknown as Translations} />);
    const text = container.textContent || '';
    expect(text).toContain('up to 7 passengers');
    expect(text).toContain('more than 7 people');
    expect(text).not.toContain('up to 9 passengers');
    expect(text).not.toContain('more than 9 people');
    unmount();
  });

  it.each([['ko', '7명보다'], ['ja', '7名を超える'], ['zh', '超过7人']] as const)('%s: FAQ 인원이 7', (lang, needle) => {
    const { container, unmount } = render(<CharterSeoInfo language={lang} t={en as unknown as Translations} />);
    expect(container.textContent || '').toContain(needle);
    unmount();
  });
});

describe('버스 안내 — 법 문장 없이 사실만, 상담 신청', () => {
  it.each(LANGS)('%s: 가이드 문구에 법·자동 추가 말이 없다', (lang) => {
    const text = LOCALES[lang].charterWizard.legalGuideWarn;
    expect(text).not.toMatch(/법|law|法律|法定|자동 추가|auto-added|自動追加|自动添加|300,000/i);
    expect(text.length).toBeGreaterThan(20);
  });

  it('en: 차량만 예약 문구는 "driver only" 꼴, rent 말 없음', () => {
    const text = en.charterWizard.legalGuideWarn;
    expect(text).toContain('driver only');
    expect(text).not.toMatch(/rent/i);
    for (const note of [BUS_INQUIRY_NOTE.en, BUS_SUMMARY_HEAD.en]) expect(note).not.toMatch(/rent/i);
  });

  it('4단계에서 버스를 고르면 상담 안내가 뜨고, 스타리아에선 안 뜬다', () => {
    const bus = step4({ paxCount: 20, adultCount: 20, childCount: 0, vehicle: 'bus' });
    expect(bus.container.querySelector('[data-testid="charter-bus-inquiry-note"]')?.textContent).toBe(BUS_INQUIRY_NOTE.en);
    bus.unmount();
    const staria = step4({ paxCount: 2, adultCount: 2, childCount: 0, vehicle: 'staria_9' });
    expect(staria.container.querySelector('[data-testid="charter-bus-inquiry-note"]')).toBeNull();
    staria.unmount();
  });

  it('상담 안내·요약 머리글은 4개 언어가 다 있다', () => {
    for (const lang of LANGS) {
      expect(BUS_INQUIRY_NOTE[lang].length).toBeGreaterThan(10);
      expect(BUS_SUMMARY_HEAD[lang].length).toBeGreaterThan(3);
    }
  });
});

describe('작은 것들', () => {
  it('옵션 이름 "Picket" 이 en 에 남지 않는다 (4개 언어 다 값이 있다)', () => {
    expect(en.charterWizard.picket).not.toMatch(/picket/i);
    for (const lang of LANGS) expect(LOCALES[lang].charterWizard.picket.length).toBeGreaterThan(1);
  });

  it('상품이 안 정해진(null) 마감 시간은 투어와 같은 8시간', () => {
    expect(getCutoffHours(null)).toBe(8);
  });
});
