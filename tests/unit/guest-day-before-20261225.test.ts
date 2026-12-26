/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러 모킹 스캐폴딩. */
/**
 * 하루 전 기사님 안내 메일과 손으로 넣은 예약의 4일 전 안내 (2026-12-25). 손님·기사님 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDayBeforeEmail, guestDriverName, guestVehicle } from '../../api/_shared/guest-trip-mails.js';

type Data = Record<string, any>;
const h = vi.hoisted(() => ({
  db: null as any,
  mails: [] as any[],
  owner: [] as string[],
  ownerOk: true,
  send: (async () => ({ messageId: 'm' })) as (mail: any) => Promise<any>,
  changed: [] as string[],
}));

vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn(), cert: vi.fn(), getApps: () => [{}] }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => h.db, FieldValue: { serverTimestamp: () => 'now', delete: () => null } }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => {}) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: async (mail: any) => { const out = await h.send(mail); h.mails.push(mail); return out; } }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: async (_c: string, text: string) => { h.owner.push(text); return { ok: h.ownerOk }; } }));
vi.mock('../../api/_shared/notify.js', async (original) => ({ ...(await original<object>()), sendPlainOperatorAlert: vi.fn(async () => {}) }));
// 수락한 뒤 바뀐 것(changed)은 h.changed 로 흉내 낼 수 있다. 비워 두면 진짜 판정이다.
vi.mock('../../api/_shared/dispatch-state.js', async (original) => {
  const real = await original<any>();
  return { ...real, dispatchState: (b: any, now?: number) => ({ ...real.dispatchState(b, now), changed: h.changed.length ? h.changed : real.dispatchState(b, now).changed }) };
});

const { default: dayBefore, guestDayBeforeNow, inWindow } = await import('../../api/_crons/guest-day-before.js');
const { default: refundReminder } = await import('../../api/_crons/refund-reminder.js');
const { default: reviewRequest } = await import('../../api/_crons/review-request.js');
const { handEnteredMailTo } = await import('../../api/_shared/manual-booking.js');
const { discordSafeText } = await import('../../api/_shared/discord-safe-text.js');
const { isMemberBooking } = await import('../../api/_shared/booking-access.js');

const MIN = 60_000;
const at = (text: string) => Date.parse(`${text}:00+09:00`);
const EVE = at('2026-12-26T18:00');
const ts = (ms: number) => ({ toMillis: () => ms });

/** 트랜잭션(읽은 문서가 바뀌면 다시)·merge·한 칸 조회만 되는 작은 Firestore. */
function fakeDb(start: Record<string, Record<string, Data>>) {
  const rows = new Map<string, { data: Data; v: number }>();
  for (const [name, docs] of Object.entries(start)) for (const [id, data] of Object.entries(docs)) rows.set(`${name}/${id}`, { data: { ...data }, v: 0 });
  const log = { writes: 0, queries: 0, reads: [] as string[], failTx: 0 };
  const tick = () => new Promise<void>((r) => setImmediate(r));
  const snap = (path: string) => { const row = rows.get(path); return { exists: Boolean(row), id: path.split('/')[1], ref: ref(path), data: () => (row ? structuredCloneish(row.data) : undefined) }; };
  const structuredCloneish = (d: Data) => ({ ...d });
  const write = (path: string, patch: Data, merge: boolean) => {
    const row = rows.get(path);
    log.writes++;
    rows.set(path, { data: merge && row ? { ...row.data, ...patch } : { ...patch }, v: (row ? row.v : 0) + 1 });
  };
  const ref = (path: string): any => ({
    path,
    get: async () => { await tick(); log.reads.push(path); return snap(path); },
    update: async (patch: Data) => { await tick(); write(path, patch, true); },
    set: async (patch: Data, o?: { merge?: boolean }) => { await tick(); write(path, patch, Boolean(o && o.merge)); },
  });
  const query = (name: string, conds: [string, string, any][]): any => ({
    where: (f: string, op: string, v: any) => query(name, [...conds, [f, op, v]]),
    limit: () => query(name, conds),
    get: async () => {
      await tick(); log.queries++;
      if (new Set(conds.map(([f]) => f)).size > 1 && conds.some(([, op]) => op !== '==')) throw new Error('FAILED_PRECONDITION: index');
      const docs = [...rows.keys()].filter((p) => p.startsWith(`${name}/`) && conds.every(([f, op, v]) => { const x = rows.get(p)!.data[f]; return op === '==' ? x === v : op === '>=' ? x >= v : x <= v; })).map(snap);
      return { docs, size: docs.length };
    },
  });
  return {
    log,
    row: (path: string) => rows.get(path)!.data,
    patch: (path: string, patch: Data) => write(path, patch, true),
    collection: (name: string) => ({ ...query(name, []), doc: (id: string) => ref(`${name}/${id}`) }),
    async runTransaction(work: (tx: any) => Promise<any>) {
      if (log.failTx > 0) { log.failTx--; throw new Error('tx down'); }
      for (let i = 0; i < 6; i++) {
        const seen = new Map<string, number>();
        const staged: [string, Data, boolean][] = [];
        const v = (p: string) => (rows.get(p) ? rows.get(p)!.v : -1);
        const out = await work({
          get: async (r: any) => { await tick(); seen.set(r.path, v(r.path)); return snap(r.path); },
          update: (r: any, patch: Data) => staged.push([r.path, patch, true]),
          set: (r: any, patch: Data, o?: { merge?: boolean }) => staged.push([r.path, patch, Boolean(o && o.merge)]),
        });
        if ([...seen].some(([p, was]) => v(p) !== was)) continue;
        staged.forEach(([p, patch, merge]) => write(p, patch, merge));
        return out;
      }
      throw new Error('too many retries');
    },
  };
}

const site = (more: Data = {}): Data => ({
  bookingRef: 'CT-20261220-AB12', orderID: 'CT-20261220-AB12', captureID: 'CAP1', status: 'CONFIRMED', tourDate: '2026-12-27', pickupTime: '09:30', pickupLocation: 'Made Up Hotel, Myeongdong',
  productType: 'charter_dmz', paxCount: 2, payerName: 'MADE UP', payerEmail: 'guest@example.com', language: 'en', createdAt: ts(EVE - 5 * 86_400_000),
  memo: 'Notes: secret-memo', dispatchMemo: 'owner-only 250000', extraCost: 77777, amountUSD: '431.00', amountKRW: 616161, customerPhone: '+1 202 555 0100',
  driver: '가기사', driverName: '가기사', driverChatId: 7, dispatchedDriverId: 7, dispatchStatus: 'accepted', dispatchedAt: ts(EVE - 90 * MIN), acceptedAt: ts(EVE - 80 * MIN), ...more,
});
const DRIVERS = { 7: { name: '가기사', phone: '010-1234-5678', vehicle: '스타리아 12가3456' }, 8: { name: '나기사', phone: '+82 10-8765-4321', vehicle: 'Hyundai Staria 34나5678' }, 9: { name: '다기사', vehicle: '스타리아' } };
const ON = { guest_day_before_enabled: true };
const setup = (bookings: Record<string, Data>, flags: Data | null = ON, more: Record<string, Record<string, Data>> = {}) => {
  h.db = fakeDb({ bookings, drivers: DRIVERS as any, ...(flags ? { admin_config: { runtime_flags: flags } } : {}), ...more });
  return h.db;
};
async function run(handler: any = dayBefore, query: Data = {}) {
  const out = { status: 0, body: null as any };
  const res: any = { status(c: number) { out.status = c; return res; }, json(b: any) { out.body = b; return res; }, end() { return res; } };
  await handler({ method: 'GET', query, headers: {} }, res);
  return out;
}
const reassign = (id: number, name: string) => ({ driver: name, driverName: name, driverChatId: id, dispatchedDriverId: id, acceptedAt: ts(Date.now()) });
const smtp = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => {
  vi.useFakeTimers({ now: EVE, toFake: ['Date'] });
  h.mails.length = 0; h.owner.length = 0; h.ownerOk = true; h.changed = [];
  h.send = async () => ({ messageId: 'm' });
  for (const [k, v] of Object.entries({ VERCEL_ENV: '', REVIEW_REQUEST_ENABLED: 'true', FIREBASE_PROJECT_ID: 'p', FIREBASE_CLIENT_EMAIL: 'c', FIREBASE_PRIVATE_KEY: 'k' })) vi.stubEnv(k, v);
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** 카카오톡 링크로 수락한 기사님(텔레그램 없음). 번호는 링크 기록에만 있다. */
describe('링크로 수락한 기사님', () => {
  const byLink = (more: Data = {}) => site({ driverChatId: undefined, dispatchedDriverId: undefined, dispatchedAt: undefined, dispatchOfferId: 'OFF', driver: '마기사', driverName: '마기사', driverVehicle: '스타리아 56다7890', ...more });
  const offer = (more: Data = {}) => ({ driver_offers: { OFF: { status: 'accepted', driverName: '마기사', orderID: 'B', driverPhone: '01022223333', ...more } } });

  it('저장한 번호로 손님께 안내한다', async () => {
    setup({ B: byLink() }, ON, offer());
    await run();
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0].html).toContain('+82 10-2222-3333');
    expect(h.owner).toEqual([]);
  });

  it.each([
    ['등록 번호가 언제 것인지 모른다', undefined, '+82 10-2222-3333'], ['수락한 뒤 운영자가 번호를 고쳤다', EVE - 10 * MIN, '+82 10-5555-6666'], ['수락하기 전에 적은 등록 번호다', EVE - 200 * MIN, '+82 10-2222-3333'],
  ])('등록한 기사님이 링크로 수락했다: %s = 나중에 적은 번호를 쓴다', async (_n, phoneAtMs, want) => {
    setup({ B: byLink({ driver: '가기사', driverName: '가기사', driverChatId: 7, dispatchedDriverId: 7 }) }, ON, { ...offer({ driverName: '가기사', respondedAtMs: EVE - 80 * MIN }), drivers: { 7: { name: '가기사', phone: '010-5555-6666', phoneAtMs } } });
    await run();
    expect(h.mails[0].html).toContain(want);
  });

  it('번호를 저장하지 않은 링크면 등록 번호를 쓴다', async () => {
    setup({ B: byLink({ driver: '가기사', driverName: '가기사', driverChatId: 7, dispatchedDriverId: 7 }) }, ON, offer({ driverName: '가기사', driverPhone: undefined }));
    await run();
    expect(h.mails[0].html).toContain('+82 10-1234-5678');
  });

  it.each([['번호를 저장하지 않았다', { driverPhone: undefined }], ['다른 기사님의 링크다', { driverName: '바기사' }], ['수락한 링크가 아니다', { status: 'taken' }]])('%s = 보내지 않고 운영자에게 알린다', async (_n, more) => {
    setup({ B: byLink() }, ON, offer(more));
    await run();
    expect(h.mails).toHaveLength(0);
    expect(h.owner.join()).toContain('기사님 전화번호');
    expect(h.owner.join()).not.toContain('2222');
  });
});

describe('스위치', () => {
  it.each([['문서 없음', null], ['꺼짐', { guest_day_before_enabled: false }], ['글자 true', { guest_day_before_enabled: 'true' }], ['손으로 넣은 예약만 켬', { manual_booking_mails_enabled: true }]])('%s = 예약을 읽지도, 쓰지도, 보내지도 않는다', async (_n, flags) => {
    const db = setup({ B: site() }, flags as any);
    expect((await run()).body).toEqual({ ok: true, enabled: false });
    expect(db.log).toMatchObject({ writes: 0, queries: 0, reads: ['admin_config/runtime_flags'] });
    expect([h.mails, h.owner]).toEqual([[], []]);
  });
  it('dryRun 은 개수만 센다', async () => {
    const db = setup({ B: site() });
    expect((await run(dayBefore, { dryRun: '1' })).body).toMatchObject({ matched: 1 });
    expect(db.log.writes).toBe(0);
    expect(h.mails).toEqual([]);
  });
});

describe('누구에게, 언제', () => {
  it('전날 저녁 6시에 한 통. 기사님 이름·번호·차, 픽업, 예약 번호, 연락할 곳이 있고 안에서만 볼 값은 없다', async () => {
    const db = setup({ B: site() });
    expect((await run()).body.done).toEqual({ sent: 1 });
    const [mail] = h.mails;
    expect(mail.to).toBe('guest@example.com');
    for (const part of [mail.html, mail.text]) {
      for (const want of ['가기사', '+82 10-1234-5678', 'Hyundai Staria 12가3456', 'DMZ Charter', '2026-12-27', '09:30 (Korea time)', 'Made Up Hotel, Myeongdong', 'CT-20261220-AB12', '+82-10-8714-0611', 'cocotripkr@gmail.com']) expect(part).toContain(want);
      expect(part).not.toMatch(/secret-memo|owner-only|250000|77777|431|616161|202 555|replaces|refund|review/i);
    }
    expect(mail.html).toContain('href="tel:+821012345678"');
    expect(JSON.stringify(db.row('bookings/B').guestDayBefore)).not.toMatch(/1234|5678|가기사/); // 예약 문서에 번호를 남기지 않는다
    vi.setSystemTime(EVE + 30 * MIN);
    await run();
    expect(h.mails).toHaveLength(1);
    expect(h.owner).toEqual([]);
  });

  it('6시 전에는 보내지 않고, 밤에 수락하면 그때 보내고, 픽업 시각이 지나면 보내지 않는다', async () => {
    vi.setSystemTime(EVE - MIN);
    const db = setup({ B: site({ dispatchStatus: '', acceptedAt: null }) });
    await run();
    vi.setSystemTime(EVE);
    await run();
    expect(h.mails).toHaveLength(0);
    db.patch('bookings/B', { dispatchStatus: 'accepted', acceptedAt: ts(EVE + 6 * 60 * MIN) });
    vi.setSystemTime(at('2026-12-27T00:30'));
    await run();
    expect(h.mails).toHaveLength(1);
    setup({ B: site() });
    vi.setSystemTime(at('2026-12-27T09:30'));
    await run();
    expect(h.mails).toHaveLength(1);
    expect([at('2026-12-26T17:59'), EVE, at('2026-12-27T09:29'), at('2026-12-27T09:30')].map((ms) => inWindow(site(), ms))).toEqual([false, true, true, false]);
  });

  const NO: [string, string, Data][] = [
    ['취소', 'B', { status: 'CANCELED' }], ['캘린더에서 취소', 'B', { adminStatus: 'cancelled' }], ['운행종료', 'B', { adminStatus: 'completed' }], ['환불됨', 'B', { paymentStatus: 'REFUNDED' }],
    ['확정 전', 'B', { status: 'PENDING' }], ['자리 확인 중(#1699)', 'B', { seatUnconfirmed: true }], ['손님이 취소를 눌러 두고 환불을 기다림', 'B', { cancelAskedMs: EVE, manualRefundSent: '환불' }], ['시험 결제', 'B', { paypalEnvironment: 'sandbox' }], ['관리자 우회', 'B', { orderID: 'ADMIN-BYPASS-1' }], ['시험 번호', 'TEST-1', {}],
    ['차 없는 상품', 'B', { productType: 'ai_planner_full' }], ['메일 없음', 'B', { payerEmail: '' }], ['결제 기록 없음', 'B', { captureID: '' }], ['모레 출발', 'B', { tourDate: '2026-12-28' }],
    ['거절', 'B', { dispatchStatus: 'rejected', updatedAt: ts(EVE) }], ['답 기다림', 'B', { dispatchStatus: '' }], ['이름만 적음', 'B', { dispatchStatus: '', dispatchedAt: null, acceptedAt: null }],
    ['수락한 분과 적힌 분이 다름', 'B', { driverChatId: 8, driver: '나기사' }], ['손으로 넣음(스위치 꺼짐)', 'B', { createdBy: 'admin', guestEmail: 'a@example.com', salesChannel: 'direct' }],
  ];
  it.each(NO)('보내지 않는다: %s', async (_n, id, more) => {
    const db = setup({ [id]: site(more) });
    await run();
    expect([h.mails, h.owner, db.log.writes]).toEqual([[], [], 0]);
  });
  it('수락한 뒤 손님이 날짜나 항공편을 바꿨으면 보내지 않는다', async () => {
    h.changed = ['날짜'];
    setup({ B: site() });
    await run();
    expect(h.mails).toEqual([]);
  });

  it('소문자 확정, 폼에 적은 메일 먼저, 장바구니 자식은 부모의 메일, QR 입금 예약은 계정 메일', async () => {
    setup({
      A: site({ status: 'confirmed', bookerEmail: 'form@example.com' }),
      'CARTAAAA1__L0': site({ parentOrderID: 'CARTAAAA1', payerEmail: undefined }),
      'CARTBBBB1__L0': site({ parentOrderID: 'CARTBBBB1', payerEmail: undefined }),
      Q: site({ payerEmail: undefined, userEmail: 'qr@example.com' }),
    }, ON, { carts: { CARTAAAA1: { status: 'CONFIRMED', payerEmail: 'cart@example.com' }, CARTBBBB1: { status: 'REFUNDED', payerEmail: 'gone@example.com' } } });
    await run();
    expect(h.mails.map((m) => m.to).sort()).toEqual(['cart@example.com', 'form@example.com', 'qr@example.com']);
  });

  it('손으로 넣은 예약은 두 스위치가 모두 켜지고, 직접 연락한 손님이고, 메일이 있을 때만', async () => {
    const hand = (more: Data) => site({ createdBy: 'admin', captureID: undefined, payerEmail: undefined, status: 'confirmed', guestEmail: 'hand@example.com', salesChannel: 'direct', ...more });
    setup({ A: hand({}), B: hand({ salesChannel: 'klook' }), C: hand({ salesChannel: undefined }), D: hand({ guestEmail: '' }), E: hand({ guestEmail: 'x@guest.booking.com' }) }, { ...ON, manual_booking_mails_enabled: true }, { charter_inquiries: { I: { name: 'MADE UP', email: 'hand@example.com', phone: '+1 202-555-0100' } } });
    await run();
    expect(h.mails.map((m) => m.to)).toEqual(['hand@example.com']);
  });
});

describe('메일 내용', () => {
  it.each([['ja', 'ドライバー'], ['zh', '司机'], ['ko', '기사님'], ['en', 'Driver']])('%s', async (language, word) => {
    setup({ B: site({ language, status: 'CONFIRMED' }) });
    await run();
    expect(h.mails[0].text).toContain(word);
    expect(h.mails[0].html).toContain(`<html lang="${language}">`);
    if (language !== 'en') expect(h.mails[0].text).not.toMatch(/Your|Pickup|undefined/);
    if (language === 'ko') expect(h.mails[0].text + h.mails[0].subject).not.toMatch(/—|–/);
  });
  it('손님이나 기사님 칸의 태그와 줄바꿈이 메일을 꾸미지 못한다', async () => {
    setup({ B: site({ pickupLocation: '<img src=x>\nDriver: Evil', payerName: '<b>x</b>' }) });
    await run();
    expect(h.mails[0].html).not.toMatch(/<img|<b>x/);
    expect(h.mails[0].text).not.toMatch(/\nDriver: Evil/);
  });
  it('집합 장소 상품은 손님 호텔 대신 집합 장소와 시각', async () => {
    setup({ B: site({ productType: 'tour_seoul_night', pickupTime: undefined }) });
    await run();
    expect(h.mails[0].text).toContain('Meeting point: Myeongdong Station Exit 3 Small Park');
    expect(h.mails[0].text).toContain('18:00');
    expect(h.mails[0].text).not.toMatch(/Made Up Hotel|no pickup/);
  });
  it('시각이나 장소가 없으면 지어내지 않고 연락해 달라고 적는다', async () => {
    setup({ B: site({ pickupTime: undefined, memo: '', pickupLocation: 'CUSTOM' }) });
    vi.setSystemTime(EVE);
    await run();
    expect(h.mails[0].text).toMatch(/no pickup time saved[\s\S]*no pickup place saved/);
    expect(h.mails[0].text).not.toMatch(/Pickup time:|Pickup place:|09:00/);
  });
  it('링크로 수락한 등록 기사님은 그 배차의 차를 적는다', async () => {
    setup({ B: site({ dispatchOfferId: 'o', driverVehicle: 'Sprinter 99다1111' }) });
    await run();
    expect(h.mails[0].text).toContain('Sprinter 99다1111');
  });
});

describe('빠진 것이 있을 때', () => {
  it('번호가 없으면 보내지 않고 운영자에게 한 번만 알리고, 번호를 넣으면 보낸다', async () => {
    const db = setup({ B: site(reassign(9, '다기사')) });
    await run();
    vi.setSystemTime(EVE + 30 * MIN);
    await run();
    expect(h.mails).toEqual([]);
    expect(h.owner).toHaveLength(1);
    expect(h.owner[0]).toContain('전화번호');
    expect(h.owner[0]).not.toMatch(/guest@|MADE UP|null|undefined/);
    // 디스코드로만 나가도 무슨 일인지, 어느 예약인지 남는다
    expect(discordSafeText(h.owner[0])).toMatch(/전화번호가 등록되어 있지 않아요[\s\S]*예약번호: CT-20261220-AB12[\s\S]*2026-12-27/);
    db.patch('drivers/9', { phone: '01099998888' });
    vi.setSystemTime(EVE + 60 * MIN);
    await run();
    expect(h.mails[0].text).toContain('+82 10-9999-8888');
  });
  it('링크로만 수락한 기사님(번호를 저장하지 않는다)', async () => {
    setup({ B: site({ driver: '라기사', driverName: '라기사', driverChatId: undefined, dispatchedDriverId: undefined, dispatchOfferId: 'o', driverVehicle: '스타리아' }) });
    await run();
    expect([h.mails.length, h.owner.length]).toEqual([0, 1]);
  });
  it('운영자 알림이 안 갔으면 다음 실행에 다시 알린다', async () => {
    setup({ B: site(reassign(9, '다기사')) });
    h.ownerOk = false; await run();
    h.ownerOk = true; await run(); await run();
    expect(h.owner).toHaveLength(2);
  });
});

describe('바뀐 뒤', () => {
  it('기사님이 바뀌면 앞 메일을 대신한다고 적은 고친 메일 한 통, 취소한 뒤에는 아무것도 없다', async () => {
    const db = setup({ B: site() });
    await run();
    db.patch('bookings/B', { dispatchStatus: '', ...reassign(8, '나기사') });
    await run(); // 새 기사님이 아직 수락하지 않았다
    expect(h.mails).toHaveLength(1);
    db.patch('bookings/B', { dispatchStatus: 'accepted' });
    expect((await run()).body.done).toEqual({ corrected: 1 });
    await run();
    expect(h.mails).toHaveLength(2);
    expect(h.mails[1].subject).toContain('Corrected');
    expect(h.mails[1].text).toMatch(/replaces the driver details we sent you earlier[\s\S]*나기사[\s\S]*\+82 10-8765-4321/);
    db.patch('bookings/B', { adminStatus: 'cancelled', ...reassign(7, '가기사') });
    await run();
    expect(h.mails).toHaveLength(2);
  });
  it('번호·차·시각·장소가 바뀌어도 고친 메일, 세 번 뒤에는 멈추고 운영자에게 한 번 알린다', async () => {
    const db = setup({ B: site() });
    await run();
    db.patch('drivers/7', { phone: '010-1111-2222' }); await run();
    db.patch('bookings/B', { pickupTime: '10:00' }); await run();
    db.patch('bookings/B', { pickupLocation: 'Other Hotel' }); await run();
    db.patch('drivers/7', { vehicle: 'Sprinter' }); await run(); await run();
    expect(h.mails).toHaveLength(4);
    expect(h.owner).toHaveLength(1);
    expect(h.owner[0]).toContain('세 번');
  });
  it('메모나 배차 메모가 바뀐 것으로는 다시 보내지 않는다', async () => {
    const db = setup({ B: site() });
    await run();
    db.patch('bookings/B', { memo: 'x', dispatchMemo: 'y', extraCost: 1 });
    await run();
    expect(h.mails).toHaveLength(1);
  });
});

describe('실패와 겹침', () => {
  it('두 실행이 겹쳐도 한 통이다', async () => {
    setup({ B: site() });
    await Promise.all([run(), run(), run()]);
    expect(h.mails).toHaveLength(1);
  });
  it('확실히 안 간 것은 다시 보내고, 세 번이면 멈추고 알린다', async () => {
    setup({ B: site() });
    let tried = 0;
    h.send = async () => { tried++; throw smtp('EENVELOPE'); };
    for (let i = 0; i < 6; i++) await run();
    expect(tried).toBe(3);
    expect(h.owner).toHaveLength(1);
    expect(h.owner[0]).toContain('안 갔어요');
  });
  it('갔는지 모르면 다시 보내지 않고 알린다. 그 뒤 기사님이 바뀌면 고친 메일은 간다', async () => {
    const db = setup({ B: site() });
    let tried = 0;
    h.send = async () => { tried++; throw smtp('ETIMEDOUT'); };
    await run(); await run();
    expect([tried, h.owner.length]).toEqual([1, 1]);
    expect(h.owner[0]).toContain('알 수 없어요');
    h.send = async () => ({});
    db.patch('bookings/B', reassign(8, '나기사'));
    await run();
    expect(h.mails[0].subject).toContain('Corrected');
  });
  it('보내다 끊긴 채 남으면(기록 실패 포함) 5분 뒤 모름으로 닫고 다시 보내지 않는다', async () => {
    const db = setup({ B: site() });
    h.send = async () => { db.log.failTx = 3; return {}; };
    await run(); // 메일은 갔는데 결과를 못 적었다
    expect(db.row('bookings/B').guestDayBefore.state).toBe('sending');
    h.send = async () => ({});
    vi.setSystemTime(EVE + 2 * MIN); await run();
    expect(h.owner).toEqual([]);
    vi.setSystemTime(EVE + 30 * MIN); await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([1, 1]);
  });
  it('한 번에 열 통까지만, 나머지는 다음 실행', async () => {
    setup(Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`B${i}`, site()])));
    expect((await run()).body.done).toEqual({ sent: 10, left_for_next_run: 3 });
    await run();
    expect(h.mails).toHaveLength(13);
  });
  it('조회가 실패하면 실패로 답하고, 저녁 6시 실행에서만 운영자에게 알린다', async () => {
    const db = setup({ B: site() });
    const real = db.collection;
    db.collection = (name: string) => (name === 'bookings' ? { where: () => ({ where: () => ({ get: async () => { throw new Error('down'); } }) }) } : real(name));
    expect((await run()).status).toBe(500);
    vi.setSystemTime(EVE + 30 * MIN);
    await run();
    expect(h.owner).toHaveLength(1);
  });
  it('미리보기 배포에서는 아무것도 하지 않는다', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const db = setup({ B: site() });
    await run();
    expect([db.log.writes, db.log.queries, h.mails.length]).toEqual([0, 0, 0]);
  });
});

describe('손으로 넣은 예약의 4일 전 안내와 후기 부탁', () => {
  const D4 = '2026-12-30';
  const hand = (more: Data = {}): Data => ({
    bookingRef: 'MANUAL-1766700000000', createdBy: 'admin', status: 'confirmed', adminStatus: 'confirmed', tourDate: D4, payerName: 'Made Up', userEmail: '', paxCount: 3, productType: 'DMZ 프라이빗 투어',
    pickupLocation: 'Made Up Hotel', pickupTime: '08:00', memo: 'owner note 300000', amountUSD: 400, guestEmail: 'hand@example.com', customerPhone: '+1 202 555 0100', salesChannel: 'direct', createdAt: ts(EVE), ...more,
  });
  const MANUAL_ON = { manual_booking_mails_enabled: true };
  const WROTE = { charter_inquiries: { Q: { name: 'Made Up', email: 'hand@example.com', whatsapp: '001 202 555 0100' } } };

  it('꺼져 있으면 답과 쓰기가 지금과 글자까지 같다', async () => {
    const paid = site({ tourDate: D4 });
    const db = setup({ S: paid, M: hand() }, null);
    const out = await run(refundReminder);
    expect(out.body).toEqual({ dryRun: false, targetDate: D4, totalMatched: 1, sentCount: 1, skippedCount: 0, errorCount: 0, cancelledCount: 0, matched: [{ id: 'S', ref: paid.bookingRef, email: 'guest@example.com', sent: false }] });
    expect(h.mails.map((m) => m.to)).toEqual(['guest@example.com']);
    expect([db.log.writes, db.log.queries]).toEqual([1, 1]);
    expect(db.row('bookings/M')).toEqual(hand({ createdAt: db.row('bookings/M').createdAt }));
  });
  it('켜면 직접 연락한 손님께만 한 번, 취소·환불 약속과 로그인 단추 없이', async () => {
    setup({
      M: hand(), K: hand({ salesChannel: 'getyourguide', guestEmail: 'k@example.com' }), U: hand({ salesChannel: '', guestEmail: 'u@example.com' }), N: hand({ guestEmail: '' }),
      C: hand({ adminStatus: 'cancelled', guestEmail: 'c@example.com' }), T: hand({ tourDate: '2026-12-31', guestEmail: 't@example.com' }), 'TEST-1': hand({ guestEmail: 'x@example.com' }),
    }, MANUAL_ON, WROTE);
    expect((await run(refundReminder, { dryRun: '1' })).body.handEntered).toMatchObject({ matched: 1, sent: 0 });
    expect(h.mails).toEqual([]);
    expect((await run(refundReminder)).body.handEntered).toEqual({ matched: 1, sent: 1, failed: 0, unknown: 0 });
    await run(refundReminder);
    expect(h.mails.map((m) => m.to)).toEqual(['hand@example.com']);
    for (const part of [h.mails[0].html, h.mails[0].text]) {
      expect(part).toContain('MANUAL-1766700000000');
      expect(part).toContain('08:00 (Korea time)');
      expect(part).not.toMatch(/refund|cancel|mypage|owner note|300000|400\b|프라이빗/i);
    }
  });
  it('안 갔거나 모르면 운영자에게 알리고, 모르는 것은 다시 보내지 않는다', async () => {
    setup({ M: hand() }, MANUAL_ON, WROTE);
    h.send = async () => { throw smtp('ETIMEDOUT'); };
    expect((await run(refundReminder)).body.handEntered).toMatchObject({ unknown: 1 });
    h.send = async () => ({});
    await run(refundReminder);
    expect([h.mails.length, h.owner.length]).toEqual([0, 1]);
    setup({ M: hand() }, MANUAL_ON, WROTE);
    h.send = async () => { throw smtp('EAUTH'); };
    expect((await run(refundReminder)).body.handEntered).toMatchObject({ failed: 1 });
    expect(h.owner).toHaveLength(2);
  });
  it('겹쳐 돌아도 한 통이다', async () => {
    setup({ M: hand() }, MANUAL_ON, WROTE);
    await Promise.all([run(refundReminder), run(refundReminder)]);
    expect(h.mails).toHaveLength(1);
  });
  it('후기 부탁은 켜도 손으로 넣은 예약에 가지 않는다(후기는 회원만 쓸 수 있다)', async () => {
    setup({ M: hand({ tourDate: '2026-12-25' }) }, MANUAL_ON, WROTE);
    await run(reviewRequest);
    expect(h.mails).toEqual([]);
  });
  it('guestEmail 은 메일만 보내는 칸이다: 그 주소로 로그인해도 예약이 열리지 않는다', () => {
    expect(isMemberBooking(hand(), { email: 'hand@example.com', emailVerified: true, uid: 'u' })).toBe(false);
    expect(handEnteredMailTo(hand())).toBe('hand@example.com');
    expect(handEnteredMailTo(site({ guestEmail: 'a@example.com', salesChannel: 'direct' }))).toBe('');
  });
});

describe('PC 검사 1회차에서 나온 것', () => {
  const HAND = { captureID: '', createdBy: 'admin', status: 'confirmed', adminStatus: 'confirmed', bookingRef: 'MANUAL-1', payerName: 'Made Up', payerEmail: '', guestEmail: 'hand@example.com', salesChannel: 'direct' };
  const BOTH = { guest_day_before_enabled: true, manual_booking_mails_enabled: true };
  const wrote = (name: string, email = 'hand@example.com', more: Data = { phone: '+12025550100' }) => ({ charter_inquiries: { Q: { name, email, ...more } } });

  it('적어 둔 주소로 온 문의의 이름이 다르면(다른 손님의 주소) 두 메일 모두 보내지 않고 운영자에게 한 번 알린다', async () => {
    for (const more of [wrote('Other Guest'), wrote('Made Up', 'else@example.com'), wrote('Made Up', undefined, { eventDate: '2026-12-27', phone: '+1 202 555 0199', whatsapp: null }), wrote('Made Up', undefined, { eventDate: '2026-12-27', phone: null }), {}]) {
      h.owner.length = 0;
      setup({ M: site(HAND) }, BOTH, more);
      await run(); await run();
      expect([h.mails.length, h.owner.length]).toEqual([0, 1]);
      expect(h.owner[0]).not.toContain('hand@example.com');
      setup({ M: site({ ...HAND, tourDate: '2026-12-30' }) }, BOTH, more);
      expect((await run(refundReminder)).body.handEntered).toMatchObject({ sent: 0, failed: 1 });
      expect([h.mails.length, h.owner.length]).toEqual([0, 2]);
    }
  });
  it('이름과 주소가 문의와 같으면 보낸다. 성과 이름 순서와 대소문자는 달라도 된다', async () => {
    setup({ M: site(HAND) }, BOTH, wrote('UP  made'));
    await run();
    expect(h.mails.map((m) => m.to)).toEqual(['hand@example.com']);
  });
  it('4일 전 안내: 앞 손님께 보내는 사이 취소를 누른 손님께 "아직 취소할 수 있다"고 보내지 않는다', async () => {
    const db = setup({ A: site({ tourDate: '2026-12-30' }), B: site({ tourDate: '2026-12-30', payerEmail: 'second@example.com' }) }, null);
    h.send = async () => { db.patch('bookings/B', { cancelAskedMs: EVE, manualRefundSent: '환불' }); return { messageId: 'm' }; };
    expect((await run(refundReminder)).body).toMatchObject({ sentCount: 1, cancelledCount: 1 });
    expect(h.mails.map((m) => m.to)).toEqual(['guest@example.com']);
  });
  it('취소했다가 대기로 돌린 손 예약에는 두 메일 모두 가지 않는다', async () => {
    setup({ M: site({ ...HAND, adminStatus: 'pending' }) }, BOTH, wrote('Made Up'));
    await run();
    setup({ M: site({ ...HAND, adminStatus: 'pending', tourDate: '2026-12-30' }) }, BOTH, wrote('Made Up'));
    expect((await run(refundReminder)).body.handEntered).toMatchObject({ matched: 0 });
    expect([h.mails, h.owner]).toEqual([[], []]);
  });
  it('픽업 20분 전에 바뀐 기사님도 수락한 바로 뒤에 고친 메일이 간다', async () => {
    const db = setup({ B: site() });
    await run();
    vi.setSystemTime(at('2026-12-27T09:10'));
    db.patch('bookings/B', reassign(8, '나기사'));
    expect(await guestDayBeforeNow({ db, id: 'B' })).toBe('corrected');
    expect(h.mails).toHaveLength(2);
    expect(h.mails[1].text).toMatch(/나기사[\s\S]*\+82 10-8765-4321/);
    await run(); // 5분 간격 실행이 뒤이어 돌아도 한 번뿐이다
    expect(h.mails).toHaveLength(2);
  });
  it('수락 직후 확실히 못 보냈으면 다음 실행을 기다리지 않고 알린다. 꺼져 있거나 전날 저녁 6시 전이면 아무것도 하지 않는다', async () => {
    let db = setup({ B: site() });
    h.send = async () => { throw smtp('EAUTH'); };
    expect(await guestDayBeforeNow({ db, id: 'B' })).toBe('not_sent');
    expect(h.owner).toHaveLength(1);
    vi.setSystemTime(EVE - MIN);
    db = setup({ B: site() });
    expect(await guestDayBeforeNow({ db, id: 'B' })).toBe('nothing');
    db = setup({ B: site() }, null);
    expect(await guestDayBeforeNow({ db, id: 'B' })).toBe('off');
    expect([db.log.writes, h.owner.length]).toEqual([0, 1]);
  });
});

describe('PC 검사 3회차에서 나온 것', () => {
  const HAND = { captureID: '', createdBy: 'admin', status: 'confirmed', adminStatus: 'confirmed', bookingRef: 'MANUAL-1', payerName: 'Made Up', payerEmail: '', guestEmail: 'hand@example.com', salesChannel: 'direct', tourDate: '2026-12-30' };
  const MANUAL_ON = { manual_booking_mails_enabled: true };
  const WROTE = { charter_inquiries: { Q: { name: 'Made Up', email: 'hand@example.com', phone: '+12025550100' } } };

  it.each([['취소', { adminStatus: 'cancelled' }], ['날짜 변경', { tourDate: '2027-01-02' }]])('주소를 확인하는 사이 %s: 4일 전 안내가 나가지 않는다', async (_n, patch) => {
    const db = setup({ M: site(HAND) }, MANUAL_ON, WROTE);
    const real = db.collection;
    db.collection = (name: string) => (name !== 'charter_inquiries' ? real(name) : { where: (...a: [string, string, any]) => ({ limit: () => ({ get: async () => { const out = await real(name).where(...a).get(); db.patch('bookings/M', patch); return out; } }) }) });
    await run(refundReminder);
    expect([h.mails, h.owner]).toEqual([[], []]);
    expect(db.row('bookings/M').freeCancelReminderSent).toBeFalsy();
  });
  it('앞 메일을 보내는 중에 새 기사님이 수락하면 바로 알리고, 5분 뒤 고친 메일이 간다', async () => {
    const db = setup({ B: site() });
    h.send = async () => { h.send = async () => ({}); db.patch('bookings/B', reassign(8, '나기사')); expect(await guestDayBeforeNow({ db, id: 'B' })).toBe('busy'); return {}; };
    await run();
    expect([h.mails.length, h.owner.length]).toEqual([1, 1]);
    expect(h.owner[0]).toContain('방금 수락한');
    vi.setSystemTime(EVE + 5 * MIN);
    await run();
    expect(h.mails[1].text).toContain('나기사');
  });
  it('안내한 뒤 기사님이 빠지거나 운영자가 이름만 적으면 손님이 앞 번호를 갖고 있다고 한 번 알린다. 답을 기다리는 동안은 알리지 않는다', async () => {
    for (const gone of [{ dispatchStatus: '', dispatchedAt: null, acceptedAt: null, driver: '나기사', driverName: '나기사' }, { dispatchStatus: 'rejected', updatedAt: ts(EVE + 2 * MIN) }]) {
      h.owner.length = 0; h.mails.length = 0;
      vi.setSystemTime(EVE);
      const db = setup({ B: site() });
      await run();
      db.patch('bookings/B', { dispatchStatus: '', dispatchedAt: ts(EVE + MIN), acceptedAt: null, driverChatId: 8 });
      vi.setSystemTime(EVE + 5 * MIN);
      await run();
      expect(h.owner).toEqual([]);
      db.patch('bookings/B', gone);
      await run(); await run();
      expect([h.mails.length, h.owner.length]).toEqual([1, 1]);
      expect(h.owner[0]).toContain('앞 기사님 번호를 갖고 있어요');
      expect(h.owner[0]).not.toMatch(/가기사|나기사|1234|guest@/);
    }
  });
  it('픽업 직전에 장소가 바뀌어 고친 메일이 못 갔으면 픽업 시각이 지나자마자 운영자에게 한 번 알린다', async () => {
    const db = setup({ B: site(), OK: site() });
    await run();
    db.patch('bookings/B', { pickupLocation: 'Other Hotel' });
    vi.setSystemTime(at('2026-12-27T09:30'));
    await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([2, 1]);
    expect(h.owner[0]).toContain('픽업 시각까지');
    setup({ B: { ...db.row('bookings/B'), status: 'CANCELED', guestDayBefore: { sentKey: 'x', count: 1 } } });
    await run();
    expect(h.owner).toHaveLength(1);
  });
});

describe('PC 검사 4회차에서 나온 것', () => {
  const HAND = { captureID: '', createdBy: 'admin', status: 'confirmed', adminStatus: 'confirmed', bookingRef: 'MANUAL-1', payerName: 'Made Up', payerEmail: '', guestEmail: 'typo@example.com', salesChannel: 'direct', tourDate: '2026-12-30' };

  it('주소를 확인하는 사이 운영자가 주소를 바로잡으면 바로잡은 주소로 다시 확인하고 보낸다', async () => {
    const db = setup({ M: site(HAND) }, { manual_booking_mails_enabled: true }, { charter_inquiries: { Q: { name: 'Made Up', email: 'hand@example.com', phone: '+12025550100' } } });
    const real = db.collection;
    db.collection = (name: string) => (name !== 'charter_inquiries' ? real(name) : { where: (...a: [string, string, any]) => ({ limit: () => ({ get: async () => { const out = await real(name).where(...a).get(); if (a[2] === 'typo@example.com') db.patch('bookings/M', { guestEmail: 'hand@example.com' }); return out; } }) }) });
    await run(refundReminder);
    expect([h.mails.map((m) => m.to), h.owner]).toEqual([['hand@example.com'], []]);
  });
  it('픽업 30분 전에 다른 기사님께 다시 물으면 답을 기다리지 않고 바로 알린다', async () => {
    const db = setup({ B: site() });
    await run();
    const now = at('2026-12-27T09:00');
    vi.setSystemTime(now);
    db.patch('bookings/B', { dispatchStatus: '', acceptedAt: null, driverChatId: 8, driver: '나기사', driverName: '나기사', dispatchedAt: ts(now) });
    await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([1, 1]);
    expect(h.owner[0]).toContain('앞 기사님 번호를 갖고 있어요');
  });
  it('밤 11시 30분 픽업: 고친 안내가 못 갔으면 자정이 지나도 알린다', async () => {
    const db = setup({ B: site({ pickupTime: '23:30' }) });
    await run();
    db.patch('bookings/B', { pickupLocation: 'Other Hotel' });
    vi.setSystemTime(at('2026-12-28T00:05'));
    await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([1, 1]);
    expect(h.owner[0]).toContain('픽업 시각까지 고친 안내');
    vi.setSystemTime(at('2026-12-28T01:30'));
    db.patch('bookings/B', { guestDayBefore: { sentKey: 'other', count: 1 } });
    await run();
    expect(h.owner).toHaveLength(1); // 두 시간이 지나면 더 알리지 않는다
  });
  it('첫 안내가 계속 실패한 채 픽업이 지나면 손님이 번호를 모를 수 있다고 알린다', async () => {
    setup({ B: site() });
    h.send = async () => { throw smtp('EAUTH'); };
    vi.setSystemTime(at('2026-12-27T09:25'));
    await run();
    vi.setSystemTime(at('2026-12-27T09:30'));
    await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([0, 1]);
    expect(h.owner[0]).toContain('번호를 모를 수 있어요');
  });
  it('안내한 뒤 손님이 항공편을 바꾸면(진짜 배차 판정) 기사님이 바뀌었다고 하지 않고 손님이 바꿨다고 알린다', async () => {
    const db = setup({ B: site({ airport: { flightNumber: 'KE100' } }) });
    await run();
    vi.setSystemTime(EVE + 60 * MIN);
    db.patch('bookings/B', { airport: { flightNumber: 'KE200' }, modifications: [{ at: ts(EVE + 50 * MIN), changes: { airport: { from: { flightNumber: 'KE100' }, to: { flightNumber: 'KE200' } } } }] });
    await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([1, 1]);
    expect(h.owner[0]).toContain('손님이 예약 내용을 바꿨어요');
    expect(h.owner[0]).not.toContain('기사님이 바뀌었거나');
  });
});

describe('PC 검사 5회차에서 나온 것', () => {
  it('고친 안내가 세 번 못 가 알린 뒤에 픽업이 또 바뀌면, 앞 실패 기록이 있어도 다시 알린다', async () => {
    const db = setup({ B: site() });
    await run();
    h.send = async () => { throw smtp('EAUTH'); };
    db.patch('bookings/B', { pickupLocation: 'Hotel B' });
    vi.setSystemTime(at('2026-12-27T09:00'));
    for (let i = 0; i < 4; i++) await run();
    expect(h.owner).toHaveLength(1);
    db.patch('bookings/B', { pickupLocation: 'Hotel C' });
    vi.setSystemTime(at('2026-12-27T09:30'));
    await run(); await run();
    expect(h.owner).toHaveLength(2);
    expect(h.owner[1]).toContain('픽업 시각까지 고친 안내');
  });
  it('실패했던 장소 B 로 다시 바뀌어도(그 사이 C 는 잘 갔다) 못 갔다고 다시 알린다', async () => {
    const db = setup({ B: site() });
    const fail = async () => { throw smtp('EAUTH'); };
    await run();
    h.send = fail; db.patch('bookings/B', { pickupLocation: 'Hotel B' });
    vi.setSystemTime(at('2026-12-27T08:00'));
    for (let i = 0; i < 4; i++) await run();
    h.send = async () => ({}); db.patch('bookings/B', { pickupLocation: 'Hotel C' });
    await run();
    expect([h.mails.length, h.owner.length]).toEqual([2, 1]);
    db.patch('bookings/B', { pickupLocation: 'Hotel B' });
    vi.setSystemTime(at('2026-12-27T09:30'));
    await run(); await run();
    expect(h.owner).toHaveLength(2);
    expect(h.owner[1]).toContain('픽업 시각까지 고친 안내');
  });
  it('못 갔다고 알린 뒤 처음 내용으로 되돌아오면, 손님께 직접 알린 것이 있는지 한 번 묻는다. 알린 적이 없으면 조용하다', async () => {
    const db = setup({ B: site() });
    await run();
    db.patch('bookings/B', { dispatchStatus: 'rejected', updatedAt: ts(EVE) });
    await run();
    expect(h.owner).toHaveLength(1);
    db.patch('bookings/B', { dispatchStatus: 'accepted' });
    await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([1, 2]);
    expect(h.owner[1]).toContain('앞서 메일로 보낸 내용으로 돌아왔어요');
    expect(h.owner[1]).not.toMatch(/처음 안내|메일이 맞/); // 어느 메일이 맞다고 하지 않는다
  });
  it('돌아왔다는 알림과, 갔는지 모른다는 알림도 한 번 실패하면 다음 실행에 다시 알린다', async () => {
    let db = setup({ B: site() });
    await run();
    db.patch('bookings/B', { dispatchStatus: 'rejected', updatedAt: ts(EVE) });
    await run();
    db.patch('bookings/B', { dispatchStatus: 'accepted' });
    h.ownerOk = false; await run();
    h.ownerOk = true; await run(); await run();
    expect(h.owner.map((t) => t.includes('돌아왔어요'))).toEqual([false, true, true]);
    h.owner.length = 0;
    db = setup({ B: site() });
    h.send = async () => { throw smtp('ETIMEDOUT'); };
    h.ownerOk = false; await run();
    h.ownerOk = true; await run(); await run();
    expect(h.owner.map((t) => t.includes('알 수 없어요'))).toEqual([true, true]);
  });
  it('못 보낸 옛 알림이 새 기사님의 고친 메일을 막지 않는다', async () => {
    const db = setup({ B: site() });
    await run();
    db.patch('bookings/B', { dispatchStatus: 'rejected', updatedAt: ts(EVE) });
    h.ownerOk = false; await run();
    h.ownerOk = true;
    db.patch('bookings/B', { dispatchStatus: 'accepted', ...reassign(8, '나기사') });
    h.owner.length = 0;
    await run();
    expect(h.mails).toHaveLength(2); // 바로 고친 메일
    await run();
    expect(h.owner).toEqual([]); // 지난 상황의 알림은 뒤늦게 가지 않는다
  });
  it('번호 없는 기사님이 또 번호 없는 다른 기사님으로 바뀌면 다시 알린다. 같은 내용으로는 한 번뿐이다', async () => {
    const db = setup({ B: site(reassign(9, '다기사')) }, ON, { drivers: { 9: { name: '다기사' }, 10: { name: '마기사' } } });
    await run(); await run();
    db.patch('bookings/B', reassign(10, '마기사'));
    await run(); await run();
    expect([h.mails.length, h.owner.length]).toEqual([0, 2]);
  });
  it.each([
    ['+1 202 555 0100', '+1 (202) 555-0100', true], ['010-1234-5678', '010-1234-5678', false], ['010-1234-5678', '+82 10 1234 5678', false], ['+82 010-1234-5678', '0082 10 1234 5678', true],
    ['+1 202 555 0100', '+44 202 555 0100', false], ['+65 5555 0100', '+1 202 5555 0100', false], ['202 555 0100', '202 555 0100', false], ['', '', false],
  ])('전화번호 견주기: %s 와 %s', async (mine, theirs, same) => {
    const db = setup({}, null, { charter_inquiries: { Q: { name: 'Made Up', email: 'hand@example.com', phone: theirs } } });
    const { isGuestsOwnAddress } = await import('../../api/_shared/hand-entered-address.js');
    expect(await isGuestsOwnAddress(db, { createdBy: 'admin', salesChannel: 'direct', guestEmail: 'hand@example.com', payerName: 'Made Up', customerPhone: mine })).toBe(same);
  });
});

describe('외국 손님이 읽을 수 있는 기사님 이름과 차 이름', () => {
  it.each([
    ['김보기', '김보기 (Kim Bogi)'], ['홍길동 기사님', '홍길동 (Hong Gildong)'],
    // 지어내지 않는 것: 이름이 아닌 부름말, 두 글자 성, 모르는 성, 이미 로마자
    ['김기사', '김기사'], ['박 기사님', '박 기사님'], ['남궁민수', '남궁민수'], ['선우진', '선우진'], ['가기사', '가기사'], ['John Kim', 'John Kim'],
  ])('이름 %s', (name, want) => {
    for (const lang of ['en', 'ja', 'zh']) expect(guestDriverName(name, lang)).toBe(want);
    expect(guestDriverName(name, 'ko')).toBe(name);
  });

  it.each([
    ['스타리아 12가3456', 'Hyundai Staria 12가3456'], ['현대 스타리아 9인승 (12가3456)', 'Hyundai Staria 9-seater (12가3456)'], ['Hyundai Staria 34나5678', 'Hyundai Staria 34나5678'],
    ['스타리아9인승 70아1234', 'Hyundai Staria 9-seater 70아1234'], ['카니발 하이리무진, 서울12바3456', 'Kia Carnival High Limousine, 서울12바3456'], ['staria_9', 'Hyundai Staria'], ['', ''],
  ])('차 %s: 번호판은 한글 그대로', (vehicle, want) => {
    expect(guestVehicle(vehicle, 'en')).toBe(want);
  });

  it('한국어 메일은 적힌 그대로, 영어 메일은 둘 다 보인다', () => {
    const driver = { name: '김보기', phone: '+82 10-1234-5678', tel: '+821012345678', vehicle: '스타리아 12가3456' };
    const en = buildDayBeforeEmail({ booking: site(), driver, language: 'en' });
    for (const part of [en.html, en.text]) for (const want of ['김보기 (Kim Bogi)', 'Hyundai Staria 12가3456']) expect(part).toContain(want);
    const ko = buildDayBeforeEmail({ booking: site(), driver, language: 'ko' }).text;
    expect(ko).toContain('스타리아 12가3456');
    expect(ko).not.toContain('Kim');
  });
});
