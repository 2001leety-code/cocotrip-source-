import { isForeignText } from '@/lib/adminExternalInboxCopy';
import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import type { Language } from '@/i18n';

interface Gap { id: string; source: 'chat' | 'whatsapp' | 'email' | 'instagram'; createdAtMs: number; text: string; textKo: string; entries: string[] }
interface Gaps { items: Gap[]; more: boolean }
interface Props { language: Language; previewMode?: boolean; previewData?: Gaps }

const COPY = {
  ko: { teach: '봇에게 답 가르치기', title: '봇이 못 답한 질문', hint: '매뉴얼에 답이 없어 담당자에게 넘어간 질문입니다. 자주 나오는 것부터 답을 가르치면 봇이 다음부터 바로 답합니다.', load: '목록 보기', loading: '불러오는 중', failed: '목록을 불러오지 못했습니다.', retry: '다시 불러오기', empty: '못 답한 질문이 없습니다.', emptyRecent: '최근 글에서는 보여 드릴 질문이 없습니다. 더 오래된 글이나 지금 볼 수 없는 글은 빠져 있습니다.', chat: '홈페이지 채팅', whatsapp: 'WhatsApp', email: '메일', instagram: 'Instagram', original: '손님이 쓴 글', noKorean: '한국어 번역이 없습니다.', partly: '일부만 답함', more: '최근 것만 보입니다. 더 오래된 글이나 지금 볼 수 없는 글은 빠져 있습니다.' },
  en: { teach: 'Teach the bot an answer', title: 'Questions the bot could not answer', hint: 'The manual had no answer, so these went to the team. Add an answer to the manual and the bot replies at once.', load: 'Show the list', loading: 'Loading', failed: 'The list could not be loaded.', retry: 'Load again', empty: 'No unanswered questions.', emptyRecent: 'Nothing to show among the recent messages. Older ones, and ones that cannot be shown now, are left out.', chat: 'Website chat', whatsapp: 'WhatsApp', email: 'Email', instagram: 'Instagram', original: 'Original message', noKorean: 'No Korean translation.', partly: 'Answered in part', more: 'Only recent ones are shown. Older ones, and ones that cannot be shown now, are left out.' },
  ja: { teach: 'ボットに答えを教える', title: 'ボットが答えられなかった質問', hint: 'マニュアルに答えがなく、担当者に引き継がれた質問です。マニュアルに答えを足すと、ボットがすぐに答えます。', load: '一覧を見る', loading: '読み込み中', failed: '一覧を読み込めませんでした。', retry: '再読み込み', empty: '答えられなかった質問はありません。', emptyRecent: '最近のメッセージには表示できる質問がありません。古いものや現在表示できないものは含まれていません。', chat: 'サイトのチャット', whatsapp: 'WhatsApp', email: 'メール', instagram: 'Instagram', original: 'お客様の原文', noKorean: '韓国語の翻訳はありません。', partly: '一部のみ回答', more: '最近のもののみ表示しています。古いものや現在表示できないものは含まれていません。' },
  zh: { teach: '教机器人回答', title: '机器人未能回答的问题', hint: '手册中没有答案、已转给工作人员的问题。在手册中补充答案后，机器人就能立即回答。', load: '查看列表', loading: '加载中', failed: '无法加载列表。', retry: '重新加载', empty: '没有未回答的问题。', emptyRecent: '最近的消息中没有可显示的问题。更早的或目前无法显示的消息不包含在内。', chat: '网站聊天', whatsapp: 'WhatsApp', email: '邮件', instagram: 'Instagram', original: '客人原文', noKorean: '没有韩语翻译。', partly: '仅回答了一部分', more: '仅显示最近的问题。更早的或目前无法显示的不包含在内。' },
};
const isGaps = (value: unknown): value is Gaps => {
  const data = value as Gaps | null;
  return !!data && Array.isArray(data.items) && data.items.every(item => typeof item.id === 'string' && typeof item.text === 'string' && typeof item.textKo === 'string'
    && Number.isFinite(item.createdAtMs) && Array.isArray(item.entries));
};

/** Questions to add to the guest manual. Read only; the Korean translation stands above the original. */
export function AdminManualGaps({ language, previewMode = false, previewData }: Props) {
  const { user } = useAuth();
  const copy = COPY[language] || COPY.en;
  const [run, setRun] = useState(0);
  const [state, setState] = useState<{ run: number; data: Gaps | null }>({ run: 0, data: null });
  const data = previewMode ? previewData || null : state.data;
  const loading = !previewMode && run > state.run;
  const failed = !previewMode && run > 0 && !loading && !state.data;

  useEffect(() => {
    if (!run || previewMode || !user) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    let live = true;
    (async () => {
      let loaded: Gaps | null = null;
      try {
        const response = await fetch('/api/admin-manual-gaps', { headers: { Authorization: `Bearer ${await user.getIdToken()}` }, signal: controller.signal, cache: 'no-store' });
        const body = await response.json();
        if (response.ok && body.ok && isGaps(body.data)) loaded = body.data;
      } catch { /* shown as failed */ }
      if (live) setState({ run, data: loaded });
    })();
    return () => { live = false; window.clearTimeout(timer); controller.abort(); };
  }, [run, previewMode, user]);

  return (
    <section aria-labelledby="manual-gaps-title" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <h3 id="manual-gaps-title" className="text-base font-bold text-slate-100">{copy.title}</h3>
      <p className="mt-1 text-sm text-slate-300">{copy.hint}</p>
      {!previewMode && (
        <button type="button" disabled={loading || !user} onClick={() => setRun(value => value + 1)}
          className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-60">
          {loading ? copy.loading : run ? copy.retry : copy.load}
        </button>
      )}
      {!previewMode && <a href="/admin/teach" className="ml-2 mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#ffc917] px-4 py-2 text-sm font-bold text-[#23211f]">{copy.teach}</a>}
      <div aria-live="polite">
        {failed && <p className="mt-3 text-sm text-amber-200">{copy.failed}</p>}
        {data && !loading && !data.items.length && <p className="mt-3 text-sm text-slate-300">{data.more ? copy.emptyRecent : copy.empty}</p>}
      </div>
      {data && data.items.length > 0 && (
        <ul className="mt-3 grid gap-3">
          {data.items.map(item => (
            <li key={`${item.source}-${item.id}`} className="rounded-xl border border-white/10 p-3">
              <p className="text-[13px] text-slate-400">
                {copy[item.source]} · {new Date(item.createdAtMs).toLocaleString(language === 'zh' ? 'zh-CN' : language, { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' })}
                {item.entries.length > 0 && ` · ${copy.partly} (${item.entries.join(', ')})`}
              </p>
              {!item.textKo && !isForeignText(item.text) ? <p className="mt-1 whitespace-pre-wrap break-words text-[15px] text-slate-100">{item.text}</p> : (
                <>
                  <p className={`mt-1 whitespace-pre-wrap break-words text-[15px] ${item.textKo ? 'text-slate-100' : 'text-amber-200'}`}>{item.textKo || copy.noKorean}</p>
                  <p className="mt-2 whitespace-pre-wrap break-words text-[13px] text-slate-400"><span className="font-semibold">{copy.original}: </span>{item.text}</p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {data?.more && data.items.length > 0 && <p className="mt-3 text-[13px] text-slate-400">{copy.more}</p>}
    </section>
  );
}
