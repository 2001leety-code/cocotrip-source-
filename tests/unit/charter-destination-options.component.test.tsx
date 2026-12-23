// @vitest-environment jsdom
/**
 * 당일 투어 목록을 출발지에 맞게 거른다 (2026-12-09 묶음 2 — "나", 운영자 답 05).
 *  - busan-day = 부산 권역(PUS·BUS_METRO) / 서울 권역 5개(ICN·GMP·SEL_METRO) / gyeongju-jeonju = 부산 권역(2026-12-24 서울 출발은 경주·전주 카드로 나눔)
 *  - 그 밖의 공항 = 묶음 카드 없음 · 주소로 적은 출발(CUSTOM) = 주소로 안 권역만(모르면 0개, 개별 견적) + 카드 아랫줄에 출발 권역 · 빈 출발 = 전부
 *  - 고른 뒤 출발지를 바꿔 목록에서 사라진 카드는 선택을 지운다(주소 검색으로 정한 것은 그대로).
 * 결제 서버는 출발지를 안 본다 → 이 화면 걸러내기가 유일한 막이다. 가격 파일·결제 파일은 안 건드렸다.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { Step3Destination } from '../../src/components/charter/Step3Destination';
import { DAY_TOUR_ORIGINS, dayTourVisibleForOrigin } from '../../src/components/charter/destinationOrigins';
import type { WizardState } from '../../src/components/charter/types';
import { DAILY_TOUR_PRICES } from '../../src/data/charterPricing';
import { buildCharterCTAUrl } from '../../src/pages/PlanDetailPage/lib/charterCtaPrefill';

const ALL_TOURS = Object.keys(DAILY_TOUR_PRICES);
const SEOUL_ONLY = ['seoul-city', 'seoul-suburb', 'dmz', 'danyang-day', 'chuncheon-day', 'sokcho-day', 'gangneung-day', 'yongpyong-day', 'high1-day', 'vivaldi-day', 'gyeongju-day', 'jeonju-day'];

function renderTours(state: Partial<WizardState>, patch = vi.fn()) {
  const view = render(
    <Step3Destination
      state={{ service: 'day_tour', ...state } as WizardState}
      patch={patch}
      language="en"
    />,
  );
  const cards = Array.from(view.container.querySelectorAll('[data-testid="charter-destination-card"]'));
  const keys = cards.map((el) => el.getAttribute('data-destination-key') || '');
  const subs = cards.map((el) => el.querySelector('.charter-funnel-option-sub')?.textContent || '');
  return { ...view, keys, subs, patch };
}

describe('dayTourVisibleForOrigin (순수 함수)', () => {
  it('서울 권역 출발: 부산 출발 투어 둘은 숨김, 서울 투어는 전부 보임', () => {
    for (const origin of ['SEL_METRO', 'ICN', 'GMP']) {
      expect(dayTourVisibleForOrigin('busan-day', origin), origin).toBe(false);
      for (const k of SEOUL_ONLY) expect(dayTourVisibleForOrigin(k, origin), `${origin} ${k}`).toBe(true);
      expect(dayTourVisibleForOrigin('gyeongju-jeonju', origin), origin).toBe(false);
    }
  });

  it('부산 권역 출발(PUS·BUS_METRO): busan-day·경주전주만 보임', () => {
    for (const origin of ['BUS_METRO', 'PUS']) {
      expect(dayTourVisibleForOrigin('busan-day', origin), origin).toBe(true);
      expect(dayTourVisibleForOrigin('gyeongju-jeonju', origin), origin).toBe(true);
      for (const k of SEOUL_ONLY) expect(dayTourVisibleForOrigin(k, origin), `${origin} ${k}`).toBe(false);
    }
  });

  it('그 밖의 공항(제주 등)은 표의 투어가 전부 숨는다', () => {
    for (const origin of ['CJU', 'TAE', 'CJJ', 'MWX', 'KWJ', 'RSU', 'USN']) {
      for (const k of ALL_TOURS) expect(dayTourVisibleForOrigin(k, origin), `${origin} ${k}`).toBe(false);
    }
  });

  it('빈 출발은 전부, 권역을 모르는 CUSTOM 은 하나도 안 보인다, 표에 없는 새 투어 키는 어느 출발에서도 보인다', () => {
    for (const k of ALL_TOURS) {
      for (const origin of [undefined, '']) expect(dayTourVisibleForOrigin(k, origin), `${String(origin)} ${k}`).toBe(true);
      expect(dayTourVisibleForOrigin(k, 'CUSTOM'), k).toBe(false);
    }
    for (const origin of ['SEL_METRO', 'BUS_METRO', 'CJU', 'CUSTOM']) {
      expect(dayTourVisibleForOrigin('brand-new-tour', origin)).toBe(true);
    }
  });

  it('잠금: 가격표의 모든 당일 투어 키가 DAY_TOUR_ORIGINS 에 있다 (투어가 추가되면 여기서 정하게 된다)', () => {
    for (const k of ALL_TOURS) expect(DAY_TOUR_ORIGINS[k], k).toBeTruthy();
    for (const k of Object.keys(DAY_TOUR_ORIGINS)) expect(DAILY_TOUR_PRICES[k], k).toBeTruthy();
  });
});

describe('Step3 당일 투어 카드', () => {
  it('SEL_METRO: busan-day 없음, seoul-city·dmz 있음', () => {
    const { keys, unmount } = renderTours({ origin: 'SEL_METRO' });
    expect(keys).not.toContain('busan-day');
    expect(keys).toContain('seoul-city');
    expect(keys).toContain('dmz');
    expect(keys).toHaveLength(SEOUL_ONLY.length);
    unmount();
  });

  it('BUS_METRO: busan-day·경주전주 있음, seoul-city 없음', () => {
    const { keys, unmount } = renderTours({ origin: 'BUS_METRO' });
    expect(keys.sort()).toEqual(['busan-day', 'gyeongju-jeonju']);
    unmount();
  });

  it('제주 공항 출발: 묶음 카드 0개(주소 검색 칸만 남는다)', () => {
    const { keys, container, unmount } = renderTours({ origin: 'CJU' });
    expect(keys).toHaveLength(0);
    expect(container.querySelector('#charter-dest-autocomplete')).toBeTruthy();
    unmount();
  });

  it('CUSTOM 출발: 주소로 안 권역 카드만 보이고 아랫줄에 출발 권역이 적힌다, SEL_METRO 에는 안 적힌다', () => {
    for (const [originAddress, where, count] of [['대한민국 서울 중구 을지로 30', 'Departs from Seoul', SEOUL_ONLY.length], ['부산 해운대구', 'Departs from Busan', 2], ['대구 중구', '', 0]] as const) {
      const custom = renderTours({ origin: 'CUSTOM', originAddress });
      expect(custom.keys, originAddress).toHaveLength(count);
      for (const sub of custom.subs) expect(sub).toContain(where);
      custom.unmount();
    }

    const seoul = renderTours({ origin: 'SEL_METRO' });
    for (const s of seoul.subs) expect(s).not.toContain('Departs from');
    seoul.unmount();
  });
});

describe('주소로 적은 곳이 카드에 있으면', () => {
  // 단양은 거리표에 없어서 전에는 "따로 견적" 경고가 나왔다. 이제 카드 값이라 카드 이름으로 알린다(4개 언어).
  it.each([['ko', '단양 당일 투어'], ['en', 'Danyang Day Tour'], ['ja', '丹陽日帰りツアー'], ['zh', '丹阳一日游']] as const)('%s: 초록 안내에 %s', (language, name) => {
    const { container, unmount } = render(
      <Step3Destination
        state={{ service: 'day_tour', origin: 'SEL_METRO', destinationCustom: '충북 단양군 매포읍 삼봉로 644', destName: '도담삼봉', destAddress: '충북 단양군 매포읍 삼봉로 644', destLat: 37, destLng: 128.3 } as WizardState}
        patch={vi.fn()}
        language={language}
      />,
    );
    expect(container.querySelector('.text-emerald-300')?.textContent).toContain(name);
    expect(container.querySelector('.charter-funnel-note.text-amber-300')).toBeNull();
    unmount();
  });
});

describe('일정 상세 → 차량 예약 연결(buildCharterCTAUrl)', () => {
  // 2026-12-09 독립 검토 "꼭 2": 연결이 "서울 출발 + busan-day" 주소를 만들어 3단계에서 막다른 길이 됐다.
  it('잠금: 연결이 만드는 출발지에서 그 투어가 3단계에 보인다 (가격표의 모든 당일 투어, 스위치 ON·OFF)', () => {
    const read = (url: string) => new URLSearchParams(url.slice(url.indexOf('?') + 1));
    for (const tour of ALL_TOURS) {
      const off = read(buildCharterCTAUrl({ day: { day: 1 }, detectedTourType: tour, featureEnabled: false }).url);
      expect(dayTourVisibleForOrigin(tour, off.get('origin') || undefined), `OFF ${tour}`).toBe(true);
      const on = read(buildCharterCTAUrl({ day: { day: 1, city: 'unmapped-city' }, detectedTourType: tour, featureEnabled: true }).url);
      expect(dayTourVisibleForOrigin(tour, on.get('origin') || undefined), `ON ${tour}`).toBe(true);
    }
    for (const city of ['seoul', 'suwon', 'dmz', 'gangneung', 'pyeongchang', 'gyeongju', 'jeonju', 'busan', 'yeosu', 'daegu']) {
      const on = read(buildCharterCTAUrl({ day: { day: 1, city }, featureEnabled: true }).url);
      const key = on.get('destinationKey') || '';
      expect(key, city).not.toBe('');
      expect(dayTourVisibleForOrigin(key, on.get('origin') || undefined), `${city} → ${key}`).toBe(true);
    }
  });
});

describe('고른 뒤 출발지를 바꾼 경우', () => {
  it('고른 busan-day 가 서울 출발 목록에 없으면 선택(destinationKey)을 지운다', () => {
    const { patch, unmount } = renderTours({ origin: 'SEL_METRO', destinationKey: 'busan-day' });
    expect(patch).toHaveBeenCalledWith({ destinationKey: undefined });
    unmount();
  });

  it('목록에 있는 선택은 그대로, 주소 검색으로 정한 것(destinationCustom)은 건드리지 않는다', () => {
    const keep = renderTours({ origin: 'SEL_METRO', destinationKey: 'dmz' });
    expect(keep.patch).not.toHaveBeenCalled();
    keep.unmount();

    const custom = renderTours({
      origin: 'SEL_METRO', destinationKey: 'GYEONGJU', destinationCustom: 'Bulguksa, Gyeongju',
      destLat: 35.79, destLng: 129.33,
    });
    expect(custom.patch).not.toHaveBeenCalled();
    custom.unmount();
  });
});
