// @vitest-environment jsdom
// 가상 폰 확인(2026-12-26)에서 나온 것: 뒤로 단추는 창만 닫는다. 플랜 품질과 수정 요청 분류는 쉬운 한글이고, 낮은 플랜은 한 쪽씩 넘긴다.
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { useBackCloses } from '../../src/hooks/useBackCloses';
import { ReadSheet, Sheet } from '../../src/components/glance/Sheet';

void React;
const auth = vi.hoisted(() => ({ user: { email: 'admin@test.invalid', uid: 'a', getIdToken: async () => 'token' }, loading: false, error: null }));
const logs = vi.hoisted(() => ({ weekly: null as unknown, recent: [] as unknown[], fallback: [] as unknown[] }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/lib/intent-classifier-logs', () => ({ fetchWeeklyStats: async () => logs.weekly, fetchRecentLogs: async () => logs.recent, fetchHighFallbackSamples: async () => logs.fallback }));
const { default: AdminQualityDashboard } = await import('../../src/pages/AdminQualityDashboard');
const { default: AdminIntentClassifier } = await import('../../src/pages/AdminIntentClassifier');

const later = () => act(() => new Promise<void>((done) => { setTimeout(done, 400); }));
const back = async (check?: () => void) => {
  window.history.back();
  if (check) await waitFor(check);
  else await later(); // 창이 그대로 남아야 할 때는 뒤로 가기가 처리될 시간을 준다.
};
const marked = () => Boolean((window.history.state as { sheetBack?: boolean } | null)?.sheetBack);
const visits: string[] = [];

function List() {
  const [open, setOpen] = useState('');
  const { key } = useLocation();
  visits.push(key);
  return (
    <>
      <p>목록</p>
      <button type="button" onClick={() => setOpen('가')}>가 열기</button>
      <button type="button" onClick={() => setOpen('바쁨')}>바쁨 열기</button>
      {open === '가' && <ReadSheet title="가" onClose={() => setOpen('')}><button type="button" onClick={() => setOpen('나')}>나로 바꾸기</button><Link to="/other">다른 화면</Link></ReadSheet>}
      {open === '나' && <ReadSheet title="나" onClose={() => setOpen('')}>나 내용</ReadSheet>}
      {open === '바쁨' && <Sheet title="바쁨" onClose={() => undefined}>보내는 중</Sheet>}
    </>
  );
}
const start = async () => {
  window.history.pushState(null, '', '/before');
  window.history.pushState(null, '', '/list');
  render(<BrowserRouter><Routes><Route path="/list" element={<List />} /><Route path="/before" element={<p>앞 화면</p>} /><Route path="/other" element={<p>다른 화면이에요</p>} /></Routes></BrowserRouter>);
  await screen.findByText('목록');
};
const press = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); await later(); };

beforeEach(() => {
  visits.length = 0;
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { if (!this.open) return; this.open = false; setTimeout(() => this.dispatchEvent(new Event('close')), 0); };
});
afterEach(async () => { cleanup(); await later(); vi.unstubAllGlobals(); });

describe('뒤로 단추', () => {
  it('창만 닫고 화면은 그대로 둔다. 한 번 더 누르면 앞 화면으로 간다', async () => {
    await start();
    await press('가 열기');
    expect(screen.getByRole('dialog', { name: '가' })).toBeTruthy();
    await back(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('목록')).toBeTruthy();
    expect(new Set(visits).size).toBe(1);
    await back(() => expect(screen.getByText('앞 화면')).toBeTruthy());
  });

  it('닫기로 닫은 뒤에는 뒤로 단추를 두 번 누르지 않아도 된다', async () => {
    await start();
    await press('가 열기');
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    await waitFor(() => expect(marked()).toBe(false));
    await back(() => expect(screen.getByText('앞 화면')).toBeTruthy());
  });

  it('창에서 다른 창으로 바꿔도 뒤로 한 번에 닫힌다', async () => {
    await start();
    await press('가 열기');
    await press('나로 바꾸기');
    expect(screen.getByRole('dialog', { name: '나' })).toBeTruthy();
    await back(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('목록')).toBeTruthy();
    expect(marked()).toBe(false);
  });

  it('닫자마자 다시 열어도 새 창이 저절로 닫히지 않는다', async () => {
    await start();
    await press('가 열기');
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    await act(() => new Promise<void>((done) => { setTimeout(done, 1); }));
    fireEvent.click(screen.getByRole('button', { name: '가 열기' }));
    await later();
    expect(screen.getByRole('dialog', { name: '가' })).toBeTruthy();
    await back(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('목록')).toBeTruthy();
  });

  it('창 안의 링크로 갔다가 돌아오면 목록이고, 거기서 한 번이면 앞 화면이다', async () => {
    await start();
    await press('가 열기');
    fireEvent.click(screen.getByRole('link', { name: '다른 화면' }));
    await waitFor(() => expect(screen.getByText('다른 화면이에요')).toBeTruthy());
    await back(() => {
      expect(screen.getByText('목록')).toBeTruthy();
      expect(marked()).toBe(false);
    });
    await back(() => expect(screen.getByText('앞 화면')).toBeTruthy());
  });

  it('보내는 중이라 닫지 않는 창은 뒤로를 눌러도, 폰이 억지로 닫아도 남는다', async () => {
    await start();
    await press('바쁨 열기');
    await back();
    const dialog = screen.getByRole<HTMLDialogElement>('dialog', { name: '바쁨' });
    expect(marked()).toBe(true);
    dialog.close();
    await waitFor(() => expect(dialog.open).toBe(true));
    await back();
    expect(screen.getByText('목록')).toBeTruthy();
    expect(dialog.open).toBe(true);
  });

  it('폰이 묻지 않고 창을 닫아도 화면이 닫힌 줄 안다', async () => {
    await start();
    await press('가 열기');
    screen.getByRole<HTMLDialogElement>('dialog', { name: '가' }).close();
    await waitFor(() => {
      expect(screen.queryByText('나로 바꾸기')).toBeNull();
      expect(marked()).toBe(false);
    });
  });
});

describe('예전 창(달력, 무드)의 뒤로 단추', () => {
  function Old() {
    const [day, setDay] = useState(false);
    const [add, setAdd] = useState(false);
    useBackCloses(day, () => setDay(false));
    useBackCloses(add, () => setAdd(false));
    return <><button type="button" onClick={() => setDay(true)}>날짜</button>{day && <p>그날 일정</p>}{day && <button type="button" onClick={() => setAdd(true)}>더하기</button>}{add && <p>예약 쓰기</p>}</>;
  }
  it('위에 뜬 창부터 하나씩 닫힌다', async () => {
    window.history.pushState(null, '', '/calendar');
    render(<Old />);
    await press('날짜');
    await press('더하기');
    await back(() => expect(screen.queryByText('예약 쓰기')).toBeNull());
    expect(screen.getByText('그날 일정')).toBeTruthy();
    await back(() => expect(screen.queryByText('그날 일정')).toBeNull());
    expect(window.location.pathname).toBe('/calendar');
    expect(marked()).toBe(false);
  });
});

/** 화면에 남은 영어 낱말. 손님이 쓴 말과 플랜 번호, AI 라는 말은 뺀다. */
const english = (allow: string[]) => (String(document.body.textContent).match(/[A-Za-z_]{2,}/g) || []).filter((word) => word !== 'AI' && !allow.includes(word));
const open = (page: React.ReactNode, path: string) => { window.history.pushState(null, '', path); render(<LanguageProvider scope="admin"><BrowserRouter>{page}</BrowserRouter></LanguageProvider>); };

describe('AI 플랜 품질', () => {
  const plan = (i: number) => ({ id: `plan${i}`, score: 40 + i, area: 'seoul_city,busan', createdAt: '2026-12-20T03:00:00Z', topMetrics: [{ metric: 'tight_schedule', count: 3, total: 9 }, { metric: 'route_failure', count: 1, total: 9 }] });
  const body = {
    window: { days: 30, limit: 100, sinceISO: '', scannedTotal: 12, scoredCount: 12 }, overall: { avgScore: 72, minScore: 41, maxScore: 95 },
    metricFrequency: { tight_schedule: { stops: 80, violations: 12, avgRate: 0.15 } }, byArea: { jeju: { count: 3, avgScore: 55, worstMetric: 'route_failure', worstMetricCount: 4 } },
    worstPlans: Array.from({ length: 10 }, (_, i) => plan(i)), generatedAt: '2026-12-26T00:00:00Z', csTicketCount: 1, errorLogCount: 2, userReportCount: 0,
  };
  it('낮은 플랜은 한 쪽씩 넘기고, 누르면 어긋난 항목이 모두 나온다. 영어 이름이 없다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body })));
    open(<AdminQualityDashboard />, '/admin/quality?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: '낮은 플랜' }));
    expect(document.querySelector('table')).toBeNull();
    expect(screen.getByText('1 / 2')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /서울, 부산/ })[0]);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('시간이 빠듯한 이동 3건')).toBeTruthy();
    expect(within(sheet).getByText('가는 길을 못 찾은 이동 1건')).toBeTruthy();
    expect(within(sheet).getByRole('link', { name: '플랜 열어 보기' }).getAttribute('href')).toBe('/my-plans/plan0');
    expect(english(['plan'])).toEqual([]);
    for (const name of ['점수', '어긋난 것', '지역', '주간 요약']) { fireEvent.click(screen.getByRole('tab', { name, hidden: true })); expect(english(['plan']), name).toEqual([]); }
  });
});

describe('수정 요청 분류', () => {
  const week = { totalRequests: 20, intentDistribution: { stop_swap: 12, no_change: 8 }, llmFallbackCount: 8, llmFallbackRate: 0.4, mutatorFailureCount: 5, mutatorFailureRate: 0.25, avgElapsedMs: 1840, avgRuleConfidence: 0.62, avgFinalConfidence: 0.7, languageBreakdown: { ko: 12, en: 7, unknown: 1 } };
  const log = (over = {}) => ({ _docId: 'l1', ts: '2026-12-25T01:00:00Z', raw_text: '점심 바꿔 주세요', language: 'ko', rule_intent: 'no_change', rule_confidence: 0.2, used_llm_fallback: true, llm_intent: 'stop_swap', llm_confidence: 0.8, final_intent: 'stop_swap', final_confidence: 0.8, mutator_success: false, mutator_code: 'NO_ALTERNATIVE', elapsed_ms: 2100, ...over });
  for (const view of ['short', 'long']) {
    it(`${view === 'short' ? '짧게' : '길게'} 보아도 영어 이름이 없고 숫자는 그대로다`, async () => {
      logs.weekly = { thisWeek: week, lastWeek: week }; logs.recent = [log(), log({ _docId: 'l2', mutator_success: true, mutator_code: null })]; logs.fallback = [log(), log()];
      open(<AdminIntentClassifier />, `/admin/intent-classifier?view=${view}`);
      await screen.findByText('20건 중 8건');
      expect(screen.getByText('40.0%')).toBeTruthy();
      expect(screen.getByText('평균 1.8초')).toBeTruthy();
      expect(screen.getByText('규칙의 확신 62%')).toBeTruthy();
      expect(english([])).toEqual([]);
      if (view === 'long') { expect(screen.getByText('대신 넣을 식당이 없음')).toBeTruthy(); return; }
      for (const name of ['무슨 요청', '언어', '놓친 말', '기록']) { fireEvent.click(screen.getByRole('tab', { name })); expect(english([]), name).toEqual([]); }
      fireEvent.click(screen.getAllByRole('button', { name: /점심 바꿔 주세요/ })[0]);
      await waitFor(() => expect(within(screen.getByRole('dialog')).getByText('못 고침: 대신 넣을 식당이 없음')).toBeTruthy());
      expect(screen.getByText('못 알아들음, 확신 20%')).toBeTruthy();
      expect(english([])).toEqual([]);
    });
  }
  it('모르는 이유은 숨기지 않고 적는다', async () => {
    logs.weekly = { thisWeek: week, lastWeek: week }; logs.recent = [log({ mutator_code: 'BRAND_NEW' })]; logs.fallback = [];
    open(<AdminIntentClassifier />, '/admin/intent-classifier?view=long');
    expect(await screen.findByText('모르는 이유 (BRAND_NEW)')).toBeTruthy();
  });
});
