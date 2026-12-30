/**
 * /messages/:chatId — 예약한 손님의 메신저 (운영자 2026-12-29 "앱에다가 그냥 메신저 만들까"). 서버는 api/booking-chat.js.
 *
 * 여는 길 셋: 내 예약의 단추(location.state.bookingID), 예약 관리 화면의 단추(이미 쿠키를 받고 온다), 답장 알림 메일(#t=, 읽고 바로 주소에서 지운다).
 * 열리면 주소는 /messages/<대화 번호> 로 바뀐다. 이 번호만으로는 아무도 열 수 없다.
 * 화면은 늘 한 장이다: 위에 지금 누가 답하는지, 가운데 대화, 아래 쓰는 칸. 보고 있을 때만 8초마다 새 글을 묻는다.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bell, MessageCircle, Send } from 'lucide-react';
import { AuthRequired } from '@/components/AuthRequired';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import type { Language } from '@/i18n';
import { bookingChat, type ChatAction, type ChatMessage, type ChatProof, type ChatResult, type ChatView } from '@/lib/bookingChat';
import { whatsappUrl } from '@/lib/contact';
import { askForPhone, currentPhone, phoneAlertsSupported } from '@/lib/phoneAddress';
import { BOOKING_CHAT_COPY } from './bookingChatCopy';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-booking-chat.css';

const POLL_MS = 8000;
const LOCALE: Record<Language, string> = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' };
type Phase = 'opening' | 'ready' | 'denied' | 'closed' | 'failed';
/** 보내는 중이거나 못 보낸 것. texts 를 차례로 보내고, person 이면 그다음에 사람을 부른다. */
type Draft = { since: number; texts: string[]; person: boolean; failed: boolean };
const MAX_TEXT = 2000;

/** 메일 링크의 열쇠. 주소에 들어 있는 동안만 읽는다. */
function readToken(): string {
  const found = /(?:^#|&)t=([^&]+)/.exec(window.location.hash || '');
  try { return found ? decodeURIComponent(found[1]) : ''; } catch { return ''; } // 깨진 주소 = 열쇠 없음
}
function takeProof(chatId: string | undefined, state: unknown): ChatProof | null {
  const token = readToken();
  if (token) return { chatToken: token };
  const bookingID = (state as { bookingID?: unknown } | null)?.bookingID;
  if (typeof bookingID === 'string' && bookingID) return { bookingID };
  return chatId ? { chatId } : null;
}
const looking = () => document.visibilityState === 'visible';

export default function BookingChatPage() {
  const { language } = useLanguage();
  const { chatId } = useParams();
  const { state } = useLocation();
  const { user, loading } = useAuth();
  const copy = BOOKING_CHAT_COPY[language];
  // 첫 그림에서 한 번만 읽는다: 아래에서 주소를 바꾼 뒤에도 같은 증명을 쓴다.
  const [proof, setProof] = useState(() => takeProof(chatId, state));
  const [denied, setDenied] = useState(!proof);
  // 메일 링크의 열쇠는 이 화면만 갖는다. 서버에 묻기 전에 주소에서 지우고, 탭의 기록에도 남기지 않는다: 새로 고친 다른 사람이 이어 쓰지 못한다.
  useLayoutEffect(() => { if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname); }, []);
  // 열렸거나 로그인한 사람이 바뀌면 열쇠를 버린다. 그 뒤에는 서버가 쿠키와 지금 로그인으로 정한다: 다른 탭에서 계정을 바꾼 사람에게 앞 손님의 대화가 열리지 않는다.
  const dropKey = useCallback((opened = '') => setProof((old) => (old && 'chatToken' in old ? opened || chatId ? { chatId: opened || chatId! } : null : old)), [chatId]);
  const who = loading ? null : user?.uid || '';
  const [seenWho, setSeenWho] = useState(who);
  if (who !== null && who !== seenWho) {
    setSeenWho(who);
    if (seenWho !== null) { dropKey(); setDenied(false); }
  }
  useEffect(() => {
    // 같은 탭에서 메일 링크를 다시 열면 주소의 # 뒤만 바뀐다: 처음부터 다시 연다.
    const again = () => { if (/(?:^#|&)t=/.test(window.location.hash)) window.location.reload(); };
    window.addEventListener('hashchange', again);
    return () => window.removeEventListener('hashchange', again);
  }, []);
  usePageMeta({ title: copy.title, description: copy.title, robots: 'noindex, nofollow' });

  if (denied && proof && !('chatToken' in proof) && !loading && !user) {
    // 회원의 대화인데 로그인이 풀렸다. 로그인하면 아래 화면이 다시 연다.
    return <AuthRequired><Conversation key="signed-in" proof={proof} language={language} onDenied={() => setDenied(true)} onOpened={dropKey} /></AuthRequired>;
  }
  // 누가 로그인했는지 알기 전에는 열지 않는다. 사람이 바뀌면 앞 사람의 화면을 버리고 처음부터 다시 연다.
  if (who === null) return <div className="ec-root booking-chat"><main className="booking-chat-state" aria-live="polite"><p>{copy.opening}</p></main></div>;
  return <Conversation key={who || 'guest'} proof={proof} language={language} onDenied={() => setDenied(true)} onOpened={dropKey} />;
}

function Conversation({ proof, language, onDenied, onOpened }: { proof: ChatProof | null; language: Language; onDenied: () => void; onOpened: (chatId: string) => void }) {
  const copy = BOOKING_CHAT_COPY[language];
  const navigate = useNavigate();
  const { user } = useAuth();
  const [phase, setPhase] = useState<Phase>(proof ? 'opening' : 'denied');
  const [view, setView] = useState<ChatView | null>(null);
  const [offline, setOffline] = useState(false);
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState('');
  const chatId = useRef('');
  const last = useRef({ after: 0, afterId: '', seen: 0, seenIds: [] as string[] });
  const busy = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const take = useCallback((next: ChatView) => {
    chatId.current = next.chatId;
    const cursor = last.current;
    for (const { ts, id, from } of next.messages) {
      if (ts > cursor.after || (ts === cursor.after && id > cursor.afterId)) {
        cursor.after = ts; cursor.afterId = id;
      }
      // 같은 시각의 답장이 두 쪽에 나뉠 수 있다. 실제로 받은 번호만 돌려준다.
      if (from !== 'admin' || ts < cursor.seen) continue;
      if (ts > cursor.seen) { cursor.seen = ts; cursor.seenIds = []; }
      if (!cursor.seenIds.includes(id)) cursor.seenIds.push(id);
    }
    setView((old) => {
      const known = new Map((old ? old.messages : []).map((message) => [message.id, message]));
      next.messages.forEach((message) => known.set(message.id, message));
      return { ...next, messages: [...known.values()].sort((a, b) => a.ts - b.ts) };
    });
  }, []);

  // 회원은 늘 예약 번호로 묻는다: 아직 글이 없는 대화는 대화 번호만으로 어느 예약인지 알 수 없다. 링크로 온 손님은 받은 쿠키와 대화 번호로 묻는다.
  const ask = useCallback((request: ChatAction) => bookingChat(chatId.current && !('bookingID' in proof!) ? { chatId: chatId.current } : proof!, {
    ...request, language, looking: looking(), ...(request.action === 'open' ? {} : last.current),
  }), [language, proof]);

  const refuse = useCallback((result: Extract<ChatResult, { ok: false }>) => {
    if (result.status === 410) setPhase('closed');
    else if (result.status === 401 || result.status === 404) { setPhase('denied'); onDenied(); } else return false;
    return true;
  }, [onDenied]);

  const open = useCallback(async () => {
    if (!proof) return;
    const result = await ask({ action: 'open' });
    if (!result.ok) { if (!refuse(result)) setPhase('failed'); return; }
    // 내 예약에서 왔으면 그 예약 번호는 이 탭에 남는다: 아직 글이 없는 대화도 새로 고침에 다시 열린다.
    window.history.replaceState(window.history.state, '', `/messages/${result.view.chatId}`);
    take(result.view); setPhase('ready'); onOpened(result.view.chatId);
  }, [ask, onOpened, proof, refuse, take]);

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void open();
  }, [open]);

  const poll = useCallback(async () => {
    if (!looking() || busy.current) return;
    const result = await ask({ action: 'poll' });
    if (busy.current) return; // 그 사이 보낸 글의 답이 더 새롭다
    setOffline(!result.ok && result.status === 0);
    if (result.ok) take(result.view); else refuse(result);
  }, [ask, refuse, take]);
  // 담당자의 답장을 받으면 바로 한 번 더 묻는다: 못 받았으면 알림과 메일이 간다.
  const staffId = view?.messages.filter((message) => message.from === 'admin').at(-1)?.id;
  useEffect(() => {
    if (phase !== 'ready' || !staffId) return undefined;
    const soon = window.setTimeout(() => void poll(), 0);
    return () => window.clearTimeout(soon);
  }, [phase, poll, staffId]);

  useEffect(() => {
    if (phase !== 'ready') return undefined;
    const timer = window.setInterval(() => void poll(), POLL_MS);
    const back = () => void poll();
    document.addEventListener('visibilitychange', back);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', back); };
  }, [phase, poll]);

  // 폰 자판이 올라오면 남은 높이만 쓴다: 쓰는 칸이 자판 뒤로 숨지 않는다.
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const seen = window.visualViewport;
    if (!seen) return undefined;
    const fit = () => setHeight(Math.round(seen.height));
    seen.addEventListener('resize', fit);
    return () => seen.removeEventListener('resize', fit);
  }, []);

  const messages = view ? view.messages : [];
  const count = messages.length;
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [count, draft, phase, height]);

  // 끊겨서 답을 못 받았을 뿐 저장된 것은 대화에 이미 들어와 있다: 못 보낸 것으로 또 보이지 않는다.
  const left = draft && draft.failed ? {
    ...draft,
    texts: draft.texts.filter((words) => !messages.some((message) => message.from === 'customer' && message.ts > draft.since && message.text === words)),
    person: draft.person && view?.turn === 'ai',
  } : draft;
  const unsent = left && (left.texts.length || left.person) ? left : null;

  async function submit(value: string, person = false) {
    if (busy.current) return;
    const words = value.trim();
    const lost = unsent?.failed ? unsent : null;
    // 못 보낸 것은 다음에 누른 것과 함께 간다. 새 글을 쓰든 "사람과 이야기하기"를 누르든 앞의 글이 조용히 사라지지 않는다.
    const all = [...(lost ? lost.texts : []), ...(words ? [words] : [])];
    const joined = all.join('\n');
    const now: Draft = { since: last.current.after, texts: joined.length > MAX_TEXT ? all : [joined].filter(Boolean), person: person || Boolean(lost?.person), failed: false };
    if (!now.texts.length && !now.person) return;
    busy.current = true;
    setNotice(''); setText('');
    if (field.current) field.current.style.height = '';
    let result: ChatResult | null = null;
    let rest = now;
    while (rest.texts.length || rest.person) {
      setDraft(rest);
      const [first, ...later] = rest.texts;
      result = await ask(first ? { action: 'send', text: first } : { action: 'person' });
      if (!result.ok) break;
      take(result.view);
      rest = { ...rest, since: last.current.after, texts: later, person: first ? rest.person : false };
    }
    busy.current = false;
    if (!result) return;
    setOffline(!result.ok && result.status === 0);
    if (result.ok) { setDraft(null); return; }
    if (refuse(result)) return;
    if (result.status === 429) setNotice(copy.tooMany);
    setDraft({ ...rest, failed: true });
  }
  const onSubmit = (event: FormEvent) => { event.preventDefault(); void submit(text); };
  const onKey = (event: KeyboardEvent) => {
    // 넓은 화면에서만 Enter 로 보낸다. 폰의 Enter 는 줄 바꾸기다. 한글과 일본어를 고르는 중의 Enter 도 보내지 않는다.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || !window.matchMedia('(hover: hover)').matches) return;
    event.preventDefault(); void submit(text);
  };

  const day = (ms: number) => new Date(ms).toLocaleDateString(LOCALE[language], { month: 'long', day: 'numeric', weekday: 'short' });
  const time = (ms: number) => new Date(ms).toLocaleTimeString(LOCALE[language], { hour: '2-digit', minute: '2-digit' });
  const leave = () => { if (window.history.length > 1) navigate(-1); else navigate(user ? '/my-plans' : '/'); };

  return (
    <div className="ec-root booking-chat" data-phase={phase} style={height ? { '--booking-chat-height': `${height}px` } as CSSProperties : undefined}>
      <header className="booking-chat-top">
        <button type="button" className="booking-chat-icon" aria-label={copy.back} onClick={leave}><ArrowLeft aria-hidden size={22} /></button>
        <div className="booking-chat-name">
          <h1>CocoTrip</h1>
          {view && <p>{[tripDay(view.trip.date, language), view.trip.service].filter(Boolean).join(' · ')}</p>}
        </div>
      </header>

      {phase !== 'ready' || !view ? (
        <main className="booking-chat-state" aria-live="polite">
          <p>{phase === 'denied' ? copy.denied : phase === 'closed' ? copy.closed : phase === 'failed' ? copy.failed : copy.opening}</p>
          {phase === 'failed' && <button type="button" className="booking-chat-button" onClick={() => { setPhase('opening'); void open(); }}>{copy.reopen}</button>}
          {phase !== 'opening' && <a className="booking-chat-button booking-chat-button--plain" href={whatsappUrl()} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden size={18} />{copy.whatsapp}</a>}
        </main>
      ) : (
        <main className="booking-chat-main">
          <div className="booking-chat-turn" data-turn={view.turn} role="status">
            <p><strong>{view.turn === 'staff' ? copy.staffTurn : view.turn === 'waiting' ? copy.waitTurn : copy.aiTurn}</strong>{view.turn !== 'ai' && <span>{copy.staffHours}</span>}</p>
            {view.turn === 'ai' && <button type="button" disabled={Boolean(unsent && !unsent.failed)} onClick={() => void submit('', true)}>{copy.person}</button>}
          </div>

          <div ref={log} className="booking-chat-log" role="log" aria-label={copy.title} aria-live="polite" tabIndex={0}>
            {!messages.length && !unsent && (
              <div className="booking-chat-hello">
                <h2>{copy.hello}</h2>
                <p>{copy.helloHint}</p>
                {copy.quick.map((question) => <button key={question} type="button" onClick={() => void submit(question)}>{question}</button>)}
              </div>
            )}
            {messages.map((message, index) => (
              <Row key={message.id} message={message} label={message.from === 'admin' ? copy.staff : copy.ai} time={time(message.ts)}
                day={index === 0 || day(messages[index - 1].ts) !== day(message.ts) ? day(message.ts) : ''}
                again={index > 0 && messages[index - 1].from === message.from} />
            ))}
            {unsent && (
              <div className="booking-chat-row" data-from="customer">
                <p className="booking-chat-bubble">{unsent.texts.join('\n') || copy.person}</p>
                {unsent.failed
                  ? <button type="button" className="booking-chat-again" onClick={() => void submit('')}>{copy.notSent}. {copy.retry}</button>
                  : <span className="booking-chat-time">{copy.sending}</span>}
              </div>
            )}
          </div>

          <div className="booking-chat-foot">
            {(notice || offline) && <p className="booking-chat-notice" role="alert">{notice || copy.offline}</p>}
            {messages.some((message) => message.from === 'customer') && <AlertRow language={language} phones={view.phones} ask={ask} onChanged={take} />}
            <form className="booking-chat-form" onSubmit={onSubmit}>
              <textarea ref={field} rows={1} value={text} maxLength={2000} aria-label={copy.write} placeholder={copy.write} onKeyDown={onKey}
                onChange={(event) => {
                  setText(event.target.value);
                  event.target.style.height = 'auto';
                  event.target.style.height = `${event.target.scrollHeight}px`;
                }} />
              <button type="submit" aria-label={copy.send} disabled={!text.trim() || Boolean(unsent && !unsent.failed)}><Send aria-hidden size={20} /></button>
            </form>
          </div>
        </main>
      )}
    </div>
  );
}

/** 'YYYY-MM-DD' 는 달력 날짜라 시간대로 밀지 않는다. */
function tripDay(ymd: string, language: Language): string {
  const at = new Date(`${ymd}T00:00:00Z`);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleDateString(LOCALE[language], { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function Row({ message, label, time, day, again }: { message: ChatMessage; label: string; time: string; day: string; again: boolean }) {
  return (
    <>
      {day && <p className="booking-chat-day">{day}</p>}
      <div className="booking-chat-row" data-from={message.from}>
        {message.from !== 'customer' && (!again || day) && <span className="booking-chat-who">{label}</span>}
        <p className="booking-chat-bubble">{message.text}</p>
        <span className="booking-chat-time">{time}</span>
      </div>
    </>
  );
}

/** 답장 알림. 첫 글을 보낸 뒤에만 보인다. 알림을 못 받는 브라우저에는 메일로 알린다는 말만 둔다. */
function AlertRow({ language, phones, ask, onChanged }: {
  language: Language; phones: string[]; ask: (request: ChatAction) => Promise<ChatResult>; onChanged: (view: ChatView) => void;
}) {
  const copy = BOOKING_CHAT_COPY[language];
  const [supported] = useState(phoneAlertsSupported);
  const [phoneId, setPhoneId] = useState('');
  const [blocked, setBlocked] = useState(() => supported && Notification.permission === 'denied');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (supported) currentPhone().then((phone) => setPhoneId(phone ? phone.id : ''), () => {}); }, [supported]);

  if (!supported || blocked) return <p className="booking-chat-alert">{blocked ? copy.alertDenied : copy.mailNote}</p>;
  const on = Boolean(phoneId) && phones.includes(phoneId);
  const change = async () => {
    setBusy(true); setFailed(false);
    try {
      const phone = on ? await currentPhone() : await askForPhone((permission) => setBlocked(permission === 'denied'));
      const result = phone && await ask({ action: 'alerts', on: !on, phone: { endpoint: phone.endpoint, keys: phone.keys } });
      if (result && result.ok) { onChanged(result.view); setPhoneId((await currentPhone())?.id || ''); } else setFailed(Notification.permission !== 'default');
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  return (
    <div className="booking-chat-alert">
      <Bell aria-hidden size={18} />
      <span role="status">{failed ? copy.alertFailed : on ? copy.alertIsOn : copy.alertAsk}</span>
      <button type="button" disabled={busy} onClick={() => void change()}>{on ? copy.alertOff : copy.alertOn}</button>
    </div>
  );
}
