import { useCallback, useEffect, useState } from 'react';
import { Sheet } from '@/components/glance/Sheet';
import { TeachFlow } from '@/components/short/TeachFlow';
import { readTeach, teach, type TeachQuestion } from '@/lib/botTeach';
import '@/styles/control-glance.css';
import '@/styles/control-short.css';
import '@/styles/control-teach.css';

/** 주소에 #ops-inbox 가 있으면, 창이 닫히며 되돌아갈 때 화면이 그 제목으로 튄다. 읽던 자리에 그대로 둔다. */
function keepPlace() {
  const y = window.scrollY;
  const stay = () => { window.requestAnimationFrame(() => window.scrollTo(0, y)); };
  window.addEventListener('popstate', stay, { once: true });
  window.setTimeout(() => window.removeEventListener('popstate', stay), 1000);
}

/**
 * 답장을 보낸 바로 아래의 한 줄: 봇이 못 답한 질문에 방금 답하셨으면 "다음부터 이렇게 답할까요?"를 묻는다.
 * 스위치가 꺼져 있거나 가르칠 질문이 없거나 못 읽었으면 아무것도 보이지 않는다. 답장 화면은 전과 같다.
 */
export function TeachPrompt({ account, chat, inbox, turn = 0 }: { account: { getIdToken: () => Promise<string> } | null; chat?: string; inbox?: string; /** 답장을 새로 보낼 때마다 커지는 수 */ turn?: number }) {
  const close = () => { keepPlace(); setOpen(false); };
  const query = chat ? `?chat=${encodeURIComponent(chat)}` : `?inbox=${encodeURIComponent(inbox || '')}`;
  const [found, setFound] = useState<{ query: string; question: TeachQuestion | null } | null>(null);
  const [open, setOpen] = useState(false);
  const [taught, setTaught] = useState<{ turn: string; manual: boolean } | null>(null);
  const token = useCallback(async () => (account ? account.getIdToken() : ''), [account]);
  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    void readTeach<{ question: TeachQuestion | null }>(token, query, controller.signal).then((data) => { if (!controller.signal.aborted) setFound({ query, question: data ? data.question : null }); });
    return () => controller.abort();
  }, [account, query, token, turn]);
  const question = found && found.query === query ? found.question : null;
  if (taught?.turn === `${query}#${turn}`) return <p role="status" className="mt-3 text-sm font-semibold text-emerald-200">{taught.manual ? '매뉴얼을 고쳐 달라는 요청을 남겼어요.' : '봇이 배웠어요. 다음부터 이렇게 답해요.'}</p>;
  if (!question) return null;
  return (
    <>
      <div className="ct-prompt">
        <p>다음부터 이렇게 답할까요?<small>봇이 못 답한 질문이에요</small></p>
        <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>가르치기</button>
      </div>
      {open && (
        <Sheet title="봇에게 가르치기" onClose={close}>
          <TeachFlow token={token} question={question} enabled onClose={close} onDone={(saved) => { close(); setTaught({ turn: `${query}#${turn}`, manual: saved.kind === 'manual' }); }}
            onSkip={async () => { const did = await teach(token, { action: 'skip', key: question.key }); if (did.ok) { close(); setFound({ query, question: null }); } return did.ok; }} />
        </Sheet>
      )}
    </>
  );
}
