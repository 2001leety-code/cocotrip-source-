/**
 * GET /api/voucher?bookingID=...
 * Headers: Authorization: Bearer <Firebase ID token>
 *
 * 사용자 본인의 voucher PDF를 다운로드. PR #234 BookingDetailModal 에서 호출.
 * 내부 _generate-voucher.js (booking-processor 가 사용하는 동일 PDF 생성기) 를
 * 그대로 재사용해 confirmation email 첨부와 100% 동일한 결과물을 보장한다.
 *
 * 보안 (PR #418, Audit W-C2 — 2026-05-13):
 *   - 이전엔 query.userEmail 매칭 만으로 발급 → bookingID 추측 가능하면 (PNR 8자리)
 *     남의 voucher PDF (이름·항공편·픽업주소) 발급 가능. IDOR critical.
 *   - 이제 Authorization Bearer 검증 후 verified `auth.email` 로 booking 비교.
 *   - 직접 `<a href>` 다운로드 시 헤더 못 보내므로 client 는 fetch+blob 패턴
 *     (`src/lib/authFetch.ts` 의 `authDownload`).
 *   - status 검사: 취소·전액 환불·환불 확인 중 → 410, CONFIRMED/MODIFIED/COMPLETED 만 발급.
 *   - Cache-Control: private, no-store — voucher 는 PII 포함, 절대 캐시 금지.
 *
 * Vercel maxDuration: PR #424 (CZ5) 이후 Puppeteer + @sparticuz/chromium 사용 —
 * cold start 5-10s + render 2-5s. 30s 로 상향 (api/pdf/generate.js 와 동일 기준).
 */

import { initAdminDb } from './_ai_core/firestoreAdmin.js';
import { generateVoucherPDF } from './_generate-voucher.js';
import { captureError } from './_shared/sentry.js';
import { bookingGuestName } from './_shared/booking-contact.js';
import { isMemberBooking } from './_shared/booking-access.js';
import { asGuestSees } from './_shared/refund-request.js';
import { dispatchRefusal } from './_shared/dispatch-eligibility.js';
import { verifyUserToken } from './_shared/user-auth.js';

export const config = { maxDuration: 30 };

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function jsonErr(res, status, error, code = 'ERR') {
  setCors(res);
  res.setHeader('Content-Type', 'application/json');
  res.statusCode = status;
  return res.end(JSON.stringify({ ok: false, error, code }));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    setCors(res);
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== 'GET') {
    return jsonErr(res, 405, 'Method not allowed', 'METHOD_NOT_ALLOWED');
  }

  // PR #418 (Audit W-C2): require Authorization: Bearer <ID-token>.
  const auth = await verifyUserToken(req);
  if (!auth.ok) {
    return jsonErr(res, auth.status, auth.error, 'AUTH_REQUIRED');
  }

  // Vercel `req.query` is populated; fallback to URL parsing for safety.
  const q = req.query || {};
  let bookingID = String(q.bookingID || '').trim();
  if (!bookingID) {
    try {
      const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      bookingID = u.searchParams.get('bookingID') || '';
    } catch { /* noop */ }
  }
  if (!bookingID) {
    return jsonErr(res, 400, 'bookingID required', 'MISSING_FIELDS');
  }

  let booking;
  try {
    const db = initAdminDb();

    // 1차: bookings/{bookingID} 직접 조회 (cancelBooking 패턴과 동일)
    const docRef = db.collection('bookings').doc(bookingID);
    const docSnap = await docRef.get();
    if (docSnap.exists) {
      booking = docSnap.data();
    } else {
      // 2차: bookingRef 로 검색 — 일부 legacy doc은 doc ID ≠ bookingRef
      const qSnap = await db.collection('bookings')
        .where('bookingRef', '==', bookingID)
        .limit(1)
        .get();
      if (!qSnap.empty) booking = qSnap.docs[0].data();
    }
  } catch (err) {
    console.error('[voucher] Firestore 조회 실패:', err.message);
    return jsonErr(res, 500, 'Internal error', 'DB_ERROR');
  }

  if (!booking) {
    return jsonErr(res, 404, 'Booking not found', 'NOT_FOUND');
  }

  // 보안: 본인 예약만(목록·취소·변경과 같은 함수).
  if (!isMemberBooking(booking, auth)) {
    return jsonErr(res, 403, 'Email mismatch', 'FORBIDDEN');
  }

  // 취소된 booking 은 voucher 발급 불가 — 사용자가 환불 받았는데 voucher 다시 받는 케이스 차단.
  // 전액 환불과 결과를 확인하는 중인 환불도 같다. 일부만 환불한 예약은 운행하므로 발급한다.
  if (dispatchRefusal(null, asGuestSees(booking))) {
    return jsonErr(res, 410, 'Booking canceled — voucher unavailable', 'CANCELED');
  }

  // 자리가 없어 멈췄거나 자리·할인 코드 확인이 안 끝난 예약은 아직 확정이 아니다.
  if (booking.seatUnconfirmed === true || booking.checksPending === true) {
    return jsonErr(res, 409, 'Booking is not confirmed yet', 'NOT_CONFIRMED');
  }

  // PDF 생성 — 한·중·일 글꼴은 vercel.json 이 이 함수에 싣는 fonts/ 에서 온다. 언어는 예약 문서의 language.
  let pdfBuffer;
  try {
    // 2026-12-11 결정 d: 문서에는 customerName 칸이 없다 → 새 예약 PDF 와 같은 이름(폼 여권 이름 → PayPal 이름).
    pdfBuffer = await generateVoucherPDF({ ...booking, customerName: bookingGuestName(booking) });
  } catch (err) {
    console.error('[voucher] PDF 생성 실패:', err.message);
    await captureError(err, { route: '/api/voucher', method: req.method });
    return jsonErr(res, 500, 'PDF generation failed', 'PDF_ERROR');
  }

  const filename = `voucher_${booking.bookingRef || bookingID}.pdf`;
  setCors(res);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', String(pdfBuffer.length));
  // PII (이름·이메일·픽업 주소·항공편) 포함 — CDN/브라우저 캐시 절대 금지.
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.statusCode = 200;
  return res.end(pdfBuffer);
}
