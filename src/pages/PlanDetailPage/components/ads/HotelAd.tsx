// Hotel booking affiliate banner.
// P-Quality (2026-04-24): i18n applied. Was hardcoded English now uses
// adHotelTitle / adHotelSub / adAffiliateNote keys with English fallback.
import { MapPin } from 'lucide-react';
import { buildAccommodationLinks } from '@/config/affiliateLinks';
import { AffiliateCard } from '@/components/AffiliateCard';
import { trackAffiliateClick } from '@/lib/affiliateTracking';
import { useLanguage } from '@/hooks/useLanguage';

interface HotelAdProps {
  region: string;
}

export function HotelAd({ region }: HotelAdProps) {
  const { t, language } = useLanguage();
  const p = (t.planner as unknown as Record<string, string | undefined>) || {};
  const links = buildAccommodationLinks(region + ' Hotel', region);
  if (!links.length) return null;

  return (
    <AffiliateCard payload={{ product: 'hotel', placement: 'plan_pretrip', language, city: region.toLowerCase() }}
      className="mb-6 rounded-2xl overflow-hidden border border-blue-500/20 plan-part" style={{ background: 'var(--plan-part-card, linear-gradient(135deg, rgba(59,130,246,0.08), rgba(6,182,212,0.05)))' }}>
      <div className="px-5 py-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-blue-500/20 border border-blue-500/30">
          <MapPin className="w-5 h-5 text-blue-400" />
        </div>
        <div className="flex-1">
          <p className="font-bold text-white text-base leading-tight">{p.adHotelTitle || 'Find Your Perfect Hotel'}</p>
          <p className="text-[14px] text-white/50 mt-0.5">{(p.adHotelSub || 'Best rates for {region} hotels').replace('{region}', region)}</p>
        </div>
      </div>
      <div className="px-5 pb-4">
        {links.map((lk: { provider: string; url: string; label: string; color?: string }) => (
          <a key={lk.provider} href={lk.url} target="_blank" rel="noopener noreferrer sponsored" onClick={() => trackAffiliateClick({ product: 'hotel', placement: 'plan_pretrip', language, city: region.toLowerCase() })}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold text-white transition-all hover:opacity-90 hover:scale-[1.02] min-h-[44px] plan-part-aff"
            style={{ background: `var(--plan-part-aff, ${lk.color || '#0073E6'})`, boxShadow: 'var(--plan-part-aff-shadow, 0 4px 16px rgba(0,115,230,0.25))' }}>
            {lk.label} {'\u2192'}
          </a>
        ))}
      </div>
      <p className="text-[12px] text-white/55 text-center pb-3 px-5">{p.adAffiliateNote || 'Affiliate link \u2014 helps support CocoTrip.'}</p>
    </AffiliateCard>
  );
}
