/**
 * CocoTripKR — PDF 바우처 자동 생성
 *
 * Renders the booking voucher via Puppeteer + @sparticuz/chromium (same
 * stack as api/pdf/generate.js).
 *
 * 한·중·일 글꼴은 _shared/pdf-fonts.js(일정표 PDF 와 같이 쓴다).
 *
 * PR #424 (Audit CZ5 — 2026-05-13): replaced PDFKit + Helvetica + safeText()
 * pipeline. Pre-fix every non-Latin character in customerName /
 * pickupLocation / product etc. was stripped to `?`, so Korean tourists
 * got a voucher with question marks instead of their name.
 *
 * Signature is unchanged so booking-processor.js + api/voucher.js callers
 * keep working: `generateVoucherPDF(booking) → Promise<Buffer>`.
 *
 * CONTEXT: CocoTripKR 자동화 유틸리티
 */

import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import QRCode from 'qrcode';
import { Buffer } from 'buffer';
import { escapeHtml, escapeAttr } from './_shared/escape.js';
import { isCustomEstimateProduct } from './_shared/pricing.js';
import { RECONCILIATION_NOTICE } from './_shared/estimate-consent.js';
import { bookingPickupTime, isTourWindowMemo } from './_shared/pickup-time.js';
import { seoulCitySchedule } from './_shared/seoul-city-schedule.js';
import { customerServiceLabel, customerVehicleLabel } from './_shared/customer-labels.js';
import { customerPickupLabel, customerDropoffLabel } from './_shared/place-labels.js';
import { isNoRideBooking, isAirportBooking, isMeetingPointBooking, MEETING_POINT, MEETING_POINT_VOUCHER_NOTE, MEETING_POINT_VOUCHER_READY, MEETING_POINT_VOUCHER_DRIVER } from './_shared/booking-details.js';
import { concertVanGuestRows, isConcertVanReturn } from './_shared/concert-van.js';
import { pdfFontFamily, pdfLang } from './_shared/pdf-fonts.js';
import { WHATSAPP_DISPLAY } from '../src/lib/contactInfo.js';

const VOUCHER_VEHICLES = new Set(['Hyundai Staria', 'Sprinter', 'Bus']);

const BRAND_DARK = '#1a1a2e';
const BRAND_GOLD = '#C4956A';

/**
 * Build the voucher HTML. Booking fields are escaped (PR #421 helper)
 * because this is real user input rendered into Chromium → PDF.
 */
export function buildVoucherHtml(booking, qrDataUrl) {
  // 2026-12-13 (총괄): 차·기사가 없는 상품(AI 플래너, 메일과 같은 판정)은 픽업·시각·하차·차량 줄과
  // 기사·픽업 안내(기사 연락·10분 전 준비·호텔 로비 이름표)를 뺀다. 다른 상품의 바우처는 글자 하나 안 바뀐다.
  const noRide = isNoRideBooking(booking);
  const lang = pdfLang(booking.language);
  // 2026-12-14 (운영자 문구 승인): 서울 나이트투어는 손님 호텔 대신 집합 장소(사이트 src/data/tours.ts 집합 정류지)를 쓴다.
  const meetAt = isMeetingPointBooking(booking);
  // 2026-12-19: 확인 메일과 같은 규칙 — 공항 예약에는 호텔 로비를 말하지 않는다.
  const isAirport = isAirportBooking(booking);
  const bookingRef = escapeHtml(booking.bookingRef || 'CT-PENDING');
  const transactionId = escapeHtml(booking.transactionId || '-');
  const customerName = escapeHtml(booking.customerName || '');
  // 2026-12-13: 내부 상품 코드 대신 영어 손님용 이름(PDF 는 영어 한 벌). 예약 문서 꼴(productType 만)도 읽는다.
  const product = escapeHtml(customerServiceLabel(booking, 'en'));
  const tourDate = escapeHtml(booking.tourDate || '');
  // 2026-12-19: 저장 코드 대신 영어 이름. 'CUSTOM' 만 저장된 옛 예약은 픽업 줄을 안 그린다.
  const pickupLocation = escapeHtml(customerPickupLabel(booking.pickupLocation, 'en') || (booking.pickupLocation || isAirport ? '' : 'Hotel Lobby'));
  // 2026-12-27: 나이트투어는(12-29: 투어 예약창 예약 모두) 하차지를 받지 않는다 → 비면 'Destination -' 대신 줄을 뺀다. 편도 이동 등은 빈 값도 '-' 로 보인다(예전 그대로).
  const dropoffLocation = escapeHtml(customerDropoffLabel(booking.dropoffLocation, 'en') || (meetAt || isTourWindowMemo(booking.memo) ? '' : '-'));
  const paxCount = escapeHtml(booking.paxCount || 1);
  // 2026-12-13 (운영자 "비면 줄 빼기"): 차종이 없으면 'Staria' 를 채우지 않고 Vehicle 줄을 안 그린다.
  // 2026-12-13 (총괄): 맞춤 견적은 손님 쪽이 보낸 차종 글을 받는다 → 아는 차종(메일 _send-email.js KNOWN_VEHICLES 와 같은 목록)일 때만 줄을 그린다.
  //   공유 함수 customerVehicleLabel 은 메일·관리·마이페이지가 같이 써서 그대로 둔다.
  const vehicleLabel = noRide ? '' : customerVehicleLabel(booking.vehicleType);
  const vehicleType = VOUCHER_VEHICLES.has(vehicleLabel) ? escapeHtml(vehicleLabel) : '';
  const amountUSD = escapeHtml(booking.amountUSD || '0');
  const amountKRW = (booking.amountKRW || 0).toLocaleString('en-US');
  // 고른 시각이 있을 때만 줄을 만든다. 처리기·PDF 다시 받기(문서)·날짜 변경(문서 펼침) 세 길 모두 같은 도우미로 읽는다.
  // HH:MM 꼴만 통과하므로 따로 이스케이프할 글자가 없다.
  const pickupTime = noRide ? '' : bookingPickupTime(booking);
  const pickupTimeRow = pickupTime
    ? `\n      <tr><td class="label">Pickup / Start Time</td><td class="value">${pickupTime} (Korea time)</td></tr>`
    : '';
  const seoul = seoulCitySchedule(booking);
  const rideRows = noRide ? '' : `
      ${seoul ? `<tr><td class="label">Itinerary</td><td class="value">${escapeHtml(seoul.label.en)}</td></tr>\n      ` : ''}${meetAt
        ? `<tr><td class="label">Meeting Point</td><td class="value">${MEETING_POINT.en.place}</td></tr>`
        : pickupLocation && `<tr><td class="label">Pickup</td><td class="value">${pickupLocation}</td></tr>`}
      ${dropoffLocation && `<tr><td class="label">Destination</td><td class="value">${dropoffLocation}</td></tr>`}${concertVanGuestRows(booking, 'en').map(([k, v]) => `
      <tr><td class="label">${escapeHtml(k)}</td><td class="value">${escapeHtml(v)}</td></tr>`).join('')}`;
  // 공연 전용 밴 귀가: 픽업 시각도 호텔 로비 만남도 없다 → 그 두 안내를 뺀다(탑승 안내는 위 Ride back 줄).
  const noHotelPickup = isConcertVanReturn(booking);
  const driverRows = noRide ? '' : `
    <div class="label">Driver Details</div>
    <div class="contact">${meetAt ? MEETING_POINT_VOUCHER_DRIVER : "Your assigned driver's details will be sent to you before pickup via KakaoTalk/WhatsApp/LINE."}</div>`;

  // 2026-12-14 (web-10-12): 예약 문서를 그대로 받는 길(바우처 다시 받기·날짜 변경)도 상품 코드로 정산 안내를 붙인다.
  // 2026-12-15: 글 = RECONCILIATION_NOTICE(메일·지갑과 같은 표)의 손님 언어. 언어를 모르면 영어 + 번역은 메일에 있다는 한 문장.
  const notice = RECONCILIATION_NOTICE[lang];
  const reconciliationNotice = booking.requiresReconciliation || isCustomEstimateProduct(booking.productType || booking.product)
    ? `
      <div class="reconciliation" lang="${lang}">
        <h3>${escapeHtml(notice.title)}</h3>
        <p>${escapeHtml(notice.body)}${lang === 'en' ? ' (See your confirmation email for KO/JA/ZH translations.)' : ''}</p>
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>CocoTripKR Voucher</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body {
    font-family: ${pdfFontFamily(lang)};
    margin: 0;
    padding: 0;
    color: #1a1a1a;
    background: #fff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .header {
    background: ${BRAND_DARK};
    padding: 30px 50px;
    color: ${BRAND_GOLD};
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
  }
  .header h1 { margin: 0; font-size: 28px; letter-spacing: 3px; font-weight: 700; }
  .header .tagline { color: #aaa; font-size: 10px; margin-top: 6px; }
  .header .voucher-tag {
    text-align: right;
    color: ${BRAND_GOLD};
    font-weight: 700;
    font-size: 12px;
  }
  .header .voucher-tag .domain { color: #888; font-size: 8px; margin-top: 4px; font-weight: 400; }

  .ref-box {
    margin: 22px 50px 0;
    padding: 14px 18px;
    background: #eff6ff;
    border-radius: 8px;
  }
  .ref-box .label { color: #1d4ed8; font-size: 9px; font-weight: 600; letter-spacing: 1px; }
  .ref-box .ref { color: ${BRAND_DARK}; font-size: 22px; font-weight: 700; margin: 6px 0 4px; letter-spacing: 1px; }
  .ref-box .tx { color: #6b7280; font-size: 8px; }

  .section { margin: 28px 50px 0; }
  .section h2 {
    color: ${BRAND_DARK};
    font-size: 12px;
    margin: 0 0 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid ${BRAND_GOLD};
    font-weight: 700;
    letter-spacing: 1px;
  }
  table.details { width: 100%; border-collapse: collapse; }
  table.details tr:nth-child(odd) td { background: #f9fafb; }
  table.details td { padding: 7px 10px; font-size: 9.5px; }
  table.details td.label { color: #6b7280; width: 130px; }
  table.details td.value { color: #1a1a1a; font-weight: 700; }

  .reconciliation {
    margin: 18px 50px 0;
    padding: 14px;
    background: #fffbeb;
    border: 1px solid #f59e0b;
    border-radius: 8px;
  }
  .reconciliation h3 { color: #92400e; font-size: 10px; margin: 0 0 6px; }
  .reconciliation p { color: #78350f; font-size: 8.5px; line-height: 1.5; margin: 0; }

  .driver {
    margin: 20px 50px 0;
    padding: 14px 16px;
    background: #f0fdf4;
    border-radius: 8px;
  }
  .driver .label { color: #166534; font-size: 10px; font-weight: 700; }
  .driver .contact { color: #6b7280; font-size: 9.5px; line-height: 1.6; }

  .notes-qr {
    display: flex;
    gap: 16px;
    margin: 24px 50px 0;
    align-items: flex-start;
  }
  .notes { flex: 1; }
  .notes h3 { color: ${BRAND_DARK}; font-size: 11px; margin: 0 0 8px; }
  .notes ul { margin: 0; padding-left: 16px; font-size: 9.5px; color: #1a1a1a; line-height: 1.7; }
  .qr-box {
    width: 124px;
    text-align: center;
    background: #f9fafb;
    border-radius: 6px;
    padding: 8px;
  }
  .qr-box img { width: 100px; height: 100px; display: block; margin: 0 auto; }
  .qr-box .caption { color: #6b7280; font-size: 7px; margin-top: 4px; }

  .divider { margin: 40px 50px 12px; border-top: 0.5px solid #e5e7eb; }
  .non-transferable { text-align: center; color: #6b7280; font-size: 8px; margin: 0 50px; }

  .footer {
    background: ${BRAND_DARK};
    color: ${BRAND_GOLD};
    padding: 12px 50px;
    margin-top: 18px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .footer .brand { font-weight: 700; font-size: 9px; letter-spacing: 2px; }
  .footer .links { color: #888; font-size: 7.5px; }
  .footer .confirmed { color: ${BRAND_GOLD}; font-weight: 700; font-size: 8px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>COCOTRIPKR</h1>
      <div class="tagline">Korea Private Tour &amp; Transfer Service</div>
    </div>
    <div class="voucher-tag">
      OFFICIAL VOUCHER
      <div class="domain">cocotripkr.com</div>
    </div>
  </div>

  <div class="ref-box">
    <div class="label">BOOKING REFERENCE</div>
    <div class="ref">${bookingRef}</div>
    <div class="tx">Transaction: ${transactionId}</div>
  </div>

  <div class="section">
    <h2>BOOKING DETAILS</h2>
    <table class="details">
      <tr><td class="label">Guest Name</td><td class="value">${customerName || '-'}</td></tr>
      <tr><td class="label">Service</td><td class="value">${product || '-'}</td></tr>
      <tr><td class="label">Tour Date</td><td class="value">${tourDate || '-'}</td></tr>${pickupTimeRow}${rideRows}
      <tr><td class="label">Party Size</td><td class="value">${paxCount} person(s)</td></tr>
      ${vehicleType ? `<tr><td class="label">Vehicle</td><td class="value">${vehicleType}</td></tr>` : ''}
      <tr><td class="label">Amount Paid</td><td class="value">$${amountUSD} USD (approx. KRW ${amountKRW})</td></tr>
    </table>
  </div>

  ${reconciliationNotice}

  <div class="driver">${driverRows}
    <div class="label"${noRide ? '' : ' style="margin-top:8px;"'}>CocoTrip Support</div>
    <div class="contact">
      WhatsApp: ${WHATSAPP_DISPLAY}<br>
      Email: cocotripkr@gmail.com
    </div>
  </div>

  <div class="notes-qr">
    <div class="notes">
      <h3>IMPORTANT NOTES</h3>
      <ul>${noRide || noHotelPickup ? '' : `
        <li>${meetAt ? MEETING_POINT_VOUCHER_READY : 'Please be ready 10 minutes before pickup time'}</li>`}
        <li>Contact CocoTrip via WhatsApp if needed</li>${noRide || noHotelPickup || (isAirport && !meetAt) ? '' : `
        <li>${meetAt ? MEETING_POINT_VOUCHER_NOTE : 'Driver will hold a sign with your name at hotel lobby'}</li>`}
      </ul>
    </div>
    <div class="qr-box">
      <img src="${escapeAttr(qrDataUrl)}" alt="QR" />
      <div class="caption">cocotripkr.com</div>
    </div>
  </div>

  <div class="divider"></div>
  <div class="non-transferable">
    This voucher is valid only for the service and date listed above. Non-transferable.
  </div>

  <div class="footer">
    <span class="brand">COCOTRIPKR</span>
    <span class="links">cocotripkr.com &nbsp;•&nbsp; cocotripkr@gmail.com &nbsp;•&nbsp; WhatsApp ${WHATSAPP_DISPLAY}</span>
    <span class="confirmed">CONFIRMED ✓</span>
  </div>
</body>
</html>`;
}

/**
 * PDF 바우처 생성 (Puppeteer + @sparticuz/chromium).
 *
 * @param {object} booking - booking-processor 의 booking 객체
 * @returns {Promise<Buffer>} PDF binary
 */
export async function generateVoucherPDF(booking) {
  // Pre-render the QR as a data URL so Chromium doesn't need an extra
  // network roundtrip to fetch an image.
  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL('https://cocotripkr.com', {
      type: 'image/png',
      width: 100,
      margin: 1,
      color: { dark: BRAND_DARK, light: '#ffffff' },
    });
  } catch (qrErr) {
    console.warn('[generate-voucher] QR data-url failed (rendering blank):', qrErr.message);
    qrDataUrl = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  }

  const html = buildVoucherHtml(booking, qrDataUrl);

  let browser = null;
  try {
    browser = await puppeteer.launch({
      args: [
        ...chromium.args,
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-setuid-sandbox',
      ],
      defaultViewport: { width: 800, height: 1200, deviceScaleFactor: 2 },
      executablePath: await chromium.executablePath(),
      headless: chromium.headless,
    });
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30000 });
    await page.evaluateHandle('document.fonts.ready');
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
    return Buffer.from(pdfBuffer);
  } finally {
    if (browser) {
      try { await browser.close(); } catch { /* ignore */ }
    }
  }
}

export default { generateVoucherPDF };
