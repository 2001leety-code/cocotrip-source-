import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  OWNER_VIEW_FIELDS, alertView, bookingView, chatView, guestTopics, inboxView, koDates, loadOwnerView, moodView, ownerAlertNote, quoteReadyView, quoteView, safeOwnerView, ticketView,
} from '../../api/_shared/owner-alert-view.js';
import { PAYMENT_ALERT_NAMES, paymentAlertText } from '../../api/_shared/payment-alert-text.js';
import { openOwnerRef, openOwnerText, ownerRefSecret, sealOwnerRef } from '../../api/_shared/owner-alert-ref.js';
import { ownerAlertRetentionSweepTask } from '../../api/_crons/owner-alert-retention-sweep.js';
import { recordOwnerAlert } from '../../api/_shared/owner-alerts.js';
import { ownerPayload } from '../../api/_shared/owner-notification-policy.js';
import { newOwnerEvent, recentOwnerAlerts } from '../../api/_shared/owner-notification-delivery.js';
import { createAdminOwnerAlertsHandler } from '../../api/admin-owner-alerts.js';

const NOW = Date.parse('2026-12-25T13:00:00Z');
const KEY = 'a'.repeat(64);
const HOTEL = 'Lotte Hotel Seoul, 30 Eulji-ro, Jung-gu, Seoul';
const booking = { productType: 'airport_icn', tourDate: '2026-12-30', pickupLocation: 'ICN', dropoffLocation: HOTEL, paxCount: 4, amountUSD: '89.00', bookingRef: 'CT-20261225-AB12',
  customerName: 'Fake Guest', payerEmail: 'fake@example.invalid', customerPhone: '+82 10-0000-0000', memo: 'Notes: Fake Guest wants help' };
const SECRETS = /Fake|example\.invalid|0000|Lotte|30 Eulji|help/;
const SECRET = 'test-only-secret-0123456789abcdef0123';
const any = (value: unknown) => value as any;

describe('알림에 무슨 일인지 보인다', () => {
  it('예약: 상품, 날짜, 어디서 어디까지, 인원, 금액', () => {
    expect(bookingView('X', booking, NOW)).toEqual({ title: '새 예약 · 공항 픽업/이동',
      body: '12월 30일(수) · 인천국제공항 → 서울 을지로 · 4명\n$89.00', path: '/admin/all-bookings?focus=CT-20261225-AB12' });
    expect(bookingView('X', { ...booking, status: 'AWAITING_VERIFICATION' }, NOW, true)?.title).toBe('새 예약, 입금 확인 필요 · 공항 픽업/이동');
    expect(moodView('m1', { date: '2026-12-28', startTime: '09:30', breakdown: { origin: '서울 강남구 테헤란로 1', destination: '인천국제공항' } }, NOW))
      .toMatchObject({ title: '새 예약 · MOOD', body: '12월 28일(월) 09:30 · 서울 강남 → 인천국제공항' });
  });

  it('모르는 칸은 빼고 지어내지 않는다', () => {
    expect(bookingView('X', {}, NOW)).toMatchObject({ title: '새 예약', body: '눌러서 예약을 확인해 주세요.' });
    expect(bookingView('X', { ...booking, dropoffLocation: '어딘가 모르는 집', paxCount: '?' }, NOW)?.body).toBe('12월 30일(수) · 인천국제공항에서\n$89.00');
    expect(bookingView('X', { productType: '홍길동님 투어' }, NOW)?.title).toBe('새 예약');
    expect(quoteView('INQ-1', { vehicle: 'x', details: '' }, NOW)).toMatchObject({ title: '견적 문의', body: '견적을 보내 주세요.' });
  });

  it('견적 문의·손님 문의·메일·채팅', () => {
    expect(quoteView('INQ-20261225-1234', { vehicle: 'bus', eventDate: '2027-01-05', pax: 25, region: 'Gangneung', details: 'How much? We have big luggage. fake@example.invalid' }, NOW))
      .toEqual({ title: '견적 문의 · 대형버스', body: '2027년 1월 5일(화) · 강릉까지 · 25명\n물은 것: 요금·견적, 짐\n견적을 보내 주세요.', path: '/admin/claims?focus=INQ-20261225-1234' });
    expect(ticketView('t', { priority: 'high', issue: '기사님이 늦어서 환불을 원함' })).toEqual({ title: '급한 손님 문의 · 취소·환불', body: '함께 적힌 것: 기사님\n확인하고 답해 주세요.', path: '/admin/ops?tab=review' });
    const mail = inboxView(KEY, { channel: 'email', subject: 'Airport pickup', text: `Hi, Dec 30, 4 people, Incheon airport to ${HOTEL}. Baby car seat please. Fake Guest +82 10-0000-0000` });
    expect(mail).toEqual({ title: '메일 문의 · 공항 픽업', body: '글에 적힌 것: 서울 을지로, 4명\n함께 물은 것: 카시트\n읽고 답장해 주세요.', path: `/admin/ai-center?inbox=${KEY}` });
    expect(chatView('s-1', '팁은 어떻게 하나요')).toEqual({ title: '사이트 채팅', body: '한국어로 온 글이에요. 무엇을 원하시는지는 알림에서 고르지 못했어요. 대화를 확인해 주세요.', path: '/admin/ai-center?chat=s-1' });
  });

  it('왓츠앱은 우리 이름표만: 글·날짜·지역·인원·번호는 넣지 않는다 (처리방침 제1조의 약속)', () => {
    const text = 'We land at Incheon airport on Dec 30, 4 people to Myeongdong. Do you have a car seat? +82 10-0000-0000';
    expect(inboxView(KEY, { channel: 'whatsapp', kind: 'text', text, sender: '821000000000' }))
      .toEqual({ title: '왓츠앱 문의 · 공항 픽업', body: '함께 물은 것: 카시트\n읽고 답장해 주세요.', path: `/admin/ai-center?inbox=${KEY}` });
    expect(inboxView(KEY, { channel: 'whatsapp', kind: 'text', text: 'hello' })).toMatchObject({ title: '왓츠앱 문의', body: '무엇을 원하시는지는 알림에서 고르지 못했어요. 읽고 답장해 주세요.' });
    expect(inboxView(KEY, { channel: 'whatsapp', kind: 'image', text: '' })?.title).toBe('왓츠앱 문의 · 사진');
    const policy = readFileSync(new URL('../../src/pages/Privacy.tsx', import.meta.url), 'utf8');
    expect(policy).toContain('그 알림에는 글, 전화번호, 사용자 번호를 넣지 않습니다'); // 이 약속이 바뀌면 위의 규칙도 다시 정한다
    expect(OWNER_VIEW_FIELDS.external_inbox_messages).not.toContain('sender');
  });

  it('네 언어로 온 글에서 같은 이름표를 고르고, 인용한 앞 글은 보지 않는다', () => {
    for (const text of ['Can I cancel my booking?', '예약 취소하고 싶어요', '予約をキャンセルしたいです', '我想取消预订']) expect(guestTopics(text)).toEqual(['취소·환불', '예약 확인']);
    for (const text of ['Do you have a child seat?', '카시트 있나요', 'チャイルドシートはありますか', '有儿童座椅吗']) expect(guestTopics(text)).toContain('카시트');
    expect(guestTopics('Thank you!\n\nOn Mon, Dec 21, 2026 at 9:00 AM CocoTrip <x> wrote:\n> cancel and refund')).toEqual([]);
    expect(guestTopics(undefined)).toEqual([]);
    expect(guestTopics('I am in a wheelchair, I am Muslim and pregnant')).toEqual([]); // 민감한 일은 잠금 화면에 올리지 않는다
  });

  it('날짜는 분명한 것만 읽는다', () => {
    expect(koDates('2026-12-30 → 2027-01-02', NOW)).toBe('12월 30일(수) → 2027년 1월 2일(토)');
    expect(koDates('2026-02-31', NOW)).toBe('');
  });

  it('손님이 쓴 글의 날짜는 하나도 말하지 않는다 (생년월일일 수 있다)', () => {
    for (const text of [
      '아이 생년월일은 2024-03-01이에요. 2027-01-02 공항 픽업 때 카시트 되나요?', '1월 3일생 아이 카시트 있나요', 'Baby seat? She was born January 1, 2024', 'Emma, 3 March, needs a car seat',
      'DOB 5 Jan', '子供は1月3日です', '孩子2024年1月3日', 'Pickup on Jan 3, 2027 please',
    ]) {
      const said = [chatView('s', text), inboxView(KEY, { channel: 'email', subject: text, text }), inboxView(KEY, { channel: 'whatsapp', kind: 'text', text }), ticketView('t', { issue: text }), quoteView('Q', { eventDate: text.slice(0, 5), details: text }, NOW)];
      for (const view of said) expect(`${view!.title}\n${view!.body}`, text).not.toMatch(/\d+월|20\d\d|\d일/);
    }
  });
});

describe('급한 일', () => {
  const alert = (kind: string, text: string, found: unknown = booking) => alertView(kind, any(ownerAlertNote(text)), any(found), NOW);
  it('결제·환불 알림: 무슨 일인지가 제목, 어느 예약인지와 하실 일이 글', () => {
    const text = paymentAlertText('refundUnknown', any({ ref: booking.bookingRef, trip: booking, tech: ['X-1'] }));
    expect(alert('payment_issue', text)).toEqual({ title: '환불이 됐는지 아직 몰라요',
      body: '공항 픽업/이동 · 12월 30일(수) · 인천국제공항 → 서울 을지로 · 4명 · 금액 $89.00\n하실 일: PayPal 거래 내역에서 환불이 나갔는지 봐 주세요.', path: '/admin/all-bookings?focus=CT-20261225-AB12' });
    expect(alert('payment_issue', paymentAlertText('paymentMismatch', any({ ref: booking.bookingRef, trip: booking })))?.path).toBe('/admin/payment-reviews');
  });

  it('모든 결제 알림이 제 문장으로 나가고 앱 글자 칸을 넘지 않는다', () => {
    for (const name of PAYMENT_ALERT_NAMES) {
      const view = alert('payment_issue', paymentAlertText(name, any({ ref: booking.bookingRef, trip: booking })));
      expect(view, name).not.toBeNull();
      expect(view!.title.length).toBeLessThanOrEqual(60);
      expect(view!.body.length).toBeLessThanOrEqual(280);
      expect(JSON.stringify(view)).not.toMatch(SECRETS);
    }
  });

  it('취소·변경·기사님 미정', () => {
    expect(alert('cancellation', '🚫 MOOD 예약 취소\nFake Guest | 2026-12-28 09:30 | van\n환불 120,000원 → 잔액 1,000,000원\n취소자: fake@example.invalid', null))
      .toMatchObject({ title: '예약 취소 · MOOD', body: '12월 28일(월)\n금액 120,000원' });
    expect(alert('booking_change', '🟡 [예약 날짜 변경]\nCT-20261225-AB12\n고객: fake@example.invalid\n날짜: 2026-12-30 → 2027-01-02\n⚠️ 시트 수동 갱신 필요'))
      .toMatchObject({ title: '예약 변경 · 공항 픽업/이동', body: '날짜: 12월 30일(수) → 2027년 1월 2일(토)\n인천국제공항 → 서울 을지로 · 4명' });
    expect(alert('driver_unassigned', '⏰ 배차 만료\nCT-20261225-AB12 ← Fake Driver\n10분 무응답으로 자동 취소.'))
      .toEqual({ title: '기사님 미정 · 공항 픽업/이동', body: '12월 30일(수) · 인천국제공항 → 서울 을지로 · 4명\n기사님이 아직 없어요. 다시 배차해 주세요.', path: '/admin/calendar?date=2026-12-30' });
  });

  it('쪽지에는 손님 정보도, 우리 문장이 아닌 첫 줄도 들어가지 않는다', () => {
    expect(ownerAlertNote('손님 Fake Guest fake@example.invalid $100 BK-1')).toBeNull();
    expect(ownerAlertNote('<b>Fake Guest 님 예약</b>\n고객 사유: help me\n인원: 4')).toBeNull();
    const note = ownerAlertNote(paymentAlertText('refundUnknown', any({ ref: booking.bookingRef, trip: booking, facts: [['손님 메일', 'fake@example.invalid'], ['손님', 'Fake Guest']] })));
    expect(JSON.stringify(note)).not.toMatch(SECRETS);
    for (const bad of [undefined, null, 5, '']) expect(ownerAlertNote(any(bad))).toBeNull();
  });

  it('기록 한 줄에 쪽지가 함께 남고, 텔레그램 글 자체는 남지 않는다', async () => {
    const add = vi.fn(async () => ({}));
    const env = { OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production', OWNER_NOTIFICATION_CURSOR_SECRET: SECRET };
    const text = paymentAlertText('refundUnknown', any({ ref: booking.bookingRef, trip: booking, tech: ['CAPTURE-9'] }));
    expect(await recordOwnerAlert('payment_issue', any({ env, loadDb: async () => ({ collection: () => ({ add }) }), now: () => NOW, text }))).toBe(true);
    const row = any(add.mock.calls)[0][0];
    expect(JSON.stringify(row)).not.toContain('AB12'); // 예약번호는 잠근 값으로만
    expect(openOwnerRef(row.note.ref, SECRET)).toBe('CT-20261225-AB12');
    // 앱 목록에서 펼쳐 볼 전체 글도 잠근 값으로만. 할 일이 모두 있고, 맨 끝 줄의 결제 번호까지 있다.
    const whole = openOwnerText(row.note.detail, SECRET);
    for (const line of ['환불이 됐는지 아직 몰라요', '예약번호: CT-20261225-AB12', '1. PayPal 거래 내역에서', '2. 본 결과와 이 알림을 클로드에게', '우리용: CAPTURE-9']) expect(whole).toContain(line);
    expect(row).toEqual({ kind: 'payment_issue', createdAtMs: NOW, note: { detail: expect.any(String), what: '환불이 됐는지 아직 몰라요', ref: expect.any(String), date: '2026-12-30',
      product: '공항 픽업/이동', money: '금액 $89.00', todo: 'PayPal 거래 내역에서 환불이 나갔는지 봐 주세요.' } });
  });
});

describe('마지막 문', () => {
  const ok = { title: '새 예약', body: '12월 30일', path: '/admin/all-bookings' };
  it('메일·전화·주소창 링크·태그가 섞이면 통째로 버리고 고정 문구로 간다', () => {
    expect(safeOwnerView(ok)).toEqual(ok);
    for (const body of ['fake@example.invalid', '010-0000-0000', '+82 10 0000 0000', 'https://evil.invalid', '<b>x</b>', '', '예약 CT-20261225-AB12', 'x'.repeat(281)]) expect(safeOwnerView({ ...ok, body })).toBeNull();
    for (const path of ['https://evil.invalid', '//evil.invalid', '/admin/../x', '/mypage', '/admin/x?next=https://evil.invalid']) expect(safeOwnerView({ ...ok, path })).toBeNull();
    expect(ownerPayload('booking', KEY, 'ko', any({ ...ok, body: 'fake@example.invalid' }))).toMatchObject({ title: 'CocoTrip 운영 알림' });
  });
  it('폰으로 가는 것은 제목과 글뿐이고, 다른 언어는 고정 문구 그대로다', () => {
    expect(ownerPayload('booking', KEY, 'ko', any({ ...ok, path: '/admin/all-bookings?focus=CT-1' }))).toEqual({ title: '새 예약', body: '12월 30일', url: '/admin/ai-center', tag: `owner-${KEY}` });
    expect(ownerPayload('booking', KEY, 'en', any(ok))).toMatchObject({ title: 'CocoTrip operations' });
  });
});

describe('읽기', () => {
  afterEach(() => { vi.useRealTimers(); });
  const services = (get: () => Promise<unknown>) => {
    const query: any = { where: () => query, select: () => query, orderBy: () => query, limit: () => query, doc: () => query, collection: () => query, get };
    return any({ db: { collection: () => query }, documentId: '__name__' });
  };
  it('못 읽거나 멈춰 있으면 null — 알림은 고정 문구로 제때 간다', async () => {
    expect(await loadOwnerView(services(async () => { throw new Error('down'); }), 'bookings', 'x', {}, NOW)).toBeNull();
    expect(await loadOwnerView(services(async () => ({ docs: [] })), 'bookings', 'x', {}, NOW)).toBeNull();
    expect(await loadOwnerView(services(() => new Promise(() => {})), 'bookings', 'x', {}, NOW, { timeoutMs: 20 })).toBeNull();
  });
  it('채팅은 손님이 쓴 마지막 글을 본다', async () => {
    const docs = [{ from: 'ai', text: 'refund' }, { from: 'customer', text: 'car seat?' }, { from: 'customer', text: 'cancel' }].map((row) => ({ data: () => row }));
    expect((await loadOwnerView(services(async () => ({ docs })), 'chat_sessions', 's1', {}, NOW))?.title).toBe('사이트 채팅 · 카시트');
  });
});

describe('방금 온 알림 목록', () => {
  const rows = [
    { kind: 'booking', eventKey: KEY, queuedAtMs: NOW - 1000, view: { title: '새 예약', body: '12월 30일', path: '/admin/all-bookings', ref: sealOwnerRef('focus=CT-1', SECRET) } },
    { kind: 'inquiry', eventKey: 'b'.repeat(64), queuedAtMs: NOW - 2000 },
  ];
  const db = any({ collection: (name: string) => { const q: any = { where: () => q, orderBy: () => q, limit: () => q, get: async () => ({ docs: name === 'owner_notification_events' ? rows.map((row) => ({ data: () => row })) : [] }) }; return q; } });
  it('무엇인지 아는 것만, 새것부터', async () => {
    expect(await recentOwnerAlerts({ db }, NOW, SECRET)).toEqual([{ id: KEY, kind: 'booking', atMs: NOW - 1000, title: '새 예약', body: '12월 30일', path: '/admin/all-bookings?focus=CT-1' }]);
    expect((await recentOwnerAlerts({ db }, NOW, 'another-secret-0123456789abcdef0123'))[0].path).toBe('/admin/all-bookings'); // 못 풀면 번호 없이 목록만
  });
  it('장부에 예약번호·문의 번호가 그대로 남지 않는다', () => {
    const config = any({ cursorSecret: SECRET, scope: 's', retentionDays: 30, uid: 'u', subscriptionId: 'u_1' });
    for (const view of [bookingView('X', booking, NOW), quoteView('INQ-20261225-1234', { vehicle: 'bus' }, NOW), chatView('chat-77', 'car seat?')]) {
      const row = any(newOwnerEvent(any({ kind: 'booking', eventKey: KEY, view }), config, any({ deviceHash: KEY }), NOW));
      expect(row.view.title).toBe(view!.title);
      expect(JSON.stringify(row)).not.toMatch(/AB12|1234|chat-77/);
      expect(openOwnerRef(row.view.ref, SECRET)).toBe(view!.path.split('?')[1]);
    }
    expect(any(newOwnerEvent(any({ kind: 'booking', eventKey: KEY, view: bookingView('X', booking, NOW) }), { ...config, cursorSecret: '' }, any({ deviceHash: KEY }), NOW)).view.ref).toBeUndefined();
    expect(ownerRefSecret({ CRON_SECRET: 'a' })).toBe('a');
    expect(ownerRefSecret({ CRON_SECRET: 'a', OWNER_NOTIFICATION_CURSOR_SECRET: '' })).toBe('');
  });
  it('앱 알림을 꺼도 보관 기간이 지난 기록은 지운다', async () => {
    const asked: string[] = [];
    const removed: string[] = [];
    const row = (name: string) => ({ ref: name, data: () => ({ version: 1, expiresAtMs: NOW - 1, createdAtMs: NOW - 40 * 86_400_000 }) });
    const offDb = any({
      collection: (name: string) => { const q: any = { where: (...args: unknown[]) => { asked.push(`${name} ${args.join(' ')}`); return q; }, orderBy: () => q, limit: () => q, get: async () => ({ docs: removed.includes(name) ? [] : [row(name)] }) }; return q; },
      runTransaction: async (run: any) => run({ get: async (ref: string) => row(ref), delete: (ref: string) => { removed.push(ref); } }),
    });
    const loadDb = vi.fn(async () => offDb);
    const off = any({ OWNER_EVENT_PUSH_ENABLED: 'false', VERCEL_ENV: 'production', OWNER_NOTIFICATION_RETENTION_DAYS: '30' });
    expect(await ownerAlertRetentionSweepTask(any({ env: off, loadDb, now: () => NOW }))).toEqual({ ok: true, code: 'RETENTION_COMPLETED', removed: 4 });
    expect(removed.sort()).toEqual(['owner_alert_events', 'owner_alerts', 'owner_held_telegrams', 'owner_notification_events']);
    expect(asked).toContain(`owner_alerts createdAtMs <= ${NOW - 30 * 86_400_000}`);
    await ownerAlertRetentionSweepTask(any({ env: { ...off, OWNER_NOTIFICATION_RETENTION_DAYS: undefined }, loadDb, now: () => NOW }));
    expect(asked.filter((line) => line.startsWith('owner_alerts ')).every((line) => line.endsWith(String(NOW - 30 * 86_400_000)))).toBe(true);
    expect(await ownerAlertRetentionSweepTask(any({ env: off, loadDb: async () => { throw new Error('down'); }, now: () => NOW }))).toMatchObject({ ok: false, removed: 0 });
    loadDb.mockClear();
    await ownerAlertRetentionSweepTask(any({ env: { ...off, VERCEL_ENV: 'preview' }, loadDb, now: () => NOW }));
    expect(loadDb).not.toHaveBeenCalled();
    // 100건이 넘게 밀려도 한 번에 이어서 지우고, 시간이 다 돼 남으면 끝났다고 하지 않는다.
    const pile = (total: number) => { const left: Record<string, number> = { owner_alerts: total, owner_alert_events: 0, owner_notification_events: total, owner_held_telegrams: 0 }; return { left, db: any({
      collection: (name: string) => { let max = 0; const q: any = { where: () => q, orderBy: () => q, limit: (n: number) => { max = n; return q; }, get: async () => ({ docs: Array.from({ length: Math.min(max, left[name]) }, () => row(name)) }) }; return q; },
      runTransaction: async (run: any) => run({ get: async (ref: string) => row(ref), delete: (ref: string) => { left[ref] -= 1; } }),
    }) }; };
    const many = pile(250);
    expect(await ownerAlertRetentionSweepTask(any({ env: off, loadDb: async () => many.db, now: () => NOW }))).toEqual({ ok: true, code: 'RETENTION_COMPLETED', removed: 500 });
    expect(many.left).toEqual({ owner_alerts: 0, owner_alert_events: 0, owner_notification_events: 0, owner_held_telegrams: 0 });
    let clock = NOW;
    const slow = pile(250);
    expect(await ownerAlertRetentionSweepTask(any({ env: off, loadDb: async () => slow.db, now: () => { clock += 500; return clock; } }))).toMatchObject({ ok: false, code: 'RETENTION_INCOMPLETE' });
    // 앞의 기록이 많아도 뒤의 쪽지까지 고르게 지운다(Astra 4회차).
    expect(slow.left.owner_alerts).toBeLessThan(250);
    expect(slow.left.owner_notification_events).toBeLessThan(250);
    const broken = pile(5);
    const half = any({ ...broken.db, collection: (name: string) => { if (name === 'owner_notification_events') throw new Error('down'); return broken.db.collection(name); } });
    expect(await ownerAlertRetentionSweepTask(any({ env: off, loadDb: async () => half, now: () => NOW }))).toEqual({ ok: false, code: 'RETENTION_UNAVAILABLE', removed: 5 });
    expect(broken.left.owner_alerts).toBe(0);
    const crons = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).crons.map((cron: { path: string }) => cron.path);
    expect(crons).toContain('/api/cron-runner?job=owner-alert-retention-sweep');
  });
  it('관리자만 읽는다', async () => {
    const call = async (auth: unknown, req: any = {}) => {
      const loadDb = vi.fn(async () => db);
      const res: any = { writeHead: (status: number) => { res.status = status; }, end: (body: string) => { res.body = body ? JSON.parse(body) : null; } };
      await createAdminOwnerAlertsHandler(any({ authenticate: async () => auth, loadDb, now: () => NOW, env: { OWNER_NOTIFICATION_CURSOR_SECRET: SECRET } }))({ method: 'GET', headers: {}, ...req }, res);
      return { status: res.status, body: res.body, loaded: loadDb.mock.calls.length };
    };
    expect(await call({ ok: false, status: 401 })).toMatchObject({ status: 401, loaded: 0 });
    expect(await call({ ok: true, uid: 'u' }, { method: 'POST' })).toMatchObject({ status: 405, loaded: 0 });
    expect(await call({ ok: true, uid: 'u' }, { headers: { origin: 'https://evil.invalid' } })).toMatchObject({ status: 403, loaded: 0 });
    const good = await call({ ok: true, uid: 'u' });
    expect(good.status).toBe(200);
    expect(good.body.data.alerts).toHaveLength(1);
  });
});

describe('문의에서 견적을 채웠다는 알림 (2027-01-02)', () => {
  const row = { status: 'ready', channel: 'email', pax: 3, rides: [{ date: '2027-01-20' }], missing: [], guestName: 'Fake Guest' };
  it('날짜와 인원까지만 말하고, WhatsApp 이면 그것도 말하지 않는다', () => {
    const view = quoteReadyView(KEY, row, NOW);
    expect(view).toEqual({ title: '보낼 견적이 준비됐어요', body: '2027년 1월 20일(수) · 3명\n눌러서 글을 보고 보내 주세요. 아직 손님께 안 갔어요.', path: `/admin/quotes?focus=${KEY}` });
    expect(quoteReadyView(KEY, { ...row, channel: 'whatsapp' }, NOW)?.body).toBe('눌러서 글을 보고 보내 주세요. 아직 손님께 안 갔어요.');
    expect(quoteReadyView(KEY, { ...row, missing: [{ what: 'pax' }] }, NOW)?.title).toBe('되물을 글이 준비됐어요');
    expect(quoteReadyView(KEY, { ...row, status: 'sent' }, NOW)).toBeNull();
    const went = (status: string, more = {}) => quoteReadyView(KEY, { status, auto: true, channel: 'email', quoteId: 'q123', sourceId: KEY, ...more }, NOW);
    expect([went('sent')?.title, went('sent')?.path]).toEqual(['견적을 저절로 보냈어요', '/admin/quotes?focus=q123']);
    expect([went('asked')?.title, went('asked')?.path]).toEqual(['빠진 것을 손님께 되물었어요', `/admin/ai-center?inbox=${KEY}`]);
    expect(went('unknown')?.title).toBe('견적이 갔는지 확인하지 못했어요');
    expect(went('person')).toBeNull();
    expect([went('person', { sendFailed: true })?.title, went('person', { sendFailed: true })?.path]).toEqual(['손님께 메일이 끝내 안 나갔어요', `/admin/claims?focus=${KEY}`]);
  });
});
