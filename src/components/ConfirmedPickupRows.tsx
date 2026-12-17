import type { PickupRide } from '@/lib/confirmedPickup';
import { meetingPointFor } from '@/lib/meetingPoint';

const LABELS: Record<string, { time: string; place: string }> = {
  ko: { time: '픽업 시간', place: '픽업 장소' },
  en: { time: 'Pickup time', place: 'Pickup location' },
  ja: { time: 'お迎え時間', place: 'お迎え場所' },
  zh: { time: '接送时间', place: '上车地点' },
};

interface Props {
  ride?: PickupRide | null;
  lang: string;
}

export function ConfirmedPickupRows({ ride, lang }: Props) {
  if (!ride || (!ride.time && !ride.place && !ride.meeting && !ride.dispatch)) return null;
  if (ride.meeting) {
    const m = meetingPointFor(lang);
    return (
      <div className="flex justify-between items-start text-sm gap-3">
        <span className="text-white/55 shrink-0">{m.label}</span>
        <span className="text-white/80 text-right min-w-0 break-words [overflow-wrap:anywhere]">{m.note}</span>
      </div>
    );
  }
  const l = LABELS[lang] || LABELS.en;
  return (
    <>
      {ride.time && (
        <div className="flex justify-between items-center text-sm gap-3">
          <span className="text-white/55 shrink-0">{l.time}</span>
          <span className="text-white/80">{ride.time}</span>
        </div>
      )}
      {ride.place && (
        <div className="flex justify-between items-start text-sm gap-3">
          <span className="text-white/55 shrink-0">{l.place}</span>
          <span className="text-white/80 text-right min-w-0 break-words [overflow-wrap:anywhere]">{ride.place}</span>
        </div>
      )}
      {ride.dispatch && <p className="text-xs text-white/55 break-words">{ride.dispatch}</p>}
    </>
  );
}
