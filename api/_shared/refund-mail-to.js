/**
 * 환불 메일을 받을 사람 (2026-12-25).
 * 예약에 적힌 메일 → 회원 예약이면 그 회원의 확인된 메일 → 비회원이면 결제한 사람.
 * 회원 예약에서 대신 결제한 사람이나, 본인 것인지 확인 안 된 메일로는 보내지 않는다. 보낼 곳이 없으면 ''.
 * 회원 조회가 막히면 던진다(부르는 쪽이 다음에 다시 한다).
 */
import { getAuth } from 'firebase-admin/auth';

export async function refundMailTo(booking) {
  if (booking.userEmail) return booking.userEmail;
  if (!booking.uid) return booking.payerEmail || '';
  try {
    const member = await getAuth().getUser(booking.uid);
    return member.emailVerified === true ? member.email || '' : '';
  } catch (error) {
    if (error && error.code === 'auth/user-not-found') return '';
    throw error;
  }
}
