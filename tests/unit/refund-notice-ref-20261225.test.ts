import { describe, expect, it } from 'vitest';
import { noticeRef } from '../../api/_shared/refund-request.js';

describe('취소·배차 취소 글의 예약번호', () => {
  it('웹 결제는 손님·기사가 아는 번호 그대로, 수동 입금은 PayPal 거래 번호를 내보내지 않는다', () => {
    expect(noticeRef({ bookingRef: 'CT-1' }, 'TXN-1')).toBe('CT-1');
    expect(noticeRef({}, 'ORDER-1')).toBe('ORDER-1');
    for (const paymentStatus of ['manual_confirmed', 'webhook_confirmed']) expect(noticeRef({ paymentStatus }, 'TXN-1')).toBe('예약번호 없음');
  });
});
