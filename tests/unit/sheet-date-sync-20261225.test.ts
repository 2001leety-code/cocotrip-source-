/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 시트·Firestore. 모두 지어낸 자료다. */
/**
 * 손님이 날짜를 바꾸면 구글 시트의 같은 줄 투어날짜(F열)도 고친다 — 스위치 sheet_date_sync_enabled (2026-12-25).
 * 가짜 시트가 Google 의 읽기(F:R)·쓰기(F{줄}) 주소를 그대로 받아, 어느 칸이 바뀌었는지까지 본다.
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
const { SHEET_DATE_LINES: L, SHEET_MANUAL_LINE: MANUAL } = await import('../../api/_shared/sheet-date-lines.js');

const ID = '5AB12345CD678901E';
const FROM = kstDatePlusDays(Date.now(), 30);
const TO = kstDatePlusDays(Date.now(), 40);
const serial = (ymd: string) => (Date.parse(ymd) - Date.UTC(1899, 11, 30)) / 86_400_000;
const HEAD = ['예약일시', '고객명', '이메일', '전화번호', '상품', '투어날짜', '출발지', '도착지', '인원', '차량', '결제금액(USD)', '원화환산', '쿠폰', 'PayPal거래ID', '상태', '드라이버', '바우처발송', '메모'];
const line = (key: string, date: unknown, memo = '') => ['2026. 12. 1. 오전 9:00:00', 'Fake Guest', 'g@example.com', '010', 'charter', date, 'A', 'B', 2, 'staria', 100, 140000, '없음', key, '확정', '', '발송', memo];

let rows: unknown[][];
let hook: { read?: (n: number) => any; write?: () => any };
let calls: { method: string; range: string; option: string | null; body?: any }[];
const reply = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const hang = (signal?: AbortSignal) => new Promise((_, reject) => { signal?.addEventListener('abort', () => reject(signal.reason)); });
/** 시트가 하는 일: USER_ENTERED 로 온 YYYY-MM-DD 는 날짜 숫자가 된다. */
const apply = (range: string, body: any) => { const m = /^시트1!F(\d+)$/.exec(range)!; rows[Number(m[1]) - 1][5] = serial(body.values[0][0]); };

const fetchMock = vi.fn(async (url: string, init: any = {}) => {
  if (url === 'https://oauth2.googleapis.com/token') return reply(200, { access_token: 'fake' });
  const u = new URL(url);
  const range = decodeURIComponent(u.pathname.split('/values/')[1]);
  const method = init.method || 'GET';
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, range, option: u.searchParams.get('valueInputOption'), body });
  if (method === 'GET') {
    const special = hook.read?.(calls.filter((c) => c.method === 'GET').length);
    if (special) return special === 'hang' ? hang(init.signal) : special;
    expect(range).toBe('시트1!F:R');
    return reply(200, { values: rows.map((r) => r.slice(5)) });
  }
  const special = hook.write?.();
  if (special) return special === 'hang' ? hang(init.signal) : special;
  apply(range, body);
  return reply(200);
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
async function change(id = ID) {
  const out: any = {};
  const res = { writeHead: (c: number) => { out.status = c; }, end: (b: string) => { out.json = JSON.parse(b); } };
  await handler({ method: 'POST', url: '/api/modifyBooking', headers: { host: 'unit.test', authorization: 'Bearer t' },
    body: { bookingID: id, changes: { tourDate: TO }, requestId: 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ab' } } as any, res as any);
  return out;
}
const sheetPart = () => alerts[0].split('\n').slice(5).join('\n');
const writes = () => calls.filter((c) => c.method !== 'GET');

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
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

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
  it.each([['날짜 숫자', () => serial(FROM)], ['글자', () => FROM]])('한 줄이고 옛 날짜가 맞으면(%s) 그 줄의 F칸만 고친다', async (_l, cell) => {
    seed(true);
    rows[2][5] = cell();
    const before = structuredClone(rows);
    expect((await change()).status).toBe(200);
    expect(writes()).toEqual([{ method: 'PUT', range: '시트1!F3', option: 'USER_ENTERED', body: { values: [[TO]] } }]);
    before[2][5] = serial(TO);
    expect(rows).toEqual(before);
    expect(sheetPart()).toBe(L.updated);
    expect(db.__get(`bookings/${ID}`).tourDate).toBe(TO);
  });

  it.each([['Last day', () => `Charter | Last day: ${TO}`], ['옛 날짜', () => `Date: ${FROM}`]])('메모 칸에 날짜가 있으면(%s) 그 칸은 직접 고쳐 달라고 한다', async (_l, memo) => {
    seed(true);
    rows[2][17] = memo();
    await change();
    expect(sheetPart()).toBe(`${L.updated}\n${L.memo}`);
    expect(rows[2][17]).toBe(memo());
  });

  it.each<[string, () => void, string]>([
    ['없는 번호', () => { rows.pop(); }, L.not_found],
    ['번호의 일부만 같음', () => { rows[2][13] = `${ID}__1`; }, L.not_found],
    ['같은 번호 두 줄', () => { rows.push(line(ID, serial(FROM))); }, L.duplicate],
    ['시트 날짜가 다름', () => { rows[2][5] = serial(kstDatePlusDays(Date.now(), 31)); }, L.date_differs],
    ['이미 새 날짜', () => { rows[2][5] = serial(TO); }, L.date_differs],
    ['날짜 칸이 빔', () => { rows[2][5] = ''; }, L.date_differs],
    ['날짜 뒤에 덧붙인 글', () => { rows[2][5] = `${FROM} ~ 3일`; }, L.date_differs],
    ['읽기 500', () => { hook.read = () => reply(500); }, L.read_failed],
    ['시트 번호 설정 없음', () => { vi.stubEnv('GOOGLE_SHEETS_SPREADSHEET_ID', ''); }, L.read_failed],
  ])('%s → 아무것도 안 바꾸고 직접 고쳐 달라고 한다', async (_l, arrange, reason) => {
    seed(true);
    arrange();
    const before = structuredClone(rows);
    expect((await change()).status).toBe(200);
    expect(writes()).toEqual([]);
    expect(rows).toEqual(before);
    expect(sheetPart()).toBe(`${MANUAL}\n${reason}`);
  });

  it('구글이 쓰기를 거절(403) → 쓰지 못했다고 하고 다시 쓰지 않는다', async () => {
    seed(true);
    hook.write = () => reply(403);
    await change();
    expect(writes()).toHaveLength(1);
    expect(sheetPart()).toBe(`${MANUAL}\n${L.write_failed}`);
  });

  it('쓰기가 500 인데 읽어 보니 바뀌어 있으면 고친 것, 안 바뀌어 있으면 모름. 어느 쪽도 다시 쓰지 않는다', async () => {
    seed(true);
    hook.write = () => { rows[2][5] = serial(TO); return reply(500); };
    await change();
    expect(sheetPart()).toBe(L.updated);
    expect(writes()).toHaveLength(1);

    alerts.length = 0; calls = []; rows[2][5] = serial(FROM);
    seed(true);
    hook.write = () => reply(500);
    await change();
    expect(sheetPart()).toBe(L.unknown);
    expect(writes()).toHaveLength(1);
  });

  it('쓴 뒤 다시 읽지 못하면 고쳤다고 말하지 않는다', async () => {
    seed(true);
    hook.read = (n) => (n === 2 ? reply(500) : null);
    await change();
    expect(sheetPart()).toBe(L.unknown);
  });

  it.each([['읽기', 'read', `${MANUAL}\n${L.read_failed}`, 0], ['쓰기', 'write', L.unknown, 1]] as const)('%s가 멈추면 6초에 끊고 손님은 성공, 알림은 나간다', async (_l, where, text, wrote) => {
    seed(true);
    const real = AbortSignal.timeout.bind(AbortSignal);
    const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => real(30));
    hook[where] = () => 'hang';
    expect((await change()).status).toBe(200);
    expect(limit).toHaveBeenCalledWith(6000);
    expect(sheetPart()).toBe(text);
    expect(writes()).toHaveLength(wrote);
  });

  it('시험 예약은 시트를 부르지 않는다', async () => {
    seed(true, {}, 'TEST-FAKE-1');
    expect((await change('TEST-FAKE-1')).status).toBe(200);
    expect(sheetPart()).toBe(MANUAL);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('프리뷰 배포는 시트에 닿지 않는다', async () => {
    const { syncSheetDate } = await import('../../api/_shared/sheet-date-sync.js');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(await syncSheetDate({ bookingID: ID, booking: booking(), orderID: ID, newDate: TO })).toBe(`${MANUAL}\n${L.read_failed}`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('예약 변경이 거절되면(저장 안 됨) 시트도 알림도 없다', async () => {
    seed(true, { status: 'CANCELED' });
    expect((await change()).status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(alerts).toEqual([]);
  });

  it('디스코드에도 시트 줄이 남는다', () => {
    for (const text of Object.values(L)) expect(discordSafeText(`🟡 [예약 날짜 변경]\n${ID}\n${text}`)).toContain(text);
  });
});
