/* eslint-disable @typescript-eslint/no-explicit-any -- Firestore 문서·ESM .js 모킹 스캐폴딩. */
/**
 * 텔레그램 아침 알림 한 통 (2026-12-22, 운영자 "텔레그램에 이렇게 알림이 계속와").
 * 잠그는 것:
 *   1. 즉시 알림(예약·결제·취소/환불·오류·손님 문의)은 그대로 — 이 알림을 잃는 것이 가장 나쁜 결과다.
 *   2. 따로 오던 아침 글의 예약 실행은 꺼지고 08:30 한 통만 남는다. 아침 글에 실릴 점검은 그보다 먼저 돈다.
 *   3. 한 통의 글: 0건 줄은 없고, 조회 실패는 반드시 보이고, 손님 이름·연락처는 없다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const state = vi.hoisted(() => ({ db: null as any, enqueue: { ok: true, added: true } as any, transit: [] as any[], stuck: [] as any[] }));
const notifyLong = vi.hoisted(() => vi.fn(async (_category: string, _msg: string, _opts?: unknown) => ({ ok: true })));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperatorLong: notifyLong, notifyOperator: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getBooksRate: async () => ({ krwPerUsd: 1450, source: 'test', fetchedAt: new Date() }) }));
vi.mock('../../api/onboarding-coupons.js', () => ({ isOnboardingPromoOpen: () => true }));

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const crons: { path: string; schedule: string }[] = JSON.parse(read('vercel.json')).crons;
const schedulesOf = (job: string) => crons.filter((c) => c.path.endsWith(`job=${job}`)).map((c) => c.schedule);

const { buildMessage, buildTodayTrips, morningBriefingTask } = await import('../../api/_crons/morning-briefing.js') as any;
const { immediateFindings, default: watchdogHandler } = await import('../../api/_crons/ops-watchdog.js') as any;
const { groupOperatorTodo } = await import('../../api/_crons/operator-todo-reminder.js') as any;
const { activeServiceKey, TRANSIT_SERVICES } = await import('../../api/_shared/transitServiceConfig.js') as any;
const { checkTransitService } = await import('../../api/_shared/opsWatchdogChecks.js') as any;
const { discordSafeText } = await import('../../api/_shared/discord-safe-text.js') as any;

describe('1. 즉시 알림은 그대로 나간다', () => {
  // [파일, 그 파일에 남아 있어야 하는 발송 호출]
  const IMMEDIATE: [string, string, RegExp][] = [
    ['새 예약 배차', 'api/booking-processor.js', /telegramDispatch, sendDispatchAlert\)/],
    ['새 예약 결제', 'api/booking-processor.js', /telegramPayment, sendBookingPaymentAlert\)/],
    ['예약 취소·환불', 'api/cancelBooking.js', /notify\(\s*'booking'/],
    ['예약 변경', 'api/modifyBooking.js', /sendPlainOperatorAlert\(/],
    ['손님 문의 (채팅)', 'api/chat.js', /'inquiry'/],
    ['손님 문의 (폼)', 'api/inquiry-submit.js', /'inquiry'/],
    ['MOOD 예약', 'api/mood-book.js', /notify\(/],
    ['MOOD 취소', 'api/mood-cancel.js', /notify\(/],
    ['배차 안 된 예약', 'api/_crons/dispatch-reminder.js', /notifyOperatorLong\('dispatch'/],
  ];
  it.each(IMMEDIATE)('%s — %s', (_name, file, call) => {
    expect(read(file)).toMatch(call);
  });

  it('즉시 알림을 보내는 파일은 아침 요약 모듈에 기대지 않는다', () => {
    for (const [, file] of IMMEDIATE) expect(read(file)).not.toMatch(/morning-briefing|collectOperatorTodo/);
  });

  it('결제·예약 뒤처리 점검은 계속 5분마다, 배차 확인은 하루 두 번 돈다', () => {
    for (const job of ['dispatch-timeout-sweep', 'processor-retry-sweep', 'email-retry-sweep', 'inquiry-response-sweep',
      'owner-notification-sweep', 'ai-planner-retry-sweep', 'slot-pending-sweep', 'plan-streaming-sweep', 'refund-settle-sweep']) {
      expect(schedulesOf(job), job).toEqual(['*/5 * * * *']);
    }
    expect(schedulesOf('dispatch-reminder')).toEqual(['0 0 * * *', '0 9 * * *']);
  });

  it('감시원: 결제 이상·미인도·오류 폭증·처음 보는 종류는 카드가 저장돼도 즉시', () => {
    const urgent = ['integrity', 'overcharge', 'plan-stuck', 'error-surge', 'brand-new-kind'].map((kind) => ({ severity: 'critical', kind }));
    expect(immediateFindings(urgent, new Set(urgent))).toEqual(urgent);
  });

  it('감시원: 교통 만료는 카드에 남았을 때만 아침까지 기다리고, 저장 실패면 즉시', () => {
    const later = ['transit-expiry', 'transit-quota'].map((kind) => ({ severity: 'critical', kind }));
    expect(immediateFindings(later, new Set(later))).toEqual([]);
    expect(immediateFindings(later, new Set())).toEqual(later);
    expect(immediateFindings([{ severity: 'warning', kind: 'overcharge' }], new Set())).toEqual([]);
  });
});

describe('2. 예약 실행 — 아침 글은 08:30 하나', () => {
  it('따로 오던 모닝 리포트·To-do 는 예약 실행이 없다', () => {
    expect(schedulesOf('daily-report')).toEqual([]);
    expect(schedulesOf('operator-todo-reminder')).toEqual([]);
  });
  it('초안(08:00) → 감시원(08:20) → 아침 요약(08:30) 순서', () => {
    expect(schedulesOf('content-draft')).toEqual(['0 23 * * *']);
    expect(schedulesOf('ops-watchdog')).toEqual(['20 23 * * *']);
    expect(schedulesOf('morning-briefing')).toEqual(['30 23 * * *']);
  });
  it('콘텐츠 초안은 텔레그램 발송 코드를 갖지 않는다', () => {
    expect(read('api/_crons/content-draft.js')).not.toMatch(/notifyOperator|telegram\.js/);
  });
});

describe('TMAP — 쓴 만큼 내는 요금제라 한도 경고가 없다', () => {
  const quota = (env: Record<string, string>) => checkTransitService(TRANSIT_SERVICES, { nowMs: Date.parse('2026-12-22T00:00:00Z'), activeKey: activeServiceKey(env), plansYesterday: 7 })
    .findings.filter((f: any) => f.kind === 'transit-quota');
  it('기본은 유료 → 어제 플랜 7개여도 경고 없음', () => expect(quota({ TRANSIT_PROVIDER: 'tmap' })).toEqual([]));
  it('TMAP_PAID=false 로 무료라고 적으면 다시 경고', () => expect(quota({ TRANSIT_PROVIDER: 'tmap', TMAP_PAID: 'false' })).toHaveLength(1));
});

const NOW = new Date('2026-12-22T23:30:00Z'); // KST 12/23 (수) 08:30
const agg = (over: Record<string, any> = {}) => ({
  window: { yStartMs: Date.parse('2026-12-21T15:00:00Z'), todayStartMs: Date.parse('2026-12-22T15:00:00Z') },
  revenue: { usd: 0, count: 0 }, trends: { week: { usd: 0, count: 0 }, month: { usd: 0, count: 0 } },
  byProduct: { 전세: { usd: 0, count: 0 } }, aiPlanner: { paidCount: 0, feeUsd: 0 }, newUsers: 0,
  errors: { total: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0 }, top: [] },
  customer: { newTickets: 0, reviewsSent: 0 }, meta: { excludedBypass: 0, excludedCanceled: 0 }, ...over,
});
const NO_PH = { skipped: true, reason: 'not_configured' };
const NONE = { total: 0, byType: {}, top: [] };

describe('3. 한 통의 글', () => {
  it('조용한 날은 한 줄로 끝나고 "0건" 이 없다', () => {
    const msg = buildMessage(agg(), 1450, NO_PH, NONE, { totalUsd: 0.4, byModel: {} }, []);
    expect(msg).toBe('☀️ <b>코코트립 아침 요약</b>\n📅 12월 23일 (수)\n\n어제는 새 예약·가입·문의·오류가 없었어요.\n\n🌐 cocotripkr.com/admin');
  });

  it('한 시간 넘게 안 끝난 환불은 챙길 일 맨 위에 한 줄, 없으면 줄도 없다', () => {
    const make = (openRefunds: number) => buildMessage(agg(), 1450, NO_PH, NONE, null, [], undefined, { openRefunds });
    expect(make(2)).toContain('📌 챙길 일\n  · 아직 끝나지 않은 환불 <b>2건</b>');
    expect(make(0)).not.toContain('환불');
  });

  it('조회에 실패하면 "없었어요" 라고 하지 않고 못 불러온 것을 적는다', () => {
    const msg = buildMessage(agg(), 1450, { skipped: true, reason: 'http_401' }, NONE, null, ['예약']);
    expect(msg).not.toContain('없었어요');
    expect(msg).toContain('⚠️ 못 불러온 것: 예약, 방문자 통계');
  });

  it('있는 것만 한 줄씩: 매출·문의·오류·챙길 일·결정·초안', () => {
    const msg = buildMessage(
      agg({ revenue: { usd: 120, count: 1 }, byProduct: { 전세: { usd: 120, count: 1 } }, trends: { week: { usd: 120, count: 1 }, month: { usd: 300, count: 3 } }, customer: { newTickets: 2, reviewsSent: 0 } }),
      1450, { skipped: false, visitors: 37, conversions: 0 }, { total: 2, byType: {}, top: [{ title: '결제액 이상 — tour', type: 'payment-audit' }] }, null, [], undefined,
      { trips: [{ time: '09:00', text: '전세 투어 (DMZ) 2명', unassigned: true }], todoGroups: [{ key: 'stale', label: '오래된 미처리 예약', count: 18, lines: [] }], draftCount: 1 },
    );
    for (const line of [
      '🚐 오늘 출발 <b>1건</b>', '  · 09:00 전세 투어 (DMZ) 2명 · <b>기사 미배정</b>',
      '💰 어제 매출 <b>$120.00</b> · 1건 (₩174,000) · 이번달 $300.00(3건)', '💬 신규 문의 <b>2건</b>', '👀 어제 방문자 <b>37명</b>',
      '  · 오래된 미처리 예약 <b>18건</b>', '  · 승인/거절 대기 <b>2건</b>', '     - 결제액 이상 — tour', '🗂 SNS 글 초안 <b>1건</b>',
      '🌐 cocotripkr.com/admin/decisions',
    ]) expect(msg.split('\n')).toContain(line);
    expect(msg).not.toMatch(/[^\d]0(건|명)/);

    const copy = discordSafeText(msg);
    for (const line of ['오늘 출발: 1건', '신규 문의: 2건', '오래된 미처리 예약: 18건', '승인/거절 대기: 2건', 'SNS 글 초안: 1건']) expect(copy).toContain(line);
  });

  it('챙길 일 묶음: 0건은 빠지고 이메일은 넣지 않는다', () => {
    const groups = groupOperatorTodo({
      refundRequests: [{ bookingRef: 'CT-1', userEmail: 'guest@example.com', amountUSD: '100.00', ageHours: 30 }], cs_tickets: [],
      unprocessedStaleCount: 18, staleItems: [{ orderID: 'OLD1', userEmail: 'guest@example.com', amountUSD: '10.00', ageHours: 2400 }],
    });
    expect(groups.map((g: any) => [g.key, g.count])).toEqual([['refundRequests', 1], ['stale', 18]]);
    expect(JSON.stringify(groups)).not.toContain('guest@example.com');
  });

  it('오늘 출발: 취소·테스트·AI 플래너는 빼고 시간순, 손님 이름 없음', () => {
    const trips = buildTodayTrips([
      { id: 'A', status: 'CONFIRMED', productType: 'charter_dmz', pickupTime: '13:00', paxCount: 4, customerName: 'Kim Guest', driver: '박기사' },
      { id: 'B', status: 'CONFIRMED', productType: 'charter_seoul_city', pickupTime: '08:00', paxCount: 2 },
      { id: 'C', status: 'CANCELED', productType: 'charter_dmz', pickupTime: '07:00' },
      { id: 'D', status: 'REFUNDED', productType: 'charter_dmz', pickupTime: '07:00' },
      { id: 'TEST-E', status: 'CONFIRMED', productType: 'charter_dmz', pickupTime: '07:00' },
      { id: 'F', status: 'CONFIRMED', productType: 'ai_planner_full', pickupTime: '07:00' },
      { id: 'G', status: 'CONFIRMED', productType: 'charter_busan' },
    ], [{ id: 'm1', status: 'confirmed', startTime: '10:30', serviceType: 'vehicle', clientName: '비밀 업체' }, { id: 'm2', status: 'cancelled', startTime: '09:00' }]);
    expect(trips.map((t: any) => [t.time, t.unassigned])).toEqual([['08:00', true], ['10:30', false], ['13:00', false], ['', true]]);
    expect(JSON.stringify(trips)).not.toMatch(/Kim Guest|비밀 업체|박기사/);
  });
});

describe('morningBriefingTask — 실제 조회부터 발송까지', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.stubEnv('TRANSIT_PROVIDER', 'tmap');
    vi.stubEnv('POSTHOG_PERSONAL_API_KEY', '');
    notifyLong.mockClear();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  const card = (over: Record<string, any>) => ({ status: 'pending', createdAtMs: 1, ...over });
  /** 다중 조건·범위 조회를 흉내내지 않는 아주 작은 대역: 이름별 문서 목록을 그대로 돌려준다. */
  const db = (byName: Record<string, any[]>, broken: string[] = []) => ({
    collection(name: string) {
      const conds: [string, string, any][] = [];
      const q: any = {
        where: (f: string, op: string, v: any) => { conds.push([f, op, v]); return q; },
        limit: () => q, startAfter: () => q,
        doc: (id: string) => ({ get: async () => {
          if (broken.includes(name)) throw new Error('unavailable');
          const row = (byName[name] || []).find((d) => d.id === id);
          return { exists: Boolean(row), data: () => row };
        } }),
        get: async () => {
          if (broken.includes(name)) throw new Error('unavailable');
          const rows = (byName[name] || []).filter((d) => conds.every(([f, op, v]) => (op === '==' ? d[f] === v : op === 'in' ? v.includes(d[f]) : op === '!=' ? d[f] !== undefined && d[f] !== v : true)));
          const docs = rows.map((d) => ({ id: d.id, data: () => d, ref: { collection: () => ({ limit: () => ({ get: async () => ({ empty: true }) }) }) } }));
          return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn: any) => docs.forEach(fn) };
        },
      };
      return q;
    },
  });

  it('한 번만 보내고, 묵은 교통 카드는 빼고, 초안은 따로 센다', async () => {
    state.db = db({
      bookings: [{ id: 'B1', status: 'CONFIRMED', tourDate: '2026-12-23', productType: 'charter_dmz', pickupTime: '09:00', paxCount: 2, bookingRef: 'CT-1', createdAt: '2026-12-01T00:00:00Z' }],
      decision_queue: [
        card({ id: 'd1', type: 'transit', title: '🚦 교통 API 한도 임박', dedupeKey: 'transit-quota-2026-12-20' }),
        card({ id: 'd2', type: 'content_publish', title: '오늘 콘텐츠 발행 검토', dedupeKey: 'content-1' }),
        card({ id: 'd3', type: 'service', title: '🔐 서비스 갱신', dedupeKey: 'service-renewal-x-critical' }),
      ],
    });
    await expect(morningBriefingTask()).resolves.toMatchObject({ statusCode: 200 });
    expect(notifyLong).toHaveBeenCalledTimes(1);
    const msg = notifyLong.mock.calls[0][1];
    expect(msg).toContain('📅 12월 23일 (수)');
    expect(msg).toContain('🚐 오늘 출발 <b>1건</b>');
    expect(msg).toContain('승인/거절 대기 <b>1건</b>');
    expect(msg).toContain('🔐 서비스 갱신');
    expect(msg).not.toContain('교통 API 한도');
    expect(msg).toContain('🗂 SNS 글 초안 <b>1건</b>');
    expect(msg).not.toContain('못 불러온 것');
  });

  it('곧 끝나는 것과 손님 정보 정리: 따로 한 칸, 잘 끝났으면 정리 줄은 없다', async () => {
    vi.setSystemTime(new Date('2027-02-04T23:30:00Z')); // KST 2/5 (금) 08:30
    const done = { id: 'last', ok: true, timedOut: false, checkedAtMs: Date.now() - 4 * 3_600_000 };
    state.db = db({ privacy_retention_state: [done] });
    await morningBriefingTask();
    const msg = notifyLong.mock.calls[0][1];
    expect(msg).toContain('\n\n🗓 곧 끝나거나 다시 볼 것\n  · 2월 6일(1일 뒤): 맛집 지도 맛보기');
    expect(msg).not.toMatch(/손님 정보 정리|못 불러온 것/);
  });

  it('손님 정보 정리 결과를 못 읽으면 글은 나가고 못 불러온 것에 적는다', async () => {
    state.db = db({}, ['privacy_retention_state']);
    await expect(morningBriefingTask()).resolves.toMatchObject({ statusCode: 200 });
    expect(notifyLong.mock.calls[0][1]).toMatch(/못 불러온 것: .*손님 정보 정리 결과/);
  });

  it('예약 조회가 깨져도 글은 나가고, 깨졌다고 적는다', async () => {
    state.db = db({}, ['bookings', 'cs_tickets']);
    await expect(morningBriefingTask()).resolves.toMatchObject({ statusCode: 200 });
    const msg = notifyLong.mock.calls[0][1];
    expect(msg).toMatch(/못 불러온 것: .*예약.*오늘 출발.*바우처 누락/);
    expect(msg).not.toContain('없었어요');
  });

  it('데이터베이스가 없으면 조용히 끝나지 않고 알린다', async () => {
    state.db = null;
    await morningBriefingTask();
    expect(notifyLong).toHaveBeenCalledTimes(1);
  });

  it('할 일 dryRun 은 어드민 화면용 묶음을 주고 알림은 보내지 않는다', async () => {
    const { operatorTodoTask } = await import('../../api/_crons/operator-todo-reminder.js') as any;
    state.db = createFakeFirestore({ 'bookings/REAL-1': { status: 'CONFIRMED', amountUSD: '100.00', createdAt: '2026-12-20T00:00:00Z' } });
    const out = await operatorTodoTask(true);
    expect(out.body.groups.map((g: any) => g.key)).toContain('unprocessedBookings');
    expect(notifyLong).not.toHaveBeenCalled();
  });
});

describe('수정팀 예약 작업 문지기', () => {
  it('인증 없는 호출은 401 이고 감사를 시작하지 않는다', async () => {
    let status = 0;
    let body: any = null;
    const res = { status(code: number) { status = code; return this; }, json(value: unknown) { body = value; return this; } };
    await watchdogHandler({ method: 'GET', headers: {} }, res);
    expect(status).toBe(401);
    expect(body).toMatchObject({ ok: false, code: 'AUTH_REQUIRED' });
  });
});
