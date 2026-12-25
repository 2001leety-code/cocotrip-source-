// @vitest-environment jsdom
/**
 * 플랜 품질 표가 폰에서 읽히는지 (2026-12-25, 구글 가상 폰에서 발견).
 * 긴 영문 지표 이름이 한 칸을 다 차지해 '어긋난 수', '전체 방문지' 제목이 한 글자씩 세로로 꺾였다.
 * 실제 너비는 jsdom 이 재지 못하므로, 줄이 바뀌는 자리(낱말 단위, 밑줄 뒤)가 남아 있는지만 지킨다.
 */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import AdminQualityDashboard from '../../src/pages/AdminQualityDashboard';

void React;

const user = vi.hoisted(() => ({ uid: 'admin', email: '2001leety@gmail.com', getIdToken: async () => 'synthetic-token' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user, loading: false }) }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {}, storage: {} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('long metric names may wrap after an underscore, and Korean headings never wrap inside a word', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({
    window: { days: 30, limit: 100, scannedTotal: 1, scoredCount: 1 }, overall: { avgScore: 40, minScore: 40, maxScore: 40 },
    metricFrequency: { unverified_restaurant: { stops: 84, violations: 39, avgRate: 0.464 } },
    byArea: { seoul: { count: 1, avgScore: 40, worstMetric: 'route_failure', worstMetricCount: 3 } },
    worstPlans: [{ id: 'plan0', score: 40, area: 'seoul', createdAt: '2026-12-25T00:00:00.000Z', topMetrics: [{ metric: 'route_failure', count: 3 }] }],
    csTicketCount: 0, errorLogCount: 0, userReportCount: 0, generatedAt: '2026-12-25T00:00:00.000Z',
  }) })));
  render(<MemoryRouter><AdminQualityDashboard /></MemoryRouter>);
  const heading = await screen.findByRole('columnheader', { name: '어긋난 수' });
  const cell = heading.closest('table')!.querySelector('tbody td')!;
  expect(cell).toHaveTextContent('unverified_restaurant(per stop)');
  expect(cell.querySelectorAll('wbr')).toHaveLength(1);
  for (const table of document.querySelectorAll('table')) expect(table).toHaveClass('break-keep');
  expect(document.querySelectorAll('table')).toHaveLength(3);
});
