/**
 * CocoTripKR — 이메일 자동 발송 모듈
 *
 * Gmail SMTP (Nodemailer) 사용
 * ENV: GMAIL_USER, GMAIL_APP_PASSWORD
 *
 * CONTEXT: CocoTripKR 자동화 유틸리티
 * NOTE: Netlify Functions에서 nodemailer 사용 (npm install nodemailer 필요)
 *
 * Security (PR #421, Audit CZ2 — 2026-05-13): all user-controlled fields
 * (customerName, pickupLocation, product, itinerary place names / meals /
 * tips, etc.) MUST go through escapeHtml() before being interpolated into
 * the HTML body. Pre-fix, a booking with
 * `customerName: '<img src=x onerror=alert(1)>'` would template that tag
 * straight into the confirmation email — at minimum a layout bug,
 * potentially XSS in vulnerable clients, and a phishing payload vector.
 */

import nodemailer from 'nodemailer';
import { escapeHtml, escapeAttr } from './_shared/escape.js';
import { bookingPickupTime } from './_shared/pickup-time.js';
import { customerServiceLabel, customerVehicleLabel } from './_shared/customer-labels.js';
import { customerPickupLabel, customerDropoffLabel } from './_shared/place-labels.js';
import { MAIL_COLOR as C, MAIL_FONT, MAIL_FONT_MONO } from './_shared/mail-theme.js';
import { memoWithoutAirportNote, memoHasCustomerRequest, productCode, isNoRideBooking, isAirportBooking, isMeetingPointBooking, MEETING_POINT, MEETING_POINT_NOTES, PICKUP_NOTES } from './_shared/booking-details.js';
import { concertVanGuestRows, isConcertVanReturn } from './_shared/concert-van.js';
import { RECONCILIATION_NOTICE } from './_shared/estimate-consent.js';
import { CHARTER_PLAN_PERK_PATH, charterPlanPerkCopy, isCharterPlanPerkPeriod, isCharterPlanPerkProduct } from './_shared/charter-plan-perk-policy.js';
import { checkGmailQuota, incrementGmailSentCount, GMAIL_QUOTA_EXCEEDED } from './_shared/gmail-quota.js';
import { isPreviewSuppressed, isPreviewEmailSuppressedFor, emailSuppressedReceipt } from './_shared/preview-notification-policy.js';
import { balanceRow } from './_shared/site-deposit.js';
import { SMTP_NOT_SENT_CODES } from './_shared/processor-outcome.js';
import { WHATSAPP_DISPLAY, WHATSAPP_URL } from '../src/lib/contactInfo.js';

// ── Gmail Transporter ──────────────────────────────────────────────────
function createTransporter() {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;

  if (!user || !pass) {
    throw new Error('GMAIL_USER 또는 GMAIL_APP_PASSWORD 환경변수가 설정되지 않았습니다.');
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass },
  });
}

// ── Resend (예약 안내 자동 메일, 2026-12-10 운영자 결정) ─────────────────
// RESEND_API_KEY 가 있을 때만 Resend SMTP 로 보낸다. 키가 없으면 아래 Gmail 길이 지금과 같다.
// 🔴 키는 처리방침 개정 시행일 0시(한국) 뒤에만, Vercel Production 에만 넣는다(docs/FEATURE-FLAGS-CHECKLIST.md).
// 손님 답장은 Reply-To(회사 Gmail)로 간다. 금액·상태 코드는 이 길과 상관없다.
const RESEND_FROM = 'CocoTripKR <booking@cocotripkr.com>';
// 무료 하루 100통. 그날 96통부터는 보내기 전에 Gmail 로 돌린다(31일 × 96 = 2,976 < 월 3,000).
// 카운터(email_send_counter)와 Resend 하루 한도는 둘 다 UTC 0시에 새로 센다.
const RESEND_SAFE_DAILY = 96;
// Resend 가 본문(DATA)을 받기 전에 끝난 실패 = 확실히 안 나감 → 그때만 Gmail 로 1번(목록 = processor-outcome.js 의
//   SMTP_NOT_SENT_CODES, 처리기 판정과 한 곳 — 2026-12-12 Fable 다시 보기 F).
// ECONNECTION·EMESSAGE·시간 초과는 본문 뒤일 수 있어 넘기지 않는다(손님이 두 통 받는 것을 막는다).

// 붙여 넣은 값 끝의 보이지 않는 줄바꿈·공백을 자른다(.claude/rules/env-safety.md). 안 자르면 매번 EAUTH → 조용히 Gmail.
function resendKey() {
  return String(process.env.RESEND_API_KEY || '').trim();
}

function pickResend(gmailOnly, todayCount) {
  // GMAIL_USER 가 없으면 Reply-To 를 못 채운다 → Gmail 길(지금과 같은 env 오류).
  return Boolean(resendKey()) && Boolean(process.env.GMAIL_USER)
    && !gmailOnly && (Number(todayCount) || 0) < RESEND_SAFE_DAILY;
}

function createResendTransporter() {
  return nodemailer.createTransport({
    host: 'smtp.resend.com',
    port: 465,
    secure: true,
    auth: { user: 'resend', pass: resendKey() },
    // nodemailer 기본값(연결 2분·소켓 10분)은 booking-processor 의 60초보다 길다.
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

// 같은 메일을 Resend 로: 보내는 주소만 회사 도메인, 답장은 지금 From 과 같은 회사 Gmail 로.
// (메시지 ID 도 From 도메인을 따라가서, 로그의 messageId 끝으로 어느 길인지 보인다.)
function asResendMail(mail) {
  return { ...mail, from: RESEND_FROM, replyTo: process.env.GMAIL_USER };
}

/** Resend 가 실패했을 때. 본문 전 실패만 Gmail 로 1번 보내고, 나머지는 그대로 던진다. */
async function gmailAfterResendFailure(error, gmailMail) {
  if (!SMTP_NOT_SENT_CODES.has(String((error && error.code) || '').toUpperCase())) throw error;
  console.warn('[send-email] Resend 가 본문 전에 거절 → Gmail 로 1번:', error.code);
  let gmail;
  try {
    gmail = createTransporter();
  } catch (e) {
    e.preSend = true; // Resend 도 Gmail 도 아무것도 보내지 않았다.
    throw e;
  }
  return gmail.sendMail(gmailMail);
}

export function maskEmailForLog(value) {
  const email = String(value || '').trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return '[redacted-recipient]';
  return `${parts[0].slice(0, 1)}***@${parts[1]}`;
}

/**
 * 이메일 발송 (공통)
 * @param {object} mailOptions - { to, subject, html, text, attachments?, gmailOnly? }
 *   gmailOnly: true 면 RESEND_API_KEY 가 있어도 Gmail 로만 보낸다(이탈 메일, 2026-12-10 운영자).
 * @returns {object} Nodemailer 응답
 */
export async function sendEmail({ to, subject, html, text, attachments = [], gmailOnly = false }) {
  // Preview suppression: return before the quota check, credentials, transporter, or SMTP.
  //   2026-12-12 운영자: 미리보기는 받는 곳이 회사 시험 주소(PREVIEW_EMAIL_TEST_RECIPIENT) 1곳일 때만 보낸다. 운영·개발은 그대로.
  if (isPreviewEmailSuppressedFor(to)) return emailSuppressedReceipt();
  if (isPreviewSuppressed('email')) console.log('[send-email] 미리보기 시험 주소 — 보내기 시도 →', maskEmailForLog(to));
  // PR #447 (Audit Z-H8): pre-check daily Gmail quota. If we're past 96%
  // throw GMAIL_QUOTA_EXCEEDED so the caller (customer-email-trigger /
  // PR #439) routes the message into pending_email_retries for next-day
  // retry — without the guard we'd hit Gmail's hard cap, get a 24h
  // account lockout, and silently drop every outgoing email.
  const quotaCheck = await checkGmailQuota();
  if (!quotaCheck.ok && quotaCheck.code === GMAIL_QUOTA_EXCEEDED) {
    const err = new Error(`${GMAIL_QUOTA_EXCEEDED}: ${quotaCheck.count}/${quotaCheck.quota} today — deferring to next-day retry`);
    err.code = GMAIL_QUOTA_EXCEEDED;
    err.count = quotaCheck.count;
    err.quota = quotaCheck.quota;
    // 🔴 발송 시도 **전** 실패 = 메일이 나가지 않은 것이 확실 → 호출부가 안전하게 재시도 가능.
    err.preSend = true;
    throw err;
  }

  const viaResend = pickResend(gmailOnly, quotaCheck.count);
  let transporter;
  try {
    transporter = viaResend ? createResendTransporter() : createTransporter();
  } catch (e) {
    e.preSend = true;   // env 미설정 등 — 아직 아무것도 보내지 않았다.
    throw e;
  }
  const mail = { from: `CocoTripKR <${process.env.GMAIL_USER}>`, to, subject, text, html, attachments };

  // ⚠️ 여기서부터는 실패해도 **보냈는지 알 수 없다**. SMTP 에는 멱등 키가 없어서
  //   서버가 이미 받았는지 확인할 방법이 없다 → 호출부는 함부로 재발송하면 안 된다.
  let info;
  try {
    info = await transporter.sendMail(viaResend ? asResendMail(mail) : mail);
  } catch (e) {
    if (!viaResend) throw e;
    info = await gmailAfterResendFailure(e, mail);
  }

  console.log('[send-email] 발송 성공:', info.messageId, '→', maskEmailForLog(to));

  // Best-effort: bump the daily counter + fire 80% warn alert at threshold.
  // Fire-and-forget — counter accuracy < deliverability.
  void incrementGmailSentCount();

  return info;
}

/**
 * 예약 확인 이메일 발송
 * @param {string} toEmail - 고객 이메일
 * @param {object} emailContent - 확인 메일 틀(buildDefaultConfirmationEmail)이 만든 { subject, html, text }. 고치지 않는다(다시 보내기가 같은 객체를 쓴다).
 * @param {string} voucherText - 바우처 텍스트 (fallback 첨부)
 * @param {Buffer|null} pdfBuffer - PDF 바우처 버퍼 (우선)
 * @param {string|null} walletUrl - Google Wallet 저장 링크
 * @param {{url: string, language?: string}|null} manage - 게스트 예약 관리(취소) 링크 (2026-10-23, ②a)
 * @param {string} language - 메일 언어 (ko/en/ja/zh, 그 밖 = en). 지갑 안내 줄에 쓴다.
 */
export async function sendBookingConfirmation(toEmail, emailContent, voucherText, pdfBuffer = null, walletUrl = null, manage = null, language = 'en') {
  if (isPreviewEmailSuppressedFor(toEmail)) return emailSuppressedReceipt();
  const attachments = [];

  if (pdfBuffer) {
    attachments.push({
      filename:    'CocoTripKR_Voucher.pdf',
      content:     pdfBuffer,
      contentType: 'application/pdf',
    });
  } else if (voucherText) {
    attachments.push({
      filename:    'CocoTripKR_Voucher.txt',
      content:     voucherText,
      contentType: 'text/plain; charset=utf-8',
    });
  }

  // walletUrl이 있으면 이메일 HTML·텍스트에 Wallet 링크 삽입.
  // 확인 메일 틀은 이미 버튼·글 줄이 있다 → 두 번 붙이지 않는다. 틀 밖 HTML 은 </body> 앞(없으면 끝)에 붙인다.
  let finalHtml = emailContent.html;
  let finalText = emailContent.text;
  if (walletUrl && finalHtml && !finalHtml.includes(escapeAttr(walletUrl))) {
    // walletUrl is server-generated (Google Wallet API) but escape defensively
    // — if a future caller passes user input, we still produce safe HTML.
    const walletBlock = `<div style="margin:24px 0;">${outlineButton(walletUrl, 'Add to Google Wallet', MAIL_FONT[pickLang(language)])}`
      + `<p style="margin:8px 0 0 0;font-size:14px;line-height:20px;color:${C.ink500};">${walletNotice(language)}</p></div>`;
    finalHtml = beforeBodyEnd(finalHtml, walletBlock);
  }
  if (walletUrl && !String(finalText || '').includes(walletUrl)) {
    finalText = `${finalText || ''}\n\nGoogle Wallet: ${walletUrl}\n${walletNotice(language)}\n`;
  }

  // 게스트 예약 관리 링크 — HTML 과 텍스트 본문 둘 다. 토큰은 #t= 프래그먼트라 서버 로그에 남지 않는다.
  if (manage && manage.url) {
    const label = MANAGE_LINK_LABELS[String(manage.language || '').slice(0, 2).toLowerCase()] || MANAGE_LINK_LABELS.en;
    // 라벨 언어 = manage.language (메일 언어 인자가 아님 — 지금 그대로).
    if (finalHtml) finalHtml = withManageLink(finalHtml, manage.url, manage.language);
    finalText = `${finalText || ''}\n\n${label}: ${manage.url}\n`;
  }
  // 관리 링크가 없거나(회원·따로 보냄·PayPal 로 다시 보냄) 이미 채웠으면 자리 표시 주석을 지운다. 틀 밖 HTML 은 그대로.
  if (finalHtml) finalHtml = finalHtml.replace(MANAGE_SLOT, '');

  return sendEmail({
    to:          toEmail,
    subject:     emailContent.subject,
    html:        finalHtml || emailContent.html,
    text:        finalText,
    attachments,
  });
}

const MANAGE_LINK_LABELS = {
  ko: '예약 관리(취소)',
  en: 'Manage booking (cancel)',
  ja: '予約管理（キャンセル）',
  zh: '管理预订（取消）',
};

// 지갑 버튼·링크 옆 안내 (2026-11-21). 처리방침 제6조(국외 이전)·제7조(제3자 제공)의 "손님이 누를 때만"이 이 줄에 기댄다.
// 항목 = 카드에 실제로 들어가는 손님 정보(api/_create-wallet-pass.js) — 카드 칸을 바꾸면 이 줄과 처리방침도 같이 바꿀 것.
const WALLET_NOTICE = {
  ko: '이 링크를 열면 이름·예약 번호·상품·인원·날짜·시각(추정가로 결제한 예약은 정산 안내도)이 구글(미국)로 전송됩니다 — 개인정보처리방침 제6·7조',
  en: 'Opening this link sends your name, booking number, product, party size, date and time (and, for estimate-priced bookings, the reconciliation notice) to Google (USA) — Privacy Policy, Articles 6–7',
  ja: 'このリンクを開くと、お名前・予約番号・商品・人数・日付・時刻（見積もり料金のご予約は精算のご案内も）がGoogle（米国）に送信されます — プライバシーポリシー第6・7条',
  zh: '打开此链接后，您的姓名、预订编号、产品、人数、日期和时间（按预估价支付的预订还包括结算说明）将发送至Google（美国）— 隐私政策第六、七条',
};
const walletNotice = (language) => WALLET_NOTICE[String(language || '').slice(0, 2).toLowerCase()] || WALLET_NOTICE.en;

/**
 * 후기 요청 이메일 발송 (투어 완료 24시간 후)
 * @param {string} toEmail
 * @param {object} emailContent - AI가 생성한 { subject, html, text }
 */
export async function sendReviewRequest(toEmail, emailContent) {
  return sendEmail({
    to: toEmail,
    subject: emailContent.subject,
    html: emailContent.html,
    text: emailContent.text,
  });
}

/**
 * 재타겟팅 이메일 발송 (미예약 고객)
 * @param {string} toEmail
 * @param {object} emailContent
 */
export async function sendRetargetingEmail(toEmail, emailContent) {
  return sendEmail({
    to: toEmail,
    subject: emailContent.subject,
    html: emailContent.html,
    text: emailContent.text,
  });
}

// ── 예약 확인 메일 틀 (안 C v2 "탑승권 카드", 2026-12-13) ─────────────────
// 표 + 줄 안 CSS 만(이모지·느낌표·display:flex·순백/순흑 없음). 색·글꼴 = api/_shared/mail-theme.js(hex 를 여기 적지 않는다).
// 손님 값은 쓰는 자리에서 escapeHtml/escapeAttr. 편명·터미널·짐·차종은 꼴 검사를 지난 값만, memo 는 투어 이름(닫힌 목록)만 읽는다.
const WHATSAPP_TEXT = `WhatsApp ${WHATSAPP_DISPLAY}`;
const SUPPORT_EMAIL = 'cocotripkr@gmail.com';
const SITE_URL = 'https://cocotripkr.com/?utm_source=email&utm_medium=footer&utm_campaign=transactional';
const PERK_URL = `https://cocotripkr.com${CHARTER_PLAN_PERK_PATH}`;
// 관리 버튼 자리. 링크는 메일 글을 만든 뒤에 정해지고 PayPal 로 다시 보낼 때는 같은 글을 링크 없이 쓴다
// → 틀은 자리만 두고 sendBookingConfirmation 이 채우거나 지운다.
const MANAGE_SLOT = '<!--ct-manage-row-->';

const pickLang = (language) => {
  const l = String(language || '').slice(0, 2).toLowerCase();
  return CONFIRM_STR[l] ? l : 'en';
};

// 테두리 버튼(지갑·관리). 주소는 escapeAttr — 지갑 두 번 붙기 막기가 href="${escapeAttr(walletUrl)}" 글자를 찾는다.
const outlineButton = (href, text, F, extraAttr = '') => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="border:1px solid ${C.line400};border-radius:4px;padding:10px 16px;"><a href="${escapeAttr(href)}" target="_blank"${extraAttr} style="display:block;color:${C.ink900};font-family:${F};font-size:16px;line-height:24px;font-weight:700;text-decoration:none;white-space:nowrap;">${text}</a></td></tr></table>`;

// 틀 밖 HTML 에 붙일 때: </body> 앞, 없으면 끝. (바꿀 글자를 함수로 넘긴다 — 주소 속 '$&' 꼴을 JS 가 바꿔 쓰지 않게.)
const beforeBodyEnd = (html, block) => (html.includes('</body>') ? html.replace('</body>', () => `${block}</body>`) : `${html}${block}`);

// 일정 칸: 객체가 아닌 날·곳·식사·이동은 건너뛴다(Astra 6). 그래도 던지면 부르는 곳이 일정 없이 메일을 만든다.
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const objects = (list) => (Array.isArray(list) ? list.filter(isObj) : []);
const safeRender = (fn) => {
  try { return fn(); } catch (err) { console.warn('[send-email] itinerary render skipped:', err && err.message); return ''; }
};

function renderItineraryHTML(itinerary, F) {
  if (!Array.isArray(itinerary) || itinerary.length === 0) return '';
  const small = `font-size:14px;line-height:20px;color:${C.ink600};`;
  let rows = '';
  for (const day of objects(itinerary)) {
    rows += `<tr><td style="padding:16px 0 8px 0;border-bottom:1px solid ${C.line200};font-size:16px;line-height:24px;font-weight:700;">Day ${escapeHtml(day.day)}${day.date ? ` — ${escapeHtml(day.date)}` : ''}</td></tr>`;
    const places = objects(day.places);
    places.forEach((place, i) => {
      const meta = [place.category, place.duration].filter(Boolean).map(escapeHtml).join(' · ');
      const t = i < places.length - 1 && isObj(place.transport) ? place.transport : null;
      const move = t ? [t.mode, t.time, t.distance].filter(Boolean).map(escapeHtml).join(' · ') : '';
      rows += `<tr><td style="padding:12px 0;border-bottom:1px solid ${C.line200};font-size:16px;line-height:24px;">`
        + `<p style="margin:0;font-weight:700;">${i + 1}. ${escapeHtml(place.name || place.ko || '')}</p>`
        + (meta ? `<p style="margin:0;${small}">${meta}</p>` : '')
        + (place.tips ? `<p style="margin:4px 0 0 0;${small}">${escapeHtml(place.tips)}</p>` : '')
        + (move ? `<p style="margin:4px 0 0 0;${small}">${move}</p>` : '')
        + '</td></tr>';
    });
    const meals = objects(day.meals);
    if (meals.length) {
      rows += `<tr><td style="padding:12px 0;border-bottom:1px solid ${C.line200};font-size:14px;line-height:20px;">`
        + '<p style="margin:0;font-weight:700;">Recommended Meals</p>'
        + meals.map((m) => `<p style="margin:0;color:${C.ink600};">${escapeHtml(m.type || '')}: ${escapeHtml(m.name || m.restaurant || '')}${m.price ? ` (${escapeHtml(m.price)})` : ''}</p>`).join('')
        + '</td></tr>';
    }
    if (Array.isArray(day.dailyTips) && day.dailyTips.length) {
      rows += `<tr><td style="padding:12px 0;border-bottom:1px solid ${C.line200};${small}">${day.dailyTips.map(escapeHtml).join(' | ')}</td></tr>`;
    }
  }
  return `
<tr><td style="padding:32px 20px 0 20px;font-family:${F};color:${C.ink900};text-align:left;">
<p style="margin:0;font-size:18px;line-height:24px;font-weight:700;">Your Travel Itinerary</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
</td></tr>`;
}

function renderItineraryText(itinerary) {
  if (!Array.isArray(itinerary) || itinerary.length === 0) return '';
  let text = '\nYOUR TRAVEL ITINERARY\n\n';
  for (const day of objects(itinerary)) {
    text += `Day ${day.day}${day.date ? ` — ${day.date}` : ''}\n`;
    const places = objects(day.places);
    places.forEach((p, i) => {
      text += `  ${i + 1}. ${p.name || p.ko || ''}${p.category ? ` [${p.category}]` : ''}${p.duration ? ` (${p.duration})` : ''}\n`;
      if (p.tips) text += `     ${p.tips}\n`;
      if (i < places.length - 1 && isObj(p.transport)) {
        const t = p.transport;
        text += `     → ${t.mode || ''} ${t.time || ''}${t.distance ? ` (${t.distance})` : ''}\n`;
      }
    });
    for (const m of objects(day.meals)) {
      text += `  ${m.type || ''}: ${m.name || m.restaurant || ''}${m.price ? ` (${m.price})` : ''}\n`;
    }
    text += '\n';
  }
  return text;
}

// Customer-facing strings, 4 languages. No emoji, no exclamation marks (operator 2026-12-13).
// Reconciliation notice = RECONCILIATION_NOTICE (4 languages, shared with PDF voucher and wallet). Itinerary headings stay English.
const CONFIRM_STR = {
  en: {
    subject: (ref) => `[CocoTrip] Your Booking is Confirmed — ${ref}`,
    headline: (name) => (name ? `${name}, your booking is confirmed.` : 'Your booking is confirmed.'),
    keep: 'Keep this email for the day of your tour.',
    service: 'Service', tourDate: 'Tour Date', pickupTime: 'Pickup / Start Time',
    koreaTime: ' (Korea time)', koreaTimeShort: 'Korea time',
    pickup: 'Pickup', hotelLobby: PICKUP_NOTES.en.hotelLobby, dropoff: 'Drop-off', flight: 'Flight', terminal: 'Terminal',
    guests: 'Guests', guestCount: (n) => `${n}`, paid: 'Paid', bookingRef: 'Booking number',
    contact: 'Questions before your tour? Message us on WhatsApp.', orEmail: 'Or email', emailLabel: 'Email',
    detailsTitle: 'Booking Summary', vehicle: 'Vehicle', luggage: 'Luggage',
    beforeTitle: 'Before your tour',
    driverInfo: "Your assigned driver's details will be sent to you before pickup via WhatsApp/LINE.",
    noteReady: PICKUP_NOTES.en.ready,
    noteSign: PICKUP_NOTES.en.sign,
    meetingPoint: MEETING_POINT.en.label, meetingPlace: MEETING_POINT.en.place,
    noteMeet: MEETING_POINT.en.note,
    noteReadyMeet: MEETING_POINT_NOTES.en.ready,
    driverInfoMeet: MEETING_POINT_NOTES.en.driverInfo,
    requestReceived: "We've received your add-ons and requests. If anything needs checking, we'll contact you before your tour. If you need a firm answer on a request, please reply to this email.",
    noteView: 'On tour day, open “View my booking” in this email and show it to your driver.',
    viewCta: 'View my booking',
    viewNote: 'It closes 7 days after your trip. To share it, use “Send this page” there: others see your name, date and place, but cannot cancel or change anything. No internet on the day? Show this email.',
    notePdf: 'Your PDF voucher is attached to this email. Please show it to your driver on tour day.',
    why: (site) => `You received this email because you booked a tour on ${site}.`,
    company: ['Company: 주식회사 코코트립 (COCOTRIP)', 'Business No.: 423-88-03168', '201-81, B2, 127 Sinchon-ro, Seodaemun-gu, Seoul'],
  },
  ko: {
    subject: (ref) => `[CocoTrip] 예약이 확정되었습니다 — ${ref}`,
    headline: (name) => (name ? `${name}님, 예약이 확정되었습니다.` : '예약이 확정되었습니다.'),
    keep: '투어 당일까지 이 메일을 보관해 주세요.',
    service: '서비스', tourDate: '이용 날짜', pickupTime: '픽업·출발 시간',
    koreaTime: ' (한국 시간)', koreaTimeShort: '한국 시간',
    pickup: '픽업', hotelLobby: PICKUP_NOTES.ko.hotelLobby, dropoff: '하차', flight: '항공편', terminal: '터미널',
    guests: '인원', guestCount: (n) => `${n}명`, paid: '결제 금액', bookingRef: '예약 번호',
    contact: '투어 전에 궁금한 점은 WhatsApp으로 보내 주세요.', orEmail: '또는 이메일', emailLabel: '이메일',
    detailsTitle: '예약 요약', vehicle: '차량', luggage: '수하물',
    beforeTitle: '투어 전에 확인해 주세요',
    driverInfo: '배정된 기사 정보는 픽업 전에 카카오톡/WhatsApp/LINE으로 보내드립니다.',
    noteReady: PICKUP_NOTES.ko.ready,
    noteSign: PICKUP_NOTES.ko.sign,
    meetingPoint: MEETING_POINT.ko.label, meetingPlace: MEETING_POINT.ko.place,
    noteMeet: MEETING_POINT.ko.note,
    noteReadyMeet: MEETING_POINT_NOTES.ko.ready,
    driverInfoMeet: MEETING_POINT_NOTES.ko.driverInfo,
    requestReceived: '선택하신 옵션과 요청 사항을 받았습니다. 확인이 필요하면 투어 전에 연락드립니다. 확답이 꼭 필요한 요청은 이 메일에 답장해 주세요.',
    noteView: '투어 당일 이 메일의 “내 예약 보기”를 열어 기사에게 보여주세요.',
    viewCta: '내 예약 보기',
    viewNote: '여행이 끝나고 7일 뒤에 닫힙니다. 다른 분께 보내실 때는 그 화면의 “이 화면 보내기”를 눌러 주세요. 받은 분은 이름, 날짜, 장소를 볼 수만 있고 취소하거나 바꿀 수 없습니다. 당일 인터넷이 안 되면 이 메일을 보여주세요.',
    notePdf: 'PDF 바우처가 이 이메일에 첨부되어 있습니다. 투어 당일 기사에게 보여주세요.',
    why: (site) => `${site}에서 투어를 예약하셔서 받으신 메일입니다.`,
    company: ['상호: 주식회사 코코트립', '사업자등록번호: 423-88-03168', '서울특별시 서대문구 신촌로 127 지하2층 201-81호'],
  },
  ja: {
    subject: (ref) => `[CocoTrip] ご予約が確定しました — ${ref}`,
    headline: (name) => (name ? `${name}様、ご予約が確定しました。` : 'ご予約が確定しました。'),
    keep: 'ツアー当日までこのメールを保管してください。',
    service: 'サービス', tourDate: 'ご利用日', pickupTime: 'ピックアップ・出発時刻',
    koreaTime: '（韓国時間）', koreaTimeShort: '韓国時間',
    pickup: 'ピックアップ', hotelLobby: PICKUP_NOTES.ja.hotelLobby, dropoff: '降車場所', flight: 'フライト', terminal: 'ターミナル',
    guests: '人数', guestCount: (n) => `${n}名`, paid: 'お支払い金額', bookingRef: '予約番号',
    contact: 'ツアー前のご質問はWhatsAppでお送りください。', orEmail: 'またはメール', emailLabel: 'メール',
    detailsTitle: '予約サマリー', vehicle: '車両', luggage: 'お荷物',
    beforeTitle: 'ツアー前のご確認',
    driverInfo: '担当ドライバーの情報は、ピックアップ前にWhatsApp/LINEでお送りします。',
    noteReady: PICKUP_NOTES.ja.ready,
    noteSign: PICKUP_NOTES.ja.sign,
    meetingPoint: MEETING_POINT.ja.label, meetingPlace: MEETING_POINT.ja.place,
    noteMeet: MEETING_POINT.ja.note,
    noteReadyMeet: MEETING_POINT_NOTES.ja.ready,
    driverInfoMeet: MEETING_POINT_NOTES.ja.driverInfo,
    requestReceived: 'ご選択のオプションとご要望を承りました。確認が必要な場合は、ツアー前にご連絡いたします。確実なお返事が必要なご要望は、このメールにご返信ください。',
    noteView: 'ツアー当日は、このメールの「予約を見る」を開いてドライバーにお見せください。',
    viewCta: '予約を見る',
    viewNote: 'ご旅行終了の7日後に閉じます。ほかの方に送るときは、その画面の「この画面を送る」をご利用ください。受け取った方はお名前・日付・場所を見られますが、キャンセルや変更はできません。当日インターネットが使えないときは、このメールをご提示ください。',
    notePdf: 'PDFバウチャーがこのメールに添付されています。ツアー当日ドライバーにご提示ください。',
    why: (site) => `${site}でツアーをご予約いただいたため、このメールをお送りしています。`,
    company: ['商号: 주식회사 코코트립 (COCOTRIP)', '事業者登録番号: 423-88-03168', 'ソウル特別市西大門区新村路127 地下2階 201-81号'],
  },
  zh: {
    subject: (ref) => `[CocoTrip] 您的预订已确认 — ${ref}`,
    headline: (name) => (name ? `${name}，您的预订已确认。` : '您的预订已确认。'),
    keep: '请保存此邮件，直到出行当天。',
    service: '服务', tourDate: '出行日期', pickupTime: '接送/出发时间',
    koreaTime: '（韩国时间）', koreaTimeShort: '韩国时间',
    pickup: '上车地点', hotelLobby: PICKUP_NOTES.zh.hotelLobby, dropoff: '下车地点', flight: '航班', terminal: '航站楼',
    guests: '人数', guestCount: (n) => `${n}人`, paid: '支付金额', bookingRef: '预订编号',
    contact: '出行前如有疑问，请通过WhatsApp联系我们。', orEmail: '或发送邮件至', emailLabel: '邮箱',
    detailsTitle: '预订摘要', vehicle: '车辆', luggage: '行李',
    beforeTitle: '出行前须知',
    driverInfo: '司机信息将在接送前通过WhatsApp/LINE发送给您。',
    noteReady: PICKUP_NOTES.zh.ready,
    noteSign: PICKUP_NOTES.zh.sign,
    meetingPoint: MEETING_POINT.zh.label, meetingPlace: MEETING_POINT.zh.place,
    noteMeet: MEETING_POINT.zh.note,
    noteReadyMeet: MEETING_POINT_NOTES.zh.ready,
    driverInfoMeet: MEETING_POINT_NOTES.zh.driverInfo,
    requestReceived: '我们已收到您选择的附加项目和要求。如需确认，我们会在行程开始前与您联系。如某项要求需要我们明确答复，请直接回复此邮件。',
    noteView: '出行当天，请打开本邮件中的“查看我的预订”并出示给司机。',
    viewCta: '查看我的预订',
    viewNote: '行程结束7天后关闭。如需发给他人，请使用该页面上的“发送此页面”。对方可以看到您的姓名、日期和地点，但无法取消或更改预订。当天没有网络时，请出示本邮件。',
    notePdf: 'PDF凭证已附在本邮件中。出行当天请出示给司机。',
    why: (site) => `您在 ${site} 预订了行程，因此收到此邮件。`,
    company: ['公司名称: 주식회사 코코트립 (COCOTRIP)', '营业执照号: 423-88-03168', '首尔特别市西大门区新村路127 地下2层 201-81号'],
  },
};


const KNOWN_VEHICLES = new Set(['Hyundai Staria', 'Sprinter', 'Bus']);
// This mail can go to an address the payer typed for someone else: show customer-typed airport fields only in a plain shape.
// 편명 = 항공사 2~3글자(또는 글자+숫자) + 숫자 1~4 (+글자 1). 터미널 = 글자만, 또는 글자 + 숫자 1~2 → 전화번호(숫자 11자리)는 못 지난다(Astra 4).
// ponytail: 'GMP_DOM'·'GMP_INT'(김포 선택 값)은 밑줄 때문에 전처럼 숨는다 — 손님 말로 바꿔 보일 때 목록으로 옮긴다.
const FLIGHT_RE = /^(?:[A-Za-z]{2,3}|[A-Za-z]\d|\d[A-Za-z]) ?\d{1,4}[A-Za-z]?$/;
const TERMINAL_RE = /^(?:[A-Za-z][A-Za-z ]{0,19}|[A-Za-z]{0,8} ?\d{1,2})$/;
const isCount = (n) => Number.isInteger(n) && n >= 0 && n <= 99;
const str = (v) => (typeof v === 'string' ? v : '');
// 글자판에서 값이 새 줄을 꾸미지 못하게 줄바꿈·탭을 빈칸 하나로.
// ([^\S ] = 빈칸 말고 모든 공백 글자: 줄바꿈·탭·줄 구분 글자 등)
const oneLine = (v) => String(v).replace(/(?:[^\S ]|\x85)+/g, ' ');
const NO_DATE = new Set(['', '-', '미정']);

// 짐: 손님 폼이 보낸 원래 값(small·medium·large)을 먼저 본다. 하나라도 0~99 정수가 아니면 줄 통째로 없음(Astra 5).
function luggageLine(luggage) {
  if (!isObj(luggage)) return '';
  const given = [['S', luggage.small], ['M', luggage.medium], ['L', luggage.large]].filter(([, n]) => n !== undefined);
  if (!given.every(([, n]) => isCount(n))) return '';
  const sizes = given.filter(([, n]) => n > 0);
  if (!sizes.length) return '';
  return `${sizes.reduce((sum, [, n]) => sum + n, 0)} (${sizes.map(([s, n]) => `${s} ${n}`).join(', ')})`;
}

// Facts shown in both the HTML and the text part. Values are raw here; HTML escapes at the point of use.
function confirmationFacts(booking, lang) {
  const L = CONFIRM_STR[lang];
  const code = productCode(booking);
  // 차·기사가 없는 상품(AI 플래너) — 픽업·하차·항공편·기사 안내·차량·짐·기사 언어를 말하지 않는다(Fable 꼭 1, 총괄 2026-12-13).
  const noRide = isNoRideBooking(booking);
  // 서울 나이트투어 = 정해진 집합 장소(명동역 3번 출구 작은 공원). 손님 호텔 대신 집합 장소 줄·안내를 낸다.
  //   공항 칸이 붙어 와도 줄과 안내가 같이 집합 장소로 나간다(계획 확인 꼭 3).
  const meetAt = isMeetingPointBooking(booking);
  const rawAir = isObj(booking.airport) ? booking.airport : null;
  const isAirport = isAirportBooking(booking);
  const air = rawAir || {};
  const rawName = typeof booking.customerName === 'string' ? oneLine(booking.customerName).trim() : '';
  // 재처리 길은 이름이 없으면 이메일 @ 앞부분을 이름으로 채운다 → 그 값은 이름으로 부르지 않는다(AI 알림의 bookingForAi 와 같은 규칙).
  const emailLocal = typeof booking.customerEmail === 'string' ? booking.customerEmail.split('@')[0] : '';
  // 처리기가 memo 앞에 붙인 공항 안내 줄을 떼고 읽는다(Astra 2) — 상품 이름도 같은 memo 로.
  const tourMemo = memoWithoutAirportNote(booking.memo, booking.airport);
  const details = [];
  // 2026-12-13 (총괄 멈춤 규칙): 손님 브라우저가 쓴 memo 에서 읽던 줄(요청 추가 선택·한복·요청 기사 언어)은 메일에 안 낸다
  //   — memo 읽기 구멍이 네 번 나와 줄째 뺐다. 예약 값(차량·짐)만. 차·기사 없는 상품은 이 둘도 없다(남는 줄 없으면 요약 덩어리째 없음).
  if (!noRide) {
    const vehicle = customerVehicleLabel(booking.vehicleType);
    if (KNOWN_VEHICLES.has(vehicle)) details.push([L.vehicle, vehicle]);
    const luggage = luggageLine(air.luggage);
    if (luggage) details.push([L.luggage, luggage]);
  }
  details.push(...concertVanGuestRows(booking, lang));
  const balance = balanceRow(booking, lang);
  const date = oneLine(str(booking.tourDate)).trim();
  // 2026-12-19: 저장 코드(SEL_METRO 등)는 손님 언어 이름으로. 'CUSTOM' 만 저장된 옛 예약은 줄을 뺀다(호텔 로비로 안 채움).
  const rawPickup = oneLine(str(booking.pickupLocation)).trim();
  const pickup = customerPickupLabel(rawPickup, lang);
  const flight = str(air.flightNumber).trim();
  const terminal = str(air.terminal).trim();
  return {
    noRide,
    name: rawName && rawName !== 'Guest' && rawName !== emailLocal ? rawName : '',
    service: customerServiceLabel({ ...booking, memo: tourMemo }, lang),
    // '미정'·빈 값 = 날짜 줄 없음(지어내지 않음, Fable 꼭 1).
    date: NO_DATE.has(date) ? '' : date,
    time: noRide ? '' : bookingPickupTime(booking),
    // 공항 예약의 빈 픽업은 "호텔 로비"로 채우지 않는다(줄 없음). 나이트투어는 손님이 적은 호텔 대신 집합 장소.
    meetAt,
    pickupLabel: meetAt ? L.meetingPoint : L.pickup,
    pickup: noRide ? '' : meetAt ? L.meetingPlace : pickup || (isAirport || rawPickup ? '' : L.hotelLobby),
    dropoff: noRide ? '' : customerDropoffLabel(str(booking.dropoffLocation).trim(), lang),
    flight: !noRide && FLIGHT_RE.test(flight) ? flight : '',
    terminal: !noRide && TERMINAL_RE.test(terminal) ? terminal : '',
    isAirport,
    // 공연 전용 밴 귀가: 호텔 픽업이 없다 → "픽업 10분 전 준비"·"호텔 로비 이름 피켓" 안내를 뺀다(탑승 안내는 요약의 귀가 줄).
    noHotelPickup: isConcertVanReturn(booking),
    guests: booking.paxCount ? L.guestCount(booking.paxCount) : '-',
    asked: !noRide && memoHasCustomerRequest(tourMemo),
    paid: `$${booking.amountUSD || '0'} USD`,
    balance, // 보증금만 낸 예약: [이름, 만나는 날 낼 잔금]. 다 낸 예약은 null
    details,
  };
}

// Numbers with a hyphen (business no., unit no.) never break across lines.
const keepNumbers = (s) => escapeHtml(s).replace(/\S*\d-\d\S*/g, (m) => `<span style="white-space:nowrap;">${m}</span>`);

// 확인 메일 — 모든 예약이 정해진 틀 하나(AI 가 쓴 메일 없음, 2026-12-13). 부르는 곳 = booking-processor 한 곳.
// 2026-12-12 (Fable 다시 보기 D): hasPdf=false(바우처 PDF 만들기 실패)면 "PDF 첨부" 줄을 뺀다.
// 2026-12-29: viewUrl(보기 전용 링크, _shared/booking-view-link.js)이 있으면 PDF 대신 "내 예약 보기" 버튼이 나간다. 없으면 전과 글자 하나 안 다르다.
export function buildDefaultConfirmationEmail(booking, walletUrl = null, itineraryData = null, language = 'en', hasPdf = true, viewUrl = null) {
  const lang = pickLang(language);
  const L = CONFIRM_STR[lang];
  const F = MAIL_FONT[lang];
  // PR #421 (CZ2): HTML 과 글자판이 같은 값을 쓴다. HTML 에서는 escape.
  const bookingRef = booking.bookingRef || 'CT-' + Date.now();
  const subject = L.subject(bookingRef);
  const f = confirmationFacts(booking, lang);
  const esc = escapeHtml;

  const label = (s, top = 12) => `<p style="margin:${top}px 0 0 0;font-size:14px;line-height:20px;color:${C.ink600};">${s}</p>`;
  const cell = (pad) => `<tr><td style="padding:${pad};font-family:${F};color:${C.ink900};text-align:left;">`;

  // 날짜·시각은 있는 것만 그린다(둘 다 없으면 줄 없음).
  const when = f.time
    ? `${f.date ? `<p style="margin:12px 0 0 0;font-size:18px;line-height:24px;font-weight:700;">${esc(f.date)}</p>
` : ''}<p style="margin:${f.date ? '0' : '12px 0 0 0'};font-size:36px;line-height:44px;font-weight:700;">${f.time} <span style="font-size:14px;line-height:20px;font-weight:400;color:${C.ink600};white-space:nowrap;">${L.koreaTimeShort}</span></p>`
    : f.date ? `<p style="margin:8px 0 0 0;font-size:36px;line-height:44px;font-weight:700;">${esc(f.date)}</p>` : '';
  const flightCells = [[L.flight, f.flight], [L.terminal, f.terminal]].filter(([, v]) => v);
  const flightRow = flightCells.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 0 0;"><tr>${flightCells.map(([k, v], i) => `<td width="${flightCells.length === 2 ? '50%' : '100%'}" valign="top" style="padding:0 ${i === 0 && flightCells.length === 2 ? '8px' : '0'} 0 0;text-align:left;">${label(k, 0)}<p style="margin:0;font-size:16px;line-height:24px;font-weight:700;">${esc(v)}</p></td>`).join('')}</tr></table>` : '';

  const ticket = `
${cell('24px 20px 0 20px')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;border:1px solid ${C.line400};border-radius:8px;">
<tr><td style="padding:16px;font-family:${F};color:${C.ink900};text-align:left;">
<p style="margin:0;font-size:14px;line-height:20px;color:${C.ink600};">${esc(f.service)}</p>
${when}
${f.pickup ? `${label(f.pickupLabel)}<p style="margin:0;font-size:18px;line-height:24px;font-weight:700;">${esc(f.pickup)}</p>` : ''}${f.dropoff ? `
${label(L.dropoff)}<p style="margin:0;font-size:18px;line-height:24px;font-weight:700;">${esc(f.dropoff)}</p>` : ''}${flightRow}
</td></tr>
<tr><td style="padding:0 16px;"><div style="border-top:1px dashed ${C.line400};font-size:0;line-height:0;height:0;">&nbsp;</div></td></tr>
<tr><td style="padding:16px;font-family:${F};color:${C.ink900};text-align:left;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="40%" valign="top" style="padding:0 8px 0 0;text-align:left;">${label(L.guests, 0)}<p style="margin:0;font-size:16px;line-height:24px;">${esc(f.guests)}</p></td>
<td width="60%" valign="top" style="padding:0;text-align:left;">${label(L.paid, 0)}<p style="margin:0;font-size:16px;line-height:24px;">${esc(f.paid)}</p></td>
</tr></table>${f.balance ? `
${label(esc(f.balance[0]))}<p style="margin:0;font-size:16px;line-height:24px;font-weight:700;">${esc(f.balance[1])}</p>` : ''}
${label(L.bookingRef)}<p style="margin:0;font-size:16px;line-height:24px;font-weight:700;"><span style="font-family:${MAIL_FONT_MONO};letter-spacing:0.5px;">${esc(bookingRef)}</span></p>
</td></tr>
</table>
</td></tr>`;

  // 채운 버튼 하나 = 이 메일에서 할 일은 "내 예약 보기". 문의(WhatsApp)는 그때 테두리 버튼으로 물러난다.
  const solidButton = (href, text, attrs = '') => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.ink900}" style="background:${C.ink900};border:1px solid ${C.ink400};border-radius:4px;padding:12px 20px;"><a href="${escapeAttr(href)}" target="_blank"${attrs} style="display:block;color:${C.paper50};font-family:${F};font-size:16px;line-height:24px;font-weight:700;text-decoration:none;white-space:nowrap;">${text}</a></td></tr></table>`;
  const view = viewUrl ? `
${cell('24px 20px 0 20px')}
${solidButton(viewUrl, L.viewCta, ' rel="noopener noreferrer"')}
<p style="margin:12px 0 0 0;font-size:14px;line-height:20px;color:${C.ink600};">${L.viewNote}</p>
</td></tr>` : '';

  const contact = `
${cell('24px 20px 0 20px')}
<p style="margin:0 0 12px 0;font-size:16px;line-height:24px;">${L.contact}</p>
${viewUrl ? outlineButton(WHATSAPP_URL, WHATSAPP_TEXT, F) : solidButton(WHATSAPP_URL, WHATSAPP_TEXT)}
<p style="margin:12px 0 0 0;font-size:14px;line-height:20px;color:${C.ink600};">${L.orEmail} <a href="mailto:${SUPPORT_EMAIL}" style="color:${C.ink900};text-decoration:underline;">${SUPPORT_EMAIL}</a></p>
</td></tr>`;

  const rowsTable = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join('')}</table>`;
  const line = (last) => (last ? '' : `border-bottom:1px solid ${C.line200};`);
  const detailSection = f.details.length ? `
${cell('32px 20px 0 20px')}
<p style="margin:0 0 4px 0;font-size:18px;line-height:24px;font-weight:700;">${L.detailsTitle}</p>
${rowsTable(f.details.map(([k, v], i, all) => `<tr><td width="40%" valign="top" style="padding:12px 8px 12px 0;${line(i === all.length - 1)}font-size:14px;line-height:24px;color:${C.ink600};">${k}</td><td width="60%" valign="top" style="padding:12px 0;${line(i === all.length - 1)}font-size:16px;line-height:24px;">${esc(v)}</td></tr>`))}
</td></tr>` : '';

  // 공항 예약에는 "호텔 로비 이름 피켓" 줄을 뺀다(틀린 말을 안 함, 운영자 기본값 2026-12-13).
  // 차·기사가 없는 상품(AI 플래너)에는 기사·픽업·PDF 를 기사에게 보여주기 안내가 하나도 없다 → 덩어리째 없음.
  // 나이트투어는 이름 피켓 대신 집합 장소 안내(공항 칸이 붙어 와도).
  // 나이트투어는 픽업이 없다 → "픽업 전에"·"픽업 시간 10분 전" 대신 집합 장소용 두 줄.
  // 2026-12-14 (운영자 결정 B): 손님이 요청(추가 옵션·한복·요청사항 글)을 남긴 예약 = 글 없는 "요청 받음" 한 줄. 손님 글은 싣지 않는다.
  const notes = f.noRide ? [] : [f.asked ? L.requestReceived : null, f.meetAt ? L.driverInfoMeet : L.driverInfo, f.meetAt ? L.noteReadyMeet : f.noHotelPickup ? null : L.noteReady, f.meetAt ? L.noteMeet : f.isAirport || f.noHotelPickup ? null : L.noteSign, viewUrl ? L.noteView : hasPdf ? L.notePdf : null].filter(Boolean);
  const before = notes.length ? `
${cell('32px 20px 0 20px')}
<p style="margin:0 0 4px 0;font-size:18px;line-height:24px;font-weight:700;">${L.beforeTitle}</p>
${rowsTable(notes.map((n, i) => `<tr><td style="padding:12px 0;${line(i === notes.length - 1)}font-size:16px;line-height:24px;">${n}</td></tr>`))}
</td></tr>` : '';

  const R = RECONCILIATION_NOTICE[lang];
  const recon = booking.requiresReconciliation ? `
${cell('32px 20px 0 20px')}
<div style="border-top:1px solid ${C.line200};font-size:0;line-height:0;height:0;">&nbsp;</div>
<p style="margin:16px 0 0 0;font-size:16px;line-height:24px;font-weight:700;color:${C.amber700};">${esc(R.title)}</p>
<p style="margin:4px 0 0 0;font-size:16px;line-height:24px;">${esc(R.body)}</p>
</td></tr>` : '';

  // 2026-12-23: 차터 예약 = AI 플랜 무료 이용권. 대상 상품·시행일 판정과 글은 화면·발급과 같은 파일(못 받을 손님에게 약속하지 않는다).
  const P = isCharterPlanPerkProduct(productCode(booking)) && isCharterPlanPerkPeriod(booking.bookingRef, booking.bookedAt) ? charterPlanPerkCopy(lang) : null;
  const perk = P ? `
${cell('32px 20px 0 20px')}
<p style="margin:0 0 8px 0;font-size:18px;line-height:24px;font-weight:700;">${esc(P.title)}</p>
<p style="margin:0;font-size:16px;line-height:24px;">${esc(P.how)}</p>
<p style="margin:8px 0 12px 0;font-size:14px;line-height:20px;color:${C.ink600};">${esc(P.terms)}</p>
${outlineButton(PERK_URL, esc(P.cta), F)}
</td></tr>` : '';

  const wallet = walletUrl ? `
${cell('24px 20px 0 20px')}
${outlineButton(walletUrl, 'Add to Google Wallet', F)}
<p style="margin:8px 0 0 0;font-size:14px;line-height:20px;color:${C.ink500};">${walletNotice(lang)}</p>
</td></tr>` : '';

  const footer = `
<tr><td style="padding:32px 20px 24px 20px;font-family:${F};text-align:left;">
<div style="border-top:1px solid ${C.line200};font-size:0;line-height:0;height:0;">&nbsp;</div>
<p style="margin:16px 0 0 0;font-size:14px;line-height:20px;color:${C.ink500};">${L.why(`<a href="${escapeAttr(SITE_URL)}" style="color:${C.ink500};text-decoration:underline;">cocotripkr.com</a>`)}</p>
<p style="margin:8px 0 0 0;font-size:14px;line-height:20px;color:${C.ink500};">${L.company.map(keepNumbers).join('<br>')}</p>
</td></tr>`;

  const preheader = [f.service, f.date, f.time, bookingRef].filter(Boolean).join(' · ');
  const page = (itineraryHtml) => `<!DOCTYPE html>
<html lang="${lang}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<title>${esc(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${C.paper100};">
<div role="article" aria-roledescription="email" aria-label="${escapeAttr(subject)}" lang="${lang}" dir="ltr" style="background:${C.paper100};color:${C.ink900};font-family:${F};font-size:16px;line-height:24px;text-align:left;${lang === 'ko' ? 'word-break:keep-all;' : ''}">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.paper100}" style="background:${C.paper100};">
<tr><td style="padding:16px 8px;">
<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.paper50}" style="max-width:600px;width:100%;margin:0 auto;background:${C.paper50};">
<tr><td style="padding:24px 20px 0 20px;font-family:${F};font-size:18px;line-height:24px;font-weight:700;color:${C.ink900};text-align:left;">cocotripkr</td></tr>
${cell('24px 20px 0 20px')}
<h1 style="margin:0;font-size:26px;line-height:32px;font-weight:700;color:${C.ink900};">${esc(L.headline(f.name))}</h1>${f.noRide ? '' : `
<p style="margin:8px 0 0 0;font-size:16px;line-height:24px;color:${C.ink600};">${L.keep}</p>`}
</td></tr>${ticket}${view}${contact}${detailSection}${before}${recon}${perk}${itineraryHtml}${wallet}
${MANAGE_SLOT}${footer}
</table>
</td></tr>
</table>
</div>
</body>
</html>`;

  let html = page(safeRender(() => renderItineraryHTML(itineraryData, F)));
  // ponytail: a long itinerary is dropped from the HTML as a whole (the text part keeps it) — cut per place if itineraries ever get wired in.
  if (Buffer.byteLength(html, 'utf8') > 90000) html = page('');

  const kv = (k, v) => `${k}:  ${oneLine(v)}\n`;
  const text = `${L.headline(f.name)}
${f.noRide ? '' : `${L.keep}\n`}
${kv(L.bookingRef, bookingRef)}${kv(L.service, f.service)}${f.date ? kv(L.tourDate, f.date) : ''}${f.time ? kv(L.pickupTime, `${f.time}${L.koreaTime}`) : ''}${f.pickup ? kv(f.pickupLabel, f.pickup) : ''}${f.dropoff ? kv(L.dropoff, f.dropoff) : ''}${f.flight ? kv(L.flight, f.flight) : ''}${f.terminal ? kv(L.terminal, f.terminal) : ''}${kv(L.guests, f.guests)}${kv(L.paid, f.paid)}${f.balance ? kv(...f.balance) : ''}${f.details.map(([k, v]) => kv(k, v)).join('')}${viewUrl ? `\n${L.viewCta}: ${viewUrl}\n${L.viewNote}\n` : ''}
${L.contact}
WhatsApp: ${WHATSAPP_DISPLAY}
${L.emailLabel}: ${SUPPORT_EMAIL}
${booking.requiresReconciliation ? `\n${R.title}\n${R.body}\n` : ''}
${notes.length ? `${L.beforeTitle}:\n${notes.map((n) => `- ${n}`).join('\n')}\n` : ''}${walletUrl ? `
Google Wallet: ${walletUrl}
${walletNotice(lang)}
` : ''}${P ? `
${P.title}
${P.how}
${P.terms}
${P.cta}: ${PERK_URL}
` : ''}${safeRender(() => renderItineraryText(itineraryData))}
${L.why('cocotripkr.com')}
${L.company.join('\n')}
`;

  return { subject, html, text };
}

// 관리 버튼(sendBookingConfirmation 이 부름): 틀의 자리 표시를 채우고, 자리 표시가 없는 HTML 은 </body> 앞(없으면 끝).
function withManageLink(html, url, language) {
  const lang = pickLang(language);
  const label = MANAGE_LINK_LABELS[lang] || MANAGE_LINK_LABELS.en;
  const btn = outlineButton(url, escapeHtml(label), MAIL_FONT[lang], ' rel="noopener noreferrer"');
  if (html.includes(MANAGE_SLOT)) return html.replace(MANAGE_SLOT, () => `<tr><td style="padding:16px 20px 0 20px;text-align:left;">${btn}</td></tr>`);
  return beforeBodyEnd(html, `<div style="margin:24px 0;">${btn}</div>`);
}

export default {
  sendEmail,
  sendBookingConfirmation,
  sendReviewRequest,
  sendRetargetingEmail,
  buildDefaultConfirmationEmail,
};
