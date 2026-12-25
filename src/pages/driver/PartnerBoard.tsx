/**
 * PartnerBoard — 초대한 사장님이 자기 배차를 올리고 답을 보는 화면 (2026-12-25, /driver 안).
 * 기사님 번호와 카카오톡 글(링크)은 서버에도 폰에도 적어 두지 않는다. 화면을 열어 둔 동안에만 들고 있다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { askServer, clock, day, koreanDate, koreanTime, minutesLeft, newKey, wholeNumber } from './driverText';
import { SmallSign, Step } from './driverUi';

type State = 'sent' | 'accepted' | 'rejected' | 'locked' | 'expired' | 'cancelled';
type StepKey = 'go' | 'here' | 'aboard' | 'done';
/** 기사님이 누르는 차례와, 사장님 화면의 제목 */
const STEPS: [StepKey, string, string][] = [['go', '출발했어요', '출발했어요'], ['here', '타는 곳에 왔어요', '타는 곳에 왔어요'], ['aboard', '손님을 태웠어요', '손님을 태웠어요'], ['done', '운행이 끝났어요', '운행을 끝냈어요']];
interface Trip { to: string; from: string; pickup: string; dropoff: string; date: string; time: string; pax: number; payKrw: number; payWhen: string; carrier: string }
interface Dispatch extends Trip { id: string; state: State; driverName: string; memberId: string; sentAtMs: number; expiresAtMs: number; openedAtMs: number; alerted: boolean; steps?: Partial<Record<StepKey, number>>; over: boolean }
interface Driver { id: string; name: string; joined: boolean }
interface Board { account: string; company: string; drivers: Driver[]; dispatches: Dispatch[] }

const ERRORS: Record<string, string> = {
  INVALID_AREA: '지역을 알아보지 못했어요. "강릉", "서울 명동", "인천공항"처럼 시나 군 이름을 넣어 적어 주세요.',
  INVALID_ADDRESS: '타는 곳과 내리는 곳의 정확한 주소를 적어 주세요.',
  NO_GUEST_CONTACT: '전화번호와 이메일은 적을 수 없어요. 수락한 기사님께 직접 알려 주세요. 동과 호수는 "101동 1203호"처럼 적어 주세요.',
  SAME_RIDE: '날짜와 시간, 주소가 같은 배차가 아직 살아 있어요. 목록에서 확인해 주세요. 차가 두 대면 타는 곳에 "2호차"라고 적어 주세요.',
  INVALID_DATE: '날짜를 오늘부터 1년 안에서 골라 주세요.',
  INVALID_TIME: '시간을 다시 봐 주세요. 이미 지난 때예요.',
  INVALID_PAX: '인원을 모두 더해 숫자 하나로 적어 주세요. 1명에서 60명까지예요.',
  PAY_REQUIRED: '받는 금액을 1만원에서 1,000만원 사이의 숫자로 적어 주세요. 점은 빼 주세요.',
  INVALID_DRIVER: '기사님 이름만 적어 주세요. 번호는 아래 칸에 적어 주세요.',
  DRIVER_PHONE_REQUIRED: '기사님 휴대폰 번호를 010부터 끝까지 적어 주세요.',
  RENTAL_NOT_GUEST: '외국인 손님 이름으로 빌린 렌터카인지 확인하고 체크해 주세요.',
  NOT_SAME_COMPANY: '차와 기사님이 같은 회사에서 나오는지 확인하고 체크해 주세요.',
  STILL_LIVE: '이 운행으로 올린 배차가 아직 살아 있어요. 목록에서 그 배차를 먼저 취소해 주세요. 다른 운행이면 새 배차로 올려 주세요.',
  ACCOUNT_CHANGED: '초대가 바뀌었어요. 화면을 다시 열어 주세요.',
  ALREADY_SENT: '앞에 누른 배차가 이미 올라갔어요. 목록에서 확인해 주세요.',
  USE_MEMBER: '초대된 기사님은 위의 단추에서 골라 주세요. 이름만 같은 다른 분이면 이름 뒤에 구분을 붙여 주세요.',
  REMOVED_DRIVER: '초대가 지워진 기사님이에요. 운영자에게 물어봐 주세요. 이름만 같은 다른 분이면 이름 뒤에 구분을 붙여 주세요.',
  SIMILAR_DRIVER: '초대한 적 있는 기사님과 이름이 비슷해요. 다른 분이면 아래에 체크해 주세요. 그분이면 단추로 고르고, 단추가 없으면 초대가 지워진 분이라 보낼 수 없어요.',
  CHECK_REMOVED: '초대가 지워진 기사님이 있어요. 그분께는 보낼 수 없어요. 그분이 아니면 아래에 체크해 주세요.',
  MEMBER_CHANGED: '그 사이 기사님 명단이 바뀌었어요. 기사님을 다시 골라 주세요.',
  TOO_MANY: '답을 기다리는 배차가 너무 많아요. 답이 온 뒤에 올려 주세요.',
  ALREADY_CLOSED: '이미 닫힌 배차예요.',
};
const errorText = (err: unknown) => ERRORS[(err as Error).message] || '보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.';
const STATUS: Record<State, [string, string]> = {
  sent: ['기다리는 중', 'open'], accepted: ['수락했어요', 'accepted'], rejected: ['이번엔 어렵대요', 'no'],
  locked: ['링크가 잠겼어요', 'no'], expired: ['시간이 지났어요', 'no'], cancelled: ['취소했어요', 'no'],
};

/** onFull = 올리기나 자세히 보기처럼 화면 하나를 다 쓰는 중. 그동안 바깥은 알림 안내를 감춘다. onGone = 초대나 로그인이 없어졌다 */
export function PartnerBoard({ onFull, onGone }: { onFull: (full: boolean) => void; onGone: () => unknown }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<{ form: Partial<Dispatch> } | { id: string } | null>(null);
  const [sent, setSent] = useState<Record<string, { text: string; phone: string; untilMs: number }>>({}); // 이 화면에서 올린 것만. 화면을 닫으면, 열어 두어도 운행 다음 날이면 없어진다
  const account = useRef(''); // 지금 화면의 초대
  const turn = useRef({ asked: 0, shown: 0 }); // 늦게 온 앞 목록이 나중 상태를 덮지 않게
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  const load = useCallback(async () => {
    const mine = ++turn.current.asked;
    try {
      const next = await askServer<Board>('/api/partner-dispatch');
      if (!here.current || mine < turn.current.shown) return;
      turn.current.shown = mine;
      // 다른 회사로 다시 초대됐다. 쓰던 것과 앞 회사 것을 남기지 않는다
      if (account.current && next.account !== account.current) { setView(null); setSent({}); onFull(false); }
      account.current = next.account;
      setBoard(next); setFailed(false);
    } catch (err) {
      if (!here.current || mine < turn.current.shown) return;
      if (['OFF', 'NOT_INVITED', 'AUTH_FAILED'].includes((err as Error).message)) { setSent({}); onGone(); return; }
      setFailed(true);
    }
  }, [onFull, onGone]);
  useEffect(() => {
    const read = () => {
      setSent((now) => { const kept = Object.entries(now).filter(([, one]) => one.untilMs > Date.now()); return kept.length < Object.keys(now).length ? Object.fromEntries(kept) : now; }); // 인터넷이 끊겨 있어도 버린다
      if (document.visibilityState === 'visible') void load();
    };
    const first = window.setTimeout(read, 0);
    const timer = window.setInterval(read, 30_000);
    document.addEventListener('visibilitychange', read);
    return () => { window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [load]);
  const go = (next: typeof view) => { setView(next); onFull(!!next); window.scrollTo(0, 0); };

  if (!board) return failed ? <><h1>불러오지 못했어요</h1><button type="button" className="dh-go" onClick={() => void load()}>다시 불러오기</button></> : <p className="dh-note" role="status">올린 배차를 불러오는 중이에요.</p>;

  const stale = failed && <p className="dh-err" role="status">지금 상태를 확인하지 못했어요. 아래는 마지막으로 본 내용이에요.</p>;
  if (view && 'form' in view) {
    return (
      <PartnerForm account={board.account} start={view.form} drivers={board.drivers} recent={board.dispatches.filter((one) => !one.memberId).map((one) => one.driverName)} onStale={load} onBack={() => go(null)} onSent={async (made, phone, date) => {
        if (!here.current || account.current !== board.account) return; // 답을 기다리는 사이 로그아웃했거나 다른 회사로 바뀌었다
        setSent((now) => ({ ...now, [made.id]: { text: made.text, phone, untilMs: Date.parse(`${date}T00:00:00+09:00`) + 2 * 86_400_000 } }));
        await load();
        go({ id: made.id });
      }} />
    );
  }
  const picked = view && 'id' in view ? board.dispatches.find((one) => one.id === view.id) : undefined;
  if (picked) {
    const note = sent[picked.id];
    return <>{stale}<PartnerDetail key={`${picked.id}:${picked.state}`} one={picked} text={note?.text || ''} phone={note?.phone || ''}
      onBack={() => go(null)} onAgain={() => go({ form: picked })} onChanged={load}
      onCancelled={() => {
        turn.current.shown = turn.current.asked + 1; // 취소 전에 물은 목록은 버린다
        turn.current.asked += 1;
        setBoard((now) => now && { ...now, dispatches: now.dispatches.map((one) => (one.id === picked.id ? { ...one, state: 'cancelled' } : one)) });
      }} /></>;
  }

  const now = board.dispatches.filter((one) => !one.over && one.state !== 'cancelled');
  const past = board.dispatches.filter((one) => !now.includes(one)).slice(0, 20);
  const waiting = now.filter((one) => one.state === 'sent').length;
  const silent = now.filter((one) => one.state === 'expired').length;
  return (
    <>
      {stale}
      <h1>{now.length ? `올린 배차 ${now.length}건` : '올린 배차가 없어요'}</h1>
      <p className="dh-note">{waiting ? `${waiting}건은 아직 답이 없어요.` : silent ? `${silent}건은 답이 없이 닫혔어요.` : now.length ? '모두 답이 왔어요.' : '차와 기사님이 같은 회사에서 나오는 일만 올려 주세요.'}</p>
      <button type="button" className="dh-go" onClick={() => go({ form: {} })}>새 배차 올리기</button>
      {now.length > 0 && (
        <ul className="dh-list">
          {now.map((one) => (
            <li key={one.id}>
              <button type="button" onClick={() => go({ id: one.id })}>
                <SmallSign to={one.to} from={one.from} />
                <span className="dh-when"><b>{day(one.date)}<br />{clock(one.time)}</b><em className={STATUS[one.state][1]}>{one.driverName} 님<br />{(one.state === 'accepted' && STEPS.filter(([key]) => one.steps && one.steps[key]).pop()?.[1]) || STATUS[one.state][0]}</em></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <>
          <h2>지난 배차</h2>
          <p className="dh-note">날짜와 시간만 고치면 돼요. 링크로 보내는 기사님은 번호도 다시 적어 주세요.</p>
          <ul className="dh-list">
            {past.map((one) => (
              <li key={one.id} className="dh-past">
                <SmallSign to={one.to} from={one.from} />
                <button type="button" className="dh-line" aria-label={`${one.from}에서 ${one.to} 다시 올리기`} onClick={() => go({ form: one })}>다시 올리기</button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="dh-note">{board.company}에서 올린 배차만 보여요. 다른 회사 배차는 서로 볼 수 없어요.</p>
    </>
  );
}

function PartnerDetail({ one, text, phone, onBack, onAgain, onChanged, onCancelled }: { one: Dispatch; text: string; phone: string; onBack: () => void; onAgain: () => void; onChanged: () => Promise<void>; onCancelled: () => void }) {
  const [say, setSay] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 20_000); return () => window.clearInterval(timer); }, []);
  const who = `${one.driverName} 기사님`;
  const waiting = one.state === 'sent' && one.expiresAtMs > now;
  const silent = now - one.sentAtMs >= 10 * 60_000;

  const share = async () => {
    setSay('');
    if (navigator.share) {
      try { await navigator.share({ text }); return; } catch (err) { if ((err as Error).name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); setSay('글을 복사했어요. 카카오톡에 붙여 보내 주세요.'); } catch { setSay('아래 글을 길게 눌러 복사해 주세요.'); }
  };
  const cancel = async () => {
    if (!sure) { setSure(true); return; }
    setBusy(true); setSay('');
    try {
      await askServer('/api/partner-dispatch', { action: 'cancel', id: one.id });
      onCancelled(); // 취소는 끝났다. 목록을 다시 읽지 못해도 확정으로 남지 않게 먼저 바꾼다
      void onChanged();
    } catch (err) { setSay(errorText(err)); setSure(false); await onChanged(); } finally { setBusy(false); }
  };

  const steps = one.steps || {};
  const reached = STEPS.filter(([key]) => steps[key]).pop();
  const title: ReactNode = one.state === 'accepted' && reached ? <>{who}이<br />{reached[2]}</> : waiting ? (one.openedAtMs ? <>링크가<br />열렸어요</> : silent ? <>아직 안 열어<br />보셨어요</> : <>답을 기다리고<br />있어요</>)
    : one.state === 'accepted' ? <>배차가<br />확정됐어요</> : one.state === 'cancelled' ? '취소한 배차예요' : one.state === 'rejected' ? '이번엔 어렵대요' : one.state === 'locked' ? '링크가 잠겼어요' : '답할 시간이 지났어요';
  return (
    <>
      <h1>{title}</h1>
      <p className="dh-note">{who}, {day(one.date)} {clock(one.time)} {one.pax}명</p>
      <div className="dh-wide"><SmallSign to={one.to} from={one.from} /></div>
      {waiting && (
        <>
          <ol className="dh-steps">
            {one.alerted ? <Step mark="done" title="알림을 보냈어요" /> : <Step mark={text ? 1 : 'wait'} title="카카오톡으로 보내 주세요"><p>{one.memberId ? '알림을 켠 폰이 없어 알림이 가지 않았어요. 기사님은 배차 바로가기에서 답해요.' : '링크를 보내면 기사님이 눌러 답해요.'}</p></Step>}
            {one.openedAtMs > 0 && <Step mark="done" title="링크가 열렸어요" />}
            {silent && <Step mark="wait" title="10분 동안 답이 없어요" />}
          </ol>
          <p className="dh-note">{minutesLeft(one.expiresAtMs - now)} 뒤에 닫혀요.</p>
          {text ? <pre className="dh-paper">{text}</pre> : <p className="dh-note">보낼 글은 배차를 올린 화면을 열어 둔 동안에만 있어요. 다시 보내려면 취소하고 새로 올려 주세요.</p>}
          {text && <button type="button" className="dh-go" onClick={() => void share()}>카톡으로 보내기</button>}
        </>
      )}
      {one.state === 'accepted' && reached && (
        <>
          <ol className="dh-track">
            {STEPS.map(([key, label]) => <li key={key} className={steps[key] ? (key === reached[0] ? 'now' : 'done') : ''}><span>{label}</span>{steps[key] && <time>{koreanTime(steps[key])}</time>}</li>)}
          </ol>
          <p className="dh-note">기사님이 단추를 눌러 알려 준 시각이에요. 위치는 모으지 않아요.</p>
        </>
      )}
      {one.state === 'accepted' && !reached && <p className="dh-note">손님 이름과 연락처는 기사님께 직접 알려 주세요. 여기에는 적지 않아요.</p>}
      {one.state === 'cancelled' && <p className="dh-note">{one.memberId ? '기사님의 배차 바로가기에 취소됐다고 나와요.' : '기사님이 링크를 열면 취소됐다고 보여요.'} 못 봤을 수 있으니 전화로도 알려 주세요.</p>}
      {one.state === 'locked' && <p className="dh-note">휴대폰 번호가 다섯 번 틀렸어요. 맞는 기사님께 보냈는지 확인해 주세요.</p>}
      {say && <p className="dh-err" role="status">{say}</p>}
      {one.state !== 'accepted' && !waiting && <button type="button" className={one.state === 'cancelled' && phone ? 'dh-line' : 'dh-go'} onClick={onAgain}>다시 올리기</button>}
      {(one.state === 'accepted' || one.state === 'cancelled') && phone && <a className="dh-go" href={`tel:${phone}`}>기사님께 전화하기</a>}
      <div className="dh-foot">
        <button type="button" className="dh-text" onClick={onBack}>목록으로</button>
        {waiting && phone && <a className="dh-text" href={`tel:${phone}`}>전화 걸기</a>}
        {(waiting || (one.state === 'accepted' && !one.over)) && <button type="button" className="dh-text" disabled={busy} onClick={() => void cancel()}>{sure ? '정말 취소하기' : '배차 취소'}</button>}
      </div>
    </>
  );
}

const PAY_WHEN = [['day', '운행한 날'], ['next', '다음 날'], ['month', '그달 말일']] as const;
const CARRIERS = [['rental', '렌터카'], ['bus', '전세버스'], ['taxi', '택시']] as const;

/** 안드로이드 크롬의 연락처 고르기. 고른 한 분의 번호만 받고 어디에도 적어 두지 않는다. 없는 폰에서는 단추가 보이지 않는다. */
interface Contacts { select: (what: string[]) => Promise<{ name?: string[]; tel?: string[] }[]> }
const contacts = () => (navigator as Navigator & { contacts?: Contacts }).contacts;

/** drivers = 초대된 기사님(알림이 가고 바로가기에서 답한다). recent = 링크로 보냈던 기사님의 이름 */
function PartnerForm({ account, start, drivers, recent, onStale, onBack, onSent }: {
  account: string; start: Partial<Dispatch>; drivers: Driver[]; recent: string[]; onStale: () => Promise<void>; onBack: () => void;
  onSent: (made: { id: string; text: string }, phone: string, date: string) => Promise<void>;
}) {
  const again = !!start.to;
  const [trip, setTrip] = useState({
    to: start.to || '', from: start.from || '', pickup: start.pickup || '', dropoff: start.dropoff || '', date: '', time: start.time || '',
    pax: start.pax ? String(start.pax) : '', pay: start.payKrw ? start.payKrw.toLocaleString('ko-KR') : '', payWhen: start.payWhen || 'day', carrier: start.carrier || '',
  });
  const [key] = useState(newKey); // 이 화면에서 몇 번을 눌러도 배차는 하나다
  // 초대된 기사님은 이름이 아니라 단추로 고른다 — 이름만 같은 다른 분께 주소가 가지 않게. 다시 올리는데 초대가 지워졌으면 기사님을 비운다
  const [driver, setDriver] = useState(() => (!start.memberId ? { name: start.driverName || '', phone: '', memberId: '' }
    : { name: '', phone: '', memberId: drivers.some((one) => one.id === start.memberId) ? start.memberId : '' }));
  // 확인은 이 회사 종류와 이 기사님에 대한 것이다. 하나라도 바꾸거나 다시 올리면 새로 확인한다
  const [confirmedFor, setConfirmedFor] = useState('');
  const about = JSON.stringify([trip.carrier, driver.name.trim(), driver.phone.replace(/\D/g, ''), driver.memberId]);
  const confirmed = confirmedFor === about;
  const [error, setError] = useState('');
  // 서버가 초대한 분이 아닌지 확인해 달라고 한 이름과 번호, 그리고 다른 분이라고 확인한 이름과 번호. 이름이나 번호를 바꾸면 새로 확인한다
  const who = JSON.stringify([driver.name.trim(), driver.phone.replace(/\D/g, ''), driver.memberId]);
  const [askedFor, setAskedFor] = useState('');
  const [otherFor, setOtherFor] = useState('');
  const other = otherFor === who;
  const [busy, setBusy] = useState(false);
  const alarm = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error && alarm.current && alarm.current.scrollIntoView) alarm.current.scrollIntoView({ block: 'center' }); }, [error]);
  const set = (key: keyof typeof trip) => (value: string) => { setTrip((now) => ({ ...now, [key]: value })); setError(''); };
  const names = [...new Set(recent)].filter((name) => !drivers.some((one) => one.name === name)).slice(0, 9);
  const member = drivers.find((one) => one.id === driver.memberId);

  const choose = (next: typeof driver) => { setDriver(next); setError(''); };
  const fromContacts = async () => {
    try {
      const [one] = await contacts()!.select(['name', 'tel']);
      if (one) choose({ name: (one.name?.[0] || driver.name).slice(0, 40), phone: (one.tel?.[0] || '').replace(/^\+82\s?/, '0'), memberId: '' });
    } catch { /* 고르지 않고 닫았다 */ }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!trip.carrier) { setError('차와 기사님이 어느 회사인지 골라 주세요.'); return; }
    if (driver.memberId && !member) { setError(ERRORS.MEMBER_CHANGED); return; } // 초대가 지워졌다. 말없이 링크로 바꾸지 않는다
    const { pay, pax, ...rest } = trip;
    const [count, money] = [wholeNumber(pax), wholeNumber(pay)];
    if (Number.isNaN(count) || Number.isNaN(money)) { setError(ERRORS[Number.isNaN(count) ? 'INVALID_PAX' : 'PAY_REQUIRED']); return; }
    setBusy(true); setError('');
    try {
      const person: { name?: string; phone?: string; memberId?: string; other?: boolean } = driver.memberId ? { memberId: driver.memberId } : { name: driver.name.trim(), phone: driver.phone.replace(/\D/g, ''), ...(other ? { other } : {}) };
      const made = await askServer<{ id: string; text: string }>('/api/partner-dispatch', {
        action: 'send', account, key, ...(start.id ? { againOf: start.id } : {}), form: { ...rest, pax: count, payKrw: money, confirmed: confirmed ? trip.carrier : '' }, driver: person,
      });
      await onSent(made, person.phone || '', trip.date);
    } catch (err) { setError(errorText(err)); if (['SIMILAR_DRIVER', 'CHECK_REMOVED'].includes((err as Error).message)) setAskedFor(who); setBusy(false); void onStale(); }
  };
  const text = (key: 'to' | 'from' | 'pickup' | 'dropoff', max: number, hint: string) => (
    <input value={trip[key]} onChange={(e) => set(key)(e.target.value)} maxLength={max} placeholder={hint} autoComplete="off" required />
  );
  const pick = (label: string, key: 'payWhen' | 'carrier', options: readonly (readonly [string, string])[]) => (
    <fieldset className="dh-pick"><legend>{label}</legend><div>
      {options.map(([value, name]) => <label key={value}><input type="radio" name={key} value={value} checked={trip[key] === value} onChange={() => set(key)(value)} /><span>{name}</span></label>)}
    </div></fieldset>
  );

  return (
    <form onSubmit={submit} className="dh-form">
      <h1>{again ? <>날짜를 고르고<br />다시 올려 주세요</> : '표지판을 채워 주세요'}</h1>
      <p className="dh-note">적은 글에서 시와 동네 이름만 골라 보여 드려요. 호텔 이름과 주소는 나오지 않아요.</p>
      <div className="dh-board"><div>
        <label>가는 지역{text('to', 40, '강릉')}</label>
        <label>타는 지역{text('from', 40, '서울역')}</label>
      </div></div>
      <div className="dh-plate">
        <label>날짜<input type="date" value={trip.date} min={koreanDate()} onChange={(e) => set('date')(e.target.value)} required /></label>
        <label>시간<input type="time" value={trip.time} onChange={(e) => set('time')(e.target.value)} required /></label>
        <label>인원<input inputMode="numeric" value={trip.pax} onChange={(e) => set('pax')(e.target.value)} maxLength={20} placeholder="4" required /></label>
      </div>
      <label className="dh-field">기사님이 받는 금액 <small>기름값·통행료 포함</small>
        <input className="dh-won" inputMode="numeric" value={trip.pay} placeholder="원" maxLength={20} onChange={(e) => set('pay')(e.target.value)}
          onFocus={() => { const won = wholeNumber(trip.pay); if (won) set('pay')(String(won)); }} onBlur={() => { const won = wholeNumber(trip.pay); if (won) set('pay')(won.toLocaleString('ko-KR')); }} required />
      </label>
      {pick('언제 드리나요', 'payWhen', PAY_WHEN)}
      {pick('차와 기사님은 어느 회사예요', 'carrier', CARRIERS)}
      <p className="dh-note">차와 기사님이 같은 회사에서 나오는 일만 올릴 수 있어요. 자가용은 안 돼요.</p>
      <label className="dh-field">타는 곳 <small>수락한 기사님께만 보여요</small>{text('pickup', 120, '정확한 주소')}</label>
      <label className="dh-field">내리는 곳 <small>수락한 기사님께만 보여요</small>{text('dropoff', 120, '정확한 주소')}</label>
      {drivers.length + names.length > 0 && (
        <div className="dh-pick" role="group" aria-label="자주 부르는 기사님"><p>자주 부르는 기사님</p><div>
          {drivers.map((one) => <button key={one.id} type="button" className={driver.memberId === one.id ? 'on' : ''} aria-pressed={driver.memberId === one.id} onClick={() => choose({ name: '', phone: '', memberId: driver.memberId === one.id ? '' : one.id })}>{one.name}</button>)}
          {names.map((name) => <button key={`이름 ${name}`} type="button" className={!driver.memberId && driver.name === name ? 'on' : ''} aria-pressed={!driver.memberId && driver.name === name} onClick={() => choose({ name, phone: '', memberId: '' })}>{name}</button>)}
        </div></div>
      )}
      {driver.memberId ? <p className="dh-note" role="status">{member ? `${member.name} 기사님은 배차 바로가기에서 답해요. 번호는 적지 않아도 돼요.` : '이 기사님은 명단에서 빠졌어요. 다시 골라 주세요.'}</p> : (
        <>
          <label className="dh-field">기사님 이름<input value={driver.name} onChange={(e) => choose({ ...driver, name: e.target.value })} maxLength={40} autoComplete="off" required /></label>
          <label className="dh-field">기사님 휴대폰 번호 <small>어디에도 저장하지 않아요</small><input type="tel" value={driver.phone} onChange={(e) => choose({ ...driver, phone: e.target.value })} maxLength={20} autoComplete="off" placeholder="01012345678" required /></label>
          {contacts() && <button type="button" className="dh-line" onClick={() => void fromContacts()}>연락처에서 고르기</button>}
        </>
      )}
      <p className="dh-note">손님 이름과 전화번호는 여기에 적지 마세요. 수락한 기사님께 직접 알려 주세요.</p>
      {trip.carrier && <label className="dh-check"><input type="checkbox" checked={confirmed} onChange={(e) => { setConfirmedFor(e.target.checked ? about : ''); setError(''); }} /><span>{trip.carrier === 'rental' ? '외국인 손님 이름으로 차를 빌렸고, 기사님도 그 회사에서 나와요' : '차와 기사님이 같은 회사에서 나와요'}</span></label>}
      {error && <p className="dh-err" role="alert" ref={alarm}>{error}</p>}
      {askedFor === who && <label className="dh-check"><input type="checkbox" checked={other} onChange={(e) => { setOtherFor(e.target.checked ? who : ''); setError(''); }} /><span>{driver.name.trim()} 님은 초대했던 기사님이 아니라 다른 분이에요</span></label>}
      <button type="submit" className="dh-go" disabled={busy}>{busy ? '보내는 중이에요' : member && member.joined ? '기사님께 알림 보내기' : '배차 올리기'}</button>
      <div className="dh-foot"><button type="button" className="dh-text" onClick={onBack}>목록으로</button></div>
    </form>
  );
}
