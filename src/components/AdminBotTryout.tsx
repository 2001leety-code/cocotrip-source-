import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import type { Language } from '@/i18n';

interface Answer { raw: string; askedAi: boolean; reply: string; korean: string; entries: string[]; escalate: boolean; reason: string }
interface Row { says: string[]; answer: Answer | null }
interface Props { language: Language; previewMode?: boolean }

const MAX_QUESTIONS = 200;
const COPY = {
  ko: { title: '봇에게 물어보기', hint: '지어낸 질문을 한 줄에 하나씩 적으면, 왓츠앱 봇이 할 답을 미리 볼 수 있습니다. 손님에게 보내지 않고 알림도 가지 않습니다. 질문 하나에 약 3원이 듭니다. 진짜 손님 글은 넣지 마세요.', label: '지어낸 질문', arrow: '이어서 보낸 글은 한 줄에 → 로 나눠 적습니다.', ask: '물어보기', stop: '멈추기', tooMany: `한 번에 ${MAX_QUESTIONS}개까지 물어볼 수 있습니다.`, progress: (done: number, all: number) => `${all}개 중 ${done}개 답함`, failed: '답을 받지 못했습니다.', tells: '담당자에게도 알림', alone: '봇이 혼자 답함', noAi: 'AI에 보내지 않음', picked: '고른 답', original: '손님이 받을 글' },
  en: { title: 'Ask the bot', hint: 'Write made-up questions, one on each line, to see what the WhatsApp bot would answer. Nothing goes to a guest and nobody is alerted. One question costs about 3 won. Do not enter real guest messages.', label: 'Made-up questions', arrow: 'Separate messages sent one after another with → on the same line.', ask: 'Ask', stop: 'Stop', tooMany: `Up to ${MAX_QUESTIONS} questions at a time.`, progress: (done: number, all: number) => `${done} of ${all} answered`, failed: 'No answer was received.', tells: 'The team is told too', alone: 'The bot answers alone', noAi: 'Not sent to the AI', picked: 'Picked', original: 'What the guest would get' },
  ja: { title: 'ボットに聞いてみる', hint: '架空の質問を1行に1つずつ書くと、WhatsAppボットの答えを確認できます。お客様には送信されず、通知も届きません。質問1つにつき約3ウォンかかります。実際のお客様の文章は入力しないでください。', label: '架空の質問', arrow: '続けて送った文は、同じ行に → で区切って書きます。', ask: '聞いてみる', stop: '止める', tooMany: `一度に${MAX_QUESTIONS}件までです。`, progress: (done: number, all: number) => `${all}件中${done}件回答`, failed: '答えを受け取れませんでした。', tells: '担当者にも通知', alone: 'ボットだけで回答', noAi: 'AIに送信しない', picked: '選んだ答え', original: 'お客様が受け取る文' },
  zh: { title: '试问机器人', hint: '每行写一个虚构的问题，即可预览 WhatsApp 机器人的回答。不会发送给客人，也不会发出提醒。每个问题约花费3韩元。请勿输入真实客人的消息。', label: '虚构的问题', arrow: '连续发送的消息请写在同一行，用 → 分开。', ask: '提问', stop: '停止', tooMany: `一次最多${MAX_QUESTIONS}个问题。`, progress: (done: number, all: number) => `已回答 ${done}/${all}`, failed: '未收到回答。', tells: '同时通知工作人员', alone: '机器人单独回答', noAi: '未发送给AI', picked: '所选答案', original: '客人将收到的内容' },
};
const isAnswer = (value: unknown): value is Answer => {
  const data = value as Answer | null;
  return !!data && typeof data.reply === 'string' && typeof data.korean === 'string' && typeof data.raw === 'string' && typeof data.reason === 'string'
    && typeof data.escalate === 'boolean' && typeof data.askedAi === 'boolean' && Array.isArray(data.entries);
};

/** Made-up questions through the same code as the WhatsApp bot. Sends nothing, stores nothing; the list is gone when the page closes. */
export function AdminBotTryout({ language, previewMode = false }: Props) {
  const { user } = useAuth();
  const copy = COPY[language] || COPY.en;
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const running = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const questions = text.split('\n').map(line => line.split('→').map(part => part.trim()).filter(Boolean)).filter(says => says.length > 0);
  const tooMany = questions.length > MAX_QUESTIONS;

  useEffect(() => () => running.current?.abort(), []);

  async function ask() {
    if (!user || busy || !questions.length || tooMany) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true); setRows([]); setTotal(questions.length);
    for (const says of questions) {
      let answer: Answer | null = null;
      try {
        const response = await fetch('/api/admin-bot-tryout', { method: 'POST', cache: 'no-store', signal: controller.signal,
          headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ says }) });
        const body = await response.json();
        if (response.ok && body.ok && isAnswer(body.data)) answer = body.data;
      } catch { /* shown as failed */ }
      if (controller.signal.aborted) break;
      setRows(list => [...list, { says, answer }]);
    }
    if (running.current === controller) { running.current = null; setBusy(false); }
  }

  if (previewMode) return null;
  return (
    <section aria-labelledby="bot-tryout-title" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <h3 id="bot-tryout-title" className="text-base font-bold text-slate-100">{copy.title}</h3>
      <p id="bot-tryout-hint" className="mt-1 text-sm text-slate-300">{copy.hint} {copy.arrow}</p>
      <textarea value={text} onChange={event => setText(event.target.value)} disabled={busy} rows={4} aria-label={copy.label} aria-describedby="bot-tryout-hint"
        className="mt-3 w-full rounded-xl border border-white/20 bg-transparent p-3 text-base text-slate-100" />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !user || !questions.length || tooMany} onClick={() => void ask()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-60">{copy.ask}</button>
        {busy && <button type="button" onClick={() => { running.current?.abort(); running.current = null; setBusy(false); }}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10">{copy.stop}</button>}
        <p aria-live="polite" className="text-sm text-slate-300">{tooMany ? copy.tooMany : total > 0 ? copy.progress(rows.length, total) : ''}</p>
      </div>
      {rows.length > 0 && (
        <ol className="mt-3 grid gap-3">
          {rows.map(({ says, answer }, index) => (
            <li key={index} className="rounded-xl border border-white/10 p-3">
              <p className="whitespace-pre-wrap break-words text-[15px] font-semibold text-slate-100">{index + 1}. {says.join(' → ')}</p>
              {!answer ? <p className="mt-1 text-sm text-amber-200">{copy.failed}</p> : (
                <>
                  <p className="mt-1 break-words text-[13px] text-slate-400">
                    {answer.escalate ? `${copy.tells}${answer.reason ? ` (${answer.reason})` : ''}` : copy.alone} · {answer.askedAi ? `${copy.picked}: ${answer.raw || copy.failed}` : copy.noAi}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap break-words text-[15px] text-slate-100">{answer.korean}</p>
                  {answer.reply !== answer.korean && <details className="mt-2 text-[13px] text-slate-400"><summary className="cursor-pointer font-semibold">{copy.original}</summary><p className="mt-1 whitespace-pre-wrap break-words">{answer.reply}</p></details>}
                </>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
