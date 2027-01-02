/**
 * 2026-11-21 개인정보 보관 기간 정기 작업(api/_crons/privacy-retention-sweep.js).
 * 메모리 속 가짜 Firestore 로 돌린다: 개수만 세기(기본) · 지우기(스위치 켬) · 결제 칸 남김 · 하루 상한 · 시트.
 */
import { describe, it, expect, vi } from 'vitest';

const { FakeFieldPath, DELETE, DOC_ID } = vi.hoisted(() => {
  const DOC_ID = { __documentId: true };
  class FakeFieldPath { segments: string[]; constructor(...segments: string[]) { this.segments = segments; } static documentId() { return DOC_ID; } }
  return { FakeFieldPath, DELETE: { __delete: true }, DOC_ID };
});

vi.mock('firebase-admin/firestore', () => ({
  FieldPath: FakeFieldPath,
  FieldValue: { delete: () => DELETE },
}));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: vi.fn(async () => ({ ok: false, status: 401 })) }));

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import handler, { privacyRetentionSweepTask, DAILY_WRITE_CAP, RATE_LIMIT_DAILY_CAP, IP_RATE_LIMIT_COLLECTIONS } from '../../api/_crons/privacy-retention-sweep.js';

// ── 가짜 Firestore ─────────────────────────────────────────────────────────
class Ts { constructor(public ms: number) {} toMillis() { return this.ms; } }
const kst = (iso: string) => Date.parse(`${iso}+09:00`);
const ts = (iso: string) => new Ts(kst(iso));
type Data = Record<string, unknown>;

// 진짜 Firestore 처럼 타입이 다르면 비교가 안 된다(Timestamp/Date 끼리, 숫자끼리, 문자열끼리만).
const kind = (v: unknown) => (v instanceof Ts || v instanceof Date ? 'time' : typeof v);
const num = (v: unknown) => (v instanceof Ts ? v.ms : v instanceof Date ? v.getTime() : v) as number | string;

function makeDb(seed: Record<string, Record<string, Data>> = {}, { failOn = '', failBatch = false } = {}) {
  const store = new Map<string, Map<string, Data>>();
  const col = (path: string) => { if (!store.has(path)) store.set(path, new Map()); return store.get(path)!; };
  for (const [name, docs] of Object.entries(seed)) for (const [id, data] of Object.entries(docs)) col(name).set(id, data);
  const writes: string[] = [];

  // 문서 내용이 곧 판 번호 — 내용이 바뀌면 updateTime 이 달라진다. 처음 넣은 그대로면 한 달 전, 바뀌었으면 정리 시작 1초 뒤.
  const versionOf = (d: Data | undefined) => { try { return JSON.stringify(d); } catch { return 'unreadable'; } };
  const first = new Map(Object.entries(seed).flatMap(([name, docs]) => Object.entries(docs).map(([id, d]) => [`${name}/${id}`, versionOf(d)] as const)));
  const timeOf = (d: Data | undefined, key = '') => { const v = versionOf(d); return { v, isEqual: (other: { v?: string }) => other?.v === v, toMillis: () => (first.get(key) === v ? NOW - 30 * 86_400_000 : NOW + 1_000) }; };
  // 진짜처럼 읽은 순간의 사본 — 뒤에 문서가 바뀌어도 이미 읽은 값은 그대로(읽으면 오류 나는 문서는 그대로 돌려준다).
  const copyOf = (d: Data) => { try { return { ...d }; } catch { return d; } };
  const ref = (path: string, id: string): any => ({
    id, path: `${path}/${id}`,
    async get() { const d = col(path).get(id); const read = d && copyOf(d); return { exists: !!d, id, data: () => read, updateTime: timeOf(d, `${path}/${id}`) }; },
    async set(data: Data) { writes.push(`set ${path}/${id}`); col(path).set(id, data); },
    async delete() { writes.push(`delete ${path}/${id}`); col(path).delete(id); },
    async update(...args: unknown[]) {
      writes.push(`update ${path}/${id}`);
      const d = col(path).get(id); if (!d) throw new Error('NOT_FOUND');
      for (let i = 0; i < args.length; i += 2) {
        const field = args[i]; const value = args[i + 1];
        const segs = field instanceof FakeFieldPath ? field.segments : String(field).split('.');
        let node: any = d;
        for (const s of segs.slice(0, -1)) { if (typeof node[s] !== 'object' || node[s] === null) node[s] = {}; node = node[s]; }
        if (value === DELETE) delete node[segs.at(-1)!]; else node[segs.at(-1)!] = value;
      }
    },
    collection: (sub: string) => query(`${path}/${id}/${sub}`),
  });
  const snapOf = (path: string, entries: [string, Data][]) => {
    const docs = entries.map(([id, data]) => { const read = copyOf(data); return { id, ref: ref(path, id), data: () => read, updateTime: timeOf(data, `${path}/${id}`) }; });
    return { docs, size: docs.length, empty: docs.length === 0 };
  };
  // Bounds like Firestore cursors: startAfter(snapshot) = after the snapshot's (order value, id), also when that document is gone (Astra 31);
  // startAt/startAfter/endAt/endBefore(...values) = (order value[, id]) — fewer values compare only the order value.
  type Bound = { op: 'startAt' | 'startAfter' | 'endAt' | 'endBefore'; values: unknown[] };
  const query = (path: string, filters: [string, string, unknown][] = [], order: any = '', lim = 0, bounds: Bound[] = []): any => {
    const bound = (op: Bound['op']) => (...args: any[]) => {
      const doc = args.length === 1 && args[0] && typeof args[0] === 'object' && 'id' in args[0] && !(args[0] instanceof Ts) ? args[0] : null;
      const values = doc ? (order === DOC_ID ? [doc.id] : [(doc.data ? doc.data() : {})[order], doc.id]) : args;
      return query(path, filters, order, lim, [...bounds, { op, values }]);
    };
    return {
    where: (f: string, op: string, v: unknown) => query(path, [...filters, [f, op, v]], order, lim, bounds),
    // A second orderBy (document id) is the tie-break Firestore applies anyway.
    orderBy: (f: any) => query(path, filters, order || f, lim, bounds),
    limit: (n: number) => query(path, filters, order, n, bounds),
    startAt: bound('startAt'), startAfter: bound('startAfter'), endAt: bound('endAt'), endBefore: bound('endBefore'),
    select: () => query(path, filters, order, lim, bounds),
    doc: (id: string) => ref(path, id),
    async get() {
      if (failOn && path === failOn) throw new Error('boom secret@example.test');
      let rows = [...col(path).entries()].filter(([, d]) => filters.every(([f, op, v]) => {
        const have = String(f).split('.').reduce((o: any, k) => (o == null ? undefined : o[k]), d);
        if (op === '==') return have === v;
        if (op === 'in') return (v as unknown[]).includes(have);
        return kind(have) === kind(v) && num(have) <= num(v);
      }));
      if (order) rows.sort((a, b) => { const x = order === DOC_ID ? a[0] : num(a[1][order]); const y = order === DOC_ID ? b[0] : num(b[1][order]); return x < y ? -1 : x > y ? 1 : a[0] < b[0] ? -1 : 1; });
      const keyOf = (id: string, d: Data) => (order === DOC_ID ? [id] : [num(d[order]), id]);
      const cmp = (key: unknown[], values: unknown[]) => {
        for (let i = 0; i < values.length; i += 1) {
          const x = key[i]; const y = i === 0 && order !== DOC_ID ? num(values[i]) : values[i];
          if ((x as any) < (y as any)) return -1;
          if ((x as any) > (y as any)) return 1;
        }
        return 0;
      };
      for (const { op, values } of bounds) {
        rows = rows.filter(([id, d]) => {
          const c = cmp(keyOf(id, d), values);
          return op === 'startAt' ? c >= 0 : op === 'startAfter' ? c > 0 : op === 'endAt' ? c <= 0 : c < 0;
        });
      }
      if (lim) rows = rows.slice(0, lim);
      return snapOf(path, rows);
    },
    };
  };
  // 가짜 Storage — 지운 파일도 writes 에 남겨 "세기만이면 아무것도 안 바꿈"을 같이 본다.
  const storage = {
    fail: false,
    async deleteFile(bucket: string, path: string) {
      if (storage.fail) throw new Error('storage boom secret@example.test');
      writes.push(`storage delete ${bucket}/${path}`);
    },
  };
  // 묶음 삭제(속도 제한 표) — 실패하면 아무것도 안 지운다(Firestore 묶음은 전부 아니면 전무).
  const batch = () => {
    const refs: { delete(): Promise<void> }[] = [];
    return { delete: (r: { delete(): Promise<void> }) => { refs.push(r); }, async commit() { if (failBatch) throw new Error('batch boom secret@example.test'); for (const r of refs) await r.delete(); } };
  };
  // 트랜잭션 — 진짜처럼 읽은 문서·찾은 결과가 끝날 때까지 그대로일 때만 쓰고, 바뀌었으면 처음부터 다시(5번까지).
  const stamp = (snap: any) => JSON.stringify(snap.docs ? snap.docs.map((d: any) => [d.id, d.updateTime.v]) : [snap.exists, snap.updateTime.v]);
  const runTransaction = async (fn: (tx: any) => Promise<unknown>) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reads: [any, string][] = []; const updates: (() => Promise<void>)[] = [];
      const result = await fn({
        async get(target: any) { if (updates.length) throw new Error('read after write'); const snap = await target.get(); reads.push([target, stamp(snap)]); return snap; },
        update(target: any, ...args: unknown[]) { updates.push(() => target.update(...args)); },
        delete(target: any) { updates.push(() => target.delete()); },
      });
      let same = true;
      for (const [target, before] of reads) if (stamp(await target.get()) !== before) same = false;
      if (!same) continue;
      for (const write of updates) await write();
      return result;
    }
    throw Object.assign(new Error('contention'), { code: 10 });
  };
  return { db: { collection: (name: string) => query(name), batch, runTransaction }, store, writes, col, storage };
}

const BUCKET = 'proj.firebasestorage.app';
const receiptUrl = (path: string, bucket = BUCKET) =>
  `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=t`;

// ── 시드: 지금 = 2026-11-21 04:41 KST(정기 작업 시각) ─────────────────────────
const NOW = kst('2026-11-21T04:41:00');
const PAYMENT = { bookingRef: 'CT-1', amount: 100, currency: 'USD', payerEmail: 'buyer@example.test', payerName: 'Test Buyer', paypalOrderId: 'P1', captureId: 'CAP1' };

function seed() {
  return {
    bookings: {
      'b-old': { ...PAYMENT, status: 'CONFIRMED', tourDate: '2026-10-01', tourEndDate: '2026-10-03', createdAt: ts('2026-09-20T10:00:00'),
        customerPhone: '+82-10-0000-0000', pickupLocation: 'Test Hotel', flightNumber: 'KE001', memo: 'Messenger: wa-test', itineraryData: { day1: 'x' }, driverChatId: 42 },
      'b-recent': { ...PAYMENT, status: 'CONFIRMED', tourDate: '2026-10-20', tourEndDate: '2026-10-22', memo: 'm' }, // 11/23 부터
      'b-refund': { ...PAYMENT, status: 'REFUND_PENDING', tourDate: '2026-09-01', memo: 'm' },
      'b-noend': { ...PAYMENT, status: 'CONFIRMED', tourDate: '2026-10-10', memo: 'm' }, // 끝날 모름 → 10/24 → 11/25 부터
      'b-snap': { ...PAYMENT, status: 'COMPLETED', tourDate: '2026-10-10', orderID: 'P-snap', memo: 'm' }, // 스냅샷 끝날 10/12 → 11/13 부터
      'b-clean': { ...PAYMENT, status: 'CONFIRMED', tourDate: '2026-09-01', privacyRetention: { version: 1, scrubbedAtMs: 1 } },
      'b-moved': { status: 'CONFIRMED', orderID: 'P5', tourDate: '2026-11-10' }, // 손님이 10/01 → 11/10 으로 옮김(사본은 옛 날짜)
      P6: { status: 'REFUND_PENDING', tourDate: '2026-11-10' }, // 문서 번호 = 주문 번호, 환불 진행 중
    },
    dispatch_messages: { dm1: { orderID: 'b-old', text: 'pickup Test Hotel' } },
    paypal_order_snapshots: { 'P-snap': { dateEnd: '2026-10-12' }, P1: { dateEnd: '2026-10-03' } },
    pending_bookings: {
      pb1: { ...PAYMENT, status: 'CONFIRMED', dateStart: '2026-10-01', dateEnd: '2026-10-02', customerPhone: '+82', memo: 'm' },
      pb2: { ...PAYMENT, status: 'AWAITING_VERIFICATION', dateStart: '2026-10-01', memo: 'm', createdAt: ts('2026-10-01T00:00:00') }, // 신청 + 1개월 지남
      pb3: { ...PAYMENT, status: 'AWAITING_VERIFICATION', dateStart: '2026-12-01', memo: 'm', createdAt: ts('2026-11-01T00:00:00') }, // 아직
      pb4: { ...PAYMENT, status: 'AWAITING_VERIFICATION', dateStart: '2026-12-01', memo: 'm' }, // 신청 시각 모름 → 남김
      // 기간은 지났지만 PayPal 이 이 번호로 돈을 보낸 기록(금액 불일치로 자동 확정 안 됨)이 있음 → 남김
      pb5: { ...PAYMENT, status: 'AWAITING_VERIFICATION', dateStart: '2026-12-01', memo: 'm', createdAt: ts('2026-10-01T00:00:00') },
      // 신청 때 가격 확인 실패 표시가 있어도 예외 없음(운영자 11/22) → 신청 + 1개월에 지움
      pb6: { ...PAYMENT, status: 'AWAITING_VERIFICATION', operatorReviewRequired: true, dateStart: '2026-12-01', memo: 'm', createdAt: ts('2026-10-01T00:00:00') },
    },
    paypal_webhook_log: {
      ev1: { status: 'unmatched', detail: { reason: 'amount_mismatch', bookingRef: 'pb5' } },
    },
    used_paypal_orders: {
      P1: { createdAtMs: kst('2026-09-25T00:00:00'), finalized: true, intent: { body: { tourDate: '2026-10-01', amount: 100, payerEmail: 'buyer@example.test', customerPhone: '+82', memo: 'm' } } },
      // 격리 + 결제 검토 미해결 → 복구가 intent 로 다시 돌릴 수 있어 남김
      P3: { createdAtMs: kst('2026-09-25T00:00:00'), reviewQuarantined: true, captureState: 'captured', intent: { body: { tourDate: '2026-10-01', memo: 'm' } } },
      P4: { createdAtMs: kst('2026-09-25T00:00:00'), captureState: 'posted', intent: { body: { tourDate: '2026-10-01', memo: 'm' } } }, // 미완료
      P5: { createdAtMs: kst('2026-09-25T00:00:00'), finalized: true, intent: { body: { tourDate: '2026-10-01', memo: 'm' } } }, // 예약은 11/10 으로 옮김
      P6: { createdAtMs: kst('2026-09-25T00:00:00'), finalized: true, intent: { body: { tourDate: '2026-10-01', memo: 'm' } } }, // 예약 환불 중
      // 결제 전 장바구니의 결제 시도 기록(같은 번호). createdAtMs 가 없어 위 사본 훑기엔 안 잡힘.
      c3: { captureState: 'captured', captureID: 'CAPX' }, // 돈 가져감 → 장바구니 남김
      c4: { captureState: 'not_captured' }, // 돈 안 가져감 → 장바구니 지움
    },
    payment_reviews: {
      P2: { createdAt: ts('2026-09-25T00:00:00'), resolvedAt: null, bookingPayload: { tourDate: '2026-10-01', memo: 'm' } },
      P3: { createdAt: ts('2026-09-25T00:00:00'), resolvedAt: null, bookingPayload: { lineCount: 1 } },
    },
    cart_orders: {
      c1: { status: 'captured', createdAt: ts('2026-09-25T00:00:00'), total: 300,
        lines: [{ productId: 'tour-1', amount: 300, booking: { dateStart: '2026-10-01', dateEnd: '2026-10-02', customerPhone: '+82', pickupLocation: 'Test Hotel', at: ts('2026-09-25T00:00:00') } }] },
      // 결제 전(created) = 만든 날 + 1개월, 결제 시도 기록이 없거나 돈을 안 가져갔을 때만 문서 삭제(운영자 11/22)
      c2: { status: 'created', createdAt: ts('2026-09-25T00:00:00'), lines: [{ booking: { dateStart: '2026-10-01', memo: 'm' } }] }, // 시도 기록 없음
      c3: { status: 'created', createdAt: ts('2026-09-25T00:00:00'), lines: [{ booking: { memo: 'm' } }] }, // 돈 가져감 → 남김
      c4: { status: 'created', createdAt: ts('2026-09-25T00:00:00'), lines: [{ booking: { memo: 'm' } }] }, // not_captured
      c5: { status: 'created', createdAt: ts('2026-10-22T00:00:00'), lines: [] }, // 11/23 부터
    },
    intent_classifier_logs: {
      ic1: { ts: '2026-10-01T03:00:00.000Z', email: 'guest@example.test', raw_text: 'pick me up at Test Hotel' },
      ic2: { ts: '2026-11-20T03:00:00.000Z', email: 'guest@example.test' }, // 범위 밖
    },
    error_log: { el1: { createdAt: kst('2026-10-01T00:00:00'), message: 'CT-1 buyer@example.test' }, el2: { createdAt: kst('2026-11-20T00:00:00'), message: 'x' } },
    pending_free_claims: {
      fc1: { status: 'approved', email: 'claim@example.test', flightRef: 'PNR1', createdAt: ts('2026-09-28T00:00:00'), reviewedAt: ts('2026-10-01T00:00:00'),
        receipts: [{ name: 'a.pdf', url: receiptUrl('free_claims/claim_example_test/a.pdf'), size: 1 }] },
      fc2: { status: 'pending', email: 'claim@example.test', createdAt: ts('2026-09-01T00:00:00') }, // 처리 전 = 세기만
      fc3: { status: 'rejected', email: 'claim@example.test', createdAt: ts('2026-11-01T00:00:00'), reviewedAt: ts('2026-11-15T00:00:00') }, // 아직
      fc4: { status: 'approved', email: 'claim@example.test', reviewedAt: ts('2026-10-01T00:00:00'), receipts: [{ url: receiptUrl('community/u1/a.jpg') }] }, // free_claims/ 밖
      fc5: { status: 'rejected', email: 'claim@example.test', reviewedAt: ts('2026-10-01T00:00:00'),
        receipts: [{ url: receiptUrl('free_claims/x/a.pdf', 'other-project.appspot.com') }] }, // 남의 버킷
      fc6: { status: 'rejected', email: 'claim@example.test', reviewedAt: ts('2026-10-01T00:00:00') }, // 영수증 없음 → 문서만
    },
    mood_booking_change_idempotency: {
      mi1: { action: 'approve', bookingId: 'm1', actorEmail: 'partner@example.test', payloadHash: 'h', quoteId: 'q', status: 'completed',
        response: { ok: true, data: { newAmountKRW: 1 } }, createdAt: kst('2026-10-01T00:00:00'), completedAt: kst('2026-10-01T00:00:00') },
      mi2: { actorEmail: 'partner@example.test', status: 'completed', response: { ok: true }, completedAt: kst('2026-10-22T12:00:00') }, // 11/23 부터
    },
    chat_rate_limits: {
      'u:user-1': { t: [1], updatedAt: kst('2026-11-17T00:00:00') },
      'usr:user-1:2026-11-17': { c: 3, lastUpdated: kst('2026-11-17T00:00:00') },
      'u:user-2': { t: [], updatedAt: kst('2026-11-19T00:30:00') }, // 11/22 부터
    },
    preview_lead_rate_limits: { h1: { count: 1, lastSeenAtMs: kst('2026-11-18T00:00:00') }, h2: { count: 1, lastSeenAtMs: kst('2026-11-20T01:00:00') } },
    inquiry_rate_limits: { h1: { count: 1, lastSeenAtMs: kst('2026-11-18T00:00:00') } },
    inquiry_auto_ack_recipients: { '2026-11-17-abc': { day: '2026-11-17', reservedAtMs: kst('2026-11-17T09:00:00') } },
    mood_bookings: {
      m1: { status: 'completed', date: '2026-10-01', price: 500, origin: 'A', destination: 'B', note: 'n', breakdown: { origin: 'A', destination: 'B', fare: 300 },
        courseMoodPercentages: [100, 0], courseShareSchemaVersion: 2 }, // 부담률 = 돈 기록, 남김
      m2: { status: 'confirmed', date: '2026-10-02', origin: 'A', bookingChangeApproval: { status: 'pending' } },
      m3: { status: 'completed', date: '2026-10-03', origin: 'A', settlementApproval: { status: 'changes_requested' } }, // 정산 다툼
      m4: { status: 'confirmed', date: '2026-10-04', serviceType: 'vehicle', origin: 'A', breakdown: { origin: 'A' } }, // 정산 전
      m5: { status: 'confirmed', date: '2026-10-05', serviceType: 'airport', origin: 'ICN' }, // 정액 = 정산 없음
      m9: { status: 'confirmed', date: '2026-12-01', clientId: 'client-1' }, // 아직 운행 전, 다툼 없음 — 변경 기록 이메일만 비움
    },
    mood_booking_change_events: {
      e1: { bookingId: 'm1', reason: 'time', before: { origin: 'A', price: 500 }, after: { destination: 'C' } },
      // 감사 기록 = 변경을 마친 날 + 1개월에 직원 이메일 칸만 비움(운영자 11/22). 협력사 번호·금액은 남김
      'ev-old': { type: 'booking_change_approved', bookingId: 'm9', clientId: 'client-1', actorEmail: 'staff@example.test', proposedByEmail: 'staff2@example.test',
        oldAmountKRW: 100, newAmountKRW: 200, before: { price: 100, updatedByEmail: 'staff@example.test', bookingChangeApproval: { status: 'approved', approvedByEmail: 'staff@example.test' } },
        after: { price: 200 }, createdAt: kst('2026-10-01T00:00:00') },
      'ev-new': { type: 'booking_changed', clientId: 'client-1', actorEmail: 'staff@example.test', createdAt: kst('2026-10-22T12:00:00') }, // 11/23 부터
    },
    mood_notification_outbox: { ob1: { type: 'mood_booking_changed', bookingId: 'm9', clientId: 'client-1', actorEmail: 'staff@example.test', status: 'pending', createdAt: kst('2026-10-01T00:00:00') } },
    preview_leads: { l1: { lastSeenAtMs: kst('2026-10-01T12:00:00'), email: 'lead@example.test' }, l2: { lastSeenAtMs: kst('2026-11-20T12:00:00'), email: 'x' } },
    charter_inquiries: {
      q1: { status: 'responded', createdAt: ts('2026-10-01T00:00:00'), updatedAt: ts('2026-10-01T00:00:00'), updatedAtMs: kst('2026-10-28T10:00:00') }, // 답한 날 + 30일 = 11/28 부터
      q2: { status: 'NEW', createdAt: ts('2026-10-01T00:00:00'), updatedAt: ts('2026-10-01T00:00:00') },
      q3: { status: 'closed', createdAt: ts('2026-09-01T00:00:00'), updatedAt: ts('2026-09-01T00:00:00'), updatedAtMs: kst('2026-10-01T10:00:00') },
    },
    chat_sessions: { s1: { lastMessageAt: ts('2026-10-01T00:00:00') } },
    'chat_sessions/s1/messages': { x1: { text: 'hi' }, x2: { text: 'there' } },
    inquiry_messages: { r1: { sessionId: 's1', text: 'relay' } },
    pending_email_retries: { 'r-done': { status: 'done', sweptAt: ts('2026-10-01T00:00:00') }, 'r-manual': { status: 'manual-intervention', sweptAt: ts('2026-10-01T00:00:00') } },
    pending_processor_retries: {
      'p-ok': { status: 'done', completedAt: ts('2026-10-01T00:00:00'), updatedAt: ts('2026-10-01T00:00:00'), payload: { customerPhone: '+82' } },
      'p-new': { status: 'done', completedAt: ts('2026-11-15T00:00:00'), payload: { customerPhone: '+82' } },
    },
    // 10/03 = 정산 다툼이 열린 협력사 예약이 있는 날 → 남김
    mood_schedule_notes: { '2026-10-01': { month: '2026-10', text: 'n' }, '2026-10-03': { month: '2026-10', text: 'n' }, '2026-11-15': { month: '2026-11', text: 'n' } },
    // 3년: 처리 마친 것(resolved)만 지움, 처리 중(in_progress)은 남김(운영자 11/22)
    cs_tickets: { t1: { status: 'resolved', createdAt: ts('2023-11-01T00:00:00') }, t2: { status: 'open', createdAt: ts('2024-06-01T00:00:00') },
      t3: { status: 'in_progress', createdAt: ts('2023-10-01T00:00:00') } },
    external_inbox_cases: { k1: { status: 'protected', updatedAtMs: kst('2023-01-01T00:00:00') } },
    plans: {
      g1: { uid: null, createdAtMs: kst('2026-08-20T00:00:00'), guestEmail: 'guest@example.test', paymentSource: 'ai-coupon', isFreeCoupon: true, input: { startDate: '2026-09-01', durationDays: 3 } }, // 무료 쿠폰, 끝 9/03
      g2: { uid: null, createdAtMs: kst('2026-08-20T00:00:00'), input: { startDate: '2026-09-01', durationDays: 3 } }, // 신고 열림
      g3: { uid: null, createdAtMs: kst('2026-10-01T00:00:00'), paymentSource: 'test', input: { startDate: '2026-10-15', durationDays: 7 } }, // 끝 10/21 → 11/22 부터
      g4: { uid: null, createdAtMs: kst('2026-10-01T00:00:00'), paymentSource: 'admin-bypass', isAdminBypass: true, input: { startDate: '2026-10-10' } }, // 일수 모름 → 10/24 → 11/25 부터
      g5: { uid: null, createdAtMs: kst('2026-08-20T00:00:00'), paymentSource: 'paypal', input: { startDate: '2026-09-01', durationDays: 3, paypalOrderId: '5AB12345CD678901E' } }, // 돈 냄, 180일 안 됨
      // 돈 낸 뒤 만들기가 멈춘 일정(주문 번호 없음) = 낸 것으로 봄. 180일·여행 끝 + 1개월 둘 다 지남 → 지움
      g6: { uid: null, createdAtMs: kst('2026-03-01T00:00:00'), status: 'error', paymentSource: 'paypal', input: { startDate: '2026-03-10' } },
      // 여행 끝 + 1개월은 지났지만 180일(6/01 → 11/29 부터)이 안 됨 → 남김
      g7: { uid: null, createdAtMs: kst('2026-06-01T00:00:00'), status: 'streaming', paymentSource: 'paypal', input: { startDate: '2026-06-10' } },
      // 180일은 지났지만 여행 끝(11/03) + 1개월이 안 됨 → 남김
      g8: { uid: null, createdAtMs: kst('2026-03-01T00:00:00'), paymentSource: 'manual', input: { startDate: '2026-11-01', durationDays: 3, paypalOrderId: 'MANUAL-1' } },
      // 결제 출처 칸이 하나도 없는 옛 일정 = 모름 → 낸 것으로 보고 180일 남김
      g9: { uid: null, createdAtMs: kst('2026-08-20T00:00:00'), input: { startDate: '2026-09-01', durationDays: 3 } },
      u1: { uid: 'user-1', createdAtMs: kst('2026-08-20T00:00:00'), input: { startDate: '2026-09-01', durationDays: 3 } },
    },
    plan_complaints: {
      pc1: { planId: 'g2', status: 'open', createdAt: ts('2026-10-01T00:00:00') },
      pc2: { planId: 'gone', status: 'reviewed', createdAt: ts('2023-10-01T00:00:00') }, // 3년 지났지만 처리 중 → 남김
      pc3: { planId: 'gone2', status: 'resolved', createdAt: ts('2023-10-01T00:00:00') }, // 3년 + 처리 끝 → 지움
    },
  } as Record<string, Record<string, Data>>;
}

const run = (fake: ReturnType<typeof makeDb>, env: Record<string, string> = {}, extra: Record<string, unknown> = {}) =>
  privacyRetentionSweepTask({ env: { FIREBASE_PROJECT_ID: 'proj', ...env }, now: () => NOW, clock: () => 0, db: fake.db, storage: fake.storage, ...extra } as never) as Promise<any>;

const dump = (store: Map<string, Map<string, Data>>) => [...store.entries()].filter(([, v]) => v.size).map(([k, v]) => [k, [...v.entries()]]);
/** 상태 문서(개수) 빼고 — 셈 모양이 달라도 데이터가 같은지 볼 때. */
const dataOnly = (store: Map<string, Map<string, Data>>) => dump(store).filter(([k]) => k !== 'privacy_retention_state');

describe('기본 = 개수만 셈 (스위치 꺼짐)', () => {
  it('아무것도 바꾸지 않고 상태 문서 하나만 쓴다', async () => {
    const fake = makeDb(seed());
    const result = await run(fake);
    expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', mode: 'count', writes: 0 });
    expect(fake.writes).toEqual(['set privacy_retention_state/last']);
    fake.store.delete('privacy_retention_state');
    expect(dump(fake.store)).toEqual(dump(makeDb(seed()).store));
  });

  it('칸별 개수', async () => {
    const { counts } = await run(makeDb(seed()));
    expect(counts.bookings).toEqual({ due: 2, notYet: 2, heldStatus: 1, alreadyClean: 1 }); // b-old·b-snap / b-recent·b-noend
    expect(counts.pending_bookings).toEqual({ due: 1, heldStatus: 1 });
    expect(counts.used_paypal_orders).toEqual({ due: 1, heldQuarantined: 1, heldUnfinished: 1, notYet: 1, heldBookingStatus: 1 }); // P1 / P3 / P4 / P5 / P6
    expect(counts.payment_reviews).toEqual({ heldUnresolved: 1, alreadyClean: 1 });
    expect(counts.cart_orders).toEqual({ due: 1 });
    expect(counts.cart_orders_unpaid).toEqual({ due: 2, heldPaymentAttempt: 1, notYet: 1 }); // c2·c4 / c3 / c5
    expect(counts.intent_classifier_logs).toEqual({ due: 1 });
    expect(counts.error_log).toEqual({ due: 1 });
    // fc1·fc6 / fc1 영수증 1개 / fc2 / fc3 / fc4·fc5
    expect(counts.pending_free_claims).toEqual({ due: 2, receiptFilesDue: 1, heldPending: 1, notYet: 1, heldReceiptUnknown: 2 });
    expect(counts.mood_booking_change_idempotency).toEqual({ due: 1, notYet: 1 });
    expect(counts.mood_booking_change_events_emails).toEqual({ due: 1, notYet: 1 });
    expect(counts.mood_notification_outbox_emails).toEqual({ due: 1 });
    expect(counts.chat_rate_limits).toEqual({ due: 1, notYet: 1 });
    expect(counts.chat_rate_limits_daily).toEqual({ due: 1 });
    expect(counts.preview_lead_rate_limits).toEqual({ due: 1, notYet: 1 });
    expect(counts.inquiry_rate_limits).toEqual({ due: 1 });
    expect(counts.inquiry_auto_ack_recipients).toEqual({ due: 1 });
    expect(counts.mood_bookings).toEqual({ due: 2, heldStatus: 3 });
    expect(counts.preview_leads).toEqual({ due: 1 }); // l2 는 범위 밖
    expect(counts.charter_inquiries).toEqual({ due: 1, notYet: 1, heldOpen: 1 });
    expect(counts.chat_sessions).toEqual({ due: 1 });
    expect(counts.pending_email_retries).toEqual({ due: 1 }); // 사람이 봐야 하는 것은 아예 안 잡힘
    expect(counts.pending_processor_retries).toEqual({ due: 1, notYet: 1 });
    expect(counts.mood_schedule_notes).toEqual({ due: 1, heldDispute: 1 });
    expect(counts.cs_tickets).toEqual({ due: 1, heldOpen: 1 });
    expect(counts.plan_complaints).toEqual({ due: 1, heldOpen: 1 });
    expect(counts.external_inbox_cases).toEqual({ dueCountOnly: 1 });
    expect(counts.plans_guest).toEqual({ due: 2, heldComplaint: 1, heldPaid: 3, notYet: 3, member: 1 }); // g1·g6 / g5·g7·g9 / g3·g4·g8
    expect(counts.pending_bookings_unverified).toEqual({ due: 2, notYet: 1, noDate: 1, heldPaymentSeen: 1 }); // pb2·pb6 / pb3 / pb4 / pb5
    expect(counts.sheet_bookings).toBeUndefined(); // 운영이 아니면 시트는 안 읽음
    expect(counts.sheet_leads).toBeUndefined();
  });

  it('빠른예약 확인 대기(30분짜리)는 1개월이 아니라 하루만 둔다', async () => {
    const fake = makeDb({ quick_book_pending: {
      old: { createdAt: ts('2026-11-18T23:00:00'), parsedData: { customerName: 'Test Buyer' } },
      today: { createdAt: ts('2026-11-21T04:30:00'), parsedData: {} },
    } });
    await run(fake, { PRIVACY_RETENTION_DELETE_ENABLED: 'true' });
    expect([...fake.col('quick_book_pending').keys()]).toEqual(['today']);
  });

  it('결과·상태 문서에 손님 값이 없다', async () => {
    const fake = makeDb(seed());
    const result = await run(fake);
    const text = JSON.stringify([result, fake.col('privacy_retention_state').get('last')]);
    for (const secret of ['example.test', 'Test Buyer', '+82', 'Test Hotel', 'KE001', 'wa-test']) expect(text).not.toContain(secret);
  });
});

describe('스위치 켬 = 지움', () => {
  const ENV = { PRIVACY_RETENTION_DELETE_ENABLED: 'true' };

  it('예약: 여행 준비 칸만 비우고 결제·계약 칸은 그대로', async () => {
    const fake = makeDb(seed());
    const result = await run(fake, ENV);
    expect(result).toMatchObject({ ok: true, mode: 'delete' });
    const b = fake.col('bookings').get('b-old')!;
    for (const key of ['customerPhone', 'pickupLocation', 'flightNumber', 'memo', 'itineraryData']) expect(b).not.toHaveProperty(key);
    expect(b).toHaveProperty('driverChatId', 42); // 기사 배정 = 기사별 매출(/sales)용, 손님 정보 아님
    expect(b).toMatchObject({ ...PAYMENT, status: 'CONFIRMED', tourDate: '2026-10-01', tourEndDate: '2026-10-03', privacyRetention: { version: 1, scrubbedAtMs: NOW } });
    expect(b.createdAt).toBeInstanceOf(Ts); // Timestamp 뭉개지지 않음
    expect(fake.col('dispatch_messages').has('dm1')).toBe(false);
    expect(fake.col('bookings').get('b-snap')).not.toHaveProperty('memo');
    // 아직 아님·보류는 그대로
    for (const id of ['b-recent', 'b-noend', 'b-refund']) expect(fake.col('bookings').get(id)).toHaveProperty('memo', 'm');
  });

  it('운영자가 직접 넣은 예약은 픽업 시간·내리는 곳·전화번호까지 비우고, 결제한 예약의 픽업 시각(환불 기한)은 남긴다', async () => {
    const trip = { status: 'confirmed', tourDate: '2026-09-01', payerName: 'Test Guest', pickupTime: '08:30', dropoffLocation: 'Gangneung', customerPhone: '+1 202 555 0100' };
    const fake = makeDb({ ...seed(), bookings: { 'MANUAL-1': { ...trip, createdBy: 'admin' }, 'MANUAL-2': { ...trip, createdBy: 'admin', tourDate: '2026-11-20' }, paid: { ...trip, ...PAYMENT } } } as never);
    await run(fake, ENV);
    const made = fake.col('bookings').get('MANUAL-1')!;
    for (const key of ['pickupTime', 'dropoffLocation', 'customerPhone']) expect(made).not.toHaveProperty(key);
    expect(made).toMatchObject({ tourDate: '2026-09-01', payerName: 'Test Guest', createdBy: 'admin' });
    expect(fake.col('bookings').get('MANUAL-2')).toMatchObject({ pickupTime: '08:30', customerPhone: '+1 202 555 0100' }); // 아직 1개월 전
    const paid = fake.col('bookings').get('paid')!;
    expect(paid).toHaveProperty('pickupTime', '08:30');
    expect(paid).not.toHaveProperty('customerPhone');
  });

  it('결제 기록 사본: 칸만 비우고 문서·금액은 남김 (이중 결제 잠금 유지)', async () => {
    const fake = makeDb(seed());
    await run(fake, ENV);
    expect(fake.col('used_paypal_orders').get('P1')).toEqual({
      createdAtMs: kst('2026-09-25T00:00:00'),
      finalized: true,
      intent: { body: { tourDate: '2026-10-01', amount: 100, payerEmail: 'buyer@example.test' } },
      privacyRetention: { version: 1, scrubbedAtMs: NOW },
    });
    for (const id of ['P3', 'P4', 'P5', 'P6']) expect(fake.col('used_paypal_orders').get(id)).toHaveProperty('intent.body.memo', 'm');
    // 결제 전 장바구니: 시도 기록 없음(c2)·돈 안 가져감(c4) = 지움, 돈 가져감(c3)·아직(c5) = 남김. 결제 시도 기록은 그대로.
    expect([...fake.col('cart_orders').keys()]).toEqual(['c1', 'c3', 'c5']);
    expect((fake.col('cart_orders').get('c3') as any).lines[0].booking).toHaveProperty('memo', 'm');
    expect(fake.col('used_paypal_orders').get('c4')).toEqual({ captureState: 'not_captured' });
    expect(fake.col('payment_reviews').get('P2')).toHaveProperty('bookingPayload.memo', 'm'); // 미해결 = 보류
    const c1 = fake.col('cart_orders').get('c1') as any;
    expect(c1).toMatchObject({ status: 'captured', total: 300, lines: [{ productId: 'tour-1', amount: 300, booking: { dateStart: '2026-10-01', dateEnd: '2026-10-02' } }] });
    expect(c1.lines[0].booking).not.toHaveProperty('customerPhone');
    expect(c1.lines[0].booking.at).toBeInstanceOf(Ts);
    expect(fake.col('pending_bookings').get('pb1')).toMatchObject({ ...PAYMENT, dateStart: '2026-10-01' });
    expect(fake.col('pending_bookings').get('pb1')).not.toHaveProperty('customerPhone');
    expect(fake.col('pending_bookings').has('pb2')).toBe(false); // 입금 확인 대기 신청 + 1개월 = 문서 삭제
    expect(fake.col('pending_bookings').get('pb3')).toHaveProperty('memo', 'm');
    expect(fake.col('pending_bookings').has('pb4')).toBe(true);
    expect(fake.col('pending_bookings').has('pb5')).toBe(true);
    expect(fake.col('pending_bookings').has('pb6')).toBe(false); // 가격 확인 실패 표시도 예외 없이 지움
  });

  it('협력사 예약: 출발·도착·메모와 변경 이력 사본까지 비우고 요금은 남김', async () => {
    const fake = makeDb(seed());
    await run(fake, ENV);
    expect(fake.col('mood_bookings').get('m1')).toEqual({
      status: 'completed', date: '2026-10-01', price: 500, breakdown: { fare: 300 },
      courseMoodPercentages: [100, 0], courseShareSchemaVersion: 2, privacyRetention: { version: 1, scrubbedAtMs: NOW } });
    expect(fake.col('mood_booking_change_events').get('e1')).toEqual({
      bookingId: 'm1', reason: 'time', before: { price: 500 }, after: {}, privacyRetention: { version: 1, scrubbedAtMs: NOW } });
    expect(fake.col('mood_bookings').get('m2')).toHaveProperty('origin', 'A');
    expect(fake.col('mood_bookings').get('m3')).toHaveProperty('origin', 'A'); // 정산 다툼
    expect(fake.col('mood_bookings').get('m4')).toHaveProperty('breakdown.origin', 'A'); // 정산 전 — 비우면 정산이 막힘
    expect(fake.col('mood_bookings').get('m5')).not.toHaveProperty('origin'); // 정액은 정산 없음
  });

  it('예약 손님 대화는 마지막 글이 오래됐어도 여행이 끝나고 한 달까지 남는다', async () => {
    const lastMessageAt = ts('2026-10-01T00:00:00');
    const fake = makeDb({ ...seed(), chat_sessions: {
      kept: { lastMessageAt, keepFromMs: kst('2026-11-10T23:59:00'), bookingID: 'gone' }, ahead: { lastMessageAt, keepFromMs: kst('2027-03-10T23:59:00'), bookingID: 'gone' },
      over: { lastMessageAt, keepFromMs: kst('2026-10-05T23:59:00'), bookingID: 'gone' },
      // 날짜를 바꾼 예약은 바꾼 날짜로 센다: 미룬 여행은 남고, 당긴 여행은 적어 둔 날까지 붙들지 않는다.
      later: { lastMessageAt, keepFromMs: kst('2026-10-05T23:59:00'), bookingID: 'b-later' },
      sooner: { lastMessageAt, keepFromMs: kst('2027-03-10T23:59:00'), bookingID: 'b-sooner' } } });
    fake.col('bookings').set('b-later', { productType: 'charter_dmz', tourDate: '2027-01-10' });
    fake.col('bookings').set('b-sooner', { productType: 'charter_dmz', tourDate: '2026-10-02' });
    await run(fake, ENV);
    expect([...fake.col('chat_sessions').keys()].sort()).toEqual(['ahead', 'kept', 'later']);
  });
  it('대화를 지우는 바로 그때 손님이 다시 쓰면, 새 글과 못 답한 질문은 남는다', async () => {
    const old = ts('2026-10-01T00:00:00');
    const base = { ...seed(), manual_gaps: { x1: { sessionId: 's1', createdAtMs: kst('2026-10-01T00:00:00') } } };
    const quiet = makeDb(base);
    await run(quiet, ENV);
    expect([quiet.col('chat_sessions').size, quiet.col('manual_gaps').size]).toEqual([0, 0]);
    for (const when of ['before the children', 'before the session'] as const) {
      const fake = makeDb({ ...base, chat_sessions: { s1: { lastMessageAt: old } } });
      const arrive = () => {
        fake.col('chat_sessions').set('s1', { lastMessageAt: new Date(NOW) });
        fake.col('chat_sessions/s1/messages').set('new', { text: 'again', ts: new Date(NOW) });
        fake.col('manual_gaps').set('new', { sessionId: 's1', createdAtMs: NOW });
      };
      let done = false;
      const db = { ...fake.db, collection: (name: string) => {
        if (!done && name === (when === 'before the children' ? 'inquiry_messages' : 'manual_gaps')) { done = true; arrive(); }
        return fake.db.collection(name);
      } };
      const { counts } = await run({ ...fake, db } as typeof fake, ENV);
      expect(done, when).toBe(true);
      expect([...fake.col('chat_sessions').keys()], when).toEqual(['s1']);
      expect(fake.col('chat_sessions/s1/messages').has('new'), when).toBe(true);
      expect(fake.col('manual_gaps').has('new'), when).toBe(true);
      expect(counts.chat_sessions, when).toMatchObject({ heldNewMessage: 1 });
      expect(counts.chat_sessions.applied, when).toBeUndefined();
    }
    // The message is stored, the time of the session is not yet: the session stays with it.
    const half = makeDb({ ...base, chat_sessions: { s1: { lastMessageAt: old } } });
    half.col('chat_sessions/s1/messages').set('new', { text: 'again', ts: new Date(NOW) });
    const { counts } = await run(half, ENV);
    expect([half.col('chat_sessions').size, [...half.col('chat_sessions/s1/messages').keys()]]).toEqual([1, ['new']]);
    expect(counts.chat_sessions).toMatchObject({ heldNewMessage: 1 });
  });
  it('웹 채팅 답장의 중복 막기 기록도 한 달이 지나면 지운다: 옛 기록에는 답장의 글이 들어 있다', async () => {
    const old = { createdAtMs: kst('2026-10-01T00:00:00'), sessionId: 's1', response: { message: { text: '답장의 글' } } };
    const receipts = { ...seed(), admin_webchat_reply_receipts: { old, fresh: { createdAtMs: NOW, sessionId: 's2' } } };
    const counted = makeDb(receipts);
    expect((await run(counted)).counts.admin_webchat_reply_receipts).toEqual({ due: 1 });
    expect(counted.col('admin_webchat_reply_receipts').size).toBe(2); // 스위치가 꺼져 있으면 세기만
    const applied = makeDb(receipts);
    await run(applied, ENV);
    expect([...applied.col('admin_webchat_reply_receipts').keys()]).toEqual(['fresh']);
  });
  it('통째로 지우는 곳: 기간 지난 것만, 대화는 메시지·전달 기록까지', async () => {
    const fake = makeDb(seed());
    const { counts } = await run(fake, ENV);
    expect([...fake.col('preview_leads').keys()]).toEqual(['l2']);
    expect([...fake.col('charter_inquiries').keys()]).toEqual(['q1', 'q2']);
    expect(fake.col('chat_sessions').size).toBe(0);
    expect(fake.col('chat_sessions/s1/messages').size).toBe(0);
    expect(fake.col('inquiry_messages').size).toBe(0);
    expect(counts.chat_sessions).toMatchObject({ applied: 1, childrenDeleted: 3 });
    expect([...fake.col('pending_email_retries').keys()]).toEqual(['r-manual']);
    expect([...fake.col('pending_processor_retries').keys()]).toEqual(['p-new']);
    expect([...fake.col('mood_schedule_notes').keys()]).toEqual(['2026-10-03', '2026-11-15']);
    expect([...fake.col('cs_tickets').keys()]).toEqual(['t2', 't3']);
    expect([...fake.col('plan_complaints').keys()]).toEqual(['pc1', 'pc2']);
    // 비회원 일정: 여행 끝 + 1개월 지난 것만. 회원·신고 걸린 것·아직인 것은 남김
    expect([...fake.col('plans').keys()]).toEqual(['g2', 'g3', 'g4', 'g5', 'g7', 'g8', 'g9', 'u1']);
    // 분쟁 보존 문의 3년 = 켜도 세기만
    expect(fake.col('external_inbox_cases').has('k1')).toBe(true);
  });

  it('운영자 11/22 대상: 기록·무료 신청(영수증 파일 포함)·중복 막기 칸·속도 제한', async () => {
    const fake = makeDb(seed());
    const { counts } = await run(fake, ENV);
    expect([...fake.col('intent_classifier_logs').keys()]).toEqual(['ic2']);
    expect([...fake.col('error_log').keys()]).toEqual(['el2']);
    // 무료 신청: 처리 + 1개월 지난 것만 문서·영수증 삭제. 처리 전·아직·영수증 위치가 이상한 것은 남김
    expect([...fake.col('pending_free_claims').keys()]).toEqual(['fc2', 'fc3', 'fc4', 'fc5']);
    expect(fake.writes.filter(w => w.startsWith('storage'))).toEqual([`storage delete ${BUCKET}/free_claims/claim_example_test/a.pdf`]);
    // 파일 먼저, 문서는 그 뒤
    expect(fake.writes.indexOf('delete pending_free_claims/fc1')).toBeGreaterThan(fake.writes.indexOf(`storage delete ${BUCKET}/free_claims/claim_example_test/a.pdf`));
    expect(counts.pending_free_claims).toMatchObject({ applied: 2, receiptFilesDeleted: 1 });
    // 중복 막기 기록: 문서·요청 지문은 남기고(늦은 재전송 = 409) 이메일·응답만 비움
    expect(fake.col('mood_booking_change_idempotency').get('mi1')).toEqual({
      action: 'approve', bookingId: 'm1', payloadHash: 'h', quoteId: 'q', status: 'completed',
      createdAt: kst('2026-10-01T00:00:00'), completedAt: kst('2026-10-01T00:00:00'), privacyRetention: { version: 1, scrubbedAtMs: NOW } });
    expect(fake.col('mood_booking_change_idempotency').get('mi2')).toHaveProperty('actorEmail');
    // 감사 기록·알림 대기열: 직원 이메일 칸만(사본 안 포함) 비우고 협력사 번호·금액·문서는 남김
    expect(fake.col('mood_booking_change_events').get('ev-old')).toEqual({
      type: 'booking_change_approved', bookingId: 'm9', clientId: 'client-1', oldAmountKRW: 100, newAmountKRW: 200,
      before: { price: 100, bookingChangeApproval: { status: 'approved' } }, after: { price: 200 }, createdAt: kst('2026-10-01T00:00:00'),
      privacyRetention: { version: 1, scrubbedAtMs: NOW } });
    expect(fake.col('mood_booking_change_events').get('ev-new')).toHaveProperty('actorEmail');
    expect(fake.col('mood_notification_outbox').get('ob1')).toEqual({ type: 'mood_booking_changed', bookingId: 'm9', clientId: 'client-1', status: 'pending',
      createdAt: kst('2026-10-01T00:00:00'), privacyRetention: { version: 1, scrubbedAtMs: NOW } });
    expect([...fake.col('chat_rate_limits').keys()]).toEqual(['u:user-2']);
    expect([...fake.col('preview_lead_rate_limits').keys()]).toEqual(['h2']);
    expect(fake.col('inquiry_rate_limits').size).toBe(0);
    expect(fake.col('inquiry_auto_ack_recipients').size).toBe(0);
  });

  it('보증금이 안 들어온 견적은 여행 마지막 날과 마지막으로 만진 날 가운데 늦은 날 + 1개월에 지우고, 돈을 받은 견적은 남긴다', async () => {
    const old = kst('2026-10-01T12:00:00');
    const quotes = () => ({ deposit_quotes: {
      due: { status: 'sent', updatedAtMs: old, days: [{ date: '2026-10-05' }] },
      later: { status: 'sent', updatedAtMs: old, days: [{ date: '2026-10-05' }, { date: '2027-03-02' }] },
      paid: { status: 'paid', updatedAtMs: old, days: [{ date: '2026-10-05' }] },
      done: { status: 'done', updatedAtMs: old, days: [{ date: '2026-10-05' }] },
      unpaid: { status: 'sent', pay: { state: 'open' }, updatedAtMs: old, days: [{ date: '2026-10-05' }] },
      unsettled: { status: 'canceled', pay: { state: 'review' }, updatedAtMs: old, days: [{ date: '2026-10-05' }] },
      fresh: { status: 'draft', updatedAtMs: NOW, days: [{ date: '2026-10-05' }] },
    } });
    const fake = makeDb(quotes());
    expect((await run(fake, ENV)).counts.deposit_quotes).toMatchObject({ applied: 2, notYet: 1, heldPaid: 3 });
    expect([...fake.col('deposit_quotes').keys()]).toEqual(['later', 'paid', 'done', 'unsettled', 'fresh']);
    // 지우는 바로 그때 운영자가 보증금을 적었다 → 남는다.
    const racing = makeDb(quotes());
    const db = { ...racing.db, runTransaction: async (fn: (tx: any) => Promise<unknown>) => {
      if (racing.col('deposit_quotes').has('due')) racing.col('deposit_quotes').set('due', { status: 'paid', updatedAtMs: NOW, days: [{ date: '2026-10-05' }] });
      return racing.db.runTransaction(fn);
    } };
    expect((await run({ ...racing, db } as typeof racing, ENV)).counts.deposit_quotes).toMatchObject({ heldChanged: 1, applied: 1 });
    expect(racing.col('deposit_quotes').get('due')).toMatchObject({ status: 'paid' });
  });

  it('어드민 삭제 사본: 지운 날 + 30일 지난 것만 지운다(운영자 12/3), 날짜 없는 것·신고 걸린 것은 남김', async () => {
    const audit = () => ({
      admin_delete_audit: {
        old: { planId: 'p1', deletedAt: ts('2026-10-01T10:00:00'), planSnapshot: { userEmail: 'buyer@example.test' } },
        held: { planId: 'p2', deletedAt: ts('2026-10-01T10:00:00') },
        recent: { planId: 'p3', deletedAt: ts('2026-11-10T10:00:00') },
        nodate: { planId: 'p4' },
      },
      plan_complaints: { pc: { planId: 'p2', status: 'open', createdAt: ts('2026-09-30T10:00:00') } },
    });
    expect((await run(makeDb(audit()))).counts.admin_delete_audit).toEqual({ due: 1, notYet: 1, noDate: 1, heldComplaint: 1 });
    const fake = makeDb(audit());
    const { counts } = await run(fake, ENV);
    expect(counts.admin_delete_audit).toMatchObject({ due: 1, applied: 1, heldComplaint: 1 });
    expect([...fake.col('admin_delete_audit').keys()]).toEqual(['held', 'recent', 'nodate']);
    // 신고 목록을 못 읽으면 때가 된 사본은 다 남긴다
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const blind = makeDb(audit(), { failOn: 'plan_complaints' });
    expect((await run(blind, ENV)).counts.admin_delete_audit).toEqual({ notYet: 1, noDate: 1, heldComplaintUnknown: 2 });
    expect(blind.col('admin_delete_audit').size).toBe(4);
    warn.mockRestore();
  });

  it('속도 제한 표는 전부 1일 뒤 지운다(처리방침 "속도 제한 기록 1~2일")', async () => {
    const fake = makeDb(Object.fromEntries(IP_RATE_LIMIT_COLLECTIONS.map((name: string) =>
      [name, { h: { count: 1, windowStartedAtMs: kst('2026-11-18T00:00:00'), lastSeenAtMs: kst('2026-11-18T00:00:00') } }])));
    const { counts } = await run(fake, ENV);
    for (const name of IP_RATE_LIMIT_COLLECTIONS) {
      expect(counts[name]).toEqual({ due: 1, applied: 1 });
      expect(fake.col(name).size).toBe(0);
    }
  });

  it('영수증 파일 지우기가 실패하면 신청 문서를 남긴다(다음 날 다시 찾게)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = makeDb(seed());
    fake.storage.fail = true;
    const result = await run(fake, ENV);
    expect(result).toMatchObject({ ok: false, code: 'RETENTION_REVIEW_REQUIRED' });
    expect(fake.col('pending_free_claims').has('fc1')).toBe(true);
    expect(fake.col('pending_free_claims').has('fc6')).toBe(false); // 영수증 없는 신청은 그대로 진행
    expect(result.counts.pending_free_claims).toMatchObject({ docError: 1, applied: 1 });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.test');
    warn.mockRestore();
  });

  it('우리 버킷을 모르면(프로젝트 설정 없음) 영수증 있는 신청은 하나도 안 지움', async () => {
    const fake = makeDb(seed());
    const result = await run(fake, { ...ENV, FIREBASE_PROJECT_ID: '' });
    expect(fake.col('pending_free_claims').has('fc1')).toBe(true);
    expect(result.counts.pending_free_claims).toMatchObject({ heldReceiptUnknown: 3 });
  });

  it('신고 목록을 못 읽으면 비회원 일정은 하나도 안 지움', async () => {
    const fake = makeDb(seed(), { failOn: 'plan_complaints' });
    const result = await run(fake, ENV);
    expect(result.counts.plans_guest).toEqual({ heldComplaintUnknown: 1 });
    expect(fake.col('plans').size).toBe(10);
  });

  it('협력사 예약 훑기가 실패하면 일정 메모도 안 지움', async () => {
    const fake = makeDb(seed(), { failOn: 'mood_bookings' });
    const result = await run(fake, ENV);
    expect(result.counts.mood_schedule_notes).toEqual({ heldMoodUnknown: 2 });
    expect(fake.col('mood_schedule_notes').size).toBe(3);
  });

  it('협력사 예약 훑기가 시간 몫에 걸려 멈춰도 일정 메모는 안 지움', async () => {
    // 2026-11-22 검토: 오류가 아니라 시간 몫으로 멈추면 다툼 날짜(m3 = 10/03)를 못 보고 메모를 지웠다.
    let t = 0;
    const fake = makeDb(seed());
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'mood_booking_change_events') return c;
      return { ...c, where: (f: string, op: string, v: unknown) => {
        // 예약마다 변경 이력 읽기 한 번 = 15초 → 첫 몫에서 m1 뒤 멈춤, 남은 시간(20초 ÷ 2)으로 다시 봐도 또 멈춤
        const q = c.where(f, op, v);
        return f === 'bookingId' ? { ...q, get: async () => { t += 15_000; return q.get(); } } : q;
      } };
    } };
    const result = await run(fake, ENV, { clock: () => t, db });
    expect(result.counts.mood_bookings).toHaveProperty('timedOut', 1); // 다시 봐도 또 멈춤 → 한 번만 셈
    expect(result.counts.mood_schedule_notes).toEqual({ heldMoodUnknown: 2 });
    expect(fake.col('mood_schedule_notes').size).toBe(3);
  });

  it('협력사 예약이 첫 몫에 멈춰도 남은 시간으로 다시 보고, 일정 메모도 다시 본다(11/23 운영 첫 셈)', async () => {
    const base = makeDb(seed());
    const baseline = await run(base, ENV);
    let t = 0;
    let slow = true;
    const fake = makeDb(seed());
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'mood_booking_change_events') return c;
      return { ...c, where: (f: string, op: string, v: unknown) => {
        const q = c.where(f, op, v); // 첫 변경 이력 읽기만 10초 → 첫 몫(약 1.25초)에서 멈춤
        return f === 'bookingId' ? { ...q, get: async () => { if (slow) { slow = false; t += 10_000; } return q.get(); } } : q;
      } };
    } };
    const result = await run(fake, ENV, { clock: () => t, db });
    expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', timedOut: false });
    expect(result.counts).toEqual(baseline.counts); // due 두 번 세지 않음, timedOut·heldMoodUnknown 없음
    expect(dump(fake.store)).toEqual(dump(base.store));
  });

  it('다시 돌려도 이미 비운 것은 다시 쓰지 않는다', async () => {
    const fake = makeDb(seed());
    await run(fake, ENV);
    fake.writes.length = 0;
    const second = await run(fake, ENV);
    expect(second.writes).toBe(0);
    expect(fake.writes).toEqual(['set privacy_retention_state/last']);
  });

  it(`하루 상한 ${DAILY_WRITE_CAP}건, 남은 것은 deferred`, async () => {
    const leads = Object.fromEntries(Array.from({ length: DAILY_WRITE_CAP + 5 }, (_, i) =>
      [`l${String(i).padStart(3, '0')}`, { lastSeenAtMs: kst('2026-09-01T00:00:00') + i }]));
    const fake = makeDb({ preview_leads: leads });
    const result = await run(fake, ENV);
    expect(result.writes).toBe(DAILY_WRITE_CAP);
    expect(result.counts.preview_leads).toEqual({ due: DAILY_WRITE_CAP + 5, applied: DAILY_WRITE_CAP, deferred: 5 });
    expect(fake.col('preview_leads').size).toBe(5);
  });

  it('PRIVACY_RETENTION_DELETE_ENABLED 가 정확히 "true" 가 아니면 세기만', async () => {
    for (const value of ['1', 'TRUE', 'yes', ' true']) {
      const result = await run(makeDb(seed()), { PRIVACY_RETENTION_DELETE_ENABLED: value });
      expect(result).toMatchObject({ mode: 'count', writes: 0 });
    }
  });
});

describe('날짜 경계 (한국 자정)', () => {
  const one = () => makeDb({ bookings: { b: { status: 'CONFIRMED', tourDate: '2026-10-20', tourEndDate: '2026-10-20', memo: 'm' } } });
  it('끝날 10/20 → 11/20 23:59:59 KST 에는 아직, 11/21 00:00 KST 부터', async () => {
    const early = await privacyRetentionSweepTask({ env: {}, now: () => kst('2026-11-20T23:59:59'), clock: () => 0, db: one().db } as never) as any;
    expect(early.counts.bookings).toEqual({ notYet: 1 });
    const onTime = await privacyRetentionSweepTask({ env: {}, now: () => kst('2026-11-21T00:00:00'), clock: () => 0, db: one().db } as never) as any;
    expect(onTime.counts.bookings).toEqual({ due: 1 });
  });

  // 기준 시각 10/21 00:30 KST = UTC 로는 10/20 — UTC 날짜로 세면 하루 일찍 지운다.
  const BASE = kst('2026-10-21T00:30:00');
  const RULES: [string, string, Data, string, Record<string, Record<string, Data>>?][] = [
    // 1개월: 정확히 한 달 되는 날(11/21)까지 남기고 11/22 0시(KST)부터
    ['intent_classifier_logs', 'intent_classifier_logs', { ts: new Date(BASE).toISOString(), email: 'e' }, '2026-11-22'],
    ['error_log', 'error_log', { createdAt: BASE }, '2026-11-22'],
    ['mood_booking_change_idempotency', 'mood_booking_change_idempotency', { status: 'completed', actorEmail: 'e', completedAt: BASE }, '2026-11-22'],
    ['pending_free_claims', 'pending_free_claims', { status: 'approved', reviewedAt: new Ts(BASE) }, '2026-11-22'],
    // 30일: 10/21 + 30일 = 11/20 까지 남기고 11/21 부터
    ['admin_delete_audit', 'admin_delete_audit', { deletedAt: new Ts(BASE) }, '2026-11-21'],
    ['cart_orders_unpaid', 'cart_orders', { status: 'created', createdAt: new Ts(BASE) }, '2026-11-22'],
    ['mood_booking_change_events_emails', 'mood_booking_change_events', { bookingId: 'mb', clientId: 'c', actorEmail: 'e', createdAt: BASE }, '2026-11-22', { mood_bookings: { mb: { status: 'confirmed', date: '2026-12-31' } } }],
    ['mood_notification_outbox_emails', 'mood_notification_outbox', { bookingId: 'mb', clientId: 'c', actorEmail: 'e', createdAt: BASE }, '2026-11-22', { mood_bookings: { mb: { status: 'confirmed', date: '2026-12-31' } } }],
    // 2일: 10/23 까지 남기고 10/24 부터 · 1일: 10/22 까지 남기고 10/23 부터
    ['chat_rate_limits', 'chat_rate_limits', { updatedAt: BASE }, '2026-10-24'],
    ['chat_rate_limits_daily', 'chat_rate_limits', { lastUpdated: BASE }, '2026-10-24'],
    ['inquiry_auto_ack_recipients', 'inquiry_auto_ack_recipients', { reservedAtMs: BASE }, '2026-10-24'],
    // 인스타그램 대화의 시각 기록: 마지막으로 바뀐 날 + 30일
    ['instagram_talks', 'instagram_talks', { updatedAtMs: BASE }, '2026-11-21'],
    // 장바구니에서 이미 낸 줄의 표: 마지막 주문 + 1년
    ['cart_checkouts', 'cart_checkouts', { orderID: 'O', paid: [], updatedAtMs: BASE }, '2027-10-22'],
    ...IP_RATE_LIMIT_COLLECTIONS.map((name: string): [string, string, Data, string] => [name, name, { count: 1, lastSeenAtMs: BASE }, '2026-10-23']),
  ];
  it.each(RULES)('%s: 전날 23:59:59 KST 에는 아직, %s 00:00 KST 부터', async (target, collection, data, from, extra = {}) => {
    const at = async (iso: string) => ((await privacyRetentionSweepTask({ env: {}, now: () => kst(iso), clock: () => 0,
      db: makeDb({ ...extra, [collection]: { x: data } }).db } as never)) as { counts: Record<string, unknown> }).counts[target];
    const dayBefore = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    expect(await at(`${dayBefore}T23:59:59`)).toEqual({ notYet: 1 });
    expect(await at(`${from}T00:00:00`)).toEqual({ due: 1 });
  });

  it('인스타그램 대화 기록: 지우려는 사이 바뀐 것과, 끝난 상담을 다시 연 새 글을 기억하는 것은 남긴다', async () => {
    const old = { updatedAtMs: kst('2026-10-01T00:00:00') };
    const before = { ids: ['m'], revision: 5, record: { status: 'closed' } };
    const make = () => makeDb({ instagram_talks: { quiet: { ...old }, busy: { ...old }, reopened: { ...old, before }, closedAgain: { ...old, before } },
      external_inbox_cases: { reopened: { status: 'open', revision: 5 }, closedAgain: { status: 'closed', revision: 6 } } });
    const fake = make();
    const db = { ...fake.db, runTransaction: async (fn: (tx: any) => Promise<unknown>) => {
      if (fake.col('instagram_talks').get('busy')!.updatedAtMs === old.updatedAtMs) fake.col('instagram_talks').set('busy', { updatedAtMs: NOW });
      return fake.db.runTransaction(fn);
    } };
    const result = await run(fake, { PRIVACY_RETENTION_DELETE_ENABLED: 'true' }, { db });
    expect([...fake.col('instagram_talks').keys()].sort()).toEqual(['busy', 'reopened']);
    expect(result.counts.instagram_talks).toMatchObject({ due: 4, applied: 2, heldChanged: 1, heldOpenCase: 1 });
    // 지우지 않고 남긴 것은 하루 상한을 쓰지 않는다.
    expect(result.writes).toBe(2);
  });

  it('300건 넘게도 끝까지 넘겨 센다', async () => {
    const leads = Object.fromEntries(Array.from({ length: 305 }, (_, i) => [`l${String(i).padStart(3, '0')}`, { lastSeenAtMs: kst('2026-09-01T00:00:00') + i }]));
    const result = await run(makeDb({ preview_leads: leads }));
    expect(result.counts.preview_leads).toEqual({ due: 305 });
  });

  it('칸 타입이 다르면(숫자 vs Timestamp) 범위에 안 잡힌다 — 쿼리 값 타입 확인용', async () => {
    const fake = makeDb({ preview_leads: { bad: { lastSeenAtMs: ts('2026-09-01T00:00:00') } } });
    expect((await run(fake)).counts.preview_leads).toBeUndefined();
  });
});

describe('구글 시트 (운영에서만)', () => {
  // 시트는 날짜 칸을 숫자(1899-12-30 부터 센 날)로 돌려준다(UNFORMATTED_VALUE). 글자로 남은 날짜도 읽는다.
  const serial = (ymd: string) => (Date.parse(`${ymd}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000;
  const bookingRows = [
    ['예약일시', '고객명', '이메일', '전화번호', '상품', '투어날짜', '출발지', '도착지'],
    ['2026. 8. 30.', 'Name', 'b@example.test', '+82', 'tour', serial('2026-09-01'), 'Test Hotel', 'Airport', 2, '', 100, '', '', 'P1', '확정', '', '', 'memo'],
    ['2026. 11. 1.', 'Name', 'b@example.test', '+82', 'tour', '2026. 11. 10', 'Hotel'],
    ['2026. 8. 30.', 'Name', 'b@example.test', '', 'tour', '2026-09-01'],
  ];
  const leadRows = [
    ['시각', '이메일', '이름', '지역', '취향', '인원', '일정'],
    ['2026-09-10T03:00:00.000Z', 'lead@example.test', 'Lead Name', 'Seoul', 'food', 2, 'Plan: p1'], // 9/10 KST → 10/11 부터
    ['2026-11-15T00:00:00.000Z', 'lead@example.test', 'Lead Name', 'Busan', 'cafe', 1, 'Plan: p2'], // 아직
    ['2026-11', '', '', 'Jeju', 'nature', 3, ''], // 새 꼴 = 이미 동향만
    ['2026-09', 'old@example.test', '', 'Seoul', 'food', 2, ''], // 달만 있고 이메일 남음 → 9/30 기준
  ];
  const sheets = () => ({
    BOOKING_SHEET_TRIP_COLUMNS: { D: 3, G: 6, H: 7, R: 17 },
    LEADS_IDENTIFYING_COLUMNS: { B: 1, C: 2, G: 6 },
    readRetentionSheetRows: vi.fn(async (tab: string) => (tab === 'bookings' ? bookingRows : leadRows)),
    writeRetentionSheetCells: vi.fn(async () => undefined),
  });
  const PROD_ON = { VERCEL_ENV: 'production', PRIVACY_RETENTION_DELETE_ENABLED: 'true' };

  it('예약 장부: 기간 지난 줄의 여행 준비 칸만 비움(이름·이메일·금액·거래번호 열은 그대로)', async () => {
    const api = sheets();
    const result = await run(makeDb(), PROD_ON, { sheets: api });
    expect(api.writeRetentionSheetCells).toHaveBeenCalledWith('bookings', [
      { row: 2, column: 'D', value: '' }, { row: 2, column: 'G', value: '' }, { row: 2, column: 'H', value: '' }, { row: 2, column: 'R', value: '' }]);
    expect(result.counts.sheet_bookings).toEqual({ due: 1, applied: 1, notYet: 1, alreadyClean: 1 });
  });

  it('예약 장부: 손님이 날짜를 뒤로 옮긴 예약은 장부 날짜가 지나도 예약 문서 날짜까지 남김', async () => {
    const api = { ...sheets(), readRetentionSheetRows: vi.fn(async (tab: string) => (tab === 'bookings' ? [
      bookingRows[0],
      ['2026. 8. 30.', 'Name', 'b@example.test', '+82', 'tour', '2026-09-01', 'Hotel', '', '', '', '', '', '', 'P-moved'],
      ['2026. 8. 30.', 'Name', 'b@example.test', '+82', 'tour', '2026-09-01', 'Hotel', '', '', '', '', '', '', 'P-old'],
    ] : [])) };
    const fake = makeDb({ bookings: {
      'P-moved': { status: 'CONFIRMED', tourDate: '2026-12-20', tourEndDate: '2026-12-20' }, // 문서 번호 = 주문 번호
      'doc-x': { status: 'CONFIRMED', orderID: 'P-old', tourDate: '2026-09-01', tourEndDate: '2026-09-01' }, // orderID 칸으로 찾음
    } });
    const result = await run(fake, PROD_ON, { sheets: api });
    expect(api.writeRetentionSheetCells).toHaveBeenCalledWith('bookings', [{ row: 3, column: 'D', value: '' }, { row: 3, column: 'G', value: '' }]);
    expect(result.counts.sheet_bookings).toEqual({ heldBookingNotDue: 1, due: 1, applied: 1 });
  });

  it('예약 장부: 환불이 끝나지 않은 예약의 줄은 날짜가 지나도 남김', async () => {
    const api = { ...sheets(), readRetentionSheetRows: vi.fn(async (tab: string) => (tab === 'bookings' ? [
      bookingRows[0],
      ['2026. 8. 30.', 'Name', 'b@example.test', '+82', 'tour', '2026-09-01', 'Hotel', '', '', '', '', '', '', 'P-refund'],
    ] : [])) };
    const fake = makeDb({ bookings: {
      'P-refund': { status: 'REFUND_UNKNOWN', tourDate: '2026-09-01', tourEndDate: '2026-09-01' },
    } });
    const result = await run(fake, PROD_ON, { sheets: api });
    expect(api.writeRetentionSheetCells).not.toHaveBeenCalled();
    expect(result.counts.sheet_bookings).toEqual({ heldStatus: 1 });
  });

  it('Leads: 줄은 남기고 이메일·이름·일정 번호를 비우고 시각을 달로', async () => {
    const api = sheets();
    const result = await run(makeDb(), PROD_ON, { sheets: api });
    expect(api.writeRetentionSheetCells).toHaveBeenCalledWith('leads', [
      { row: 2, column: 'A', value: '2026-09' }, { row: 2, column: 'B', value: '' }, { row: 2, column: 'C', value: '' }, { row: 2, column: 'G', value: '' },
      { row: 5, column: 'B', value: '' }]);
    expect(result.counts.sheet_leads).toEqual({ due: 2, applied: 2, notYet: 1, alreadyClean: 1 });
  });

  it('읽은 뒤 누가 줄을 옮기면(정렬·삭제) 그 줄은 오늘 건너뜀', async () => {
    const moved = [bookingRows[0], bookingRows[3], bookingRows[1], bookingRows[2]]; // 2번 줄 자리에 다른 예약
    const reads = [bookingRows, moved];
    const api = { ...sheets(), readRetentionSheetRows: vi.fn(async (tab: string) => (tab === 'bookings' ? reads.shift() : [])) };
    const result = await run(makeDb(), PROD_ON, { sheets: api });
    expect(api.writeRetentionSheetCells).not.toHaveBeenCalled();
    expect(result.counts.sheet_bookings).toMatchObject({ due: 1, heldRowChanged: 1 });
    expect(result.counts.sheet_bookings).not.toHaveProperty('applied');
  });

  it('운영 + 꺼짐: 읽기만', async () => {
    const api = sheets();
    const result = await run(makeDb(), { VERCEL_ENV: 'production' }, { sheets: api });
    expect(api.writeRetentionSheetCells).not.toHaveBeenCalled();
    expect(result.counts.sheet_bookings).toEqual({ due: 1, notYet: 1, alreadyClean: 1 });
    expect(result.counts.sheet_leads).toEqual({ due: 2, notYet: 1, alreadyClean: 1 });
    expect(JSON.stringify(result)).not.toContain('example.test');
  });

  it('Leads 탭이 없으면 tabMissing(오류 아님) · 다른 읽기 실패는 코드와 함께 오류', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = (leadsError: Record<string, unknown>) => ({ ...sheets(), readRetentionSheetRows: vi.fn(async (tab: string) => {
      if (tab === 'leads') throw Object.assign(new Error(String(leadsError.code)), leadsError);
      return bookingRows;
    }) });
    const missing = await run(makeDb(), { VERCEL_ENV: 'production' }, { sheets: failing({ code: 'SHEETS_READ_400', tabMissing: true }) });
    expect(missing).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', counts: { sheet_leads: { tabMissing: 1 } } });
    const denied = await run(makeDb(), { VERCEL_ENV: 'production' }, { sheets: failing({ code: 'SHEETS_READ_403', tabMissing: false }) });
    expect(denied).toMatchObject({ ok: false, code: 'RETENTION_REVIEW_REQUIRED', counts: { sheet_leads: { error: 1 } } });
    expect(warn).toHaveBeenCalledWith('[privacy-retention] target failed:', 'sheet_leads', 'SHEETS_READ_403');
    warn.mockRestore();
  });

  it('미리보기: 읽지도 않음 / 시트 설정 없음: skipped 로 넘어감', async () => {
    const api = sheets();
    await run(makeDb(), { VERCEL_ENV: 'preview', PRIVACY_RETENTION_DELETE_ENABLED: 'true' }, { sheets: api });
    expect(api.readRetentionSheetRows).not.toHaveBeenCalled();
    const skipped = { ...sheets(), readRetentionSheetRows: vi.fn(async () => { throw Object.assign(new Error('missing'), { skipped: true }); }) };
    const result = await run(makeDb(), { VERCEL_ENV: 'production' }, { sheets: skipped });
    expect(result).toMatchObject({ ok: true, counts: { sheet_bookings: { skipped: 1 }, sheet_leads: { skipped: 1 } } });
  });
});

describe('실패·시간·인증', () => {
  it('한 곳이 실패해도 나머지는 돌고, 로그에 오류 글(손님 값)을 남기지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = makeDb(seed(), { failOn: 'cart_orders' });
    const result = await run(fake, { PRIVACY_RETENTION_DELETE_ENABLED: 'true' });
    expect(result).toMatchObject({ ok: false, code: 'RETENTION_REVIEW_REQUIRED', counts: { cart_orders: { error: 1 } } });
    expect(fake.col('preview_leads').has('l1')).toBe(false); // 뒤 대상은 계속 돎
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.test');
    warn.mockRestore();
  });

  it('문서 하나가 오류를 내도 그 대상의 나머지는 계속 보고, 오류 글은 남기지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = seed();
    data.bookings['b-bad'] = { tourDate: '2026-09-02', get status(): string { throw new Error('bad doc secret@example.test'); } } as never;
    const fake = makeDb(data);
    const result = await run(fake, { PRIVACY_RETENTION_DELETE_ENABLED: 'true' });
    expect(result).toMatchObject({ ok: false, code: 'RETENTION_REVIEW_REQUIRED' });
    expect(result.counts.bookings).toMatchObject({ docError: 1, applied: 2 }); // b-old·b-snap 은 그대로 비움
    expect(fake.col('bookings').get('b-old')).not.toHaveProperty('memo');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.test');
    warn.mockRestore();
  });

  it('앞 대상이 시간을 다 써도 뒤 대상은 자기 몫으로 센다', async () => {
    let t = 0;
    const fake = makeDb(seed());
    // 예약 훑기의 결제 스냅샷 읽기 한 번 = 20초(느린 읽기). 첫 읽기 뒤 자기 몫을 넘기고, 남은 시간으로 다시 봐도 또 넘김.
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'paypal_order_snapshots') return c;
      return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => { if (['b-noend', 'P-snap'].includes(id)) t += 20_000; return r.get(); } }; } };
    } };
    const result = await privacyRetentionSweepTask({ env: {}, now: () => NOW, clock: () => t, db } as never) as any;
    expect(result).toMatchObject({ ok: true, code: 'RETENTION_PARTIAL', timedOut: true });
    expect(result.counts.bookings).toHaveProperty('timedOut', 1);
    expect(result.counts.plans_guest).toEqual({ due: 2, heldComplaint: 1, heldPaid: 3, notYet: 3, member: 1 });
    expect(result.counts.pending_bookings_unverified).toEqual({ due: 2, notYet: 1, noDate: 1, heldPaymentSeen: 1 });
  });

  it('예약이 첫 몫에 멈추면 남은 시간으로 다시 본다 — 첫 번에 한 쓰기(applied)는 남기고 due 는 한 번만', async () => {
    const DEL = { PRIVACY_RETENTION_DELETE_ENABLED: 'true' };
    const base = makeDb(seed());
    const baseline = await run(base, DEL);
    let t = 0;
    let slow = true;
    const fake = makeDb(seed());
    // b-old 를 비운 뒤 b-noend 의 결제 스냅샷 읽기만 10초 → 첫 몫에서 멈춤(b-snap 은 못 봄)
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'paypal_order_snapshots') return c;
      return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => { if (slow) { slow = false; t += 10_000; } return r.get(); } }; } };
    } };
    const result = await run(fake, DEL, { clock: () => t, db });
    expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', timedOut: false, writes: baseline.writes });
    // 다시 볼 때 멈춘 곳(b-noend) 뒤부터 이어 본다(Astra 30) — b-old 를 다시 세지 않아 셈이 한 번에 끝낸 것과 같다
    expect(result.counts.bookings).toEqual(baseline.counts.bookings);
    expect(result.counts.bookings.applied).toBe(baseline.counts.bookings.applied);
    expect(dataOnly(fake.store)).toEqual(dataOnly(base.store));
  });

  it('이어 보는 대상은 남은 시간이 첫 몫보다 짧아도 멈춘 곳부터 다시 봐서 끝낸다 (Astra 31 — 처음부터 보는 장부는 새 시험이 봄)', async () => {
    const baseline = await run(makeDb(seed()));
    let t = 0;
    const fake = makeDb(seed());
    // 첫 스냅샷 읽기에서 34초 → 개인정보 몫(35초)이 1초 남음 = 첫 몫(약 1.25초)보다 짧음
    let slow = true;
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'paypal_order_snapshots') return c;
      return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => { if (slow) { slow = false; t += 34_000; } return r.get(); } }; } };
    } };
    const result = await run(fake, {}, { clock: () => t, db });
    expect(result).toMatchObject({ code: 'RETENTION_COMPLETED', timedOut: false });
    expect(result.counts.bookings).toEqual(baseline.counts.bookings); // 남은 1초로 멈춘 곳 뒤부터 끝까지 — 두 번 세지 않음
  });

  it('장바구니를 다시 보면 결제 전 장바구니 셈(cart_orders_unpaid)도 한 번만 (검토 B-1)', async () => {
    const baseline = await run(makeDb(seed()));
    let t = 0;
    let slow = true;
    const fake = makeDb(seed());
    // c2 를 센 뒤 c3 의 결제 시도 기록 읽기만 10초 → 장바구니 첫 몫에서 c4 전에 멈춤
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'used_paypal_orders') return c;
      return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => { if (slow && id === 'c3') { slow = false; t += 10_000; } return r.get(); } }; } };
    } };
    const result = await run(fake, {}, { clock: () => t, db });
    expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED' });
    expect(result.counts.cart_orders_unpaid).toEqual(baseline.counts.cart_orders_unpaid);
    expect(result.counts).toEqual(baseline.counts);
  });

  it('다시 볼지 견줄 때 멈춘 대상의 첫 몫만 본다 — 뒤에서 큰 몫을 받은 일정 메모는 빼고 (검토 B-2)', async () => {
    const baseline = await run(makeDb(seed()));
    let t = 0;
    let moodSlow = true;
    let lateSlow = true;
    const fake = makeDb(seed());
    // 쿼리 사슬 끝 get 을 느리게
    type Chain = { [k: string]: (...args: unknown[]) => unknown };
    const slowChain = (q: Chain, onGet: () => void): Chain => ({ ...q,
      where: (...a) => slowChain(q.where(...a) as Chain, onGet), orderBy: (...a) => slowChain(q.orderBy(...a) as Chain, onGet),
      limit: (...a) => slowChain(q.limit(...a) as Chain, onGet), startAfter: (...a) => slowChain(q.startAfter(...a) as Chain, onGet),
      get: async () => { onGet(); return q.get(); } });
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      // 협력사 예약: 첫 변경 이력 읽기 5초 → 첫 몫(35 ÷ 22 ≈ 1.6초)에서 멈춤. 일정 메모는 그 뒤 30 ÷ 9 ≈ 3.3초 몫을 받음(대상 29개 기준 — 대상을 늘리면 다시 셀 것).
      if (name === 'mood_booking_change_events') return slowChain(c, () => { if (moodSlow) { moodSlow = false; t += 5_000; } });
      // 맨 뒤 오류 기록 읽기 24초 → 다시 볼 몫 = (35 − 29) ÷ 2 = 3초: 협력사 예약 첫 몫보다 길고 일정 메모 첫 몫보다 짧음
      if (name === 'error_log') return slowChain(c, () => { if (lateSlow) { lateSlow = false; t += 24_000; } });
      return c;
    } };
    const result = await run(fake, {}, { clock: () => t, db });
    expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', timedOut: false });
    expect(result.counts.mood_schedule_notes).toEqual(baseline.counts.mood_schedule_notes); // heldMoodUnknown 아님
    expect(result.counts.mood_bookings).toEqual(baseline.counts.mood_bookings);
  });

  it('첫 번에 문서 오류가 난 대상은 다시 볼 때 멈춘 곳부터 이어 보고 첫 번 오류를 그대로 둔다 (검토 B-3 · Astra 30)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = seed();
    data.bookings['b-a0'] = { status: 'CONFIRMED', tourDate: '2026-08-01', memo: 'm' }; // 끝날 없음 → 결제 스냅샷 읽음
    data.bookings['b-bad'] = { tourDate: '2026-09-02', get status(): string { throw new Error('bad doc secret@example.test'); } } as never;
    let t = 0;
    let reads = 0;
    const fake = makeDb(data);
    // 예약 훑기의 스냅샷 읽기: 첫 번 b-a0 빠름 → b-noend 10초(멈춤, b-bad 는 이미 오류) → 다시 볼 때 b-a0 30초(b-bad 전에 또 멈춤)
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'paypal_order_snapshots') return c;
      return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => {
        if (['b-a0', 'b-noend'].includes(id)) { reads += 1; if (reads === 2) t += 10_000; if (reads === 3) t += 30_000; }
        return r.get();
      } }; } };
    } };
    const result = await run(fake, {}, { clock: () => t, db });
    expect(reads).toBe(2); // 다시 볼 때 b-a0 을 다시 읽지 않는다(b-noend 뒤부터)
    expect(result).toMatchObject({ ok: false, code: 'RETENTION_REVIEW_REQUIRED', timedOut: false });
    expect(result.counts.bookings).toMatchObject({ docError: 1 });
    expect(result.counts.bookings).not.toHaveProperty('timedOut');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.test');
    warn.mockRestore();
  });

  it('시간 예산을 넘기면 멈추고 PARTIAL', async () => {
    const clock = vi.fn().mockReturnValueOnce(0).mockReturnValue(100_000);
    const fake = makeDb(seed());
    const result = await privacyRetentionSweepTask({ env: { PRIVACY_RETENTION_DELETE_ENABLED: 'true' }, now: () => NOW, clock, db: fake.db } as never) as any;
    expect(result).toMatchObject({ ok: true, code: 'RETENTION_PARTIAL', timedOut: true, writes: 0 });
  });

  it('시계가 이상하면 아무것도 안 함', async () => {
    const fake = makeDb(seed());
    expect(await privacyRetentionSweepTask({ env: {}, now: () => NaN, db: fake.db } as never)).toEqual({ ok: false, code: 'RETENTION_CLOCK_INVALID' });
    expect(fake.writes).toEqual([]);
  });

  it('인증 없으면 401, DB 안 건드림', async () => {
    const res: any = { headers: {}, setHeader(k: string, v: string) { this.headers[k] = v; }, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } };
    await handler({ headers: {} } as never, res);
    expect(res.code).toBe(401);
    expect(res.body).toEqual({ ok: false, code: 'AUTH_REQUIRED' });
    expect(res.headers['Cache-Control']).toBe('no-store');
  });
});

describe('속도 제한 표 목록 = api/ 의 실제 호출과 같음', () => {
  // 처리방침에 "속도 제한 기록 1~2일"이라 적으므로, 빠진 표가 하나라도 있으면 약속이 틀어진다.
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.js') ? [join(dir, entry.name)] : []);
  const used = new Set<string>();
  for (const file of files(join(__dirname, '../../api'))) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/collection:\s*'([a-z0-9_]*rate_limits)'/g)) used.add(m[1]);
    for (const m of text.matchAll(/collection\('([a-z0-9_]*rate_limits)'\)/g)) used.add(m[1]);
  }
  it('쓰는 표는 모두 목록에 있고(대화 표는 따로), 목록에 쓰지 않는 표는 없다', () => {
    used.delete('chat_rate_limits'); // 문서 꼴이 달라 lowPriorityTargets 에서 따로(updatedAt·lastUpdated) 지운다
    // 무료 신청을 닫아(11/22) 더 안 쓰지만 남은 문서를 지우려고 목록에 둔 것
    const retired = ['claim_notify_rate_limits'];
    for (const name of retired) expect(used.has(name)).toBe(false);
    expect([...used].sort()).toEqual(IP_RATE_LIMIT_COLLECTIONS.filter((name: string) => !retired.includes(name)).sort());
  });
});

describe('속도 제한 표 = 따로 센 상한·시간 (운영자 11/22)', () => {
  const DEL = { PRIVACY_RETENTION_DELETE_ENABLED: 'true' };
  const old = kst('2026-11-01T00:00:00');
  const many = (n: number, field = 'lastSeenAtMs') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`r${String(i).padStart(4, '0')}`, { count: 1, [field]: old + i }]));

  it('개인정보 하루 200건이 다 차도 속도 제한 표는 지운다', async () => {
    const leads = Object.fromEntries(Array.from({ length: DAILY_WRITE_CAP + 5 }, (_, i) => [`l${i}`, { lastSeenAtMs: kst('2026-09-01T00:00:00') + i }]));
    const fake = makeDb({ preview_leads: leads, preview_lead_rate_limits: many(3) });
    const result = await run(fake, DEL);
    expect(result).toMatchObject({ writes: DAILY_WRITE_CAP, rateLimitWrites: 3 });
    expect(result.counts.preview_leads).toMatchObject({ applied: DAILY_WRITE_CAP, deferred: 5 });
    expect(result.counts.preview_lead_rate_limits).toEqual({ due: 3, applied: 3 });
    expect(fake.col('preview_lead_rate_limits').size).toBe(0);
  });

  it(`속도 제한 하루 상한 ${RATE_LIMIT_DAILY_CAP}건, 남은 것은 deferred · 개인정보 상한은 안 씀`, async () => {
    const fake = makeDb({ quick_plan_rate_limits: many(RATE_LIMIT_DAILY_CAP + 5) });
    const result = await run(fake, DEL);
    expect(result).toMatchObject({ writes: 0, rateLimitWrites: RATE_LIMIT_DAILY_CAP });
    expect(result.counts.quick_plan_rate_limits).toEqual({ due: RATE_LIMIT_DAILY_CAP + 5, applied: RATE_LIMIT_DAILY_CAP, deferred: 5 });
    expect(fake.col('quick_plan_rate_limits').size).toBe(5);
  });

  it('스위치 꺼지면 속도 제한 표도 세기만', async () => {
    const fake = makeDb({ quick_plan_rate_limits: many(4) });
    const result = await run(fake);
    expect(result).toMatchObject({ mode: 'count', writes: 0, rateLimitWrites: 0 });
    expect(result.counts.quick_plan_rate_limits).toEqual({ due: 4 });
    expect(fake.writes).toEqual(['set privacy_retention_state/last']);
  });

  it('개인정보 대상은 35초에서 멈추고, 속도 제한 표는 남은 시간(45초까지)으로 센다', async () => {
    let t = 0;
    let slow = true;
    const fake = makeDb({ ...seed(), quick_plan_rate_limits: many(2) });
    // 첫 결제 스냅샷 읽기 한 번만 36초 → 개인정보 대상 몫(35초)을 넘김
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'paypal_order_snapshots') return c;
      return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => { if (slow) { slow = false; t += 36_000; } return r.get(); } }; } };
    } };
    const result = await run(fake, DEL, { clock: () => t, db });
    expect(result.timedOut).toBe(true);
    expect(result.counts.preview_leads).toEqual({ timedOut: 1 }); // 개인정보 대상 = 35초 넘으면 멈춤
    expect(result.counts.quick_plan_rate_limits).toEqual({ due: 2, applied: 2 });
    expect(result.counts.preview_lead_rate_limits).toMatchObject({ due: 1, applied: 1 });
  });

  it('묶음 삭제가 실패하면 그 묶음은 남김(docError)', async () => {
    const fake = makeDb({ quick_plan_rate_limits: many(3) }, { failBatch: true });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await run(fake, DEL);
    expect(result).toMatchObject({ ok: false, code: 'RETENTION_REVIEW_REQUIRED', rateLimitWrites: 0 }); // 못 지운 것은 상한에서 되돌림
    expect(result.counts.quick_plan_rate_limits).toMatchObject({ due: 3, docError: 1 });
    expect(fake.col('quick_plan_rate_limits').size).toBe(3);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.test');
    warn.mockRestore();
  });
});

describe('변경 기록 직원 이메일 — 다툼 처리 중이면 남김 (운영자 11/22)', () => {
  const DEL = { PRIVACY_RETENTION_DELETE_ENABLED: 'true' };
  const T = 'mood_booking_change_events_emails';
  const event = (bookingId: unknown, createdAt = kst('2026-10-01T00:00:00')) => ({ type: 'booking_change_approved', bookingId, clientId: 'client-1', actorEmail: 'staff@example.test', oldAmountKRW: 1, createdAt });

  it('정산·변경 다툼이 처리 중이면 이메일 남김', async () => {
    const fake = makeDb({
      mood_bookings: { s1: { status: 'completed', date: '2026-12-31', settlementApproval: { status: 'changes_requested' } },
        s2: { status: 'confirmed', date: '2026-12-31', bookingChangeApproval: { status: 'awaiting_mood' } } },
      mood_booking_change_events: { a: event('s1'), b: event('s2') },
    });
    const result = await run(fake, DEL);
    expect(result.counts[T]).toEqual({ heldDispute: 2 });
    expect(fake.col('mood_booking_change_events').get('a')).toHaveProperty('actorEmail');
    expect(fake.col('mood_booking_change_events').get('b')).toHaveProperty('actorEmail');
  });

  it('다툼이 끝났으면 변경 마친 날·다툼 끝난 날 중 늦은 날 + 1개월 (KST 경계)', async () => {
    // 변경 = 10/21 00:30, 다툼 끝 = 10/26 00:30 KST(UTC 로는 10/25 — UTC 날짜로 세면 하루 일찍 비운다)
    // → 11/26 까지 남기고 11/27 0시부터
    const data = {
      mood_bookings: { d1: { status: 'completed', date: '2026-12-31', settlementApproval: { status: 'approved', approvedAt: kst('2026-10-26T00:30:00') } } },
      mood_booking_change_events: { x: event('d1', kst('2026-10-21T00:30:00')) },
    };
    const at = async (iso: string) => ((await privacyRetentionSweepTask({ env: {}, now: () => kst(iso), clock: () => 0, db: makeDb(data).db } as never)) as { counts: Record<string, unknown> }).counts[T];
    expect(await at('2026-11-21T23:59:59')).toEqual({ notYet: 1 });
    expect(await at('2026-11-22T00:00:00')).toEqual({ notYetDispute: 1 });
    expect(await at('2026-11-26T23:59:59')).toEqual({ notYetDispute: 1 });
    expect(await at('2026-11-27T00:00:00')).toEqual({ due: 1 });
  });

  it('예약을 모르거나 다툼 끝난 시각을 모르면 남김', async () => {
    const fake = makeDb({
      mood_bookings: { u1: { status: 'completed', date: '2026-12-31', bookingChangeApproval: { status: 'approved' } } },
      mood_booking_change_events: { nobook: event(undefined), gone: event('missing'), slash: event('a/b'), unknown: event('u1') },
    });
    const result = await run(fake, DEL);
    expect(result.counts[T]).toEqual({ heldBookingUnknown: 3, heldDisputeDateUnknown: 1 });
    expect(fake.writes).toEqual(['set privacy_retention_state/last']);
  });

  it('예약 읽기가 실패하면 남김(docError)', async () => {
    const fake = makeDb({ mood_bookings: { s1: { status: 'completed', date: '2026-12-31' } }, mood_booking_change_events: { a: event('s1') } });
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'mood_bookings') return c;
      return { ...c, doc: () => ({ get: async () => { throw new Error('read boom secret@example.test'); } }) };
    } };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await run(fake, DEL, { db });
    expect(result).toMatchObject({ ok: false });
    expect(result.counts[T]).toEqual({ docError: 1 });
    expect(fake.col('mood_booking_change_events').get('a')).toHaveProperty('actorEmail');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.test');
    warn.mockRestore();
  });

  it('예약 읽기가 시간 몫에 걸리면 남김', async () => {
    let t = 0;
    const fake = makeDb({ mood_bookings: { s1: { status: 'completed', date: '2026-12-31' }, s2: { status: 'completed', date: '2026-12-31' } },
      mood_booking_change_events: { a: event('s1'), b: event('s2', kst('2026-10-02T00:00:00')) } });
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'mood_bookings') return c;
      // 읽기 한 번 = 20초 → 첫 몫에서도, 남은 시간으로 다시 볼 때도 걸림
      return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => { t += 20_000; return r.get(); } }; } };
    } };
    const result = await run(fake, DEL, { clock: () => t, db });
    expect(result.counts[T]).toMatchObject({ due: 1, deferred: 1, timedOut: 1 });
    expect(fake.col('mood_booking_change_events').get('a')).toHaveProperty('actorEmail');
    expect(fake.col('mood_booking_change_events').get('b')).toHaveProperty('actorEmail');
  });
});

describe('날짜 없는 AI 플래너 결제 = 결제일 + 180일에 비움 (운영자 11/24 "가")', () => {
  // NOW = 11/21 04:41 KST → 결제일 + 180일이 지난 것 = 5/24 이전 결제.
  const DEL = { PRIVACY_RETENTION_DELETE_ENABLED: 'true' };
  const PROD_ON = { VERCEL_ENV: 'production', PRIVACY_RETENTION_DELETE_ENABLED: 'true' };
  // 상품 이름 = 플래너 결제 화면이 보내는 꼴(PurchaseSection 'ai-planner-full').
  const planner = (paid: string) => ({ status: 'CONFIRMED', productType: 'ai-planner-full', tourDate: '', memo: 'm', itineraryData: { days: 1 }, createdAt: ts(paid) });
  const lock = (product: string, paid: string) => ({ createdAtMs: kst(paid), finalized: true, intent: { body: { product, tourDate: '', memo: 'm' } } });
  const review = (paid: string) => ({ createdAt: ts(paid), resolvedAt: ts('2026-05-02T10:00:00'), bookingPayload: { productType: 'ai-planner-full', tourDate: '', memo: 'm' } });
  const data = () => ({
    bookings: {
      'P-old': planner('2026-05-01T10:00:00'),
      'P-new': planner('2026-10-01T10:00:00'),
      'P-dated': { ...planner('2026-08-20T10:00:00'), tourDate: '2026-09-01', tourEndDate: '2026-09-01' }, // 여행 끝 + 1개월 지남, 결제 180일 아직
      'P-tour': { ...planner('2026-05-01T10:00:00'), productType: 'private_tour' }, // 다른 상품 = 전처럼 남김
    },
    used_paypal_orders: {
      'P-old': lock('ai-planner-full', '2026-05-01T09:59:00'),
      'P-new': lock('ai-planner-full', '2026-10-01T09:59:00'),
      'P-orphan': lock('ai-planner-full', '2026-05-01T09:59:00'), // 예약 문서 없음 → 사본의 상품·만든 시각
      'P-tour-orphan': lock('private_tour', '2026-05-01T09:59:00'),
    },
    // 결제 검토 사본(해결됨, 예약 문서 없음) — 상품 = bookingPayload.productType, 만든 시각 = Timestamp
    payment_reviews: { 'R-old': review('2026-05-01T09:59:00'), 'R-new': { ...review('2026-10-01T09:59:00'), resolvedAt: ts('2026-10-02T10:00:00') } },
  });

  it('예약: 결제 180일 지난 것만 메모·일정을 비우고, 결제 칸·상품·결제 시각은 남김', async () => {
    const fake = makeDb(data());
    const result = await run(fake, DEL);
    const old = fake.col('bookings').get('P-old')!;
    expect(old).not.toHaveProperty('memo');
    expect(old).not.toHaveProperty('itineraryData');
    expect(old).toMatchObject({ status: 'CONFIRMED', productType: 'ai-planner-full', tourDate: '' });
    expect(old.createdAt).toBeInstanceOf(Ts);
    for (const id of ['P-new', 'P-dated', 'P-tour']) expect(fake.col('bookings').get(id)).toHaveProperty('memo', 'm');
    expect(result.counts.bookings).toEqual({ due: 1, applied: 1, heldPaid: 2, noDate: 1 });
  });

  it('결제 기록 사본도 예약을 따라가고, 예약 문서가 없으면 사본의 상품·만든 시각으로 본다', async () => {
    const fake = makeDb(data());
    const result = await run(fake, DEL);
    for (const id of ['P-old', 'P-orphan']) expect(fake.col('used_paypal_orders').get(id)).not.toHaveProperty('intent.body.memo');
    for (const id of ['P-new', 'P-tour-orphan']) expect(fake.col('used_paypal_orders').get(id)).toHaveProperty('intent.body.memo', 'm');
    expect(result.counts.used_paypal_orders).toEqual({ due: 2, applied: 2, heldPaid: 1, noDate: 1 });
    expect(fake.col('payment_reviews').get('R-old')).not.toHaveProperty('bookingPayload.memo');
    expect(fake.col('payment_reviews').get('R-old')).toHaveProperty('bookingPayload.productType', 'ai-planner-full');
    expect(fake.col('payment_reviews').get('R-new')).toHaveProperty('bookingPayload.memo', 'm');
    expect(result.counts.payment_reviews).toEqual({ due: 1, applied: 1, heldPaid: 1 });
  });

  it('스위치 꺼짐 = 세기만', async () => {
    const fake = makeDb(data());
    const result = await run(fake);
    expect(fake.col('bookings').get('P-old')).toHaveProperty('memo', 'm');
    expect(result.counts.bookings).toEqual({ due: 1, heldPaid: 2, noDate: 1 });
  });

  it('PayPal QR 신청 원본(pending_bookings)도 같은 규칙 — 결제일 = 입금 확인 시각', async () => {
    // manual-payment-request.js 꼴: 날짜 없는 플래너 신청, 입금 확인 때 confirmedAt 이 붙는다(booking-confirm.js).
    const qr = (requested: string, confirmed: string) => ({
      status: 'CONFIRMED', productType: 'ai-planner-full', dateStart: '', dateEnd: '', customerPhone: '+82', memo: 'm',
      createdAt: ts(requested), confirmedAt: ts(confirmed), prepayInput: { diets: ['halal'] }, prepayFingerprint: 'sha256:q',
    });
    const fake = makeDb({
      pending_bookings: {
        // 운영자가 검사 실패 건을 보고 입금 확인한 꼴 — 실패 설명 글에도 도시·식이가 든다.
        'Q-old': { ...qr('2026-04-28T10:00:00', '2026-05-01T10:00:00'), prepayCheckFailed: { code: 'PLANNER_INPUT_CONFLICT', details: 'flat=seoul v1=busan' } },
        'Q-new': qr('2026-10-01T10:00:00', '2026-10-01T12:00:00'),
        'Q-late': qr('2026-05-01T10:00:00', '2026-06-01T10:00:00'), // 신청 180일은 지났어도 입금 확인 180일은 아직
        'Q-tour': { ...qr('2026-04-28T10:00:00', '2026-05-01T10:00:00'), productType: 'private_tour' }, // 다른 상품 = 전처럼 남김
      },
    });
    const result = await run(fake, DEL);
    expect(fake.col('pending_bookings').get('Q-old')).not.toHaveProperty('customerPhone');
    expect(fake.col('pending_bookings').get('Q-old')).not.toHaveProperty('memo');
    expect(fake.col('pending_bookings').get('Q-old')).not.toHaveProperty('prepayInput');
    expect(fake.col('pending_bookings').get('Q-old')).toHaveProperty('prepayFingerprint', 'sha256:q');
    expect(fake.col('pending_bookings').get('Q-old')).not.toHaveProperty('prepayCheckFailed.details');
    expect(fake.col('pending_bookings').get('Q-old')).toHaveProperty('prepayCheckFailed.code', 'PLANNER_INPUT_CONFLICT');
    for (const id of ['Q-new', 'Q-late', 'Q-tour']) expect(fake.col('pending_bookings').get(id)).toHaveProperty('memo', 'm');
    expect(fake.col('pending_bookings').get('Q-new')).toHaveProperty('prepayInput.diets', ['halal']);
    expect(result.counts.pending_bookings).toEqual({ due: 1, applied: 1, heldPaid: 2, noDate: 1 });
  });

  it('PayPal 주문 사본의 플래너 입력(식이·출발일)도 예약과 같은 때 — 지문·금액은 남김', async () => {
    // createPaypalOrder.js 꼴: 만든 시각 = ISO 글자, prepaySnapshotFields 가 입력·지문을 붙인다.
    const snap = (created: string, productType = 'ai-planner-full') => ({
      productType, expectedUSD: 10, dateStart: null, dateEnd: null, createdAt: new Date(kst(created)).toISOString(),
      prepayInput: { diets: ['halal'], startDate: '2026-06-01' }, prepayFingerprint: 'sha256:s',
    });
    const db = data();
    Object.assign(db.bookings, {
      'P-refund': { ...planner('2026-05-01T10:00:00'), status: 'REFUND_PENDING' }, // 환불 진행 중 = 예약처럼 남김
      'P-latepaid': planner('2026-10-01T10:00:00'), // 주문은 5월에 만들고 결제는 10월 = 예약 결제일이 기준
    });
    Object.assign(db.used_paypal_orders, { 'S-open': { createdAtMs: kst('2026-05-01T09:59:00'), finalized: false } }); // 결제 시도 안 끝남
    const fake = makeDb({
      ...db,
      paypal_order_snapshots: {
        'P-old': snap('2026-05-01T09:58:00'), // 예약 결제 180일 지남
        'P-new': snap('2026-10-01T09:58:00'), // 예약 결제 180일 아직
        'P-refund': snap('2026-05-01T09:58:00'),
        'P-latepaid': snap('2026-05-01T09:58:00'),
        'S-open': snap('2026-05-01T09:58:00'),
        'S-unpaid': snap('2026-05-01T09:58:00'), // 예약 문서 없음 = 사본의 상품·만든 시각
        'S-recent': snap('2026-11-10T09:58:00'), // 만든 지 1개월 안 = 아예 안 봄
      },
    });
    const counted = await run(makeDb({ paypal_order_snapshots: { 'S-unpaid': snap('2026-05-01T09:58:00') } }));
    expect(counted.counts.paypal_order_snapshots).toEqual({ due: 1 }); // 스위치 꺼짐 = 세기만
    const result = await run(fake, DEL);
    for (const id of ['P-old', 'S-unpaid']) {
      expect(fake.col('paypal_order_snapshots').get(id)).not.toHaveProperty('prepayInput');
      expect(fake.col('paypal_order_snapshots').get(id)).toMatchObject({ prepayFingerprint: 'sha256:s', expectedUSD: 10 });
    }
    for (const id of ['P-new', 'P-refund', 'P-latepaid', 'S-open', 'S-recent']) {
      expect(fake.col('paypal_order_snapshots').get(id)).toHaveProperty('prepayInput.diets', ['halal']);
    }
    expect(result.counts.paypal_order_snapshots).toEqual({ due: 2, applied: 2, heldPaid: 2, heldBookingStatus: 1, heldUnfinished: 1 });
  });

  it('공연 전용 밴 주문 사본·결제 시도의 호텔·전화: 낸 주문도 안 낸 주문도 공연 날 + 1개월 (2026-12-20·21)', async () => {
    const van = (dateEnd: string, created = '2026-10-01T09:58:00') => ({
      productType: 'concert_van_return', expectedUSD: '89.00', dateStart: dateEnd, dateEnd, createdAt: new Date(kst(created)).toISOString(),
      tourTime: '18:00', pickupTime: '', pickupLocation: 'KSPO DOME', dropoffLocation: 'H, 서울 중구 1', customerPhone: '+00 000', ownerEmail: 'v@example.test', concertVan: { venueKey: 'kspo-dome' },
    });
    const attempt = (tourDate: string) => ({ createdAtMs: kst('2026-10-01T09:59:00'), captureState: 'not_captured',
      intent: { body: { product: 'concert_van_return', tourDate, customerPhone: '+00 000', dropoffLocation: 'H, 서울 중구 1', van: { concertVan: { venueKey: 'kspo-dome' } } } } });
    const db = data();
    const doc = (tourDate: string) => ({ status: 'CONFIRMED', productType: 'concert_van_return', tourDate, createdAt: ts('2026-10-01T10:00:00') });
    Object.assign(db.bookings, { 'V-past': doc('2026-10-10'), 'V-soon': doc('2027-05-21') });
    Object.assign(db.used_paypal_orders, {
      'V-past': { createdAtMs: kst('2026-10-01T09:59:00'), finalized: true }, 'V-soon': { createdAtMs: kst('2026-10-01T09:59:00'), finalized: true },
      'V-open': { createdAtMs: kst('2026-10-01T09:59:00'), finalized: false },
      // Payment failed, no money taken: its input copy also waits for the show + 1 month (operator 2026-12-21).
      'V-failed': attempt('2027-05-21'), 'V-failed-past': attempt('2026-10-10'),
    });
    const fake = makeDb({ ...db, paypal_order_snapshots: {
      'V-past': van('2026-10-10'), 'V-soon': van('2027-05-21'), 'V-unpaid': van('2027-05-21'), 'V-open': van('2026-10-10'), 'V-new': van('2027-05-21', '2026-11-10T09:58:00'),
      'V-unpaid-past': van('2026-10-10'), 'V-failed': van('2027-05-21'), 'V-failed-past': van('2026-10-10'),
      // Today is 2026-11-21 (KST): a show on 10-20 is due from 11-21, a show on 10-21 only from 11-22.
      'V-edge-due': van('2026-10-20'), 'V-edge-kept': van('2026-10-21'),
    } });
    await run(fake, DEL);
    const snaps = fake.col('paypal_order_snapshots');
    for (const id of ['V-past', 'V-unpaid-past', 'V-failed-past', 'V-edge-due']) {
      for (const key of ['pickupLocation', 'dropoffLocation', 'customerPhone', 'ownerEmail']) expect(snaps.get(id), `${id} ${key}`).not.toHaveProperty(key);
      expect(snaps.get(id)).toMatchObject({ expectedUSD: '89.00', tourTime: '18:00', concertVan: { venueKey: 'kspo-dome' } });
    }
    // Not paid, never tried or failed, show still ahead: kept until the show + 1 month, like a paid order (not "made + 1 month").
    for (const id of ['V-soon', 'V-open', 'V-new', 'V-unpaid', 'V-failed', 'V-edge-kept']) expect(snaps.get(id), id).toHaveProperty('customerPhone');
    const locks = fake.col('used_paypal_orders');
    expect(locks.get('V-failed')).toHaveProperty('intent.body.customerPhone');
    for (const path of ['intent.body.customerPhone', 'intent.body.dropoffLocation']) expect(locks.get('V-failed-past'), path).not.toHaveProperty(path);
  });

  it('공연이 먼 밴 주문은 결제·예약을 읽지 않고 넘긴다 — 매일 조회가 시간 몫을 먹지 않게 (Astra 29)', async () => {
    const van = (dateEnd: string) => ({ productType: 'concert_van_return', dateStart: dateEnd, dateEnd, createdAt: new Date(kst('2026-10-01T09:58:00')).toISOString(),
      customerPhone: '+00 000', dropoffLocation: 'H, 서울 중구 1', concertVan: { venueKey: 'kspo-dome' } });
    // An open payment attempt without createdAtMs: only the order copy's own check would read it.
    const fake = makeDb({ paypal_order_snapshots: { 'V-far': van('2027-05-21'), 'V-done': van('2026-10-10') }, used_paypal_orders: { 'V-far': { finalized: false } } });
    const reads: string[] = [];
    const collection = fake.db.collection;
    fake.db.collection = (name: string) => { const q = collection(name); return { ...q, doc: (id: string) => { reads.push(`${name}/${id}`); return q.doc(id); } }; };
    const result = await run(fake, DEL);
    expect(reads.filter((path) => path.endsWith('/V-far'))).toEqual([]);
    expect(reads.filter((path) => path.endsWith('/V-done')).length).toBeGreaterThan(0); // the due one is still checked
    expect(result.counts.paypal_order_snapshots).toEqual({ notYet: 1, due: 1, applied: 1 });
    expect(fake.col('paypal_order_snapshots').get('V-far')).toHaveProperty('customerPhone');
    expect(fake.col('paypal_order_snapshots').get('V-done')).not.toHaveProperty('customerPhone');
  });

  describe('시간 몫에 걸려도 기한 지난 주문 사본까지 간다 (Astra 30)', () => {
    const van = (dateEnd: string, created: string) => ({ productType: 'concert_van_return', dateStart: dateEnd, dateEnd, createdAt: new Date(kst(created)).toISOString(),
      customerPhone: '+00 000', dropoffLocation: 'H, 서울 중구 1', concertVan: { venueKey: 'kspo-dome' } });
    // 날짜 없는 AI 플래너 주문 = 결제 180일 전이라 매일 heldPaid (예약 찾기 조회를 한다).
    const planner = (created: string) => ({ productType: 'ai-planner-full', createdAt: new Date(kst(created)).toISOString(), prepayInput: { diets: ['halal'] } });
    /** bookings 문서 읽기 한 번에 ms 만큼 시계를 민다(골라 낸 주문 번호만). */
    const slowBookings = (fake: ReturnType<typeof makeDb>, clock: { t: number }, slow: (id: string) => number) => {
      const collection = fake.db.collection;
      fake.db.collection = (name: string) => {
        const q = collection(name);
        if (name !== 'bookings') return q;
        return { ...q, doc: (id: string) => { const r = q.doc(id); return { ...r, get: async () => { clock.t += slow(id); return r.get(); } }; } };
      };
    };

    it('마지막 문서에서 시간이 다 돼 못 지웠으면 멈춘 것으로 세고 다시 봐서 지운다', async () => {
      const fake = makeDb({ paypal_order_snapshots: { 'V-last': van('2026-10-10', '2026-10-01T09:58:00') } });
      const clock = { t: 0 };
      slowBookings(fake, clock, () => 2_000); // 첫 몫(약 1.7초)을 넘김 → claim 이 시간 때문에 못 씀
      const result = await run(fake, DEL, { clock: () => clock.t });
      expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', timedOut: false });
      expect(result.counts.paypal_order_snapshots).toEqual({ due: 1, applied: 1 }); // 첫 번 due·deferred 를 두 번 세지 않음
      expect(fake.col('paypal_order_snapshots').get('V-last')).not.toHaveProperty('customerPhone');
    });

    it('장바구니: 시간이 다 돼 못 지운 미결제 장바구니도 다시 봐서 지운다 (Astra 31)', async () => {
      const fake = makeDb({ cart_orders: { 'C-1': { status: 'created', createdAt: ts('2026-10-01T10:00:00'), lines: [] } }, used_paypal_orders: { 'C-1': { captureState: 'not_captured' } } });
      const clock = { t: 0 };
      const collection = fake.db.collection;
      fake.db.collection = (name: string) => {
        const q = collection(name);
        if (name !== 'used_paypal_orders') return q;
        return { ...q, doc: (id: string) => { const r = q.doc(id); return { ...r, get: async () => { if (id === 'C-1') clock.t += 2_000; return r.get(); } }; } };
      };
      const result = await run(fake, DEL, { clock: () => clock.t });
      expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', timedOut: false });
      expect(result.counts.cart_orders_unpaid).toEqual({ due: 1, applied: 1 });
      expect(fake.col('cart_orders').has('C-1')).toBe(false);
    });

    it('다시 보기는 대상마다 고른다 — 처음부터 봐야 하는 장부가 빠져도 이어 보는 주문 사본은 다시 본다 (Astra 31)', async () => {
      const fake = makeDb({ paypal_order_snapshots: { 'P-1': planner('2026-09-01T10:00:00'), 'V-due': van('2026-10-10', '2026-10-01T09:58:00') } });
      const clock = { t: 0 };
      // 플래너 주문 2초 → 주문 사본이 첫 몫에서 멈춤. 장부 줄의 예약 찾기 17초 → 장부도 멈춤.
      // 남은 16초 ÷ 2 = 8초 < 장부 첫 몫 16.5초: 장부는 빼고, 주문 사본은 남은 시간 전부로 이어 본다.
      slowBookings(fake, clock, (id) => (id === 'P-1' ? 2_000 : id === 'S-1' ? 17_000 : 0));
      const row = ['2026. 9. 1.', 'Name', 'b@example.test', '+00 000', 'Concert Van', '2026-10-01', 'H', 'KSPO', '', '', '', '', '', 'S-1', '확정', '', '', ''];
      const sheets = {
        BOOKING_SHEET_TRIP_COLUMNS: { D: 3, G: 6, H: 7, R: 17 }, LEADS_IDENTIFYING_COLUMNS: { B: 1, C: 2, G: 6 },
        readRetentionSheetRows: vi.fn(async (tab: string) => (tab === 'bookings' ? [['head'], row] : [])),
        writeRetentionSheetCells: vi.fn(async () => undefined),
      };
      const result = await run(fake, { ...DEL, VERCEL_ENV: 'production' }, { clock: () => clock.t, sheets });
      expect(result).toMatchObject({ ok: true, code: 'RETENTION_PARTIAL', timedOut: true });
      expect(result.counts.sheet_bookings).toMatchObject({ due: 1, deferred: 1, timedOut: 1 });
      expect(fake.col('paypal_order_snapshots').get('V-due')).not.toHaveProperty('customerPhone');
      expect(result.counts.paypal_order_snapshots).toEqual({ heldPaid: 1, due: 1, applied: 1 });
    });

    it('보다 멈춘 문서를 다시 보기 전에 또 멈추면 첫 셈(due·deferred)을 남긴다 (Astra 31)', async () => {
      const fake = makeDb({ paypal_order_snapshots: { 'V-last': van('2026-10-10', '2026-10-01T09:58:00') } });
      const clock = { t: 0 };
      slowBookings(fake, clock, () => 2_000);
      // 주문 사본 쿼리: 두 번째(다시 보기) 장 읽기에 34초 → 그 문서를 다시 보기 전에 멈춤
      let pages = 0;
      type Chain = { [k: string]: (...args: unknown[]) => unknown };
      const slowChain = (q: Chain): Chain => ({ ...q,
        where: (...a) => slowChain(q.where(...a) as Chain), orderBy: (...a) => slowChain(q.orderBy(...a) as Chain),
        limit: (...a) => slowChain(q.limit(...a) as Chain), startAfter: (...a) => slowChain(q.startAfter(...a) as Chain),
        get: async () => { pages += 1; if (pages === 2) clock.t += 34_000; return q.get(); } });
      const collection = fake.db.collection;
      fake.db.collection = (name: string) => (name === 'paypal_order_snapshots' ? slowChain(collection(name)) : collection(name));
      const result = await run(fake, DEL, { clock: () => clock.t });
      expect(result).toMatchObject({ code: 'RETENTION_PARTIAL', timedOut: true });
      expect(result.counts.paypal_order_snapshots).toEqual({ due: 1, deferred: 1, timedOut: 1 });
      expect(fake.col('paypal_order_snapshots').get('V-last')).toHaveProperty('customerPhone');
    });

    it('다시 보는 사이 앞에 새 문서가 끼어 그것만 보고 또 멈춰도 멈췄던 문서의 첫 셈은 남는다 (Astra 32)', async () => {
      const fake = makeDb({ paypal_order_snapshots: { 'V-last': van('2026-10-10', '2026-10-01T09:58:00') } });
      const clock = { t: 0 };
      // V-last 예약 찾기 2초 → 첫 몫에서 못 지움(due·deferred). 그 사이 더 앞선 주문 A 가 들어옴.
      // 다시 보기: A 를 먼저 읽음(예약 찾기 34초) → V-last 전에 또 멈춤.
      slowBookings(fake, clock, (id) => {
        if (id === 'V-last' && !fake.col('paypal_order_snapshots').has('A')) fake.col('paypal_order_snapshots').set('A', planner('2026-09-01T10:00:00'));
        return id === 'V-last' ? 2_000 : id === 'A' ? 34_000 : 0;
      });
      const result = await run(fake, DEL, { clock: () => clock.t });
      expect(result).toMatchObject({ code: 'RETENTION_PARTIAL', timedOut: true });
      expect(result.counts.paypal_order_snapshots).toEqual({ heldPaid: 1, due: 1, deferred: 1, timedOut: 1 });
      expect(fake.col('paypal_order_snapshots').get('V-last')).toHaveProperty('customerPhone');
    });

    it('남은 시간이 모자라면 가장 많이 드는 묶음 하나만 빼고 나머지는 다시 본다 (Astra 32)', async () => {
      const row = ['2026. 9. 1.', 'Name', 'b@example.test', '+00 000', 'Concert Van', '2026-10-01', 'H', 'KSPO', '', '', '', '', '', 'S-1', '확정', '', '', ''];
      const sheets = () => ({
        BOOKING_SHEET_TRIP_COLUMNS: { D: 3, G: 6, H: 7, R: 17 }, LEADS_IDENTIFYING_COLUMNS: { B: 1, C: 2, G: 6 },
        readRetentionSheetRows: vi.fn(async (tab: string) => (tab === 'bookings' ? [['head'], row] : [])),
        writeRetentionSheetCells: vi.fn(async () => undefined),
      });
      const env = { ...DEL, VERCEL_ENV: 'production' };
      const baseline = await run(makeDb(seed()), env, { sheets: sheets() });
      const fake = makeDb(seed());
      const clock = { t: 0 };
      type Chain = { [k: string]: (...args: unknown[]) => unknown };
      const slowChain = (q: Chain, onGet: () => void): Chain => ({ ...q,
        where: (...a) => slowChain(q.where(...a) as Chain, onGet), orderBy: (...a) => slowChain(q.orderBy(...a) as Chain, onGet),
        limit: (...a) => slowChain(q.limit(...a) as Chain, onGet), startAfter: (...a) => slowChain(q.startAfter(...a) as Chain, onGet),
        get: async () => { onGet(); return q.get(); } });
      // 대상 30개(운영). 협력사 예약(7번째, 몫 35÷24≈1.5초): 첫 변경 이력 읽기 5초 → 멈춤(이어 보기).
      // 일정 메모(20번째, 몫 30÷11≈2.7초): 첫 읽기 3초 → 멈춤(협력사 예약이 멈춰 처음부터 다시 봄).
      // 예약 장부(29번째, 몫 27÷2=13.5초): 예약 찾기 20초 → 멈춤. 남은 7초 ÷ 3 = 2.3초는 둘 다 모자람 —
      // 장부(13.5초)만 빼면 7 ÷ 2 = 3.5초 > 2.7초라 협력사 예약·일정 메모는 다시 볼 수 있다.
      let moodSlow = true;
      let notesSlow = true;
      const collection = fake.db.collection;
      fake.db.collection = (name: string) => {
        const c = collection(name);
        if (name === 'mood_booking_change_events') return slowChain(c, () => { if (moodSlow) { moodSlow = false; clock.t += 5_000; } });
        if (name === 'mood_schedule_notes') return slowChain(c, () => { if (notesSlow) { notesSlow = false; clock.t += 3_000; } });
        if (name === 'bookings') return { ...c, doc: (id: string) => { const r = c.doc(id); return { ...r, get: async () => { if (id === 'S-1') clock.t += 20_000; return r.get(); } }; } };
        return c;
      };
      const sheetFake = sheets();
      const result = await run(fake, env, { clock: () => clock.t, sheets: sheetFake });
      expect(result).toMatchObject({ ok: true, code: 'RETENTION_PARTIAL', timedOut: true });
      expect(result.counts.sheet_bookings).toMatchObject({ timedOut: 1 });
      expect(sheetFake.readRetentionSheetRows.mock.calls.filter(([tab]) => tab === 'bookings')).toHaveLength(1); // 장부는 다시 읽지 않음
      expect(result.counts.mood_bookings).toEqual(baseline.counts.mood_bookings);
      expect(result.counts.mood_schedule_notes).toEqual(baseline.counts.mood_schedule_notes); // heldMoodUnknown 아님
    });

    it('다시 볼 때 멈춘 곳부터 이어 봐서 앞 주문 조회에 시간을 다시 쓰지 않는다', async () => {
      const snaps: Record<string, Data> = {};
      for (const n of [1, 2, 3, 4, 5]) snaps[`P-${n}`] = planner(`2026-09-0${n}T10:00:00`);
      snaps['V-due'] = van('2026-10-10', '2026-10-01T09:58:00');
      const fake = makeDb({ paypal_order_snapshots: snaps });
      const clock = { t: 0 };
      // 플래너 주문 하나 = 6초. 처음부터 다시 읽으면 남은 29초에 P-1~P-5(30초)를 다 못 읽고 V-due 에 못 간다.
      slowBookings(fake, clock, (id) => (id.startsWith('P-') ? 6_000 : 0));
      const result = await run(fake, DEL, { clock: () => clock.t });
      expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED', timedOut: false });
      expect(result.counts.paypal_order_snapshots).toEqual({ heldPaid: 5, due: 1, applied: 1 });
      expect(fake.col('paypal_order_snapshots').get('V-due')).not.toHaveProperty('customerPhone');
      expect(fake.col('paypal_order_snapshots').get('P-1')).toHaveProperty('prepayInput');
    });

    describe('다음 날은 멈춘 자리부터 이어 본다 (전체 검토 2026-12-21, 운영자 "밴 켜기 전에")', () => {
      const state = (fake: ReturnType<typeof makeDb>) => fake.col('privacy_retention_state').get('last') as Record<string, any>;

      it('앞쪽에 확인할 주문 사본이 하루 몫보다 많아도 다음 날 뒤쪽 기한 지난 밴 주문까지 간다', async () => {
        // 플래너 주문 60개(하나 = 예약 찾기 1초) 뒤에 기한 지난 밴 주문 하나. 하루 35초로는 60개를 다 못 본다.
        const docs: Record<string, Data> = {};
        for (let i = 0; i < 60; i += 1) docs[`P-${String(i).padStart(2, '0')}`] = planner(`2026-09-01T10:${String(i).padStart(2, '0')}:00`);
        docs['V-due'] = van('2026-10-10', '2026-10-01T09:58:00');
        const fake = makeDb({ paypal_order_snapshots: docs });
        const clock = { t: 0 };
        slowBookings(fake, clock, (id) => (id.startsWith('P-') ? 1_000 : 0));

        const day1 = await run(fake, DEL, { clock: () => clock.t });
        expect(day1).toMatchObject({ code: 'RETENTION_PARTIAL', timedOut: true });
        expect(fake.col('paypal_order_snapshots').get('V-due')).toHaveProperty('customerPhone'); // 첫날은 못 감(검토가 든 경우)
        const cursor = state(fake).cursors.paypal_order_snapshots;
        expect(cursor).toEqual({ at: [expect.stringMatching(/^2026-09-01T/)] }); // 시각만 남김

        clock.t = 0;
        const day2 = await run(fake, DEL, { clock: () => clock.t, now: () => NOW + 86_400_000 });
        expect(fake.col('paypal_order_snapshots').get('V-due')).not.toHaveProperty('customerPhone');
        expect(day2.counts.paypal_order_snapshots).toMatchObject({ due: 1, applied: 1 });
        // 매일 처음부터였다면 둘째 날도 같은 자리에서 멈춘다 — 이어 보니 그 자리 앞의 주문은 아직 안 봤다.
        expect(day2.counts.paypal_order_snapshots.heldPaid).toBeLessThan(60);
      });

      it('어제 자리 뒤를 끝까지 보고 처음으로 돌아가 그 자리까지 본다 — 한 문서도 두 번 세지 않고, 다 돌면 자리를 지운다', async () => {
        const fake = makeDb({
          paypal_order_snapshots: {
            'V-a': van('2026-10-10', '2026-10-01T09:00:00'), 'V-b': van('2026-10-10', '2026-10-01T10:00:00'),
            'V-c': van('2026-10-10', '2026-10-01T10:00:00'), 'V-d': van('2026-10-10', '2026-10-01T11:00:00'),
          },
          bookings: {
            'b-1': { status: 'CONFIRMED', tourDate: '2026-10-01', tourEndDate: '2026-10-01', customerPhone: '+00 000' },
            'b-2': { status: 'CONFIRMED', tourDate: '2026-10-01', tourEndDate: '2026-10-01', customerPhone: '+00 000' },
            'b-3': { status: 'CONFIRMED', tourDate: '2026-10-02', tourEndDate: '2026-10-02', customerPhone: '+00 000' },
          },
          privacy_retention_state: { last: { cursors: {
            // 시각 칸: 그 시각부터(같은 시각인 V-b·V-c 둘 다 오늘 앞쪽에서 봄). 날짜 칸: 그 문서 뒤부터.
            paypal_order_snapshots: { at: [new Date(kst('2026-10-01T10:00:00')).toISOString()] },
            bookings: { after: ['2026-10-01', 'b-1'] },
          } } },
        });
        const result = await run(fake, DEL);
        expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED' });
        for (const id of ['V-a', 'V-b', 'V-c', 'V-d']) expect(fake.col('paypal_order_snapshots').get(id), id).not.toHaveProperty('customerPhone');
        for (const id of ['b-1', 'b-2', 'b-3']) expect(fake.col('bookings').get(id), id).not.toHaveProperty('customerPhone');
        expect(result.counts.paypal_order_snapshots).toEqual({ due: 4, applied: 4 });
        expect(result.counts.bookings).toEqual({ due: 3, applied: 3 });
        expect(state(fake).cursors).toEqual({});
      });

      it('처음으로 돌아간 뒤 멈추면 그 자리를 남기고, 같은 실행의 다시 보기도 어제 자리를 넘지 않는다', async () => {
        const docs: Record<string, Data> = {};
        for (let i = 0; i < 60; i += 1) docs[`P-${String(i).padStart(2, '0')}`] = planner(`2026-09-01T10:${String(i).padStart(2, '0')}:00`);
        docs['V-due'] = van('2026-10-10', '2026-10-01T09:58:00');
        const vAt = docs['V-due'].createdAt as string;
        const fake = makeDb({ paypal_order_snapshots: docs, privacy_retention_state: { last: { cursors: { paypal_order_snapshots: { at: [vAt] } } } } });
        const clock = { t: 0 };
        const seen: string[] = [];
        slowBookings(fake, clock, (id) => { seen.push(id); return id.startsWith('P-') ? 1_000 : 0; });
        const day1 = await run(fake, DEL, { clock: () => clock.t });
        // 어제 자리(V-due)부터: V-due 를 먼저 비우고, 처음으로 돌아가 플래너 주문을 보다 멈춤.
        expect(fake.col('paypal_order_snapshots').get('V-due')).not.toHaveProperty('customerPhone');
        expect(day1.counts.paypal_order_snapshots).toMatchObject({ due: 1, applied: 1, timedOut: 1 });
        const held = day1.counts.paypal_order_snapshots.heldPaid;
        expect(held).toBeGreaterThan(0);
        expect(held).toBeLessThan(60);
        expect(new Set(seen.filter((id) => id.startsWith('P-'))).size).toBe(held); // 다시 보기도 같은 문서를 두 번 보지 않음
        const cursor = state(fake).cursors.paypal_order_snapshots;
        expect(cursor.at[0] < vAt).toBe(true); // 앞쪽 플래너 주문 자리
        // 다음 날은 그 자리부터 — 남은 플래너 주문과 V-due 를 보고 처음으로 돌아가 그 자리까지.
        clock.t = 0; seen.length = 0;
        await run(fake, DEL, { clock: () => clock.t, now: () => NOW + 86_400_000 });
        // 처음 본 플래너 주문 = 어제 마지막으로 끝낸 것(시각 자리는 그 시각부터라 한 번 더 봄) — 처음(P-00)부터가 아니다.
        expect(seen.find((id) => id.startsWith('P-'))).toBe(`P-${String(held - 1).padStart(2, '0')}`);
      });

      it('상태 문서에 이메일 해시 문서 번호를 남기지 않는다 (preview_leads = 시각만)', async () => {
        const leads = { [`${'a'.repeat(64)}`]: { lastSeenAtMs: kst('2026-09-01T00:00:00') }, [`${'b'.repeat(64)}`]: { lastSeenAtMs: kst('2026-09-02T00:00:00') } };
        const fake = makeDb({ preview_leads: leads });
        const clock = { t: 0 };
        let seen = 0;
        const collection = fake.db.collection;
        // 첫 문서는 끝내고, 둘째 문서부터 시간이 다 됨 → 첫 문서 뒤에서 멈춤.
        fake.db.collection = (name: string) => {
          const q = collection(name);
          if (name !== 'preview_leads') return q;
          const wrap = (c: any): any => ({ ...c, where: (...a: any[]) => wrap(c.where(...a)), orderBy: (...a: any[]) => wrap(c.orderBy(...a)),
            limit: (...a: any[]) => wrap(c.limit(...a)), startAt: (...a: any[]) => wrap(c.startAt(...a)), startAfter: (...a: any[]) => wrap(c.startAfter(...a)),
            get: async () => { const snap = await c.get(); return { ...snap, docs: snap.docs.map((d: any) => ({ ...d, data: () => { seen += 1; if (seen === 2) clock.t += 60_000; return d.data(); } })) }; } });
          return wrap(q);
        };
        await run(fake, DEL, { clock: () => clock.t });
        const saved = state(fake).cursors;
        expect(saved.preview_leads).toEqual({ at: [kst('2026-09-01T00:00:00')] });
        expect(JSON.stringify(saved)).not.toMatch(/a{64}|b{64}/);
      });

      it('상태 문서의 자리가 이상하면 버리고 처음부터 본다', async () => {
        const fake = makeDb({
          paypal_order_snapshots: { 'V-a': van('2026-10-10', '2026-10-01T09:00:00') },
          privacy_retention_state: { last: { cursors: { paypal_order_snapshots: { at: [] }, bookings: 'x', cart_orders: { after: [null] } } } },
        });
        const result = await run(fake, DEL);
        expect(result).toMatchObject({ ok: true, code: 'RETENTION_COMPLETED' });
        expect(fake.col('paypal_order_snapshots').get('V-a')).not.toHaveProperty('customerPhone');
      });
    });
  });

  it('장부 "미정" 줄: AI 플래너 예약이 결제 180일 지났으면 비우고, 아니면·다른 상품·주문 번호 없음은 남김', async () => {
    // 실제 플래너 줄 꼴: 전화·출발·도착(D·G·H)은 비고 R열(17) 메모에 이메일이 든다(booking-processor.js → _google-sheets.js).
    const row = (orderId: string) => ['2026. 5. 1.', 'Name', 'b@example.test', '', 'AI Planner', '미정', '', '', '', '', '', '', '', orderId, '확정', '', '', 'memo b@example.test'];
    const rows = [['예약일시', '고객명', '이메일', '전화번호', '상품', '투어날짜', '출발지', '도착지'], row('P-old'), row('P-new'), row('P-tour'), row(''), row('P-missing'), row('P-nopaid'),
      Object.assign(row('P-oddDate'), { 5: '내년 봄' })]; // 날짜 칸에 못 읽는 글자
    const noPaid: Record<string, unknown> = planner('2026-05-01T10:00:00');
    delete noPaid.createdAt;
    const db = data();
    db.bookings['P-nopaid'] = noPaid as never;
    const api = {
      BOOKING_SHEET_TRIP_COLUMNS: { D: 3, G: 6, H: 7, R: 17 },
      LEADS_IDENTIFYING_COLUMNS: { B: 1, C: 2, G: 6 },
      readRetentionSheetRows: vi.fn(async (tab: string) => (tab === 'bookings' ? rows : [])),
      writeRetentionSheetCells: vi.fn(async () => undefined),
    };
    const result = await run(makeDb(db), PROD_ON, { sheets: api });
    expect(api.writeRetentionSheetCells).toHaveBeenCalledWith('bookings', [{ row: 2, column: 'R', value: '' }]);
    // 날짜를 못 정한 이유도 개수로 나눔(운영 장부는 못 읽으니 이 숫자로 원인을 본다).
    expect(result.counts.sheet_bookings).toEqual({
      due: 1, applied: 1, heldPaid: 1, noDate: 5,
      noDateOtherProduct: 1, noDateNoOrderId: 1, noDateNoBooking: 2, noDatePlannerNoPaidAt: 1, noDateCellUnparsed: 1,
    });
  });
});

describe('배차 메모 (2026-12-24) — 스위치가 하나 더 있다', () => {
  const MEMO = 'Test Hotel 정문, 손님 +82-10-0000-0000';
  const old = (extra: Data = {}): Data => ({ status: 'CONFIRMED', tourDate: '2026-10-01', tourEndDate: '2026-10-03', dispatchMemo: MEMO, ...extra });
  const DEL = { PRIVACY_RETENTION_DELETE_ENABLED: 'true' };
  const ON = { ...DEL, PRIVACY_RETENTION_DISPATCH_MEMO_ENABLED: 'true' };
  const T = 'bookings_dispatch_memo';
  const memos = (fake: ReturnType<typeof makeDb>) => [...fake.col('bookings').entries()].filter(([, d]) => 'dispatchMemo' in d).map(([id]) => id).sort();

  it.each([
    ['아무 스위치도 없음', {}],
    ['다른 칸 지우기만 켬', DEL],
    ['메모 스위치만 켬', { PRIVACY_RETENTION_DISPATCH_MEMO_ENABLED: 'true' }],
    ["정확히 'true' 가 아님", { ...DEL, PRIVACY_RETENTION_DISPATCH_MEMO_ENABLED: '1' }],
  ])('%s = 세기만 하고 메모를 하나도 바꾸지 않는다', async (_name, env) => {
    const fake = makeDb({ bookings: { a: old(), b: old({ tourDate: '2026-12-30', tourEndDate: '2026-12-31' }), c: old({ tourDate: '2026-10-19', tourEndDate: '2026-10-25' }) } });
    const result = await run(fake, env);
    expect(result.counts[T]).toEqual({ dueCountOnly: 1, notYet: 1 }); // 앞으로 갈 예약(b)은 읽지도 않는다
    expect(memos(fake)).toEqual(['a', 'b', 'c']);
    expect(fake.col('bookings').get('a')!.dispatchMemo).toBe(MEMO);
  });

  it('두 스위치를 켜면 기한이 지난 예약의 메모 칸만 지운다. 날짜·상태·기사·금액은 그대로', async () => {
    const fake = makeDb({ bookings: { a: old({ amount: 100, driver: '김가짜', driverChatId: 42, dispatchStatus: 'accepted' }) } });
    const result = await run(fake, ON);
    expect(result.counts[T]).toEqual({ due: 1, applied: 1 });
    expect(fake.col('bookings').get('a')).toMatchObject({ status: 'CONFIRMED', tourDate: '2026-10-01', amount: 100, driver: '김가짜', driverChatId: 42, dispatchStatus: 'accepted' });
    expect(memos(fake)).toEqual([]);
    expect((await run(fake, ON)).counts[T]).toBeUndefined(); // 다음 날엔 볼 것이 없다
  });

  it('기한 = 여행 끝 + 1개월. 앞으로 갈 예약, 끝날을 모르는 예약, 여러 날 여행의 마지막 날을 지킨다', async () => {
    const fake = makeDb({ bookings: {
      due: old({ tourDate: '2026-10-19', tourEndDate: '2026-10-20' }), // 11/21 부터 = 오늘
      tomorrow: old({ tourDate: '2026-10-19', tourEndDate: '2026-10-21' }), // 11/22 부터
      ahead: old({ tourDate: '2026-12-24', tourEndDate: '' }),
      moved: old({ tourDate: '2026-12-24', tourEndDate: '2026-10-03' }), // 뒤로 옮겼는데 옛 끝날이 남음
      noEnd: old({ tourDate: '2026-10-10', tourEndDate: '' }), // 10/24 로 봄 → 11/25 부터
      noDate: old({ tourDate: '', tourEndDate: '' }),
    } });
    const result = await run(fake, ON);
    expect(result.counts[T]).toEqual({ due: 1, applied: 1, notYet: 2, noDate: 1 }); // 출발일이 아직 1개월이 안 지난 둘은 읽지도 않는다
    expect(memos(fake)).toEqual(['ahead', 'moved', 'noDate', 'noEnd', 'tomorrow']);
  });

  it('환불이 안 끝난 예약은 남긴다 — 상태가 CANCELED·REFUNDED 여도 PayPal 이 PENDING 이면', async () => {
    const fake = makeDb({ bookings: {
      pendingStatus: old({ status: 'REFUND_PENDING' }), failed: old({ status: 'REFUND_FAILED', refundStatus: 'FAILED' }), canceling: old({ status: 'CANCELING' }),
      canceledPending: old({ status: 'CANCELED', refundStatus: 'PENDING' }), refundedPending: old({ status: 'REFUNDED', refundStatus: 'PENDING', refundedAt: ts('2026-10-05T00:00:00') }),
      asked: old({ refundRequestedAt: ts('2026-10-05T00:00:00') }),
      done: old({ status: 'REFUNDED', refundStatus: 'COMPLETED', refundedAt: ts('2026-10-05T00:00:00') }), canceledFree: old({ status: 'CANCELED' }),
    } });
    const result = await run(fake, ON);
    expect(result.counts[T]).toEqual({ heldStatus: 3, heldRefund: 3, due: 2, applied: 2 });
    expect(memos(fake)).toEqual(['asked', 'canceledPending', 'canceling', 'failed', 'pendingStatus', 'refundedPending']);
  });

  it('문의·일정 신고·결제 검토가 열려 있으면 남기고, 끝났으면 지운다', async () => {
    const fake = makeDb({
      bookings: { ticket: old(), ticketDone: old(), child: old({ orderID: 'PARENT' }), complaint: old({ planId: 'plan-1' }), plan: old({ planId: 'plan-2' }), review: old(), reviewDone: old() },
      cs_tickets: { t1: { bookingId: 'ticket', status: 'in_progress', createdAt: ts('2026-10-05T00:00:00') }, t2: { bookingId: 'ticketDone', status: 'resolved', createdAt: ts('2026-10-05T00:00:00') },
        t3: { bookingId: 'PARENT', status: 'open', createdAt: ts('2026-10-05T00:00:00') } },
      plan_complaints: { c1: { planId: 'plan-1', status: 'open', createdAt: ts('2026-10-05T00:00:00') } },
      payment_reviews: { review: { createdAt: ts('2026-10-05T00:00:00'), resolvedAt: null }, reviewDone: { createdAt: ts('2026-10-05T00:00:00'), resolvedAt: ts('2026-10-06T00:00:00') } },
    });
    const result = await run(fake, ON);
    expect(result.counts[T]).toEqual({ heldDispute: 4, due: 3, applied: 3 });
    expect(memos(fake)).toEqual(['child', 'complaint', 'review', 'ticket']);
  });

  it('신고를 못 읽으면 일정이 붙은 예약은 남긴다(오류로 셈)', async () => {
    const fake = makeDb({ bookings: { a: old({ planId: 'plan-1' }), b: old() } }, { failOn: 'plan_complaints' });
    const result = await run(fake, ON);
    expect(result.counts[T]).toEqual({ docError: 1, due: 1, applied: 1 });
    expect(result.ok).toBe(false);
    expect(memos(fake)).toEqual(['a']);
  });

  it('다른 칸을 이미 비운 예약의 메모도 지우고, 비움 표시를 새로 붙이지 않는다(배차 기록이 남지 않게)', async () => {
    const fake = makeDb({ bookings: { marked: old({ privacyRetention: { version: 1, scrubbedAtMs: 1 } }), bare: old({ status: 'AWAITING' }) } });
    await run(fake, ON);
    expect(fake.col('bookings').get('marked')).toMatchObject({ privacyRetention: { version: 1, scrubbedAtMs: 1 } });
    expect(memos(fake)).toEqual(['bare']);
    // 다른 칸 정리가 하루 상한에 걸려 뒤로 밀린 예약: 메모만 지워도 다음 날 배차 기록을 찾아 지운다.
    const seeded = makeDb({ bookings: { late: old() }, dispatch_messages: { d1: { orderID: 'late', text: MEMO } } });
    await seeded.db.collection('bookings').doc('late').update('dispatchMemo', DELETE);
    expect(seeded.col('bookings').get('late')!.privacyRetention).toBeUndefined();
    await run(seeded, ON);
    expect(seeded.col('dispatch_messages').size).toBe(0);
  });

  /** name 표를 처음 뒤질 때(또는 nth 번째) 한 번 끼어드는 일. */
  const during = (fake: ReturnType<typeof makeDb>, name: string, change: () => void, nth = 1) => {
    let seen = 0;
    return { ...fake.db, collection: (n: string) => {
      const c = fake.db.collection(n);
      if (n !== name) return c;
      return { ...c, where: (...args: [string, string, unknown]) => { const q = c.where(...args); return { ...q, get: async () => { const snap = await q.get(); seen += 1; if (seen === nth) change(); return snap; } }; } };
    } };
  };

  it('읽은 뒤 예약이 바뀌었으면(날짜를 뒤로 옮김) 지우지 않고 다음 날 다시 본다', async () => {
    const fake = makeDb({ bookings: { a: old() } });
    const db = during(fake, 'cs_tickets', () => Object.assign(fake.col('bookings').get('a')!, { tourDate: '2026-12-30', tourEndDate: '2026-12-31' }));
    const result = await run(fake, ON, { db });
    expect(result.counts[T]).toEqual({ due: 1, heldChanged: 1 });
    expect(result).toMatchObject({ ok: true, writes: 0 }); // 안 지웠으니 하루 상한도 안 쓴다
    expect(memos(fake)).toEqual(['a']);
  });

  it('바뀌어 건너뛴 예약은 같은 실행에서 뒤로 옮겨 다시 만나도 지우지 않고, 두 번 세지도 않는다', async () => {
    // 첫 장(300건)의 맨 앞 예약을 보는 사이 운영자가 메모와 날짜를 고쳐 둘째 장에 다시 나온다.
    const others = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`n${i}`, { status: 'CONFIRMED', tourDate: '2026-10-05', privacyRetention: { version: 1 } }]));
    const fake = makeDb({ bookings: { a: old(), ...others } as never });
    const db = during(fake, 'cs_tickets', () => fake.col('bookings').set('a', old({ tourDate: '2026-10-10', tourEndDate: '2026-10-10', dispatchMemo: '새 만남 장소' })));
    const result = await run(fake, ON, { db });
    expect(result.counts[T]).toEqual({ due: 1, heldChanged: 1 });
    expect(fake.col('bookings').get('a')!.dispatchMemo).toBe('새 만남 장소');
    expect((await run(fake, ON, { now: () => NOW + 86_400_000 })).counts[T]).toEqual({ due: 1, applied: 1 }); // 다음 날
  });

  it('메모를 읽은 뒤 바뀌었는데 시간 몫에 걸려 멈췄다가 같은 실행에서 다시 읽어도 지우지 않는다', async () => {
    const fake = makeDb({ bookings: { a: old() } });
    let t = 0;
    // 문의를 찾는 데 5초(몫을 넘김) — 그 사이 운영자가 메모를 고친다. 쓰기 직전에 멈추고, 남은 시간에 새 메모를 처음부터 다시 읽는다.
    const db = during(fake, 'cs_tickets', () => { t += 5_000; Object.assign(fake.col('bookings').get('a')!, { dispatchMemo: '새 만남 장소' }); });
    const result = await run(fake, ON, { db, clock: () => t });
    expect(result.counts[T]).toEqual({ heldChanged: 1 });
    expect(result).toMatchObject({ ok: true, timedOut: false, writes: 0 });
    expect(fake.col('bookings').get('a')!.dispatchMemo).toBe('새 만남 장소');
    expect((await run(fake, ON, { now: () => NOW + 86_400_000 })).counts[T]).toEqual({ due: 1, applied: 1 });
  });

  it('함께 읽은 뒤쪽 예약의 메모를 그 사이 고쳐도, 시간 몫에 걸려 다시 읽을 때 지우지 않는다', async () => {
    const fake = makeDb({ bookings: { a: old(), b: old() } });
    let t = 0;
    const db = during(fake, 'cs_tickets', () => { t += 5_000; Object.assign(fake.col('bookings').get('b')!, { dispatchMemo: '새 만남 장소' }); });
    const result = await run(fake, ON, { db, clock: () => t });
    expect(result.counts[T]).toEqual({ due: 1, applied: 1, heldChanged: 1 });
    expect(fake.col('bookings').get('b')!.dispatchMemo).toBe('새 만남 장소');
    // 같은 날 정리를 한 번 더 돌려도 남고, 다음 날 지운다
    expect((await run(fake, ON)).counts[T]).toEqual({ heldChanged: 1 });
    expect((await run(fake, ON, { now: () => NOW + 86_400_000 })).counts[T]).toEqual({ due: 1, applied: 1 });
  });

  it('같은 날 다른 칸도 비울 예약이면 메모와 다른 칸을 같은 날 함께 비운다(하루 밀리지 않음)', async () => {
    const fake = makeDb({ bookings: { a: old({ memo: 'Messenger: x', pickupLocation: 'Test Hotel' }) } });
    await run(fake, ON);
    expect(fake.col('bookings').get('a')).not.toHaveProperty('dispatchMemo');
    expect(fake.col('bookings').get('a')).not.toHaveProperty('pickupLocation');
  });

  it.each([['두 스위치', ON, { due: 3, applied: 3 }, []], ['다른 칸 지우기만', DEL, { dueCountOnly: 3 }, ['a', 'b', 'c']]])(
    '메모를 보다 시간 몫에 걸려 멈춰도, 예약 정리가 고친 예약의 메모가 다음 날로 밀리지 않는다 (%s)', async (_name, env, counts, left) => {
      const fake = makeDb({ bookings: Object.fromEntries(['a', 'b', 'c'].map(id => [id, old({ pickupLocation: 'Test Hotel' })])) as never });
      let t = 0;
      const db = during(fake, 'cs_tickets', () => { t += 5_000; }); // 첫 예약의 문의를 찾는 데 5초 → 메모 정리가 멈춘다
      const result = await run(fake, env, { db, clock: () => t });
      expect(result.counts[T]).toEqual(counts);
      expect(result.counts.bookings).toEqual({ due: 3, applied: 3 });
      expect(memos(fake)).toEqual(left);
      expect(result.timedOut).toBe(false);
    });

  const AHEAD = { tourDate: '2026-12-30', tourEndDate: '2026-12-30' };
  it.each([
    ['날짜를 뒤로 옮기고 픽업 장소를 바꿈', { ...AHEAD, pickupLocation: 'New Hotel' }],
    ['시작일만 뒤로 옮김', { tourDate: '2026-12-30' }],
    ['이미 기한이 지난 날짜로 옮기며 없던 칸을 넣음', { tourDate: '2026-10-10', tourEndDate: '2026-10-10', dropoffLocation: 'New Hotel' }],
    ['픽업 장소만 고침', { pickupLocation: 'New Hotel' }],
    ['메모만 고침', { dispatchMemo: '새 메모' }],
  ])('정리하는 사이 바뀐 예약(%s)은 메모가 있든 없든 아무 칸도 배차 기록도 지우지 않고, 다음 날 본다', async (_name, change) => {
    for (const memo of [{}, { dispatchMemo: MEMO }]) {
      const { dispatchMemo: _none, ...plain } = old({ pickupLocation: 'Old Hotel', createdAt: ts('2026-09-20T10:00:00') });
      const fake = makeDb({ bookings: { a: { ...plain, ...memo } }, dispatch_messages: { d1: { orderID: 'a', text: 'x' } } });
      const now = { ...plain, ...memo, ...change };
      // 메모가 있으면 메모를 지운 바로 뒤, 예약 정리가 예약을 읽은 다음에 바뀐다.
      let armed = true;
      const db = { ...fake.db, runTransaction: async (fn: (tx: any) => Promise<unknown>) => fake.db.runTransaction(async tx => fn({ ...tx, get: async (target: any) => {
        const scrub = !fake.col('bookings').get('a')!.dispatchMemo;
        if (armed && scrub && target.path === 'bookings/a') { armed = false; Object.assign(fake.col('bookings').get('a')!, change); }
        return tx.get(target);
      } })) };
      const result = await run(fake, ON, { db });
      expect(result.counts.bookings).toEqual({ due: 1, heldChanged: 1 });
      const left = fake.col('bookings').get('a')!;
      expect(left).toMatchObject({ pickupLocation: now.pickupLocation, ...change });
      expect(left).not.toHaveProperty('privacyRetention');
      expect(fake.col('dispatch_messages').size).toBe(1);
      expect(result).toMatchObject({ ok: true, writes: 'dispatchMemo' in memo ? 1 : 0 });
    }
  });

  it.each([['메모를 지우려는 순간', 2], ['그 예약을 확인하는 사이', 1]])('메모 정리가 %s 운영자가 픽업 장소만 바꾸면, 뒤에 도는 예약 정리도 새 장소와 배차 기록을 남긴다', async (_name, nth) => {
    const fake = makeDb({ bookings: { a: old({ pickupLocation: 'Old Hotel' }) }, dispatch_messages: { d1: { orderID: 'a', text: 'x' } } });
    const db = during(fake, 'cs_tickets', () => Object.assign(fake.col('bookings').get('a')!, { pickupLocation: 'New Hotel' }), nth);
    const result = await run(fake, ON, { db });
    expect(result.counts[T]).toEqual({ due: 1, heldChanged: 1 });
    expect(result.counts.bookings).toEqual({ heldChanged: 1 });
    expect(fake.col('bookings').get('a')).toMatchObject({ pickupLocation: 'New Hotel', dispatchMemo: MEMO });
    expect(fake.col('dispatch_messages').size).toBe(1);
    // 다음 날은 둘 다 지운다
    await run(fake, ON, { now: () => NOW + 86_400_000 });
    expect(fake.col('bookings').get('a')).not.toHaveProperty('pickupLocation');
    expect(memos(fake)).toEqual([]);
    expect(fake.col('dispatch_messages').size).toBe(0);
  });

  it('지우기 직전에 결제 사본의 끝날이 뒤로 바뀌었거나 운영자가 메모를 비웠으면 다른 칸을 남긴다', async () => {
    const booking = { status: 'CONFIRMED', tourDate: '2026-10-01', orderID: 'P9', pickupLocation: 'Old Hotel' };
    for (const [extra, change] of [
      [{}, (f: ReturnType<typeof makeDb>) => { f.col('paypal_order_snapshots').set('P9', { dateEnd: '2026-11-15' }); }],
      [{ dispatchMemo: MEMO }, (f: ReturnType<typeof makeDb>) => { delete f.col('bookings').get('a')!.dispatchMemo; }],
    ] as const) {
      const fake = makeDb({ bookings: { a: { ...booking, ...extra } }, paypal_order_snapshots: { P9: { dateEnd: '2026-10-02' } } });
      // 메모는 세기만(스위치 하나) → 첫 트랜잭션 = 예약 정리
      const db = { ...fake.db, runTransaction: async (fn: (tx: any) => Promise<unknown>) => { change(fake); return fake.db.runTransaction(fn); } };
      const result = await run(fake, DEL, { db });
      expect(result.counts.bookings).toEqual({ due: 1, heldChanged: 1 });
      expect(fake.col('bookings').get('a')).toMatchObject({ pickupLocation: 'Old Hotel' });
    }
  });

  it('메모 정리가 멈춘 사이 메모를 다시 보다가 날짜가 옮겨지면, 메모·픽업 장소·배차 기록을 모두 남긴다', async () => {
    const fake = makeDb({ bookings: { a: old({ pickupLocation: 'Old Hotel' }) }, dispatch_messages: { d1: { orderID: 'a', text: 'x' } } });
    let t = 0; let seen = 0;
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'cs_tickets') return c;
      return { ...c, where: (...args: [string, string, unknown]) => { const q = c.where(...args); return { ...q, get: async () => {
        seen += 1;
        if (seen === 1) t += 5_000; // 첫 번째: 느려서 메모 정리가 멈춘다
        if (seen === 2) Object.assign(fake.col('bookings').get('a')!, { tourDate: '2026-12-30', tourEndDate: '2026-12-30', pickupLocation: 'New Hotel' }); // 예약 정리 앞에서 다시 볼 때
        return q.get();
      } }; } };
    } };
    const result = await run(fake, ON, { db, clock: () => t });
    expect(result.counts[T]).toEqual({ due: 1, heldChanged: 1 });
    expect(result.counts.bookings).toEqual({ heldChanged: 1 });
    expect(fake.col('bookings').get('a')).toMatchObject({ pickupLocation: 'New Hotel', dispatchMemo: MEMO });
    expect(fake.col('dispatch_messages').size).toBe(1);
  });

  it('메모 쪽 오류가 나도 예약의 다른 칸은 그대로 비운다', async () => {
    const fake = makeDb({ bookings: { a: old({ pickupLocation: 'Test Hotel' }) } }, { failOn: 'cs_tickets' });
    const result = await run(fake, ON);
    expect(result.counts.bookings).toEqual({ due: 1, applied: 1 });
    expect(result.counts[T]).toEqual({ docError: 1 }); // 한 번만
    expect(memos(fake)).toEqual(['a']);
    expect(result.ok).toBe(false);
  });

  it.each([
    ['문의', 'cs_tickets', 1, (f: ReturnType<typeof makeDb>) => f.col('cs_tickets').set('t', { bookingId: 'a', status: 'open' })],
    ['지우기 직전(트랜잭션 안) 문의', 'cs_tickets', 2, (f: ReturnType<typeof makeDb>) => f.col('cs_tickets').set('t', { bookingId: 'a', status: 'open' })],
    ['일정 신고', 'plan_complaints', 1, (f: ReturnType<typeof makeDb>) => f.col('plan_complaints').set('c', { planId: 'plan-1', status: 'open' })],
    ['결제 검토', 'cs_tickets', 2, (f: ReturnType<typeof makeDb>) => f.col('payment_reviews').set('a', { createdAt: ts('2026-11-21T00:00:00'), resolvedAt: null })],
  ] as const)('정리하는 사이 새로 열린 %s = 지우지 않는다', async (_name, table, nth, open) => {
    const fake = makeDb({ bookings: { a: old({ planId: 'plan-1' }) } });
    const result = await run(fake, ON, { db: during(fake, table, () => { open(fake); }, nth) });
    expect(result.counts[T]).toEqual({ due: 1, heldDispute: 1 });
    expect(memos(fake)).toEqual(['a']);
  });

  it('PayPal 주문 번호가 따로 적힌 예약·장바구니 줄도 그 번호의 결제 검토와 끝날을 찾는다', async () => {
    const fake = makeDb({
      bookings: { x: old({ bookingRef: 'CT-1', paypalOrderId: 'P1' }), CART__L1: old(), end: old({ bookingRef: 'CT-2', paypalOrderId: 'P2', tourDate: '2026-10-15', tourEndDate: '' }) },
      payment_reviews: { P1: { createdAt: ts('2026-10-05T00:00:00'), resolvedAt: null }, CART: { createdAt: ts('2026-10-05T00:00:00'), resolvedAt: null } },
      paypal_order_snapshots: { P2: { dateEnd: '2026-10-16' } }, // 사본을 못 찾으면 10/29 로 봐서 아직
    });
    expect((await run(fake, ON)).counts[T]).toEqual({ heldDispute: 2, due: 1, applied: 1 });
    expect(memos(fake)).toEqual(['CART__L1', 'x']);
  });

  it('손으로 환불해야 하는 예약과, 환불 웹훅이 왔어도 PENDING 으로 남은 예약은 남긴다', async () => {
    const fake = makeDb({ bookings: {
      manual: old({ status: 'CANCELED', refundSource: 'manual-pending' }), manualDone: old({ status: 'REFUNDED', refundSource: 'manual', refundedAt: ts('2026-10-05T00:00:00') }),
      pending: old({ status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R1', lastRefundId: 'R1' }),
    } });
    expect((await run(fake, ON)).counts[T]).toEqual({ heldRefund: 2, due: 1, applied: 1 });
    expect(memos(fake)).toEqual(['manual', 'pending']);
  });

  it.each([['세기만', {}, { dueCountOnly: 1 }], ['지우기', ON, { due: 1, applied: 1 }]])('앞쪽 예약이 하루 몫보다 많아도 다음 날 이어서 뒤쪽 메모까지 간다 (%s)', async (_name, env, last) => {
    const front = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`A${String(i).padStart(2, '0')}`,
      { status: 'CONFIRMED', tourDate: '2026-10-15', tourEndDate: '', dispatchMemo: MEMO, privacyRetention: { version: 1 } }])); // 끝날 모름 → 10/29 → 아직
    const fake = makeDb({ bookings: { ...front, Z: old({ tourDate: '2026-10-16', tourEndDate: '2026-10-16', privacyRetention: { version: 1 } }) } as never });
    const clock = { t: 0 };
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'paypal_order_snapshots') return c;
      return { ...c, doc: (id: string) => { const d = c.doc(id); return { ...d, get: async () => { clock.t += 1_000; return d.get(); } }; } };
    } };
    const extra = { db, clock: () => clock.t };
    const day1 = await run(fake, env, extra);
    expect(day1.timedOut).toBe(true);
    expect(day1.counts[T]).not.toHaveProperty(Object.keys(last)[0]);
    const cursors = (fake.col('privacy_retention_state').get('last') as { cursors: Record<string, unknown> }).cursors;
    expect(cursors[T]).toEqual({ after: ['2026-10-15', expect.stringMatching(/^A\d\d$/)] }); // 날짜와 예약 번호만
    let seen: Data = {};
    for (let day = 1; day <= 4 && !(Object.keys(last)[0] in seen); day += 1) {
      clock.t = 0;
      seen = ((await run(fake, env, { ...extra, now: () => NOW + day * 86_400_000 })).counts[T] || {}) as Data;
    }
    expect(seen).toMatchObject(last);
    expect(memos(fake).includes('Z')).toBe(env !== ON);
  });

  it('상태 문서에 메모 글이 남지 않는다 — 메모를 보다 시간 몫에 걸려 멈춰도', async () => {
    const fake = makeDb({ bookings: Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`b${i}`, old()])) });
    let t = 0;
    const db = { ...fake.db, collection: (name: string) => {
      const c = fake.db.collection(name);
      if (name !== 'cs_tickets') return c;
      return { ...c, where: (...args: [string, string, unknown]) => { const q = c.where(...args); return { ...q, get: async () => { t += 20_000; return q.get(); } }; } };
    } };
    const result = await run(fake, ON, { clock: () => t, db });
    expect(result.counts[T]).toHaveProperty('timedOut');
    expect(JSON.stringify([...fake.col('privacy_retention_state').values()])).not.toContain('Test Hotel');
  });
});
