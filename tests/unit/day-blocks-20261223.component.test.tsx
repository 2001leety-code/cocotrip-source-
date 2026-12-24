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
import { BLOCKED_BEFORE_CHARGE, BLOCKED_DAY_NOTE, dayClosedCopy, rangeHasBlockedDay, useBlockedDays } from '../../src/lib/dayBlocks';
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

describe('날짜 예약에는 QR 송금을 내지 않는다(운영자 2026-12-24)', () => {
  const qrButton = () => screen.queryByRole('button', { name: /QR/ });
  const contact = () => document.querySelector('a[href="https://wa.me/821087140611"]');
  const ui = (over: Record<string, unknown>, lang = 'en') => <MemoryRouter><LanguageProvider><PayPalBookingButton {...{ passengers: 2, priceKRW: 350000, userEmail: 'guest@example.com', lang, ...over } as never} /></LanguageProvider></MemoryRouter>;
  beforeEach(() => { vi.useRealTimers(); vi.stubEnv('VITE_PAYPAL_ME_USERNAME', 'demo'); });
  // jsdom 에는 PayPal client id 가 없어 "PayPal 을 못 열었다" 화면이 바로 뜬다.
  it.each([
    ['ko', 'charter_seoul_city', { dateStart: '2027-01-21' }, '결제 창이 열리지 않으면'],
    ['en', 'airport_seoul_central', { dateStart: '2027-01-21' }, 'Payment not opening?'],
    ['ja', 'charter_dmz', { dateStart: '2027-01-21', dateEnd: '2027-01-22', durationDays: 2 }, '決済画面が開かない場合'],
    ['zh', 'tour_seoul_night', { bookingDate: '2027-01-21' }, '如果付款窗口无法打开'],
    ['en', 'charter_custom_combo', {}, 'Payment not opening?'], // 날짜 칸이 비어 와도 여행 상품이면 같다
  ])('%s %s: PayPal 이 안 열리면 QR 대신 WhatsApp 을 알려 준다', (lang, productType, dates, text) => {
    render(ui({ productType, ...dates }, lang));
    expect(document.querySelector('.customer-paypal-error')).not.toBeNull();
    expect(qrButton()).toBeNull();
    expect(contact()?.textContent).toContain(text);
  });
  it('날짜가 없는 AI 플래너는 지금처럼 QR 을 낸다. QR 을 띄운 단추가 날짜 예약으로 바뀌면 QR 이 사라진다', async () => {
    const view = render(ui({ productType: 'ai-planner-full', passengers: 1, priceKRW: 9900 }));
    expect(contact()).toBeNull();
    fireEvent.click(qrButton()!);
    await waitFor(() => expect(document.querySelector('.customer-paypal-fallback')).not.toBeNull());
    view.rerender(ui({ productType: 'charter_seoul_city', dateStart: '2027-01-21' }));
    expect(document.querySelector('.customer-paypal-fallback')).toBeNull();
    expect(qrButton()).toBeNull();
  });
});
