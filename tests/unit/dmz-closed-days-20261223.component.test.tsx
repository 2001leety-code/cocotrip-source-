// @vitest-environment jsdom
/**
 * DMZ 쉬는 날 (2026-12-23) — 안내문은 "월요일에 쉰다"고 하는데 예약 달력·차터·서버는 몰라 12/28·1/1 이 팔리고 있었다.
 * 잠그는 것: 표 하나(api/_shared/closed-days.js)를 투어 달력 판정·차터 5단계·주문 생성·날짜 변경이 함께 본다.
 */
import { readFileSync } from 'node:fs';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HOLIDAYS_THROUGH, PUBLIC_HOLIDAYS, accessNote, closedDayNote, courseSwap, isClosedDay } from '../../api/_shared/closed-days.js';
import { composeChatReply, loadChatEntries } from '../../api/_shared/support-chat.js';
import { checkAvailability, REASON_LABELS } from '../../src/data/tour-availability';
import { TOURS } from '../../src/data/tours';
import { Step5DateOptions } from '../../src/components/charter/Step5DateOptions';
import type { WizardState } from '../../src/components/charter/types';

void React;

const state = vi.hoisted(() => ({ snapshots: 0, saved: {} as Record<string, unknown> }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({
    set: async (data: Record<string, unknown>) => { state.snapshots += 1; state.saved = data; },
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

describe('오두산만 쉬는 날은 다른 길을 묻는다 (2026-12-28)', () => {
  const SWAP = ['2027-01-04', '2027-05-10', '2027-05-04', '2027-07-20', '2027-02-10', '2027-12-28'];
  const NO_SWAP = ['2026-12-28', '2027-03-08', '2027-06-14', '2027-05-03', '2027-05-05', '2027-01-01', '2027-02-08', '2027-01-18', '2027-01-19', '2027-05-06', '2028-01-10'];
  it('묻지 않은 곳에서는 닫혀 있고, 동의하면 열린다', () => {
    for (const iso of SWAP) {
      expect(courseSwap('charter_dmz', iso)?.id, iso).toBe('majang');
      expect(isClosedDay('charter_dmz', iso), iso).toBe(true);
      expect(isClosedDay('charter_dmz', iso, { swapAgreed: true }), iso).toBe(false);
      expect(checkAvailability('tour-dmz', iso), iso).toEqual({ available: true });
    }
    for (const iso of NO_SWAP) expect(courseSwap('charter_dmz', iso), iso).toBeNull();
    expect(courseSwap('charter_seoul_city', '2027-01-04')).toBeNull();
  });
  it('서버는 그 길에 동의한 주문만 받는다', async () => {
    for (const over of [{}, { courseSwap: 'other' }, { courseSwap: 'majang', dateStart: '2027-01-01' }]) {
      expect((await post(createPaypalOrder, order('2027-01-04', over))).body.code).toBe('DATE_CLOSED');
    }
    expect((await post(createPaypalOrder, order('', { bookingDate: '2027-01-04' }))).body.code).toBe('DATE_CLOSED');
    // 동의한 날짜와 길을 주문에 남긴다. 예약과 안내는 이 기록만 따른다. 물을 일이 없는 날은 보내도 안 남긴다.
    expect((await post(createPaypalOrder, order('2027-01-04', { courseSwap: 'majang' }))).status).toBe(200);
    expect(state.saved.courseSwapAgreed).toEqual({ id: 'majang', date: '2027-01-04' });
    expect((await post(createPaypalOrder, order('2027-01-05', { courseSwap: 'majang' }))).status).toBe(200);
    expect(state.saved).not.toHaveProperty('courseSwapAgreed');
  });
  it('공항+DMZ 묶음의 안내는 다른 길을 권하지 않고, 월요일에 쉰다고 말한다', () => {
    const combo = closedDayNote('combo_airport_dmz')!;
    for (const text of Object.values(combo)) expect(text).not.toMatch(/마장|Majang|馬場|马场/);
    expect(combo.en).toContain('does not run on Mondays or the day after a holiday period that includes a Monday');
    expect(isClosedDay('combo_airport_dmz', '2027-02-10')).toBe(true); // 설 연휴(월요일이 낌) 다음 날
    expect(closedDayNote('charter_dmz')!.en).toContain('we offer Majang Lake instead');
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
      expect(out).toMatchObject({ status: 410, body: { ok: false, code: 'DATE_CLOSED' } });
    }
    expect(global.fetch).not.toHaveBeenCalled();
    expect(state.snapshots).toBe(0);
  });
  it('여는 날과 다른 투어는 이 검사에 걸리지 않는다', async () => {
    for (const body of [order('2026-12-29'), order('2026-12-28', { productType: 'charter_seoul_city' })]) {
      expect((await post(createPaypalOrder, body)).body.code).not.toBe('DATE_CLOSED');
    }
  });
  it('장바구니도 같은 표로 거절하고 어느 항목인지 알려 준다', async () => {
    vi.stubEnv('FEATURE_CART', 'true');
    const item = (productType: string, dateStart: string, more = {}) => ({ booking: { productType, passengers: 2, durationDays: 1, vehicle: 'staria', dateStart, pickupTime: '09:00', ...more } });
    // 오두산만 쉬는 날(2027-01-04 월요일)은 다른 길에 동의한 줄만 지나간다
    for (const courseSwap of [undefined, 'other']) {
      expect(await post(createCartOrder, { items: [item('charter_dmz', '2027-01-04', { courseSwap })] })).toMatchObject({ status: 410, body: { code: 'DATE_CLOSED', itemIndex: 0 } });
    }
    expect((await post(createCartOrder, { items: [item('charter_dmz', '2027-01-04', { courseSwap: 'majang' })] })).body.code).not.toBe('DATE_CLOSED');
    vi.mocked(global.fetch).mockClear();
    const out = await post(createCartOrder, { items: [item('charter_seoul_city', '2026-12-28'), item('charter_dmz', '2026-12-28')] });
    expect(out).toMatchObject({ status: 410, body: { code: 'DATE_CLOSED', itemIndex: 1 } });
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
  it('오두산만 쉬는 날을 고르면 마장호수 길로 예약하는 투어 페이지를 알려 주고, 아주 쉬는 날에는 없다', () => {
    const { container } = render(<Harness language="en" destinationKey="dmz" />);
    const pick = (value: string) => fireEvent.change(container.querySelector('input[type="date"]')!, { target: { value } });
    pick('2027-01-04');
    expect(screen.getByTestId('charter-swap-tour-link')).toHaveAttribute('href', '/tours/dmz-paju-tour');
    expect(TOURS.some((tour) => tour.slug === 'dmz-paju-tour')).toBe(true);
    pick('2027-02-08');
    expect(screen.queryByTestId('charter-swap-tour-link')).toBeNull();
  });
  it('휴무 규칙이 없는 목적지에는 안내가 없다', () => {
    render(<Harness language="en" destinationKey="seoul-city" />);
    expect(screen.queryByTestId('charter-closed-day-note')).toBeNull();
  });
});

describe('DMZ 파주 새 코스: 임진각, 곤돌라, 오두산, 점심, 아울렛 (2026-12-23 확인)', () => {
  const dmz = TOURS.find((t) => t.id === 'tour-dmz')!;
  const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
  it('가지 않는 곳, 여권, 따로 내는 곤돌라 표, 날씨 중단을 네 언어로 말한다', () => {
    const note = accessNote('charter_dmz')!;
    expect(dmz.highlights.map((h) => h.text)).toContainEqual(note);
    const words = { ko: ['제3땅굴', '도라전망대', '가지 않습니다', '신분증(외국인은 여권)', '들어 있지 않아', '멈출 수'], en: ['does not visit', '3rd Tunnel', 'Dora Observatory', 'passport', 'not in the tour price', 'can stop'], ja: ['行きません', '第3トンネル', '都羅展望台', 'パスポート', '含まれず', '止まる'], zh: ['不去', '第三隧道', '都罗展望台', '护照', '不含', '停运'] };
    for (const lang of LANGS) for (const word of [...words[lang], '₩12,000', '₩10,000']) expect(note[lang], `${lang} ${word}`).toContain(word);
    expect(accessNote('charter_seoul_city')).toBeNull();
  });
  it('일정 = 운영자 코스 다섯 곳, 시간이 겹치지 않고 9시간 안에 돌아온다', () => {
    expect(dmz.stops!.map((s) => s.name.ko)).toEqual(['임진각 평화공원', '임진각 평화곤돌라', '오두산 통일전망대', '점심 — 통일동산', '파주 프리미엄 아울렛']);
    const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const stops = dmz.stops!;
    stops.slice(1).forEach((s, i) => {
      const leave = min(stops[i].time) + stops[i].stay_min!;
      const travel = s.transit_from_prev!.minutes!; // 공원에서 곤돌라까지 걷는 5분도 따로 센다
      expect(min(s.time), s.name.ko).toBeGreaterThanOrEqual(leave + travel);
    });
    const last = stops[stops.length - 1];
    // 아울렛 → 명동 54분(카카오맵 실측)에 낮 교통 여유 25분.
    expect(min(last.time) + last.stay_min! + 80).toBeLessThanOrEqual(min('09:00') + 9 * 60);
  });
  it('같은 상품의 이용 시간은 어디서나 9시간이다', () => {
    expect(dmz.durationHours).toBe(9);
    for (const path of ['src/data/pricing_spec.json', 'api/_pricing_spec.json']) {
      expect(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')).daily_tour_prices.dmz.hours, path).toBe(9);
    }
  });
  it('챗봇도 날씨로 멈춘 날의 환불을 스스로 정하지 않고 사람에게 넘긴다 (상담 규칙 CXL-1 과 같게)', () => {
    // 챗봇은 매뉴얼로만 답한다(2026-12-23): 취소·환불은 언제나 담당자에게 알리고, 규칙에는 날씨 예외가 함께 나간다.
    const entries = loadChatEntries();
    const ask = 'The Peace Gondola stopped because of strong wind. Can I get a refund for the DMZ tour?';
    for (const picked of ['CXL-1', 'TOUR-9', 'TOUR-9,CXL-2', 'none']) {
      const answer = composeChatReply({ raw: `CHECK | status=answer | lang=en | money=no | entries=${picked}`, entries, customerText: ask });
      expect(answer.escalate, picked).toBe(true);
      expect(answer.reply, picked).toMatch(/weather[^\n]*(?:our team|we)[^\n]*/i);
    }
    expect(entries.find((item) => item.id === 'TOUR-10')?.en).toContain('Korean nationals need their ID card');
    const manual = readFileSync('api/_shared/support-manual.js', 'utf8') + readFileSync('api/_shared/support-manual-ja-zh.js', 'utf8');
    for (const word of ['외국인은 여권을, 한국 국적이신 분은 신분증을', 'Korean nationals need their ID card', '韓国籍の方は身分証', '韩国籍游客请携带身份证']) expect(manual).toContain(word);
  });
  it('들르지 않는 곳을 간다고 말하는 글이 없다', () => {
    for (const path of ['src/data/tours.ts', 'src/components/tours/tourSceneData.ts']) {
      const text = readFileSync(path, 'utf8').split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
      expect(text, path).not.toMatch(/제3땅굴|도라산|도라전망대|통일촌|3rd Tunnel|Dorasan|Unification Village/);
    }
    for (const path of ['src/data/pricing_spec.json', 'api/_pricing_spec.json']) {
      expect(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) && readFileSync(path, 'utf8'), path).not.toMatch(/도라산역/);
    }
  });
  it('곤돌라 점검일(2027-01-18~20)은 막고 그 다음 날은 연다', () => {
    for (const day of ['2027-01-18', '2027-01-19', '2027-01-20']) expect(isClosedDay('charter_dmz', day), day).toBe(true);
    expect(isClosedDay('charter_dmz', '2027-01-21')).toBe(false);
    expect(isClosedDay('charter_seoul_city', '2027-01-19')).toBe(false);
  });
  it.each(LANGS)('%s: 차터 날짜 단계도 결제 전에 알린다', (language) => {
    const wizard = (destinationKey: string) => ({ origin: 'SEL_METRO', service: 'day_tour', destinationKey, vehicle: 'staria', paxCount: 2, startDate: '2026-12-29', pickupTime: '09:00', options: {} }) as WizardState;
    const show = (key: string) => render(<MemoryRouter><Step5DateOptions state={wizard(key)} patch={() => {}} language={language} termsAgreed={false} onTermsChange={() => {}} /></MemoryRouter>);
    show('dmz');
    expect(screen.getByTestId('charter-access-note')).toHaveTextContent(accessNote('charter_dmz')![language]);
    cleanup();
    show('seoul-city');
    expect(screen.queryByTestId('charter-access-note')).toBeNull();
  });
});
