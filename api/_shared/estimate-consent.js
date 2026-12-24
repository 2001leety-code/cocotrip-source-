/**
 * 추정가(charter_custom_estimate) 결제 전 동의 — **정책 정본** (2026-07-30).
 *
 * 왜 서버가 판정하는가: 동의는 "화면에 체크박스가 있었다" 가 아니라 "이 주문에 대해 어떤
 * 문구에 동의했다" 는 기록이어야 한다. 그래서
 *   - 동의 여부·정책 버전은 서버가 검증하고(fail-closed),
 *   - 시각은 **서버 시계**로 찍는다(클라이언트 시간은 신뢰하지 않는다).
 *
 * 프론트 미러 = `src/lib/estimateConsent.ts`.
 * `tests/unit/estimate-consent-gate.component.test.tsx` 가 두 파일의 상수 동기를 강제한다.
 */

/** 정산 허용 오차(%). */
export const ESTIMATE_RECONCILE_TOLERANCE_PCT = 10;

/** 현재 유효한 동의 문구 버전. 프론트가 이 값과 다른 버전을 보내면 거부한다. */
// 2026-12-14: 동의 글 4개 언어 통일(둘 다 10% 이내면 그대로 · 10% 넘게 차이 나면 운행 뒤 1영업일 안 정산) → 옛 글 동의는 다시 받는다.
// 2026-12-24: 하루 투어 최저 요금은 정액이라는 문장을 더함.
export const ESTIMATE_POLICY_VERSION = '2026-12-24.day-minimum-flat';

const PCT = ESTIMATE_RECONCILE_TOLERANCE_PCT;

/** 하루 투어 최저 요금(dayTourFloorKrw)은 하루 정액 (운영자 2026-12-24): 짧아도 환불 없음, 길면 지금 규칙. 따옴표 안 = 영수증 줄 이름(locales dayMinimumRowLabel)의 앞부분. */
const DAY_MINIMUM_FLAT = {
  ko: ` 견적에 "하루 투어 최저 요금"으로 나온 투어는 하루 정액입니다. 예상보다 짧게 운행해도 차액을 돌려드리지 않고, ${PCT}% 넘게 길어지면 위와 같이 정산합니다.`,
  en: ` A tour shown as "Day tour minimum" in your quote is a flat day price: a shorter drive gives no money back, and a drive more than ${PCT}% longer is settled as above.`,
  ja: `お見積りに「日帰りツアー最低料金」と表示されたツアーは1日定額です。予定より短い運行でも差額の返金はなく、${PCT}%を超えて長くなった場合は上記のとおり精算します。`,
  zh: `报价中显示为“一日游最低费用”的行程为一日定额：实际行驶比预估短也不退差价，比预估长出超过${PCT}%时按上述方式结算。`,
};

/**
 * 결제 뒤 정산 안내(추정가 예약) 4개 언어 — 확인 메일·PDF 바우처·구글 지갑이 같이 쓴다(2026-12-14 운영자 문구 B).
 * 꾸밈 없는 글(쓰는 자리에서 escape). 규칙(운영자 2026-12-14): 거리·운행 시간이 둘 다 정책 값 이내면 그대로,
 * 어느 하나라도 정책 값을 넘으면(딱 같으면 정산 없음) 운행 뒤 1영업일 안에 정산, 내역서 먼저.
 * 결제 전 동의 글(locales estimatePayDisclaimer + 맨 아래 ESTIMATE_CONSENT_TEXT)과 규칙 문장이 같다(시험이 잠금).
 * 규칙을 바꾸면 ESTIMATE_POLICY_VERSION · locale 4개 · ESTIMATE_CONSENT_TEXT · 이 표를 같이 고친다.
 */
export const RECONCILIATION_NOTICE = {
  en: {
    title: `Estimate-Based Pricing — Reconciliation Notice (±${PCT}%)`,
    body: 'Your destination is outside our fixed price list, so this booking was priced using a regional-average estimate. '
      + `If the actual distance and driving time are both within ${PCT}% of the estimate, your price stays as paid. `
      + `If either differs by more than ${PCT}%, we'll settle the difference — a partial refund or an additional charge — `
      + 'within 1 business day after the trip, and send you an itemized statement first.' + DAY_MINIMUM_FLAT.en,
  },
  ko: {
    title: `추정 요금 정산 안내 (±${PCT}%)`,
    body: '이 예약은 목적지가 정해진 요금표 밖이라 지역 평균 추정 요금으로 결제되었습니다. '
      + `실제 거리와 운행 시간이 모두 추정의 ${PCT}% 이내면 결제하신 금액 그대로입니다. `
      + `어느 하나라도 ${PCT}% 넘게 차이 나면 운행이 끝난 뒤 1영업일 안에 일부 환불 또는 추가 청구로 정산하며, `
      + '정산 전에 내역서를 먼저 보내 드립니다.' + DAY_MINIMUM_FLAT.ko,
  },
  ja: {
    title: `概算料金の精算のご案内(±${PCT}%)`,
    body: 'このご予約は、目的地が料金表の対象外のため、地域平均の概算料金でお支払いいただいています。'
      + `実際の距離と運行時間がどちらも概算の${PCT}%以内であれば、お支払い金額のままです。`
      + `どちらか一方でも${PCT}%を超えて異なる場合は、運行終了後1営業日以内に一部返金または追加請求で精算し、`
      + '精算の前に明細をお送りします。' + DAY_MINIMUM_FLAT.ja,
  },
  zh: {
    title: `预估价格结算说明（±${PCT}%）`,
    body: '由于目的地不在我们的固定价目表内，本预订按地区平均预估价格付款。'
      + `若实际距离和行驶时间均在预估的${PCT}%以内，则按已付金额不变。`
      + `若其中任何一项相差超过${PCT}%，我们将在行程结束后1个工作日内以部分退款或补收差价的方式结算，`
      + '并在结算前先发送明细给您。' + DAY_MINIMUM_FLAT.zh,
  },
};

/**
 * 주문 근거로 저장할 동의 레코드를 만든다.
 *
 * @param {unknown} raw 클라이언트가 보낸 `estimateConsent` (형태 불신)
 * @param {Date} [now] 서버 시각 (테스트 주입용)
 * @param {string} [lang] 손님 화면 언어(ko·en·ja·zh) — 거절 글을 이 말로 돌려준다(옛 화면은 이 글을 그대로 띄운다). 없거나 모르면 en.
 * @returns {{ ok: true, record: { agreed: true, policyVersion: string, tolerancePct: number, agreedAtServer: string } }
 *          | { ok: false, code: string, error: string, consent?: { policyVersion: string, text: string, notice: string } }}
 */
export function buildEstimateConsentRecord(raw, now = new Date(), lang = 'en') {
  const L = typeof lang === 'string' && Object.prototype.hasOwnProperty.call(ESTIMATE_CONSENT_ERRORS, lang) ? lang : 'en';
  const msg = ESTIMATE_CONSENT_ERRORS[L];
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
      // 새 화면(2026-12-14~)은 이 지금 판·글로 그 자리에서 다시 동의받는다(새로 고침·다시 입력 없음). 옛 화면은 error 만 띄운다.
      consent: { policyVersion: ESTIMATE_POLICY_VERSION, text: ESTIMATE_CONSENT_TEXT[L], notice: msg.STALE_NOTICE },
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
 * STALE error = 이 판 전의 옛 화면용(그 화면은 이 글만 띄운다) → 브라우저 새로 고침으로 새 글·새 판을 받는다.
 * STALE_NOTICE = 새 화면용 — 아래 ESTIMATE_CONSENT_TEXT 를 그 자리에 띄우고 다시 동의받을 때 같이 보인다.
 * (이 표는 파일 맨 아래 — 위쪽 정책 상수 아래 자리는 결제 뒤 안내 표가 쓴다.)
 */
const ESTIMATE_CONSENT_ERRORS = {
  ko: {
    ESTIMATE_CONSENT_REQUIRED: '추정 요금 정산 조건에 동의해야 결제할 수 있습니다. 결제는 되지 않았습니다.',
    ESTIMATE_CONSENT_STALE: '정산 안내 글이 바뀌었습니다. 결제는 되지 않았습니다. 브라우저에서 이 페이지를 새로 고침한 뒤 새 안내를 읽고 다시 동의해 주세요.',
    STALE_NOTICE: '정산 안내 글이 바뀌었습니다. 결제는 되지 않았습니다. 바뀐 안내를 읽고 다시 동의한 뒤 결제해 주세요.',
  },
  en: {
    ESTIMATE_CONSENT_REQUIRED: 'Please agree to the estimate settlement terms before paying. You have not been charged.',
    ESTIMATE_CONSENT_STALE: 'The settlement terms have been updated. You have not been charged. Please refresh this page in your browser, read the new terms and agree again.',
    STALE_NOTICE: 'The settlement terms have been updated. You have not been charged. Please read the updated terms and agree again before paying.',
  },
  ja: {
    ESTIMATE_CONSENT_REQUIRED: '概算料金の精算条件に同意いただくと決済できます。決済はされていません。',
    ESTIMATE_CONSENT_STALE: '精算のご案内が更新されました。決済はされていません。ブラウザでこのページを再読み込みし、新しいご案内をお読みのうえ、もう一度同意してください。',
    STALE_NOTICE: '精算のご案内が更新されました。決済はされていません。新しいご案内をお読みのうえ、もう一度同意してからお支払いください。',
  },
  zh: {
    ESTIMATE_CONSENT_REQUIRED: '请先同意预估价格结算条款后再付款。您尚未被扣款。',
    ESTIMATE_CONSENT_STALE: '结算说明已更新，您尚未被扣款。请在浏览器中刷新本页面，阅读新的说明后再次同意。',
    STALE_NOTICE: '结算说明已更新，您尚未被扣款。请阅读更新后的说明，再次同意后付款。',
  },
};

/**
 * 지금 판(ESTIMATE_POLICY_VERSION)의 결제 전 동의 글 — 화면 `charterWizard.estimatePayDisclaimer` 와 글자까지 같다
 * (시험이 잠근다). STALE 때 새 화면은 번들 글 대신 이 글을 띄운다 — 판이 다음에 또 오를 때 열려 있던 화면도
 * 새로 고침 없이 새 글을 보고 동의하게. 판을 올릴 때 = 판 번호 · locale 4개 · 이 표를 같이 바꾼다.
 */
export const ESTIMATE_CONSENT_TEXT = {
  ko: "추정 요금입니다. 실제 거리와 운행 시간이 모두 추정의 10% 이내면 결제하신 금액 그대로입니다. 어느 하나라도 10% 넘게 차이 나면 운행이 끝난 뒤 1영업일 안에 일부 환불 또는 추가 청구로 정산하며, 정산 전에 내역서를 먼저 보내 드립니다. 견적에 \"하루 투어 최저 요금\"으로 나온 투어는 하루 정액입니다. 예상보다 짧게 운행해도 차액을 돌려드리지 않고, 10% 넘게 길어지면 위와 같이 정산합니다.",
  en: "This is an estimate. If the actual distance and driving time are both within 10% of the estimate, your price stays as paid. If either differs by more than 10%, we'll settle the difference — a partial refund or an additional charge — within 1 business day after the trip, and send you an itemized statement first. A tour shown as \"Day tour minimum\" in your quote is a flat day price: a shorter drive gives no money back, and a drive more than 10% longer is settled as above.",
  ja: "概算料金です。実際の距離と運行時間がどちらも概算の10%以内であれば、お支払い金額のままです。どちらか一方でも10%を超えて異なる場合は、運行終了後1営業日以内に一部返金または追加請求で精算し、精算の前に明細をお送りします。お見積りに「日帰りツアー最低料金」と表示されたツアーは1日定額です。予定より短い運行でも差額の返金はなく、10%を超えて長くなった場合は上記のとおり精算します。",
  zh: "此为预估价格。若实际距离和行驶时间均在预估的10%以内，则按已付金额不变。若其中任何一项相差超过10%，我们将在行程结束后1个工作日内以部分退款或补收差价的方式结算，并在结算前先发送明细给您。报价中显示为“一日游最低费用”的行程为一日定额：实际行驶比预估短也不退差价，比预估长出超过10%时按上述方式结算。",
};
