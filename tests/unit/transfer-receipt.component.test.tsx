// @vitest-environment jsdom
/**
 * TransferReceipt 영수증 컴포넌트 렌더 가드.
 * 2026-06-05 통일: 4-tier(톨 포함). SEL_METRO→BUSAN 은 2026-12-23 부터 실제 도로 396.4km × 1,470 = 580,000.
 * 2026-06-30 staria 7인 캡틴 +33,000 정액: 편도 tripBase=613,000 ×0.95=582,350 / 왕복 tripBase=1,193,000 ×0.9=1,073,700.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { TransferReceipt } from '../../src/components/charter/TransferReceipt';
import { MultiDayReceipt } from '../../src/components/charter/MultiDayReceipt';

void React;

describe('TransferReceipt — 편도/왕복 영수증 표시', () => {
  const SAME_DAY: Record<'ko' | 'en' | 'ja' | 'zh', string> = {
    ko: '배차가 확정되는 대로 안내드립니다.',
    en: 'We’ll let you know as soon as your driver is confirmed.',
    ja: '配車が確定次第、お知らせします。',
    zh: '车辆安排确认后，我们会立即通知您。',
  };
  const EXCLUDED: Record<'ko' | 'en' | 'ja' | 'zh', string> = {
    ko: '식사·입장료',
    en: 'Meals/admission',
    ja: '食事・入場料',
    zh: '餐食·门票',
  };
  const THREE_DAY = /3일 전|3 days before|3日前|3天安排/;

  it.each(['ko', 'en', 'ja', 'zh'] as const)('%s: sameDayNotice replaces the 3-day notice; omitted keeps it; multi-day exclusions stay', (language) => {
    const transferSame = render(<TransferReceipt originKey="SEL_METRO" destKey="BUSAN" tripType="oneway" vehicle="staria" language={language} sameDayNotice={SAME_DAY[language]} />).container;
    expect(transferSame.textContent).toContain(SAME_DAY[language]);
    expect(transferSame.textContent).not.toMatch(THREE_DAY);

    const transferDefault = render(<TransferReceipt originKey="SEL_METRO" destKey="BUSAN" tripType="oneway" vehicle="staria" language={language} />).container;
    expect(transferDefault.textContent).toMatch(THREE_DAY);
    expect(transferDefault.textContent).not.toContain(SAME_DAY[language]);

    const multiSame = render(<MultiDayReceipt originKey="SEL_METRO" destKey="BUSAN" vehicle="staria" language={language} durationDays={2} sameDayNotice={SAME_DAY[language]} />).container;
    expect(multiSame.textContent).toContain(SAME_DAY[language]);
    expect(multiSame.textContent).not.toMatch(THREE_DAY);
    expect(multiSame.textContent).toContain(EXCLUDED[language]);

    const multiDefault = render(<MultiDayReceipt originKey="SEL_METRO" destKey="BUSAN" vehicle="staria" language={language} durationDays={2} />).container;
    expect(multiDefault.textContent).toMatch(THREE_DAY);
    expect(multiDefault.textContent).not.toContain(SAME_DAY[language]);
    expect(multiDefault.textContent).toContain(EXCLUDED[language]);
  });
  it('SEL_METRO→BUSAN 편도 staria 7인 → 총액 582,350 (580,000+캡틴33,000=613,000 −5%)', () => {
    const { container } = render(
      <TransferReceipt originKey="SEL_METRO" destKey="BUSAN" tripType="oneway" vehicle="staria" language="ko" />,
    );
    const txt = container.textContent || '';
    expect(txt).toContain('582,350');
    expect(txt).toContain('613,000');  // 차량 요금 (톨·세금 포함) + 캡틴 33,000
    expect(txt).toContain('편도');
    expect(txt).toContain('$431');  // USD 고정환율 1350 정수 반올림 (582,350/1350=431.4→431) = 실제 청구가
  });

  it('왕복 staria 7인 → 총액 1,073,700 (580,000×2+캡틴33,000=1,193,000 −10%)', () => {
    const { container } = render(
      <TransferReceipt originKey="SEL_METRO" destKey="BUSAN" tripType="roundtrip" vehicle="staria" language="en" />,
    );
    const txt = container.textContent || '';
    expect(txt).toContain('1,073,700');
    expect(txt.toLowerCase()).toContain('round-trip');
  });

  it('staria_9(9인승) 편도 → 캡틴 0 = 현 staria 원가 (580,000 −5% = 551,000)', () => {
    const { container } = render(
      <TransferReceipt originKey="SEL_METRO" destKey="BUSAN" tripType="oneway" vehicle="staria_9" language="ko" />,
    );
    const txt = container.textContent || '';
    expect(txt).toContain('551,000'); // 580,000 −5% (캡틴 없음)
  });

  it('bus → null (협의)', () => {
    const { container } = render(
      <TransferReceipt originKey="SEL_METRO" destKey="BUSAN" tripType="oneway" vehicle="bus" language="en" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('매트릭스 미존재 경로 → null', () => {
    const { container } = render(
      <TransferReceipt originKey="ICN" destKey="VOID_CITY" tripType="oneway" vehicle="staria" language="en" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('4개 언어 렌더 (ko/en/ja/zh)', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
      const { container } = render(
        <TransferReceipt originKey="ICN" destKey="SEL_GANGNAM" tripType="oneway" vehicle="staria" language={lang} />,
      );
      expect((container.textContent || '').length).toBeGreaterThan(0);
    }
  });
});
