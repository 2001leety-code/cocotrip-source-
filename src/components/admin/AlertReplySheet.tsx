import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { GoButton } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { dropTyped, loadGuest, readTyped, sendReply, suggestReply, type AlertGuest, type AlertTarget, type SendResult } from '@/lib/alertReply';
import { isForeign, LANGUAGE_NAMES, missingNumbers, writeInLanguage, type TokenSource } from '@/lib/replyKorean';
import '@/styles/control-glance.css';
import '@/styles/alert-reply.css';

type Phase = 'loading' | 'unread' | 'ready' | 'editing' | 'converting' | 'sending' | SendResult;
/** korean = 손님이 받을 글의 뜻. written = 태윤 님이 한국어로 적은 글(AI 초안이면 빈 글). */
interface Reply { text: string; korean: string; written: string }

const SAID: Partial<Record<Phase, string>> = {
  unknown: '나갔는지 확인하지 못했어요. 두 번 갈 수 있으니 다시 보내지 말고 아래 자세한 화면에서 먼저 봐 주세요.',
  stale: '그사이 새 글이 왔거나 답장이 바뀌었어요. 자세한 화면에서 새 글을 보고 답해 주세요.',
  blocked: '여기서는 보낼 수 없는 글이에요. 자세한 화면에서 까닭을 볼 수 있어요.',
  failed: '못 보냈어요. 손님께 나가지 않았어요. 다시 눌러 주세요.',
};

/**
 * 폰 알림에서 넘어온 답장 한 장: 손님 글, 손님이 받을 뜻, 실제로 나가는 글, 노란 "보내기" 하나.
 * 이 화면을 여는 것만으로는 아무것도 나가지 않는다. 화면에 보인 그 글만, 누른 때에 한 번 나간다.
 */
export function AlertReplySheet({ target, typed, draft, token, onClose }: { target: AlertTarget; typed: string; draft: boolean; token: TokenSource; onClose: () => void }) {
  const id = useId();
  const [phase, setPhase] = useState<Phase>('loading');
  const [guest, setGuest] = useState<AlertGuest | null>(null);
  const [reply, setReply] = useState<Reply>({ text: '', korean: '', written: '' });
  const [korean, setKorean] = useState('');
  const [trouble, setTrouble] = useState('');
  const [copied, setCopied] = useState(false);
  const [fetched, setFetched] = useState(false);
  const requestId = useRef('');
  const live = useRef(true);
  const going = useRef(false);
  const reading = useRef(0);
  const writing = useRef<AbortController | null>(null);

  const convert = useCallback(async (about: AlertGuest, words: string) => {
    writing.current?.abort();
    const mine = new AbortController();
    writing.current = mine;
    setTrouble('');
    setKorean(words);
    const show = (next: Reply) => { if (live.current && writing.current === mine) { requestId.current = crypto.randomUUID(); setReply(next); setPhase('ready'); } };
    if (about.language === 'ko') { show({ text: words, korean: '', written: words }); return; }
    setPhase('converting');
    try {
      const made = await writeInLanguage(token, words, about.language, mine.signal);
      show({ text: made.text, korean: made.korean || '', written: words });
    } catch {
      if (!live.current || writing.current !== mine) return;
      setTrouble('손님 말로 바꾸지 못했어요. 적으신 글은 그대로 있어요.');
      setPhase('editing');
    }
  }, [token]);

  const start = useCallback(async () => {
    const mine = ++reading.current; // 늦게 온 앞의 읽기가 그사이 고친 글을 덮지 않게
    const mineStill = () => live.current && reading.current === mine;
    setPhase('loading');
    setTrouble('');
    setCopied(false);
    try {
      // 적은 글을 먼저 받아 둔다: 손님 글을 못 읽어도 화면에 남고, 모르는 사이에 지워지지 않는다.
      const [about, words] = await Promise.all([loadGuest(token, target), typed ? readTyped(token, typed).then((text) => { if (mineStill()) { setFetched(true); setKorean(text); } return text; }) : '']);
      if (!mineStill()) return;
      setGuest(about);
      if (typed) {
        if (words.trim()) await convert(about, words);
        else { setTrouble('폰에서 적으신 글을 찾지 못했어요. 여기에 다시 적어 주세요.'); setPhase('editing'); }
        return;
      }
      if (!draft || about.channel === 'chat') { setPhase('editing'); return; }
      try {
        const made = await suggestReply(token, target.id, about.channel);
        if (!mineStill()) return;
        requestId.current = crypto.randomUUID();
        setReply({ text: made.text, korean: made.korean, written: '' });
        setKorean(made.korean);
        setPhase('ready');
      } catch {
        if (!mineStill()) return;
        setTrouble('AI 초안을 만들지 못했어요. 한국어로 적으시면 손님 말로 바꿔 드려요.');
        setPhase('editing');
      }
    } catch { if (mineStill()) setPhase('unread'); }
  }, [convert, draft, target, token, typed]);

  useEffect(() => {
    live.current = true;
    const timer = window.setTimeout(() => { void start(); }, 0);
    return () => { live.current = false; window.clearTimeout(timer); writing.current?.abort(); };
  }, [start]);

  const send = async () => {
    if (!guest || going.current || !reply.text) return;
    going.current = true;
    setPhase('sending');
    const result = await sendReply(token, target, guest, reply.text, requestId.current);
    going.current = false;
    if (result === 'sent' && typed) void dropTyped(token, typed);
    if (live.current) setPhase(result);
  };

  const words = korean.trim() !== '' || reply.text !== '';
  const close = () => {
    if (phase === 'sending') return; // 보내는 중에는 닫지 않는다: 결과를 못 보게 된다.
    const waiting = Boolean(typed) && !fetched; // 폰에서 적은 글을 아직 못 받았다
    const copyFirst = phase === 'stale' || phase === 'blocked' || phase === 'unread';
    if (phase !== 'sent' && phase !== 'unknown' && !copied && (words || waiting) && !window.confirm(waiting ? '폰에서 적으신 답을 아직 못 가져왔어요. 손님께 나가지 않았어요. 그만두고 닫을까요?'
      : copyFirst ? '이 답은 나가지 않았어요. 닫으면 지워지니, 쓰시려면 먼저 복사해 주세요. 닫을까요?' : '아직 보내지 않았어요. 이 답을 지우고 닫을까요?')) return;
    if (typed && phase !== 'sent') void dropTyped(token, typed);
    onClose();
  };

  const title = guest?.name ? `${guest.name} 님께 답장` : guest?.channel === 'whatsapp' ? '왓츠앱 손님께 답장' : guest?.channel === 'chat' ? '채팅 손님께 답장' : '손님께 답장';
  const language = guest && guest.language !== 'ko' ? LANGUAGE_NAMES[guest.language] : '한국어';
  const lost = reply.written && reply.korean ? missingNumbers(reply.written, reply.korean) : [];
  const shown = !['loading', 'unread', 'editing', 'converting'].includes(phase);
  const done = phase === 'sent';
  const copyButton = (text: string) => <button type="button" className="cg-button ar-second" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined); }}>{copied ? '복사했어요' : '이 글 복사'}</button>;
  const stuck = phase === 'unknown' || phase === 'stale' || phase === 'blocked';
  return (
    <Sheet title={title} onClose={close}>
      <div className="ar">
        <h2 className="cg-sheet-title">{title}</h2>
        {guest && <div className="ar-guest"><p className="ar-label">손님 글</p><p className="ph-no-capture">{guest.textKo || guest.text || '글이 아닌 것을 보내셨어요.'}</p></div>}
        {phase === 'loading' && <p role="status" className="ar-wait">{draft ? 'AI가 답을 쓰고 있어요' : '적으신 답을 가져오고 있어요'}</p>}
        {phase === 'converting' && <><p className="ar-label">적으신 글</p><p className="ph-no-capture ar-words">{korean}</p><p role="status" className="ar-wait">{language}로 바꾸고 있어요</p></>}
        {phase === 'unread' && (
          <>
            {korean.trim() !== '' && <><p className="ar-label">적으신 글</p><p className="ph-no-capture ar-words">{korean}</p></>}
            <p role="alert" className="ar-trouble">손님 글을 읽지 못했어요. 답은 아직 나가지 않았어요.</p>
            <GoButton onClick={() => { void start(); }}>다시 읽기</GoButton>
            {korean.trim() !== '' && copyButton(korean)}
          </>
        )}
        {trouble && phase === 'editing' && <p role="alert" className="ar-trouble">{trouble}</p>}
        {phase === 'editing' && guest && (
          <>
            <label className="ar-label" htmlFor={`${id}-ko`}>한국어로 적기</label>
            <textarea id={`${id}-ko`} className="ph-no-capture" rows={5} maxLength={2000} value={korean} onChange={(event) => setKorean(event.target.value)} />
            <GoButton disabled={!korean.trim()} onClick={() => { void convert(guest, korean); }}>{guest.language === 'ko' ? '이렇게 쓰기' : `${language}로 바꾸기`}</GoButton>
          </>
        )}
        {shown && (
          <>
            {guest?.language === 'ko' ? null : reply.korean
              ? <><p className="ar-label">손님이 받는 뜻</p><p className="ph-no-capture ar-words">{reply.korean}</p></>
              : <p role="alert" className="ar-trouble">한국어 뜻을 못 옮겼어요. 아래 글을 보고 보내 주세요.</p>}
            {lost.length > 0 && <p role="alert" className="ar-trouble">적으신 숫자가 달라졌을 수 있어요: {lost.join(', ')}</p>}
            <p className="ar-label">{isForeign(reply.text) ? `${language}로 이렇게 나가요` : '이렇게 나가요'}</p>
            <p className="ph-no-capture ar-out">{reply.text}</p>
            {SAID[phase] && <p role="alert" className="ar-trouble">{SAID[phase]}</p>}
            {done ? <p role="status" className="ar-done">보냈어요</p>
              : stuck ? null : <GoButton className="ar-send" busy={phase === 'sending'} onClick={() => { void send(); }}>보내기</GoButton>}
            {(phase === 'stale' || phase === 'blocked') && copyButton(reply.text)}
            {!done && !stuck && <button type="button" className="cg-button ar-second" disabled={phase === 'sending'} onClick={() => { setTrouble(''); setPhase('editing'); }}>한국어로 고치기</button>}
          </>
        )}
        {phase !== 'sending' && <button type="button" className="ar-close" onClick={close}>{done ? '닫기' : '자세한 화면으로'}</button>}
      </div>
    </Sheet>
  );
}
