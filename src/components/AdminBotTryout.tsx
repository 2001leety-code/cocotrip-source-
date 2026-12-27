import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import type { Language } from '@/i18n';

interface Answer { raw: string; cut: boolean; model: string; askedAi: boolean; reply: string; korean: string; entries: string[]; escalate: boolean; reason: string }
interface Row { question: string; answer: Answer | null }
interface Props { language: Language; previewMode?: boolean }

const MAX_QUESTIONS = 200;
const MAX_TEXT = 1000;
// Nothing after these can work either: the calls of the day are used up, the AI is switched off, or the login ended.
const STOPS = ['LLM_DAILY_LIMIT', 'LLM_DISABLED', 'ADMIN_REQUIRED'] as const;
type Stop = (typeof STOPS)[number];
const COPY = {
  ko: { title: '봇에게 물어보기', hint: '지어낸 질문을 한 줄에 하나씩 적으면, 왓츠앱 상담의 첫 글일 때 봇이 할 답을 미리 볼 수 있습니다. 손님에게 보내지 않고, 담당자 알림도 가지 않습니다. 질문 하나에 약 3원이 듭니다. 진짜 손님 글은 넣지 마세요.', label: '지어낸 질문', ask: '물어보기', stop: '멈추기', limit: `한 번에 ${MAX_QUESTIONS}개, 한 줄에 ${MAX_TEXT}자까지 물어볼 수 있습니다.`, progress: (all: number, done: number, failed: number) => `${all}개 중 ${done}개 답함${failed ? ` · ${failed}개 실패` : ''}`, failed: 'AI의 답을 받지 못했습니다. 봇의 판단이 아닙니다.', tells: '담당자 확인이 필요한 답', alone: '봇이 혼자 답함', noAi: 'AI에 보내지 않음', picked: '고른 답', cut: '답이 잘림', original: '답의 원문', LLM_DAILY_LIMIT: '오늘 시험할 수 있는 횟수를 다 써서 멈췄습니다. 손님 봇의 횟수와는 따로 셉니다.', LLM_DISABLED: 'AI 사용이 꺼져 있어 멈췄습니다.', ADMIN_REQUIRED: '로그인이 끝나 멈췄습니다. 다시 로그인해 주세요.' },
  en: { title: 'Ask the bot', hint: 'Write made-up questions, one on each line, to see what the bot would answer when it is the first message of a WhatsApp consultation. Nothing goes to a guest and the team is not alerted. One question costs about 3 won. Do not enter real guest messages.', label: 'Made-up questions', ask: 'Ask', stop: 'Stop', limit: `Up to ${MAX_QUESTIONS} questions at a time, ${MAX_TEXT} characters each.`, progress: (all: number, done: number, failed: number) => `${done} of ${all} answered${failed ? ` · ${failed} failed` : ''}`, failed: 'No answer came from the AI. This is not the judgement of the bot.', tells: 'The team has to look at it', alone: 'The bot answers alone', noAi: 'Not sent to the AI', picked: 'Picked', cut: 'answer cut off', original: 'Original answer', LLM_DAILY_LIMIT: 'Stopped: the test calls of today are used up. They are counted apart from the bot for guests.', LLM_DISABLED: 'Stopped: the AI is switched off.', ADMIN_REQUIRED: 'Stopped: your login has ended. Please sign in again.' },
  ja: { title: 'ボットに聞いてみる', hint: '架空の質問を1行に1つずつ書くと、WhatsApp相談の最初の文だった場合のボットの答えを確認できます。お客様には送信されず、担当者への通知もありません。質問1つにつき約3ウォンかかります。実際のお客様の文章は入力しないでください。', label: '架空の質問', ask: '聞いてみる', stop: '止める', limit: `一度に${MAX_QUESTIONS}件、1行${MAX_TEXT}文字までです。`, progress: (all: number, done: number, failed: number) => `${all}件中${done}件回答${failed ? ` · ${failed}件失敗` : ''}`, failed: 'AIの答えを受け取れませんでした。ボットの判断ではありません。', tells: '担当者の確認が必要な答え', alone: 'ボットだけで回答', noAi: 'AIに送信しない', picked: '選んだ答え', cut: '答えが途切れた', original: '答えの原文', LLM_DAILY_LIMIT: '本日の試験回数を使い切ったため停止しました。お客様用ボットの回数とは別に数えます。', LLM_DISABLED: 'AIの使用がオフのため停止しました。', ADMIN_REQUIRED: 'ログインが切れたため停止しました。もう一度ログインしてください。' },
  zh: { title: '试问机器人', hint: '每行写一个虚构的问题，即可预览它作为 WhatsApp 咨询第一条消息时机器人的回答。不会发送给客人，也不会提醒工作人员。每个问题约花费3韩元。请勿输入真实客人的消息。', label: '虚构的问题', ask: '提问', stop: '停止', limit: `一次最多${MAX_QUESTIONS}个问题，每行最多${MAX_TEXT}字。`, progress: (all: number, done: number, failed: number) => `已回答 ${done}/${all}${failed ? ` · 失败 ${failed}` : ''}`, failed: '未收到AI的回答。这不是机器人的判断。', tells: '需要工作人员确认的回答', alone: '机器人单独回答', noAi: '未发送给AI', picked: '所选答案', cut: '回答被截断', original: '回答原文', LLM_DAILY_LIMIT: '今天的测试次数已用完，已停止。与客人机器人的次数分开计算。', LLM_DISABLED: 'AI已关闭，已停止。', ADMIN_REQUIRED: '登录已失效，已停止。请重新登录。' },
};
const isAnswer = (value: unknown): value is Answer => {
  const data = value as Answer | null;
  return !!data && typeof data.reply === 'string' && typeof data.korean === 'string' && typeof data.raw === 'string' && typeof data.model === 'string' && typeof data.reason === 'string'
    && typeof data.escalate === 'boolean' && typeof data.cut === 'boolean' && typeof data.askedAi === 'boolean' && Array.isArray(data.entries);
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
  const [stopped, setStopped] = useState<Stop | null>(null);
  const questions = text.split('\n').map(line => line.trim()).filter(Boolean);
  const tooMany = questions.length > MAX_QUESTIONS || questions.some(question => question.length > MAX_TEXT);
  const answered = rows.filter(row => row.answer).length;

  useEffect(() => () => running.current?.abort(), []);

  async function ask() {
    if (!user || busy || !questions.length || tooMany) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true); setRows([]); setStopped(null); setTotal(questions.length);
    for (const question of questions) {
      let answer: Answer | null = null;
      let stop: Stop | undefined;
      try {
        const response = await fetch('/api/admin-bot-tryout', { method: 'POST', cache: 'no-store', signal: controller.signal,
          headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ question }) });
        const body = await response.json();
        if (response.ok && body.ok && isAnswer(body.data)) answer = body.data;
        else stop = STOPS.find(code => code === body?.code);
      } catch { /* shown as failed */ }
      if (controller.signal.aborted) break;
      setRows(list => [...list, { question, answer }]);
      if (stop) { setStopped(stop); break; }
    }
    if (running.current === controller) { running.current = null; setBusy(false); }
  }

  if (previewMode) return null;
  return (
    <section aria-labelledby="bot-tryout-title" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <h3 id="bot-tryout-title" className="text-base font-bold text-slate-100">{copy.title}</h3>
      <p id="bot-tryout-hint" className="mt-1 text-sm text-slate-300">{copy.hint}</p>
      <textarea value={text} onChange={event => setText(event.target.value)} disabled={busy} rows={4} aria-label={copy.label} aria-describedby="bot-tryout-hint"
        className="mt-3 w-full rounded-xl border border-white/20 bg-transparent p-3 text-base text-slate-100" />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !user || !questions.length || tooMany} onClick={() => void ask()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-60">{copy.ask}</button>
        {busy && <button type="button" onClick={() => { running.current?.abort(); running.current = null; setBusy(false); }}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10">{copy.stop}</button>}
        <p aria-live="polite" className="text-sm text-slate-300">{tooMany ? copy.limit : total > 0 ? copy.progress(total, answered, rows.length - answered) : ''}</p>
      </div>
      {stopped && <p role="alert" className="mt-2 text-sm text-amber-200">{copy[stopped]}</p>}
      {rows.length > 0 && (
        <ol className="mt-3 grid gap-3">
          {rows.map(({ question, answer }, index) => (
            <li key={index} className="min-w-0 rounded-xl border border-white/10 p-3 [overflow-wrap:anywhere]">
              <p className="whitespace-pre-wrap break-words text-[15px] font-semibold text-slate-100">{index + 1}. {question}</p>
              {!answer ? <p className="mt-1 text-sm text-amber-200">{copy.failed}</p> : (
                <>
                  <p className="mt-1 break-words text-[13px] text-slate-400">
                    {answer.escalate ? `${copy.tells}${answer.reason ? ` (${answer.reason})` : ''}` : copy.alone} · {answer.askedAi ? `${copy.picked}: ${answer.raw || '-'}${answer.cut ? ` (${copy.cut})` : ''} · ${answer.model}` : copy.noAi}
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
