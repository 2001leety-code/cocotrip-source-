import { useState } from 'react';
import type { ReactNode } from 'react';
import { GoButton, Stamp } from '@/components/glance/Feel';

export interface AnswerNotice { kind: 'ok' | 'error' | 'warn'; text: string }

/**
 * 문의 답장 짧게 보기: 편지 한 장과 보내기 하나. 하는 일과 막는 규칙은 InquiryResponsePanel 이 그대로 정한다.
 * 보내기는 한 번 더 묻고, 서버가 보냈다고 답한 뒤에만 도장이 찍힌다.
 */
export function ShortAnswer({ draftKey, target, delivery, state, busy, writing, locked, hasDraft, justSent, canSend, manualLabel, letter, ack, retry, notice, draftNote, sentNote, onBack, onGenerate, onCopy, onSend, onManual, onRetry, onResolve }: {
  /** 지금 보이는 초안의 이름표. 바뀌면 '보낼까요?'를 처음부터 다시 묻는다 */
  draftKey: string; target: string; delivery: string; state: string; busy: string; writing: boolean; locked: boolean; hasDraft: boolean;
  /** 이번에 눌러서 막 보냈다. 예전에 보낸 답에는 도장을 다시 찍지 않는다. */
  justSent: boolean; canSend: boolean;
  /** 메일로 못 보내는 문의: 밖에서 답한 뒤 끝났다고 적는 단추. 없으면 null */
  manualLabel: string | null;
  letter: ReactNode; ack: { tone: 'plain' | 'warn'; title: string; text: string; sent?: { textKo?: string; text?: string } | null } | null; retry: string | null; notice: AnswerNotice | null; draftNote: string | null;
  /** 보냈다고만 적혀 있고 어떤 글이 갔는지는 모를 때의 한마디 */
  sentNote: string | null;
  onBack?: () => void; onGenerate: () => void; onCopy: () => void; onSend: () => void; onManual: () => void; onRetry: () => void; onResolve: (how: 'sent' | 'not_sent') => void;
}) {
  const [sureOf, setSureOf] = useState<string | null>(null);
  const sure = sureOf === draftKey;
  // 한 번 못 보내게 되면 '보낼까요?'는 끝난 것이다. 다시 보낼 수 있게 돼도 글부터 다시 보여 준다. 못 본 글이 나가면 안 된다.
  if (sureOf !== null && (!sure || !canSend)) setSureOf(null);
  const off = Boolean(busy);
  const back = onBack && <button type="button" className="cg-button" disabled={off} onClick={onBack}>뒤로</button>;
  const says = notice && notice.kind !== 'ok'
    ? <div role={notice.kind === 'error' ? 'alert' : 'status'} className="cs-warns"><p>{notice.text}</p></div>
    : notice && !justSent ? <p role="status" className="mt-3 text-sm font-semibold text-emerald-300">{notice.text}</p> : null;

  if (sure && canSend && !justSent) {
    return (
      <div className="cs-step-in">
        <h2 className="cs-ask">{target}께 보낼까요?</h2>
        <div className="cs-warns"><p>누르면 손님께 바로 나가요. 보낸 뒤에는 되돌릴 수 없고, 자동으로 다시 보내지도 않아요.</p></div>
        {says}
        <div className="cs-acts">
          <button type="button" className="cg-button" disabled={off} onClick={() => setSureOf(null)}>아니요</button>
          <GoButton className="flex-[1.7]" busy={busy === 'send'} disabled={off || writing} onClick={onSend}>네, 보내기</GoButton>
        </div>
      </div>
    );
  }

  return (
    <section className="cs-step-in" aria-label="문의 답변 준비">
      <h2 className="cg-sheet-title">답장<span className="ml-2 text-[14px] font-semibold text-slate-300">{state}</span></h2>
      {ack && <div role={ack.tone === 'warn' ? 'alert' : 'status'} className={ack.tone === 'warn' ? 'cs-warns' : 'mt-2 text-[13px] leading-5 text-slate-300'}><p className="font-semibold">{ack.title}</p><p>{ack.text}</p>{ack.sent && (
        <details className="mt-1"><summary className="cs-link">접수 메일에 함께 넣은 안내</summary>
          <p className="whitespace-pre-wrap break-words">{ack.sent.textKo}</p>
          {ack.sent.text && ack.sent.text !== ack.sent.textKo && <p className="cs-tag mt-2 whitespace-pre-wrap break-words">나간 글 그대로: {ack.sent.text}</p>}
        </details>
      )}</div>}
      {hasDraft ? (
        <>
          <div className={`cs-paper cs-letter ${justSent ? 'is-done' : ''}`}>{letter}{justSent && <Stamp text="보냄" />}</div>
          {draftNote && !locked && <p className="mt-2 text-[13px] leading-5 text-slate-300">{draftNote}</p>}
          {sentNote && <p className="mt-2 text-[13px] leading-5 text-slate-300">{sentNote}</p>}
          {!locked && (
            <div className="flex gap-5 pt-1">
              <button type="button" className="cs-link" disabled={off || writing} onClick={onGenerate}>{busy === 'generate' ? '다시 쓰는 중' : '새로 쓰기'}</button>
              <button type="button" className="cs-link" disabled={off || writing} onClick={onCopy}>복사하기</button>
            </div>
          )}
        </>
      ) : (
        <div className="cs-paper"><p className="cs-say">아직 써 둔 답장이 없어요.</p><p className="cs-tag mt-1">누르면 초안을 써 드려요. 값과 예약 확정은 넣지 않아요. 보내지는 않아요.</p></div>
      )}
      {retry && <div className="cs-warns"><p>{retry}</p></div>}
      {delivery === 'outcome_unknown' && <div role="alert" className="cs-warns"><p>메일 서버에 넘긴 뒤 답을 못 받았어요. 두 번 가지 않게 저절로 다시 보내지 않아요. 보낸편지함에서 먼저 확인해 주세요.</p></div>}
      {says}
      <div className="cs-acts">
        {back}
        {!hasDraft && !locked && <GoButton className="flex-[1.7]" busy={busy === 'generate'} busyText="쓰는 중" disabled={off || writing} onClick={onGenerate}>초안 쓰기</GoButton>}
        {hasDraft && canSend && !justSent && <GoButton className="flex-[1.7]" disabled={off || writing} onClick={() => setSureOf(draftKey)}>보내기</GoButton>}
        {hasDraft && !canSend && manualLabel && <GoButton className="flex-[1.7]" disabled={off} onClick={onManual}>{manualLabel}</GoButton>}
        {delivery === 'retryable' && <GoButton className="flex-[1.7]" busy={busy === 'retry'} disabled={off} onClick={onRetry}>지금 다시 보내기</GoButton>}
        {delivery === 'outcome_unknown' && <><button type="button" className="cg-button" disabled={off} onClick={() => onResolve('not_sent')}>안 갔어요</button><button type="button" className="cg-button" disabled={off} onClick={() => onResolve('sent')}>갔어요</button></>}
      </div>
    </section>
  );
}
