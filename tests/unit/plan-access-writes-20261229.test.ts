/* eslint-disable @typescript-eslint/no-explicit-any -- 지어낸 플랜과 가짜 저장소만 쓴다 */
/**
 * 기한을 적는 곳(플랜 저장)과 막는 곳(고치기, 다시 만들기, PDF, 상태, 이동 시간)을 실제 코드로 돌려 본다.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const h = vi.hoisted(() => ({ db: null as any, uid: 'owner' }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: async () => {} }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({ checkIpRateLimit: async () => ({ ok: true }), getClientIp: () => '1.2.3.4' }));
vi.mock('../../api/_shared/user-auth.js', async (load) => ({ ...(await load() as object), verifyUserToken: async () => ({ ok: true, uid: h.uid, email: 'made-up@example.com' }) }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => ({ uid: h.uid }) }) }));
const launch = vi.hoisted(() => vi.fn(async () => { throw new Error('no browser in this test'); }));
vi.mock('puppeteer-core', () => ({ default: { launch } }));

import { persistPlan } from '../../api/_ai_core/planPersister.js';
import { planPeriodMailLine } from '../../api/_ai_core/emailNotifier.js';
// @ts-expect-error — JS 모듈
import { enforcePaymentAndRevision } from '../../api/_ai_core/paymentGate.js';
import { createEditService } from '../../api/_shared/plan-edit-service.js';
import { validateCommand, applyOperation } from '../../api/_shared/plan-edit-operation.js';
import { planPeriod } from '../../api/_shared/plan-access.js';
import { canonicalJson, canonicalSource } from '../../src/lib/planEditCanonical.js';

const kst = (text: string) => Date.parse(`${text}+09:00`);
const NOW = kst('2026-12-29T10:00:00');
const TRIP = { startDate: '2027-01-08', durationDays: 3 };
const PERIOD = planPeriod({ ...TRIP, purchasedAtMs: NOW })!;
const FIELDS = ['editClosesAtMs', 'editUntilYmd', 'viewClosesAtMs', 'viewUntilYmd'];
const pick = (doc: any) => Object.fromEntries(FIELDS.filter((k) => k in doc).map((k) => [k, doc[k]]));

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); h.uid = 'owner'; launch.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

function buy(db: any, body: Record<string, unknown>, uid: string | null = 'owner') {
  return persistPlan(db, {
    body: { regions: ['seoul'], adults: 2, ...TRIP, ...body },
    itinerary: { tour_title: 'Made-up trip', days: [{ day: 1, stops: [{ name: 'Made-up park' }] }] },
    uid, vehicle: 'sedan', priceKRW: 1, priceUSD: 1, guestName: 'Made Up', pax: 2, styles: [], area: 'seoul', duration: 'multi_day',
    startDate: (body.startDate as string) || TRIP.startDate, email: null, language: 'en', dietary: [], foodIndex: [],
  } as any);
}
const rows = (db: any) => db.__dump() as Record<string, any>;

describe('플랜을 저장할 때', () => {
  it('기한을 본 구매에는 플랜과 목록 줄에 기한이 적힌다', async () => {
    const db = createFakeFirestore();
    const { planId } = await buy(db, { planAccessNotice: 1 });
    expect(pick(rows(db)[`plans/${planId}`])).toEqual(PERIOD);
    expect(rows(db)[`plans/${planId}`].accessNoticeVersion).toBe(1);
    expect(pick(rows(db)[`users/owner/plans/${planId}`])).toEqual(PERIOD);
  });
  it('무료 쿠폰과 비회원도 같다', async () => {
    const db = createFakeFirestore();
    const { planId, accessToken } = await buy(db, { planAccessNotice: 1 }, null);
    expect(accessToken).toBeTruthy();
    expect(pick(rows(db)[`plans/${planId}`])).toEqual(PERIOD);
  });
  it('기한을 보지 않은 구매(옛 탭)와 날짜를 모르는 플랜에는 적지 않는다', async () => {
    for (const body of [{}, { planAccessNotice: 1, durationDays: undefined }, { planAccessNotice: 1, startDate: 'soon' }]) {
      const db = createFakeFirestore();
      const { planId } = await buy(db, body);
      expect(pick(rows(db)[`plans/${planId}`])).toEqual({});
      expect(pick(rows(db)[`users/owner/plans/${planId}`])).toEqual({});
    }
  });
  const original = { planId: 'first', uid: 'owner', status: 'ready', revisionCredits: 1, ...PERIOD };
  it('늦춰서 다시 만들면 새 플랜도 원본도 새 날짜를 따른다', async () => {
    const db = createFakeFirestore({ 'plans/first': original, 'users/owner/plans/first': { planId: 'first', tourTitle: 'keep', ...PERIOD } });
    const { planId } = await buy(db, { revisionOf: 'first', startDate: '2027-03-01' });
    const later = planPeriod({ startDate: '2027-03-01', durationDays: 3, purchasedAtMs: NOW });
    expect(pick(rows(db)[`plans/${planId}`])).toEqual(later);
    expect(rows(db)['plans/first']).toMatchObject({ ...later, revisionCredits: 1 });
    expect(rows(db)['users/owner/plans/first']).toMatchObject({ ...later, tourTitle: 'keep' });
  });
  it('앞당겨 다시 만들면 원본은 그대로다', async () => {
    const db = createFakeFirestore({ 'plans/first': original });
    const { planId } = await buy(db, { revisionOf: 'first', startDate: '2027-01-02' });
    expect(rows(db)[`plans/${planId}`].viewUntilYmd).toBe('2027-02-04');
    expect(pick(rows(db)['plans/first'])).toEqual(PERIOD);
  });
  it('먼저 산 플랜을 다시 만들면 새 플랜에도 기한이 없다', async () => {
    const old = { planId: 'first', uid: 'owner', status: 'ready', revisionCredits: 1 };
    const db = createFakeFirestore({ 'plans/first': old });
    const { planId } = await buy(db, { revisionOf: 'first', planAccessNotice: 1 });
    expect(pick(rows(db)[`plans/${planId}`])).toEqual({});
    expect(rows(db)['plans/first']).toEqual(old);
  });
});

describe('일정이 준비됐다는 메일', () => {
  it('기한이 있는 플랜에만 한 줄 붙는다', async () => {
    const db = createFakeFirestore({ 'plans/a': PERIOD, 'plans/b': { uid: 'x' } });
    expect(await planPeriodMailLine({ db, planId: 'a' })).toContain('until Jan 10, 2027 and view it until Feb 10, 2027 (Korea time)');
    expect(await planPeriodMailLine({ db, planId: 'b' })).toBe('');
    expect(await planPeriodMailLine({ db: { collection: () => { throw new Error('down'); } } as any, planId: 'a' })).toBe('');
  });
});

describe('고치는 기한', () => {
  const doc = (extra: object = PERIOD) => ({ planId: 'p', uid: 'owner', status: 'ready', accessToken: 'made-up', revisionCredits: 2, input: {}, itinerary: { days: [{ day: 1, stops: [{ name: 'A' }, { name: 'B' }] }] }, ...extra });
  const cases = [['여행 마지막 날', '2027-01-10T23:59:59', true], ['그다음 날', '2027-01-11T00:00:00', false], ['보기도 끝난 뒤', '2027-02-11T00:00:00', false]] as const;

  it.each(cases)('손으로 고치기: %s', async (_name, at, allowed) => {
    const db = createFakeFirestore({ 'plans/p': doc() });
    const service = createEditService({ db, validateCommand, canonicalJson, canonicalSource, applyOperation, cleanDays: (d: any) => d, now: () => kst(at) } as any);
    const command = { planId: 'p', requestId: 'r', expectedFingerprint: createHash('sha256').update(canonicalSource(doc())).digest('hex'), operation: { type: 'delete', dayIndex: 0, stopIndex: 0 } };
    if (allowed) await expect(service.execute('owner', command)).resolves.toMatchObject({ ok: true });
    else {
      await expect(service.execute('owner', command)).rejects.toMatchObject({ status: 409, code: 'PLAN_EDIT_CLOSED', outcome: 'not_applied' });
      expect(rows(db)['plans/p']).toEqual(doc());
    }
  });

  it('이미 저장된 고치기를 다시 물으면 기한이 지났어도 같은 답을 준다', async () => {
    const db = createFakeFirestore({ 'plans/p': doc() });
    let at = kst('2027-01-10T23:59:59');
    const service = createEditService({ db, validateCommand, canonicalJson, canonicalSource, applyOperation, cleanDays: (d: any) => d, now: () => at } as any);
    const command = { planId: 'p', requestId: 'r', expectedFingerprint: createHash('sha256').update(canonicalSource(doc())).digest('hex'), operation: { type: 'delete', dayIndex: 0, stopIndex: 0 } };
    const first = await service.execute('owner', command);
    at = kst('2027-01-11T00:00:05');
    expect(await service.execute('owner', command)).toEqual(first);
  });

  it.each(cases)('다시 만들기: %s — 막힐 때 횟수가 줄지 않는다', async (_name, at, allowed) => {
    vi.setSystemTime(kst(at));
    const db = createFakeFirestore({ 'plans/p': doc() });
    const got = await enforcePaymentAndRevision({ revisionOf: 'p', revisionToken: 'made-up' }, db, 'made-up@example.com', 'owner');
    if (allowed) { expect(got.isRevision).toBe(true); expect(rows(db)['plans/p'].revisionCredits).toBe(1); }
    else { expect(got.rejection).toMatchObject({ statusCode: 409, code: 'PLAN_EDIT_CLOSED' }); expect(rows(db)['plans/p'].revisionCredits).toBe(2); }
  });

  it('먼저 산 플랜은 몇 년 뒤에도 다시 만들 수 있다', async () => {
    vi.setSystemTime(kst('2030-01-01T00:00:00'));
    const got = await enforcePaymentAndRevision({ revisionOf: 'p', revisionToken: 'made-up' }, createFakeFirestore({ 'plans/p': doc({}) }), 'made-up@example.com', 'owner');
    expect(got.isRevision).toBe(true);
  });

  it('남의 플랜이면 기한이 아니라 권한으로 거절한다', async () => {
    vi.setSystemTime(kst('2027-03-01T00:00:00'));
    const got = await enforcePaymentAndRevision({ revisionOf: 'p', revisionToken: 'wrong' }, createFakeFirestore({ 'plans/p': doc() }), 'x@example.com', 'stranger');
    expect(got.rejection).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });
});

function answer() {
  const out: any = { statusCode: 0, body: null };
  out.writeHead = (s: number) => { out.statusCode = s; return out; };
  out.status = (s: number) => { out.statusCode = s; return out; };
  out.setHeader = () => out;
  out.json = (b: any) => { out.body = b; return out; };
  out.end = (b: any) => { try { out.body = JSON.parse(b); } catch { out.body = b; } return out; };
  return out;
}

describe('보는 기한이 끝난 뒤', () => {
  const closedPlan = { planId: 'p', uid: 'owner', status: 'ready', input: { area: 'seoul' }, itinerary: { tour_title: 'Made-up trip', days: [{ day: 1, stops: [] }] }, ...PERIOD };
  it('PDF 를 새로 만들지 않는다', async () => {
    const { default: handler } = await import('../../api/pdf/generate.js');
    h.db = createFakeFirestore({ 'plans/p': closedPlan });
    vi.setSystemTime(kst('2027-02-11T00:00:00'));
    const res = answer();
    await handler({ method: 'POST', headers: { authorization: 'Bearer made-up' }, body: { planId: 'p' } }, res);
    expect(res).toMatchObject({ statusCode: 410, body: { code: 'PLAN_CLOSED', viewUntil: '2027-02-10' } });
    expect(launch).not.toHaveBeenCalled();
    vi.setSystemTime(kst('2027-02-10T23:59:59'));
    await handler({ method: 'POST', headers: { authorization: 'Bearer made-up' }, body: { planId: 'p' } }, answer());
    expect(launch).toHaveBeenCalledTimes(1);
  });
});
