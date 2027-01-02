/** 투어가 가는 곳 하나가 쉬는 날: 막지 않고 알린 뒤, 그래도 갈지 다른 날을 고를지 묻는다. 어느 투어의 어느 날인지는 api/_shared/tour-closed-stop.js. */
type Lang = 'ko' | 'en' | 'ja' | 'zh';

const LOCALE: Record<Lang, string> = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN' };
/** 이/가 — 마지막 글자에 받침이 있으면 '이'. */
const subject = (word: string) => ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? '이' : '가');
const TEXT: Record<Lang, { closed: (day: string, place: string) => string; note: string; yes: string; no: string }> = {
  ko: { closed: (day, place) => `${day}에는 ${place}${subject(place)} 쉬어서 들르지 못합니다.`, note: '나머지 일정과 값은 그대로입니다.', yes: '그래도 이날 갈게요', no: '다른 날 고르기' },
  en: { closed: (day, place) => `${place} is closed on ${day}, so we cannot visit it that day.`, note: 'The rest of the day and the price stay the same.', yes: 'Go on this day anyway', no: 'Choose another day' },
  ja: { closed: (day, place) => `${day}は${place}が休みのため、立ち寄れません。`, note: 'ほかの行程と料金は変わりません。', yes: 'それでもこの日に行きます', no: '別の日を選ぶ' },
  zh: { closed: (day, place) => `${day}${place}不开放，当天无法前往。`, note: '其余行程和价格不变。', yes: '仍然选择这一天', no: '选择其他日期' },
};

/** '2027-01-19' → 'Tue, Jan 19'. 날짜 글자를 그대로 읽는다(기기 시간대로 하루 밀리지 않게). */
const dayText = (iso: string, lang: Lang) =>
  new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', month: lang === 'en' ? 'short' : 'long', day: 'numeric', weekday: 'short' }).format(new Date(`${iso}T00:00:00Z`));

export function ClosedStopCard({ place, date, language, agreed, labelId, onYes, onNo }: {
  place: Record<Lang, string>; date: string; language: string; agreed: boolean; labelId: string; onYes: () => void; onNo: () => void;
}) {
  const lang = (['ko', 'en', 'ja', 'zh'].includes(language) ? language : 'en') as Lang;
  const text = TEXT[lang];
  return (
    <div data-testid="tour-closed-stop" className="mt-2 rounded-xl px-3 py-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)' }}>
      <p id={labelId} role="status" className="text-[14px] font-semibold leading-snug">{text.closed(dayText(date, lang), place[lang])}</p>
      <p className="mt-1 text-[12px] leading-snug text-white/70">{text.note}</p>
      <div className="mt-3 flex flex-col gap-2" role="group" aria-labelledby={labelId}>
        <button type="button" aria-pressed={agreed} onClick={onYes}
          className="min-h-11 rounded-xl px-3 text-[14px] font-semibold customer-booking-choice"
          style={agreed
            ? { background: 'rgba(140,200,255,0.18)', border: '1px solid rgba(140,200,255,0.45)', color: '#A0CBFF' } // 아래 기사 언어 단추와 같은 '고름' 색
            : { border: '1px solid rgba(182,104,252,0.45)' }}>
          {agreed ? '✓ ' : ''}{text.yes}
        </button>
        <button type="button" onClick={onNo}
          className="min-h-11 rounded-xl px-3 text-[14px] text-white/70" style={{ border: '1px solid rgba(255,255,255,0.10)' }}>
          {text.no}
        </button>
      </div>
    </div>
  );
}
