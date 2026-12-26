import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CarFront } from 'lucide-react';
import { GoButton } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { dayWord, driverName, productName, timeWord, type DecideItem, type DriverChoice } from '@/lib/controlGlance';

const FILLED = 'cg-button is-filled';
const PLAIN = 'cg-button';

/** unsure = 보냈는지 모른다. 같은 창에서 다시 보내게 하지 않는다. */
export type AskResult = { ok: true } | { ok: false; warning: string; unsure?: boolean };
export type AskDriver = (item: DecideItem, driver: DriverChoice) => Promise<AskResult>;

/** 이 예약에 대해 이미 물은 결과가 먼저, 그다음이 그날 일정. */
const CHOICE_WORDS = { rejected: '거절했어요', no_answer: '답이 없었어요', waiting: '답 기다리는 중' } as const;
const choiceWord = (driver: DriverChoice) => (driver.asked ? CHOICE_WORDS[driver.asked] : driver.busy ? '그날 일 있음' : '비어 있음');
const choiceNote = (driver: DriverChoice) => (driver.asked === 'rejected' ? '이 예약을 이미 거절한 분이에요.'
  : driver.asked === 'no_answer' ? '이 예약을 물었는데 답이 없었던 분이에요.'
    : driver.asked === 'waiting' ? '방금 물어보고 답을 기다리는 중이에요.' : driver.busy ? '이분은 그날 다른 일이 있어요.' : '');

export function DriverPicker({ item, nowMs, onAsk, onClose, onAsked }: {
  item: DecideItem; nowMs: number; onAsk: AskDriver; onClose: () => void; onAsked: (name: string) => void;
}) {
  const [chosen, setChosen] = useState<DriverChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [unsure, setUnsure] = useState(false);
  const trip = [dayWord(item.date, nowMs), timeWord(item.time), item.product ? productName(item.product, item.source) : ''].filter(Boolean).join(' ');
  const drivers = item.drivers || [];

  const send = async () => {
    if (!chosen || busy || unsure) return;
    setBusy(true);
    setProblem('');
    const result = await onAsk(item, chosen);
    setBusy(false);
    if (result.ok) { onAsked(driverName(chosen.name)); return; }
    setProblem(result.warning);
    setUnsure(result.unsure === true);
  };

  return (
    <Sheet title="기사님 고르기" onClose={() => { if (!busy) onClose(); }}>
      {chosen ? (
        <>
          <h2 className="cg-sheet-title">{driverName(chosen.name)}께 보낼까요?</h2>
          <p className="cg-why">{trip}{item.pax ? `, 손님 ${item.pax}명` : ''}. 기사님 텔레그램으로 수락할지 묻는 글이 가요.</p>
          {choiceNote(chosen) && <p className="mt-2 text-sm font-semibold text-amber-200">{choiceNote(chosen)}</p>}
          {problem && <p role="alert" className="mt-2 text-sm font-semibold text-amber-200">{problem}</p>}
          <div className="mt-4 flex gap-2">
            {unsure ? (
              <><button type="button" className={PLAIN} onClick={onClose}>닫기</button><Link className={`${FILLED} flex-[2]`} to={item.link}>달력에서 확인하기</Link></>
            ) : (
              <>
                <button type="button" className={PLAIN} disabled={busy} onClick={() => { setProblem(''); setChosen(null); }}>아니요</button>
                <GoButton className="flex-[2]" busy={busy} onClick={() => { void send(); }}>보내기</GoButton>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <h2 className="cg-sheet-title">어느 분께 물어볼까요?</h2>
          <p className="cg-why">{trip}{item.pax ? `, 손님 ${item.pax}명` : ''}</p>
          {drivers.length === 0 ? (
            <p className="mt-3 text-sm text-amber-200">{item.drivers === null ? '기사님 명단이나 그날 일정을 못 읽었어요. 달력에서 골라 주세요.' : '명단에 기사님이 없어요.'}</p>
          ) : (
            <ul className="mt-3">
              {drivers.map((driver) => (
                <li key={driver.id} className="border-t border-white/[0.09]">
                  <button type="button" className="cg-pick" onClick={() => setChosen(driver)}>
                    <span className={`cg-pic is-small ${driver.asked || driver.busy ? 'is-off' : 'is-green'}`}><CarFront aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-base font-semibold text-white">{driverName(driver.name)}</span><span className="cg-label block truncate">{driver.vehicle ? driver.vehicle : '차 정보 없음'}</span></span>
                    <span className={`cg-chip ${driver.asked === 'waiting' ? 'is-wait' : driver.asked || driver.busy ? 'is-none' : 'is-set'}`}>{choiceWord(driver)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className={`${PLAIN} mt-3 w-full`} onClick={onClose}>닫기</button>
        </>
      )}
    </Sheet>
  );
}
