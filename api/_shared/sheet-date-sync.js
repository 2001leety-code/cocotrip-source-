/**
 * 손님이 날짜를 바꾼 뒤 구글 시트의 같은 예약 줄 투어날짜(F열)도 고친다 (2026-12-25, 스위치 sheet_date_sync_enabled, 기본 꺼짐).
 *
 * 예약은 이미 바뀌었다. 여기서는 무엇이 잘못돼도 던지지 않고, 운영자 알림에 넣을 줄만 돌려준다.
 * 고친 것을 시트에서 다시 읽어 본 때만 고쳤다고 말한다. 그 밖에는 지금처럼 직접 고쳐 달라고 하고 까닭을 붙인다.
 */
import { updateBookingTourDate } from '../_google-sheets.js';
import { isAdminBypassBooking } from './admin-bypass-detector.js';
import { isKnownTestBooking } from './booking-test-flags.js';
import { within } from './notify.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { SHEET_DATE_LINES, SHEET_MANUAL_LINE } from './sheet-date-lines.js';

/** 시트 일에 쓰는 시간. 이만큼 지나면 결과를 기다리지 않고 알린다. */
export const SHEET_DATE_BUDGET_MS = 6000;

/** 스위치. 못 읽거나 늦으면 꺼짐 — 손님 답이 여기서 막히지 않게. */
export const sheetDateSyncOn = (db) => within(1500, getFailClosedRuntimeFlag(db, 'sheet_date_sync_enabled'), false);

/** @returns {Promise<string>} 운영자 알림의 시트 줄. 던지지 않는다. */
export async function syncSheetDate({ bookingID, booking, orderID, newDate }) {
  // 시험 예약은 시트를 건드리지 않는다.
  if (isKnownTestBooking(bookingID, booking) || isAdminBypassBooking({ ...booking, id: bookingID })) return SHEET_MANUAL_LINE;
  const progress = { sent: false };
  const signal = AbortSignal.timeout(SHEET_DATE_BUDGET_MS);
  let result;
  try {
    result = await within(
      SHEET_DATE_BUDGET_MS,
      updateBookingTourDate({ transactionId: orderID, oldDate: booking.tourDate, newDate, signal, progress }),
      null, // 늦음. 신호가 함께 끊겨 이 뒤에 새 쓰기는 시작되지 않는다
    );
  } catch (err) {
    console.error('[sheet-date-sync] 실패:', err.code || err.name || 'error');
  }
  const state = result ? result.state : progress.sent ? 'unknown' : 'read_failed';
  if (state === 'updated') return [SHEET_DATE_LINES.updated, result.memoHasDate && SHEET_DATE_LINES.memo].filter(Boolean).join('\n');
  if (state === 'unknown') return SHEET_DATE_LINES.unknown;
  return `${SHEET_MANUAL_LINE}\n${SHEET_DATE_LINES[state]}`;
}
