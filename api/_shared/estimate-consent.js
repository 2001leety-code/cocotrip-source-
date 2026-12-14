/**
 * 추정가(charter_custom_estimate) 결제 전 동의 — **정책 정본** (2026-07-30).
 *
 * 왜 서버가 판정하는가: 동의는 "화면에 체크박스가 있었다" 가 아니라 "이 주문에 대해 어떤
 * 문구에 동의했다" 는 기록이어야 한다. 그래서
 *   - 동의 여부·정책 버전은 서버가 검증하고(fail-closed),
 *   - 시각은 **서버 시계**로 찍는다(클라이언트 시간은 신뢰하지 않는다).
 *
 * 프론트 미러 = `src/lib/estimateConsent.ts`.
 * `tests/unit/estimate-consent-parity.test.ts` 가 두 파일의 상수 동기를 강제한다.
 */

/** 정산 허용 오차(%). */
export const ESTIMATE_RECONCILE_TOLERANCE_PCT = 10;

/** 현재 유효한 동의 문구 버전. 프론트가 이 값과 다른 버전을 보내면 거부한다. */
// 2026-12-14: 동의 글 4개 언어 통일(둘 다 10% 이내면 그대로 · 10% 넘게 차이 나면 운행 뒤 1영업일 안 정산) → 옛 글 동의는 다시 받는다.
export const ESTIMATE_POLICY_VERSION = '2026-12-14.reconcile-over-10pct';

/**
 * 주문 근거로 저장할 동의 레코드를 만든다.
 *
 * @param {unknown} raw 클라이언트가 보낸 `estimateConsent` (형태 불신)
 * @param {Date} [now] 서버 시각 (테스트 주입용)
 * @param {string} [lang] 손님 화면 언어(ko·en·ja·zh) — 거절 글을 이 말로 돌려준다(옛 화면은 이 글을 그대로 띄운다). 없거나 모르면 en.
 * @returns {{ ok: true, record: { agreed: true, policyVersion: string, tolerancePct: number, agreedAtServer: string } }
 *          | { ok: false, code: string, error: string }}
 */
export function buildEstimateConsentRecord(raw, now = new Date(), lang = 'en') {
  const msg = Object.prototype.hasOwnProperty.call(ESTIMATE_CONSENT_ERRORS, lang) ? ESTIMATE_CONSENT_ERRORS[lang] : ESTIMATE_CONSENT_ERRORS.en;
  const c = raw && typeof raw === 'object' ? raw : null;
  if (!c || c.agreed !== true) {
    return {
      ok: false,
      code: 'ESTIMATE_CONSENT_REQUIRED',
      error: msg.ESTIMATE_CONSENT_REQUIRED,
    };
  }
  if (c.policyVersion !== ESTIMATE_POLICY_VERSION) {
    return {
      ok: false,
      code: 'ESTIMATE_CONSENT_STALE',
      error: msg.ESTIMATE_CONSENT_STALE,
    };
  }
  return {
    ok: true,
    record: {
      agreed: true,
      policyVersion: ESTIMATE_POLICY_VERSION,
      tolerancePct: ESTIMATE_RECONCILE_TOLERANCE_PCT,
      // 클라이언트가 보낸 시각은 쓰지 않는다 — 위조·시계 오차 모두 무의미해진다.
      agreedAtServer: now.toISOString(),
    },
  };
}

/**
 * 거절 글 4개 언어 (2026-12-14). 돈은 아직 안 움직였다(주문을 만들기 전에 거절) — 그 말을 같이 한다.
 * STALE = 손님 화면이 옛 판 → 페이지를 새로 불러야 새 글·새 판을 받는다(같은 화면에서 다시 보내면 또 거절).
 * (이 표는 파일 맨 아래 — 위쪽 정책 상수 아래 자리는 결제 뒤 안내 표가 쓴다.)
 */
const ESTIMATE_CONSENT_ERRORS = {
  ko: {
    ESTIMATE_CONSENT_REQUIRED: '추정 요금 정산 조건에 동의해야 결제할 수 있습니다. 결제는 되지 않았습니다.',
    ESTIMATE_CONSENT_STALE: '정산 안내 글이 바뀌었습니다. 결제는 되지 않았습니다. 페이지를 새로 불러 새 안내를 읽고 다시 동의해 주세요.',
  },
  en: {
    ESTIMATE_CONSENT_REQUIRED: 'Please agree to the estimate settlement terms before paying. You have not been charged.',
    ESTIMATE_CONSENT_STALE: 'The settlement terms have been updated. You have not been charged. Please reload the page, read the new terms and agree again.',
  },
  ja: {
    ESTIMATE_CONSENT_REQUIRED: '概算料金の精算条件に同意いただくと決済できます。決済はされていません。',
    ESTIMATE_CONSENT_STALE: '精算のご案内が更新されました。決済はされていません。ページを再読み込みし、新しいご案内をお読みのうえ、もう一度同意してください。',
  },
  zh: {
    ESTIMATE_CONSENT_REQUIRED: '请先同意预估价格结算条款后再付款。您尚未被扣款。',
    ESTIMATE_CONSENT_STALE: '结算说明已更新，您尚未被扣款。请重新加载页面，阅读新的说明后再次同意。',
  },
};
