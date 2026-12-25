/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 시트·Firestore. 모두 지어낸 자료다. */
/**
 * 손님이 날짜를 바꾸면 시트의 어느 날짜를 무엇으로 고칠지 알린다 — 스위치 sheet_date_sync_enabled (2026-12-25).
 * 시트에는 쓰지 않는다: 줄을 찾은 직후 정렬되면 다른 손님 줄이 바뀐다. 가짜 시트는 읽기(F:R)만 받고 그 밖의 요청이 오면 시험이 실패한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { kstDatePlusDays } from '../../api/_shared/calendar-date.js';

let db: any;
const alerts: string[] = [];
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: 'm@example.com', uid: 'u1', emailVerified: true }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/notify.js', async (original) => ({ ...(await original() as object), sendPlainOperatorAlert: vi.fn(async (text: string) => { alerts.push(text); }) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/booking-change-emails.js', () => ({ sendBookingChangeEmail: async () => ({ sent: true }) }));

const { default: handler } = await import('../../api/modifyBooking.js');
const { discordSafeText } = await import('../../api/_shared/discord-safe-text.js');
const { SHEET_DATE_LINES: L, SHEET_MANUAL_LINE: MANUAL, SHEET_DATE_LABEL: LABEL } = await import('../../api/_shared/sheet-date-lines.js');

const ID = '5AB12345CD678901E';
const FROM = kstDatePlusDays(Date.now(), 30);
const TO = kstDatePlusDays(Date.now(), 40);
const serial = (ymd: string) => (Date.parse(ymd) - Date.UTC(1899, 11, 30)) / 86_400_000;
const HEAD = ['예약일시', '고객명', '이메일', '전화번호', '상품', '투어날짜', '출발지', '도착지', '인원', '차량', '결제금액(USD)', '원화환산', '쿠폰', 'PayPal거래ID', '상태', '드라이버', '바우처발송', '메모'];
const line = (key: string, date: unknown, memo = '') => ['2026. 12. 1. 오전 9:00:00', 'Fake Guest', 'g@example.com', '010', 'charter', date, 'A', 'B', 2, 'staria', 100, 140000, '없음', key, '확정', '', '발송', memo];

let rows: unknown[][];
let hook: { read?: () => any };
let calls: { method: string; range: string }[];
const reply = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const hang = (signal?: AbortSignal) => new Promise((_, reject) => { signal?.addEventListener('abort', () => reject(signal.reason)); });
const fetchMock = vi.fn(async (url: string, init: any = {}) => {
  if (url === 'https://oauth2.googleapis.com/token') return reply(200, { access_token: 'fake' });
  const range = decodeURIComponent(new URL(url).pathname.split('/values/')[1]);
  calls.push({ method: init.method || 'GET', range });
  const special = await hook.read?.();
  if (special) return special === 'hang' ? hang(init.signal) : special;
  return reply(200, { values: rows.map((r) => r.slice(5)) });
});

const booking = (over: Record<string, any> = {}) => ({
  bookingRef: ID, orderID: ID, captureID: 'CAP-1', userEmail: 'm@example.com', uid: 'u1', payerName: 'Fake Guest', status: 'CONFIRMED',
  productType: 'charter_hourly', tourDate: FROM, tourTime: '', paxCount: 2, paypalEnvironment: 'live', language: 'en', memo: '', ...over,
});
const seed = (on: unknown, over: Record<string, any> = {}, id = ID) => {
  db = createFakeFirestore({
    [`bookings/${id}`]: booking({ bookingRef: id, orderID: id, ...over }),
    [`paypal_order_snapshots/${id}`]: { slotBooking: null },
    ...(on === undefined ? {} : { 'admin_config/runtime_flags': { sheet_date_sync_enabled: on } }),
  });
};
async function change(id = ID, to = TO, requestId = 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ab') {
  const out: any = {};
  const res = { writeHead: (c: number) => { out.status = c; }, end: (b: string) => { out.json = JSON.parse(b); } };
  await handler({ method: 'POST', url: '/api/modifyBooking', headers: { host: 'unit.test', authorization: 'Bearer t' },
    body: { bookingID: id, changes: { tourDate: to }, requestId } } as any, res as any);
  return out;
}
const sheetPart = (i = 0) => alerts[i].split('\n').slice(5).join('\n');

beforeEach(() => {
  alerts.length = 0; calls = []; hook = {};
  rows = [HEAD, line('OTHER1234567890AB', serial(FROM)), line(ID, serial(FROM))];
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('PAYPAL_ENV', '');
  vi.stubEnv('GOOGLE_SHEETS_SPREADSHEET_ID', 'fake-sheet');
  vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_EMAIL', 'fake@example.test');
  vi.stubEnv('GOOGLE_PRIVATE_KEY', '-----BEGIN PRIVATE KEY-----\nZmFrZQ==\n-----END PRIVATE KEY-----');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  vi.spyOn(crypto.subtle, 'importKey').mockResolvedValue({} as CryptoKey);
  vi.spyOn(crypto.subtle, 'sign').mockResolvedValue(new Uint8Array([1]).buffer);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  expect(calls.every((c) => c.method === 'GET' && c.range === '시트1!F:R')).toBe(true); // 어떤 때에도 시트에 쓰지 않는다
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe('꺼짐', () => {
  const today = `🟡 [예약 날짜 변경]\n${ID}\n고객: m@example.com\n날짜: ${FROM} → ${TO}\n좌석: 슬롯 없음(차터)\n⚠️ 시트 수동 갱신 필요`;
  it.each([['문서 없음', undefined], ['false', false], ['글자 "true"', 'true']])('%s: 시트를 부르지 않고 알림 글도 오늘과 같다', async (_l, on) => {
    seed(on);
    expect((await change()).status).toBe(200);
    expect(alerts).toEqual([today]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('스위치를 읽지 못해도 꺼짐이고 손님 변경은 된다', async () => {
    seed(true);
    const collection = db.collection.bind(db);
    db.collection = (name: string) => { if (name === 'admin_config') throw new Error('down'); return collection(name); };
    expect((await change()).status).toBe(200);
    expect(alerts).toEqual([today]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('켜짐', () => {
  const todo = (why: string, from = '') => `${MANUAL}\n${why}\n${LABEL}: ${from ? `${from} → ` : ''}${TO}`;

  it.each([['날짜 숫자', () => serial(FROM)], ['글자', () => FROM]])('한 줄이면(%s) 시트의 날짜와 지금 예약 날짜를 적어 준다. 시트는 그대로다', async (_l, cell) => {
    seed(true);
    rows[2][5] = cell();
    const before = structuredClone(rows);
    expect((await change()).status).toBe(200);
    expect(rows).toEqual(before);
    expect(sheetPart()).toBe(todo(L.fix, FROM));
    expect(db.__get(`bookings/${ID}`).tourDate).toBe(TO);
  });

  it.each([['Last day', () => `Charter | Last day: ${TO}`], ['옛 날짜', () => `Date: ${FROM}`]])('메모 칸에 날짜가 있으면(%s) 함께 봐 달라고 한다', async (_l, memo) => {
    seed(true);
    rows[2][17] = memo();
    await change();
    expect(sheetPart()).toBe(`${todo(L.fix, FROM)}\n${L.memo}`);
  });

  it.each<[string, () => void, () => string]>([
    ['없는 번호', () => { rows.pop(); }, () => todo(L.not_found)],
    ['번호의 일부만 같음', () => { rows[2][13] = `${ID}__1`; }, () => todo(L.not_found)],
    ['같은 번호 두 줄', () => { rows.push(line(ID, serial(FROM))); }, () => todo(L.duplicate)],
    ['시트 날짜가 다름', () => { rows[2][5] = serial(kstDatePlusDays(Date.now(), 31)); }, () => todo(L.fix, kstDatePlusDays(Date.now(), 31))],
    ['이미 새 날짜', () => { rows[2][5] = serial(TO); }, () => `${L.same}\n${LABEL}: ${TO}`],
    ['날짜 칸이 빔', () => { rows[2][5] = ''; }, () => todo(L.not_plain)],
    ['날짜 뒤에 덧붙인 글', () => { rows[2][5] = `${FROM} ~ 3일`; }, () => todo(L.not_plain)],
    ['읽기 500', () => { hook.read = () => reply(500); }, () => todo(L.read_failed)],
    ['시트 번호 설정 없음', () => { vi.stubEnv('GOOGLE_SHEETS_SPREADSHEET_ID', ''); }, () => todo(L.read_failed)],
  ])('%s', async (_l, arrange, text) => {
    seed(true);
    arrange();
    expect((await change()).status).toBe(200);
    expect(sheetPart()).toBe(text());
  });

  it('줄을 찾은 직후 시트를 정렬해도 다른 손님 줄은 바뀌지 않는다', async () => {
    seed(true);
    const [head, other, mine] = structuredClone(rows);
    hook.read = () => { const seen = reply(200, { values: rows.map((r) => r.slice(5)) }); rows = [rows[0], rows[2], rows[1]]; return seen; };
    await change();
    expect(rows).toEqual([head, mine, other]);
    expect(sheetPart()).toBe(todo(L.fix, FROM));
  });

  it('연달아 두 번 바꾸면 늦어진 첫 알림도 마지막 날짜를 적는다', async () => {
    seed(true);
    const LAST = kstDatePlusDays(Date.now(), 50);
    let release = () => {};
    const slow = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    hook.read = () => { reads += 1; return reads === 1 ? slow.then(() => null) : null; };
    const first = change();
    await vi.waitFor(() => expect(reads).toBe(1));
    expect((await change(ID, LAST, 'c7e3f8a2-1c4d-4e5f-9a6b-1234567890ab')).status).toBe(200);
    release();
    expect((await first).status).toBe(200);
    expect(sheetPart(0)).toBe(`${MANUAL}\n${L.fix}\n${LABEL}: ${FROM} → ${LAST}`);
    expect(sheetPart(1)).toBe(`${MANUAL}\n${L.changed_again}\n${L.fix}\n${LABEL}: ${FROM} → ${LAST}`);
  });

  it('첫 알림이 늦은 사이 원래 날짜로 되돌렸으면 고치라고 하지 않는다', async () => {
    seed(true);
    hook.read = async () => { await db.collection('bookings').doc(ID).update({ tourDate: FROM }); return null; };
    await change();
    expect(sheetPart()).toBe(`${L.changed_again}\n${L.same}\n${LABEL}: ${FROM}`);
  });

  it('바꿨다가 되돌리면: 앞 알림을 이미 따랐으면 예약 화면을 보고 맞추라고 하고 지금 맞는 날짜를 적는다(디스코드에도)', async () => {
    seed(true);
    await change();
    const first = sheetPart(0);
    await change(ID, FROM, 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ac');
    expect(first).toBe(todo(L.fix, FROM));
    for (const key of ['same', 'fix', 'not_plain', 'not_found', 'duplicate', 'read_failed'] as const) expect(L[key]).toContain('예약 화면을 새로 열어'); // 늦게 도착한 알림을 따라도 지금 날짜로 끝난다
    expect(sheetPart(1)).toBe(`${L.same}\n${LABEL}: ${FROM}`);
    expect(discordSafeText(alerts[1])).toContain(`${L.same}\n${LABEL}: ${FROM}`);
  });

  it('지금 예약 날짜를 읽지 못하면 날짜를 적지 않고 예약 화면을 보라고 한다', async () => {
    const { sheetDateNotice } = await import('../../api/_shared/sheet-date-sync.js');
    const ref = { get: async () => { throw new Error('down'); } };
    expect(await sheetDateNotice({ ref, bookingID: ID, booking: booking(), orderID: ID, newDate: TO })).toBe(`${MANUAL}\n${L.booking_unread}`);
  });

  it('알림에 적힌 예약번호와 시트의 번호가 다르면 시트에서 찾을 번호를 적는다', async () => {
    seed(true, { bookingRef: 'CT-MADEUP-3' });
    await change();
    expect(sheetPart()).toBe(`${todo(L.fix, FROM)}\n시트에서 찾을 번호(PayPal거래ID 칸): ${ID}`);
  });

  it('시트 읽기가 멈추면 끊고 손님은 성공, 알림은 나간다', async () => {
    seed(true);
    const real = AbortSignal.timeout.bind(AbortSignal);
    const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => real(30));
    hook.read = () => 'hang';
    expect((await change()).status).toBe(200);
    expect(limit).toHaveBeenCalledWith(4500);
    expect(sheetPart()).toBe(todo(L.read_failed));
  });

  it('시험 예약은 시트를 부르지 않는다', async () => {
    seed(true, {}, 'TEST-FAKE-1');
    expect((await change('TEST-FAKE-1')).status).toBe(200);
    expect(sheetPart()).toBe(MANUAL);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('프리뷰 배포는 시트에 닿지 않는다', async () => {
    const { sheetDateNotice } = await import('../../api/_shared/sheet-date-sync.js');
    vi.stubEnv('VERCEL_ENV', 'preview');
    seed(true, { tourDate: TO });
    expect(await sheetDateNotice({ ref: db.collection('bookings').doc(ID), bookingID: ID, booking: booking(), orderID: ID, newDate: TO })).toBe(todo(L.read_failed));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('예약 변경이 거절되면(저장 안 됨) 시트도 알림도 없다', async () => {
    seed(true, { status: 'CANCELED' });
    expect((await change()).status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(alerts).toEqual([]);
  });

  it('디스코드에도 시트 줄과 적을 날짜가 남는다', () => {
    expect(discordSafeText(`🟡 [예약 날짜 변경]\n${ID}\n날짜: ${FROM} → ${TO}\n${todo(L.fix, FROM)}`)).toContain(`${L.fix}\n${LABEL}: ${FROM} → ${TO}`);
    for (const text of Object.values(L)) expect(discordSafeText(`🟡 [예약 날짜 변경]\n${ID}\n${text}`)).toContain(text);
  });
});
