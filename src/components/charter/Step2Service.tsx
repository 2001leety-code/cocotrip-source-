// Step 2: 서비스 유형 선택 — i18n 사전 기반. 공연 전용 밴은 위저드가 팔지 않는다: 아래 공연 칸으로 보내는 링크 한 장.
import { Plane, MapIcon, Mountain, Music2, ArrowLeftRight, ArrowDown } from 'lucide-react';
import type { WizardState, ServiceMode } from './types';
import { getWizardI18n } from './wizard-i18n';
import { CONCERT_VAN_ON } from '@/lib/concertVanFlag';

interface Props {
  state: WizardState;
  patch: (p: Partial<WizardState>) => void;
  language?: 'ko' | 'en' | 'ja' | 'zh';
}

export function Step2Service({ state, patch, language = 'en' }: Props) {
  const i18n = getWizardI18n(language ?? 'en');
  // 도시간 transfer 타일은 VITE_FEATURE_TRANSFER_CHECKOUT ON 일 때만 노출 (OFF=안 보임).
  const transferOn = import.meta.env.VITE_FEATURE_TRANSFER_CHECKOUT === 'true';
  const OPTIONS: Array<{ id: ServiceMode; title: string; desc: string; Icon: typeof Plane }> = [
    { id: 'airport_transfer', title: i18n.svcAirport,  desc: i18n.svcAirportDesc,  Icon: Plane },
    { id: 'day_tour',         title: i18n.svcDayTour,  desc: i18n.svcDayTourDesc,  Icon: MapIcon },
    { id: 'multi_day',        title: i18n.svcMultiDay, desc: i18n.svcMultiDayDesc, Icon: Mountain },
    ...(transferOn ? [{ id: 'transfer' as ServiceMode, title: i18n.svcTransfer, desc: i18n.svcTransferDesc, Icon: ArrowLeftRight }] : []),
  ];
  return (
    <div className="charter-funnel-step-body grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
      {OPTIONS.map(opt => {
        const selected = state.service === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={selected}
            data-testid="charter-service-card"
            data-service={opt.id}
            onClick={() => patch({ service: opt.id })}
            className={`charter-funnel-option group flex min-h-[48px] items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-all sm:min-h-[118px] sm:items-start sm:gap-4 sm:rounded-2xl sm:p-4 ${
              selected
                ? 'border-[#B668FC] bg-gradient-to-br from-[#B668FC]/18 to-[#FF6B9D]/10 shadow-[0_16px_40px_rgba(124,92,252,0.16)]'
                : 'border-white/10 bg-white/[0.035] hover:border-[#B668FC]/40 hover:bg-white/[0.055]'
            }`}
          >
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border sm:h-11 sm:w-11 sm:rounded-2xl ${
              selected ? 'border-[#B668FC]/35 bg-[#B668FC]/20 text-[#D8C0FF]' : 'border-white/10 bg-white/[0.035] text-white/45 group-hover:text-white/70'
            }`}>
              <opt.Icon className="h-3.5 w-3.5 sm:h-5 sm:w-5" />
            </span>
            <span className="min-w-0 pt-0.5">
              <span className={`charter-funnel-option-title block text-xs font-bold leading-tight sm:text-[15px] ${selected ? 'text-white' : 'text-white/82'}`}>{opt.title}</span>
              <span className="mt-0.5 block truncate text-[9px] leading-relaxed text-white/55 sm:mt-2 sm:line-clamp-2 sm:text-xs">{opt.desc}</span>
            </span>
          </button>
        );
      })}
      {CONCERT_VAN_ON && <a
        href="#concert-van"
        data-testid="charter-concert-link"
        className="charter-funnel-option group flex min-h-[48px] items-center gap-2 rounded-xl border border-white/10 bg-white/[0.035] px-2.5 py-1.5 text-left transition-all hover:border-[#B668FC]/40 hover:bg-white/[0.055] sm:min-h-[118px] sm:items-start sm:gap-4 sm:rounded-2xl sm:p-4"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.035] text-white/45 group-hover:text-white/70 sm:h-11 sm:w-11 sm:rounded-2xl">
          <Music2 className="h-3.5 w-3.5 sm:h-5 sm:w-5" />
        </span>
        <span className="min-w-0 flex-1 pt-0.5">
          <span className="charter-funnel-option-title block text-xs font-bold leading-tight text-white/82 sm:text-[15px]">{i18n.svcKpop}</span>
          <span className="mt-0.5 block truncate text-[9px] leading-relaxed text-white/55 sm:mt-2 sm:line-clamp-2 sm:text-xs">{i18n.svcKpopDesc}</span>
        </span>
        <ArrowDown className="h-4 w-4 shrink-0 self-center text-white/55" aria-hidden="true" />
      </a>}
    </div>
  );
}
