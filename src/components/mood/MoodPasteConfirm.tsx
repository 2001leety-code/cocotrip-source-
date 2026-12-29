import { useTapRest } from '@/components/mood/moodCalm';
import { MoodSheet } from '@/components/mood/moodMotion';
import { formatKRW } from '@/lib/moodPricing';
import { sayDate, sayTime } from '@/lib/moodPasteReview';

export interface PasteLine { text: string; stops: number[]; lost: boolean }
export interface PasteConfirmStop { time: string; leave: string; label: string; address: string; people?: string }

const clockAfter = (start: string, hours: number) => {
  const [h, m] = start.split(':').map(Number);
  const total = h * 60 + m + hours * 60;
  return { next: total >= 1440, time: `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` };
};

/**
 * 예약 전 마지막 확인 (2026-12-30).
 * 글을 읽는 규칙은 언제든 틀릴 수 있다. 그래서 언제 떠나 몇 시간, 어디를 들르고 얼마인지를 붙여넣은 글과
 * 나란히 보여 주고, 여기서 단추를 눌러야만 예약이 나간다.
 */
export function MoodPasteConfirm({ date, startTime, hours, service, amountKRW, stops, lines, memos, note, others, booking, onConfirm, onClose }: {
  date: string;
  startTime: string;
  /** 공항처럼 시간으로 세지 않는 서비스면 null */
  hours: number | null;
  service: string;
  amountKRW: number;
  stops: PasteConfirmStop[];
  lines: PasteLine[];
  memos: string[];
  note: string;
  /** 같은 글의 다른 날. 이번 단추로는 예약되지 않는다. */
  others: Array<{ key: string; text: string }>;
  booking: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  // 앞 단추를 두 번 누르던 손가락이 보기도 전에 예약까지 누르지 않게 한다.
  const rested = useTapRest('confirm', 'money');
  const end = hours === null ? null : clockAfter(startTime, hours);
  const [, month, day] = date.split('-').map(Number);
  const weekday = sayDate(date).slice(-2, -1);
  return (
    <MoodSheet label="예약 전 마지막 확인" locked={booking} onClose={onClose}>
      <div className="mp-stub">
        <div className="mp-stub-head">
          <div className="mp-stub-date"><u>{month}월 {weekday}</u><span className="mp-sign-font">{day}</span></div>
          <div style={{ minWidth: 0 }}>
            <h3>{sayTime(startTime)} 출발</h3>
            <p>{end ? <>{hours}시간, {end.next ? '다음 날 ' : ''}{sayTime(end.time)}까지</> : service}</p>
            <p style={{ color: 'var(--ink)', fontWeight: 800 }}>예상 {formatKRW(amountKRW)}</p>
          </div>
        </div>
        <div className="mp-perf" />
        <div className="mp-look">
          <section aria-label="이렇게 예약돼요">
            <h4>이렇게 예약돼요</h4>
            <ol className="mp-look-stops">
              {stops.map((stop, i) => (
                <li key={`${stop.label}-${i}`}>
                  <i aria-hidden="true">{i + 1}</i>
                  <span>
                    <b>{stop.time ? sayTime(stop.time) : '시각 없음'}{stop.leave ? ` ~ ${sayTime(stop.leave)}` : ''}</b>
                    <strong>{stop.label}</strong>
                    {stop.people && <small>{stop.people}</small>}
                    {stop.address && stop.address !== stop.label && <small>{stop.address}</small>}
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <section aria-label="붙여넣은 글">
            <h4>붙여넣은 글</h4>
            <ul className="mp-look-text">
              {lines.map((line, i) => (
                <li key={i} className={line.lost ? 'is-lost' : line.stops.length ? 'is-used' : ''}>
                  <span>{line.text}</span>
                  {line.stops.length > 0 && <em>{line.stops.map((n) => <i key={n}>{n}</i>)}</em>}
                  {line.lost && <em>예약에 없음</em>}
                </li>
              ))}
            </ul>
          </section>
        </div>
        <div className="mp-perf" />
        <div className="mp-line"><span>{service}</span><span>{hours === null ? '정액' : `${hours}시간`}</span></div>
        <div className="mp-line is-sum"><span>예상 금액</span><span>{formatKRW(amountKRW)}</span></div>
      </div>
      {memos.length > 0 && (
        <section className="mp-note break-words" aria-label="말로 적은 부탁">
          <b>말로 적은 부탁</b>
          <ul>{memos.map((memo, i) => <li key={i}>{memo}</li>)}</ul>
        </section>
      )}
      {note.trim() && (
        <section className="mp-note break-words" aria-label="예약 메모">
          <b>예약 메모</b>
          <p className="whitespace-pre-wrap">{note}</p>
        </section>
      )}
      {others.length > 0 && (
        <div className="mp-note">
          <b>이번에는 {sayDate(date)}만 예약돼요.</b>
          <ul>{others.map((other) => <li key={other.key}>{other.text}</li>)}</ul>
        </div>
      )}
      <div className="mp-look-acts">
        <button type="button" className="mp-b" disabled={booking} onClick={onClose}>고치러 가기</button>
        <button type="button" className="mp-b is-go" disabled={booking} onClick={() => { if (rested()) onConfirm(); }}>{booking ? '예약 중…' : '글과 같아요, 예약'}</button>
      </div>
    </MoodSheet>
  );
}
