/* eslint-disable @typescript-eslint/no-explicit-any -- 처리기·Firestore 모킹 스캐폴딩. */
/**
 * "내 예약 보기" 링크 (2026-12-29) — PDF 바우처 대신 메일에 싣는 보기 전용 주소.
 * 잠그는 것: 보기 토큰으로 취소·변경 길이 안 열리고 그 반대도 안 열림 · 답에 연락처·금액·결제 번호가 없음 ·
 *   닫히는 때 = 지금 예약의 마지막 날 + 7일(날짜 변경·여러 날 포함) · 취소·확인 중이면 이름과 장소를 뺌 ·
 *   스위치가 꺼졌거나 링크를 못 만들면 PDF 를 전과 같이 · 켜면 PDF 를 만들지 않음.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const s = vi.hoisted(() => ({
  db: null as any, auth: { ok: true, email: 'member@example.invalid', uid: 'uid-m', emailVerified: true } as any,
  pdf: vi.fn<(b: any) => Promise<any>>(async () => Buffer.from('%PDF-fake')),
  sent: vi.fn<(m: any) => Promise<any>>(async () => ({ messageId: 'm' })),
}));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => s.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => s.auth }));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: (b: any) => s.pdf(b) }));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: (m: any) => s.sent(m) }) } }));
vi.mock('../../api/_shared/gmail-quota.js', () => ({
  checkGmailQuota: async () => ({ ok: true }), incrementGmailSentCount: async () => undefined, GMAIL_QUOTA_EXCEEDED: 'GMAIL_QUOTA_EXCEEDED',
}));

const { default: view } = await import('../../api/booking-view.js');
const { default: manage } = await import('../../api/booking-manage.js');
const { default: cancel } = await import('../../api/cancelBooking.js');
const { default: modify } = await import('../../api/modifyBooking.js');
const { default: myBookings } = await import('../../api/my-bookings.js');
const { createBookingManageToken, verifyBookingManageToken } = await import('../../api/_shared/booking-manage-token.js');
const { viewTokenFor, verifyBookingViewToken, viewClosesAtMs, bookingViewUrl, createBookingViewToken } = await import('../../api/_shared/booking-view-link.js');
const { buildDefaultConfirmationEmail } = await import('../../api/_send-email.js');
const { buildBookingChangeEmail, sendBookingChangeEmail } = await import('../../api/_shared/booking-change-emails.js');
const { __resetRuntimeFlagsCache } = await import('../../api/_shared/runtime-flags.js');

const ID = 'ORD-V1';
const PATH = `bookings/${ID}`;
const FLAGS = 'admin_config/runtime_flags';
const NOW = Date.parse('2027-03-01T03:00:00Z');
const booking = (over: Record<string, any> = {}) => ({
  status: 'CONFIRMED', paymentVerified: true, captureID: 'CAP-SECRET', orderID: ID, paypalOrderID: 'PP-SECRET', bookingRef: 'CT-20270301-001',
  productType: 'tour_gyeongbok', tourDate: '2027-03-10', tourTime: '09:30', paxCount: 3, pickupLocation: 'Sample Hotel Myeongdong', dropoffLocation: '',
  vehicleType: 'staria', memo: 'SECRET-MEMO wheelchair', amountUSD: '321.00', amountKRW: 456789, currency: 'USD', paypalEnvironment: 'live',
  userEmail: '', uid: null, payerEmail: 'payer-secret@example.invalid', payerName: 'Payer Person', payerPhone: '+82-10-9999-8888',
  bookerName: 'GUEST SAMPLE', bookerEmail: 'booker-secret@example.invalid', language: 'en', ...over,
});

async function call(handler: any, body: any, method = 'POST') {
  const out = { status: 0, headers: {} as Record<string, string>, body: '' };
  const res = {
    writeHead(c: number, h: any) { out.status = c; out.headers = h || {}; return res; }, end(b?: string) { out.body = b || ''; return res; },
    setHeader() {}, status(c: number) { out.status = c; return res; }, json(b: any) { out.body = JSON.stringify(b); return res; },
  };
  await handler({ method, url: '/x', headers: { host: 'unit.test' }, body } as any, res as any);
  return { ...out, json: out.body ? JSON.parse(out.body) : null };
}
const open = (doc: any = booking(), at = NOW) => call(view, { viewToken: createBookingViewToken({ orderID: ID, paypalEnvironment: doc.paypalEnvironment, deployment: 'production', nowMs: at }) });

const ENV = ['VERCEL_ENV', 'PAYPAL_ENV', 'BOOKING_MANAGE_SIGNING_SECRET', 'GMAIL_USER', 'GMAIL_APP_PASSWORD'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  process.env.VERCEL_ENV = 'production';
  delete process.env.PAYPAL_ENV;
  process.env.BOOKING_MANAGE_SIGNING_SECRET = 'v'.repeat(48);
  process.env.GMAIL_USER = 'bot@example.invalid';
  process.env.GMAIL_APP_PASSWORD = 'pw';
  s.pdf.mockClear(); s.sent.mockClear();
  s.db = createFakeFirestore({ [PATH]: booking(), [FLAGS]: { booking_link_enabled: true } });
  __resetRuntimeFlagsCache();
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});

describe('보기 토큰과 관리 토큰은 서로 통하지 않는다', () => {
  it('보기 토큰 → 관리 조회·취소·변경 모두 거절, 예약은 그대로', async () => {
    const t = viewTokenFor(booking(), ID);
    expect(verifyBookingManageToken(t).ok).toBe(false);
    const before = JSON.stringify(s.db.__get(PATH));
    expect((await call(manage, { manageToken: t })).status).toBe(401);
    s.auth = { ok: false };
    for (const [h, b] of [[cancel, { bookingID: ID, manageToken: t, reason: 'x' }], [modify, { bookingID: ID, manageToken: t, newTourDate: '2027-03-20', changes: { tourDate: '2027-03-20' }, requestId: 'req-1234567890' }]] as const) {
      const r = await call(h, b);
      expect(r.status).toBe(401);
    }
    s.auth = { ok: true, email: 'member@example.invalid', uid: 'uid-m', emailVerified: true };
    expect(JSON.stringify(s.db.__get(PATH))).toBe(before);
  });

  it('관리 토큰 → 보기 화면 401', async () => {
    const { token } = createBookingManageToken({ orderID: ID, version: 0, paypalEnvironment: 'live', deployment: 'production', tourDate: '2027-03-10' });
    expect((await call(view, { viewToken: token })).status).toBe(401);
  });
});

describe('POST /api/booking-view', () => {
  it('확정 예약: 정해진 칸만, 연락처·금액·결제 번호·메모·항공편은 없다', async () => {
    s.db = createFakeFirestore({ [PATH]: booking({ airport: { flightNumber: 'KE-SECRET', terminal: 'T1' } }) });
    const r = await open();
    expect(r.status).toBe(200);
    expect(r.headers).toMatchObject({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    expect(Object.keys(r.json.data).sort()).toEqual(['bookingRef', 'closesOn', 'guestName', 'meetingPoint', 'paxCount', 'state', 'time', 'tourDate', 'vehicle', 'words']);
    expect(r.json.data).toMatchObject({ state: 'confirmed', bookingRef: 'CT-20270301-001', tourDate: '2027-03-10', closesOn: '2027-03-17', time: '09:30', guestName: 'GUEST SAMPLE', paxCount: 3 });
    for (const l of ['ko', 'en', 'ja', 'zh']) expect(Object.keys(r.json.data.words[l]).sort()).toEqual(['dropoff', 'extra', 'notes', 'pickup', 'service']);
    expect(r.body).not.toMatch(/SECRET|secret|9999-8888|321|456789|Payer Person/);
  });

  it('예약 번호가 없으면 PayPal 주문 번호를 대신 보이지 않는다', async () => {
    s.db = createFakeFirestore({ [PATH]: booking({ bookingRef: '' }) });
    const r = await open();
    expect(r.json.data.bookingRef).toBe('');
    expect(r.body).not.toContain(ID);
  });

  it.each([
    ['CANCELED', { status: 'CANCELED' }, 'canceled'],
    ['REFUNDED', { status: 'REFUNDED' }, 'canceled'],
    ['취소 처리 중', { status: 'CANCELLATION_PENDING' }, 'checking'],
    ['자리 확인 중', { seatUnconfirmed: true }, 'checking'],
    ['확인이 남음', { checksPending: true }, 'checking'],
  ])('%s → 이름과 장소가 없다', async (_n, over, state) => {
    s.db = createFakeFirestore({ [PATH]: booking(over) });
    const r = await open();
    expect(r.json.data.state).toBe(state);
    expect(r.body).not.toMatch(/GUEST SAMPLE|Myeongdong|09:30/);
  });

  it('나이트투어 = 집합 시각과 장소, 공연 뒤 귀가 차 = 시각을 약속하지 않음, 여러 날 = 마지막 날도', async () => {
    const van = { concertId: 'x', showDate: '2027-03-10', showTime: '19:00', artist: 'A', title: 'T', venue: 'Arena', venueKo: '공연장', venueKey: 'x' };
    s.db = createFakeFirestore({ [PATH]: booking({ productType: 'tour_seoul_night', tourTime: '', pickupLocation: '' }) });
    expect((await open()).json.data).toMatchObject({ time: '18:00', meetingPoint: true });
    s.db = createFakeFirestore({ [PATH]: booking({ productType: 'concert_van_return', tourTime: '19:00', pickupTime: '', pickupLocation: 'Arena', dropoffLocation: 'Hotel', concertVan: van }) });
    const back = (await open()).json.data;
    expect(back.time).toBe('');
    expect(JSON.stringify(back.words.en.extra)).toContain('19:00');
    s.db = createFakeFirestore({ [PATH]: booking({ productType: 'charter_multiday', tourEndDate: '2027-03-12' }) });
    expect((await open()).json.data).toMatchObject({ tourDate: '2027-03-10', tourEndDate: '2027-03-12', closesOn: '2027-03-19' });
  });

  it('날짜를 바꾸면 전에 보낸 링크가 새 날짜를 보여 주고 새 날짜 + 7일에 닫힌다', async () => {
    const t = viewTokenFor(booking(), ID);
    s.db = createFakeFirestore({ [PATH]: booking({ tourDate: '2027-04-20' }) });
    vi.setSystemTime(Date.parse('2027-04-01T00:00:00Z'));
    const r = await call(view, { viewToken: t });
    expect(r.json.data).toMatchObject({ tourDate: '2027-04-20', closesOn: '2027-04-27' });
  });

  it('여행 끝 + 7일의 한국 자정이 지나면 410', async () => {
    const t = viewTokenFor(booking(), ID);
    vi.setSystemTime(Date.parse('2027-03-17T14:58:00Z'));
    expect((await call(view, { viewToken: t })).status).toBe(200);
    vi.setSystemTime(Date.parse('2027-03-17T15:01:00Z'));
    const r = await call(view, { viewToken: t });
    expect(r.status).toBe(410);
    expect(r.body).not.toMatch(/GUEST|CT-2027/);
  });

  it('틀린 토큰·없는 예약·다른 결제 환경·차 없는 상품은 모두 같은 401, 서명 전에는 예약을 읽지 않는다', async () => {
    const good = viewTokenFor(booking(), ID);
    const bodies = new Set<string>();
    for (const [doc, body] of [
      [booking(), {}], [booking(), { viewToken: 'abc' }], [booking(), { viewToken: `${good}x` }],
      [null, { viewToken: good }], [booking({ paypalEnvironment: 'sandbox' }), { viewToken: good }], [booking({ productType: 'ai_planner_7days' }), { viewToken: good }],
    ] as const) {
      s.db = createFakeFirestore(doc ? { [PATH]: doc } : {});
      const r = await call(view, body);
      expect(r.status).toBe(401);
      bodies.add(r.body);
    }
    expect(bodies.size).toBe(1);
    s.db = null;
    expect((await call(view, { viewToken: 'x' })).status).toBe(401);
    expect((await call(view, {}, 'GET')).status).toBe(405);
  });
});

describe('닫히는 때와 링크를 만들 수 있는 예약', () => {
  const day = (ms: number | null) => (ms === null ? null : new Date(ms + 9 * 3600_000 - 1).toISOString().slice(0, 10));
  it.each([
    ['하루', {}, '2027-03-17'],
    ['여러 날, 마지막 날 있음', { productType: 'charter_multiday', tourEndDate: '2027-03-12' }, '2027-03-19'],
    ['여러 날, 마지막 날 모름 = 첫날 + 14일로 본다', { productType: 'charter_multiday' }, '2027-03-31'],
    ['여러 날, 마지막 날이 메모에만', { productType: 'charter_multiday', memo: 'Last day: 2027-03-12 | Stay: Seoul' }, '2027-03-19'],
    ['메모의 마지막 날은 바꾼 날짜만큼 같이 옮긴다', { productType: 'charter_multiday', tourDate: '2027-03-20', memo: 'Last day: 2027-03-12', modifications: [{ changes: { tourDate: { from: '2027-03-10', to: '2027-03-15' } } }, { changes: { tourDate: { from: '2027-03-15', to: '2027-03-20' } } }] }, '2027-03-29'],
    ['메모의 마지막 날이 말이 안 되면 모르는 것', { productType: 'charter_multiday', memo: 'Last day: 2027-09-12' }, '2027-03-31'],
    ['날짜 모름', { tourDate: '' }, null],
  ])('%s', (_n, over, last) => { expect(day(viewClosesAtMs(booking(over)))).toBe(last); });

  it('날짜 없음·이미 닫힘·AI 플랜·다른 환경·비밀 없음 = 토큰 없음', () => {
    for (const over of [{ tourDate: '' }, { tourDate: '2027-02-01' }, { productType: 'ai_planner_7days' }, { paypalEnvironment: 'sandbox' }]) expect(viewTokenFor(booking(over), ID)).toBe('');
    delete process.env.BOOKING_MANAGE_SIGNING_SECRET;
    expect(viewTokenFor(booking(), ID)).toBe('');
  });

  it('스위치: 켜짐 → 주소, 꺼짐·못 읽음 → null', async () => {
    const url = await bookingViewUrl(s.db, booking(), ID);
    expect(url).toMatch(/^https:\/\/cocotripkr\.com\/booking\/view#t=/);
    expect(verifyBookingViewToken(String(url).split('#t=')[1]).ok).toBe(true);
    expect(await bookingViewUrl(createFakeFirestore({ [FLAGS]: { booking_link_enabled: false } }), booking(), ID)).toBeNull();
    expect(await bookingViewUrl(createFakeFirestore({}), booking(), ID)).toBeNull();
    expect(await bookingViewUrl({ collection() { throw new Error('down'); } }, booking(), ID)).toBeNull();
    expect(await bookingViewUrl(null, booking(), ID)).toBeNull();
  });
});

describe('메일', () => {
  const URL = 'https://cocotripkr.com/booking/view#t=abc.def';
  it.each([['en', 'View my booking'], ['ko', '내 예약 보기'], ['ja', '予約を見る'], ['zh', '查看我的预订']])('확인 메일 %s: 링크가 있으면 버튼, PDF 이야기 없음, 날짜·시각·장소는 본문에 그대로', (lang, cta) => {
    const m = buildDefaultConfirmationEmail({ ...booking(), customerName: 'GUEST SAMPLE' }, null, null, lang, false, URL);
    expect(m.html).toContain(`href="${URL}"`);
    for (const body of [m.html, m.text]) {
      expect(body).toContain(cta);
      expect(body).toContain('09:30');
      expect(body).toContain('Myeongdong');
      expect(body).not.toMatch(/PDF/);
    }
    expect(m.text).toContain(URL);
  });

  it('링크가 없으면 PDF 때와 글자 하나 다르지 않다', () => {
    const b = { ...booking(), customerName: 'GUEST SAMPLE' };
    const off = buildDefaultConfirmationEmail(b, null, null, 'en', true, null);
    expect(off).toEqual(buildDefaultConfirmationEmail(b, null, null, 'en', true));
    expect(off.html).toContain('Your PDF voucher is attached');
    expect(off.html).not.toContain('/booking/view');
  });

  it('날짜 변경 메일: 링크가 있으면 PDF 를 만들지도 붙이지도 않고, 없으면 붙인다', async () => {
    const args = { booking: booking(), bookingID: ID, label: 'Tour', oldDate: '2027-03-10', newDate: '2027-03-20', manageUrl: 'https://cocotripkr.com/booking/manage#t=m.m', language: 'en' };
    await sendBookingChangeEmail({ ...args, viewUrl: URL });
    expect(s.pdf).not.toHaveBeenCalled();
    expect(s.sent.mock.calls[0][0].attachments || []).toEqual([]);
    expect(s.sent.mock.calls[0][0].html).toContain(URL);
    await sendBookingChangeEmail(args);
    expect(s.pdf).toHaveBeenCalledTimes(1);
    expect(s.sent.mock.calls[1][0].attachments).toHaveLength(1);
    expect(s.sent.mock.calls[1][0].html).not.toContain('/booking/view');
  });

  it.each(['en', 'ko', 'ja', 'zh'])('날짜 변경 메일 %s: 링크가 있으면 바우처 말이 없다', (language) => {
    const m = buildBookingChangeEmail({ language, bookingRef: 'R', label: 'L', oldDate: '2027-03-10', newDate: '2027-03-20', viewUrl: URL });
    expect(m.html + m.text).not.toMatch(/voucher|바우처|バウチャー|凭证/i);
    expect(m.text).toContain(URL);
  });
});

describe('GET /api/my-bookings', () => {
  const list = async (flag: boolean) => {
    s.db = createFakeFirestore({ [PATH]: booking({ userEmail: 'member@example.invalid', uid: 'uid-m' }), [FLAGS]: { booking_link_enabled: flag } });
    __resetRuntimeFlagsCache();
    return call(myBookings, undefined, 'GET');
  };
  it('끈 뒤 스위치를 못 읽으면 꺼짐으로 본다(앞서 읽은 켜짐을 다시 쓰지 않는다)', async () => {
    await list(true);
    const real = s.db.collection.bind(s.db);
    s.db.collection = (name: string) => { if (name === 'admin_config') throw new Error('down'); return real(name); };
    const r = await call(myBookings, undefined, 'GET');
    expect('viewToken' in r.json.data.bookings[0]).toBe(false);
  });
  it('켜짐 = 보기 토큰, 꺼짐 = 칸 자체가 없음', async () => {
    const on = await list(true);
    if (on.status !== 200) throw new Error(on.body);
    expect(verifyBookingViewToken(on.json.data.bookings[0].viewToken)).toMatchObject({ ok: true, payload: { oid: ID } });
    const off = await list(false);
    expect('viewToken' in off.json.data.bookings[0]).toBe(false);
  });
});
