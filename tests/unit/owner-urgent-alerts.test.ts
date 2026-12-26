import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  OWNER_ALERT_COLLECTION, OWNER_ALERT_KINDS, ownerAlertKindForCategory, ownerAlertKindForKey, ownerAlertKindForNotify,
  ownerAlertsEnabled, recordOwnerAlert,
} from '../../api/_shared/owner-alerts.js';
import { OWNER_ROTATING_SOURCES, OWNER_SOURCES, eventFromSource, isOwnerSourceCandidate, ownerPayload } from '../../api/_shared/owner-notification-policy.js';

const store = vi.hoisted(() => ({ rows: [] as unknown[], ids: new Set<string>(), telegram: true }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => ({
      add: async (row: unknown) => { if (name === 'owner_alerts') store.rows.push([name, row]); },
      doc: (id: string) => ({ create: async (row: unknown) => {
        if (store.ids.has(id)) throw Object.assign(new Error('exists'), { code: 6 });
        store.ids.add(id); store.rows.push([name, row, id]);
      } }),
    }),
    runTransaction: async () => ({ shouldAlert: store.telegram, totalCount: 1, prevAccumulated: 0 }),
  }),
}));

const ON = { OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production' };
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const add = vi.fn();
const collection = vi.fn(() => ({ add }));
const loadDb = vi.fn(async () => ({ collection }));

beforeEach(() => {
  add.mockReset(); add.mockImplementation(async () => ({ id: 'x' }));
  collection.mockClear(); loadDb.mockClear();
});

describe('급한 일 기록 한 줄', () => {
  it('종류와 시각만 남긴다', async () => {
    expect(await recordOwnerAlert('refund', { env: ON, loadDb, now: () => 1234 })).toBe(true);
    expect(collection).toHaveBeenCalledWith(OWNER_ALERT_COLLECTION);
    expect(add.mock.calls).toEqual([[{ kind: 'refund', createdAtMs: 1234 }]]);
  });

  it('운영 배포가 아니거나 앱 알림이 꺼져 있으면 데이터베이스를 열지 않는다', async () => {
    for (const env of [{}, { ...ON, VERCEL_ENV: 'preview' }, { ...ON, OWNER_EVENT_PUSH_ENABLED: 'false' }]) {
      expect(ownerAlertsEnabled(env as any)).toBe(false);
      expect(await recordOwnerAlert('refund', { env, loadDb } as any)).toBe(false);
    }
    expect(loadDb).not.toHaveBeenCalled();
  });

  it('모르는 종류는 기록하지 않는다', async () => {
    expect(await recordOwnerAlert('손님 이름', { env: ON, loadDb } as any)).toBe(false);
    expect(await recordOwnerAlert(null, { env: ON, loadDb } as any)).toBe(false);
    expect(loadDb).not.toHaveBeenCalled();
  });

  it('기록이 실패해도 throw 하지 않는다 — 결제·취소 흐름을 막지 않는다', async () => {
    add.mockImplementation(async () => { throw new Error('db down'); });
    expect(await recordOwnerAlert('refund', { env: ON, loadDb } as any)).toBe(false);
    expect(await recordOwnerAlert('refund', { env: ON, loadDb: async () => { throw new Error('no db'); } } as any)).toBe(false);
    expect(await recordOwnerAlert('refund', { env: ON, loadDb: async () => null } as any)).toBe(false);
  });

  it('데이터베이스가 멈춰도 2초쯤에서 놓아준다', async () => {
    const started = Date.now();
    expect(await recordOwnerAlert('refund', { env: ON, loadDb: () => new Promise(() => {}) } as any)).toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe('어떤 텔레그램 알림이 앱으로도 가는가', () => {
  it('운영자 분류: 환불·쿠폰 문제·배차 미정만, 아침 요약은 아니다', () => {
    expect(ownerAlertKindForCategory('refund')).toBe('refund');
    expect(ownerAlertKindForCategory('coupon-race')).toBe('payment_issue');
    expect(ownerAlertKindForCategory('dispatch')).toBe('driver_unassigned');
    for (const quiet of ['todo', 'pickup-check', 'whatsapp-inbox', 'constructor']) expect(ownerAlertKindForCategory(quiet)).toBeNull();
  });

  it('묶음 알림은 결제·환불·좌석 key 만', () => {
    for (const key of ['single-capture-unknown-A1', 'cart-slot-AMBIGUOUS-A1-s', 'bookings-doc-write-fail-A1', 'slot-release-failed-A1',
      'booking-amount-nan', 'booking-processor-fail:x', 'refund-outcome-unknown', 'refund-outcome-unknown-B1', 'refund-pending-observed-B1', 'held-retry-orphan-A1',
      'booking-confirm-dispatch-unknown', 'ai-planner-itinerary-missing']) {
      expect(ownerAlertKindForKey(key)).toBe('payment_issue');
    }
    for (const key of ['ai-planner-hang', 'gmail-quota-warn-x', 'push-vapid-auth-failed', 'inngest-send-fail', 'refund-telegram-partial-fail', '', undefined]) {
      expect(ownerAlertKindForKey(key as any)).toBeNull();
    }
  });

  it('notify: admin 채널은 결제 문제, 호출한 쪽이 정하면 그 말을 따르고, 테스트 채팅방은 뺀다', () => {
    expect(ownerAlertKindForNotify('admin')).toBe('payment_issue');
    expect(ownerAlertKindForNotify('booking')).toBeNull();
    expect(ownerAlertKindForNotify('booking', { ownerAlert: 'cancellation' })).toBe('cancellation');
    expect(ownerAlertKindForNotify('admin', { ownerAlert: null })).toBeNull();
    expect(ownerAlertKindForNotify('admin', { chatId: 'test-room' })).toBeNull();
  });

  it('모드 취소·변경, 날짜 변경, 배차 만료가 종류를 달고 나간다', () => {
    expect(read('api/mood-cancel.js')).toContain("{ ownerAlert: 'cancellation' }");
    expect(read('api/mood-change.js').match(/ownerAlert: 'booking_change'/g)).toHaveLength(2);
    expect(read('api/modifyBooking.js')).toContain("{ ownerAlert: 'booking_change' }");
    expect(read('api/_shared/dispatch-sweep.js')).toContain("{ ownerAlert: 'driver_unassigned' }");
    // 결제 뒤 확인메일·바우처가 멈추고 자동 재시도도 끝난 곳
    expect(read('api/_crons/processor-retry-sweep.js').match(/ownerAlert: 'payment_issue'/g)).toHaveLength(2);
    expect(read('api/_crons/email-retry-sweep.js')).toContain("{ ownerAlert: 'payment_issue' }");
    expect(read('api/_shared/booking-confirm.js')).toContain("{ ownerAlert: 'payment_issue' }");
    expect(read('api/_shared/booking-processor-trigger.js')).toContain("result.manual ? [{ ownerAlert: 'payment_issue' }] : []");
  });
});

describe('실제 발송 함수에 붙은 모습', () => {
  const text = '손님 홍길동 guest@example.invalid $100 BK-1';
  beforeEach(() => {
    store.rows.length = 0; store.ids.clear(); store.telegram = true;
    vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('OWNER_EVENT_PUSH_ENABLED', 'true');
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 't'); vi.stubEnv('TELEGRAM_CHAT_ID', 'c');
    vi.stubEnv('DISCORD_WEBHOOK_URL', ''); vi.stubEnv('OPERATOR_ALERT_PRIMARY', '');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('텔레그램은 그대로 가고, 앱 기록에는 손님 정보가 없다', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) }));
    vi.stubGlobal('fetch', fetchMock);
    const { notify } = await import('../../api/_shared/notify.js') as any;
    const { notifyOperator } = await import('../../api/_shared/operator-alerts.js') as any;
    expect(await notifyOperator('refund', text)).toMatchObject({ ok: true, messageId: 7 });
    expect(await notify('booking', text, { ownerAlert: 'cancellation' })).toMatchObject({ ok: true });
    expect(await notify('booking', text)).toMatchObject({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(store.rows).toHaveLength(2);
    expect(store.rows.map((row: any) => [row[0], row[1].kind, Object.keys(row[1]).sort().join()])).toEqual([
      ['owner_alerts', 'refund', 'createdAtMs,kind'], ['owner_alerts', 'cancellation', 'createdAtMs,kind'],
    ]);
    expect(JSON.stringify(store.rows)).not.toContain('홍길동');
  });

  it('묶음 알림: 같은 일은 하루 한 번, 다른 손님은 따로, 텔레그램이 묶여도 앱에는 남는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) })));
    const { throttledTelegramAlert } = await import('../../api/_shared/telegram-throttle.js') as any;
    const pending = (bookingID: string) => throttledTelegramAlert({ key: 'refund-pending-observed', channel: 'admin', message: text, context: { bookingID } });
    expect(await pending('BK-1')).toMatchObject({ ok: true, alerted: true });
    expect(await pending('BK-1')).toMatchObject({ ok: true, alerted: true });
    store.telegram = false;
    expect(await pending('BK-2')).toMatchObject({ alerted: false, throttled: true });
    expect(await throttledTelegramAlert({ key: 'ai-planner-hang', channel: 'admin', message: text })).toMatchObject({ throttled: true });
    expect(store.rows).toHaveLength(2);
    expect(store.rows.every((row: any) => row[1].kind === 'payment_issue' && Object.keys(row[1]).length === 2)).toBe(true);
    expect(JSON.stringify(store.rows)).not.toContain('BK-');
  });

  it('같은 일도 한국 날짜가 바뀌면 다시 한 번 알린다', async () => {
    const day = Date.parse('2026-12-23T14:59:00Z'); // 한국 23:59
    for (const at of [day, day + 30_000, day + 120_000]) await recordOwnerAlert('refund', { env: ON, now: () => at, once: ['k', 'BK-1'] } as any);
    expect(store.rows).toHaveLength(2);
  });

  it('응답 뒤에도 기록을 마치도록 Vercel 에 맡긴다', async () => {
    const waitUntil = vi.fn();
    vi.stubGlobal(Symbol.for('@vercel/request-context') as any, { get: () => ({ waitUntil }) });
    await recordOwnerAlert('refund', { env: ON } as any);
    await recordOwnerAlert('refund', { env: {} } as any);
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it('맡기는 일이 실패해도 기록은 남고 throw 하지 않는다', async () => {
    const stubs = [{ get: () => ({ waitUntil: () => { throw new Error('no context'); } }) }, { get: () => { throw new Error('broken'); } }, { get: 1 }, {}];
    for (const [index, stub] of stubs.entries()) {
      vi.stubGlobal(Symbol.for('@vercel/request-context') as any, stub);
      expect(await recordOwnerAlert('refund', { env: ON, once: ['k', index] } as any)).toBe(true);
    }
    expect(store.rows).toHaveLength(stubs.length);
  });

  it('PayPal 이 같은 일을 여러 번 알려 와도 앱 기록은 하루 한 줄, 다른 예약은 따로다. 텔레그램은 그대로 간다', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) }));
    vi.stubGlobal('fetch', fetchMock);
    const { notify } = await import('../../api/_shared/notify.js') as any;
    const { notifyOperator } = await import('../../api/_shared/operator-alerts.js') as any;
    for (let i = 0; i < 3; i++) await notify('admin', '확인 필요 BK-1');
    await notify('admin', '확인 필요 BK-2');
    for (let i = 0; i < 2; i++) await notifyOperator('refund', '환불 BK-1');
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(store.rows.map((row: any) => row[1].kind)).toEqual(['payment_issue', 'payment_issue', 'refund']);
    expect(JSON.stringify(store.rows)).not.toContain('BK-');
  });

  it('텔레그램이 실패해도 앱 기록은 남는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    const { notifyOperator } = await import('../../api/_shared/operator-alerts.js') as any;
    expect((await notifyOperator('dispatch', text)).ok).toBe(false);
    expect(store.rows).toHaveLength(1);
  });
});

describe('운영 앱 알림 문구', () => {
  it('새 원천은 돌아가며 읽는 일곱 원천 밖에 있다 — 되돌린 배포가 읽는 저장값이 달라지지 않게', () => {
    expect(OWNER_SOURCES.at(-1)).toMatchObject({ name: OWNER_ALERT_COLLECTION, standalone: true, fields: ['createdAtMs', 'kind', 'note'] });
    expect(OWNER_ROTATING_SOURCES).toHaveLength(7);
    expect(OWNER_ROTATING_SOURCES.some((spec: any) => spec.name === OWNER_ALERT_COLLECTION)).toBe(false);
  });

  it('환불 문구는 끝났다고 말하지 않는다 (PayPal 이 아직 처리 중일 수 있다)', () => {
    const event = eventFromSource(OWNER_ALERT_COLLECTION, 'row-1', { kind: 'refund' }) as any;
    const body = (ownerPayload('refund', event.eventKey, 'ko') as any).body;
    expect(body).toContain('접수');
    expect(body).not.toContain('처리되었');
  });

  it('종류마다 네 언어 고정 문구가 있고 기록마다 알림이 따로 뜬다', () => {
    for (const kind of OWNER_ALERT_KINDS) {
      const event = eventFromSource(OWNER_ALERT_COLLECTION, 'row-1', { kind, createdAtMs: 1 }) as any;
      expect(event.kind).toBe(kind);
      expect((eventFromSource(OWNER_ALERT_COLLECTION, 'row-2', { kind }) as any).eventKey).not.toBe(event.eventKey);
      const bodies = ['ko', 'en', 'ja', 'zh'].map((language) => (ownerPayload(kind, event.eventKey, language) as any).body);
      expect(bodies.every((body) => typeof body === 'string' && body.length > 5)).toBe(true);
      expect(new Set(bodies).size).toBe(4);
    }
    expect(isOwnerSourceCandidate(OWNER_ALERT_COLLECTION, { kind: 'mail' })).toBe(false);
  });
});

describe('폰에 뜨는 모양', () => {
  it('상태 줄 아이콘은 바탕이 투명한 전용 그림을 쓴다', () => {
    expect(read('src/sw.ts')).toContain("badge: payload.badge || '/icons/badge-96.png'");
    const png = readFileSync(new URL('../../public/icons/badge-96.png', import.meta.url));
    expect(png.readUInt32BE(16)).toBe(96);
    expect([4, 6]).toContain(png[25]); // 투명도가 있는 PNG
  });
});
