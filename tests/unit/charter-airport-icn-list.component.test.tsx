// @vitest-environment jsdom
/**
 * 인천(ICN) 출발 공항 픽업 목록에서 다른 공항 픽업 상품 4개를 건너뛴다 (2026-12-09 묶음 2 — 7번).
 * 가격표(pricing_spec.json)는 안 바뀐다 — 화면 목록만.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { ICN_HIDDEN_AIRPORT_KEYS, Step3Destination } from '../../src/components/charter/Step3Destination';
import type { WizardState } from '../../src/components/charter/types';
import { AIRPORT_TRANSFER_PRICES } from '../../src/data/charterPricing';

function shownKeys(origin: string): string[] {
  const { container, unmount } = render(
    <Step3Destination
      state={{ origin, service: 'airport_transfer' } as unknown as WizardState}
      patch={vi.fn()}
      language="en"
    />,
  );
  const keys = Array.from(container.querySelectorAll('[data-testid="charter-destination-card"]'))
    .map((el) => el.getAttribute('data-destination-key') || '');
  unmount();
  return keys;
}

describe('인천 출발 공항 목록', () => {
  it('다른 공항 픽업 4개(busan-metro·gimpo-seoul-central·gimpo-seoul-gangnam·jeju-metro)가 없다', () => {
    const keys = shownKeys('ICN');
    for (const hidden of ['busan-metro', 'gimpo-seoul-central', 'gimpo-seoul-gangnam', 'jeju-metro']) {
      expect(keys).not.toContain(hidden);
    }
    expect(ICN_HIDDEN_AIRPORT_KEYS).toHaveLength(4);
  });

  it('인천에서 쓰는 상품(seoul-central·busan 직행 등)은 그대로 있다', () => {
    const keys = shownKeys('ICN');
    expect(keys).toContain('seoul-central');
    expect(keys).toContain('busan');
    expect(keys).toHaveLength(Object.keys(AIRPORT_TRANSFER_PRICES).length - ICN_HIDDEN_AIRPORT_KEYS.length);
  });

  it('잠금: 영어 이름에 "pickup)" 이 든 상품은 전부 숨김 목록에 있다 (새 공항 상품이 섞이면 이 시험이 깨진다)', () => {
    for (const [key, item] of Object.entries(AIRPORT_TRANSFER_PRICES)) {
      if (/pickup\)/i.test(item.en)) expect(ICN_HIDDEN_AIRPORT_KEYS, key).toContain(key);
    }
    for (const key of ICN_HIDDEN_AIRPORT_KEYS) expect(AIRPORT_TRANSFER_PRICES[key], key).toBeTruthy();
  });

  it('다른 공항(GMP) 출발 목록은 거리표에서 만들어져 이 걸러내기와 상관없다', () => {
    const keys = shownKeys('GMP');
    for (const hidden of ICN_HIDDEN_AIRPORT_KEYS) expect(keys).not.toContain(hidden);
  });
});
