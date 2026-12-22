/**
 * 예약 상태를 읽는 단 하나의 기준. 캘린더, 다가오는 일정, 배차 시간표, 배차 저장, 운영센터, 손익, 통계가 함께 쓴다.
 *
 * bookings 에는 상태가 둘이다. status 는 결제·취소 서버가 쓰는 실제 상태, adminStatus 는 운영자가 캘린더에서 바꾸는 표시다.
 * 표시는 실제를 덮지 못한다. 표시로 할 수 있는 일은 '운행종료' 와 '취소 표시' 둘뿐이고,
 * 입금 전 예약을 확정으로 만들거나 취소된 예약을 되살릴 수 없다.
 * 운영자가 직접 넣은 예약은 결제 서버가 관리하지 않으므로 표시가 곧 실제다.
 */
const CLOSED = new Set(['canceled', 'cancelled', 'refunded', 'rejected', 'failed']);
/** 취소·환불이 끝나지 않았거나 결과를 모르는 상태. 돈을 먼저 확인해야 한다. */
const REFUND_CHECK = new Set(['canceling', 'cancel_requested', 'refund_requested', 'refund_pending', 'refund_failed', 'refund_unknown']);
const lower = (value) => String(value || '').trim().toLowerCase();
const isCancelWord = (value) => value === 'canceled' || value === 'cancelled';
const plain = (value) => (value === 'confirmed' || value === 'completed' ? value : 'pending');

/** 운영자가 직접 넣은 예약. */
export function isOperatorEntered(raw = {}) {
  return lower(raw.createdBy) === 'admin' || lower(raw.paymentMethod) === 'admin-quick-book';
}

/**
 * @param {Record<string, any>} [raw] bookings 문서
 * @returns {{ status: 'pending' | 'confirmed' | 'completed' | 'cancelled', original: 'pending' | 'confirmed' | 'completed' | 'cancelled',
 *   closed: boolean, check: '' | 'calendar' | 'refund', canConfirm: boolean, canDispatch: boolean }}
 *   status = 보여 줄 상태, original = 캘린더 표시를 지웠을 때의 상태,
 *   closed = 실제로 취소·환불됨, check = 사람이 확인할 것 (calendar: 캘린더에서만 취소, refund: 취소·환불이 끝나지 않음),
 *   canConfirm = 캘린더에서 확정으로 바꿔도 되는 예약, canDispatch = 기사에게 보내도 되는 예약
 */
export function bookingState(raw = {}) {
  const real = lower(raw.status);
  const shown = lower(raw.adminStatus);
  if (CLOSED.has(real)) return { status: 'cancelled', original: 'cancelled', closed: true, check: '', canConfirm: false, canDispatch: false };
  if (REFUND_CHECK.has(real)) return { status: 'pending', original: 'pending', closed: false, check: 'refund', canConfirm: false, canDispatch: false };

  const operator = isOperatorEntered(raw);
  const own = operator || !real; // 결제 서버의 상태가 없으면 표시가 곧 상태다
  const original = plain(real);
  if (isCancelWord(shown)) {
    return { status: 'cancelled', original, closed: false, check: operator ? '' : 'calendar', canConfirm: false, canDispatch: false };
  }
  const status = own ? plain(shown || real) : original === 'confirmed' && shown === 'completed' ? 'completed' : original;
  return { status, original, closed: false, check: '', canConfirm: own && status === 'pending', canDispatch: status !== 'pending' };
}

/** @returns {'active' | 'cancelled' | 'check'} 취소로 셀지. check = 캘린더에서만 취소라 돈과 배차는 그대로다. */
export function bookingCancelState(raw = {}) {
  const { status, check } = bookingState(raw);
  if (check === 'calendar') return 'check';
  return status === 'cancelled' ? 'cancelled' : 'active';
}

/**
 * 배정된 기사. 기사가 수락하면 driver 만 새로 쓰이고 driverName·driverVehicle 은 앞 기사 것이 남을 수 있어 driver 를 먼저 본다.
 * @returns {{ name: string, chatId: string, vehicle: string }}
 */
export function assignedDriver(raw = {}) {
  const [driver, driverName] = [String(raw.driver || '').trim(), String(raw.driverName || '').trim()];
  const replaced = driver && driverName && driver !== driverName;
  return {
    name: driver || driverName,
    chatId: raw.driverChatId ? String(raw.driverChatId) : '',
    vehicle: String((replaced ? raw.vehicleType || raw.driverVehicle : raw.driverVehicle || raw.vehicleType) || ''),
  };
}
