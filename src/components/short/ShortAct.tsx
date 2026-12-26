import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { GoButton, HoldButton } from '@/components/glance/Feel';
import { plainTrouble } from '@/lib/plainTrouble';
import type { Did } from '@/lib/didIt';

/**
 * 창 안의 한 걸음: 무엇을 할지 다시 묻고, 경고를 접지 않고 보이고, 단추는 하나만 둔다.
 * hold = 돈이 나가거나 되돌릴 수 없는 일(1초쯤 꾹). 답을 못 받으면 됐다고 하지 않고, 두 번 되지 않게 단추를 거둔다.
 */
export function ActStep({ ask, why, warns = [], hold = false, label, busyText, unsureText = '됐는지 답을 못 받았어요. 두 번 되지 않게, 닫고 목록을 다시 읽어 먼저 봐 주세요.', disabled = false, children, onBack, onDo }: {
  ask: string; why?: ReactNode; warns?: ReactNode[]; hold?: boolean; label: ReactNode; busyText: string; unsureText?: string; disabled?: boolean; children?: ReactNode; onBack: () => void; onDo: () => Promise<Did>;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Did | null>(null);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const run = async () => {
    if (busy || disabled) return;
    setBusy(true);
    setProblem(null);
    const did = await onDo();
    if (!here.current) return;
    setBusy(false);
    if (!did.ok) setProblem(did);
  };
  const unsure = problem?.unsure === true;
  return (
    <div className="cs-step-in">
      <h2 className="cs-ask">{ask}</h2>
      {why && <p className="cg-why mt-1 break-words">{why}</p>}
      <fieldset className="contents" disabled={busy || unsure}>{children}</fieldset>
      {warns.length > 0 && <div className="cs-warns">{warns.map((warn, i) => <p key={i}>{warn}</p>)}</div>}
      {problem && <div role="alert" className="cs-warns"><p>{unsure ? unsureText : `안 됐어요. ${plainTrouble(problem.error || '')}`}</p></div>}
      <div className="cs-acts">
        <button type="button" className="cg-button" disabled={busy} onClick={onBack}>뒤로</button>
        {!unsure && (hold
          ? <HoldButton busy={busy} busyText={busyText} disabled={disabled} onDone={() => { void run(); }}>{label}</HoldButton>
          : <GoButton className="flex-[1.7]" busy={busy} busyText={busyText} disabled={disabled} onClick={() => { void run(); }}>{label}</GoButton>)}
      </div>
    </div>
  );
}
