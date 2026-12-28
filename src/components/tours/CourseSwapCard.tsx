/** 코스 한 곳이 쉬는 날: 막지 않고 다른 길로 가도 되는지 묻는다. 투어 예약창과 날짜 변경 창이 같이 쓴다. 글과 길은 api/_shared/closed-days.js courseSwap. */
import { courseSwap } from '../../../api/_shared/closed-days.js';

type Lang = 'ko' | 'en' | 'ja' | 'zh';
type Swap = NonNullable<ReturnType<typeof courseSwap>>;

export function CourseSwapCard({ swap, language, agreed, labelId, disabled = false, onYes, onNo }: {
  swap: Swap; language: string; agreed: boolean; labelId: string; disabled?: boolean; onYes: () => void; onNo: () => void;
}) {
  const lang = (['ko', 'en', 'ja', 'zh'].includes(language) ? language : 'en') as Lang;
  return (
    <div data-testid="tour-course-swap" className="mt-2 rounded-xl px-3 py-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)' }}>
      <p id={labelId} className="text-[14px] font-semibold leading-snug">{swap.ask[lang]}</p>
      <ol className="mt-2 space-y-1">
        {swap.stops.map((s: { time: string; isNew?: boolean; name: Record<string, string> }) => (
          <li key={s.time} className={`flex gap-2.5 text-[13px] leading-snug ${s.isNew ? 'font-bold' : 'text-white/70'}`}>
            <span className="w-10 shrink-0 tabular-nums">{s.time}</span><span>{s.name[lang]}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[12px] leading-snug text-white/70">{swap.note[lang]}</p>
      <div className="mt-3 flex flex-col gap-2" role="group" aria-labelledby={labelId}>
        <button type="button" aria-pressed={agreed} disabled={disabled} onClick={onYes}
          className="min-h-11 rounded-xl px-3 text-[14px] font-semibold customer-booking-choice"
          style={agreed ? { background: '#7C3AED', color: 'white' } : { border: '1px solid rgba(182,104,252,0.45)' }}>
          {agreed ? '✓ ' : ''}{swap.yes[lang]}
        </button>
        <button type="button" disabled={disabled} onClick={onNo}
          className="min-h-11 rounded-xl px-3 text-[14px] text-white/70" style={{ border: '1px solid rgba(255,255,255,0.10)' }}>
          {swap.no[lang]}
        </button>
      </div>
    </div>
  );
}
