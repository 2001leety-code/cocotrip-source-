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
import { PayPalBookingButton } from '../../src/components/PayPalBookingButton';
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
vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ ok: false }) })) }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { currentUser: null } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));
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
  const answer = (days: string[]) => ({ ok: true, json: async () => ({ days }) });
  const link = () => { const a = document.querySelector('a[href^="https://paypal.me/"]'); return a && !a.closest('[hidden]') ? a : null; };
  const ref = () => /CT-\d{8}-\d{3}/.exec(document.body.textContent || '')?.[0];
  const qrButton = () => screen.queryByRole('button', { name: /Pay via QR|QR 로 결제|QRで決済|QR支付/ });
  const ui = (over: Record<string, unknown>, lang = 'en') => <MemoryRouter><LanguageProvider><PayPalBookingButton {...{ productType: 'charter_seoul_city', passengers: 2, priceKRW: 350000, userEmail: 'guest@example.com', lang, ...over } as never} /></LanguageProvider></MemoryRouter>;
  const openQr = (over: Record<string, unknown>, lang?: string) => { const view = render(ui(over, lang)); fireEvent.click(qrButton()!); return view; };
  beforeEach(() => { vi.useRealTimers(); vi.stubEnv('VITE_PAYPAL_ME_USERNAME', 'demo'); });
  it('답을 기다리는 동안에는 QR 이 없고, 열린 날이라는 답이 오면 나온다', async () => {
    let reply!: (value: unknown) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { reply = resolve; })));
    openQr({ dateStart: '2027-01-21' });
    expect(screen.getByTestId('qr-day-checking')).toBeInTheDocument();
    expect(document.querySelector('a[href^="https://paypal.me/"]')).toBeNull();
    reply(answer(['2027-01-20']));
    await waitFor(() => expect(link()).not.toBeNull());
    expect(screen.queryByTestId('qr-day-checking')).toBeNull();
    expect(fetch).toHaveBeenCalledWith('/api/day-blocks', expect.objectContaining({ cache: 'no-store' }));
  });
  it.each([
    ['첫날', { dateStart: '2027-01-20', dateEnd: '2027-01-20' }, 'en', 'Back'],
    ['마지막 날(1박2일, inclusive)', { dateStart: '2027-01-19', dateEnd: '2027-01-20' }, 'ko', '뒤로'],
    ['일수만 적은 2박3일(inclusive)', { dateStart: '2027-01-18', durationDays: 3 }, 'ja', '戻る'],
    ['예약일만 적은 투어', { bookingDate: '2027-01-20' }, 'zh', '返回'],
  ])('막은 날이면 QR 대신 다른 날을 고르라고 하고 연락할 곳을 적는다: %s', async (_name, dates, lang, back) => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(['2027-01-20'])));
    const view = openQr(dates, lang);
    const box = await screen.findByTestId('qr-day-blocked');
    expect(box.textContent).toContain(BLOCKED_DAY_NOTE[lang as 'en']);
    expect(box.textContent).toContain('+82 10-8714-0611');
    expect(document.querySelector('a[href^="https://paypal.me/"]')).toBeNull();
    fireEvent.click(within(box).getByRole('button', { name: back }));
    expect(qrButton()).toBeNull(); // 막힌 날에는 QR 단추도 없다
    expect(link()).toBeNull();
    view.unmount();
    openQr({ dateStart: '2027-01-22' }, lang);
    await waitFor(() => expect(link()).not.toBeNull());
  });
  it('달력을 못 읽으면(오류 답, 끊긴 연결, 이상한 답) 열지 않고, 다시 확인하면 새로 읽는다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({}) }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) }).mockResolvedValue(answer([])));
    openQr({ dateStart: '2027-01-21' });
    for (let i = 1; i <= 3; i += 1) {
      const box = await screen.findByTestId('qr-day-failed');
      expect(link()).toBeNull();
      fireEvent.click(within(box).getByRole('button', { name: 'Check again' }));
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(i + 1));
    }
    await waitFor(() => expect(link()).not.toBeNull());
  });
  it('뒤로 갔다 다시 열면 달력을 새로 읽는다', async () => {
    let days: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/day-blocks' ? answer(days) : { ok: false, status: 409, json: async () => ({ ok: false, error: 'try later' }) })));
    openQr({ dateStart: '2027-01-21', p: { paypalBookBtn: 'Book now' } });
    await waitFor(() => expect(link()).not.toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: /back/i })[0]);
    days = ['2027-01-21'];
    vi.stubGlobal('paypal', {});
    fireEvent.click(screen.getByRole('button', { name: /Book now/ })); // 카드 결제가 다시 막히면 QR 단추가 보인다
    await waitFor(() => expect(qrButton()).not.toBeNull());
    fireEvent.click(qrButton()!);
    await screen.findByTestId('qr-day-blocked');
    expect(link()).toBeNull();
  });
  it('QR 을 띄운 채 날짜를 바꾸면 확인할 때까지 가리고, 막은 날에는 내지 않고, 열린 날이면 같은 예약 번호와 적던 메일로 이어진다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(['2027-01-20'])));
    const view = openQr({ dateStart: '2027-01-21' });
    await waitFor(() => expect(link()).not.toBeNull());
    const first = ref();
    const email = () => document.querySelector('input[type="email"]') as HTMLInputElement;
    fireEvent.change(email(), { target: { value: 'typed@example.com' } });
    view.rerender(ui({ dateStart: '2027-01-21', passengers: 3 })); // 날짜가 그대로면 그대로
    expect(link()).not.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    view.rerender(ui({ dateStart: '2027-01-20' }));
    expect(link()).toBeNull();
    await screen.findByTestId('qr-day-blocked');
    expect(link()).toBeNull();
    view.rerender(ui({ dateStart: '2027-01-22' }));
    expect(link()).toBeNull();
    await waitFor(() => expect(link()).not.toBeNull());
    expect([ref(), email().value]).toEqual([first, 'typed@example.com']);
  });
  it('늦게 온 앞 날짜의 답으로 새 날짜를 열지 않는다', async () => {
    const replies: ((value: unknown) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { replies.push(resolve); })));
    const view = openQr({ dateStart: '2027-01-21' });
    view.rerender(ui({ dateStart: '2027-01-20' }));
    await waitFor(() => expect(replies).toHaveLength(2));
    replies[0](answer(['2027-01-20']));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(screen.getByTestId('qr-day-checking')).toBeInTheDocument();
    expect(link()).toBeNull();
    replies[1](answer(['2027-01-20']));
    await screen.findByTestId('qr-day-blocked');
  });
  it('날짜가 없는 상품은 달력을 읽지 않고 바로 연다', async () => {
    vi.stubGlobal('fetch', vi.fn());
    openQr({});
    await waitFor(() => expect(link()).not.toBeNull());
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
