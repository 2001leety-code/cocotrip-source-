/**
 * 손님이 날짜를 바꾼 뒤 구글 시트의 어느 날짜를 무엇으로 고칠지 운영자에게 알린다 (2026-12-25, 스위치 sheet_date_sync_enabled, 기본 꺼짐).
 *
 * 🔴 시트에 쓰지 않는다. 시트는 줄 번호로만 쓸 수 있어, 줄을 찾은 직후 운영자가 정렬하거나 줄을 지우면 다른 손님 줄의 날짜가 바뀐다.
 *    "예약번호가 이것일 때만 쓰기" 는 Google 에 없고, 줄에 붙이는 표시(developer metadata)가 정렬을 따라가는지는 공식 안내에 없다.
 *
 * 예약은 이미 바뀌었다. 여기서는 무엇이 잘못돼도 던지지 않고, 운영자 알림에 넣을 줄만 돌려준다.
 */
import { readBookingSheetDate } from '../_google-sheets.js';
import { isAdminBypassBooking } from './admin-bypass-detector.js';
import { isKnownTestBooking } from './booking-test-flags.js';
import { isCalendarDate } from './calendar-date.js';
import { within } from './notify.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { SHEET_DATE_LABEL, SHEET_DATE_LINES, SHEET_MANUAL_LINE } from './sheet-date-lines.js';

const SHEET_READ_MS = 4500;
const BOOKING_READ_MS = 1500;
/** 두 읽기에 쓰는 시간. 이만큼 지나면 결과를 기다리지 않고 알린다. */
export const SHEET_DATE_BUDGET_MS = SHEET_READ_MS + BOOKING_READ_MS;

/** 스위치. 못 읽거나 늦으면 꺼짐 — 손님 답이 여기서 막히지 않게. */
export const sheetDateSyncOn = (db) => within(1500, getFailClosedRuntimeFlag(db, 'sheet_date_sync_enabled'), false);

async function readSheet(orderID) {
  try {
    return await within(SHEET_READ_MS, readBookingSheetDate({ transactionId: orderID, signal: AbortSignal.timeout(SHEET_READ_MS) }), null) || { state: 'read_failed' };
  } catch (err) {
    console.error('[sheet-date-sync] 시트 읽기 실패:', err.code || err.name || 'error');
    return { state: 'read_failed' };
  }
}

/** 지금 예약 날짜. 못 읽으면 ''. */
async function currentDate(ref) {
  try {
    const snap = await within(BOOKING_READ_MS, ref.get(), null);
    const date = snap && snap.exists ? snap.data().tourDate : '';
    return isCalendarDate(date) ? date : '';
  } catch (err) {
    console.error('[sheet-date-sync] 예약 읽기 실패:', err.code || err.name || 'error');
    return '';
  }
}

/**
 * @param {{ ref: any, bookingID: string, booking: object, orderID: string, newDate: string }} args
 *   ref = 예약 문서. booking = 바꾸기 전 값. orderID = 시트 N열의 번호. newDate = 이 요청이 바꾼 날짜(적을 날짜로는 쓰지 않는다)
 * @returns {Promise<string>} 운영자 알림의 시트 줄. 던지지 않는다.
 */
export async function sheetDateNotice({ ref, bookingID, booking, orderID, newDate }) {
  // 시험 예약은 시트를 부르지 않는다.
  if (isKnownTestBooking(bookingID, booking) || isAdminBypassBooking({ ...booking, id: bookingID })) return SHEET_MANUAL_LINE;
  const sheet = await readSheet(orderID);
  // 시트를 읽는 사이 손님이 날짜를 또 바꿀 수 있다 → 적을 날짜는 요청이 들고 온 값이 아니라, 알리기 바로 전에 예약에서 읽은 값이다.
  const now = await currentDate(ref);
  if (!now) return `${SHEET_MANUAL_LINE}\n${SHEET_DATE_LINES.booking_unread}`;

  const again = now !== newDate && SHEET_DATE_LINES.changed_again;
  const memo = sheet.state === 'found' && (sheet.memo.includes(booking.tourDate) || /Last day: /.test(sheet.memo)) && SHEET_DATE_LINES.memo;
  // 바꿨다가 되돌린 예약이면 앞 알림("12일로 고쳐 주세요")이 남아 있거나 지금 고치는 중일 수 있다. 맞는 날짜를 함께 적는다.
  const find = orderID !== (booking.bookingRef || bookingID) && `시트에서 찾을 번호(PayPal거래ID 칸): ${orderID}`; // 알림 둘째 줄의 번호와 시트의 번호가 다를 때
  if (sheet.date === now) return [again, SHEET_DATE_LINES.same, `${SHEET_DATE_LABEL}: ${now}`, find, memo].filter(Boolean).join('\n');
  const why = sheet.state !== 'found' ? sheet.state : sheet.date ? 'fix' : 'not_plain';
  return [
    SHEET_MANUAL_LINE, again, SHEET_DATE_LINES[why],
    `${SHEET_DATE_LABEL}: ${sheet.date ? `${sheet.date} → ` : ''}${now}`,
    find,
    memo,
  ].filter(Boolean).join('\n');
}
