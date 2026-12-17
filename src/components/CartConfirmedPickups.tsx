import { bookingRoute } from '@/lib/bookingTravelLabel';
import type { CartPickupRide } from '@/lib/confirmedPickup';
import { ConfirmedPickupRows } from './ConfirmedPickupRows';

interface Props {
  rides?: CartPickupRide[] | null;
  lang: string;
}

/** 장바구니 결제 성공 화면 — 항목별 픽업 표시 전용. */
export function CartConfirmedPickups({ rides, lang }: Props) {
  if (!Array.isArray(rides) || !rides.length) return null;
  const language = lang === 'ko' || lang === 'ja' || lang === 'zh' ? lang : 'en';
  const many = rides.length > 1;
  return (
    <div className="text-left space-y-3 mb-5">
      {rides.map((r) => (
        <div key={r.no} className="space-y-1">
          {(many || r.name) && (
            <p className="text-white/80 text-sm break-words [overflow-wrap:anywhere]">{many && `${r.no}. `}{bookingRoute(r.name, language)}</p>
          )}
          <ConfirmedPickupRows ride={r.ride} lang={lang} />
        </div>
      ))}
    </div>
  );
}
