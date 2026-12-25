// @vitest-environment jsdom
/**
 * 통계 화면 (2026-12-25). 1월 1일부터만 읽어서 해가 바뀌면 지난달과 지난 8개월 그래프가 0 이 되던 문제,
 * 못 읽었거나 아직 읽는 중인데 0 과 '없음' 으로 보이던 문제를 막는다.
 * 가짜 자료 저장소가 화면이 건 날짜 조건을 실제로 적용한다. 범위를 좁게 읽으면 여기서도 지난달이 빠진다.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;

type Row = { id: string; tourDate?: string; createdMs?: number; productType: string; amountUSD: number; status?: string };
const h = vi.hoisted(() => ({
  user: { getIdToken: async () => 'synthetic-token' },
  rows: [] as unknown[],
  mode: 'ok' as 'ok' | 'fail' | 'half' | 'cache' | 'hang',
  asked: [] as Array<{ field: string; value: unknown }>,
}));

vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ krwPerUsd: 1500 }) })));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: h.user, loading: false }) }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  where: vi.fn((field: string, _op: string, value: unknown) => ({ field, value })),
  query: vi.fn((_col: unknown, cond: { field: string; value: unknown }) => cond),
  onSnapshot: vi.fn(),
  getDocs: vi.fn(async (cond: { field: string; value: unknown }) => {
    h.asked.push(cond);
    if (h.mode === 'hang') return new Promise(() => {});
    if (h.mode === 'fail' || (h.mode === 'half' && cond.field === 'createdAt')) throw new Error('Missing or insufficient permissions.');
    const rows = h.mode === 'cache' ? [] : (h.rows as Row[]).filter((r) => (
      cond.field === 'tourDate'
        ? typeof r.tourDate === 'string' && r.tourDate >= String(cond.value)
        : typeof r.createdMs === 'number' && r.createdMs >= (cond.value as Date).getTime()
    ));
    return {
      metadata: { fromCache: h.mode === 'cache' },
      forEach: (fn: (d: { id: string; data: () => unknown }) => void) => rows.forEach((r) => {
        const { id, createdMs, ...data } = r;
        fn({ id, data: () => ({ status: 'CONFIRMED', ...data, ...(createdMs ? { createdAt: { toMillis: () => createdMs } } : {}) }) });
      }),
    };
  }),
}));

const { default: AdminAnalytics } = await import('../../src/pages/AdminAnalytics');
const open = () => render(<MemoryRouter><AdminAnalytics /></MemoryRouter>);
const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) }); };

const LAST_YEAR: Row[] = [
  { id: 'jun', tourDate: '2027-06-20', productType: 'charter_dmz', amountUSD: 70 },
  { id: 'may', tourDate: '2027-05-31', productType: 'charter_dmz', amountUSD: 9999 },
  { id: 'dec1', tourDate: '2027-12-24', productType: 'charter_dmz', amountUSD: 100 },
  { id: 'dec2', tourDate: '2027-12-31', productType: 'charter_dmz', amountUSD: 100 },
  { id: 'jan1', tourDate: '2028-01-05', productType: 'charter_dmz', amountUSD: 300 },
];

beforeEach(() => { h.rows = LAST_YEAR; h.mode = 'ok'; h.asked = []; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the statistics screen after New Year', () => {
  it('in January last month is December of the year before, not zero', async () => {
    at('2028-01-10T03:00:00Z');
    open();
    expect(await screen.findByText('1건', { selector: 'p' })).toBeInTheDocument();
    // 1월 300달러, 지난달 200달러 → +50%. 지난달을 못 읽으면 지난달 0 으로 보였다.
    expect(screen.getByText('지난달보다 +50.0%')).toBeInTheDocument();
    expect(screen.queryByText('지난달 0')).toBeNull();
    expect(screen.getByText('지난달보다 -50.0%')).toBeInTheDocument(); // 건수 2 → 1
  });

  it('the eight month chart keeps the months of the year before and names both years', async () => {
    at('2028-01-10T03:00:00Z');
    open();
    expect(await screen.findByText('2027.06 ~ 2028.01')).toBeInTheDocument();
    expect(screen.getByText('2건 · $200')).toBeInTheDocument();
    expect(screen.getByText('1건 · $70')).toBeInTheDocument();
    expect(screen.queryByText(/9999/)).toBeNull();
  });

  it('reads from the first day of the first month on the chart (Korean date), both by trip date and by purchase date', async () => {
    at('2028-01-10T03:00:00Z');
    open();
    await screen.findByText('2027.06 ~ 2028.01');
    expect(h.asked.find((c) => c.field === 'tourDate')?.value).toBe('2027-06-01');
    expect((h.asked.find((c) => c.field === 'createdAt')?.value as Date).toISOString()).toBe('2027-05-31T15:00:00.000Z');
  });

  it('the month changes at Korean midnight, not at midnight in London', async () => {
    at('2027-12-31T15:30:00Z'); // 한국은 1월 1일 0시 30분
    open();
    expect(await screen.findByText('2027.06 ~ 2028.01')).toBeInTheDocument();
  });

  it('a planner bought last December without a trip date still counts in December', async () => {
    h.rows = [{ id: 'plan', createdMs: Date.parse('2027-12-20T03:00:00Z'), productType: 'ai-planner-full', amountUSD: 9 }];
    at('2028-01-10T03:00:00Z');
    open();
    expect(await screen.findByText('1건 · $9')).toBeInTheDocument();
    expect(screen.getByText('0건', { selector: 'p' })).toBeInTheDocument();
  });
});

describe('unknown is not zero', () => {
  it('a failed read shows no numbers and offers to read again', async () => {
    at('2028-01-10T03:00:00Z');
    h.mode = 'fail';
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('권한을 확인하지 못했습니다');
    expect(screen.queryByText(/Missing or insufficient/)).toBeNull();
    expect(screen.getAllByText('확인 실패').length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByText('0건', { selector: 'p' })).toBeNull();
    expect(screen.queryByText(/예약이 아직 없습니다|이번 달 예약 없음|데이터 없음/)).toBeNull();
    expect(screen.queryByText(/0건 · \$0/)).toBeNull(); // 그래프도 0건 막대를 그리지 않는다

    h.mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }));
    expect(await screen.findByText('1건', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('one of the two reads failing is a failed read', async () => {
    at('2028-01-10T03:00:00Z');
    h.mode = 'half';
    open();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('1건', { selector: 'p' })).toBeNull();
  });

  it('left open over New Year, reading again moves to the new month', async () => {
    at('2027-12-31T14:00:00Z'); // 한국 12월 31일 밤 11시
    h.mode = 'fail';
    open();
    await screen.findByRole('alert');
    vi.setSystemTime(new Date('2027-12-31T15:10:00Z')); // 한국 1월 1일
    h.mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }));
    expect(await screen.findByText('2027.06 ~ 2028.01')).toBeInTheDocument();
  });

  it('the same as last month is neither up nor down', async () => {
    at('2028-01-10T03:00:00Z');
    // 같은 세 금액을 다른 순서로 더하면 소수 끝자리가 달라진다
    h.rows = [['2027-12-24', [0.1, 0.2, 0.3]], ['2028-01-05', [0.3, 0.2, 0.1]]].flatMap(([tourDate, amounts]) => (amounts as number[]).map((amountUSD) => ({ id: `${tourDate}-${amountUSD}`, tourDate, productType: 'charter_dmz', amountUSD })));
    const view = open();
    expect(await screen.findAllByText('지난달과 같음')).toHaveLength(4);
    expect(view.container.querySelector('.lucide-arrow-up-right, .lucide-arrow-down-right')).toBeNull();
  });

  it('a small change of the AI planner share is still a change', async () => {
    at('2028-01-10T03:00:00Z');
    const month = (ym: string, others: number) => Array.from({ length: others + 1 }, (_, i) => ({ id: `${ym}-${i}`, tourDate: `${ym}-05`, productType: i ? 'charter_dmz' : 'ai_planner_full', amountUSD: 10 }));
    h.rows = [...month('2027-12', 110), ...month('2028-01', 124)]; // 0.90% -> 0.80%
    open();
    expect(await screen.findByText('지난달보다 -11.2%')).toBeInTheDocument();
  });

  it('an empty answer from the phone while offline is a failed read, not an empty year', async () => {
    at('2028-01-10T03:00:00Z');
    h.mode = 'cache';
    open();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/예약이 아직 없습니다/)).toBeNull();
  });

  it('while reading it says so', async () => {
    at('2028-01-10T03:00:00Z');
    h.mode = 'hang';
    open();
    await act(async () => { await Promise.resolve(); });
    expect(screen.getAllByText('확인 중').length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByText('0건', { selector: 'p' })).toBeNull();
    expect(screen.queryByText(/이번 달 예약 없음|데이터 없음|0건 · \$0/)).toBeNull();
  });

  it('when the server confirms there is nothing, zero is shown as zero', async () => {
    at('2028-01-10T03:00:00Z');
    h.rows = [];
    open();
    expect(await screen.findByText('지난 8개월과 앞으로의 예약이 아직 없습니다.')).toBeInTheDocument();
    expect(screen.getByText('0건', { selector: 'p' })).toBeInTheDocument();
  });
});
