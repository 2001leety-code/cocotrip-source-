import { describe, expect, it } from 'vitest';
import {
  automationWorkItems,
  dedupeConfirmedPendingMirrors,
  normalizeDecision,
  normalizeReservation,
  publicReservation,
  retryQueueHealth,
  sortWorkItems,
} from '../../api/_shared/adminAiOpsAggregate.js';
import { findLinkedBookings } from '../../api/_shared/linked-bookings.js';

const NOW = Date.parse('2026-08-31T12:00:00+09:00');

describe('AI 운영센터 예약 정규화·중복 제거', () => {
  it('bookings와 연결된 확정 pending mirror만 정확한 식별자로 제거한다', () => {
    const booking = normalizeReservation('bookings', 'CAPTURE-1', {
      bookingRef: 'CT-20260831-001',
      captureID: 'CAPTURE-1',
      status: 'CONFIRMED',
      tourDate: '2026-09-02',
    }, NOW);
    const mirror = normalizeReservation('pending_bookings', 'CT-20260831-001', {
      bookingRef: 'CT-20260831-001',
      paypalTransactionId: 'CAPTURE-1',
      status: 'CONFIRMED',
      dateStart: '2026-09-02',
    }, NOW);

    const result = dedupeConfirmedPendingMirrors([booking, mirror]);
    expect(result.items.map((item) => item.workItemId)).toEqual(['bookings:CAPTURE-1']);
    expect(result.removed).toEqual(['pending_bookings:CT-20260831-001']);
  });

  it('이름·이메일·날짜가 같아도 식별자가 다르면 합치지 않는다', () => {
    const booking = normalizeReservation('bookings', 'ORDER-A', {
      bookingRef: 'ORDER-A',
      customerName: '동일 고객',
      userEmail: 'same@example.com',
      status: 'CONFIRMED',
      tourDate: '2026-09-02',
    }, NOW);
    const pending = normalizeReservation('pending_bookings', 'ORDER-B', {
      bookingRef: 'ORDER-B',
      customerName: '동일 고객',
      customerEmail: 'same@example.com',
      status: 'CONFIRMED',
      dateStart: '2026-09-02',
    }, NOW);

    const result = dedupeConfirmedPendingMirrors([booking, pending]);
    expect(result.items).toHaveLength(2);
    expect(result.removed).toHaveLength(0);
  });

  it.each(['REFUND_FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'CANCELED'])('%s 로 바뀐 입금 목록 사본은 bookings 와 두 번 세지 않는다', (status) => {
    const trip = { bookingRef: 'ORDER-A', status, amountUSD: 100, refundedUSDTotal: 20, tourDate: '2026-08-31', dateStart: '2026-08-31' };
    const booking = normalizeReservation('bookings', 'CAPTURE-1', { ...trip, tripCheck: 'on' }, NOW);
    const mirror = normalizeReservation('pending_bookings', 'ORDER-A', { ...trip, paypalTransactionId: 'CAPTURE-1' }, NOW);
    expect(dedupeConfirmedPendingMirrors([booking, mirror]).items).toEqual([booking]);
  });

  it('실제 예약을 못 찾은 입금 줄도 전액인지 모르거나 끝나지 않은 환불을 환불 완료라고 하지 않는다', () => {
    const read = (raw: Record<string, unknown>) => { const item = normalizeReservation('pending_bookings', 'P', { priceUSD: '150.00', priceKRW: 217500, ...raw }, NOW); return [item.paymentStatus, item.actionRequired, item.dispatchStatus]; };
    expect(read({ status: 'REFUNDED', refundedUSDTotal: 149.99 })).toEqual(['refund_check', true, 'unknown']);
    expect(read({ status: 'REFUNDED', refundStatus: 'PENDING', refundedKRW: 217500 })).toEqual(['refund_check', true, 'unknown']);
    expect(read({ status: 'REFUNDED', refundedUSDTotal: 150 })).toEqual(['refunded', false, 'unknown']);
    expect(read({ status: 'CONFIRMED' })).toEqual(['confirmed', false, 'unknown']);
    expect(read({ status: 'AWAITING_VERIFICATION' })).toEqual(['awaiting_verification', true, 'unknown']);
  });

  it('최근 목록 밖의 실제 예약을 입금 줄의 번호로 찾고, 입금 전 예약은 찾지 않는다', async () => {
    const docs: Record<string, Record<string, unknown>> = { PAY: { status: 'CANCELED' }, SAME: { status: 'CONFIRMED' } };
    const asked: string[] = [];
    const db = { collection: () => ({ doc: (id: string) => id }), getAll: async (...ids: string[]) => { asked.push(...ids); return ids.map((id) => ({ exists: id in docs, data: () => docs[id] })); } };
    const found = await findLinkedBookings(db as never, [
      { id: 'CT-1', data: { status: 'CONFIRMED', paypalTransactionId: 'PAY' } }, { id: 'SAME', data: { status: 'REFUNDED' } },
      { id: 'NONE', data: { status: 'CONFIRMED' } }, { id: 'WAIT', data: { status: 'AWAITING_VERIFICATION' } },
    ]);
    expect([...found].map(([id, booking]) => [id, booking.id])).toEqual([['CT-1', 'PAY'], ['SAME', 'SAME']]);
    expect(asked).not.toContain('WAIT');
  });

  it('식별자가 같아도 아직 확정되지 않은 pending은 숨기지 않는다', () => {
    const booking = normalizeReservation('bookings', 'ORDER-A', {
      bookingRef: 'ORDER-A', status: 'CONFIRMED',
    }, NOW);
    const awaiting = normalizeReservation('pending_bookings', 'ORDER-A', {
      bookingRef: 'ORDER-A', status: 'AWAITING_VERIFICATION',
    }, NOW);

    expect(dedupeConfirmedPendingMirrors([booking, awaiting]).items).toHaveLength(2);
  });

  it('공개 응답에서 내부 중복 판정 토큰과 고객 PII를 내보내지 않는다', () => {
    const normalized = normalizeReservation('bookings', 'ORDER-A', {
      bookingRef: 'ORDER-A',
      userEmail: 'private@example.com',
      customerName: '비공개',
      captureID: 'CAPTURE-A',
      status: 'CONFIRMED',
    }, NOW);
    const safe = publicReservation(normalized) as Record<string, unknown>;
    const serialized = JSON.stringify(safe);

    expect(safe.identityTokens).toBeUndefined();
    expect(serialized).not.toContain('private@example.com');
    expect(serialized).not.toContain('비공개');
    expect(serialized).not.toContain('CAPTURE-A');
  });

  it('AI 플래너 결제를 차량 예약으로 오인해 배차 긴급업무를 만들지 않는다', () => {
    const planner = normalizeReservation('bookings', 'PLAN-ORDER', {
      bookingRef: 'PLAN-ORDER',
      productType: 'ai-planner-full',
      status: 'CONFIRMED',
      tourDate: '2026-09-01',
    }, NOW);
    expect(planner.actionRequired).toBe(false);
    expect(planner.dispatchStatus).toBe('not_required');
  });
});

describe('AI 운영센터 우선순위 회귀 방지', () => {
  it('P0를 숫자 0 때문에 마지막으로 보내지 않고 가장 먼저 정렬한다', () => {
    const base = {
      type: 'test', sourceSystem: 'test', sourceRecordId: 'x', status: 'open',
      nextAction: '확인', actionRequired: true, ageHours: 0, eventDate: '',
      createdAtMs: NOW, deepLink: '/admin',
    };
    const sorted = sortWorkItems([
      { ...base, workItemId: 'p2', title: 'P2', priority: 'P2' },
      { ...base, workItemId: 'p0', title: 'P0', priority: 'P0' },
      { ...base, workItemId: 'p1', title: 'P1', priority: 'P1' },
    ]);
    expect(sorted.map((item) => item.priority)).toEqual(['P0', 'P1', 'P2']);
  });

  it('재시도 원본 조회 실패를 대기 0건 정상으로 오인하지 않는다', () => {
    const health = retryQueueHealth('email_retry', '고객 이메일', [], false);
    expect(health.status).toBe('unknown');
    expect(health.detail).toBe('상태 확인 실패');
  });

  it('decision_queue status가 누락된 과거 문서는 pending으로 정규화하고 처리 대상으로 둔다', () => {
    const decision = normalizeDecision('DECISION-1', { createdAtMs: NOW }, NOW);
    expect(decision.status).toBe('pending');
    expect(decision.actionRequired).toBe(true);
  });

  it('held 로 남은 후속처리 intent 는 claim lease 를 넘긴 것만 운영자 주의로 센다', () => {
    const fresh = { status: 'held', updatedAt: NOW - 1_000 };
    const orphan = { status: 'held', updatedAt: NOW - 10 * 60_000 };
    const quiet = retryQueueHealth('processor_retry', '예약 후속처리', [fresh], true, NOW);
    expect(quiet).toMatchObject({ status: 'ok', held: 0, count: 0, detail: '대기 없음' });
    const health = retryQueueHealth('processor_retry', '예약 후속처리', [fresh, orphan, { status: 'pending' }], true, NOW);
    expect(health).toMatchObject({ status: 'attention', held: 1, pending: 1, manual: 0, count: 2 });
    expect(health.detail).toBe('멈춘 처리 1건');
    const items = automationWorkItems([health]);
    expect(items.map((item) => item.sourceSystem)).toEqual(['processor_retry']);
    expect(items[0]).toMatchObject({ priority: 'P0', nextAction: '멈춘 처리를 직접 확인' });
    const retrying = retryQueueHealth('processor_retry', '예약 후속처리', [{ status: 'pending' }], true, NOW);
    expect(automationWorkItems([retrying])[0]).toMatchObject({ priority: 'P1', nextAction: '자동으로 다시 하는 중' });
  });
});
