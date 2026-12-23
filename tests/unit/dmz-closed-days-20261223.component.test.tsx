// @vitest-environment jsdom
/**
 * DMZ 쉬는 날 (2026-12-23) — 안내문은 "월요일에 쉰다"고 하는데 예약 달력·차터·서버는 몰라 12/28·1/1 이 팔리고 있었다.
 * 잠그는 것: 표 하나(api/_shared/closed-days.js)를 투어 달력 판정·차터 5단계·주문 생성·날짜 변경이 함께 본다.
 */
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HOLIDAYS_THROUGH, PUBLIC_HOLIDAYS, closedDayNote, isClosedDay } from '../../api/_shared/closed-days.js';
import { checkAvailability, REASON_LABELS } from '../../src/data/tour-availability';
import { TOURS } from '../../src/data/tours';
import { Step5DateOptions } from '../../src/components/charter/Step5DateOptions';
import type { WizardState } from '../../src/components/charter/types';

void React;
// 이 시험은 DMZ 를 파는 상태를 본다(2026-12-23 새 예약 멈춤과 따로).
vi.mock('../../api/_shared/sales-pause.js', async (original) => ({ ...(await original() as object), isSalesPaused: () => false }));

const state = vi.hoisted(() => ({ snapshots: 0 }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({
    set: async () => { state.snapshots += 1; },
    get: async () => ({ exists: false, data: () => ({}) }),
  }) }) }),
}));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => true,
}));
const { default: createPaypalOrder } = await import('../../api/createPaypalOrder.js');
const { default: createCartOrder } = await import('../../api/createCartOrder.js');

const NOW = new Date('2026-12-24T00:00:00Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.snapshots = 0;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: 'ORD', status: 'CREATED' }) })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const CLOSED = [
  ['2026-12-25', '평일 공휴일'], ['2026-12-28', '월요일'], ['2027-01-01', '1월 1일'],
  ['2027-02-06', '설 연휴 토요일'], ['2027-02-07', '설날 일요일'], ['2027-02-09', '설 대체공휴일'],
  ['2027-03-01', '삼일절 월요일'], ['2027-05-05', '어린이날'], ['2027-05-13', '부처님오신날'],
  ['2027-09-14', '추석 연휴'], ['2027-09-15', '추석'], ['2027-09-16', '추석 연휴'],
] as const;
const OPEN = [
  ['2026-12-26', '토요일'], ['2026-12-27', '일요일'], ['2026-12-29', '화요일'], ['2027-01-02', '토요일'],
  ['2027-05-01', '토요일 공휴일은 연다'], ['2027-10-03', '일요일 공휴일은 연다'], ['2027-12-25', '토요일 성탄절'],
] as const;

async function post(handler: (req: unknown, res: unknown) => unknown, body: unknown) {
  const out = { status: 0, text: '' };
  await handler({ method: 'POST', headers: {}, body }, {
    writeHead: (code: number) => { out.status = code; }, setHeader: () => {}, end: (text?: string) => { out.text = text || ''; },
  });
  return { status: out.status, body: JSON.parse(out.text) };
}
const order = (dateStart: string, over = {}) => ({
  productType: 'charter_dmz', passengers: 2, durationDays: 1, dateStart, pickupTime: '09:00', vehicle: 'staria', userEmail: '', ...over,
});

describe('휴무표', () => {
  it.each(CLOSED)('%s (%s) = 쉼', (iso) => {
    expect(isClosedDay('charter_dmz', iso)).toBe(true);
    expect(isClosedDay('combo-airport-dmz', iso)).toBe(true);
    expect(isClosedDay('charter_seoul_city', iso), '다른 투어는 그대로').toBe(false);
  });
  it.each(OPEN)('%s (%s) = 엶', (iso) => { expect(isClosedDay('charter_dmz', iso)).toBe(false); });

  it('2027년 공휴일이 공식 합계와 맞는다: 일요일 포함 72일, 주 5일 근무자 휴일 119일', () => {
    let publicDays = 0;
    let restDays = 0;
    for (let d = new Date('2027-01-01T00:00:00Z'); d.getUTCFullYear() === 2027; d.setUTCDate(d.getUTCDate() + 1)) {
      const holiday = Object.prototype.hasOwnProperty.call(PUBLIC_HOLIDAYS, d.toISOString().slice(0, 10));
      const day = d.getUTCDay();
      if (holiday || day === 0) publicDays += 1;
      if (holiday || day === 0 || day === 6) restDays += 1;
    }
    expect([publicDays, restDays]).toEqual([72, 119]);
  });

  it('공휴일을 아직 모르는 해는 열지 않는다', () => {
    expect(HOLIDAYS_THROUGH).toBe('2027-12-31');
    expect(isClosedDay('charter_dmz', '2028-01-04')).toBe(true);
    expect(isClosedDay('charter_seoul_city', '2028-01-04')).toBe(false);
  });

  it('빈 값과 틀린 형식은 이 표가 판단하지 않는다', () => {
    for (const bad of ['', null, undefined, '2026-12-28T00:00', '28/12/2026', 20261228]) expect(isClosedDay('charter_dmz', bad as never)).toBe(false);
    for (const bad of ['', null, undefined, 'constructor']) { expect(isClosedDay(bad, '2026-12-28')).toBe(false); expect(closedDayNote(bad)).toBeNull(); }
  });
});

describe('투어 화면', () => {
  it('안내문이 표의 글과 같은 것이다(4개 언어)', () => {
    const dmz = TOURS.find((t) => t.id === 'tour-dmz');
    const note = closedDayNote('charter_dmz');
    expect(note && Object.keys(note).sort()).toEqual(['en', 'ja', 'ko', 'zh']);
    expect(dmz?.highlights.map((h) => h.text)).toContainEqual(note);
  });
  it('쉬는 날은 달력에서 못 고르고 이유를 말한다', () => {
    for (const [iso] of CLOSED) expect(checkAvailability('tour-dmz', iso), iso).toEqual({ available: false, reason: 'closed' });
    for (const [iso] of OPEN) expect(checkAvailability('tour-dmz', iso), iso).toEqual({ available: true });
    expect(checkAvailability('tour-seoul-city', '2026-12-28')).toEqual({ available: true });
    for (const lang of ['ko', 'en', 'ja', 'zh'] as const) expect(REASON_LABELS.closed[lang].length).toBeGreaterThan(5);
  });
});

describe('서버', () => {
  it.each([['2026-12-28'], ['2027-01-01']])('%s DMZ 주문은 PayPal 주문을 만들기 전에 거절한다', async (iso) => {
    for (const body of [order(iso), order('', { bookingDate: iso })]) {
      const out = await post(createPaypalOrder, body);
      expect(out).toMatchObject({ status: 410, body: { ok: false, code: 'DATE_UNAVAILABLE' } });
    }
    expect(global.fetch).not.toHaveBeenCalled();
    expect(state.snapshots).toBe(0);
  });
  it('여는 날과 다른 투어는 이 검사에 걸리지 않는다', async () => {
    for (const body of [order('2026-12-29'), order('2026-12-28', { productType: 'charter_seoul_city' })]) {
      expect((await post(createPaypalOrder, body)).body.code).not.toBe('DATE_UNAVAILABLE');
    }
  });
  it('장바구니도 같은 표로 거절하고 어느 항목인지 알려 준다', async () => {
    vi.stubEnv('FEATURE_CART', 'true');
    const item = (productType: string, dateStart: string) => ({ booking: { productType, passengers: 2, durationDays: 1, vehicle: 'staria', dateStart, pickupTime: '09:00' } });
    const out = await post(createCartOrder, { items: [item('charter_seoul_city', '2026-12-28'), item('charter_dmz', '2026-12-28')] });
    expect(out).toMatchObject({ status: 410, body: { code: 'DATE_UNAVAILABLE', itemIndex: 1 } });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('차터 5단계', () => {
  function Harness({ language, destinationKey }: { language: 'ko' | 'en' | 'ja' | 'zh'; destinationKey: string }) {
    const [wizard, setWizard] = useState<WizardState>({
      origin: 'SEL_METRO', service: 'day_tour', destinationKey, vehicle: 'staria', paxCount: 2,
      startDate: '2026-12-29', pickupTime: '09:00', options: {},
    } as WizardState);
    return (
      <MemoryRouter>
        <Step5DateOptions state={wizard} patch={(next) => setWizard((prev) => ({ ...prev, ...next }))} language={language} termsAgreed={false} onTermsChange={() => {}} />
      </MemoryRouter>
    );
  }
  const PICK_ANOTHER = { ko: '다른 날을 골라 주세요', en: 'Please pick another day', ja: '別の日をお選びください', zh: '请选择其他日期' };
  it.each(['ko', 'en', 'ja', 'zh'] as const)('%s: 여는 날에는 언제 쉬는지만 말하고, 쉬는 날을 고르면 경고와 함께 다른 날을 권한다', (language) => {
    const { container } = render(<Harness language={language} destinationKey="dmz" />);
    const pick = (value: string) => fireEvent.change(container.querySelector('input[type="date"]')!, { target: { value } });
    const note = () => screen.getByTestId('charter-closed-day-note');
    const calm = () => {
      expect(note()).toHaveTextContent(closedDayNote('charter_dmz', { pickAnother: false })![language]);
      expect(note()).not.toHaveTextContent(PICK_ANOTHER[language]);
      expect(note()).not.toHaveAttribute('role');
    };
    calm(); // 12/29 화요일
    pick('2026-12-28');
    expect(note()).toHaveTextContent(closedDayNote('charter_dmz')![language]);
    expect(note()).toHaveTextContent(PICK_ANOTHER[language]);
    expect(note()).toHaveAttribute('role', 'alert');
    pick('2026-12-30');
    calm();
    pick('');
    calm();
  });
  it('휴무 규칙이 없는 목적지에는 안내가 없다', () => {
    render(<Harness language="en" destinationKey="seoul-city" />);
    expect(screen.queryByTestId('charter-closed-day-note')).toBeNull();
  });
});
