/**
 * AI 플랜을 보는 기한(여행 끝 + 한 달)과 고치는 기한(여행 마지막 날) — 2026-12-29 운영자 결정.
 * 지어낸 플랜만 쓴다.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extendedPeriod, isPlanClosed, isPlanEditClosed, periodForNewPlan, planPeriod, readPlanPeriod,
} from '../../api/_shared/plan-access.js';
import { deletableFrom, planTripEndYmd } from '../../api/_shared/privacy-retention.js';
import { resolvePlanAccess } from '../../api/get-plan.js';
import { buyPeriodLines, editEndedLine, listPeriod, periodCopy, periodDate, planPeriodLine } from '../../src/lib/planPeriodCopy';

const kst = (text: string) => Date.parse(`${text}+09:00`);
const BOUGHT = kst('2026-12-29T10:00:00');
/** 1월 8일부터 사흘 → 1월 10일에 끝난다. */
const TRIP = { startDate: '2027-01-08', durationDays: 3, purchasedAtMs: BOUGHT };
const period = planPeriod(TRIP)!;
const plan = { planId: 'made-up', accessToken: 'made-up-token', isPublic: false, itinerary: { days: [] }, ...period };

describe('기한 계산', () => {
  it('1월 10일에 끝나면 고치기는 10일까지, 보기는 2월 10일까지', () => {
    expect(period).toEqual({
      editUntilYmd: '2027-01-10', viewUntilYmd: '2027-02-10',
      editClosesAtMs: kst('2027-01-11T00:00:00'), viewClosesAtMs: kst('2027-02-11T00:00:00'),
    });
  });

  it('달 끝, 윤년, 하루 여행', () => {
    const until = (startDate: string, durationDays: number) => planPeriod({ startDate, durationDays, purchasedAtMs: BOUGHT })!.viewUntilYmd;
    expect(until('2027-01-31', 1)).toBe('2027-02-28');
    expect(until('2028-01-30', 2)).toBe('2028-02-29');
    expect(until('2027-02-28', 1)).toBe('2027-03-31');
    expect(until('2027-12-31', 1)).toBe('2028-01-31');
  });

  it('비회원 자료를 지우는 날과 같은 날에 닫힌다(더 일찍 닫지 않는다)', () => {
    const input = { startDate: TRIP.startDate, durationDays: TRIP.durationDays };
    expect(kst(`${deletableFrom(planTripEndYmd(input), { months: 1 })}T00:00:00`)).toBe(period.viewClosesAtMs);
  });

  it('여행이 지난 뒤에 샀으면 산 날부터 센다', () => {
    const late = planPeriod({ startDate: '2026-12-01', durationDays: 2, purchasedAtMs: BOUGHT })!;
    expect([late.editUntilYmd, late.viewUntilYmd]).toEqual(['2026-12-29', '2027-01-29']);
  });

  it('산 날은 한국 날짜로 본다', () => {
    const night = Date.parse('2026-12-28T15:30:00Z'); // 한국 29일 0시 30분
    expect(planPeriod({ startDate: '2026-12-01', durationDays: 1, purchasedAtMs: night })!.editUntilYmd).toBe('2026-12-29');
  });

  it.each([
    [{ startDate: '', durationDays: 3 }], [{ startDate: '2027-02-30', durationDays: 3 }], [{ startDate: '2027-01-08' }],
    [{ startDate: '2027-01-08', durationDays: 0 }], [{ startDate: '2027-01-08', durationDays: 2.5 }], [{}],
  ])('날짜를 모르면 기한이 없다 %j', (trip) => expect(planPeriod(trip)).toBeNull());
});

describe('경계', () => {
  it.each([
    ['마지막 날 23:59:59', '2027-02-10T23:59:59', false], ['다음 날 0시', '2027-02-11T00:00:00', true], ['한참 뒤', '2027-06-01T00:00:00', true],
  ])('보기: %s', (_name, at, closed) => expect(isPlanClosed(plan, kst(at))).toBe(closed));

  it.each([
    ['여행 마지막 날 23:59:59', '2027-01-10T23:59:59', false], ['다음 날 0시', '2027-01-11T00:00:00', true], ['보기도 끝난 뒤', '2027-03-01T00:00:00', true],
  ])('고치기: %s', (_name, at, closed) => expect(isPlanEditClosed(plan, kst(at))).toBe(closed));

  it('기한이 적히지 않았거나 이상한 플랜은 닫히지 않는다', () => {
    for (const old of [null, undefined, {}, { viewClosesAtMs: null }, { viewClosesAtMs: 0 }, { viewClosesAtMs: '1' }, { viewClosesAtMs: NaN }]) {
      expect(isPlanClosed(old, kst('2099-01-01T00:00:00'))).toBe(false);
      expect(isPlanEditClosed(old, kst('2099-01-01T00:00:00'))).toBe(false);
    }
  });
});

describe('누구에게 적용하나', () => {
  const at = { startDate: TRIP.startDate, durationDays: TRIP.durationDays, nowMs: BOUGHT };
  it('결제 전에 기한을 본 구매만', () => {
    expect(periodForNewPlan({ ...at, body: { planAccessNotice: 1 } })).toEqual(period);
    expect(periodForNewPlan({ ...at, body: { planAccessNotice: 1, aiCouponCode: 'MADE-UP' } })).toEqual(period);
    for (const body of [undefined, {}, { planAccessNotice: true }, { planAccessNotice: '1' }]) expect(periodForNewPlan({ ...at, body })).toBeNull();
  });
  it('다시 만든 플랜은 원본을 따른다', () => {
    expect(periodForNewPlan({ ...at, body: { revisionOf: 'a' }, original: plan })).toEqual(period);
    expect(periodForNewPlan({ ...at, body: { revisionOf: 'a', planAccessNotice: 1 }, original: {} })).toBeNull();
    expect(periodForNewPlan({ ...at, body: { revisionOf: 'a' }, original: null })).toBeNull();
  });
  it('여행이 늦춰지면 원본도 늦추고, 앞당겨지면 그대로 둔다', () => {
    const later = planPeriod({ ...TRIP, startDate: '2027-03-01' })!;
    expect(extendedPeriod(plan, later)).toEqual(later);
    expect(extendedPeriod({ ...plan, ...later }, period)).toBeNull();
    expect(extendedPeriod({}, later)).toBeNull();
  });
});

describe('서버가 보여 주는 길', () => {
  const open = kst('2027-02-10T12:00:00');
  const closed = kst('2027-02-11T00:00:00');
  it('손님 링크', () => {
    expect(resolvePlanAccess(plan, 'made-up-token', open).access).toBe('full');
    expect(resolvePlanAccess(plan, 'made-up-token', closed)).toEqual({ access: 'closed' });
  });
  it('공유 링크', () => {
    const shared = { ...plan, isPublic: true };
    expect(resolvePlanAccess(shared, '', open).access).toBe('masked');
    expect(resolvePlanAccess(shared, '', closed)).toEqual({ access: 'closed' });
  });
  it('볼 자격이 없으면 닫혔다는 것도 알리지 않는다', () => {
    expect(resolvePlanAccess(plan, 'wrong', closed)).toEqual({ access: 'denied' });
  });
  it('먼저 산 플랜은 언제까지나 열린다', () => {
    const old = { accessToken: 'made-up-token', itinerary: {} };
    expect(resolvePlanAccess(old, 'made-up-token', kst('2099-01-01T00:00:00')).access).toBe('full');
  });
});

describe('손님에게 하는 말', () => {
  it.each(['ko', 'en', 'ja', 'zh'])('%s: 결제 전 안내에 두 날짜가 있고, 날짜를 모르면 말로만', (language) => {
    const lines = buyPeriodLines(TRIP, language, BOUGHT).join(' ');
    expect(lines).toContain(periodDate('2027-02-10', language));
    expect(lines).toContain(periodDate('2027-01-10', language));
    const plain = buyPeriodLines({}, language, BOUGHT).join(' ');
    expect(plain).not.toMatch(/undefined|null|2027|\(\)|（）/);
    const words = periodCopy(language);
    expect(words.closedBody(periodDate('2027-02-10', language))).toContain(periodDate('2027-02-10', language));
    expect(words.closedBody('')).not.toMatch(/undefined|null|\(\s*\)/);
    expect(JSON.stringify(Object.values(words).map((w) => (typeof w === 'function' ? w('X') : w)))).not.toMatch(/—|!/);
  });
  it('마지막 이레에는 곧 닫힌다고 알리고, 닫힌 뒤와 옛 플랜에는 없다', () => {
    expect(planPeriodLine(plan, 'ko', kst('2027-02-03T00:00:00'))?.soon).toBe(false);
    expect(planPeriodLine(plan, 'ko', kst('2027-02-04T00:00:00'))).toMatchObject({ soon: true, text: expect.stringContaining('2027년 2월 10일') });
    expect(planPeriodLine(plan, 'ko', kst('2027-02-11T00:00:00'))).toBeNull();
    expect(planPeriodLine({}, 'ko', BOUGHT)).toBeNull();
    expect(editEndedLine(plan, 'ko', kst('2027-01-10T23:59:59'))).toBeNull();
    expect(editEndedLine(plan, 'ko', kst('2027-01-11T00:00:00'))).toContain('2027년 1월 10일');
    expect(listPeriod({}, 'en')).toBeNull();
    expect(listPeriod(plan, 'en', kst('2027-02-11T00:00:00'))).toEqual({ text: 'Closed after Feb 10, 2027', closed: true });
    expect(readPlanPeriod({ viewUntilYmd: '2027-02-10' })).toBeNull();
  });
});

describe('빠진 길이 없다', () => {
  const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  it('플랜 내용을 내보내는 서버 길은 모두 기한을 본다', () => {
    for (const file of ['api/get-plan.js', 'api/og-image.js', 'api/plan-status.js', 'api/pdf/generate.js', 'api/recalc-transit.js']) expect(read(file), file).toContain('isPlanClosed(');
    expect(read('api/planstest.js')).toContain("result.access === 'closed'");
    for (const file of ['api/_shared/plan-edit-service.js', 'api/ai-planner-modify.js', 'api/_ai_core/paymentGate.js']) expect(read(file), file).toContain('isPlanEditClosed(');
  });
  it('다시 만들기는 횟수를 깎기 전에 막는다', () => {
    const gate = read('api/_ai_core/paymentGate.js');
    const at = gate.indexOf('isPlanEditClosed(origData');
    expect(at).toBeGreaterThan(gate.indexOf("'Unauthorized revision');\n    }\n    // 다시 만들기는"));
    expect(at).toBeLessThan(gate.indexOf('FieldValue.increment(-1)'));
  });
  it('안내를 보여 준 화면만 그 표시를 보낸다', () => {
    expect(read('src/pages/PlannerPage/components/PurchaseSection.tsx')).toContain('<PlanPeriodNotice trip={lastValues.current} language={language} />');
    expect(read('src/pages/PlannerPage/hooks/usePlannerHandlers.ts').match(/planAccessNotice:/g)).toHaveLength(1);
  });
  it('보안 규칙: 주인도 기한까지만 읽고, 목록 읽기는 운영자만', () => {
    const rules = read('firestore.rules');
    const block = rules.slice(rules.indexOf('match /plans/{planId} {'), rules.indexOf('match /push_subscriptions'));
    expect(rules).toContain("plan.get('viewClosesAtMs', null) == null || request.time.toMillis() < plan.viewClosesAtMs");
    expect(block).not.toMatch(/^      allow read/m);
    expect(block).toMatch(/allow get: if \(request\.auth != null && resource\.data\.uid == request\.auth\.uid && planOpen\(resource\.data\)\)/);
    expect(block).toContain('allow list: if isAdminEmail();');
    expect(block.slice(block.indexOf('allow update'), block.indexOf('allow create, delete'))).toContain('&& planOpen(resource.data)');
  });
  it('손님 화면은 플랜 문서를 여러 건 읽지 않는다', () => {
    for (const file of ['src/pages/MyPage.tsx', 'src/sections/MobileHome.tsx', 'src/sections/home/useNextTrip.ts']) {
      expect(read(file), file).not.toContain("collection(db, 'plans')");
    }
  });
});

const http = vi.hoisted(() => ({ doc: null as Record<string, unknown> | null, uid: '' }));
vi.mock('../../api/_ai_core/firestoreAdmin.js', () => ({ initAdminDb: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: Boolean(http.doc), data: () => http.doc }) }) }) }) }));
vi.mock('../../api/_shared/user-auth.js', async (load) => ({ ...(await load() as object), verifyFirebaseIdentityToken: async () => (http.uid ? { ok: true, uid: http.uid } : { ok: false }) }));

describe('GET /api/get-plan', () => {
  const past = { ...period, viewUntilYmd: '2020-02-10', viewClosesAtMs: kst('2020-02-11T00:00:00') };
  beforeEach(() => { http.doc = null; http.uid = ''; });
  async function call(query: Record<string, string>) {
    const { default: handler } = await import('../../api/get-plan.js');
    const out = { status: 0, body: {} as Record<string, unknown> };
    await handler({ method: 'GET', query, headers: {} }, { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
    return out;
  }
  it('닫힌 플랜은 410 과 날짜만 — 내용은 없다', async () => {
    http.doc = { ...plan, ...past, guestEmail: 'made-up@example.com' };
    const got = await call({ planId: 'made-up', token: 'made-up-token' });
    expect(got).toEqual({ status: 410, body: { ok: false, code: 'PLAN_CLOSED', error: expect.any(String), viewUntil: '2020-02-10' } });
  });
  it('로그인한 주인은 까닭을 듣고, 남은 예전처럼 거절된다', async () => {
    http.doc = { ...plan, ...past, uid: 'owner' };
    expect((await call({ planId: 'made-up' })).status).toBe(403);
    http.uid = 'someone-else';
    expect((await call({ planId: 'made-up' })).status).toBe(403);
    http.uid = 'owner';
    expect((await call({ planId: 'made-up' })).status).toBe(410);
  });
  it('기한 안이면 예전과 같다', async () => {
    http.doc = { ...plan, uid: 'owner', viewClosesAtMs: Date.now() + 86_400_000 };
    expect((await call({ planId: 'made-up', token: 'made-up-token' })).status).toBe(200);
    http.uid = 'owner';
    expect((await call({ planId: 'made-up' })).status).toBe(403);
  });
});
