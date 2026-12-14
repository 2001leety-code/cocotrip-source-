/**
 * CocoTripKR — Google Wallet 디지털 패스 생성
 *
 * Generic Pass (JWT) 방식 사용
 * 서비스 계정 private key로 RS256 서명 → pay.google.com/gp/v/save/{jwt} URL 반환
 *
 * CONTEXT: booking-processor.js에서 호출되는 유틸리티 (HTTP handler 없음)
 * ENV: GOOGLE_WALLET_ISSUER_ID, GOOGLE_WALLET_CLASS_ID (켜는 스위치 2개)
 *      + 예약 시트와 같은 서비스 계정 짝 = sheetsCredentials() (GOOGLE_PRIVATE_KEY / GOOGLE_SERVICE_ACCOUNT_KEY / 이메일)
 *
 * NOTE: Google Wallet API 사전 승인 필요
 *       GOOGLE_WALLET_ISSUER_ID 미설정 시 null 반환 (graceful skip)
 *
 * 2026-11-21 켜기 준비 (운영자 체크리스트 = docs/GOOGLE-WALLET-OPERATOR-CHECKLIST-2026-11-21.md):
 *   - 클래스 = JWT 안 genericClasses 로 Google 이 저장 시 만든다 (공식 문서
 *     developers.google.com/wallet/generic/use-cases/jwt "class and object defined in the JWT are created").
 *     따로 만드는 스크립트 없음.
 *   - Generic(일반) 패스. Generic Private 는 건강·종교·정부 신분증 같은 민감 정보용이고 Google 별도 허가가
 *     필요하다(payments.developers.google.com/terms/aup). 이름·예약 번호는 거기 들지 않는다 →
 *     식이(할랄·알레르기)·여권·전화·메모는 카드에 절대 넣지 말 것.
 *   - 카드 항목 = 이름·예약 번호·상품·인원·날짜·시각(고른 경우, 머리글)·QR(예약 번호)·회사 왓츠앱(+추정가 정산 안내).
 *     예약 번호 = 확인 메일에 찍히는 booking.bookingRef 그대로. 보통 결제는 CT-…, 장바구니·재처리 예약은
 *     결제 주문 번호와 같은 값이다(메일에도 이미 그 번호가 나간다). 객체 ID 에는 주문 번호의 해시만.
 *   - 배차는 수락한 렌터카 회사라 기사가 매번 다르다 → 기사 이름 없이 회사 연락처만.
 */

import crypto from 'crypto';
import { Buffer } from 'buffer';
import { COCOTRIP_WHATSAPP_URL } from '../src/lib/charterFirst.js';
import { bookingPickupTime } from './_shared/pickup-time.js';
import { customerServiceLabel } from './_shared/customer-labels.js';
import { isCustomEstimateProduct } from './_shared/pricing.js';
import { sheetsCredentials } from './_google-sheets.js';

function base64url(input) {
  return Buffer.from(input).toString('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signRS256JWT(header, payload, privateKey) {
  const data = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const sign  = crypto.createSign('RSA-SHA256');
  sign.update(data);
  const sig = sign.sign(privateKey, 'base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${data}.${sig}`;
}

// 2026-05-04: charter_custom_estimate (zone-fallback) 예약은 ±10% 정산 약관 안내 필수.
// Google Wallet 의 LocalizedString 형식을 사용해 ko/en/ja/zh 4개 언어를 함께 동봉.
// 단말기 locale 에 맞는 언어가 자동 노출되며, fallback 은 defaultValue(en).
const RECONCILIATION_TITLE = {
  defaultValue: { language: 'en', value: 'Estimate-Based Pricing — Reconciliation Notice (+/-10%)' },
  translatedValues: [
    { language: 'ko', value: '추정가 결제 — 정산 안내 (±10%)' },
    { language: 'ja', value: '見積もりベース料金 — 精算のご案内 (±10%)' },
    { language: 'zh', value: '预估价支付 — 结算说明 (±10%)' },
  ],
};

const RECONCILIATION_BODY = {
  defaultValue: {
    language: 'en',
    value:
      'Your booking was priced using a regional-average estimate (destination outside our pre-priced matrix). '
      + 'If actual distance / driving duration differs from the estimate by more than +/-10%, we will reconcile '
      + '(additional charge or partial refund) within 1 business day after the trip. An itemized statement will '
      + 'be sent before any adjustment.',
  },
  translatedValues: [
    {
      language: 'ko',
      value:
        '본 예약은 권역 평균 추정가로 결제되었습니다 (사전 가격표 미적용 권역). '
        + '실제 거리 / 운행 시간이 추정치 대비 ±10% 이상 차이날 경우, 운행 완료 후 1영업일 이내에 '
        + '추가 청구 또는 부분 환불로 정산해 드립니다. 정산 전 명세서를 먼저 보내드립니다.',
    },
    {
      language: 'ja',
      value:
        'このご予約は地域平均の見積もり料金で決済されています(事前価格表対象外エリア)。 '
        + '実際の距離/運行時間が見積もりより±10%以上異なる場合、運行完了後1営業日以内に '
        + '追加請求または一部返金で精算いたします。精算前に明細をお送りします。',
    },
    {
      language: 'zh',
      value:
        '本订单按区域平均预估价收费(超出预设价格表区域)。 '
        + '若实际距离/驾驶时长与预估相差超过±10%,我们将在行程结束后1个工作日内 '
        + '补差价或部分退款进行结算。结算前会先发送明细单。',
    },
  ],
};

function buildWalletPassPayload(issuerId, classId, booking) {
  // 객체 ID = 결제 주문 번호(= bookings 문서 ID)의 해시. 예약마다 다르고, 다시 처리해도 같은 패스.
  // 예약 번호(CT-날짜-3자리)는 하루 900개뿐이라 겹칠 수 있어 ID 로 못 쓴다. 해시라 링크에 주문 번호가 안 보인다.
  const objectId = `${issuerId}.cocotrip-${crypto.createHash('sha256').update(String(booking.transactionId)).digest('hex').slice(0, 32)}`;

  const baseTextModules = [
    { id: 'guest',   header: 'Guest',        body: booking.customerName  || '-' },
    { id: 'ref',     header: 'Booking Ref',  body: booking.bookingRef },
    { id: 'service', header: 'Service',       body: customerServiceLabel(booking, 'en') },
    { id: 'pax',     header: 'Party Size',   body: `${booking.paxCount || 1} person(s)` },
    { id: 'contact', header: 'CocoTripKR WhatsApp', body: '+82-10-8714-0611' },
  ];

  // 추정가 정산 안내 모듈 (charter_custom_estimate 표식 또는 상품 코드일 때 주입 — 2026-12-14 web-10-12: 예약 문서 꼴도)
  if (booking.requiresReconciliation || isCustomEstimateProduct(booking.productType || booking.product)) {
    baseTextModules.push({
      id: 'reconciliation',
      localizedHeader: RECONCILIATION_TITLE,
      localizedBody:   RECONCILIATION_BODY,
    });
  }

  // 머리글 = 날짜, 고른 시각이 있고 날짜가 YYYY-MM-DD 꼴일 때만 '날짜 HH:MM (KST)'. 글 칸을 더하는 것보다 링크(JWT)가 짧다.
  const pickupTime = bookingPickupTime(booking);
  const headerValue = pickupTime && /^\d{4}-\d{2}-\d{2}$/.test(booking.tourDate || '')
    ? `${booking.tourDate} ${pickupTime} (KST)`
    : (booking.tourDate || 'Tour Date TBD');

  const fullClassId = `${issuerId}.${classId}`;
  return {
    genericClasses: [{ id: fullClassId }],
    genericObjects: [{
      id:          objectId,
      classId:     fullClassId,
      genericType: 'GENERIC_TYPE_UNSPECIFIED',
      hexBackgroundColor: '#1a1a2e',

      // 이미지 = public/ 에 실제 있는 파일 (전: favicon.ico·og-image.jpg = 운영 404). 로고는 PNG 권장(Wallet FAQ).
      logo: {
        sourceUri: { uri: 'https://cocotripkr.com/icons/icon-512.png' },
        contentDescription: { defaultValue: { language: 'en-US', value: 'CocoTripKR Logo' } },
      },

      cardTitle: { defaultValue: { language: 'en-US', value: 'COCOTRIPKR' } },
      subheader:  { defaultValue: { language: 'en-US', value: 'Korea Private Tour' } },
      header:     { defaultValue: { language: 'en-US', value: headerValue } },

      barcode: {
        type:  'QR_CODE',
        value: booking.bookingRef,
        alternateText: booking.bookingRef,
      },

      heroImage: {
        sourceUri: { uri: 'https://cocotripkr.com/og-image.png' },
        contentDescription: { defaultValue: { language: 'en-US', value: 'Korea Private Tour' } },
      },

      textModulesData: baseTextModules,

      linksModuleData: {
        uris: [
          {
            uri:         'https://cocotripkr.com',
            description: 'CocoTripKR Website',
            id:          'website',
          },
          {
            uri:         COCOTRIP_WHATSAPP_URL,
            description: 'CocoTripKR WhatsApp',
            id:          'whatsapp',
          },
        ],
      },
      // ponytail: 전날 알림(upcomingNotification)은 validTimeInterval 이 있어야 울린다(GenericObject 문서).
      // tourDate 를 KST 시각으로 바꾸는 코드가 없어 뺐다 — 필요하면 validTimeInterval.start 와 같이 넣을 것.
    }],
  };
}

/**
 * Google Wallet 패스 저장 링크 생성
 * @param {object} booking - 예약 데이터
 * @returns {Promise<string|null>} "https://pay.google.com/gp/v/save/{jwt}" 또는 null
 */
export async function createWalletPass(booking) {
  const issuerId  = process.env.GOOGLE_WALLET_ISSUER_ID;
  const classId   = process.env.GOOGLE_WALLET_CLASS_ID;
  // 서비스 계정 = 예약 시트와 같은 한 짝(sheetsCredentials, api/_google-sheets.js). 키가 base64 JSON 이면
  // 이메일도 그 JSON 의 client_email — env 이메일과 달라도 시트·카드가 같은 계정으로 서명한다(2026-12-12).

  // 스위치(ISSUER/CLASS)가 꺼져 있으면 키를 읽지도 풀지도 않는다 — 운영 기본 상태.
  if (!issuerId || !classId) {
    console.log('[create-wallet-pass] ISSUER_ID/CLASS_ID 미설정 — 건너뜀 (승인 후 활성화)');
    return null;
  }

  if (!booking?.bookingRef || !booking.transactionId) {
    console.log('[create-wallet-pass] 예약 번호 없음 — 건너뜀');
    return null;
  }

  try {
    // sheetsCredentials 는 깨진 JSON 키에서 throw 한다 → try 안. catch 가 오류 글(키 글자 인용)을 안 찍는다.
    const { email, key: privateKey } = sheetsCredentials();
    if (!email || !privateKey) {
      console.log('[create-wallet-pass] 서비스 계정 미설정 — 건너뜀');
      return null;
    }

    const header  = { alg: 'RS256', typ: 'JWT' };
    const payload = {
      iss:     email,
      aud:     'google',
      typ:     'savetowallet',
      iat:     Math.floor(Date.now() / 1000),
      origins: ['https://cocotripkr.com'],
      payload: buildWalletPassPayload(issuerId, classId, booking),
    };

    const jwt = signRS256JWT(header, payload, privateKey);
    const url = `https://pay.google.com/gp/v/save/${jwt}`;

    console.log('[create-wallet-pass] Wallet 링크 생성 완료');
    return url;
  } catch (err) {
    // err.message 는 찍지 않는다 — JSON.parse 오류 글에 키 글자가 섞여 나올 수 있다.
    console.error('[create-wallet-pass] 서명 실패 — 서비스 계정 키 형식 확인:', err?.name || 'Error');
    return null;
  }
}

export default { createWalletPass };
