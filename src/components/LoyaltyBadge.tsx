/**
 * LoyaltyBadge — 등급 배지 + Trip Coins 표시
 * Header에 삽입하여 유저 리텐션 강화
 */
import { Coins, Gift, ChevronRight } from 'lucide-react';
import { useLoyalty, type TierType } from '@/hooks/useLoyalty';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { customerThemeClass } from '@/lib/customerNight';
import { formatCouponLabel, formatCouponValue } from '@/lib/couponPresentation';
import { useState } from 'react';

const TIER_CONFIG: Record<TierType, { icon: string; color: string; bg: string; glow: string }> = {
  Bronze:   { icon: '🥉', color: '#CD7F32', bg: 'from-[#CD7F32]/10 to-[#CD7F32]/5',  glow: 'shadow-[0_0_8px_rgba(205,127,50,0.2)]' },
  Silver:   { icon: '🥈', color: '#C0C0C0', bg: 'from-[#C0C0C0]/10 to-[#C0C0C0]/5',  glow: 'shadow-[0_0_8px_rgba(192,192,192,0.2)]' },
  Gold:     { icon: '🥇', color: '#FFD700', bg: 'from-[#FFD700]/10 to-[#FFD700]/5',  glow: 'shadow-[0_0_10px_rgba(255,215,0,0.25)]' },
  Platinum: { icon: '💎', color: '#E5E4E2', bg: 'from-[#E5E4E2]/15 to-[#C0C0C0]/10', glow: 'shadow-[0_0_12px_rgba(229,228,226,0.3)]' },
};

export function LoyaltyBadge() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const { loyalty, activeCoupons, coinsToUSD, loading } = useLoyalty();
  const [expanded, setExpanded] = useState(false);

  if (!user || loading || !loyalty) return null;

  const config = TIER_CONFIG[loyalty.tier];

  // Cream pages: role tokens only, because this file comes with the header and can bring no sheet along. The
  // button takes the header's colours (white on a head photo); the card names the scope again and is always light.
  if (customerThemeClass(window.location.pathname) === 'ec-cream') {
    const row = 'flex items-center justify-between gap-3 border-b border-ec-line p-4';
    const label = 'text-xs text-ec-ink-3';
    return (
      <div className="relative">
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className="flex min-h-[44px] items-center gap-2 rounded-ec-sm border border-ec-line-2 px-3 text-ec-ink"
        >
          <span className="text-sm">{config.icon}</span>
          <span className="text-xs font-bold">{loyalty.tier}</span>
          <span className="flex items-center gap-1 text-xs font-bold">
            <Coins size={12} aria-hidden />
            {loyalty.tripCoins.toLocaleString()}
          </span>
          <ChevronRight size={12} aria-hidden className={expanded ? 'rotate-90' : ''} />
        </button>

        {expanded && (
          <div className="ec-cream ec-root absolute right-0 top-full z-50 mt-2 w-72 overflow-hidden rounded-ec-sm border border-ec-line-2 text-ec-ink shadow-ec-overlay">
            <div className="bg-ec-raised">
              <div className={row}>
                <div>
                  <p className={label}>Membership Tier</p>
                  <p className="mt-0.5 text-lg font-bold">{config.icon} {loyalty.tier}</p>
                </div>
                <div className="text-right">
                  <p className={label}>Earn Rate</p>
                  <p className="font-bold">{(loyalty.earnRate * 100).toFixed(1)}%</p>
                </div>
              </div>
              <div className={row}>
                <span className="flex items-center gap-2 text-sm"><Coins size={16} aria-hidden />Trip Coins</span>
                <div className="text-right">
                  <p className="text-lg font-bold">{loyalty.tripCoins.toLocaleString()}</p>
                  <p className={label}>≈ ${coinsToUSD(loyalty.tripCoins)}</p>
                </div>
              </div>
              {activeCoupons.length > 0 && (
                <div className="border-b border-ec-line p-4">
                  <p className={`flex items-center gap-2 ${label}`}><Gift size={14} aria-hidden />Available Coupons ({activeCoupons.length})</p>
                  {activeCoupons.slice(0, 3).map(c => (
                    <div key={c.id} className="mt-2 flex items-center justify-between gap-3 rounded-ec-xs border border-ec-line bg-ec-page px-3 py-2 text-xs">
                      <span>{formatCouponLabel(c, language)}</span>
                      <span className="shrink-0 font-bold">{formatCouponValue(c, language)}{c.type === 'percent' ? ' OFF' : ''}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 p-4 text-center">
                <div>
                  <p className={label}>Total Spent</p>
                  <p className="text-sm font-bold">${loyalty.totalSpentUSD.toFixed(0)}</p>
                </div>
                <div>
                  <p className={label}>Bookings</p>
                  <p className="text-sm font-bold">{loyalty.bookingCount}</p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      {/* 미니 배지 (항상 표시) */}
      <button
        onClick={() => setExpanded(!expanded)}
        className={`flex items-center gap-2 px-3 py-1.5 rounded-full bg-gradient-to-r ${config.bg} border border-white/10 ${config.glow} hover:border-white/20 transition-all`}
      >
        <span className="text-sm">{config.icon}</span>
        <span className="text-xs font-semibold" style={{ color: config.color }}>
          {loyalty.tier}
        </span>
        <span className="text-white/55 text-[9px]">|</span>
        <div className="flex items-center gap-1">
          <Coins size={12} className="text-[#C4956A]" />
          <span className="text-xs text-[#C4956A] font-medium">
            {loyalty.tripCoins.toLocaleString()}
          </span>
        </div>
        <ChevronRight
          size={12}
          className={`text-white/55 transition-transform ${expanded ? 'rotate-90' : ''}`}
        />
      </button>

      {/* 확장 카드 */}
      {expanded && (
        <div className="absolute right-0 top-full mt-2 w-72 bg-[#0c1220] border border-white/10 rounded-xl shadow-2xl z-50 overflow-hidden">
          {/* 등급 헤더 */}
          <div className={`p-4 bg-gradient-to-r ${config.bg} border-b border-white/5`}>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-white/55 uppercase tracking-wider">Membership Tier</p>
                <p className="text-lg font-bold mt-0.5" style={{ color: config.color }}>
                  {config.icon} {loyalty.tier}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-white/55">Earn Rate</p>
                <p className="text-[#C4956A] font-semibold">
                  {(loyalty.earnRate * 100).toFixed(1)}%
                </p>
              </div>
            </div>
          </div>

          {/* Trip Coins */}
          <div className="p-4 border-b border-white/5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Coins size={16} className="text-[#C4956A]" />
                <span className="text-white/60 text-sm">Trip Coins</span>
              </div>
              <div className="text-right">
                <p className="text-[#C4956A] font-bold text-lg">
                  {loyalty.tripCoins.toLocaleString()}
                </p>
                <p className="text-white/55 text-[10px]">
                  ≈ ${coinsToUSD(loyalty.tripCoins)}
                </p>
              </div>
            </div>
          </div>

          {/* 쿠폰 */}
          {activeCoupons.length > 0 && (
            <div className="p-4 border-b border-white/5">
              <div className="flex items-center gap-2 mb-2">
                <Gift size={14} className="text-[#7C5CFC]" />
                <span className="text-white/60 text-xs">
                  Available Coupons ({activeCoupons.length})
                </span>
              </div>
              <div className="space-y-1.5">
                {activeCoupons.slice(0, 3).map(c => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#7C5CFC]/5 border border-[#7C5CFC]/10"
                  >
                    <span className="text-xs text-white/70">{formatCouponLabel(c, language)}</span>
                    <span className="text-xs font-semibold text-[#7C5CFC]">
                      {formatCouponValue(c, language)}{c.type === 'percent' ? ' OFF' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 통계 */}
          <div className="p-4 grid grid-cols-2 gap-3">
            <div className="text-center">
              <p className="text-white/55 text-[10px] uppercase">Total Spent</p>
              <p className="text-white/80 font-semibold text-sm">
                ${loyalty.totalSpentUSD.toFixed(0)}
              </p>
            </div>
            <div className="text-center">
              <p className="text-white/55 text-[10px] uppercase">Bookings</p>
              <p className="text-white/80 font-semibold text-sm">{loyalty.bookingCount}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
