// 5단계 도착 시각 칸 아래 안내: 픽업이 비행기보다 빠르면 알리고, 손님이 누를 때만 픽업 시각을 바꾼다.
import { deriveNightFromPickup } from '@/lib/charterExtras';
import { arrivalDayKnown, pickupAgainstArrival } from './pickupAfterArrival';
import type { WizardState } from './types';

type Lang = 'ko' | 'en' | 'ja' | 'zh';

const TEXT: Record<Lang, {
  before: (arrival: string, pickup: string) => string; sameDay: (arrival: string, pickup: string, day: string) => string; fix: (arrival: string) => string; dayBefore: string;
  nightBefore: (day: string) => string; overnight: (arrival: string, pickup: string, day: string) => string; day: string;
}> = {
  ko: {
    before: (arrival, pickup) => `비행기는 ${arrival}에 도착하는데 픽업 시각은 ${pickup}입니다. 픽업을 도착 시각이나 그 뒤로 바꿔 주세요.`,
    sameDay: (arrival, pickup, day) => `조회한 비행기는 ${day} ${arrival}에 도착하는데 픽업은 같은 날 ${pickup}입니다. 픽업을 도착 시각이나 그 뒤로 바꿔 주세요.`,
    fix: (arrival) => `픽업을 ${arrival}에 맞추기`,
    dayBefore: '픽업 전날 도착하시면 도착 시간을 비워 주세요.',
    nightBefore: (day) => `${day} 전날 밤에 도착하시면 도착 시간을 비워 주세요.`,
    overnight: (arrival, pickup, day) => `기사는 ${day} ${pickup}에 갑니다. 비행기가 그 전날 밤 ${arrival}에 도착하면 맞습니다. 아니면 날짜나 픽업 시각을 바꿔 주세요.`,
    day: '고르신 날',
  },
  en: {
    before: (arrival, pickup) => `Your flight arrives at ${arrival}, but your pickup time is ${pickup}. Please choose a pickup time at or after your arrival.`,
    sameDay: (arrival, pickup, day) => `The flight we looked up arrives at ${arrival} on ${day}, but your pickup is at ${pickup} that same day. Please choose a pickup time at or after your arrival.`,
    fix: (arrival) => `Change pickup to ${arrival}`,
    dayBefore: 'If you land the day before your pickup, leave the arrival time empty.',
    nightBefore: (day) => `If you land the night before ${day}, please clear the arrival time.`,
    overnight: (arrival, pickup, day) => `Your driver comes at ${pickup} on ${day}. That is right if your flight lands at ${arrival} the night before. If not, please change the date or the pickup time.`,
    day: 'the date you chose',
  },
  ja: {
    before: (arrival, pickup) => `飛行機の到着は${arrival}ですが、ピックアップ時刻は${pickup}です。到着時刻以降に変更してください。`,
    sameDay: (arrival, pickup, day) => `照会した便は${day} ${arrival}に到着しますが、ピックアップは同じ日の${pickup}です。到着時刻以降に変更してください。`,
    fix: (arrival) => `ピックアップを${arrival}に変更`,
    dayBefore: 'ピックアップの前日に到着する場合は、到着時間を空欄にしてください。',
    nightBefore: (day) => `${day}の前日の夜に到着する場合は、到着時間を空欄にしてください。`,
    overnight: (arrival, pickup, day) => `ドライバーは${day}の${pickup}に伺います。前日の夜${arrival}に到着する便であれば問題ありません。違う場合は、日付またはピックアップ時刻を変更してください。`,
    day: '選んだ日',
  },
  zh: {
    before: (arrival, pickup) => `航班${arrival}到达，但接送时间是${pickup}。请改为到达时间或之后。`,
    sameDay: (arrival, pickup, day) => `查询到的航班于${day} ${arrival}到达，但接送时间是同一天的${pickup}。请改为到达时间或之后。`,
    fix: (arrival) => `将接送时间改为${arrival}`,
    dayBefore: '如果您在接送前一天到达，请将到达时间留空。',
    nightBefore: (day) => `如果您在${day}前一晚到达，请清空到达时间。`,
    overnight: (arrival, pickup, day) => `司机将于${day} ${pickup}接您。如果航班在前一晚${arrival}到达，则无需修改；否则请更改日期或接送时间。`,
    day: '所选日期',
  },
};

const LOCALE: Record<Lang, string> = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN' };

export function PickupArrivalNote({ state, patch, language, nightWarning }: {
  state: WizardState; patch: (p: Partial<WizardState>) => void; language: Lang;
  /** 단추를 누르면 야간 할증이 새로 붙을 때만 보여 줄 글. */
  nightWarning: string;
}) {
  const check = pickupAgainstArrival(state);
  const pickup = state.pickupTime ?? state.startTime ?? '';
  const arrival = state.flightArrivalTime || '';
  const t = TEXT[language];
  const addsNight = deriveNightFromPickup(arrival) === true && deriveNightFromPickup(pickup) !== true;
  const dayKnown = arrivalDayKnown(state);
  const day = state.startDate
    ? new Date(`${state.startDate}T00:00:00Z`).toLocaleDateString(LOCALE[language], { month: 'short', day: 'numeric', timeZone: 'UTC' })
    : t.day;
  return (
    // 낭독기가 읽도록 칸은 늘 두고 글만 바꾼다.
    <div role="status">
      {check !== 'ok' && (
        <div data-testid="charter-pickup-arrival-note" className="charter-funnel-note mt-3 rounded-xl border border-amber-300/40 px-3.5 py-2.5 text-sm leading-normal text-amber-300">
          {check === 'overnight' ? t.overnight(arrival, pickup, day) : (
            <>
              {dayKnown ? t.sameDay(arrival, pickup, day) : t.before(arrival, pickup)}
              <button type="button"
                onClick={() => patch({ pickupTime: arrival, options: { ...state.options, night: deriveNightFromPickup(arrival) === true } })}
                className="mt-2 block min-h-[44px] rounded-[10px] border border-amber-300/50 bg-transparent px-4 text-sm font-bold text-inherit">
                {t.fix(arrival)}
              </button>
              {addsNight && <p className="mt-2 text-[13px]">{nightWarning}</p>}
              <p className="mt-2 text-[13px]">{dayKnown ? t.nightBefore(day) : t.dayBefore}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
