// @vitest-environment jsdom
/**
 * 운영 달력에서 막은 날 (2026-12-23) — 달력의 "일정 마감"이 메모일 뿐이라 막은 날도 투어와 차터가 팔렸다.
 * 잠그는 것: 차량이 비어 있는 마감 = 그 날 전체 마감. 투어 달력·차터 5단계·주문·장바구니가 같은 달력을 본다.
 */
import { readFileSync } from 'node:fs';
import React from 'react';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { addDays, blockedTripStart, hasBlockedDay, listBlockedDays, tripExtraDays } from '../../api/_shared/day-blocks.js';
import { BLOCKED_BEFORE_CHARGE, BLOCKED_DAY_NOTE, dayClosedCopy, rangeHasBlockedDay, tripHasBlockedDay, useBlockedDays } from '../../src/lib/dayBlocks';
import { Step5DateOptions } from '../../src/components/charter/Step5DateOptions';
import { PayPalQrPanel } from '../../src/components/PayPalQrPanel';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import type { WizardState } from '../../src/components/charter/types';

void React;

type Block = { date?: string; vehicle?: string; reason?: string };
const store = vi.hoisted(() => ({ blocks: [] as { date?: string; vehicle?: string; reason?: string }[], fail: false, writes: 0 }));

/** where('date', '>=' | '<=', v) 만 아는 달력. 다른 컬렉션은 빈 문서. */
function calendar(blocks: Block[], filters: [string, string][] = []): Record<string, unknown> {
  return {
    where: (_field: string, op: string, value: string) => calendar(blocks, [...filters, [op, value]]),
    get: async () => {
      if (store.fail) throw new Error('calendar down');
      const rows = blocks.filter((b) => filters.every(([op, v]) => (op === '>=' ? String(b.date) >= v : String(b.date) <= v)));
      return { forEach: (fn: (doc: { data: () => Block }) => void) => rows.forEach((row) => fn({ data: () => row })) };
    },
  };
}
const fakeDb = () => ({
  collection: (name: string) => (name === 'calendar_blocks' ? calendar(store.blocks) : {
    doc: () => ({ set: async () => { store.writes += 1; }, get: async () => ({ exists: false, data: () => ({}) }) }),
  }),
});
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => fakeDb() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => true,
}));
const { default: createPaypalOrder } = await import('../../api/createPaypalOrder.js');
const { default: createCartOrder } = await import('../../api/createCartOrder.js');
const { default: dayBlocks } = await import('../../api/day-blocks.js');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T00:00:00Z'));
  store.fail = false; store.writes = 0;
  store.blocks = [
    { date: '2027-01-20', vehicle: '', reason: '가족 일정' },
    { date: '2027-01-21', vehicle: '스타리아 9인승', reason: '정비' },
    { date: '2027-01-25', reason: '전체 휴무' },
    { date: '2027-01-25', vehicle: ' ' },
    { date: 'not-a-date' },
  ];
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: 'ORD', status: 'CREATED' }) })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function call(handler: (req: unknown, res: unknown) => unknown, req: Record<string, unknown>) {
  const out = { status: 0, text: '' };
  await handler({ headers: {}, ...req }, {
    writeHead: (code: number) => { out.status = code; }, setHeader: () => {}, end: (text?: string) => { out.text = text || ''; },
  });
  return { status: out.status, text: out.text, body: JSON.parse(out.text) };
}
const order = (over: Record<string, unknown>) => ({
  productType: 'charter_seoul_city', passengers: 2, durationDays: 1, pickupTime: '09:00', vehicle: 'staria', userEmail: '', ...over,
});

describe('달력 읽기', () => {
  it('차량이 비어 있는 마감만 전체 마감이다', async () => {
    expect(await listBlockedDays(fakeDb() as never, { from: '2027-01-01', to: '2027-12-31' })).toEqual(['2027-01-20', '2027-01-25']);
  });
  it('여러 날 여행은 사이에 낀 마감도 본다', async () => {
    expect(await hasBlockedDay(fakeDb() as never, '2027-01-19', '2027-01-22')).toBe(true);
    expect(await hasBlockedDay(fakeDb() as never, '2027-01-21', '2027-01-24')).toBe(false);
    expect(await hasBlockedDay(fakeDb() as never, '')).toBe(false);
  });
  it('달력을 못 읽으면 판매를 멈추지 않고 기록을 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    store.fail = true;
    expect(await hasBlockedDay(fakeDb() as never, '2027-01-20')).toBe(false);
    expect(await hasBlockedDay(null, '2027-01-20')).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});

describe('공개 답', () => {
  it('날짜만 나가고 까닭과 차량은 나가지 않는다', async () => {
    const out = await call(dayBlocks, { method: 'GET' });
    expect(out).toMatchObject({ status: 200, body: { ok: true, days: ['2027-01-20', '2027-01-25'] } });
    expect(Object.keys(out.body).sort()).toEqual(['days', 'ok']);
    for (const secret of ['가족', '정비', '스타리아']) expect(out.text).not.toContain(secret);
  });
  it('못 읽으면 빈 목록인 척하지 않는다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    store.fail = true;
    expect((await call(dayBlocks, { method: 'GET' })).status).toBe(503);
    expect((await call(dayBlocks, { method: 'POST' })).status).toBe(405);
    log.mockRestore();
  });
});

describe('결제 서버', () => {
  it('마감한 날은 투어와 차터 모두 PayPal 주문을 만들기 전에 거절한다', async () => {
    for (const body of [
      order({ dateStart: '2027-01-20' }),
      order({ bookingDate: '2027-01-20' }),
      order({ productType: 'airport_seoul_central', dateStart: '2027-01-25' }),
      order({ dateStart: '2027-01-19', dateEnd: '2027-01-21' }),
    ]) {
      expect(await call(createPaypalOrder, { method: 'POST', body })).toMatchObject({ status: 410, body: { code: 'DATE_UNAVAILABLE' } });
    }
    expect(global.fetch).not.toHaveBeenCalled();
    expect(store.writes).toBe(0);
  });
  it('차 한 대만 막은 날과 다른 날은 그대로 받는다', async () => {
    for (const dateStart of ['2027-01-21', '2027-01-22']) {
      expect((await call(createPaypalOrder, { method: 'POST', body: order({ dateStart }) })).body.code).not.toBe('DATE_UNAVAILABLE');
    }
  });
  it('장바구니는 어느 항목인지 알려 준다', async () => {
    vi.stubEnv('FEATURE_CART', 'true');
    const items = ['2027-01-22', '2027-01-20'].map((dateStart) => ({ booking: order({ dateStart }) }));
    expect(await call(createCartOrder, { method: 'POST', body: { items } })).toMatchObject({ status: 410, body: { code: 'DATE_UNAVAILABLE', itemIndex: 1 } });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('손님 화면', () => {
  it('달력 답을 받아 날짜를 막고, 답이 없으면 아무 날도 막지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, days: ['2027-01-20'] }) })));
    const { result } = renderHook(() => useBlockedDays());
    await waitFor(() => expect(result.current.has('2027-01-20')).toBe(true));
    expect(rangeHasBlockedDay(result.current, '2027-01-20')).toBe(true);
    expect(rangeHasBlockedDay(result.current, '2027-01-18', '2027-01-21')).toBe(true);
    expect(rangeHasBlockedDay(result.current, '2027-01-21')).toBe(false);
    expect(rangeHasBlockedDay(result.current, '')).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const offline = renderHook(() => useBlockedDays());
    await Promise.resolve();
    expect(offline.result.current.size).toBe(0);
  });
  it.each(['ko', 'en', 'ja', 'zh'] as const)('%s: 차터 5단계가 마감한 날을 말한다', (language) => {
    const state = { origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'seoul-city', vehicle: 'staria', paxCount: 2, startDate: '2027-01-20', pickupTime: '09:00', options: {} } as WizardState;
    const view = (dayBlocked: boolean) => (
      <MemoryRouter><Step5DateOptions state={state} patch={() => {}} language={language} dayBlocked={dayBlocked} termsAgreed={false} onTermsChange={() => {}} /></MemoryRouter>
    );
    const { rerender } = render(view(true));
    expect(screen.getByTestId('charter-blocked-day-note')).toHaveTextContent(BLOCKED_DAY_NOTE[language]);
    rerender(view(false));
    expect(screen.queryByTestId('charter-blocked-day-note')).toBeNull();
  });
});

describe('여행 기간(마지막 날 포함)', () => {
  it('당일 0, 1박2일 1, 2박3일 2 — 날짜로 적어도 일수로 적어도 같다', () => {
    const dateStart = '2027-01-30';
    expect(tripExtraDays({ dateStart })).toBe(0);
    expect(tripExtraDays({ dateStart, dateEnd: dateStart, durationDays: 1 })).toBe(0);
    for (const [dateEnd, durationDays, extra] of [['2027-01-31', 2, 1], ['2027-02-01', 3, 2]] as const) {
      expect(tripExtraDays({ dateStart, dateEnd })).toBe(extra);
      expect(tripExtraDays({ dateStart, durationDays })).toBe(extra);
      expect(addDays(dateStart, extra)).toBe(dateEnd);
    }
  });
  it('주문에 적힌 날짜 칸을 모두 본다', async () => {
    // 마지막 날(dateEnd)은 inclusive — 1박2일이면 다음 날까지, 2박3일이면 이틀 뒤까지 본다.
    expect(await blockedTripStart(fakeDb() as never, { dateStart: '2027-01-19', dateEnd: '2027-01-20' })).toBe('2027-01-19');
    expect(await blockedTripStart(fakeDb() as never, { dateStart: '2027-01-17', dateEnd: '2027-01-19' })).toBeNull();
    const at = (trip: Record<string, unknown>) => blockedTripStart(fakeDb() as never, trip);
    expect(await at({ dateStart: '2027-01-20' })).toBe('2027-01-20');
    expect(await at({ dateStart: '2027-01-18', durationDays: 3 })).toBe('2027-01-18');
    expect(await at({ bookingDate: '2027-01-25' })).toBe('2027-01-25');
    expect(await at({ dateStart: '2027-01-26', bookingDate: '2027-01-25' })).toBe('2027-01-25');
    expect(await at({ dateStart: '2027-01-21', bookingDate: '2027-01-21' })).toBeNull();
    expect(await at({ dateStart: null, bookingDate: '' })).toBeNull();
  });
});

describe('결제 직전에 마감된 날', () => {
  it('손님 언어로 결제되지 않았다고 말한다(모르는 언어는 영어)', () => {
    expect(dayClosedCopy('ko')).toContain('결제는 되지 않았습니다');
    expect(dayClosedCopy('ja')).toContain('お支払いは行われていません');
    expect(dayClosedCopy('zh')).toContain('尚未被扣款');
    expect(dayClosedCopy('fr')).toBe(BLOCKED_BEFORE_CHARGE.en);
  });
});

describe('막은 날의 QR 송금', () => {
  const props = { productType: 'charter_seoul_city', passengers: 2, priceKRW: 100000, priceUSD: 74 };
  const show = (over: Record<string, unknown>) => <MemoryRouter><LanguageProvider><PayPalQrPanel {...props} {...over} /></LanguageProvider></MemoryRouter>;
  const answer = (days: string[]) => ({ ok: true, json: async () => ({ days }) });
  const link = () => document.querySelector('a[href^="https://paypal.me/"]');
  beforeEach(() => { vi.useRealTimers(); vi.stubEnv('VITE_PAYPAL_ME_USERNAME', 'demo'); });
  it('달력 답이 오기 전에는 QR 도 링크도 없고, 열린 날이라는 답이 오면 낸다', async () => {
    let reply!: (value: unknown) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { reply = resolve; })));
    render(show({ dateStart: '2027-01-21' }));
    expect(screen.getByTestId('qr-day-checking')).toBeInTheDocument();
    expect(link()).toBeNull();
    reply(answer(['2027-01-20']));
    await waitFor(() => expect(link()).not.toBeNull());
    expect(screen.queryByTestId('qr-day-checking')).toBeNull();
  });
  it.each([
    ['첫날', { dateStart: '2027-01-20', dateEnd: '2027-01-20' }],
    ['마지막 날(1박2일, inclusive)', { dateStart: '2027-01-19', dateEnd: '2027-01-20' }],
    ['일수만 적은 2박3일(inclusive)', { dateStart: '2027-01-18', durationDays: 3 }],
    ['예약일만 적은 투어', { bookingDate: '2027-01-20' }],
  ])('막은 날이면 QR 대신 다른 날을 고르라고 한다: %s', async (_name, dates) => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(['2027-01-20'])));
    render(show(dates));
    await waitFor(() => expect(screen.getByTestId('qr-day-blocked')).toBeInTheDocument());
    expect(link()).toBeNull();
  });
  it('답을 못 받으면 열지 않고, 다시 확인을 누르면 연다', async () => {
    const calls = vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({}) }).mockResolvedValue(answer([]));
    vi.stubGlobal('fetch', calls);
    render(show({ dateStart: '2027-01-21' }));
    const box = await screen.findByTestId('qr-day-failed');
    expect(link()).toBeNull();
    fireEvent.click(within(box).getAllByRole('button')[0]);
    await waitFor(() => expect(link()).not.toBeNull());
  });
  it('QR 을 본 손님은 날짜가 막힌 날로 바뀌어도, 뒤로 갔다 와도 예약 번호와 신고 칸이 남는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(['2027-01-20'])));
    const shown = vi.fn();
    const view = render(show({ dateStart: '2027-01-21', onQrShown: shown }));
    await waitFor(() => expect(shown).toHaveBeenCalled());
    const ref = shown.mock.calls[0][0] as string;
    view.rerender(show({ dateStart: '2027-01-20', onQrShown: shown }));
    await screen.findByTestId('qr-day-blocked');
    const kept = () => { expect(screen.getByText(ref)).toBeInTheDocument(); expect(document.querySelector('input[type="email"]')).not.toBeNull(); expect(link()).toBeNull(); };
    kept();
    view.unmount();
    const again = render(show({ dateStart: '2027-01-20', bookingRef: ref }));
    await screen.findByTestId('qr-day-blocked');
    kept();
    again.unmount();
  });
  it('뒤로 갔다 같은 날짜의 QR 을 다시 열면 달력을 다시 본다 — 그새 마감했으면 QR 을 내지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(['2027-01-21'])));
    render(show({ dateStart: '2027-01-21', bookingRef: 'CT-20261223-123', qrShown: true }));
    expect(link()).toBeNull();
    await screen.findByTestId('qr-day-blocked');
    expect(link()).toBeNull();
    expect(screen.getByText('CT-20261223-123')).toBeInTheDocument();
    expect(document.querySelector('input[type="email"]')).not.toBeNull();
  });
  it('신고는 화면에서 바꾼 날짜가 아니라 손님이 본 QR 의 날짜와 금액으로 간다', async () => {
    const reports: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).includes('manual-payment-request')) return answer(['2027-01-20']);
      reports.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({ ok: true, data: {} }) };
    }));
    let sent: { shown: { date: string }[] } | undefined;
    const dates = () => sent?.shown.map((r) => r.date);
    let ref = '';
    const onQrShown = vi.fn((r: string, s: typeof sent) => { ref = r; sent = s; });
    const guest = { customerEmail: 'guest@example.com', onQrShown };
    const send = async (count: number) => { fireEvent.click(screen.getByRole('button', { name: /송금|신고|report|sent|paid/i })); await waitFor(() => expect(reports).toHaveLength(count)); return reports[count - 1]; };

    // 21일 QR 을 본 뒤 막힌 20일로 바꾸고 신고
    const first = render(show({ ...guest, dateStart: '2027-01-21' }));
    await waitFor(() => expect(dates()).toEqual(['2027-01-21']));
    first.rerender(show({ ...guest, dateStart: '2027-01-20', priceKRW: 200000, priceUSD: 148 }));
    await screen.findByTestId('qr-day-blocked');
    expect(document.body.textContent).toContain('$74.00 USD'); // 보이는 금액 = 신고하는 금액
    expect(await send(1)).toMatchObject({ dateStart: '2027-01-21', priceKRW: 100000, priceUSD: '74.00', qrShown: [expect.objectContaining({ date: '2027-01-21', productType: 'charter_seoul_city', priceKRW: 100000, priceUSD: '74.00' })] });
    first.unmount();

    // 뒤로 갔다 22일(3일 일정)로 다시 연 경우: 새 QR 의 날짜로 가고, 처음 날짜도 함께 남는다
    const kept = sent;
    render(show({ ...guest, productType: 'charter_dmz', priceKRW: 343200, priceUSD: 254, bookingDate: '2027-01-22', durationDays: 3, bookingRef: ref, qrSent: kept }));
    await waitFor(() => expect(dates()).toEqual(['2027-01-21', '2027-01-22']));
    expect(await send(2)).toMatchObject({ bookingRef: ref, bookingDate: '2027-01-22', durationDays: 3, qrShown: [
      expect.objectContaining({ date: '2027-01-21', productType: 'charter_seoul_city', priceKRW: 100000, priceUSD: '74.00' }),
      expect.objectContaining({ date: '2027-01-22', productType: 'charter_dmz', priceKRW: 343200, priceUSD: '254.00' }),
    ] });
  });
  it('QR 을 띄워 둔 채 그날이 마감되면 QR 을 거두고, 다시 확인하지 못해도 거둔다(다시 되면 낸다)', async () => {
    let days: string[] | null = [];
    vi.stubGlobal('fetch', vi.fn(async () => (days ? answer(days) : Promise.reject(new Error('offline')))));
    const shown = vi.fn();
    render(show({ dateStart: '2027-01-21', onQrShown: shown }));
    await waitFor(() => expect(link()).not.toBeNull());
    days = null;
    fireEvent(document, new Event('visibilitychange'));
    expect(link()).toBeNull(); // 화면으로 돌아오면 답을 받기 전부터 거둔다
    await screen.findByTestId('qr-day-failed');
    days = [];
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(link()).not.toBeNull());
    days = ['2027-01-21'];
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByTestId('qr-day-blocked');
    expect(link()).toBeNull();
    expect(screen.getByText(shown.mock.calls[0][0] as string)).toBeInTheDocument();
    expect(document.querySelector('input[type="email"]')).not.toBeNull();
  });
  it('날짜가 없는 상품은 달력을 읽지 않고 바로 낸다', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(show({}));
    expect(link()).not.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('화면과 서버가 같은 규칙으로 날짜를 본다', async () => {
    const days = new Set(['2027-01-20', '2027-01-25']);
    for (const trip of [
      { dateStart: '2027-01-20' }, { dateStart: '2027-01-21' }, { dateStart: '2027-01-19', dateEnd: '2027-01-20' }, { dateStart: '2027-01-18', durationDays: 2 },
      { dateStart: '2027-01-18', durationDays: 3 }, { bookingDate: '2027-01-25' }, { dateStart: '2027-01-26', bookingDate: '2027-01-25' }, { dateStart: '2027-01-26', dateEnd: '2027-01-24' }, {},
    ]) expect(tripHasBlockedDay(days, trip)).toBe((await blockedTripStart(fakeDb() as never, trip)) !== null);
  });
  it('결제 서버가 거절한 날짜에는 QR 단추도 내지 않는다', () => {
    const src = readFileSync('src/components/PayPalBookingButton.tsx', 'utf8');
    expect(src).toContain("if (outcome.code === 'DATE_UNAVAILABLE') setRefusedDay(dayKey);");
    expect(src).toContain("if (json.code === 'DATE_UNAVAILABLE') setRefusedDay(dayKey);");
    expect(src).toMatch(/!shownPaidQuestion && refusedDay !== dayKey &&/);
  });
});
