import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { dayWord, decideText, driverName, timeWord, type DecideItem, type DriverChoice } from '@/lib/controlGlance';
import { prettyProductLabel } from '@/lib/productLabel';

const FILLED = 'cg-button is-filled';
const PLAIN = 'cg-button';

export type AskDriver = (item: DecideItem, driver: DriverChoice) => Promise<{ ok: boolean; warning?: string }>;

/** 폰에서는 아래에서 올라오는 창, 넓은 화면에서는 그 줄 아래에 펼친다. */
function Panel({ wide, title, onClose, children }: { wide: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const node = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = node.current;
    if (!el || wide) return;
    if (!el.open && typeof el.showModal === 'function') el.showModal();
    return () => { if (el.open) el.close(); };
  }, [wide]);
  if (wide) return <div className="cg-unfold" role="group" aria-label={title}>{children}</div>;
  return (
    <dialog ref={node} className="cg-sheet" aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="cg-sheet-body">{children}</div>
    </dialog>
  );
}

function DriverPicker({ item, nowMs, wide, onAsk, onClose, onAsked }: {
  item: DecideItem; nowMs: number; wide: boolean; onAsk: AskDriver; onClose: () => void; onAsked: (name: string) => void;
}) {
  const [chosen, setChosen] = useState<DriverChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const trip = [dayWord(item.date, nowMs), timeWord(item.time), item.product ? prettyProductLabel(item.product, 'ko') : ''].filter(Boolean).join(' ');
  const drivers = item.drivers || [];

  const send = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    setProblem('');
    const result = await onAsk(item, chosen);
    setBusy(false);
    if (result.ok) onAsked(driverName(chosen.name));
    else setProblem(result.warning ? result.warning : '보내지 못했어요. 다시 눌러 주세요.');
  };

  return (
    <Panel wide={wide} title="기사님 고르기" onClose={() => { if (!busy) onClose(); }}>
      {chosen ? (
        <>
          <h3 className="cg-sheet-title">{driverName(chosen.name)}께 보낼까요?</h3>
          <p className="cg-why">{trip}{item.pax ? `, 손님 ${item.pax}명` : ''}. 기사님 텔레그램으로 수락할지 묻는 글이 가요.</p>
          {chosen.busy && <p className="mt-2 text-sm font-semibold text-amber-200">이분은 그날 다른 일이 있어요.</p>}
          {problem && <p role="alert" className="mt-2 text-sm font-semibold text-amber-200">{problem}</p>}
          <div className="mt-4 flex gap-2">
            <button type="button" className={PLAIN} disabled={busy} onClick={() => { setProblem(''); setChosen(null); }}>아니요</button>
            <button type="button" className={`${FILLED} flex-[2]`} disabled={busy} onClick={() => { void send(); }}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> 보내는 중</> : '보내기'}
            </button>
          </div>
        </>
      ) : (
        <>
          <h3 className="cg-sheet-title">어느 분께 물어볼까요?</h3>
          <p className="cg-why">{trip}. 그날 다른 일이 없는 분이 먼저 보여요.</p>
          {drivers.length === 0 ? (
            <p className="mt-3 text-sm text-amber-200">{item.drivers === null ? '기사님 명단을 못 읽었어요. 달력에서 골라 주세요.' : '명단에 기사님이 없어요.'}</p>
          ) : (
            <ul className="mt-3">
              {drivers.map((driver) => (
                <li key={driver.id} className="border-t border-white/[0.09]">
                  <button type="button" className="cg-pick" onClick={() => setChosen(driver)}>
                    <span className="min-w-0"><span className="block truncate text-base font-semibold text-white">{driverName(driver.name)}</span><span className="cg-label block truncate">{driver.vehicle ? driver.vehicle : '차 정보 없음'}</span></span>
                    <span className={`shrink-0 text-[13px] font-semibold ${driver.busy ? 'text-amber-200' : 'text-slate-300'}`}>{driver.busy ? '그날 일 있음' : '비어 있음'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!wide && <button type="button" className={`${PLAIN} mt-3 w-full`} onClick={onClose}>닫기</button>}
        </>
      )}
    </Panel>
  );
}

function Done({ text }: { text: string }) {
  return (
    <p role="status" className="cg-done">
      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" /><path d="M7.5 12.4l3.1 3.1 6-6.4" />
      </svg>
      {text}
    </p>
  );
}

/** 정할 것 한 줄. leaving 이 있으면 끝난 줄이라 그 말을 잠깐 보이고 접힌다. */
export function DecideRow({ item, nowMs, wide, leaving, onAsk, onAsked }: {
  item: DecideItem; nowMs: number; wide: boolean; leaving?: string; onAsk: AskDriver; onAsked: (item: DecideItem, name: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const copy = decideText(item, nowMs);
  const pickHere = item.kind === 'driver' && Boolean(copy.secondary);
  return (
    <li className="cg-fold" data-leaving={leaving ? '' : undefined}>
      <div className="overflow-hidden">
        <div className="cg-block">
          {leaving ? <Done text={leaving} /> : (
            <>
              <h3 className="cg-title">{copy.title}</h3>
              <p className="cg-why mt-1">{copy.why}</p>
              <div className="mt-3 flex gap-2">
                {pickHere
                  ? <button type="button" className={FILLED} aria-expanded={picking} onClick={() => setPicking((open) => !open)}>{copy.primary}</button>
                  : <Link className={FILLED} to={copy.to}>{copy.primary}</Link>}
                {copy.secondary && <Link className={PLAIN} to={copy.secondary.to}>{copy.secondary.label}</Link>}
              </div>
              {picking && pickHere && (
                <DriverPicker item={item} nowMs={nowMs} wide={wide} onAsk={onAsk} onClose={() => setPicking(false)}
                  onAsked={(name) => { setPicking(false); onAsked(item, name); }} />
              )}
            </>
          )}
        </div>
      </div>
    </li>
  );
}
