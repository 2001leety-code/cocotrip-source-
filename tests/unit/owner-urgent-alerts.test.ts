import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  OWNER_ALERT_COLLECTION, OWNER_ALERT_KINDS, ownerAlertKindForCategory, ownerAlertKindForKey, ownerAlertKindForNotify,
  ownerAlertsEnabled, recordOwnerAlert,
} from '../../api/_shared/owner-alerts.js';
import { OWNER_SOURCES, OWNER_SOURCE_SCHEMA_VERSION, eventFromSource, isOwnerSourceCandidate, ownerPayload } from '../../api/_shared/owner-notification-policy.js';

const store = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: (name: string) => ({ add: async (row: unknown) => { store.rows.push([name, row]); } }) }),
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
      'booking-amount-nan', 'booking-processor-fail:x', 'refund-outcome-unknown', 'held-retry-orphan-A1']) {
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
  });
});

describe('실제 발송 함수에 붙은 모습', () => {
  const text = '손님 홍길동 guest@example.invalid $100 BK-1';
  beforeEach(() => {
    store.rows.length = 0;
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

  it('텔레그램이 실패해도 앱 기록은 남는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    const { notifyOperator } = await import('../../api/_shared/operator-alerts.js') as any;
    expect((await notifyOperator('dispatch', text)).ok).toBe(false);
    expect(store.rows).toHaveLength(1);
  });
});

describe('운영 앱 알림 문구', () => {
  it('새 원천은 스키마 3에서 들어온다', () => {
    expect(OWNER_SOURCES.at(-1)).toMatchObject({ name: OWNER_ALERT_COLLECTION, introducedVersion: 3, fields: ['createdAtMs', 'kind'] });
    expect(OWNER_SOURCE_SCHEMA_VERSION).toBe(3);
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
