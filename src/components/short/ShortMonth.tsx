export interface MonthDay { trips: number; waiting: boolean; shut: boolean; off: number; names: string[] }
const WEEKDAYS = '일월화수목금토';

/** 예약 캘린더의 한 달: 초록은 다 정해진 날, 종이는 태윤 님이 정하실 것이 남은 날, 빗금은 막은 날. 숫자는 그날 예약 수. */
export function ShortMonth({ year, month, days, today, dayOf, known, away, onOpen }: {
  year: number; month: number; /** null = 첫날 앞의 빈 칸 */ days: (number | null)[]; today: string; dayOf: (date: string) => MonthDay; known: boolean;
  /** 폰에서 일정 갈래를 보는 중이라 감춘다 */ away: boolean; onOpen: (date: string) => void;
}) {
  return (
    <div className={`cs-month-box ${away ? 'is-away' : ''}`}>
      <div className="cs-month">
        {[...WEEKDAYS].map((day) => <span key={day} className="cs-weekday">{day}</span>)}
        {days.map((day, i) => {
          if (day === null) return <span key={`none-${i}`} />;
          const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const it = dayOf(date);
          const says = [it.trips ? `예약 ${it.trips}건${it.waiting ? ', 정할 것이 남음' : ''}${known ? '' : ', 다시 확인하는 중'}` : known ? '예약 없음' : '예약을 아직 모름', it.shut ? '막은 날' : '', it.off ? `취소 ${it.off}건` : ''].filter(Boolean).join(', ');
          return (
            <button key={date} type="button" aria-haspopup="dialog" aria-current={date === today ? 'date' : undefined} aria-label={`${month + 1}월 ${day}일 ${says}`} onClick={() => onOpen(date)}
              className={`cs-date ${it.trips ? (it.waiting ? 'is-rest' : known ? 'is-set' : '') : ''} ${it.shut ? 'is-shut' : ''} ${date === today ? 'is-today' : date < today ? 'is-gone' : ''}`}>
              <b>{day}</b>
              {it.trips > 0 ? <i>{it.trips}건</i> : !known && <i>?</i>}
              {it.names.length > 0 && <span className="cs-names">{it.names.slice(0, 2).map((name, at) => <span key={at}>{name}</span>)}</span>}
            </button>
          );
        })}
      </div>
      <p className="cs-keys py-2"><i />다 정함<i className="is-unsure" />정할 것 있음<i className="is-shut" />막은 날</p>
    </div>
  );
}
