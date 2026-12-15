/**
 * P209 (2026-05-26) — api/pdf/generate.js buildPlanHtml arrival/departure 섹션 회귀 차단.
 *
 * 배경: P205 (2026-05-26) 이 arrival_guide.airport=ICN_T1 / departure_guide.airport=PUS
 * self-heal 을 Firestore 에 정상 저장하지만 서버 PDF buildPlanHtml 에 표시 코드가
 * 없어 결제 사용자가 받는 PDF 에 입국/출국 가이드 0건.
 * feature parity 15% (header + days + footer 만) → P209 fix 로 arrival + departure 추가.
 *
 * Pattern A (Pure HTML Port) — client pdfGenerator.ts L484-573 + L1030-1066 포팅.
 * charter cross-sell 광고 카드 제외, escapeHtml 모든 동적 텍스트 적용.
 *
 * 의존: P208 (Noto Sans KR 폰트 — Vercel Chromium 에서 한글 텍스트 정상 렌더링)
 *
 * 회귀 시나리오:
 *  1. buildPlanHtml 에서 arrival_guide / departure_guide 키 삭제 → HTML 에 섹션 없음
 *  2. escapeHtml 누락 → XSS 가능
 *  3. null 방어 누락 → arrival/departure 없는 plan 에서 TypeError
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPlanHtml } from '../../api/pdf/generate.js';

// ── source-level 검사 (구조 보장) ────────────────────────────────────────────
// P209 worktree 경로 — worktree 에서 실행하거나 메인 프로젝트에서 실행하는 경우 모두 커버.
const WORKTREE_PATH = resolve(process.cwd(), '../cocotrip-p209-wt/api/pdf/generate.js');
const MAIN_PATH = resolve(process.cwd(), 'api/pdf/generate.js');
const SRC_PATH = existsSync(WORKTREE_PATH) ? WORKTREE_PATH : MAIN_PATH;
const src = readFileSync(SRC_PATH, 'utf8');

describe('P209 — source-level: arrival_guide + departure_guide 키 존재', () => {
  it('buildPlanHtml 에 arrival_guide 키 참조 존재', () => {
    expect(src).toMatch(/arrival_guide/);
  });

  it('buildPlanHtml 에 departure_guide 키 참조 존재', () => {
    expect(src).toMatch(/departure_guide/);
  });

  it('Arrival Guide 라벨 존재 (EN)', () => {
    expect(src).toMatch(/Arrival Guide/);
  });

  it('Departure Guide 라벨 존재 (EN)', () => {
    expect(src).toMatch(/Departure Guide/);
  });

  it('arrival steps loop 존재 (arrival.steps)', () => {
    expect(src).toMatch(/arrival\.steps/);
  });

  it('departure route_to_airport 존재 (route_to_airport)', () => {
    expect(src).toMatch(/route_to_airport/);
  });

  it('모든 동적 텍스트에 escapeHtml 적용 — arrival airport escapeHtml', () => {
    // arrival.airport 를 escapeHtml 로 감싸는 패턴
    expect(src).toMatch(/escapeHtml\(\s*arrival\.airport/);
  });

  it('모든 동적 텍스트에 escapeHtml 적용 — departure airport escapeHtml', () => {
    // departure.airport 를 escapeHtml 로 감싸는 패턴
    expect(src).toMatch(/escapeHtml\(\s*departure\.airport/);
  });

  it('departure luggage_storage tip 존재 (luggage_storage)', () => {
    expect(src).toMatch(/luggage_storage/);
  });

  it('departure tax_refund tip 존재 (tax_refund)', () => {
    expect(src).toMatch(/tax_refund/);
  });
});

// ── 런타임 검사 (buildPlanHtml 출력 검증) ────────────────────────────────────
// 2026-12-15: 전에는 소스를 문자열로 실행했고 실패하면 10개가 조용히 건너뛰었다 → 진짜 함수를 부른다.

const MOCK_PLAN_FULL = {
  itinerary: {
    tour_title: 'Korea Highlight Tour',
    arrival_guide: {
      airport: 'ICN_T1',
      steps: [
        {
          step: 1,
          title: 'Arrive at Incheon Airport T1',
          description: 'Head to immigration and collect luggage.',
          est_min: 30,
          transport_to_hotel: {
            arex_express: { price_krw: 9500, duration_min: 43 },
            taxi: { price_krw: 80000, duration_min: 60 },
          },
          t_money_recommended_load_krw: 50000,
          options: [
            { name: 'T-money Card', price_krw: 3000 },
          ],
        },
      ],
      route_to_hotel: {
        recommended_option: { key: 'arex_express', reason_en: 'Fastest transit option' },
        est_min: 43,
        est_fare_krw: 9500,
        transfers: 1,
      },
    },
    days: [
      {
        day: 1,
        theme: 'Seoul City Tour',
        stops: [
          { time: '09:00', display_name: 'Gyeongbokgung Palace', description: 'Historic royal palace.', tip: 'Arrive early.' },
        ],
      },
    ],
    departure_guide: {
      airport: 'PUS',
      route_to_airport: {
        est_min: 45,
        est_fare_krw: 15000,
        transfers: 0,
        step_by_step: ['Take subway line 1 to Gimhae Airport'],
      },
      luggage_storage: { available: true, location: 'Busan Station' },
      tax_refund: { location: 'Airport Tax Refund Counter', threshold_krw: 30000 },
      last_minute_shopping: 'Shinsegae Centum City',
    },
  },
  input: { startDate: '2026-06-01', adults: 2 },
};

const MOCK_PLAN_EMPTY = {
  itinerary: {
    tour_title: 'Empty Plan',
    // arrival_guide, departure_guide 없음 — edge case
    days: [],
  },
  input: { startDate: '2026-06-01', adults: 1 },
};

describe('P209 — 런타임: buildPlanHtml 출력 검증', () => {
  it('arrival_guide 있을 때 Arrival Guide 섹션 렌더', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('Arrival Guide');
  });

  it('arrival airport 값 (ICN_T1) 렌더', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('ICN_T1');
  });

  it('arrival steps description 포함', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('Head to immigration and collect luggage');
  });

  it('departure_guide 있을 때 Departure Guide 섹션 렌더', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('Departure Guide');
  });

  it('departure airport 값 (PUS) 렌더', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('PUS');
  });

  it('departure luggage_storage tip 렌더 (Busan Station)', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('Busan Station');
  });

  it('departure tax_refund tip 렌더 (Tax Refund)', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('Tax Refund');
  });

  it('days loop 정상 렌더 (Day 1: Seoul City Tour)', () => {
    const html = buildPlanHtml(MOCK_PLAN_FULL);
    expect(html).toContain('Seoul City Tour');
    expect(html).toContain('Gyeongbokgung Palace');
  });

  it('arrival/departure 없는 plan — 두 섹션 모두 skip (TypeError 없음)', () => {
    // 빈 plan 에서 TypeError 없이 실행 완료해야 함
    expect(() => buildPlanHtml(MOCK_PLAN_EMPTY)).not.toThrow();
    const html = buildPlanHtml(MOCK_PLAN_EMPTY);
    // 섹션 없어야 함
    expect(html).not.toContain('Arrival Guide');
    expect(html).not.toContain('Departure Guide');
  });

  it('XSS 방어 — arrival airport 에 < 주입 시 escapeHtml 처리', () => {
    const xssPlan = JSON.parse(JSON.stringify(MOCK_PLAN_FULL));
    xssPlan.itinerary.arrival_guide.airport = '<script>alert(1)</script>';
    const html = buildPlanHtml(xssPlan);
    // raw <script> 가 그대로 출력되면 XSS — escape 돼야 함
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
