import { translations, type Language } from '@/i18n';
import { fillPrice } from '@/lib/aiPlannerPrice';

// 2026-05-04: productType 키 → 사용자 친화 라벨. 4-lang 사전은 i18n 중앙(`mypage.productLabels`)
// 으로 이전됨 (refactor C3, 2026-05-04). raw 키가 그대로 노출되던 wart 정리.
// 2026-12-13: MyBookingsTab 에서 옮김 — 포인트 내역(pointLogText)도 같은 이름을 쓴다.
export function prettyProductLabel(productType: string | undefined, lang: Language): string {
  if (!productType) return '-';
  const norm = String(productType).replace(/-/g, '_');
  const t = translations[lang].mypage;
  const enLabels = translations.en.mypage.productLabels as Record<string, string>;
  const labels = t.productLabels as Record<string, string>;
  // 🔴 2026-07-30: 라벨에 {price} 자리표시자가 들어 있다(`AI 플래너 ({price})`).
  //   그대로 쓰면 예약 목록에 문자 그대로 "AI 플래너 ({price})" 가 뜬다.
  //   가격 주입은 fillPrice 한 곳에서만 한다 — 여기서 문자열을 직접 만들지 않는다.
  if (labels[norm]) return fillPrice(labels[norm] || enLabels[norm] || productType, lang);
  // airport_<key> 같은 동적 키는 일반화
  if (norm.startsWith('airport_')) {
    const dest = norm.slice(8).replace(/_/g, ' ');
    return `${t.airportPrefix}${dest}`;
  }
  if (norm.startsWith('combo_')) {
    return t.comboPackage;
  }
  return productType;
}
