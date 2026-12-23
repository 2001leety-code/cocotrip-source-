// MultiDayReceipt — 멀티데이(1박+) 차터 견적 영수증 (2026-06-02). TransferReceipt 패턴 복제.
// 거리 운행 + 일일 운영비×일수 + 숙박 기사비×박수 = 소계, 3일 이상 10% 할인 → 총액 (= 백엔드 결제 SSOT).
// 가격은 src/lib/multidayQuote (백엔드 charter-multiday-price 와 1:1). 표시가 == 결제가 (P311).
// 🔴 2026-07-18: 옵션(가이드·픽켓·카시트)·야간할증이 청구에 가산되도록 바뀜(charter-extras) —
//   영수증에도 동일 행 표시(charterExtrasKrw 미러). 이전 "현장/별도" 주석 정책은 폐기.
import { lookupMatrixKm, calcMultiDayQuote } from '@/lib/multidayQuote';
import { discountV2Enabled } from '@/lib/discountFlags';
import { charterExtrasKrw, charterAddonLabel } from '@/lib/charterExtras';
import type { WizardState } from '@/components/charter/types';

type Lang = 'ko' | 'en' | 'ja' | 'zh';

const KRW = (n: number) => `₩${Math.round(n).toLocaleString('ko-KR')}`;

const L: Record<string, Record<Lang, string>> = {
  title:     { ko: '멀티데이 견적 영수증', en: 'Multi-day Charter Receipt', ja: '複数日チャーター見積', zh: '多日包车报价单' },
  distance:  { ko: '거리 운행', en: 'Distance', ja: '距離運行', zh: '行驶距离' },
  daily:     { ko: '일일 운영비', en: 'Daily service', ja: '日次運営費', zh: '每日服务费' },
  overnight: { ko: '숙박 기사비', en: 'Overnight driver', ja: '宿泊運転手費', zh: '司机住宿费' },
  subtotal:  { ko: '소계', en: 'Subtotal', ja: '小計', zh: '小计' },
  discount:  { ko: '할인', en: 'Discount', ja: '割引', zh: '折扣' },
  discountNote: { ko: '3일 이상', en: '3+ days', ja: '3日以上', zh: '3天以上' },
  total:     { ko: '총액', en: 'Total', ja: '合計', zh: '总额' },
  dispatch:  {
    ko: '출발 3일 전 전담 기사 배차.',
    en: 'Dedicated driver assigned 3 days before departure.',
    ja: '出発3日前に専任ドライバーをご案内。',
    zh: '出发前3天安排专属司机。',
  },
  excluded:  {
    ko: '식사·입장료·고객 숙박은 별도.',
    en: 'Meals/admission/your lodging excluded.',
    ja: '食事・入場料・お客様の宿泊は別途。',
    zh: '餐食·门票·客人住宿另计。',
  },
};

function Row({ label, value, accent }: { label: string; value: string; accent?: 'good' | 'muted' | 'bold' }) {
  const valCls = accent === 'good' ? 'text-emerald-300' : accent === 'bold' ? 'text-white text-lg font-bold' : accent === 'muted' ? 'text-white/55' : 'text-white/85';
  return (
    <div className="charter-funnel-receipt-row flex items-center justify-between py-1.5">
      <span className={accent === 'bold' ? 'charter-funnel-receipt-row-label text-base text-white/70' : 'charter-funnel-receipt-row-label text-sm text-white/65'}>{label}</span>
      <span className={`charter-funnel-receipt-row-value text-sm ${valCls}`}>{value}</span>
    </div>
  );
}

export function MultiDayReceipt({ originKey, destKey, vehicle, durationDays, routeKm, options, sameDayNotice, language = 'en' }: {
  originKey?: string | null;
  destKey?: string | null;
  vehicle: string;
  durationDays: number;
  // FEATURE_CHARTER_WAYPOINTS: 경유지 경로 km. 있으면 matrix 직선 대신 이 km 으로 산정(백 결제와 동일).
  routeKm?: number | null;
  // 🔴 2026-07-18: 옵션·야간할증 — 청구(charter-extras) 가산분을 영수증에도 표시 (표시가==청구가).
  options?: WizardState['options'];
  sameDayNotice?: string;
  language?: Lang;
}) {
  const km = typeof routeKm === 'number' && routeKm > 0
    ? routeKm
    : (originKey && destKey ? lookupMatrixKm(originKey, destKey) : null);
  const q = km != null ? calcMultiDayQuote({ vehicle, km, durationDays }, { discountV2: discountV2Enabled() }) : null;
  if (!q) return null;
  const lbl = (k: string): string => L[k]?.[language] ?? L[k]?.en ?? k;
  const extras = charterExtrasKrw(q.total, vehicle, options, q.days);
  const grandTotal = q.total + extras.totalKRW;
  return (
    <div className="charter-funnel-receipt rounded-2xl border border-white/10 bg-white/[0.03] p-6 space-y-1">
      <p className="charter-funnel-receipt-heading text-base font-bold text-white/85 mb-4">{lbl('title')}</p>
      <Row label={`${lbl('distance')} (${km}km)`} value={KRW(q.distancePart)} />
      <Row label={`${lbl('daily')} × ${q.days}`} value={KRW(q.dailyFee * q.days)} accent="muted" />
      {q.nights > 0 && <Row label={`${lbl('overnight')} × ${q.nights}`} value={KRW(q.overnightFee * q.nights)} accent="muted" />}
      <div className="border-t border-white/10 my-2" />
      {q.discount > 0 && (
        <>
          <Row label={lbl('subtotal')} value={KRW(q.base)} accent="muted" />
          <Row label={`${lbl('discount')} ${q.discountPct}% (${lbl('discountNote')})`} value={`−${KRW(q.discount)}`} accent="good" />
        </>
      )}
      {extras.addons.map((a) => (
        <Row key={a.key} label={`+ ${charterAddonLabel(a.key, language)}${a.key === 'licensed_guide' && q.days > 1 ? ` × ${q.days}` : ''}`} value={KRW(a.amountKRW)} accent="muted" />
      ))}
      {extras.surchargeKRW > 0 && (
        <Row label={`+ ${charterAddonLabel('night', language)} ${extras.surchargePercent}%`} value={KRW(extras.surchargeKRW)} accent="muted" />
      )}
      {extras.totalKRW > 0 && <div className="border-t border-white/10 my-2" />}
      <Row label={lbl('total')} value={KRW(grandTotal)} accent="bold" />
      <p className="charter-funnel-note charter-funnel-note-neutral mt-3 text-xs text-white/45">ℹ️ {sameDayNotice ? `${sameDayNotice} ${lbl('excluded')}` : `${lbl('dispatch')} ${lbl('excluded')}`}</p>
    </div>
  );
}
