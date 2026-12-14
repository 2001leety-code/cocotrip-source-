/**
 * 추정가(charter_custom_estimate) 결제 전 정산조건 고지 + 필수 동의 (2026-07-30).
 *
 * 🔴 고친 문제: `/charter` 공개 본문 4개 언어가 "결제 후 추가 청구는 하지 않습니다" 라고
 *   단정했는데, 추정가 결제는 실제 거리·시간이 ±10% 넘게 다르면 추가 청구 또는 부분 환불을
 *   한다. 고지는 **결제 후** 메일·바우처·월렛패스에만 있었다. 번역 키
 *   (`estimatePayDisclaimer` · `estimatePayAgreeLabel`)는 이미 4개 언어로 있었는데
 *   **화면 호출처가 0건**이었다 — 번역만 만들어 두고 배선하지 않은 것이다.
 *
 * 계약
 *   - 이 상자는 추정가 결제 경로에서만 렌더한다(확정가 상품에는 붙이지 않는다 — 그쪽은
 *     실제로 추가 청구가 없고, 없는 조건에 동의를 받으면 그것도 거짓 고지다).
 *   - 체크 전에는 결제 버튼이 비활성이고, 주문 생성 요청도 만들지 않는다
 *     (`PayPalBookingButton` 의 `disabled`). 서버도 같은 조건을 fail-closed 로 다시 본다.
 */
import { useEffect, useRef } from 'react';
import { getWizardI18n } from './wizard-i18n';

interface Props {
  language: 'ko' | 'en' | 'ja' | 'zh';
  agreed: boolean;
  onChange: (agreed: boolean) => void;
  /** 2026-12-14: 결제 중 서버가 동의 판을 올렸을 때 서버가 준 지금 글(번들 글은 옛 글이다). */
  text?: string;
  /** 그때 같이 띄우는 안내("글이 바뀌었습니다 · 결제 안 됨 · 다시 동의"). */
  notice?: string;
}

export function EstimateConsentBox({ language, agreed, onChange, text, notice }: Props) {
  const i18n = getWizardI18n(language);
  const boxRef = useRef<HTMLDivElement>(null);
  // 안내가 새로 생기면 상자를 화면 안으로(작은 화면에서 결제 버튼까지 내려온 손님이 위쪽 안내를 못 보고 "버튼이 잠겼다" 로 끝나지 않게).
  //   behavior 는 안 적는다 — 'smooth' 를 직접 적으면 "움직임 줄이기" 전체 규칙(src/index.css)이 안 듣는다(src/lib/motion.ts).
  useEffect(() => {
    if (notice) boxRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [notice]);
  return (
    <div
      ref={boxRef}
      data-testid="estimate-consent-box"
      className="scroll-mt-20 rounded-xl border border-amber-500/35 bg-amber-500/[0.07] p-3 space-y-2.5 charter-funnel-legal-box"
    >
      {notice && (
        <p role="alert" data-testid="estimate-consent-notice" className="text-[11px] font-semibold leading-relaxed text-amber-300 sm:text-xs charter-funnel-legal-notice">
          {notice}
        </p>
      )}
      <p className="text-[11px] leading-relaxed text-amber-100/90 sm:text-xs charter-funnel-legal-disclaimer">
        {text ?? i18n.estimatePayDisclaimer}
      </p>
      <label className="flex cursor-pointer items-start gap-2.5 charter-funnel-legal-label">
        <input
          type="checkbox"
          data-testid="estimate-consent-checkbox"
          checked={agreed}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#B668FC] charter-funnel-legal-checkbox"
        />
        <span className="text-[11px] font-semibold leading-relaxed text-white/85 sm:text-xs charter-funnel-legal-label-text">
          {i18n.estimatePayAgreeLabel}
        </span>
      </label>
    </div>
  );
}
