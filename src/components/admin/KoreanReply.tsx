import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import {
  isForeign, LANGUAGE_NAMES, missingNumbers, rememberKorean, textLanguage, useKorean, useReplyKoreanEnabled, writeInLanguage,
  type Meaning, type ReplyLanguage, type TokenSource,
} from '@/lib/replyKorean';

const BUTTON = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/20 px-4 text-sm font-semibold text-slate-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50';
const KOREAN = 'ph-no-capture whitespace-pre-wrap break-words text-base leading-7 text-slate-50 [overflow-wrap:anywhere] [word-break:keep-all]';

function MeaningText({ meaning, onRetry }: { meaning: Meaning; onRetry: () => void }) {
  if (meaning.state === 'ready') return <p className={KOREAN}>{meaning.korean}</p>;
  if (meaning.state === 'loading') return <p role="status" className="flex items-center gap-2 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />한국어로 옮기는 중이에요</p>;
  return (
    <div role="alert" className="text-sm leading-6 text-amber-100">
      한국어로 옮기지 못했어요. 아래 외국어 글만 있어요.
      <button type="button" className={`${BUTTON} mt-2 flex w-fit`} onClick={onRetry}>다시 옮기기</button>
    </div>
  );
}

/** 이미 오간 글 한 토막: 한국어 전체 뜻이 먼저, 원문은 바로 아래. 한국어 글은 그대로. */
export function KoreanFirst({ text, meaning, onRetry, className }: { text: string; meaning: Meaning; onRetry: () => void; className: string }) {
  if (!isForeign(text)) return <p className={className}>{text}</p>;
  return (
    <>
      <div className="mt-2"><MeaningText meaning={meaning} onRetry={onRetry} /></div>
      <div className="mt-2 border-l-2 border-white/20 pl-3">
        <p className="text-[13px] font-semibold leading-5 text-slate-300">원문</p>
        <p className="ph-no-capture whitespace-pre-wrap break-words text-[13px] leading-6 text-slate-300 [overflow-wrap:anywhere]">{text}</p>
      </div>
    </>
  );
}

/** 짧은 글(메일 제목) 아래에 뜻 한 줄. 꺼져 있거나 한국어면 아무것도 안 보인다. */
export function KoreanLine({ text, token }: { text: string; token: TokenSource | null }) {
  const on = useReplyKoreanEnabled(token);
  const texts = useMemo(() => [text], [text]);
  const { of } = useKorean(texts, on ? token : null, 1200);
  if (!on || !text.trim() || !isForeign(text)) return null;
  const meaning = of(text);
  return <p className="ph-no-capture mt-1.5 text-sm leading-6 text-slate-100">{meaning.state === 'ready' ? `뜻: ${meaning.korean}` : meaning.state === 'loading' ? '뜻을 옮기는 중이에요' : '뜻을 옮기지 못했어요'}</p>;
}

/**
 * 손님께 나갈 글. 한국어 전체 뜻을 먼저 크게 보이고, 실제로 나가는 외국어 글(children = 지금까지의 글 상자)은 접어 둔다.
 * 고치기는 한국어로 한다: 외국어로 바꾼 뒤, 바뀐 글을 다시 한국어로 옮긴 것을 보여 줘서 뜻이 같은지 보게 한다.
 * 저장하거나 보내지 않는다. 스위치가 꺼져 있거나 한국어로 답하는 손님이면 children 만 그린다.
 *
 * 한국어로 쓰는 동안 value 는 아직 옛 글이다. onWriting(true) 인 동안 부르는 쪽은 저장과 발송을 막아야 한다.
 * 다른 손님으로 바뀌는 자리에서는 key 도 손님마다 다르게 준다. 늦게 온 결과가 다른 손님의 칸에 들어가지 않게.
 */
export function KoreanReply({ value, onChange, onWriting, language, disabled, token, children }: {
  value: string; onChange: (text: string) => void; onWriting: (writing: boolean) => void; language?: string | null; disabled: boolean; token: TokenSource | null; children: ReactNode;
}) {
  const id = useId();
  const on = useReplyKoreanEnabled(token);
  const texts = useMemo(() => [value], [value]);
  const { of, retry } = useKorean(texts, on ? token : null, 1200);
  const [editing, setEditing] = useState(false);
  const [korean, setKorean] = useState('');
  const [chosen, setChosen] = useState<ReplyLanguage | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  /** 한국어로 고쳐서 만든 글. value 가 그 글 그대로일 때만 '쓰신 글' 과 견준다. */
  const [showForeign, setShowForeign] = useState(false);
  const [made, setMade] = useState<{ text: string; written: string } | null>(null);

  const empty = !value.trim();
  // 뜻을 보일 일이 없는 때(꺼짐, 한국어로 답하는 손님). 글 상자의 자리는 그대로 두어 쓰는 도중에 커서를 잃지 않게 한다.
  const plain = !on || (empty ? language === 'ko' : !isForeign(value));

  const guess = !empty ? textLanguage(value) : language;
  const written: ReplyLanguage = guess && Object.hasOwn(LANGUAGE_NAMES, guess) ? guess as ReplyLanguage : 'en';
  const target = chosen ? chosen : written;
  const meaning = of(value);
  const writing = empty || editing;
  const mine = made && made.text === value ? made : null;
  const numbers = mine && meaning.korean ? missingNumbers(mine.written, meaning.korean) : [];

  const unsent = !plain && writing && (editing || busy || korean.trim() !== '');
  const latest = useRef({ onChange, onWriting, disabled });
  useEffect(() => { latest.current = { onChange, onWriting, disabled }; });
  useEffect(() => {
    if (!unsent) return;
    latest.current.onWriting(true);
    return () => latest.current.onWriting(false);
  }, [unsent]);
  const asking = useRef<AbortController | null>(null);
  useEffect(() => () => { asking.current?.abort(); asking.current = null; }, []);

  const convert = async () => {
    if (!token || !korean.trim() || asking.current || disabled) return;
    const mineOnly = new AbortController();
    asking.current = mineOnly;
    setBusy(true);
    setFailed(false);
    try {
      const result = await writeInLanguage(token, korean, target, mineOnly.signal);
      if (asking.current !== mineOnly || latest.current.disabled) return;
      if (result.korean) rememberKorean(result.text, result.korean);
      setMade({ text: result.text, written: korean });
      setEditing(false);
      latest.current.onChange(result.text);
    } catch {
      if (asking.current === mineOnly) setFailed(true);
    } finally {
      if (asking.current === mineOnly) { asking.current = null; setBusy(false); }
    }
  };

  return (
    <div className={plain ? undefined : 'mt-3'}>
      {plain ? null : writing ? (
        <>
          <label htmlFor={`${id}-ko`} className="block text-sm font-semibold text-slate-100">한국어로 쓰기</label>
          <textarea id={`${id}-ko`} value={korean} onChange={(event) => setKorean(event.target.value)} disabled={busy || disabled} maxLength={4000} rows={6}
            placeholder="손님께 하실 말씀을 한국어로 적어 주세요"
            className="ph-no-capture mt-1 min-h-32 w-full rounded-xl border border-white/20 bg-black/20 p-3 text-base leading-7 text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className={`${BUTTON} bg-white/10`} disabled={busy || disabled || !korean.trim()} onClick={() => { void convert(); }}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />바꾸는 중</> : `${LANGUAGE_NAMES[target]}로 바꾸기`}
            </button>
            {!empty && <button type="button" className={BUTTON} disabled={busy} onClick={() => setEditing(false)}>그만두기</button>}
            <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-300">손님 말
              <select value={target} disabled={busy} onChange={(event) => setChosen(event.target.value as ReplyLanguage)} className="min-h-[44px] rounded-xl border border-white/20 bg-[#111318] px-2 text-sm text-slate-100">
                {(Object.keys(LANGUAGE_NAMES) as ReplyLanguage[]).map((key) => <option key={key} value={key}>{LANGUAGE_NAMES[key]}</option>)}
              </select>
            </label>
          </div>
          <p className="mt-2 text-[13px] leading-5 text-slate-300">바꾼 글은 바로 나가지 않아요. 뜻을 다시 한국어로 보여 드려요.</p>
          {failed && <p role="alert" className="mt-2 text-sm leading-6 text-amber-100">바꾸지 못했어요. 쓰신 글은 그대로 있어요. 다시 눌러 주세요.</p>}
        </>
      ) : (
        <>
          <p className="text-sm font-semibold text-slate-100">손님이 받는 뜻</p>
          <div className="mt-1 rounded-xl bg-white/[0.06] p-3"><MeaningText meaning={meaning} onRetry={retry} /></div>
          {numbers.length > 0 && <p role="alert" className="mt-2 text-sm font-semibold leading-6 text-amber-100">쓰신 숫자가 달라졌을 수 있어요. 한 번 봐 주세요: {numbers.join(', ')}</p>}
          {mine && (
            <details className="mt-2 text-sm text-slate-300"><summary className="flex min-h-[44px] cursor-pointer items-center gap-1">쓰신 글과 견줘 보기<ChevronRight className="h-4 w-4 transition-transform [[open]>summary>&]:rotate-90" aria-hidden="true" /></summary>
              <p className="ph-no-capture whitespace-pre-wrap break-words leading-6">{mine.written}</p></details>
          )}
          <button type="button" className={`${BUTTON} mt-2`} disabled={disabled || meaning.state === 'loading'}
            onClick={() => { setKorean(mine ? mine.written : meaning.korean ? meaning.korean : ''); setFailed(false); setEditing(true); }}>한국어로 고치기</button>
        </>
      )}
      <details open={plain || showForeign} className={plain ? undefined : 'mt-2 border-t border-white/10'}>
        <summary className={plain ? 'hidden' : 'flex min-h-[44px] cursor-pointer items-center gap-1 text-sm font-semibold text-slate-200'}
          onClick={(event) => { event.preventDefault(); setShowForeign((open) => !open); }}>
          {empty ? '외국어로 직접 쓰기' : `${LANGUAGE_NAMES[written]}로 이렇게 나가요`}
          <ChevronRight className="h-4 w-4 transition-transform [[open]>summary>&]:rotate-90" aria-hidden="true" />
        </summary>
        {children}
      </details>
    </div>
  );
}
