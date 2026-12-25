/** 이번 주부터 5주. 초록은 수락한 운행이 있는 날. 고르는 달력이 아니라 한눈에 보는 달력이다. */
interface Ride { date: string; lastDay: string }
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const plus = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

export function RideCalendar({ rides, today }: { rides: Ride[]; today: string }) {
  const sunday = plus(today, -new Date(Date.parse(today)).getUTCDay());
  const days = Array.from({ length: 35 }, (_, n) => plus(sunday, n));
  const busy = (iso: string) => rides.some(({ date, lastDay }) => date && iso >= date && iso <= (lastDay || date));
  return (
    <table className="dh-cal">
      <caption>초록은 운행하는 날이에요.</caption>
      <thead><tr>{WEEK.map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
      <tbody>
        {[0, 7, 14, 21, 28].map((start) => (
          <tr key={start}>{days.slice(start, start + 7).map((iso) => {
            const [month, date] = [Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
            const ride = busy(iso);
            return (
              <td key={iso} className={[ride ? 'ride' : '', iso === today ? 'today' : '', iso < today ? 'past' : ''].filter(Boolean).join(' ')} aria-label={`${month}월 ${date}일${iso === today ? ', 오늘' : ''}${ride ? ', 운행' : ''}`}>
                <span>{date === 1 ? `${month}/1` : date}</span>
              </td>
            );
          })}</tr>
        ))}
      </tbody>
    </table>
  );
}
