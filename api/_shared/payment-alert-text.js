/**
 * 결제·환불 급한 알림 글 — 한 모양, 쉬운 한글 (2026-12-25, 운영자: "한글로 무슨 문제, 이거 고침. 아니면 알아보기 힘듦").
 *
 *   첫 줄      무슨 일인지 한 문장
 *   예약       예약번호·상품·날짜·금액 (아는 것만)
 *   손님 쪽    돈이 나갔는지, 손님 화면에 뭐가 나오는지 — 코드가 아는 것만, 모르면 "아직 몰라요"
 *   지금 하실 일  한두 가지. "하실 일 없어요" 는 코드가 끝난 것을 확인했을 때만
 *   맨 끝 줄    우리용(오류 코드·결제 번호)
 *
 * 글은 모두 아래 ALERTS 에 적는다. 바뀌는 값은 예약 줄과 맨 끝 줄에만 들어간다 — 그래서 글 줄은 디스코드 사본에도 그대로 나간다
 * (discord-safe-text.js 가 PAYMENT_ALERT_LINES 와 글자가 같은 줄만 남긴다). ALERTS 의 글에 손님 정보나 변수를 넣지 말 것.
 */
import { escapeTelegram } from './escape.js';
import { productDisplayLabel } from './pricing.js';

/** 진짜 있는 관리자 화면만. 새로 넣을 때 src/App.tsx 의 주소와 맞춘다(시험이 본다). */
export const ADMIN_SCREENS = Object.freeze({
  '모든 예약': '/admin/all-bookings',
  '결제': '/admin/payments',
  '금액이 안 맞는 결제': '/admin/payment-reviews',
  '정산과 복구': '/admin/reconciliation',
  '예약 캘린더': '/admin/calendar',
});
const screen = (name) => `<a href="https://cocotripkr.com${ADMIN_SCREENS[name]}">${name}</a>`;
const BOOKINGS = screen('모든 예약');
const PAYMENTS = screen('결제');
const REVIEWS = screen('금액이 안 맞는 결제');
const RECOVERY = screen('정산과 복구');
const CALENDAR = screen('예약 캘린더');

const UNKNOWN = '아직 몰라요';
const paid = (text) => ['손님 결제', text];
const refund = (text) => ['손님 환불', text];
const PAID = paid('돈이 나갔어요');
const NOT_PAID = paid('돈이 나가지 않았어요');
const PAID_UNKNOWN = paid(UNKNOWN);
const REFUND_UNKNOWN = refund(UNKNOWN);

const SEES_CHECKING = '"결제 결과를 확인 중"이라고 나와요';
const SEES_SAVING = '"결제는 접수됐고 예약을 저장하는 중"이라고 나와요';
const SEES_REVIEW = '"결제가 접수됐고 담당자가 확인 중"이라고 나와요';
const SEES_CONFIRMED = '예약이 확정됐다고 나와요';
const SEES_CANCELED = '취소됐다고 나와요';
const SEES_TRY_AGAIN = '지금은 안 되니 다시 해 달라고 나와요';

const TO_CLAUDE = '이 알림을 그대로 클로드에게 보내고 고쳐 달라고 해 주세요.';
const TELL_CLAUDE_REF = '이 예약번호를 클로드에게 알려 주고 고쳐 달라고 해 주세요.'; // 손님 메일이 든 알림은 통째로 보내라고 하지 않는다
const SEE_PAYPAL = 'PayPal 거래 내역에서 이 결제가 있는지 봐 주세요.';
const SEE_PAYPAL_REFUND = 'PayPal 거래 내역에서 환불이 나갔는지 봐 주세요.';
const SEE_BOOKING_LATER = `조금 뒤 관리자 ${BOOKINGS}에 이 예약이 있는지 봐 주세요. 있으면 하실 일 없어요.`;
const NO_DOUBLE_REFUND = '확인하기 전에는 다시 환불하지 마세요. 돈이 두 번 나갈 수 있어요.';
const MAYBE_SELF_HEAL = ['한 번만 왔으면 그냥 두셔도 돼요. 손님이 다시 누르면 될 수 있어요.', `계속 오면 ${TO_CLAUDE}`];
const TELL_BY_HAND = `보낸 메일함에서 이 손님께 간 메일이 있는지 봐 주세요.`;
const SEND_BY_HAND = '안 갔으면 직접 보내 주세요. 간 걸 모르고 또 보내면 손님이 두 번 받아요.';

/** what = 첫 줄 · money = [이름표, 글] · guest = 손님 화면 · note = 알아 둘 것 · todo = 지금 하실 일(1~2개, 하실 일이 없으면 글 하나). */
const ALERTS = {
  // ── 결제 받기 ──
  paidNoRecord: { icon: '🚨', what: '결제는 됐는데 우리 쪽 결제 기록이 없어요', money: PAID, guest: SEES_REVIEW,
    note: '예약은 저절로 만들어지지 않아요.',
    todo: ['PayPal 거래 내역에서 이 결제를 찾아 누가 낸 돈인지 봐 주세요.', '예약을 넣을지 환불할지 정해 주세요. 정하시면 이 알림을 클로드에게 보내 주세요.'] },
  bookedNotPaid: { icon: '🚨', what: '예약은 있는데 PayPal에는 결제가 안 됐다고 나와요', money: PAID_UNKNOWN, guest: SEES_REVIEW,
    todo: [SEE_PAYPAL, `관리자 ${BOOKINGS}에서 이 예약을 찾아 결제와 맞는지 봐 주세요.`] },
  otherMember: { icon: '🚨', what: '주문한 회원과 결제한 회원이 서로 달라요', money: PAID_UNKNOWN, guest: '결제나 예약을 확인하는 중이라고 나와요',
    note: '새로 청구하거나 예약을 만들지 않고 멈춰 뒀어요.',
    todo: [SEE_PAYPAL, '결제가 있으면 어느 회원의 예약인지 확인하고, 이 알림을 클로드에게 보내 주세요.'] },
  paymentUnknown: { icon: '🕒', what: '결제가 됐는지 아직 몰라요', money: PAID_UNKNOWN, guest: SEES_CHECKING,
    note: '손님은 새로 결제할 수 없게 막아 뒀어요.',
    todo: [SEE_BOOKING_LATER, `없으면 ${SEE_PAYPAL}`] },
  paymentUnknownStopped: { icon: '🕒', what: '결제가 됐는지 아직 몰라요', money: PAID_UNKNOWN, guest: SEES_CHECKING,
    note: '이 주문으로는 더 청구하지 않게 막아 뒀어요.',
    todo: [SEE_PAYPAL, '결제가 있는데 예약이 없으면 이 알림을 클로드에게 보내 주세요.'] },
  paymentUnknownPaidAgain: { icon: '🕒', what: '결제가 됐는지 아직 몰라요. 손님은 같은 예약을 다른 주문으로 결제했어요', money: PAID_UNKNOWN, guest: SEES_CHECKING,
    note: '이 주문으로는 더 청구하지 않아요.',
    todo: ['PayPal 거래 내역에서 이 손님의 결제가 두 번 나갔는지 봐 주세요.', '두 번이면 하나를 환불해 주세요.'] },
  paidTwice: { icon: '⚠️', what: '같은 손님이 같은 날 같은 상품을 두 번 결제한 것 같아요', money: paid('두 번 나간 것 같아요'), guest: '두 예약 모두 확정됐다고 나와요',
    note: '끊겼던 결제를 사이트가 이어서 저장하다가 찾았어요. 일부러 두 번 예약한 손님일 수도 있어요.',
    todo: [`관리자 ${BOOKINGS}에서 두 예약의 날짜와 인원을 비교해 주세요.`, '같은 예약이면 손님께 여쭤보고 하나를 취소하고 환불해 주세요.'] },
  paymentHeld: { icon: '🕒', what: 'PayPal이 이 결제를 아직 확인하고 있어요', money: paid('결제는 했지만 돈은 아직 우리에게 안 들어왔어요'), guest: '예약이 저장되면 확정됐다고 나와요',
    note: '예약은 그대로 진행해요. 저장이 안 되면 알림이 따로 와요.',
    todo: ['며칠 안에 PayPal 거래 내역에서 이 결제가 완료로 바뀌는지 봐 주세요.', '여행 날까지 안 바뀌면 PayPal에 물어봐 주세요.'] },
  paymentMismatch: { icon: '🚨', what: '결제 내용이 주문과 달라서 예약을 멈췄어요', money: PAID, guest: SEES_REVIEW,
    note: '예약 확정도 확인 메일도 하지 않았어요.',
    todo: [`관리자 ${REVIEWS}에서 받을 금액과 받은 금액을 비교해 주세요.`, 'PayPal 거래 내역도 보고, 그 화면에서 정상 확정이나 환불 기록을 골라 주세요.'] },
  paymentMismatchUnpaid: { icon: '🚨', what: 'PayPal이 결제를 끝내지 못해서 예약을 멈췄어요', money: PAID_UNKNOWN, guest: '"결제를 완료하지 못했고 담당자가 확인 중"이라고 나와요',
    note: '예약 확정도 확인 메일도 하지 않았어요.',
    todo: [SEE_PAYPAL, `관리자 ${REVIEWS}에서 이 주문을 정리해 주세요.`] },
  paymentMismatchNoRecord: { icon: '🚨', what: '결제 내용이 주문과 달라서 예약을 멈췄는데 기록도 저장하지 못했어요', money: PAID_UNKNOWN, guest: '담당자가 확인 중이라고 나와요',
    note: '관리자 화면에는 안 보여요. 이 알림이 하나뿐인 기록이에요.',
    onlyRecord: true,
    todo: ['지금 PayPal 거래 내역에서 이 결제를 찾아 주세요.', '이 알림을 지우지 말고 클로드에게 보내 주세요.'] },
  bookingNotSaved: { icon: '🚨', what: '돈은 받았는데 예약이 저장되지 않았어요', money: PAID, guest: SEES_SAVING,
    note: '손님이 화면에서 같은 주문을 다시 확인하면 그때 저장돼요.',
    todo: [SEE_BOOKING_LATER, `없으면 ${TELL_CLAUDE_REF}`] },
  paidOnBlockedDay: { icon: '⚠️', what: '막아 둔 날에 결제된 예약이 들어왔어요', money: PAID, guest: SEES_CONFIRMED,
    todo: [`관리자 ${CALENDAR}에서 그날 갈 수 있는지 봐 주세요.`, `못 가면 손님께 알리고 ${BOOKINGS}에서 취소하고 환불해 주세요.`] },
  paidOnStoppedBooking: { icon: '⚠️', what: '취소됐거나 환불된 예약이라 확인 메일을 보내지 않았어요', money: PAID, guest: '예약이 취소됐다고 나와요',
    todo: ['PayPal 거래 내역에서 이 돈이 환불됐는지 봐 주세요.', '환불이 안 됐으면 환불해 주세요.'] },
  paidOnStoppedCartItem: { icon: '⚠️', what: '장바구니 예약 가운데 취소됐거나 환불된 것이 있어 그 확인 메일은 보내지 않았어요', money: PAID, guest: '장바구니 예약이 모두 확정됐다고 나와요',
    note: '나머지 예약은 그대로 진행해요.',
    todo: ['PayPal 거래 내역에서 멈춘 예약의 돈이 환불됐는지 봐 주세요.', '환불이 안 됐으면 멈춘 예약의 금액만 환불해 주세요.'] },
  // ── 쿠폰·할인 코드 ──
  couponNotHeld: { icon: '⚠️', what: '끊겼던 결제를 이어서 하는데 쿠폰을 잡지 못했어요', money: PAID_UNKNOWN, guest: UNKNOWN,
    note: '예약은 그대로 진행해요.',
    todo: ['이 알림을 클로드에게 보내 쿠폰이 두 번 쓰이지 않았는지 봐 달라고 해 주세요.'] },
  couponNotHeldNoCharge: { icon: '⚠️', what: '끊겼던 결제를 이어서 하는데 쿠폰을 잡지 못했어요', money: PAID_UNKNOWN, guest: UNKNOWN,
    note: '이미 결제된 주문이면 예약하고, 아니면 새로 청구하지 않아요.',
    todo: ['이 알림을 클로드에게 보내 쿠폰이 두 번 쓰이지 않았는지 봐 달라고 해 주세요.'] },
  couponRefused: { icon: '⚠️', what: '쓸 수 없는 쿠폰이라 결제하기 전에 막았어요', money: NOT_PAID, guest: '쿠폰을 쓸 수 없다고 나와요',
    todo: '하실 일 없어요. 돈이 나가기 전에 막아서 환불할 것도 없어요.' },
  promoCountUnknown: { icon: '⚠️', what: '할인 코드를 몇 번 썼는지 맞추지 못해서 예약을 멈췄어요', money: PAID, guest: SEES_REVIEW,
    todo: ['이 알림을 클로드에게 보내 할인 코드 횟수를 맞추고 예약을 마저 해 달라고 해 주세요.', '오래 걸리면 손님께 결제는 받았고 확인 중이라고 알려 주세요.'] },
  promoOverNotRefunded: { icon: '🚨', what: '할인 코드가 다 쓰여서 예약을 멈췄는데 환불을 하지 못했어요', money: PAID, guest: SEES_REVIEW,
    todo: ['PayPal 거래 내역에서 이 결제를 찾아 환불해 주세요.', '환불했으면 이 알림을 클로드에게 보내 주세요.'] },
  promoOverRefunding: { icon: '⚠️', what: '할인 코드가 다 쓰여서 예약을 멈추고 환불하는 중이에요', money: PAID, guest: UNKNOWN,
    todo: ['곧 환불 결과 알림이 한 번 더 와요. 기다려 주세요.', '안 오면 PayPal 거래 내역에서 환불됐는지 보고, 안 됐으면 환불해 주세요.'] },
  promoOverRefunded: { icon: '✅', what: '할인 코드가 다 쓰여서 예약을 멈추고 돈을 돌려드렸어요', money: paid('나갔던 돈을 모두 돌려드렸어요'), guest: '할인 코드가 다 쓰여 환불했다고 나와요',
    todo: '하실 일 없어요. 환불까지 끝났어요.' },
  promoOverRefundUnsure: { icon: '🚨', what: '할인 코드가 다 쓰여서 예약을 멈췄는데 환불이 끝나지 않았어요', money: PAID, guest: '할인 코드가 다 쓰였다고 나와요',
    todo: [SEE_PAYPAL_REFUND, '안 나갔으면 환불해 주세요.'] },
  // ── 좌석 ──
  seatFull: { icon: '🚨', what: '자리가 다 찬 시간에 결제가 하나 더 들어와서 예약을 멈춰 뒀어요', money: PAID, guest: SEES_REVIEW,
    note: '확인 메일은 보내지 않았어요. 두 가지 가운데 하나를 해 주세요.',
    todo: [`받을 수 있으면: ${RECOVERY}의 "멈춘 후속처리"에서 이 예약 받기를 눌러 주세요. 확인 메일이 나가요.`, `받을 수 없으면: 손님께 다른 시간을 권하거나 ${BOOKINGS}에서 환불해 주세요.`] },
  seatClosed: { icon: '🚨', what: '닫았거나 지운 시간대에 결제가 끝나서 예약을 멈춰 뒀어요', money: PAID, guest: SEES_REVIEW,
    note: '확인 메일은 보내지 않았어요. 두 가지 가운데 하나를 해 주세요.',
    todo: [`받을 수 있으면: ${RECOVERY}의 "멈춘 후속처리"에서 이 예약 받기를 눌러 주세요. 확인 메일이 나가요.`, `받을 수 없으면: 손님께 다른 시간을 권하거나 ${BOOKINGS}에서 환불해 주세요.`] },
  seatNotConfirmed: { icon: '⚠️', what: '예약은 됐는데 자리를 확정하지 못했어요', money: PAID, guest: SEES_CONFIRMED,
    note: '남은 자리 수가 실제보다 많게 보일 수 있어요.',
    todo: [`관리자 ${CALENDAR}에서 그날 인원이 정원을 넘지 않았는지 봐 주세요.`, '이 알림을 클로드에게 보내 자리 수를 맞춰 달라고 해 주세요.'] },
  seatUnknown: { icon: '⚠️', what: '예약은 됐는데 자리가 확정됐는지 아직 몰라요', money: PAID, guest: SEES_CONFIRMED,
    todo: [`관리자 ${CALENDAR}에서 그날 인원이 정원을 넘지 않았는지 봐 주세요.`, '이 알림을 클로드에게 보내 자리 수를 맞춰 달라고 해 주세요.'] },
  seatNoRecord: { icon: '⚠️', what: '주문에 자리 정보가 없어서 자리를 확정하지 않았어요', money: PAID, guest: SEES_CONFIRMED,
    note: '사이트를 고치는 사이에 만든 주문이거나, 누가 주문 내용을 바꿔 보낸 걸 수 있어요.',
    todo: [`관리자 ${CALENDAR}에서 이 예약의 자리가 있는지 봐 주세요.`, '이 알림을 클로드에게 보내 진짜 주문인지 봐 달라고 해 주세요.'] },
  seatKept: { icon: '⚠️', what: '취소·환불은 끝났는데 자리는 비우지 않았어요', money: refund('끝났어요'), guest: UNKNOWN,
    note: '이 예약이 자리를 확정한 기록이 없어요. 다른 손님 자리를 지울까 봐 그대로 뒀어요.',
    todo: [`관리자 ${CALENDAR}에서 그날 예약 인원을 봐 주세요.`, '자리가 덜 비었으면 이 알림을 클로드에게 보내 맞춰 달라고 해 주세요.'] },
  seatStuck: { icon: '🚨', what: '취소·환불은 끝났는데 자리가 잠긴 채 남았어요', money: refund('끝났어요'), guest: UNKNOWN,
    note: '그대로 두면 빈자리를 팔 수 없어요.',
    todo: ['이 알림을 클로드에게 보내 자리를 비워 달라고 해 주세요.'] },
  // ── 뜻밖의 오류 ──
  errorOpenPayment: { icon: '🚨', what: '손님이 결제 창을 열지 못했어요', money: NOT_PAID, guest: SEES_TRY_AGAIN, todo: MAYBE_SELF_HEAL },
  errorBeforeCharge: { icon: '🚨', what: '결제를 받기 전에 오류가 나서 멈췄어요', money: paid('이번에는 돈이 나가지 않았어요'), guest: SEES_TRY_AGAIN, todo: MAYBE_SELF_HEAL },
  errorWhileCharging: { icon: '🚨', what: '결제를 받다가 오류가 났어요', money: PAID_UNKNOWN, guest: '결제가 안 됐다고 나올 수 있어요',
    todo: [SEE_PAYPAL, `결제가 있는데 관리자 ${BOOKINGS}에 예약이 없으면 이 알림을 클로드에게 보내 주세요.`] },
  errorBeforeRefund: { icon: '🚨', what: '손님이 예약을 취소하지 못했어요', money: refund('아직 보내지 않았어요'), guest: '취소가 안 됐다고 나와요',
    todo: [`관리자 ${BOOKINGS}에서 이 예약이 아직 확정인지 봐 주세요.`, '손님께 연락해 취소를 도와 주세요.'] },
  // ── 환불 ──
  refundUnknown: { icon: '🚨', what: '환불이 됐는지 아직 몰라요', money: REFUND_UNKNOWN, guest: '"환불 처리를 확인 중"이라고 나와요',
    note: NO_DOUBLE_REFUND,
    todo: [SEE_PAYPAL_REFUND, '본 결과와 이 알림을 클로드에게 보내 예약 상태를 맞춰 달라고 해 주세요.'] },
  refundUnknownByAdmin: { icon: '🚨', what: '관리자 화면에서 한 환불이 됐는지 아직 몰라요', money: REFUND_UNKNOWN, guest: UNKNOWN,
    note: `손님께 환불 메일은 보내지 않았어요. ${NO_DOUBLE_REFUND}`,
    todo: [SEE_PAYPAL_REFUND, '본 결과와 이 알림을 클로드에게 보내 예약 상태를 맞춰 달라고 해 주세요.'] },
  refundAmountOdd: { icon: '🚨', what: '환불된 금액이 결제한 금액과 달라요', money: refund('나갔는데 금액이 맞는지 몰라요'), guest: UNKNOWN,
    note: `손님께 환불 메일은 보내지 않았어요. ${NO_DOUBLE_REFUND}`,
    todo: ['PayPal 거래 내역에서 얼마가 환불됐는지 봐 주세요.', '본 금액과 이 알림을 클로드에게 보내 예약 상태를 맞춰 달라고 해 주세요.'] },
  refundPending: { icon: '🟠', what: '환불을 보냈는데 PayPal이 아직 처리하고 있어요', money: refund('아직 끝나지 않았어요'), guest: SEES_CANCELED,
    todo: ['며칠 뒤 PayPal 거래 내역에서 환불이 끝났는지 봐 주세요.', '환불이 실패했으면 다시 환불하고 손님께 알려 주세요.'] },
  refundPendingByAdmin: { icon: '🟠', what: '관리자 화면에서 한 환불을 PayPal이 아직 처리하고 있어요', money: refund('아직 끝나지 않았어요'), guest: UNKNOWN,
    todo: ['며칠 뒤 PayPal 거래 내역에서 환불이 끝났는지 봐 주세요.', '환불이 실패했으면 다시 환불하고 손님께 알려 주세요.'] },
  refundPendingNoMail: { icon: '🟠', what: '관리자 화면에서 한 환불을 PayPal이 아직 처리하고 있어요', money: refund('아직 끝나지 않았어요'), guest: UNKNOWN,
    note: '손님께 환불 메일은 아직 보내지 않았고, 자리도 비우지 않았어요.',
    todo: ['며칠 뒤 PayPal 거래 내역에서 환불이 끝났는지 봐 주세요.', '끝났으면 손님께 환불됐다고 알려 주세요.'] },
  refundAlertMissed: { icon: '⚠️', what: '취소·환불은 했는데 알림 몇 개가 안 갔어요', money: refund('PayPal에 보냈어요'), guest: UNKNOWN,
    todo: [`관리자 ${BOOKINGS}에서 이 예약이 취소로 바뀌었는지 봐 주세요.`, `알림이 계속 빠지면 ${TO_CLAUDE}`] },
  adminRefundDone: { icon: '🧾', what: '관리자 화면에서 전액 환불했어요', money: refund('끝났어요'), todo: '하실 일 없어요. 환불까지 끝났어요.' },
  adminRefundSent: { icon: '🧾', what: '관리자 화면에서 전액 환불을 보냈어요', money: refund('아직 끝나지 않았어요'),
    note: '환불이 끝나면 사이트가 손님께 메일을 보내고 자리를 비워요.',
    todo: '끝날 때까지 기다리시면 돼요. 7일이 지나도 안 끝나면 다시 알려 드려요.' },
  guestCancelHeld: { icon: '🟠', what: '손님이 취소를 눌렀는데, 먼저 보낸 환불이 있어 멈췄어요', money: REFUND_UNKNOWN, guest: '"환불 처리를 확인 중"이라고 나와요',
    note: '우리가 보낸 환불의 결과를 아직 몰라요. PayPal에서 따로 환불하지 마세요. 돈이 두 번 나갈 수 있어요.',
    todo: ['10분 뒤에도 PayPal 거래 내역에 환불이 없으면, 먼저 했던 환불을 같은 금액으로 한 번 더 눌러 주세요. 두 번 나가지 않아요.', '예약을 취소할지, 얼마를 더 돌려드릴지 정해서 손님께 직접 알려 주세요.'] },
  dispatchCanceled: { icon: '🚐', what: '차나 기사를 구하지 못해 예약을 취소하고 전액 환불했어요', money: refund('PayPal에 보냈어요'), todo: ['PayPal 거래 내역에서 환불이 끝났는지 봐 주세요.'] },
  dispatchCanceledNoRefund: { icon: '🚐', what: '차나 기사를 구하지 못해 예약을 취소했어요. 환불은 아직 안 나갔어요', money: refund('안 나갔어요. PayPal 결제 번호가 없어요'),
    todo: ['손님이 돈을 낸 곳에서 직접 전액 환불해 주세요.', `보낸 뒤 관리자 ${PAYMENTS} 화면의 이 예약에서 "직접 송금했어요"를 눌러 주세요. 손님께 메일이 가요.`] },
  // ── PayPal 이 보내 온 소식 ──
  refundDone: { icon: '💸', what: 'PayPal에서 환불이 끝나서 예약을 환불로 바꿨어요', money: refund('모두 돌려드렸어요'), todo: '하실 일 없어요. 환불까지 끝났어요.' },
  refundPartDone: { icon: '💸', what: 'PayPal에서 일부 환불이 나갔어요', money: refund('일부만 돌려드렸어요'),
    todo: ['돌려드릴 금액이 이게 맞는지만 봐 주세요.'] },
  refundNews: { icon: '💸', what: 'PayPal에서 환불 소식이 와서 예약에 적었어요', money: refund('아직 끝나지 않았을 수 있어요'),
    todo: ['PayPal 거래 내역에서 환불이 끝났는지 봐 주세요.'] },
  refundFailed: { icon: '🚨', what: '환불이 실패해서 손님이 돈을 못 받았어요', money: refund('안 됐어요'), guest: UNKNOWN,
    note: '예약은 "환불 실패"로 바꿔 뒀어요. 저절로 다시 환불하지 않아요.',
    todo: ['PayPal 거래 내역에서 왜 실패했는지 보고 다시 환불해 주세요.', '손님께 환불이 늦어진다고 알려 주세요.'] },
  refundFailedNoBooking: { icon: '🚨', what: '환불이 실패했는데 어느 예약인지 못 찾았어요', money: refund('안 됐어요'), guest: UNKNOWN,
    todo: ['PayPal 거래 내역에서 어느 손님의 환불인지 찾아 주세요.', '다시 환불하고 손님께 알려 주세요.'] },
  refundPendingNoBooking: { icon: '⚠️', what: '환불이 늦어지고 있는데 장바구니의 어느 예약인지 몰라요', money: refund('아직 끝나지 않았어요'), guest: UNKNOWN,
    todo: ['PayPal 거래 내역에서 어느 손님의 환불인지 찾아 주세요.', '며칠 뒤 환불이 끝났는지 봐 주세요.'] },
  refundNoBooking: { icon: '⚠️', what: 'PayPal에서 환불이 나갔는데 어느 예약인지 못 찾았어요', money: refund('PayPal이 환불했다고 알려 왔어요'), guest: UNKNOWN,
    todo: ['PayPal 거래 내역에서 어느 손님의 환불인지 찾아 주세요.', `관리자 ${BOOKINGS}에서 그 예약이 아직 확정이면 이 알림을 클로드에게 보내 주세요.`] },
  refundWhichCartItem: { icon: '⚠️', what: '장바구니 예약 가운데 어느 것이 환불됐는지 몰라요', money: refund('PayPal이 환불했다고 알려 왔어요'), guest: UNKNOWN,
    todo: ['PayPal 거래 내역의 환불 금액을 보고 어느 예약인지 골라 주세요.', '고른 예약과 이 알림을 클로드에게 보내 주세요.'] },
  refundManualAmbiguous: { icon: '⚠️', what: '환불 소식이 왔는데 여러 예약에 같은 입금 번호가 적혀 있어요', money: REFUND_UNKNOWN, guest: UNKNOWN,
    note: '예약은 그대로 뒀어요.', todo: [SEE_PAYPAL_REFUND, NO_DOUBLE_REFUND] },
  refundNotWritten: { icon: '🚨', what: '환불 소식이 왔는데 예약에 적지 못했어요', money: refund('PayPal이 환불했다고 알려 왔어요'), guest: UNKNOWN,
    note: 'PayPal이 같은 소식을 다시 보내면 그때 다시 적어 봐요.',
    todo: [`조금 뒤 관리자 ${BOOKINGS}에서 이 예약이 환불로 바뀌었는지 봐 주세요.`, '안 바뀌었으면 이 알림을 클로드에게 보내 주세요.'] },
  paidAfterClosed: { icon: '🚨', what: '결제가 안 된 걸로 보고 닫은 주문에 돈이 들어왔어요', money: PAID, guest: UNKNOWN,
    note: '예약은 확정하지 않았고, 저절로 환불하지도 않아요.',
    todo: [`관리자 ${REVIEWS}에서 이 주문을 봐 주세요.`, '예약으로 받을지 환불할지 정해 주세요.'] },
  paidNoBookingNumber: { icon: '⚠️', what: '돈이 들어왔는데 어느 예약인지 몰라요', money: PAID, guest: UNKNOWN,
    note: 'PayPal 메모에 예약번호가 없어요.',
    todo: ['PayPal 거래 내역에서 누가 보냈는지 봐 주세요.', `관리자 ${PAYMENTS}의 입금 확인 대기에서 맞는 예약을 찾아 입금을 확인해 주세요.`] },
  paidNoBooking: { icon: '⚠️', what: '돈이 들어왔는데 그 번호의 예약이 없어요', money: PAID, guest: UNKNOWN,
    todo: ['PayPal 거래 내역에서 누가 보냈는지 봐 주세요.', '손님께 어느 예약인지 물어봐 주세요.'] },
  paidWrongAmount: { icon: '⚠️', what: '들어온 돈이 예약 금액과 달라요', money: PAID, guest: UNKNOWN,
    note: '예약은 아직 확정하지 않았어요.',
    todo: ['모자라면 손님께 더 받을지, 남으면 돌려줄지 정해 주세요.', `정했으면 관리자 ${PAYMENTS}에서 입금을 확인해 주세요.`] },
  paidNotConfirmed: { icon: '🚨', what: '돈은 들어왔는데 예약을 확정하지 못했어요', money: PAID, guest: UNKNOWN,
    note: 'PayPal이 같은 소식을 다시 보내면 그때 다시 해 봐요.',
    todo: [`조금 뒤 관리자 ${PAYMENTS}에서 이 예약이 결제완료로 바뀌었는지 봐 주세요.`, '안 바뀌었으면 그 화면에서 입금을 확인해 주세요.'] },
  testAndRealMixed: { icon: '🚨', what: '시험용 결제와 진짜 결제가 섞여 들어와서 막았어요', money: PAID_UNKNOWN, guest: UNKNOWN,
    note: '예약은 바꾸지 않았어요.', todo: [TO_CLAUDE] },
  paypalNewsUnproven: { icon: '🚨', what: 'PayPal이 보낸 게 맞는지 알 수 없는 소식이 왔어요', money: PAID_UNKNOWN, guest: UNKNOWN,
    note: '예약은 바꾸지 않았어요. 같은 이유의 알림은 1시간에 한 번만 와요.',
    todo: ['오늘 PayPal에 들어온 돈이 관리자 화면에도 다 있는지 봐 주세요.', `빠진 게 있거나 계속 오면 ${TO_CLAUDE}`] },
  paypalNewsOff: { icon: '🚨', what: 'PayPal 소식을 받는 설정이 빠져 있어요', money: PAID_UNKNOWN, guest: UNKNOWN,
    note: '고칠 때까지 결제와 환불 소식을 저절로 받지 못해요.',
    todo: [TO_CLAUDE, '그때까지는 PayPal 거래 내역을 직접 봐 주세요.'] },
  // ── 결제한 뒤에 할 일(확인 메일·바우처·AI 일정) ──
  mailUnknown: { icon: '⚠️', what: '예약 확인 메일이 손님께 갔는지 몰라요', money: PAID, guest: UNKNOWN,
    note: '두 번 갈까 봐 저절로 다시 보내지 않아요.', todo: [TELL_BY_HAND, SEND_BY_HAND] },
  mailUnknownLinkHeld: { icon: '⚠️', what: '예약 확인 메일이 손님께 갔는지 몰라요', money: PAID, guest: UNKNOWN,
    note: '예약 관리(취소) 링크 메일도 아직 안 보냈어요. 두 번 갈까 봐 저절로 다시 보내지 않아요.',
    todo: [`${TELL_BY_HAND} ${SEND_BY_HAND}`, `관리자 ${BOOKINGS}의 "링크 전달 확인 필요"에서 관리 링크를 다시 보내 주세요.`] },
  receiptMailUnknown: { icon: '⚠️', what: '입금 확인 메일이 손님께 갔는지 몰라요', money: PAID, guest: UNKNOWN,
    note: '예약은 확정됐어요. 두 번 갈까 봐 저절로 다시 보내지 않아요.', todo: [TELL_BY_HAND, SEND_BY_HAND] },
  afterPaymentFailed: { icon: '⚠️', what: '예약은 됐는데 확인 메일 같은 뒷일이 안 됐어요', money: PAID, guest: UNKNOWN,
    note: '저절로 다시 해 봐요.',
    todo: ['지금은 기다려 주세요. 여러 번 해도 안 되면 알림이 한 번 더 와요.'] },
  afterPaymentUnknown: { icon: '🚨', what: '예약은 됐는데 확인 메일 같은 뒷일이 끝났는지 몰라요', money: PAID, guest: UNKNOWN,
    note: '두 번 갈까 봐 저절로 다시 하지 않아요. 확인하기 전에는 다시 보내지 마세요.', todo: [TELL_BY_HAND, SEND_BY_HAND] },
  afterPaymentWrongData: { icon: '🚨', what: '예약은 됐는데 결제 정보가 안 맞아 확인 메일 같은 뒷일이 멈췄어요', money: PAID, guest: UNKNOWN,
    note: '저절로 다시 하지 않아요. 고치기 전에 다시 보내면 또 안 돼요.',
    todo: ['이 알림을 클로드에게 보내 이 예약의 금액과 결제 번호를 고쳐 달라고 해 주세요.', `고친 뒤 관리자 ${RECOVERY}에서 다시 보내 주세요.`] },
  afterPaymentGaveUp: { icon: '🚨', what: '예약은 됐는데 확인 메일 같은 뒷일이 여러 번 해도 안 됐어요', money: PAID, guest: UNKNOWN,
    note: '이제 저절로 다시 하지 않아요.',
    todo: [`관리자 ${RECOVERY}에서 이 예약을 찾아 다시 보내 주세요.`, `그래도 안 되면 ${TO_CLAUDE}`] },
  paidMoneyGone: { icon: '🚨', what: '예약은 저장됐는데 PayPal에서 그 결제의 돈이 안 보여요', money: paid('PayPal이 거절했거나 이미 돌려줬을 수 있어요'), guest: UNKNOWN,
    note: '확인 메일은 보내지 않았고, 저절로 확정하지 않아요.',
    todo: ['PayPal 거래 내역에서 이 결제가 어떻게 됐는지 봐 주세요.', `돈이 없으면 이 예약을 취소해야 해요. ${TO_CLAUDE}`] },
  afterPaymentStuck: { icon: '🚨', what: '예약은 저장됐는데 확인 메일과 바우처가 나가지 않고 멈춰 있어요', money: PAID, guest: UNKNOWN,
    note: '사이트가 스스로 끝내지 못했어요.',
    todo: [`관리자 ${BOOKINGS}에서 이 예약이 있는지 봐 주세요.`, `있으면 ${TO_CLAUDE}`] },
  afterPaymentPart: { icon: '⚠️', what: '예약은 됐는데 뒷일 몇 가지가 안 됐어요', money: PAID, guest: UNKNOWN,
    todo: [`관리자 ${RECOVERY}에서 이 예약에 "실패"가 있는지 봐 주세요.`, `있으면 다시 보내고, 그래도 안 되면 ${TO_CLAUDE}`] },
  amountUnreadable: { icon: '🚨', what: '예약 금액을 읽지 못해서 $0으로 적었어요', money: PAID, guest: '확인 메일과 바우처에 $0으로 나올 수 있어요',
    todo: ['PayPal 거래 내역에서 진짜 금액을 봐 주세요.', '본 금액과 이 예약번호를 클로드에게 알려 주고 고쳐 달라고 해 주세요.'] },
  confirmMailLateSoon: { icon: '⚠️', what: '곧 떠나는 손님께 확인 메일이 아직 안 갔어요', money: PAID, guest: UNKNOWN,
    note: '예약은 잘 저장됐어요. 1시간, 6시간, 24시간 뒤에 저절로 다시 보내 보고, 여행이 끝나면 멈춰요.',
    todo: ['손님께 채팅으로 예약이 됐다고 알려 주세요.'] },
  guestMailBadAddress: { icon: '🚨', what: '손님 메일 주소가 맞지 않아 확인 메일을 못 보냈어요', money: PAID, guest: UNKNOWN,
    note: '예약은 잘 저장됐어요. 없는 주소라서 저절로 다시 보내지 않아요.',
    todo: ['손님께 채팅으로 다른 메일 주소를 여쭤봐 주세요.', '새 주소와 이 예약번호를 클로드에게 알려 주고 확인 메일을 보내 달라고 해 주세요.'] },
  guestMailFailed: { icon: '⚠️', what: '손님께 메일을 보내지 못했어요', money: null, guest: UNKNOWN,
    note: '저절로 다시 보내 봐요.', todo: ['지금은 기다려 주세요. 여러 번 해도 안 되면 알림이 한 번 더 와요.'] },
  guestMailFailedNoRetry: { icon: '⚠️', what: '손님께 메일을 보내지 못했어요', money: null, guest: UNKNOWN,
    note: '저절로 다시 보내지 않아요.', todo: ['손님이 받았는지 확인하고, 안 받았으면 직접 보내 주세요.'] },
  guestMailGaveUp: { icon: '🚨', what: '손님께 메일을 여러 번 보내도 안 갔어요', money: null, guest: UNKNOWN,
    note: '이제 저절로 다시 보내지 않아요.', todo: ['메일 주소가 맞는지 보고 직접 보내 주세요.', '메일이 안 되면 채팅으로 알려 주세요.'] },
  planFailed: { icon: '⚠️', what: 'AI 일정 값을 받았는데 일정을 만들지 못했어요', money: PAID, guest: UNKNOWN,
    note: '저절로 다시 만들어 봐요.',
    todo: ['지금은 기다려 주세요. 여러 번 해도 안 되면 알림이 한 번 더 와요.'] },
  planGaveUp: { icon: '🚨', what: 'AI 일정 값을 받았는데 여러 번 해도 일정을 만들지 못했어요', money: PAID, guest: UNKNOWN,
    note: '이제 저절로 다시 만들지 않아요.',
    todo: ['이 알림을 클로드에게 보내 일정을 만들어 달라고 해 주세요.', '어려우면 환불해 주세요.'] },
  planNoInput: { icon: '🚨', what: 'AI 일정 값을 받았는데 여행 정보가 없어서 일정을 못 만들어요', money: PAID, guest: UNKNOWN,
    todo: ['손님께 여행 정보를 다시 적어 달라고 알려 주세요.', '어려우면 환불해 주세요.'] },
  planNoFood: { icon: '🚨', what: 'AI 일정 값을 받았는데 음식 조건에 맞는 식당을 못 찾아 일정을 못 만들어요', money: PAID, guest: '맞는 식당을 찾지 못했으니 다시 결제하지 말고 문의해 달라고 나와요',
    note: '식당이 모자라거나, 식당 자료를 잠깐 못 읽은 걸 수 있어요.',
    todo: ['이 알림을 클로드에게 보내 어느 쪽인지 보고 고쳐 달라고 해 주세요.', '어려우면 환불해 주세요.'] },
  planStopped: { icon: '🚨', what: 'AI 일정 값을 받았는데 일정을 저장하다가 멈췄어요', money: PAID, guest: '확인 중이니 다시 결제하지 말라고 나와요',
    note: '손님이 다시 눌러도 만들어지지 않아요.',
    todo: ['이 알림을 클로드에게 보내 일정을 다시 만들게 풀어 달라고 해 주세요.', '어려우면 환불해 주세요.'] },
  unknownAlert: { icon: '🚨', what: '결제나 예약에 확인할 일이 생겼어요', money: PAID_UNKNOWN, guest: UNKNOWN, todo: [TO_CLAUDE] },
};

export const PAYMENT_ALERT_NAMES = Object.freeze(Object.keys(ALERTS));

/** 바뀌지 않는 줄(손님 쪽·알아 둘 것·하실 일). */
function fixedLines(alert) {
  const todo = typeof alert.todo === 'string' ? [alert.todo] : alert.todo.map((line, i) => (alert.todo.length > 1 ? `${i + 1}. ${line}` : line));
  return [
    ...(alert.money ? [`<b>${alert.money[0]}:</b> ${alert.money[1]}`] : []),
    ...(alert.guest ? [`<b>손님 화면:</b> ${alert.guest}`] : []),
    ...(alert.note ? [alert.note] : []),
    '',
    '<b>지금 하실 일</b>',
    ...todo,
  ];
}

/** 디스코드 사본에 그대로 남길 줄(태그를 뺀 글). */
export const PAYMENT_ALERT_LINES = new Set(Object.values(ALERTS).flatMap(fixedLines).filter(Boolean).map((line) => line.replace(/<[^>]+>/g, '')));

/** 첫 줄(무슨 일인지). 운영 앱 알림의 제목은 이 문장과 글자가 같을 때만 쓴다(owner-alert-view.js). */
export const PAYMENT_ALERT_TITLES = new Set(Object.values(ALERTS).map((alert) => alert.what));
/** 앱 한 줄에는 빠지는 꼭 필요한 줄(안 간 메일, 배차 취소가 안 간 것, 다른 예약 번호). 이 줄이 있으면 운영 앱이 알려도 텔레그램에도 남긴다. */
export const PAYMENT_ALERT_NEEDS_FULL_TEXT = /<b>(?:아직 안 한 일|안 간 것|안 된 일|갔는지 모르는 것|다른 예약|다른 주문):<\/b>/;
/** 이 알림이 하나뿐인 기록인 것 — 운영 앱이 알려도 텔레그램에도 남긴다(owner-alerts.js). */
export const PAYMENT_ALERT_ONLY_RECORDS = new Set(Object.values(ALERTS).filter((alert) => alert.onlyRecord).map((alert) => alert.what));

const day = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '');
const money = (value) => { const n = typeof value === 'string' ? parseFloat(value) : value; return Number.isFinite(n) && n > 0 ? n : 0; };
export const usdText = (value) => (money(value) ? `$${money(value).toFixed(2)}` : '');
export const krwText = (value) => (money(value) ? `₩${Math.round(money(value)).toLocaleString('ko-KR')}` : '');

/** 주문 사본·장바구니·예약 문서에서 상품·날짜·금액만 읽는다. 이름·연락처·장소·메모는 읽지 않는다. */
function tripLines(trip) {
  if (!trip || typeof trip !== 'object') return [];
  try { return readTrip(trip); } catch { return []; } // 예약 줄을 못 읽어도 할 일은 알린다
}

/** 상품 이름을 못 읽어도 날짜·금액은 적는다. */
const productName = (type) => { try { return productDisplayLabel(type).slice(0, 60); } catch { return type.slice(0, 60); } };

function readTrip(trip) {
  const items = Array.isArray(trip.lines) ? trip.lines : null;
  const type = items ? 'cart' : trip.productType || trip.product;
  const dates = items ? items.map((l) => l && l.booking && (day(l.booking.tourDate) || day(l.booking.bookingDate) || day(l.booking.date) || day(l.booking.dateStart)))
    : [day(trip.tourDate) || day(trip.dateStart) || day(trip.bookingDate) || day(trip.date)];
  const usd = usdText(trip.amountUSD || trip.expectedUSD || trip.usdAmount || trip.amount || trip.priceUSD);
  const krw = krwText(trip.amountKRW || trip.expectedKRW || trip.totalKRW || trip.priceKRW);
  return [
    ['상품', typeof type === 'string' && type ? `${productName(type)}${items ? ` · ${items.length}건` : ''}` : ''],
    ['날짜', [...new Set(dates.filter(Boolean))].slice(0, 5).join(' · ')],
    ['금액', usd && krw ? `${usd} (${krw})` : usd || krw],
  ];
}

/**
 * 알림 글(텔레그램 HTML). 절대 throw 하지 않는다 — 글을 만들다 난 오류로 결제·환불이 막히면 안 된다.
 * @param {string} name ALERTS 의 이름
 * @param {object} [info]
 * @param {unknown} [info.ref]    예약·주문 번호
 * @param {object}  [info.trip]   주문 사본·예약 문서(상품·날짜·금액만 읽음)
 * @param {Array<[string, unknown]>} [info.facts] 예약 줄에 더할 것 [이름표, 값]. 같은 이름표가 trip 에도 있으면 그 자리에 이 값을 쓴다
 * @param {unknown[]} [info.tech] 맨 끝 "우리용" 줄(오류 코드·결제 번호)
 */
export function paymentAlertText(name, info) {
  try {
    return build(name, info || {});
  } catch (err) {
    console.error('[payment-alert-text] failed:', name, err && err.name);
    return `🚨 <b>${ALERTS.unknownAlert.what}</b>\n${TO_CLAUDE}\n<i>우리용: ${escapeTelegram(name)}</i>`;
  }
}

function build(name, { ref, trip, facts = [], tech = [] }) {
  const alert = Object.hasOwn(ALERTS, name) ? ALERTS[name] : ALERTS.unknownAlert;
  const extra = facts.filter((f) => f && f[1] != null && f[1] !== '');
  const tripRows = tripLines(trip);
  const given = (label) => String((extra.find((f) => f[0] === label) || ['', ''])[1]).slice(0, 300);
  const known = [
    ['예약번호', ref ? `<code>${escapeTelegram(String(ref).slice(0, 80))}</code>` : ''],
    ...tripRows.map(([label, value]) => [label, escapeTelegram(given(label) || value)]),
    ...extra.filter(([label]) => !tripRows.some((row) => row[0] === label)).map(([label, value]) => [label, escapeTelegram(String(value).slice(0, 300))]),
  ].filter(([, value]) => value).map(([label, value]) => `<b>${label}:</b> ${value}`);
  const codes = tech.filter((t) => t != null && t !== '').map((t) => escapeTelegram(String(t).replace(/\s+/g, ' ').slice(0, 300)));
  return [
    `${alert.icon} <b>${alert.what}</b>`,
    '',
    ...(known.length ? [...known, ''] : []),
    ...fixedLines(alert),
    ...(codes.length ? ['', `<i>우리용: ${codes.join(' · ')}</i>`] : []),
  ].join('\n');
}
