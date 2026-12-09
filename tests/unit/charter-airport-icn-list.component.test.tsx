// @vitest-environment jsdom
/**
 * 인천(ICN) 출발 공항 픽업 목록에서 다른 공항 픽업 상품 4개를 건너뛴다 (2026-12-09 묶음 2 — 7번).
 * 가격표(pricing_spec.json)는 안 바뀐다 — 화면 목록만.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { Step3Destination } from '../../src/components/charter/Step3Destination';
import { AIRPORT_PRODUCT_ORIGIN, ICN_HIDDEN_AIRPORT_KEYS } from '../../src/components/charter/destinationOrigins';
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

// 2026-12-09 독립 검토 "꼭 1": 인천 상품을 고른 뒤 출발지를 김포로 바꾸면 선택이 남아 인천 값으로 결제됐다.
// 결제 서버는 키로만 값을 정하고 출발지를 안 본다 → 3단계 화면이 유일한 막이다.
function patchAfterRender(state: Record<string, unknown>) {
  const patch = vi.fn();
  const { unmount } = render(
    <Step3Destination
      state={{ service: 'airport_transfer', ...state } as unknown as WizardState}
      patch={patch}
      language="en"
    />,
  );
  unmount();
  return patch;
}

describe('고른 공항 픽업 상품과 출발지가 어긋난 경우', () => {
  it('인천 상품(seoul-central)을 고른 채 다른 출발지로 바뀌면 선택을 지운다', () => {
    for (const origin of ['GMP', 'PUS', 'CJU', 'SEL_METRO', 'CUSTOM']) {
      expect(patchAfterRender({ origin, destinationKey: 'seoul-central' }), origin)
        .toHaveBeenCalledWith({ destinationKey: undefined });
    }
  });

  it('다른 공항 상품을 고른 채 인천·엉뚱한 공항으로 바뀌어도 지운다', () => {
    for (const [origin, key] of [['ICN', 'gimpo-seoul-central'], ['PUS', 'gimpo-seoul-central'], ['GMP', 'busan-metro'], ['ICN', 'jeju-metro']]) {
      expect(patchAfterRender({ origin, destinationKey: key }), `${origin} ${key}`)
        .toHaveBeenCalledWith({ destinationKey: undefined });
    }
  });

  it('그 공항 것인 상품은 남긴다 (김포 목록에 카드가 없어도 맞는 선택이다)', () => {
    for (const [origin, key] of [
      ['ICN', 'seoul-central'], ['GMP', 'gimpo-seoul-central'], ['GMP', 'gimpo-seoul-gangnam'],
      ['PUS', 'busan-metro'], ['CJU', 'jeju-metro'],
    ]) {
      expect(patchAfterRender({ origin, destinationKey: key }), `${origin} ${key}`).not.toHaveBeenCalled();
    }
  });

  it('거리표 목록에서 고른 카드 · 주소 검색으로 정한 것 · 출발지가 아직 없는 경우는 건드리지 않는다', () => {
    expect(patchAfterRender({ origin: 'GMP', destinationKey: 'SEL_METRO' })).not.toHaveBeenCalled();
    expect(patchAfterRender({
      origin: 'GMP', destinationKey: 'seoul-central', destinationCustom: 'Lotte Hotel Seoul', destLat: 37.56, destLng: 126.98,
    })).not.toHaveBeenCalled();
    expect(patchAfterRender({ destinationKey: 'seoul-central' })).not.toHaveBeenCalled();
  });

  it('잠금: 공항별 상품 표의 키 = 인천 목록에서 숨기는 키, 표에 없는 가격표 키는 인천 상품이다', () => {
    expect(Object.keys(AIRPORT_PRODUCT_ORIGIN).sort()).toEqual([...ICN_HIDDEN_AIRPORT_KEYS].sort());
    for (const origin of Object.values(AIRPORT_PRODUCT_ORIGIN)) expect(['GMP', 'PUS', 'CJU']).toContain(origin);
  });
});
