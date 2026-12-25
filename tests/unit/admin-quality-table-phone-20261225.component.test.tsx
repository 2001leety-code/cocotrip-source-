// @vitest-environment jsdom
/**
 * 플랜 품질 표가 폰에서 읽히는지 (2026-12-25, 구글 가상 폰에서 발견).
 * 긴 영문 지표 이름이 한 칸을 다 차지해 '어긋난 수', '전체 방문지' 제목이 한 글자씩 세로로 꺾였다.
 * 실제 너비는 jsdom 이 재지 못하므로, 한글이 낱말 단위로 줄이 바뀌는지만 지킨다.
 * 2026-12-25 운영자 "한글로도 바꿔줘": 저장된 영문 키는 그대로 두고 화면에는 한글 이름만 보인다.
 */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import AdminQualityDashboard from '../../src/pages/AdminQualityDashboard';
import { METRIC_KEYS } from '../../api/_shared/quality-summary-helper.js';

void React;

const user = vi.hoisted(() => ({ uid: 'admin', email: '2001leety@gmail.com', getIdToken: async () => 'synthetic-token' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user, loading: false }) }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {}, storage: {} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const summary = (over: Record<string, unknown> = {}) => ({
  window: { days: 30, limit: 100, scannedTotal: 12, scoredCount: 3 }, overall: { avgScore: 40, minScore: 40, maxScore: 40 },
  metricFrequency: Object.fromEntries(METRIC_KEYS.map((key: string, i: number) => [key, { stops: 84, violations: 40 - i, avgRate: 0.464 }])),
  byArea: { seoul_city: { count: 1, avgScore: 40, worstMetric: 'route_failure', worstMetricCount: 3 }, 'seoul,busan': { count: 2, avgScore: 70, worstMetric: null, worstMetricCount: 0 } },
  worstPlans: [{ id: 'plan0', score: 40, area: 'jeju', createdAt: '2026-12-25T00:00:00.000Z', topMetrics: [{ metric: 'tight_schedule', count: 3 }, { metric: 'duplicate_stops', count: 1 }] }],
  csTicketCount: 0, errorLogCount: 0, userReportCount: 0, generatedAt: '2026-12-25T00:00:00.000Z', ...over,
});
const open = (body: unknown) => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })));
  render(<MemoryRouter><AdminQualityDashboard /></MemoryRouter>);
};

it('shows every metric, area and source by its Korean name, and Korean headings never wrap inside a word', async () => {
  open(summary());
  const heading = await screen.findByRole('columnheader', { name: '어긋난 수' });
  const rows = [...heading.closest('table')!.querySelectorAll('tbody tr')].map((row) => row.textContent);
  expect(rows).toHaveLength(METRIC_KEYS.length);
  expect(rows[1]).toBe('우리 목록에 없는 식당식당 수 기준398446.4%');
  for (const table of document.querySelectorAll('table')) expect(table).toHaveClass('break-keep');
  expect(document.querySelectorAll('table')).toHaveLength(3);

  expect(screen.getByRole('row', { name: '서울 1 40 가는 길을 못 찾은 이동 3건' })).toBeVisible();
  expect(screen.getByRole('row', { name: '서울, 부산 2 70 —' })).toBeVisible();
  expect(screen.getByText('시간이 빠듯한 이동 3건')).toBeVisible();
  expect(screen.getByText('같은 곳이 또 나옴 1건')).toBeVisible();
  // 영문 키가 한 군데도 남지 않는다. 새 지표를 더하고 이름을 안 지으면 여기서 걸린다.
  expect(document.body.textContent).not.toMatch(/[a-z]+_[a-z]+|per (stop|segment|duplicate)/);
});

it('names the source that is missing or could not be counted, and keeps the original error for whoever fixes it', async () => {
  open(summary({ _collectionMissing: ['error_log'], _collectionErrors: { error_log: 'index missing' }, errorLogCount: null }));
  expect(await screen.findByText('모이지 않고 있는 자료: 사이트 오류')).toBeVisible();
  expect(screen.getByText(/받은 오류: 사이트 오류: index missing/)).toBeVisible();
  cleanup();
  open(summary({ _collectionErrors: { cs_tickets: 'timeout' }, csTicketCount: null }));
  expect(await screen.findByRole('alert')).toHaveTextContent('세지 못한 자료가 있습니다: 예약 손님 문의.');
});
