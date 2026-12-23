/**
 * POST /api/admin-update-booking
 *
 * 어드민 캘린더(/admin)에서 예약 카드 → "배차 상세" 폼 저장 시 호출.
 *
 * Action: 'dispatch'
 *   1. drivers/{driverChatId} 조회 + active=true 검증
 *   2. bookings/{orderID} 도큐먼트 update:
 *        - driverChatId, driverName, driverVehicle, dispatchMemo
 *        - dispatchedAt, dispatchedBy='admin'
 *   3. 기사봇으로 [수락/거절] 인라인 키보드 발송 (sendDispatchToDriver 재사용)
 *   4. 어드민 채널에 "배차 요청 발송 · 수락 대기" 알림
 *
 * Action: 'record'
 *   운행 종료 시각과 초과 비용만 적는다. 배차 칸은 건드리지 않고 기사에게도 보내지 않는다.
 *
 * 기존 /api/admin-booking-action 과는 별도 endpoint:
 *   - admin-booking-action: pending_bookings (PayPal 결제 신고 매칭)
 *   - admin-update-booking: bookings (확정 예약의 배차/운영 필드 수정)
 *
 * Auth: Firebase Admin token (verifyAdminToken — ADMIN_EMAIL 매칭).
 *
 * Body:
 *   {
 *     orderID,            // 'CT-...' or 'MANUAL-...' (bookings doc ID)
 *     action: 'dispatch' | 'record',
 *     driverChatId,       // 기사 chat_id (string)
 *     dispatchMemo,       // (옵션) 픽업 위치 / 특이사항
 *     seen,               // (dispatch 필수) 배차 창을 열 때 본 예약 내용(dispatchStamp). 저장된 것과 다르면 보내지 않는다
 *     actualEndAt,        // (옵션) ISO 8601 datetime — 운행 종료 시간. 시간대가 없으면 한국 시각
 *     extraCost,          // (옵션) 톨비/야간할증 등 (KRW)
 *   }
 *   옵션 칸이 없으면 안 건드린 것이고, 빈 글자면 일부러 비운 것이다. 비운 것은 저장된 값도 지운다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { captureError } from './_shared/sentry.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { bookingState, dispatchStamp, earlierDriverOf, timeMs, withPendingRefund } from './_shared/booking-state.js';
import { FieldValue } from 'firebase-admin/firestore';
import { sendDispatchToDriver } from './_shared/dispatch-helpers.js';
import { notify } from './_shared/notify.js';
import { productDisplayLabel } from './_shared/pricing.js';
import { buildAdminJsonCors } from './_shared/cors.js';

export const config = { runtime: 'nodejs' };
export const maxDuration = 30;

// PR #437 (W-H11): per-request origin allowlist — was wildcard '*'.
const JSON_HEADERS_STATIC = { 'Cache-Control': 'no-store' };
const CORS_METHODS = 'POST, OPTIONS';

const VALID_ACTIONS = new Set(['dispatch', 'record']);

/** 운행 종료 시각과 초과 비용. 보낸 칸만 바꾼다. 읽을 수 없는 시각이면 null. */
function tripRecord({ actualEndAt, extraCost }) {
  const updates = {};
  if (actualEndAt != null) {
    if (actualEndAt === '') updates.actualEndAt = FieldValue.delete();
    else {
      const ms = timeMs(actualEndAt);
      if (!ms) return null;
      updates.actualEndAt = new Date(ms);
    }
  }
  if (extraCost != null) updates.extraCost = extraCost === '' ? FieldValue.delete() : Number(extraCost) || 0;
  return updates;
}

function _err(error, code = 'UNKNOWN_ERROR') {
  return { ok: false, error, code };
}

export default async function handler(req, res) {
  const JSON_HEADERS = { ...JSON_HEADERS_STATIC, ...buildAdminJsonCors(req, { methods: CORS_METHODS }) };
  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }
  if (req.method !== 'POST') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify(_err('POST only', 'METHOD_NOT_ALLOWED')));
  }

  const tokenAuth = await verifyAdminToken(req);
  if (!tokenAuth.ok) {
    res.writeHead(tokenAuth.status || 401, JSON_HEADERS);
    return res.end(JSON.stringify(_err(tokenAuth.error || 'auth required', 'AUTH_FAILED')));
  }
  const adminUid = tokenAuth.uid;
  const adminEmail = tokenAuth.email;

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const { orderID, action, driverChatId, dispatchMemo, seen } = body;

    if (!orderID) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err('orderID required', 'MISSING_ORDER_ID')));
    }
    if (!VALID_ACTIONS.has(action)) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err(`Invalid action. Allowed: ${[...VALID_ACTIONS].join(', ')}`, 'INVALID_ACTION')));
    }

    const adminDb = initAdminDb('admin-update-booking');
    if (!adminDb) {
      res.writeHead(500, JSON_HEADERS);
      return res.end(JSON.stringify(_err('Firestore unavailable', 'FIRESTORE_UNAVAILABLE')));
    }

    const record = tripRecord(body);
    if (!record) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err('운행 종료 시각을 읽을 수 없습니다.', 'INVALID_TIME')));
    }

    // ──────── Action: record ─────────────────────────────────────────
    if (action === 'record') {
      const bookingRef = adminDb.collection('bookings').doc(orderID);
      const saved = await adminDb.runTransaction(async (tx) => {
        const latest = await tx.get(bookingRef);
        if (!latest.exists) return false;
        if (Object.keys(record).length) tx.update(bookingRef, { ...record, updatedAt: FieldValue.serverTimestamp() });
        return true;
      });
      res.writeHead(saved ? 200 : 404, JSON_HEADERS);
      return res.end(JSON.stringify(saved ? { ok: true, data: { orderID } } : _err('예약을 찾을 수 없습니다. 삭제됐을 수 있습니다.', 'NOT_FOUND')));
    }

    // ──────── Action: dispatch ─────────────────────────────────────────
    if (action === 'dispatch') {
      if (!driverChatId) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err('driverChatId required', 'MISSING_DRIVER')));
      }
      if (!/^\d+$/.test(String(driverChatId))) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err('driverChatId must be numeric', 'INVALID_DRIVER')));
      }

      // 1. 예약 조회
      const bookingRef = adminDb.collection('bookings').doc(orderID);
      const bookingSnap = await bookingRef.get();
      if (!bookingSnap.exists) {
        res.writeHead(404, JSON_HEADERS);
        return res.end(JSON.stringify(_err('예약을 찾을 수 없습니다. 삭제됐을 수 있습니다.', 'NOT_FOUND')));
      }
      let booking = bookingSnap.data();

      // 2. 기사 조회 (active=true 검증)
      const driverSnap = await adminDb.collection('drivers').doc(String(driverChatId)).get();
      if (!driverSnap.exists) {
        res.writeHead(404, JSON_HEADERS);
        return res.end(JSON.stringify(_err('기사 목록에 없는 기사입니다. 창을 닫고 다시 열어 주세요.', 'DRIVER_NOT_FOUND')));
      }
      const driver = driverSnap.data();
      if (driver.active === false) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(`${driver.name || '이 기사'} 기사는 쉬는 기사로 되어 있어 보낼 수 없습니다.`, 'DRIVER_INACTIVE')));
      }

      // 3. bookings 도큐먼트 update
      const updates = {
        driverChatId: Number(driverChatId),
        driverName: driver.name || '',
        driverVehicle: driver.vehicle || '',
        driver: driver.name || '',          // 기존 필드 호환 (AdminCalendar 표시용)
        vehicleType: driver.vehicle || booking.vehicleType || '',
        dispatchedAt: FieldValue.serverTimestamp(),
        dispatchedBy: 'admin',
        dispatchedByUid: adminUid,
        dispatchedByEmail: adminEmail,
        dispatchedTo: { chatId: Number(driverChatId), name: driver.name || '' },
        // 새로 보내는 배차다. 앞 기사의 수락 기록을 지워야 새 기사가 수락할 수 있고, 수락 전에 배차 완료로 세지 않는다.
        dispatchStatus: 'sent',
        acceptedAt: FieldValue.delete(),
        dispatchedDriverId: FieldValue.delete(),
        dispatchOfferId: FieldValue.delete(), // 링크로 수락한 앞 기사 (driver-offer.js)
        driverCancelToldAt: FieldValue.delete(), // 앞선 취소를 알린 기록. 다시 취소되면 다시 알려야 한다
        ...record,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (dispatchMemo != null) updates.dispatchMemo = String(dispatchMemo).trim();

      // 창을 열어 둔 사이 취소·환불됐을 수 있다. 저장하는 순간의 상태로 다시 확인하고, 막히면 기사에게도 보내지 않는다.
      // 환불이 입금 목록에만 적힌 채 끊긴 예약도 막는다. 화면은 두 기록을 함께 읽는다(withPendingRefund).
      const copies = adminDb.collection('pending_bookings');
      const refused = await adminDb.runTransaction(async (tx) => {
        const latest = await tx.get(bookingRef);
        const linked = await tx.get(copies.where('paypalTransactionId', '==', orderID).limit(1));
        const own = await tx.get(copies.doc(orderID));
        const pending = linked.docs.length ? linked.docs[0].data() : own.exists ? own.data() : {};
        if (!latest.exists) return _err('예약을 찾을 수 없습니다. 삭제됐을 수 있습니다.', 'NOT_FOUND');
        const current = latest.data();
        const state = bookingState(withPendingRefund(current, pending));
        if (!state.canDispatch) {
          return _err(state.status === 'cancelled' || state.check
            ? '취소됐거나 결제·취소·환불을 확인 중인 예약이라 배차하지 않았습니다.'
            : state.ended ? '이미 끝난 운행이라 배차하지 않았습니다. 종료 시각과 비용은 [운행 기록]에 적어 주세요.'
            : !state.needsCar ? '차가 필요 없는 상품이라 배차하지 않았습니다.'
            : '아직 확정되지 않은 예약이라 배차하지 않았습니다.', 'NOT_DISPATCHABLE');
        }
        // 업데이트 전에 열어 둔 화면은 무엇을 보고 보냈는지 알려 주지 않는다.
        if (!seen) return _err('앱이 옛 화면이라 보내지 않았습니다. 화면을 새로고침한 뒤 다시 보내 주세요.', 'BOOKING_CHANGED');
        // 창을 연 뒤 날짜, 장소, 메모, 기사가 바뀌었으면 보낸 사람이 못 본 내용이 기사에게 간다.
        if (seen !== dispatchStamp(current)) {
          return _err('그사이 예약 내용이 바뀌어 보내지 않았습니다. 창을 닫고 바뀐 내용을 본 뒤 다시 보내 주세요.', 'BOOKING_CHANGED');
        }
        booking = current;
        // 새로 보낸 것을 기사가 수락하기 전까지는, 앞서 맡은 기사가 옛 내용으로 알고 있다. 보내면 지워지는 그 기록을 옮겨 둔다.
        const earlier = earlierDriverOf(current);
        tx.update(bookingRef, { ...updates, ...(earlier ? { earlierDriver: earlier } : {}) });
        return null;
      });
      if (refused) {
        res.writeHead(refused.code === 'NOT_FOUND' ? 404 : 409, JSON_HEADERS);
        return res.end(JSON.stringify(refused));
      }

      // 4. 기사봇으로 [수락/거절] 메시지 발송 (sendDispatchToDriver 재사용)
      // 메모를 안 건드렸으면 저장된 메모를, 비웠으면 빈 메모를 보낸다. booking 은 저장 직전에 읽은 것이다.
      const memo = String((dispatchMemo != null ? dispatchMemo : booking.dispatchMemo) || '').trim();
      const dispatchBooking = {
        ...booking,
        dispatchMemo: memo,
        memo: [booking.memo, memo].filter(Boolean).join(' / '),
      };
      const dispatchResult = await sendDispatchToDriver({
        orderID,
        booking: dispatchBooking,
        driverChatId: String(driverChatId),
        driver,
      });
      if (!dispatchResult.ok) {
        // 텔레그램 발송 실패해도 Firestore 업데이트는 이미 성공.
        // 못 보낸 것을 예약에 남겨 운영센터가 배차된 예약으로 세지 않게 한다. 그사이 다시 배차했으면 건드리지 않는다.
        await adminDb.runTransaction(async (tx) => {
          const latest = await tx.get(bookingRef);
          const current = latest.exists ? latest.data() : {};
          if (current.dispatchStatus !== 'sent' || String(current.driverChatId) !== String(driverChatId)) return;
          tx.update(bookingRef, { dispatchStatus: 'send_failed', updatedAt: FieldValue.serverTimestamp() });
        }).catch((e) => console.error('[admin-update-booking] send_failed 기록 실패:', e.message));
        // admin 에 명시적으로 에러 알림 (silent fail 금지).
        notify('error', `⚠️ 배차 텔레그램 발송 실패\n예약: <code>${orderID}</code>\n기사: ${driver.name} (<code>${driverChatId}</code>)\n사유: ${dispatchResult.error}`).catch(() => {});
        res.writeHead(207, JSON_HEADERS);
        return res.end(JSON.stringify({
          ok: true,
          partial: true,
          warning: `Firestore 업데이트 성공, 텔레그램 발송 실패: ${dispatchResult.error}`,
          data: { orderID, driverChatId, driverName: driver.name, seen: dispatchStamp({ ...booking, dispatchMemo: memo, driverChatId: String(driverChatId) }) },
        }));
      }

      // 5. 어드민 채널 "✅ 배차 완료" 알림
      const productLabel = productDisplayLabel(booking.productType) || booking.productType || '-';
      const adminText = [
        // 아직 수락 전이다. '배차 완료' 라고 하면 기사가 정해진 것으로 읽힌다.
        '📨 <b>배차 요청 발송 · 수락 대기</b>',
        '',
        `<b>예약:</b> <code>${orderID}</code>`,
        `<b>상품:</b> ${productLabel}`,
        `<b>날짜:</b> ${booking.tourDate || '-'}`,
        `<b>기사:</b> ${driver.name || '-'} (${driver.vehicle || '-'})`,
        // 메모에는 손님 전화나 객실이 적힐 수 있다. 내용은 기사에게만 가고, 여기에는 있다는 것만 적는다.
        memo ? '<b>메모:</b> 있음 (예약 캘린더에서 확인)' : null,
        '',
        '기사 응답을 기다리는 중...',
      ].filter(Boolean).join('\n');
      notify('booking', adminText).catch(() => {});

      res.writeHead(200, JSON_HEADERS);
      return res.end(JSON.stringify({
        ok: true,
        data: {
          orderID,
          driverChatId: Number(driverChatId),
          driverName: driver.name,
          driverVehicle: driver.vehicle,
          telegramMessageId: dispatchResult.messageId,
        },
      }));
    }

    // unreachable
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify(_err('unhandled action', 'UNHANDLED')));
  } catch (err) {
    console.error('[admin-update-booking] failed:', err.message);
    await captureError(err, { route: '/api/admin-update-booking', method: req.method, adminEmail });
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify(_err(err.message || 'internal error', 'INTERNAL_ERROR')));
  }
}
