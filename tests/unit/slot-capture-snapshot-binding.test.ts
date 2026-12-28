/**
 * F2 (2026-08-09) — 단건 capture 의 슬롯 확정은 **create 스냅샷 바인딩**만 쓴다 (좌석/돈 critical).
 *
 * 왜: `capturePaypalOrder.js` 는 tourId·tourSlotId·bookingDate·slotCapacity 를 capture-time
 * body 에서 읽어 그대로 confirmSlotLock 에 넘겼다. create 단계에서 서버가 어떤 슬롯을 잠갔는지는
 * `paypal_order_snapshots/{orderID}` 에 남지 않았다 → 두 값이 아무 것에도 묶여 있지 않았다.
 *
 * 그래서 가능했던 일 (돈은 한 번만 내고 좌석 회계를 어긋내는 공격):
 *   1. 값싼/한적한 슬롯으로 주문 생성(pre-lock) → capture 때 body 를 인기 슬롯/다른 날짜로 바꿔
 *      전송 → 결제하지 않은 슬롯에 confirmed 좌석이 올라간다(좌석 선점·타 고객 차단).
 *   2. 실제로 결제한 슬롯의 pending 은 confirm 되지 않고 10분 뒤 sweep 으로 풀린다 →
 *      만석 슬롯이 계속 비어 보이며 무제한 오버부킹.
 *   3. body.slotCapacity 는 #1259 가 서버 재확인을 붙였지만, **어느 슬롯을 재확인할지**가
 *      여전히 body 였다 — 재확인이 공격자가 고른 슬롯에 대해 성공해 버린다.
 *
 * 형제 경로 cart 는 이미 안전하다: `captureCartOrder.js` 가 `cart_orders/{orderID}` 스냅샷의
 * 라인 booking(서버 재계산 + 검증 정원 되쓰기)에서 readSlotFields 로 슬롯을 읽는다.
 * 이 파일은 단건 경로에 같은 계약을 요구한다.
 *
 * 정책 경계:
 *   - 주문 스냅샷 자체가 없거나 불량/조회 실패면 PayPal capture 전에 요청을 거절한다.
 *   - 유효한 주문 스냅샷은 있지만 슬롯 바인딩이 빠졌거나 불일치하면 capture 가 이미 끝났을 수
 *     있으므로 슬롯만 확정하지 않고 운영자 알림을 남긴다.
 *   - 슬롯 없는 상품(AI 플래너·차터 등)은 바인딩도 body 슬롯 필드도 없다 → 아무 것도 하지 않는다.
 *
 * 실제 PayPal·Firestore 는 호출하지 않는다 (전 의존 모듈 mock).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 주문 생성은 출발일 > KST 오늘만 받는다(requireFutureStart) — 날짜를 박아 두면 그날이 지나 시험이 깨진다(2026-12-02).
const FUTURE_START = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

type Dict = Record<string, unknown>;

const dbHolder: { db: unknown } = { db: null };
const confirmCalls: Dict[] = [];
const acquireCalls: Dict[] = [];
const verifyCalls: Dict[] = [];
const alerts: Dict[] = [];
/** fetchServerSlotCapacity 응답 제어 — 정상 / 결정적 거부 / Firestore 장애(throw). */
const verifyHolder: { result: Dict; throws: boolean } = { result: { ok: true, capacity: 8, priceModifierKrw: 0 }, throws: false };
/**
 * 알림 mock 게이트 — 알림 Promise 의 **완료 시점**을 테스트가 잡는다.
 *   defer=true  → releaseAlerts() 전까지 resolve 하지 않음 (호출자가 await 하는지 관측).
 *   rejectWith  → 알림 실패 재현 (결제 성공 응답이 500 으로 바뀌면 안 된다).
 */
const alertGate: { defer: boolean; rejectWith: Error | null; pending: Array<() => void> } = {
  defer: false, rejectWith: null, pending: [],
};
function releaseAlerts() { for (const resolve of alertGate.pending.splice(0)) resolve(); }

vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => dbHolder.db }));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://api.mock' }),
  resolveIsSandbox: () => true,
}));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'TS' } }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({
  throttledTelegramAlert: (a: Dict) => {
    alerts.push(a);
    if (alertGate.rejectWith) return Promise.reject(alertGate.rejectWith);
    if (!alertGate.defer) return Promise.resolve();
    return new Promise<void>((resolve) => { alertGate.pending.push(resolve); });
  },
}));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({
  triggerBookingProcessor: async () => ({ ok: true, outcome: 'completed' }),
  PENDING_PROCESSOR_RETRIES_COLLECTION: 'pending_processor_retries',
}));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: async () => {} }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: async () => {} }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: async () => ({ ok: true, final: true }) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: async () => 1400 }));
// readSlotFields 는 순수 함수 — 실제 구현을 그대로 쓴다(사본을 만들면 계약이 갈라진다).
// DB 를 만지는 3개만 관측 가능한 stub 으로 교체.
vi.mock('../../api/_shared/slot-capacity.js', async (importOriginal) => {
  const actual = await importOriginal<Dict>();
  return {
    ...actual,
    acquireSlotLock: async (args: Dict) => { acquireCalls.push(args); return { ok: true }; },
    confirmSlotLock: async (args: Dict) => { confirmCalls.push(args); return { ok: true, confirmed: 1 }; },
    fetchServerSlotCapacity: async (args: Dict) => {
      verifyCalls.push(args);
      if (verifyHolder.throws) throw new Error('firestore read blip');
      return verifyHolder.result;
    },
  };
});

// @ts-expect-error — JS 핸들러 (타입 선언 없음)
const { default: captureHandler } = await import('../../api/capturePaypalOrder.js');
// @ts-expect-error — JS 핸들러
const { default: createHandler } = await import('../../api/createPaypalOrder.js');

const captureSrc = readFileSync(resolve(process.cwd(), 'api/capturePaypalOrder.js'), 'utf8');
const ORDER_ID = '5O190127TN364715T';

/** 결제된(= create 시 서버가 잠근) 슬롯. 스냅샷 바인딩의 shape = readSlotFields 입력과 동일. */
const PAID_SLOT = {
  tourId: 'tour_quiet',
  tourSlotId: 'slot_09',
  bookingDate: '2099-12-24',
  slotCapacity: 8,
  passengers: 2,
};
/** 공격자가 capture 때 갈아끼우는 값 — 인기 슬롯 + 다른 날짜 + 부풀린 정원 + 부풀린 pax. */
const FORGED_SLOT = {
  tourId: 'tour_popular',
  tourSlotId: 'slot_18',
  bookingDate: '2099-12-25',
  slotCapacity: 999,
};

function snapshotDoc(extra: Dict = {}): Dict {
  return {
    productType: 'charter_seoul_city',
    expectedUSD: '236.00',
    expectedCurrency: 'USD',
    expectedKRW: 330_000,
    passengers: PAID_SLOT.passengers,
    dateStart: PAID_SLOT.bookingDate,
    ...extra,
  };
}

const isPlain = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
function mergeDeep(base: unknown, patch: Dict): Dict {
  if (!isPlain(base)) return { ...patch };
  const out: Dict = { ...base };
  for (const [key, value] of Object.entries(patch)) out[key] = isPlain(value) && isPlain(base[key]) ? mergeDeep(base[key], value) : value;
  return out;
}

/**
 * capture 핸들러용 in-memory Firestore. 주문 스냅샷만 시드하고, 나머지(used_paypal_orders attempt·
 * bookings·pending_processor_retries)는 핸들러가 공유 결제 헬퍼로 실제로 읽고 쓴다.
 * attempt 헬퍼는 트랜잭션 안에서 claimToken 을 재확인하므로 상태 보존이 필수다.
 * 트랜잭션 쓰기는 콜백 종료 후 한 번에 반영(커밋)한다.
 */
function captureDb(snapshot: Dict | null, orderId = ORDER_ID) {
  const writes: Array<{ path: string; data: Dict }> = [];
  const store = new Map<string, Dict>();
  if (snapshot) store.set(`paypal_order_snapshots/${orderId}`, snapshot);
  type Ref = { __path: string };
  const read = (path: string) => {
    const data = store.get(path);
    return { exists: !!data, data: () => (data ? structuredClone(data) : undefined) };
  };
  const apply = (op: 'set' | 'update' | 'delete', path: string, data: Dict = {}, merge = false) => {
    writes.push({ path: op === 'set' ? path : `${op}:${path}`, data });
    if (op === 'delete') { store.delete(path); return; }
    if (op === 'update' && !store.has(path)) throw new Error(`NOT_FOUND ${path}`);
    store.set(path, op === 'update' || merge ? mergeDeep(store.get(path), data) : { ...data });
  };
  const docRef = (name: string, id: string) => {
    const path = `${name}/${id}`;
    return {
      __path: path,
      get: async () => read(path),
      set: async (data: Dict, options?: { merge?: boolean }) => apply('set', path, data, !!(options && options.merge)),
      update: async (data: Dict) => apply('update', path, data),
      delete: async () => apply('delete', path),
    };
  };
  return {
    _writes: writes,
    _store: store,
    collection: (name: string) => ({ doc: (id: string) => docRef(name, id) }),
    runTransaction: async (fn: (tx: Dict) => Promise<unknown>) => {
      const staged: Array<() => void> = [];
      const result = await fn({
        get: async (ref: Ref) => read(ref.__path),
        set: (ref: Ref, data: Dict, options?: { merge?: boolean }) => { staged.push(() => apply('set', ref.__path, data, !!(options && options.merge))); },
        update: (ref: Ref, data: Dict) => { staged.push(() => apply('update', ref.__path, data)); },
        delete: (ref: Ref) => { staged.push(() => apply('delete', ref.__path)); },
      });
      staged.forEach((commit) => commit());
      return result;
    },
  };
}

/** create 핸들러용 db — 스냅샷 set 페이로드를 관측한다. */
function createDb(writes: Array<{ path: string; data: Dict }>) {
  return {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: Dict) => { writes.push({ path: `${name}/${id}`, data }); },
        get: async () => ({ exists: false, data: () => ({}) }),
      }),
    }),
  };
}

function mockRes() {
  const out: { status?: number; body?: Dict } = {};
  return {
    _out: out,
    writeHead(status: number) { out.status = status; return this; },
    end(body?: string) { try { out.body = body ? JSON.parse(body) : undefined; } catch { out.body = { raw: body }; } return this; },
  };
}

/**
 * PayPal capture 응답 — 금액·통화는 스냅샷과 정합(무결성 검증 통과 → 슬롯 단계 도달).
 * 실 Response 처럼 text() 를 제공하고(핸들러는 text 로 읽어 파싱 실패를 UNKNOWN 으로 분류),
 * 요청 URL 의 주문 ID 를 그대로 돌려준다(다른 주문 ID 응답은 capture-id-mismatch = UNKNOWN).
 */
function mockPaypal(value = '236.00') {
  global.fetch = vi.fn(async (url: unknown) => {
    const match = /\/v2\/checkout\/orders\/([^/]+)\/capture$/.exec(String(url));
    const body = {
      id: match ? match[1] : ORDER_ID,
      status: 'COMPLETED',
      payer: { email_address: 'buyer@example.com', name: { given_name: 'Ada', surname: 'L' } },
      purchase_units: [{
        payments: { captures: [{ id: 'CAP-1', status: 'COMPLETED', amount: { value, currency_code: 'USD' } }] },
      }],
    };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
}

/** await 하지 않고 시작 — handler Promise 의 완료 시점을 테스트가 관측한다. */
function startCapture(body: Dict, snapshot: Dict | null, orderId = ORDER_ID) {
  dbHolder.db = captureDb(snapshot, orderId);
  const res = mockRes();
  return captureHandler({ method: 'POST', headers: {}, body: { orderID: orderId, ...body } }, res)
    .then(() => res._out);
}

async function runCapture(body: Dict, snapshot: Dict | null, orderId = ORDER_ID) {
  return startCapture(body, snapshot, orderId);
}

beforeEach(() => {
  confirmCalls.length = 0;
  acquireCalls.length = 0;
  verifyCalls.length = 0;
  alerts.length = 0;
  alertGate.defer = false;
  alertGate.rejectWith = null;
  alertGate.pending.length = 0;
  verifyHolder.result = { ok: true, capacity: 8, priceModifierKrw: 0 };
  verifyHolder.throws = false;
  mockPaypal();
});

// ═══════════ create — 서버가 잠근 슬롯을 스냅샷에 남긴다 ═══════════
describe('createPaypalOrder — 슬롯 바인딩을 주문 스냅샷에 영속화', () => {
  it('🔴 슬롯 주문 → 스냅샷에 tourId/slotId/date/pax + **서버 검증 정원** 저장 (body 999 무시)', async () => {
    const writes: Array<{ path: string; data: Dict }> = [];
    dbHolder.db = createDb(writes);
    verifyHolder.result = { ok: true, capacity: 8, priceModifierKrw: 15_000 };
    global.fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: ORDER_ID }) })) as never;
    const res = mockRes();
    await createHandler({
      method: 'POST',
      headers: {},
      body: {
        productType: 'charter_seoul_city',
        passengers: PAID_SLOT.passengers,
        dateStart: PAID_SLOT.bookingDate,
        tourId: PAID_SLOT.tourId,
        tourSlotId: PAID_SLOT.tourSlotId,
        bookingDate: PAID_SLOT.bookingDate,
        slotCapacity: 999, // 클라가 부풀린 값 — 스냅샷엔 서버 검증값(8)이 들어가야 한다.
        priceModifierKrw: 1, // 요청 필드는 무시 — 신뢰된 slot 문서에서만 읽는다.
      },
    }, res);

    expect(res._out.status).toBe(200);
    const snap = writes.find((w) => w.path === `paypal_order_snapshots/${ORDER_ID}`);
    expect(snap, '스냅샷이 안 쓰였다').toBeTruthy();
    expect(snap!.data.slotBooking).toMatchObject({
      tourId: PAID_SLOT.tourId,
      tourSlotId: PAID_SLOT.tourSlotId,
      bookingDate: PAID_SLOT.bookingDate,
      slotCapacity: 8,
      passengers: PAID_SLOT.passengers,
      priceModifierKrw: 15_000,
    });
    expect(snap!.data.expectedKRW).toBe(365_000);
    expect(snap!.data.expectedUSD).toBe('270.00');
    expect(snap!.data.usdRate).toBe(1350);
    expect(verifyCalls).toHaveLength(1); // pricing 과 capacity 는 같은 metadata 결과를 재사용한다.
    expect(global.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      body: expect.stringContaining('270.00'),
    }));
    // 잠금도 서버 검증 정원으로 (#1258 계약 유지 — 회귀 가드).
    expect(acquireCalls[0]).toMatchObject({ tourId: PAID_SLOT.tourId, slotId: PAID_SLOT.tourSlotId, capacity: 8 });
  });

  it.each([['10:00', '14:00', 409], ['14:00', '14:00', 200], [undefined, '14:00', 409], ['10:00', undefined, 200]])(
    '화면이 본 시작 시각 %s, 지금 %s → %i (다르면 좌석·주문을 만들기 전에 멈춘다)', async (seen, current, status) => {
      const writes: Array<{ path: string; data: Dict }> = [];
      dbHolder.db = createDb(writes);
      verifyHolder.result = { ok: true, capacity: 8, priceModifierKrw: 0, ...(current ? { startTime: current } : {}) };
      global.fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: ORDER_ID }) })) as never;
      const res = mockRes();
      await createHandler({ method: 'POST', headers: {}, body: {
        productType: 'charter_seoul_city', passengers: PAID_SLOT.passengers, dateStart: PAID_SLOT.bookingDate, tourId: PAID_SLOT.tourId,
        tourSlotId: PAID_SLOT.tourSlotId, bookingDate: PAID_SLOT.bookingDate, slotCapacity: 8, ...(seen ? { startTime: seen } : {}),
      } }, res);
      expect(res._out.status).toBe(status);
      if (status === 409) {
        expect(res._out.body).toMatchObject({ code: 'SLOT_TIME_CHANGED' });
        expect([acquireCalls.length, writes.length, vi.mocked(global.fetch).mock.calls.length]).toEqual([0, 0, 0]);
      }
    });

  it('비슬롯 상품(AI 플래너) → slotBooking 없음 + pre-lock 없음 (기존 결제 회귀 없음)', async () => {
    const writes: Array<{ path: string; data: Dict }> = [];
    dbHolder.db = createDb(writes);
    global.fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: ORDER_ID }) })) as never;
    const res = mockRes();
    // 2026-10-26 B6-1: AI 플래너 주문은 결제 전 검사용 플래너 입력이 필수(식이 제한 없음 = 커버리지 검사 통과).
    await createHandler({ method: 'POST', headers: {}, body: { productType: 'ai_planner_full', passengers: 1,
      plannerInput: { regions: ['Seoul'], dietaryRestrictions: [], dietPrefs: [], startDate: FUTURE_START, durationDays: 3 } } }, res);

    expect(res._out.status).toBe(200);
    const snap = writes.find((w) => w.path === `paypal_order_snapshots/${ORDER_ID}`);
    // create 는 키를 항상 쓴다 — 슬롯 없는 상품이면 값이 정확히 null.
    // (nullish 병합 연산자는 레포 mojibake 체커가 물음표 2개로 오탐하므로 쓰지 않는다.)
    expect(snap!.data.slotBooking).toBeNull();
    expect(acquireCalls).toHaveLength(0);
  });
});

// ═══════════ capture — 위조 body 무력화 (핵심 빨강) ═══════════
describe('🔴 capturePaypalOrder — 위조된 capture body 는 슬롯 확정에 영향 없음', () => {
  const forgedBody = { ...FORGED_SLOT, paxCount: 7, product: 'charter_seoul_city' };

  it('confirmSlotLock 이 **스냅샷 바인딩** 값으로 호출된다 (body 값 아님)', async () => {
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));

    expect(confirmCalls, 'confirm 이 아예 안 불렸다').toHaveLength(1);
    expect(confirmCalls[0]).toMatchObject({
      tourId: PAID_SLOT.tourId,
      slotId: PAID_SLOT.tourSlotId,
      date: PAID_SLOT.bookingDate,
      pax: PAID_SLOT.passengers,
      orderId: ORDER_ID,
    });
    // 공격자가 고른 값이 어떤 confirm 인자로도 새어 들어가지 않는다.
    // adminDb 는 DB 핸들(테스트 mock 이 저장 이력을 들고 있어 동결된 원본 intent 의 body 도 보인다)이라
    // 비교 대상에서 빼고, 나머지 인자가 정확히 슬롯 확정 필드뿐인지 먼저 고정한다.
    expect(confirmCalls[0].adminDb).toBe(dbHolder.db);
    const confirmArgs = Object.fromEntries(Object.entries(confirmCalls[0]).filter(([key]) => key !== 'adminDb'));
    expect(Object.keys(confirmArgs).sort()).toEqual(['bookingId', 'capacity', 'date', 'late', 'lineKey', 'lockKey', 'orderId', 'pax', 'slotId', 'tourId']);
    expect(confirmArgs.lineKey).toBe('single');
    const flat = JSON.stringify(confirmArgs);
    expect(flat).not.toContain(FORGED_SLOT.tourId);
    expect(flat).not.toContain(FORGED_SLOT.tourSlotId);
    expect(flat).not.toContain(FORGED_SLOT.bookingDate);
    expect(flat).not.toContain('999');
    expect(flat).not.toContain('"pax":7');
  });

  it('서버 정원 재확인도 **스냅샷** tourId/slotId 로 조회한다 (#1259 계약 유지)', async () => {
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect(verifyCalls).toHaveLength(1);
    expect(verifyCalls[0]).toMatchObject({ tourId: PAID_SLOT.tourId, slotId: PAID_SLOT.tourSlotId });
  });

  it('confirm 정원 = 서버 재확인 값 (스냅샷 정원과 달라도 서버가 이긴다)', async () => {
    verifyHolder.result = { ok: true, capacity: 5, priceModifierKrw: 0 };
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect(confirmCalls[0].capacity).toBe(5);
  });

  it('Firestore 조회 장애(throw) → **스냅샷 정원**으로 후퇴 (body 999 아님)', async () => {
    verifyHolder.throws = true;
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect(confirmCalls).toHaveLength(1);
    expect(confirmCalls[0].capacity).toBe(PAID_SLOT.slotCapacity);
  });

  it('결정적 거부(위조 투어/슬롯·꺼짐·정원 미설정) → confirm 안 함 + 운영자 알림. 돈과 예약은 남고, 자리를 못 셌으니 확정이라고 하지 않는다', async () => {
    verifyHolder.result = { ok: false, code: 'SLOT_NOT_IN_TOUR' };
    const out = await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect(confirmCalls).toHaveLength(0);
    expect(alerts.some((a) => JSON.stringify(a).includes('SLOT_NOT_IN_TOUR'))).toBe(true);
    expect(out).toMatchObject({ status: 202, body: { bookingStatus: 'PAYMENT_REVIEW', paymentCaptured: true } }); // 2026-12-26: 전에는 200 확정이었다
    expect((dbHolder.db as ReturnType<typeof captureDb>)._store.get(`bookings/${ORDER_ID}`)).toMatchObject({ status: 'CONFIRMED', captureID: 'CAP-1', seatUnconfirmed: true });
  });

  it('돈이 이미 빠졌으므로 응답은 깨지 않는다 — 위조 요청도 200 + 예약 확정', async () => {
    const out = await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect(out.status).toBe(200);
    expect(out.body?.ok).toBe(true);
    // 확정 응답의 근거 = durable 예약 + 재처리 intent + 종결된 attempt (빈 200 이 아니다).
    const store = (dbHolder.db as ReturnType<typeof captureDb>)._store;
    expect(store.get(`bookings/${ORDER_ID}`)).toMatchObject({ status: 'CONFIRMED', captureID: 'CAP-1', productType: 'charter_seoul_city' });
    expect(store.get(`pending_processor_retries/${ORDER_ID}`)).toBeTruthy();
    expect(store.get(`used_paypal_orders/${ORDER_ID}`)).toMatchObject({ finalized: true, bookingDurable: true, stages: { slot: { state: 'completed' } } });
  });

  it('②b: 예약 문서에 손님 UI 언어를 남긴다(지원 4개 언어만, 그 외 null) — 날짜 변경 메일 언어의 근거', async () => {
    await runCapture({ ...forgedBody, language: 'ja' }, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect((dbHolder.db as ReturnType<typeof captureDb>)._store.get(`bookings/${ORDER_ID}`)).toMatchObject({ language: 'ja' });
    await runCapture({ ...forgedBody, language: 'xx' }, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect((dbHolder.db as ReturnType<typeof captureDb>)._store.get(`bookings/${ORDER_ID}`)).toMatchObject({ language: null });
  });
});

// ═══════════ 환불 24시간의 기준 시각 — 서버가 정해 예약에 남긴다 (2026-12-23) ═══════════
describe('🔴 refundStartTime — 결제 확정 때 예약 문서에 남는 시작 시각', () => {
  const bookingAfter = async (body: Dict, snapshot: Dict) => {
    const out = await runCapture(body, snapshot);
    expect(out.status).toBe(200);
    return (dbHolder.db as ReturnType<typeof captureDb>)._store.get(`bookings/${ORDER_ID}`)!;
  };
  const tourMemo = (slot: string) => `Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Phone: +1${slot}`;

  it('create: 투어 문서의 슬롯 출발 시각을 주문 스냅샷에 남긴다', async () => {
    const writes: Array<{ path: string; data: Dict }> = [];
    dbHolder.db = createDb(writes);
    verifyHolder.result = { ok: true, capacity: 8, priceModifierKrw: 0, startTime: '18:00' };
    global.fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: ORDER_ID }) })) as never;
    const res = mockRes();
    await createHandler({ method: 'POST', headers: {}, body: { productType: 'charter_seoul_city', dateStart: PAID_SLOT.bookingDate, ...PAID_SLOT, pickupTime: '09:00', startTime: '18:00' } }, res);
    expect(res._out.status).toBe(200);
    expect(writes.find((w) => w.path === `paypal_order_snapshots/${ORDER_ID}`)!.data.slotBooking).toMatchObject({ startTime: '18:00' });
  });

  it('create: 손님이 고른 시각을 주문 스냅샷에 남긴다 — 투어 창 고정값·틀린 꼴은 빈칸', async () => {
    const order = async (extra: Dict) => {
      const writes: Array<{ path: string; data: Dict }> = [];
      dbHolder.db = createDb(writes);
      global.fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: ORDER_ID }) })) as never;
      const res = mockRes();
      await createHandler({ method: 'POST', headers: {}, body: { productType: 'charter_seoul_city', dateStart: '2099-12-24', passengers: 2, ...extra } }, res);
      expect(res._out.status).toBe(200);
      return writes.find((w) => w.path === `paypal_order_snapshots/${ORDER_ID}`)!.data;
    };
    expect(await order({ pickupTime: '09:00', startTime: '14:00' })).toMatchObject({ orderStartTime: '14:00' });
    expect(await order({ pickupTime: '14:00' })).toMatchObject({ orderStartTime: '14:00' }); // 옛 탭: 픽업 시각만 온 주문
    expect(await order({ pickupTime: '09:00', startTime: '99:00' })).toMatchObject({ orderStartTime: '' });
    expect(await order({ startTime: { a: 1 } })).toMatchObject({ orderStartTime: '' });
  });

  // Astra 2026-12-23 꼭 1: 확정 요청에 일정·메모가 빠져도 주문 때 고른 시각이 환불 기한에 남는다.
  it.each<[string, Dict, string]>([
    ['화면이 보낸 고른 시각', { orderStartTime: '18:00' }, '18:00'],
    ['DMZ 를 전세차로 고른 시각(표준 출발이 아니라)', { productType: 'charter_dmz', orderStartTime: '14:00' }, '14:00'],
    ['고른 시각 없음 — 나이트투어는 집합 시각', { productType: 'tour_seoul_night', orderStartTime: '' }, '18:00'],
    ['고른 시각 없음 — DMZ 는 서울 9시 출발', { productType: 'charter_dmz', orderStartTime: '' }, '09:00'],
  ])('확정 요청에 일정·메모 없음: %s', async (_name, snapshot, expected) => {
    const doc = await bookingAfter({ paxCount: 2 }, snapshotDoc({ productType: 'charter_seoul_city', ...snapshot }));
    expect(doc.refundStartTime).toBe(expected);
    // 고른 시각만 손님에게 보인다. 고정값·페이지 시각은 보이는 칸에 쓰지 않는다.
    if (snapshot.orderStartTime) expect(doc.pickupTime).toBe(expected);
    else expect(doc).not.toHaveProperty('pickupTime');
  });

  it('다른 길 동의는 주문 스냅샷의 기록만 예약에 남는다 — 확정 요청이 적어 보낸 것은 안 믿는다', async () => {
    const agreed = { id: 'majang', date: '2027-01-04' };
    const dmz = { productType: 'charter_dmz', dateStart: '2027-01-04' };
    expect((await bookingAfter({ paxCount: 2 }, snapshotDoc({ ...dmz, courseSwapAgreed: agreed }))).courseSwapAgreed).toEqual(agreed);
    expect(await bookingAfter({ paxCount: 2, courseSwap: 'majang', courseSwapAgreed: agreed }, snapshotDoc(dmz))).not.toHaveProperty('courseSwapAgreed');
  });

  it('확정 요청의 일정이 주문 때와 달라도 세는 시각과 보이는 시각은 주문 값 하나', async () => {
    const doc = await bookingAfter({ paxCount: 2, itineraryData: { wizard: { pickupTime: '23:55' } } }, snapshotDoc({ orderStartTime: '18:00' }));
    expect(doc).toMatchObject({ refundStartTime: '18:00', pickupTime: '18:00' });
  });

  it('슬롯 투어: 스냅샷 시각이 이긴다 — 요청의 tourTime·메모를 늦게 꾸며도 기한이 늘지 않는다', async () => {
    const doc = await bookingAfter({ paxCount: 2, tourTime: '23:59', memo: tourMemo(' | Slot: slot_09 @ 23:59') },
      snapshotDoc({ slotBooking: { ...PAID_SLOT, startTime: '18:00' } }));
    expect(doc).toMatchObject({ refundStartTime: '18:00', pickupTime: '18:00', tourTime: '' });
  });

  it.each<[string, Dict, Dict, string]>([
    ['차터 마법사 픽업 시각', { itineraryData: { wizard: { pickupTime: '18:00' } } }, { productType: 'charter_transfer' }, '18:00'],
    ['플랜 카드 시각', { memo: 'Inline booking from plan p1 — Airport | Time: 18:00' }, { productType: 'airport_seoul_central' }, '18:00'],
    ['나이트투어 집합 시각', { memo: tourMemo('') }, { productType: 'tour_seoul_night' }, '18:00'],
    ['시각을 묻지 않는 투어 — 요청의 tourTime 은 버린다', { memo: tourMemo(''), tourTime: '23:59' }, {}, '09:00'],
  ])('%s', async (_name, body, snapshot, expected) => {
    const doc = await bookingAfter({ paxCount: 2, ...body }, snapshotDoc(snapshot));
    expect(doc).toMatchObject({ refundStartTime: expected, tourTime: '' });
    expect(doc).not.toHaveProperty('pickupTime'); // 손님에게 보이는 픽업 시각 칸은 처리기 몫 그대로
  });
});

// ═══════════ capture — 바인딩 없음 = fail-closed (알림) ═══════════
describe('🔴 capturePaypalOrder — 스냅샷 슬롯 바인딩 없음 = 슬롯 확정 포기 + 알림', () => {
  it('스냅샷은 있지만 slotBooking 없음 + body 는 슬롯 주장 → confirm 안 함', async () => {
    await runCapture({ ...FORGED_SLOT, paxCount: 7 }, snapshotDoc());
    expect(confirmCalls).toHaveLength(0);
    expect(verifyCalls).toHaveLength(0);
    expect(alerts.some((a) => JSON.stringify(a).includes('SLOT_SNAPSHOT_MISSING'))).toBe(true);
  });

  it('주문 스냅샷 문서 자체가 없음 → capture 전 거절하고 PayPal 호출도 하지 않는다', async () => {
    const out = await runCapture({ ...FORGED_SLOT, paxCount: 7, product: 'charter_seoul_city' }, null);
    expect(out.status).toBe(409);
    expect(out.body?.code).toBe('NO_ORDER_SNAPSHOT');
    expect(global.fetch).not.toHaveBeenCalled();
    expect(confirmCalls).toHaveLength(0);
    expect(alerts.some((a) => JSON.stringify(a).includes('SLOT_SNAPSHOT_MISSING'))).toBe(false);
  });

  it('바인딩 없음 + body 도 슬롯 아님(비슬롯 상품) → confirm 없음 **+ 알림도 없음** (회귀·노이즈 0)', async () => {
    // 2026-10-26 B6-1: AI 플래너 주문 snapshot 은 결제 전 검사를 통과한 정규 입력을 갖는다(없으면 capture 전 거부).
    const out = await runCapture({ paxCount: 2 }, snapshotDoc({ productType: 'ai-planner-full', expectedUSD: '236.00',
      prepayInputVersion: 1, prepayInput: { version: 1, cities: ['seoul'], diets: [], startDate: FUTURE_START, durationDays: 3 } }));
    expect(confirmCalls).toHaveLength(0);
    expect(alerts.some((a) => JSON.stringify(a).includes('SLOT_SNAPSHOT_MISSING'))).toBe(false);
    expect(out.status).toBe(200);
  });
});

// ═══════════ 알림 전달 보증 — 응답 전 await + 주문별 throttle key ═══════════
/**
 * 이 두 경로(스냅샷 바인딩 없음 / 슬롯 confirm 실패)는 **돈은 빠졌고 좌석만 미확정**이다.
 * 주문마다 운영자 수동 복구가 필요하므로 한 건이라도 숨으면 안 된다.
 *   1) fire-and-forget 이면 서버리스가 res.end() 뒤 실행을 중단해 알림이 통째로 사라진다.
 *   2) 상수/오류코드 단위 throttle key 면 5분 창 안의 서로 다른 유료 주문이 한 건으로 합쳐져
 *      뒤 주문의 orderID 를 운영자가 영영 못 본다.
 * 반대로 **같은 주문의 재시도**는 계속 억제돼야 한다(같은 key).
 */
describe('🔴 capturePaypalOrder — 슬롯 복구 알림 전달 보증 (await + 주문별 key)', () => {
  const forgedBody = { ...FORGED_SLOT, paxCount: 7, product: 'charter_seoul_city' };
  const OTHER_ORDER = '9AB12345CD678901E';

  /** 매크로태스크를 넉넉히 흘려 handler 가 끝날 기회를 충분히 준다. */
  async function flush(ticks = 15) {
    for (let i = 0; i < ticks; i++) await new Promise((r) => setTimeout(r, 0));
  }
  async function waitForAlert(ticks = 200) {
    for (let i = 0; i < ticks; i++) {
      if (alerts.length > 0) return true;
      await new Promise((r) => setTimeout(r, 0));
    }
    return false;
  }
  const keyOf = (needle: string) =>
    alerts.map((a) => String(a.key)).find((k) => k.includes(needle));

  it('바인딩 없음 알림이 pending 인 동안 handler 가 끝나지 않는다 (미await = 서버리스 유실)', async () => {
    alertGate.defer = true;
    let settled = false;
    const done = startCapture({ ...FORGED_SLOT, paxCount: 7 }, snapshotDoc())
      .then((o) => { settled = true; return o; });

    expect(await waitForAlert(), 'SLOT_SNAPSHOT_MISSING 알림이 아예 안 불렸다').toBe(true);
    await flush();
    expect(settled, '알림이 미완인데 handler 가 끝났다 — res.end() 뒤 알림이 잘린다').toBe(false);

    releaseAlerts();
    expect((await done).status).toBe(200);
  });

  it('confirm 실패 알림이 pending 인 동안 handler 가 끝나지 않는다', async () => {
    verifyHolder.result = { ok: false, code: 'SLOT_NOT_IN_TOUR' };
    alertGate.defer = true;
    let settled = false;
    const done = startCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }))
      .then((o) => { settled = true; return o; });

    expect(await waitForAlert(), 'slot-confirm 실패 알림이 아예 안 불렸다').toBe(true);
    await flush();
    expect(settled, '알림이 미완인데 handler 가 끝났다 — res.end() 뒤 알림이 잘린다').toBe(false);

    releaseAlerts();
    expect((await done).status).toBe(202);
  });

  it('바인딩 없음 — 서로 다른 두 주문의 throttle key 가 다르다 (뒤 주문이 억제되면 안 됨)', async () => {
    await runCapture({ ...FORGED_SLOT, paxCount: 7 }, snapshotDoc());
    const first = keyOf('SLOT_SNAPSHOT_MISSING');
    alerts.length = 0;
    await runCapture({ ...FORGED_SLOT, paxCount: 7 }, snapshotDoc(), OTHER_ORDER);
    const second = keyOf('SLOT_SNAPSHOT_MISSING');

    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).toContain(ORDER_ID);
    expect(second).toContain(OTHER_ORDER);
    expect(second, '두 주문이 같은 key → 뒤 주문이 5분 창에서 통째로 사라진다').not.toBe(first);
  });

  it('confirm 실패 — 서로 다른 두 주문의 throttle key 가 다르다 (오류코드 단위 묶음 금지)', async () => {
    verifyHolder.result = { ok: false, code: 'SLOT_NOT_IN_TOUR' };
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    const first = keyOf('SLOT_NOT_IN_TOUR');
    alerts.length = 0;
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }), OTHER_ORDER);
    const second = keyOf('SLOT_NOT_IN_TOUR');

    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).toContain(ORDER_ID);
    expect(second).toContain(OTHER_ORDER);
    expect(second, '같은 오류코드의 다른 주문이 한 건으로 합쳐진다').not.toBe(first);
  });

  it('같은 주문의 재시도는 같은 key 로 계속 억제된다 (dedup 유지)', async () => {
    verifyHolder.result = { ok: false, code: 'SLOT_NOT_IN_TOUR' };
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    const first = keyOf('SLOT_NOT_IN_TOUR');
    alerts.length = 0;
    await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect(keyOf('SLOT_NOT_IN_TOUR')).toBe(first);
  });

  it('알림 자체가 실패해도 응답은 그대로 (알림 실패가 500 을 만들면 안 된다)', async () => {
    alertGate.rejectWith = new Error('telegram down');
    const missing = await runCapture({ ...FORGED_SLOT, paxCount: 7 }, snapshotDoc());
    expect(missing.status).toBe(200);

    verifyHolder.result = { ok: false, code: 'SLOT_NOT_IN_TOUR' };
    const confirmFail = await runCapture(forgedBody, snapshotDoc({ slotBooking: PAID_SLOT }));
    expect(confirmFail.status).toBe(202);
  });
});

// ═══════════ 소스 불변식 (mutation 가드) ═══════════
describe('capturePaypalOrder — 슬롯 인자 출처 (소스 잠금)', () => {
  it('confirm/재확인 인자에 body 슬롯 변수를 직접 쓰지 않는다', () => {
    expect(captureSrc).not.toMatch(/slotId:\s*tourSlotId/);
    expect(captureSrc).not.toMatch(/date:\s*bookingDate/);
  });

  it('슬롯 확정 게이트가 스냅샷 바인딩(readSlotFields)에서 나온다 — cart 형제 경로와 같은 헬퍼', () => {
    expect(captureSrc).toMatch(/import \{[^}]*readSlotFields[^}]*\} from '\.\/_shared\/slot-capacity\.js'/);
    expect(captureSrc).toMatch(/readSlotFields\(/);
  });
});

// ═══════════ 형제 경로 — cart capture 는 이미 안전하다 (변경 없음, 증명만) ═══════════
describe('captureCartOrder — 슬롯 인자가 body 에서 오지 않는다 (기존 안전 상태 고정)', () => {
  const cartSrc = readFileSync(resolve(process.cwd(), 'api/captureCartOrder.js'), 'utf8');

  it('body 에서 읽는 값에 슬롯 필드가 없다 (orderID·userEmail·쿠폰/프로모뿐)', () => {
    const bodyReads = [...cartSrc.matchAll(/body\.(\w+)/g)].map((m) => m[1]);
    expect(bodyReads.length).toBeGreaterThan(0);
    for (const f of ['tourId', 'tourSlotId', 'bookingDate', 'slotCapacity', 'passengers', 'paxCount']) {
      expect(bodyReads, `captureCartOrder 가 body.${f} 를 읽는다 — 단건과 같은 구멍`).not.toContain(f);
    }
  });

  it('슬롯은 cart_orders 스냅샷 라인에서 readSlotFields 로 읽는다', () => {
    expect(cartSrc).toMatch(/readSlotFields\(line[^)]*booking\)/);
    const snapLoad = cartSrc.indexOf("collection('cart_orders').doc(orderID).get()");
    const confirm = cartSrc.indexOf('await confirmSlotLock(');
    expect(snapLoad).toBeGreaterThan(-1);
    expect(confirm).toBeGreaterThan(snapLoad);
  });
});
