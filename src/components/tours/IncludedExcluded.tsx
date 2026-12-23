// IncludedExcluded — 투어 상세 페이지의 포함/불포함 섹션.
// 글로벌 default + 투어별 override 합쳐서 두 컬럼 표시.
//
// PR-L: i18n key 기반 props (`includedExtraKeys`/`excludedExtraKeys`) 추가.
//   - 신규 호출부는 key 배열 권장 — 단일 source (i18n locale JSON) 참조.
//   - 기존 `includedExtra`/`excludedExtra` (I18nString[]) backward-compat 유지.
//   - 두 props 같이 전달 시 key → object 순으로 합쳐 표시.
import { CheckCircle2, XCircle } from 'lucide-react';
import type { TourHighlight, I18nString } from '@/data/tours';
import { GLOBAL_INCLUDED, GLOBAL_EXCLUDED } from '@/data/tours';
import { useLanguage } from '@/hooks/useLanguage';
import type { Language } from '@/i18n';

function txt(field: I18nString, lang: Language): string {
  return field[lang] || field.en || field.ko;
}

/** 점(.) 구분 i18n key 를 locale 객체에서 안전하게 lookup. miss 시 key 그대로 반환. */
function lookupKey(t: Record<string, unknown>, key: string): string {
  const parts = key.split('.');
  let cur: unknown = t;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return key;
    }
  }
  return typeof cur === 'string' ? cur : key;
}

/** 같이 타는 투어 — '전용 스타리아 차량' 자리에 쓴다. */
const SHARED_VAN: I18nString = { ko: '스타리아 차량 (다른 손님과 함께)', en: 'Staria van, shared with other guests', ja: 'スターリア車両（ほかのお客様と乗り合い）', zh: 'Staria面包车（与其他客人同乘）' };

interface Props {
  language: Language;
  /** 다른 손님과 같이 타는 투어 — 전용 차량이라고 적지 않는다. */
  sharedVehicle?: boolean;
  /** 투어별 추가 포함 (I18nString — backward compat). */
  includedExtra?: TourHighlight[];
  /** 투어별 추가 불포함 (I18nString — backward compat). */
  excludedExtra?: TourHighlight[];
  /** 투어별 추가 포함 — i18n key 배열 (예: 'tourDetail.airportPickup'). PR-L 신규. */
  includedExtraKeys?: string[];
  /** 투어별 추가 불포함 — i18n key 배열. PR-L 신규. */
  excludedExtraKeys?: string[];
}

export function IncludedExcluded({
  language,
  sharedVehicle = false,
  includedExtra = [],
  excludedExtra = [],
  includedExtraKeys = [],
  excludedExtraKeys = [],
}: Props) {
  // useLanguage 의 t 는 현재 언어의 Translations 캐시. props.language 와 다를 수 있으나
  // 헤더 언어 토글이 즉시 t 갱신을 트리거하므로 실제로는 동기화됨. lookup 만 처리.
  const { t } = useLanguage();

  // i18n key → I18nString 변환은 비효율 — 그냥 현재 언어 string 으로 펼침.
  // I18nString 합치기는 기존대로 유지 → 렌더링 시 한 번에 string 화.
  const includedItems: Array<{ kind: 'i18n'; text: string } | { kind: 'object'; text: I18nString }> = [
    ...GLOBAL_INCLUDED.map((h) => ({ kind: 'object' as const, text: sharedVehicle && h.icon === 'Car' ? SHARED_VAN : h.text })),
    ...includedExtra.map((h) => ({ kind: 'object' as const, text: h.text })),
    ...includedExtraKeys.map((key) => ({
      kind: 'i18n' as const,
      text: lookupKey(t as unknown as Record<string, unknown>, key),
    })),
  ];

  const excludedItems: Array<{ kind: 'i18n'; text: string } | { kind: 'object'; text: I18nString }> = [
    ...GLOBAL_EXCLUDED.map((h) => ({ kind: 'object' as const, text: h.text })),
    ...excludedExtra.map((h) => ({ kind: 'object' as const, text: h.text })),
    ...excludedExtraKeys.map((key) => ({
      kind: 'i18n' as const,
      text: lookupKey(t as unknown as Record<string, unknown>, key),
    })),
  ];

  // 헤더 라벨도 locale JSON 에서 단일 참조 (file-local LABELS 폐기 — PR-L 단일 source).
  const includedTitle = lookupKey(t as unknown as Record<string, unknown>, 'tourDetail.includedTitle');
  const excludedTitle = lookupKey(t as unknown as Record<string, unknown>, 'tourDetail.excludedTitle');

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {/* Included */}
      <div className="tour-detail-include-card p-5">
        <div className="flex items-center gap-1.5 mb-2.5">
          <CheckCircle2 className="h-4 w-4 text-ec-success" />
          <p className="ec-eyebrow text-ec-success">
            {includedTitle}
          </p>
        </div>
        <ul className="space-y-1.5">
          {includedItems.map((item, i) => (
            <li key={i} className="flex items-start gap-2 text-sm leading-relaxed text-ec-ink-2">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ec-success" />
              <span>{item.kind === 'i18n' ? item.text : txt(item.text, language)}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Excluded */}
      <div className="tour-detail-include-card p-5">
        <div className="flex items-center gap-1.5 mb-2.5">
          <XCircle className="h-4 w-4 text-ec-ink-3" />
          <p className="ec-eyebrow">
            {excludedTitle}
          </p>
        </div>
        <ul className="space-y-1.5">
          {excludedItems.map((item, i) => (
            <li key={i} className="flex items-start gap-2 text-sm leading-relaxed text-ec-ink-2">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ec-ink-3" />
              <span>{item.kind === 'i18n' ? item.text : txt(item.text, language)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
