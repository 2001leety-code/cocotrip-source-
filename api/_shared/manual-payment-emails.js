/**
 * Manual PayPal 결제 흐름용 이메일 템플릿 (4-lang).
 *
 * 3 종류:
 *   - confirmedEmail   : 결제 확인 후 사용자에게 발송 (mark-paid)
 *   - refundedEmail    : PayPal 수동 환불 후 사용자에게 발송 (mark-refunded)
 *   - canceledEmail    : 예약 취소 후 사용자에게 발송 (mark-canceled)
 *
 * `_send-email.js` sendEmail() 로 발송. HTML + plain text 모두 반환.
 */

import { escapeHtml } from './escape.js';
import { seoulCitySchedule } from './seoul-city-schedule.js';
import { customerServiceLabel } from './customer-labels.js';
import { REFUND_DAYS } from '../../src/lib/refundDays.js';
import { refundAmountText } from '../../src/lib/refundAmount.js';

function commonStyles() {
  return `
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f7f7f7; margin: 0; padding: 24px; }
      .container { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 14px; padding: 28px; box-shadow: 0 2px 12px rgba(0,0,0,0.05); }
      h1 { font-size: 20px; margin: 0 0 12px; color: #1a1a2e; }
      p  { font-size: 14px; line-height: 1.6; color: #444; margin: 0 0 12px; }
      .ref { font-family: monospace; font-weight: 700; color: #7C5CFC; }
      .total { background: #f0f0fa; border-radius: 8px; padding: 12px 16px; margin: 16px 0; }
      .footer { font-size: 12px; color: #888; margin-top: 24px; padding-top: 16px; border-top: 1px solid #eee; }
      a { color: #7C5CFC; }
    </style>`;
}

const TEMPLATES = {
  confirmed: {
    ko: {
      subject: (ref) => `[CocoTrip] 결제 확정 — ${ref}`,
      title: '결제 확정 완료',
      body: (b) => `
        <p>안녕하세요,</p>
        <p>PayPal 결제가 정상 확인되어 예약이 확정되었습니다.</p>
        <div class="total">
          <p style="margin:0"><strong>예약번호:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>상품:</strong> ${b.productType}</p>
          <p style="margin:6px 0 0"><strong>금액:</strong> ₩${(b.priceKRW || 0).toLocaleString('ko-KR')}</p>
        </div>
        <p>곧 영수증과 자세한 안내가 발송됩니다. 추가 문의는 본 메일로 회신해 주세요.</p>`,
    },
    en: {
      subject: (ref) => `[CocoTrip] Payment Confirmed — ${ref}`,
      title: 'Payment Confirmed',
      body: (b) => `
        <p>Hi there,</p>
        <p>Your PayPal payment has been verified and your booking is confirmed.</p>
        <div class="total">
          <p style="margin:0"><strong>Booking ref:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>Product:</strong> ${b.productType}</p>
          <p style="margin:6px 0 0"><strong>Amount:</strong> ₩${(b.priceKRW || 0).toLocaleString('en-US')}</p>
        </div>
        <p>Your receipt and detailed instructions will follow shortly. Reply to this email if you have any questions.</p>`,
    },
    ja: {
      subject: (ref) => `[CocoTrip] 決済確定 — ${ref}`,
      title: '決済が確定しました',
      body: (b) => `
        <p>こんにちは,</p>
        <p>PayPalの入金を確認し、ご予約が確定しました。</p>
        <div class="total">
          <p style="margin:0"><strong>予約番号:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>商品:</strong> ${b.productType}</p>
          <p style="margin:6px 0 0"><strong>金額:</strong> ₩${(b.priceKRW || 0).toLocaleString('ja-JP')}</p>
        </div>
        <p>領収書と詳細な案内は追ってお送りします。ご質問はこのメールにご返信ください。</p>`,
    },
    zh: {
      subject: (ref) => `[CocoTrip] 付款已确认 — ${ref}`,
      title: '付款已确认',
      body: (b) => `
        <p>您好,</p>
        <p>PayPal 付款已核实,您的预订已确认。</p>
        <div class="total">
          <p style="margin:0"><strong>预订编号:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>商品:</strong> ${b.productType}</p>
          <p style="margin:6px 0 0"><strong>金额:</strong> ₩${(b.priceKRW || 0).toLocaleString('zh-CN')}</p>
        </div>
        <p>收据和详细说明将很快发送。如有问题,请回复此邮件。</p>`,
    },
  },
  refunded: {
    ko: {
      subject: (ref) => `[CocoTrip] 환불 완료 — ${ref}`,
      title: '환불 처리 완료',
      body: (b) => `
        <p>${b.hello}</p>
        <p>요청하신 환불이 PayPal 을 통해 처리되었습니다.</p>
        <div class="total">
          <p style="margin:0"><strong>예약번호:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>환불 금액:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'ko')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>사유:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>환불금은 PayPal을 통해 결제하신 원래 결제 수단으로 ${REFUND_DAYS.min}~${REFUND_DAYS.max}영업일 안에 돌아갑니다.</p>`,
    },
    en: {
      subject: (ref) => `[CocoTrip] Refund Processed — ${ref}`,
      title: 'Refund Processed',
      body: (b) => `
        <p>${b.hello}</p>
        <p>Your refund has been processed via PayPal.</p>
        <div class="total">
          <p style="margin:0"><strong>Booking ref:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>Refund amount:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'en')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>Reason:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>The money goes back through PayPal to your original payment method within ${REFUND_DAYS.min} to ${REFUND_DAYS.max} business days.</p>`,
    },
    ja: {
      subject: (ref) => `[CocoTrip] 返金処理完了 — ${ref}`,
      title: '返金処理が完了しました',
      body: (b) => `
        <p>${b.hello}</p>
        <p>PayPalによる返金処理が完了しました。</p>
        <div class="total">
          <p style="margin:0"><strong>予約番号:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>返金額:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'ja')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>理由:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>PayPalを通じて元のお支払い方法に${REFUND_DAYS.min}～${REFUND_DAYS.max}営業日以内に返金されます。</p>`,
    },
    zh: {
      subject: (ref) => `[CocoTrip] 退款已处理 — ${ref}`,
      title: '退款已处理',
      body: (b) => `
        <p>${b.hello}</p>
        <p>您的退款已通过 PayPal 处理。</p>
        <div class="total">
          <p style="margin:0"><strong>预订编号:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>退款金额:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'zh')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>原因:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>款项会在${REFUND_DAYS.min}至${REFUND_DAYS.max}个工作日内通过PayPal退回原付款方式。</p>`,
    },
  },
  // 환불을 시작했지만 아직 끝나지 않았을 때(PayPal 처리 중·직접 송금 전) — "처리되었습니다"라고 하지 않는다.
  refundStarted: {
    ko: {
      subject: (ref) => `[CocoTrip] 환불 진행 중 — ${ref}`,
      title: '환불을 진행하고 있습니다',
      body: (b) => `
        <p>${b.hello}</p>
        <p>예약하신 상품의 환불을 진행하고 있습니다.</p>
        <div class="total">
          <p style="margin:0"><strong>예약번호:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>환불할 금액:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'ko')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>사유:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>끝나면 결제하신 방법으로 돌려드립니다. 며칠 걸릴 수 있습니다.</p>`,
    },
    en: {
      subject: (ref) => `[CocoTrip] Refund in Progress — ${ref}`,
      title: 'Your refund is in progress',
      body: (b) => `
        <p>${b.hello}</p>
        <p>We are refunding your booking.</p>
        <div class="total">
          <p style="margin:0"><strong>Booking ref:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>Amount to be refunded:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'en')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>Reason:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>The money goes back to the way you paid. This can take a few days.</p>`,
    },
    ja: {
      subject: (ref) => `[CocoTrip] 返金手続き中 — ${ref}`,
      title: '返金の手続きを進めています',
      body: (b) => `
        <p>${b.hello}</p>
        <p>ご予約の返金手続きを進めています。</p>
        <div class="total">
          <p style="margin:0"><strong>予約番号:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>返金予定額:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'ja')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>理由:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>お支払い方法へ返金いたします。数日かかる場合があります。</p>`,
    },
    zh: {
      subject: (ref) => `[CocoTrip] 退款处理中 — ${ref}`,
      title: '正在为您办理退款',
      body: (b) => `
        <p>${b.hello}</p>
        <p>我们正在为您的预订办理退款。</p>
        <div class="total">
          <p style="margin:0"><strong>预订编号:</strong> <span class="ref">${b.bookingRef}</span></p>
          <p style="margin:6px 0 0"><strong>退款金额:</strong> ${refundAmountText(b.refundedUSD, b.refundedKRW, 'zh')}</p>
          ${b.refundReason ? `<p style="margin:6px 0 0"><strong>原因:</strong> ${b.refundReason}</p>` : ''}
        </div>
        <p>款项将退回您的付款方式,可能需要几天时间。</p>`,
    },
  },
  canceled: {
    ko: {
      subject: (ref) => `[CocoTrip] 예약 취소 — ${ref}`,
      title: '예약이 취소되었습니다',
      body: (b) => `
        <p>안녕하세요,</p>
        <p>예약이 취소 처리되었습니다. 결제가 완료되지 않은 상태였으므로 별도의 환불은 발생하지 않습니다.</p>
        <div class="total">
          <p style="margin:0"><strong>예약번호:</strong> <span class="ref">${b.bookingRef}</span></p>
          ${b.cancelReason ? `<p style="margin:6px 0 0"><strong>사유:</strong> ${b.cancelReason}</p>` : ''}
        </div>
        <p>다시 예약을 원하시면 언제든지 사이트에서 진행해 주세요.</p>`,
    },
    en: {
      subject: (ref) => `[CocoTrip] Booking Canceled — ${ref}`,
      title: 'Booking Canceled',
      body: (b) => `
        <p>Hi there,</p>
        <p>Your booking has been canceled. Since payment was not completed, no refund will be issued.</p>
        <div class="total">
          <p style="margin:0"><strong>Booking ref:</strong> <span class="ref">${b.bookingRef}</span></p>
          ${b.cancelReason ? `<p style="margin:6px 0 0"><strong>Reason:</strong> ${b.cancelReason}</p>` : ''}
        </div>
        <p>Feel free to book again anytime through our site.</p>`,
    },
    ja: {
      subject: (ref) => `[CocoTrip] 予約キャンセル — ${ref}`,
      title: '予約がキャンセルされました',
      body: (b) => `
        <p>こんにちは,</p>
        <p>ご予約がキャンセルされました。決済が完了していないため、返金はありません。</p>
        <div class="total">
          <p style="margin:0"><strong>予約番号:</strong> <span class="ref">${b.bookingRef}</span></p>
          ${b.cancelReason ? `<p style="margin:6px 0 0"><strong>理由:</strong> ${b.cancelReason}</p>` : ''}
        </div>
        <p>再予約をご希望の場合はいつでもサイトからお手続きください。</p>`,
    },
    zh: {
      subject: (ref) => `[CocoTrip] 预订已取消 — ${ref}`,
      title: '预订已取消',
      body: (b) => `
        <p>您好,</p>
        <p>您的预订已取消。由于付款未完成,不会产生退款。</p>
        <div class="total">
          <p style="margin:0"><strong>预订编号:</strong> <span class="ref">${b.bookingRef}</span></p>
          ${b.cancelReason ? `<p style="margin:6px 0 0"><strong>原因:</strong> ${b.cancelReason}</p>` : ''}
        </div>
        <p>如需再次预订,请随时通过我们的网站进行。</p>`,
    },
  },
};

// 이름을 모르면 지금까지의 인사 그대로.
const HELLO = {
  ko: (name) => (name ? `${name}님, 안녕하세요.` : '안녕하세요,'),
  en: (name) => `Hi ${name || 'there'},`,
  ja: (name) => (name ? `${name} 様` : 'こんにちは,'),
  zh: (name) => (name ? `${name}，您好：` : '您好,'),
};

const FOOTERS = {
  ko: '<p>— CocoTrip 팀</p><p>본 메일은 자동 발송된 안내 메일입니다.</p>',
  en: '<p>— The CocoTrip Team</p><p>This is an automated notification.</p>',
  ja: '<p>— CocoTripチーム</p><p>本メールは自動送信です。</p>',
  zh: '<p>— CocoTrip 团队</p><p>本邮件为自动通知。</p>',
};

function stripHtml(html) {
  // 글자 메일에는 HTML 이스케이프(&amp; 등)를 되돌린다 — & 가 든 투어 이름이 "&amp;" 로 보이지 않게.
  return String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

/**
 * 4-lang 이메일 빌더.
 *
 * 환불 메일(refunded·refundStarted)은 refundedUSD 를 주면 달러를 먼저 적는다. 실제로 돌아간 달러를 아는 호출부만 준다.
 *
 * @param {'confirmed'|'refunded'|'refundStarted'|'canceled'} kind
 * @param {object} booking pending_bookings doc 데이터
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildManualPaymentEmail(kind, booking) {
  const lang = (['ko', 'en', 'ja', 'zh'].includes(booking.language) ? booking.language : 'en');
  const t = TEMPLATES[kind]?.[lang] || TEMPLATES[kind]?.en;
  if (!t) throw new Error(`[manual-payment-emails] unknown kind: ${kind}`);
  const subject = t.subject(booking.bookingRef);
  // 2026-12-13: 상품 칸 = 내부 코드 대신 손님 언어 이름(이스케이프해서 넣는다).
  const service = customerServiceLabel({ productType: booking.productType, memo: booking.memo, tourDate: booking.tourDate, courseSwapAgreed: booking.courseSwapAgreed }, lang);
  const productType = escapeHtml([service, seoulCitySchedule(booking)?.label[lang]].filter(Boolean).join(' · '));
  const guest = escapeHtml(String(booking.bookerName || '').trim().slice(0, 80)); // 손님이 예약 칸에 적은 이름만. 대신 결제한 사람의 이름은 쓰지 않는다
  const bodyHtml = t.body({ ...booking, productType, hello: HELLO[lang](guest) });
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">${commonStyles()}</head><body><div class="container"><h1>${t.title}</h1>${bodyHtml}<div class="footer">${FOOTERS[lang] || FOOTERS.en}</div></div></body></html>`;
  const text = stripHtml(`${t.title}\n\n${bodyHtml}\n\n${FOOTERS[lang] || FOOTERS.en}`);
  return { subject, html, text };
}
