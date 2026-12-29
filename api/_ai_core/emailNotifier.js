/**
 * Email notification + Google Sheets lead recording.
 * Extracted verbatim from api/ai-planner-full.js L544-578, L1254-1271.
 */
import { isPreviewSuppressed, emailSuppressedReceipt, sheetsSuppressedReceipt } from '../_shared/preview-notification-policy.js';
import { isAutomatedCheckOrderId } from '../_shared/admin-bypass-detector.js';
import { getFailClosedRuntimeFlag } from '../_shared/runtime-flags.js';
import { foodMapOrderPassUntil } from '../_shared/food-map.js';
import { kstMonth } from '../_shared/privacy-retention.js';
import { readPlanPeriod } from '../_shared/plan-access.js';
import { sheetsCredentials } from '../_google-sheets.js';
import { WHATSAPP_DISPLAY } from '../../src/lib/contactInfo.js';

/**
 * 맛집 지도 60일 안내 한 줄. 지도 스위치가 켜져 있고, 바로 이 결제(paidOrderId)가 연 이용권이 살아 있을 때만 붙는다.
 * 무료 쿠폰과 수정 요청에는 paidOrderId 가 없다 — 전에 산 이용권이 남아 있어도 "이번에 포함"이라고 적지 않는다.
 * 확인하지 못하면 빼고 보낸다 — 지도 때문에 일정 메일이 늦거나 빠지면 안 된다.
 */
export async function foodMapMailLine({ db, uid, paidOrderId, nowMs = Date.now() }) {
  if (!db || !uid || !paidOrderId) return '';
  try {
    if (!(await getFailClosedRuntimeFlag(db, 'food_map_enabled'))) return '';
    const until = await foodMapOrderPassUntil(db, uid, paidOrderId, nowMs);
    if (!until) return '';
    const date = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Seoul' }).format(until);
    return `<p style="font-size:14px;color:#555;line-height:1.6;">Also included: the full Seoul food and bakery café map for 60 days, open until ${date} (Korea time). <a href="https://cocotripkr.com/food-map" style="color:#7c3aed;">Open the map</a> while signed in to the account you paid with. It does not renew.</p>`;
  } catch (e) {
    console.warn('[ai-planner-full] food map line skipped:', e.message);
    return '';
  }
}

/** 플랜을 언제까지 보고 고칠 수 있는지 한 줄. 기한이 없는 플랜이거나 읽지 못하면 빼고 보낸다. */
export async function planPeriodMailLine({ db, planId }) {
  if (!db || !planId) return '';
  try {
    const snap = await db.collection('plans').doc(planId).get();
    const period = snap.exists ? readPlanPeriod(snap.data()) : null;
    if (!period) return '';
    const day = ymd => new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${ymd}T00:00:00Z`));
    return `<p style="font-size:14px;color:#555;line-height:1.6;">You can change this plan until ${day(period.editUntilYmd)} and view it until ${day(period.viewUntilYmd)} (Korea time). Save the PDF to keep it after that.</p>`;
  } catch (e) {
    console.warn('[ai-planner-full] plan period line skipped:', e.message);
    return '';
  }
}

export async function sendNotificationEmail({ email, guestName, tourTitle, planId, planUrl, orderId, isAdminBypass, db, uid, paidOrderId }) {
  // 자동 검사 주문(ADMIN-BYPASS-REGRESSION- 등)은 받는 사람이 없는 주소라 반송만 쌓인다.
  // 쿠폰·수정 요청은 주문번호를 검사하지 않고 통과하므로(paymentGate) 번호만 보지 않고 우회 통과 여부도 본다.
  if (isAdminBypass === true && isAutomatedCheckOrderId(orderId)) return { skipped: 'automated-check' };
  if (isPreviewSuppressed('email')) return emailSuppressedReceipt();
  const gmailUser = (process.env.GMAIL_USER || '').trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').trim();
  if (!gmailUser || !gmailPass || !email) return;

  const fullPlanUrl = `https://cocotripkr.com${planUrl}`;
  const [mapLine, periodLine] = await Promise.all([foodMapMailLine({ db, uid, paidOrderId }), planPeriodMailLine({ db, planId })]);
  const html = `<!DOCTYPE html><html><body style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;background:#f8f9fa;">
  <div style="background:linear-gradient(135deg,#1a1a2e,#16213e);padding:32px;border-radius:16px;text-align:center;margin-bottom:24px;">
    <h1 style="color:#fff;margin:0 0 8px;font-size:22px;">Your CocoTrip Plan is Ready</h1>
    <p style="color:#a78bfa;margin:0;font-size:14px;">${tourTitle || 'Your Korea Itinerary'}</p>
  </div>
  <p style="font-size:16px;color:#333;">Hi ${guestName},</p>
  <p style="font-size:14px;color:#555;line-height:1.6;">Your AI-curated Korea itinerary is ready! View the full plan with maps, budget breakdown, airport arrival guide, and PDF download.</p>
  <div style="text-align:center;margin:32px 0;">
    <a href="${fullPlanUrl}" style="background:linear-gradient(135deg,#a855f7,#ec4899);color:#fff;padding:16px 48px;border-radius:30px;text-decoration:none;font-weight:700;font-size:16px;display:inline-block;">View Your Full Itinerary</a>
  </div>
  ${periodLine}
  ${mapLine}
  <div style="border-top:1px solid #e5e7eb;padding-top:16px;margin-top:32px;">
    <p style="font-size:12px;color:#9ca3af;text-align:center;">Plan ID: ${planId}<br>WhatsApp: ${WHATSAPP_DISPLAY} · cocotripkr.com</p>
  </div></body></html>`;

  try {
    const { default: nodemailer } = await import('nodemailer');
    const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user: gmailUser, pass: gmailPass } });
    await transporter.sendMail({
      from: `"CocoTrip" <${gmailUser}>`,
      to: email,
      subject: `Your CocoTrip Plan: ${tourTitle || 'Korea Itinerary'}`,
      html,
    });
    console.log('[ai-planner-full] Email sent');
  } catch (e) {
    console.warn('[ai-planner-full] Email failed:', e.message);
  }
}

/**
 * 2026-11-21 운영자 결정: `Leads` 탭은 고객 동향용. 사람을 알아볼 수 있는 이메일(B)·이름(C)·일정 번호(G)는
 * 적지 않고, 시각은 한국 달(YYYY-MM)까지만. 열 자리는 예전 줄과 같게 둔다(A 달 · D 지역 · E 취향 · F 인원).
 * 예전 줄은 api/_crons/privacy-retention-sweep.js 가 1개월 뒤 같은 꼴로 바꾼다.
 */
export function leadSheetRow({ area, styles, pax }, nowMs = Date.now()) {
  const blank = value => (value === null || value === undefined ? '' : value);
  return [kstMonth(nowMs), '', '', blank(area), Array.isArray(styles) ? styles.join(', ') : '', blank(pax), ''];
}

// email·guestName·planId 는 부르는 곳(2곳) 호환용으로 받기만 한다. 이메일이 있는 요청만 세던 기준은 그대로.
export async function recordLeadToSheets({ email, area, styles, pax }) {
  if (isPreviewSuppressed('sheets')) return sheetsSuppressedReceipt('lead_append');
  if (!email) return;
  try {
    const { google } = await import('../_shared/google-sheets-client.js');
    // 2026-12-04: _google-sheets.js 와 같은 {이메일, 키} 한 짝 — 키가 base64 JSON 이면 이메일도 그 JSON 것.
    const { email: sheetClientEmail, key: sheetKey } = sheetsCredentials();
    const sheetPrivateKey = sheetKey.trim();
    const sheetId = (process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '').trim();
    if (sheetClientEmail && sheetPrivateKey && sheetId) {
      // google-auth-library 10 의 JWT 는 옵션 객체만 받는다(자리 인자는 무시 → 인증 없이 요청, 11/23 운영 로그).
      const auth = new google.auth.JWT({ email: sheetClientEmail, key: sheetPrivateKey, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
      const sheets = google.sheets({ version: 'v4', auth });
      await sheets.spreadsheets.values.append({
        // RAW: '2026-11' 이 날짜(11월 1일)로 바뀌지 않게 글자 그대로.
        spreadsheetId: sheetId, range: 'Leads!A:G', valueInputOption: 'RAW',
        requestBody: { values: [leadSheetRow({ area, styles, pax })] },
      });
    }
  } catch (e) { console.warn('[planner] Sheets error:', e.message); }
}
