// @vitest-environment jsdom
/**
 * MoodAiBooking 주소 인식 개선 실렌더 잠금 (2026-07-04 PR1).
 *
 * MOOD 포털은 구글로그인+allowlist 게이트라 preview 실물검증 불가 → JSDOM 실렌더로 대체.
 *
 * 잠금:
 *   1. 실패 stop = 🔍 검색(주) + 주소로 확인(보조) 두 버튼 — '그냥 확인'만 있던 UX 회귀 방지.
 *   2. 🔍 검색 → /api/place-search 후보 리스트 → 선택 시 stop 해소(실패 UI 제거).
 *   3. searchGuessed stop 주소줄에 '검색추정' 배지.
 *   4. 전 stop 좌표 확보 시 /api/mood-route 실도로 경로 조회(500ms 디바운스) →
 *      예상 금액에 거리 추가요금(km) 행 반영.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterAll, describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const authFetchMock = vi.fn();
vi.mock('@/lib/authFetch', () => ({ authFetch: (...a: unknown[]) => authFetchMock(...a) }));
vi.mock('@/components/MoodRouteMap', () => ({
  MoodRouteMap: () => <div data-testid="route-map" />,
}));

import { MoodAiBooking } from '../../src/components/mood/MoodAiBooking';
import { TAP_REST } from '../../src/components/mood/moodCalm';
import { openMoodBookingAvailabilityFixture } from '../helpers/mood-booking-availability';

// 연달아 누름을 막는 짧은 쉼은 '한 건 더' 시험에서만 켠다.
// 창을 닫은 뒤 뒤로 가기 칸을 치우는 일(sheetBack)이 잠깐 뒤에 돈다. 그 전에 시험이 끝나면 없는 화면을 만져 오류로 남는다.
afterAll(async () => { await new Promise((resolve) => { setTimeout(resolve, 1_200); }); });
beforeEach(() => { TAP_REST.step = 0; TAP_REST.money = 0; });

const OPEN_BOOKING_AVAILABILITY = openMoodBookingAvailabilityFixture();

const PARSE_RESPONSE = {
  ok: true,
  serviceGuess: 'vehicle',
  hasDirector: true,
  hasAirport: true,
  truncated: false,
  stops: [
    { order: 1, label: '이사님 픽업', address: '서울 송파구 잠실로 62', lat: 37.5099, lng: 127.0872, action: 'pickup', matchedFromPlacebook: true, geocodeOk: true },
    { order: 2, label: '알촌 을지로점', address: '서울 중구 을지로 12', lat: 37.566, lng: 126.982, action: 'via', matchedFromPlacebook: false, geocodeOk: true, searchGuessed: true },
    { order: 3, label: '인천공항 터미널2', address: '', lat: null, lng: null, action: 'dropoff', matchedFromPlacebook: false, geocodeOk: false },
  ],
};

const ROUTE_RESPONSE = {
  ok: true,
  data: { km: 137, durationMin: 180, tollKRW: 6600, path: [[127, 37.5], [126.43, 37.46]], points: [] },
};

const PLACE_SEARCH_RESPONSE = {
  items: [
    { name: '인천국제공항 제2여객터미널', roadAddress: '인천 중구 제2터미널대로 446', address: '', lat: 37.4689, lng: 126.4333 },
    { name: '인천공항 T2 장기주차장', roadAddress: '인천 중구 공항로 12', address: '', lat: 37.47, lng: 126.44 },
  ],
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  authFetchMock.mockReset();
  authFetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes('mood-parse-schedule')) return { status: 200, json: async () => PARSE_RESPONSE };
    if (String(url).includes('mood-route')) return { status: 200, json: async () => ROUTE_RESPONSE };
    return { status: 404, json: async () => ({}) };
  });
  fetchMock = vi.fn(async () => ({ json: async () => PLACE_SEARCH_RESPONSE }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 날짜나 시각이 글에 없으면 '모두 확인했어요'를 눌러야 예약 단추가 열린다 (2026-12-29). */
function confirmChecks() {
  expect(screen.queryByRole('button', { name: /예약 내용 확인/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '모두 확인했어요' }));
}

async function renderAndParse() {
  render(<MoodAiBooking clientId="mood" bookingAvailability={OPEN_BOOKING_AVAILABILITY} onBooked={() => {}} />);
  fireEvent.change(screen.getByPlaceholderText(/MOOD 일정/), {
    target: { value: '■ 9:30 이사님 픽업\n■ 오후 3시 인천공항 터미널2 드랍' },
  });
  fireEvent.click(screen.getByRole('button', { name: /일정 분석/ }));
  await waitFor(() => expect(screen.getByText(/동선 \d+개/)).toBeTruthy());
}

describe('MoodAiBooking 주소 검색 UI (PR1 실렌더 잠금)', () => {
  it('실패 stop = 🔍 검색(주) + 주소로 확인(보조), searchGuessed 배지 표시', async () => {
    await renderAndParse();

    // 1) 실패 stop 두 버튼 다 렌더
    expect(screen.getByRole('button', { name: /검색/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /주소로 확인/ })).toBeTruthy();
    // 안내문이 '검색으로 장소를 찾아 선택' 톤 (그냥 '확인' UX 회귀 방지)
    expect(screen.getByText(/검색으로 장소를 찾아 선택/)).toBeTruthy();

    // 3) searchGuessed 배지
    expect(screen.getByText(/검색추정/)).toBeTruthy();
  });

  it('🔍 검색 → 후보 리스트 → 선택 시 stop 해소 → 실도로 경로 km가 예상 금액에 반영', async () => {
    await renderAndParse();

    // 검색 실행 — 실패 stop 라벨('인천공항 터미널2')로 place-search 호출
    fireEvent.click(screen.getByRole('button', { name: /검색/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toContain('/api/place-search');
    expect(calledUrl).toContain(encodeURIComponent('인천공항 터미널2'));

    // 후보 2건 렌더 → 첫 번째 선택
    const candidate = await screen.findByText('인천국제공항 제2여객터미널');
    fireEvent.click(candidate.closest('button')!);

    // 실패 UI 사라짐 + 선택 주소 반영
    await waitFor(() => {
      expect(screen.queryByText(/주소를 찾지 못했습니다/)).toBeNull();
      expect(screen.getAllByText(/제2터미널대로 446/).length).toBeGreaterThanOrEqual(1);
    });

    // 4) 전 stop 좌표 확보 → 500ms 디바운스 후 mood-route 호출 → km·톨 반영
    await waitFor(
      () => {
        const routeCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-route'));
        expect(routeCall).toBeTruthy();
      },
      { timeout: 3000 },
    );
    await waitFor(
      () => {
        expect(screen.getByText(/거리 추가요금 \(137km\)/)).toBeTruthy();
        expect(screen.getByText(/톨비\(예상\)/)).toBeTruthy();
        expect(screen.getByText(/137km 반영/)).toBeTruthy();
      },
      { timeout: 3000 },
    );
  });
});

// ── 날짜별 예약 분리 + 항공편 메모 (2026-07-05 PR3) ──────────────────────
const MULTI_DATE_RESPONSE = {
  ok: true,
  serviceGuess: 'airport',
  hasDirector: false,
  hasAirport: true,
  truncated: false,
  dates: ['2026-07-15', '2026-07-18'],
  flights: [
    { flightNo: 'KE765', timeHint: '15:10', date: '2026-07-15' },
    { flightNo: 'KE764', timeHint: '11:00', date: '2026-07-18' },
  ],
  stops: [
    { order: 1, label: '인천공항 T2', address: 'T2주소', lat: 37.46, lng: 126.43, action: 'pickup', matchedFromPlacebook: true, geocodeOk: true, date: '2026-07-15' },
    { order: 2, label: '신라호텔', address: '서울 중구 동호로 249', lat: 37.556, lng: 127.005, action: 'arrive', matchedFromPlacebook: false, geocodeOk: true, date: '2026-07-15' },
    { order: 3, label: '신라호텔', address: '서울 중구 동호로 249', lat: 37.556, lng: 127.005, action: 'pickup', matchedFromPlacebook: false, geocodeOk: true, date: '2026-07-18' },
    { order: 4, label: '인천공항 T2', address: 'T2주소', lat: 37.46, lng: 126.43, action: 'dropoff', matchedFromPlacebook: true, geocodeOk: true, date: '2026-07-18' },
  ],
};

describe('MoodAiBooking 날짜별 예약 분리 (PR3 실렌더 잠금)', () => {
  beforeEach(() => {
    authFetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('mood-parse-schedule')) return { status: 200, json: async () => MULTI_DATE_RESPONSE };
      if (String(url).includes('mood-route')) return { status: 200, json: async () => ROUTE_RESPONSE };
      if (String(url).includes('mood-book')) return { status: 200, json: async () => ({ ok: true, data: { amountKRW: 110000, balanceKRW: 500000 } }) };
      return { status: 404, json: async () => ({}) };
    });
  });

  it('날짜 2개 → 분리 배너+칩, 첫 그룹만 표시, 칩 전환 시 그룹·항공편 전환', async () => {
    await renderAndParse();

    // 배너 + 날짜 칩 2개
    expect(screen.getByText(/날짜가 2개인 일정/)).toBeTruthy();
    const chip15 = screen.getByRole('button', { name: /07\/15 \(2곳\)/ });
    const chip18 = screen.getByRole('button', { name: /07\/18 \(2곳\)/ });
    expect(chip15).toBeTruthy();

    // 첫 그룹(7/15) 활성 — 동선 2개 + 해당 날짜 항공편만
    expect(screen.getByText(/동선 2개 \(07\/15\)/)).toBeTruthy();
    expect(screen.getByText(/KE765 15:10/)).toBeTruthy();
    expect(screen.queryByText(/KE764/)).toBeNull();

    // 칩 전환 → 7/18 그룹 + 항공편 교체
    fireEvent.click(chip18);
    await waitFor(() => {
      expect(screen.getByText(/동선 2개 \(07\/18\)/)).toBeTruthy();
      expect(screen.getByText(/KE764 11:00/)).toBeTruthy();
      expect(screen.queryByText(/KE765/)).toBeNull();
    });
  });

  it('예약 요청에 활성 그룹 날짜 + 항공편 메모(note) 자동 첨부', async () => {
    await renderAndParse();

    fireEvent.click(screen.getByRole('button', { name: /공동 탑승/ }));
    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      expect(bookCall).toBeTruthy();
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.date).toBe('2026-07-15'); // 첫 그룹 날짜 prefill
      expect(body.note).toBe('✈️ KE765 15:10'); // 그룹 항공편만 첨부
      expect(body.courseMoodPercentages).toEqual([50, 50]);
      expect(body.coursePayers).toBeUndefined();
    });
  });
});

// ── 💰 김포/인천 공항 정액 분리 (2026-07-27) ────────────────────────────
// 공항마다 정액이 다름(ICN 110,000 / GMP 80,000) → 오선택/미전달 = 3만원 오차.
function airportParseResponse(airportCodeGuess: string | null) {
  return {
    ok: true,
    serviceGuess: 'airport',
    hasDirector: false,
    hasAirport: true,
    airportCodeGuess,
    truncated: false,
    stops: [
      { order: 1, label: '김포공항 국제선', address: '서울 강서구 하늘길 112', lat: 37.558, lng: 126.79, action: 'pickup', matchedFromPlacebook: true, geocodeOk: true },
      { order: 2, label: '신라호텔', address: '서울 중구 동호로 249', lat: 37.556, lng: 127.005, action: 'arrive', matchedFromPlacebook: false, geocodeOk: true },
    ],
  };
}

describe('MoodAiBooking 공항 정액 분리 (김포 80,000 / 인천 110,000)', () => {
  function mockParse(airportCodeGuess: string | null) {
    authFetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('mood-parse-schedule')) return { status: 200, json: async () => airportParseResponse(airportCodeGuess) };
      if (String(url).includes('mood-route')) return { status: 200, json: async () => ROUTE_RESPONSE };
      if (String(url).includes('mood-book')) return { status: 200, json: async () => ({ ok: true, data: { amountKRW: 80000, balanceKRW: 500000 } }) };
      return { status: 404, json: async () => ({}) };
    });
  }

  it('AI 가 김포 감지 → 김포 기본 선택 + 예상 금액 80,000원', async () => {
    mockParse('GMP');
    await renderAndParse();

    expect(screen.getByText(/공항 이동이 감지되었습니다 \(김포공항\)/)).toBeTruthy();
    expect(screen.getByText(/김포공항 \(정액\)/)).toBeTruthy();
    // 서비스 버튼 요약가·예상 금액 모두 8만
    expect(screen.getAllByText('80,000원').length).toBeGreaterThan(0);
  });

  it('예약 요청 body 에 airportCode 전달 — 서버가 이 값으로 재계산', async () => {
    mockParse('GMP');
    await renderAndParse();

    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      expect(bookCall).toBeTruthy();
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.serviceType).toBe('airport');
      expect(body.airportCode).toBe('GMP');
      expect(body.courseMoodPercentages).toEqual([50, 50]);
      expect(body.coursePayers).toBeUndefined();
    });
  });

  it('운영자가 인천으로 바꾸면 110,000원 — 최종 확정은 사람 (AI 추천은 기본값일 뿐)', async () => {
    mockParse('GMP');
    await renderAndParse();

    fireEvent.click(screen.getByRole('button', { name: /인천공항/ }));
    await waitFor(() => expect(screen.getByText(/인천공항 \(정액\)/)).toBeTruthy());

    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.airportCode).toBe('ICN');
    });
  });

  it('🔴 서버가 airportCodeGuess 를 안 주면(구버전 API) 인천 기본 = 비싼 쪽 폴백', async () => {
    mockParse(null);
    await renderAndParse();

    expect(screen.getByText(/인천공항 \(정액\)/)).toBeTruthy();
    expect(screen.queryByText(/김포공항 \(정액\)/)).toBeNull();
  });
});

// ── 🕘 자동 채움 + ✏️ 동선 직접 편집 (2026-07-27) ─────────────────────
// "글씨를 똑바로 쓸 거면 수기 예약하지" — AI 가 읽은 시각을 버리고, 틀려도 못 고치던 문제.
const TIMED_RESPONSE = {
  ok: true,
  serviceGuess: 'vehicle',
  hasDirector: true,
  hasAirport: false,
  truncated: false,
  stops: [
    { order: 1, label: '이사님', address: '서울 송파구 잠실로 62', lat: 37.5099, lng: 127.0872, action: 'pickup', matchedFromPlacebook: true, geocodeOk: true, timeHint: '09:30' },
    { order: 2, label: '강남 코엑스', address: '서울 강남구 영동대로 513', lat: 37.5126, lng: 127.0588, action: 'via', matchedFromPlacebook: false, geocodeOk: true, timeHint: '11:00' },
    { order: 3, label: '신라호텔', address: '서울 중구 동호로 249', lat: 37.556, lng: 127.005, action: 'arrive', matchedFromPlacebook: false, geocodeOk: true, timeHint: '15:00' },
  ],
};

describe('MoodAiBooking 자동 채움 · 동선 편집', () => {
  beforeEach(() => {
    authFetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('mood-parse-schedule')) return { status: 200, json: async () => TIMED_RESPONSE };
      if (String(url).includes('mood-route')) return { status: 200, json: async () => ROUTE_RESPONSE };
      if (String(url).includes('mood-book')) return { status: 200, json: async () => ({ ok: true, data: { amountKRW: 180000, balanceKRW: 500000 } }) };
      return { status: 404, json: async () => ({}) };
    });
  });

  it('AI 가 읽은 시각으로 시작 시각·이용 시간이 채워지고 💰 확인 배지가 뜬다', async () => {
    await renderAndParse();

    // 09:30 시작, 09:30~15:00 = 5.5h → 올림 6시간
    expect((screen.getByDisplayValue('09:30') as HTMLInputElement).type).toBe('time');
    expect(screen.getByDisplayValue('6')).toBeTruthy();
    expect(screen.getByText(/AI가 채움/)).toBeTruthy();
    expect(screen.getByText(/실제 운행 시간이 맞는지 확인/)).toBeTruthy();
    // 각 지점에 시각 배지
    expect(screen.getByText(/09:30 · AI 원문/)).toBeTruthy();
    expect(screen.getByText(/15:00 · AI 원문/)).toBeTruthy();
  });

  it('중간 도착·재출발 시각을 고치면 routeSchedule로 저장하고 청구 이용시간은 바꾸지 않는다', async () => {
    await renderAndParse();

    fireEvent.click(screen.getByRole('button', { name: '2시간 대기' }));
    await waitFor(() => expect(screen.getByText(/대기 2시간/)).toBeTruthy());
    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));

    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      expect(bookCall).toBeTruthy();
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.routeSchedule).toEqual([
        { arrivalTime: null, pickupTime: '09:30' },
        { arrivalTime: '11:00', pickupTime: '13:00' },
        { arrivalTime: '15:00', pickupTime: null },
      ]);
      expect(body.durationHours).toBe(6);
    });
  });

  it('운영자가 시간을 직접 고치면 자동채움 배지가 사라진다', async () => {
    await renderAndParse();
    expect(screen.getByText(/AI가 채움/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '시간 증가' }));
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeTruthy());
    expect(screen.queryByText(/실제 운행 시간이 맞는지 확인/)).toBeNull();
  });

  it('좌표가 잡힌 지점도 🔍 지점 바꾸기로 다른 곳으로 교체할 수 있다', async () => {
    await renderAndParse();

    // 성공 stop 3개 모두 교체 버튼 노출 (예전엔 실패 stop 에만 있었음)
    expect(screen.getAllByRole('button', { name: /지점 바꾸기/ })).toHaveLength(3);

    fireEvent.click(screen.getAllByRole('button', { name: /지점 바꾸기/ })[2]);
    const candidate = await screen.findByText('인천국제공항 제2여객터미널');
    fireEvent.click(candidate.closest('button')!);

    // 라벨까지 교체 — 화면 이름과 실제 좌표가 어긋나 운영자가 오인하는 것 방지
    await waitFor(() => expect(screen.getByText('인천국제공항 제2여객터미널')).toBeTruthy());
  });

  it('✕ 로 지점을 빼면 예약 경로(waypoints)에서도 빠진다', async () => {
    await renderAndParse();
    expect(screen.getByText(/동선 3개/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /강남 코엑스 빼기/ }));
    await waitFor(() => expect(screen.getByText(/동선 2개/)).toBeTruthy());

    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.waypoints).toBeUndefined(); // 경유지였던 코엑스가 빠짐
      expect(body.origin).toContain('잠실로');
      expect(body.destination).toContain('동호로');
    });
  });

  it('↓ 로 순서를 바꾸면 출발·도착이 바뀐다', async () => {
    await renderAndParse();

    // 1번(이사님)을 아래로 → 코엑스가 출발지가 됨
    fireEvent.click(screen.getByRole('button', { name: /이사님 아래로/ }));
    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.origin).toContain('영동대로'); // 코엑스
    });
  });

  it('+ 빠진 장소 추가 → 좌표 없으니 확인 전까지 예약 차단', async () => {
    await renderAndParse();

    fireEvent.click(screen.getByRole('button', { name: /빠진 장소 추가/ }));
    await waitFor(() => {
      expect(screen.getByText(/동선 4개/)).toBeTruthy();
      expect(screen.getByRole('button', { name: /주소 확인 후 예약 가능/ })).toBeTruthy();
    });
  });
});

// ✈️ 공항 방향 — AI 예약이 값을 안 보내 서버가 전부 'pickup' 저장하던 실버그.
describe('MoodAiBooking 공항 방향(픽업/샌딩)', () => {
  beforeEach(() => {
    authFetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('mood-parse-schedule')) {
        return { status: 200, json: async () => ({ ...airportParseResponse('GMP'), airportDirectionGuess: 'sending' }) };
      }
      if (String(url).includes('mood-route')) return { status: 200, json: async () => ROUTE_RESPONSE };
      if (String(url).includes('mood-book')) return { status: 200, json: async () => ({ ok: true, data: { amountKRW: 80000, balanceKRW: 500000 } }) };
      return { status: 404, json: async () => ({}) };
    });
  });

  it('AI 추정(샌딩)이 기본 선택되고 예약 body 에 실려 나간다', async () => {
    await renderAndParse();

    expect(screen.getByText(/AI 추정: 샌딩/)).toBeTruthy();

    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.airportDirection).toBe('sending');
    });
  });

  it('운영자가 픽업으로 바꾸면 그 값이 나간다', async () => {
    await renderAndParse();

    fireEvent.click(screen.getByRole('button', { name: /픽업 \(공항 → 목적지\)/ }));
    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '글과 같아요, 예약' }));
    await waitFor(() => {
      const bookCall = authFetchMock.mock.calls.find((c) => String(c[0]).includes('mood-book'));
      const body = JSON.parse((bookCall![1] as { body: string }).body);
      expect(body.airportDirection).toBe('pickup');
    });
  });
});

describe('MoodAiBooking 예약 중복 방지와 최소 동선', () => {
  const TWO_STOP_RESPONSE = {
    ok: true,
    serviceGuess: 'vehicle',
    hasDirector: false,
    hasAirport: false,
    truncated: false,
    stops: [
      { order: 1, label: '출발', address: '서울역', lat: 37.5547, lng: 126.9706, action: 'pickup', matchedFromPlacebook: true, geocodeOk: true },
      { order: 2, label: '도착', address: '서울시청', lat: 37.5663, lng: 126.9779, action: 'dropoff', matchedFromPlacebook: true, geocodeOk: true },
    ],
  };

  it('장소가 한 곳뿐이면 출발지·도착지 안내와 함께 예약을 막는다', async () => {
    authFetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('mood-parse-schedule')) {
        return { status: 200, json: async () => ({ ...TWO_STOP_RESPONSE, stops: TWO_STOP_RESPONSE.stops.slice(0, 1) }) };
      }
      return { status: 404, json: async () => ({}) };
    });

    await renderAndParse();

    const button = screen.getByRole('button', { name: '출발지·도착지 2곳 필요' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(authFetchMock.mock.calls.some((call) => String(call[0]).includes('mood-book'))).toBe(false);
  });

  it('예약 중 연속 클릭은 한 번만 보내고, 성공 뒤 명시적으로 새 예약을 선택해야 다시 열린다', async () => {
    let finishBooking: ((value: unknown) => void) | null = null;
    const pendingBooking = new Promise((resolve) => { finishBooking = resolve; });
    const onViewStatus = vi.fn();
    authFetchMock.mockImplementation((url: string) => {
      if (String(url).includes('mood-parse-schedule')) {
        return Promise.resolve({ status: 200, json: async () => TWO_STOP_RESPONSE });
      }
      if (String(url).includes('mood-route')) {
        return Promise.resolve({ status: 200, json: async () => ROUTE_RESPONSE });
      }
      if (String(url).includes('mood-book')) return pendingBooking;
      return Promise.resolve({ status: 404, json: async () => ({}) });
    });

    render(
      <MoodAiBooking
        clientId="mood"
        bookingAvailability={OPEN_BOOKING_AVAILABILITY}
        onBooked={() => {}}
        onViewStatus={onViewStatus}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText(/MOOD 일정/), { target: { value: '서울역에서 서울시청' } });
    fireEvent.click(screen.getByRole('button', { name: /일정 분석/ }));
    await waitFor(() => expect(screen.getByText(/동선 2개/)).toBeTruthy());

    confirmChecks();
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    const bookButton = screen.getByRole('button', { name: '글과 같아요, 예약' });
    fireEvent.click(bookButton);
    fireEvent.click(bookButton);
    expect(authFetchMock.mock.calls.filter((call) => String(call[0]).includes('mood-book'))).toHaveLength(1);

    finishBooking?.({ status: 200, json: async () => ({ ok: true, data: { amountKRW: 90000, balanceKRW: 410000 } }) });
    const statusButton = await screen.findByRole('button', { name: /예약 완료.*현황 보기/ });
    fireEvent.click(statusButton);
    expect(onViewStatus).toHaveBeenCalledTimes(1);
    expect(authFetchMock.mock.calls.filter((call) => String(call[0]).includes('mood-book'))).toHaveLength(1);

    TAP_REST.money = 1000;
    fireEvent.click(screen.getByRole('button', { name: '같은 내용으로 한 건 더' }));
    expect(screen.getByRole('button', { name: '예약 내용 확인' })).toBeEnabled();
    // '한 건 더'를 두 번 눌러도 같은 자리의 예약 단추까지 눌리지 않는다.
    fireEvent.click(screen.getByRole('button', { name: '예약 내용 확인' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(authFetchMock.mock.calls.filter((call) => String(call[0]).includes('mood-book'))).toHaveLength(1);
  });
});

it('가운데 장소를 빼고 새로 넣은 뒤 새 장소를 골라도 남은 장소는 그대로다', async () => {
  const last = { order: 3, label: '성수 스튜디오', address: '서울 성동구 성수로 7', lat: 37.54, lng: 127.05, action: 'dropoff', matchedFromPlacebook: false, geocodeOk: true };
  const real = authFetchMock.getMockImplementation() as (u: string) => Promise<unknown>;
  authFetchMock.mockImplementation(async (url: string) => (String(url).includes('mood-parse-schedule')
    ? { status: 200, json: async () => ({ ...PARSE_RESPONSE, stops: [...PARSE_RESPONSE.stops.slice(0, 2), last] }) } : real(url)));
  await renderAndParse();
  fireEvent.click(screen.getByRole('button', { name: '알촌 을지로점 빼기' }));
  fireEvent.click(screen.getByRole('button', { name: /빠진 장소 추가/ }));
  const boxes = screen.getAllByRole('textbox').filter((el) => (el as HTMLInputElement).tagName === 'INPUT' && (el as HTMLInputElement).value === '');
  fireEvent.change(boxes[boxes.length - 1], { target: { value: '인천공항' } });
  const search = screen.getAllByRole('button', { name: /^검색$/ });
  expect(search).toHaveLength(1);
  fireEvent.click(search[0]);
  fireEvent.click(await screen.findByRole('button', { name: /인천국제공항 제2여객터미널/ }));
  expect(screen.getAllByText('서울 성동구 성수로 7').length).toBeGreaterThan(0);
  expect(screen.getAllByRole('button', { name: /빼기$/ }).map((el) => el.getAttribute('aria-label'))).toEqual(['이사님 픽업 빼기', '성수 스튜디오 빼기', '인천국제공항 제2여객터미널 빼기']);
});
