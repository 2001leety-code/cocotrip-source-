/**
 * DriverHome — 배차 바로가기 /driver (2026-12-25).
 * 초대한 구글 계정의 기사님이 로그인해 배차 알림을 켜고, 온 배차를 눌러 답한다. 답하는 화면은 그대로 /driver/offer 다.
 * 들어올 수 있는지는 서버만 정한다(api/driver-home.js): 꺼짐, 로그인 전, 초대 안 됨, 개인정보 글에 동의하기 전, 들어옴. 기사님만 보는 화면이라 한국어만 쓴다.
 *
 * 순서가 폰마다 다르다. 아이폰은 홈 화면에 추가한 바로가기 안에서만 알림을 켤 수 있어(iOS 16.4부터) 바로가기를 먼저 만들고,
 * 안드로이드는 로그인하고 알림을 켠 뒤 만든다. 카카오톡 안의 창에서는 구글이 로그인을 막아 밖에서 열어야 한다.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { usePageMeta } from '@/hooks/usePageMeta';
import { usePushSubscription } from '@/hooks/usePushSubscription';
import { authFetch } from '@/lib/authFetch';
import { signInWithGoogle, signOutUser } from '@/lib/firebase-auth';
import { askServer, clock, day, koreanDate, minutesLeft } from '@/pages/driver/driverText';
import { SmallSign, Step } from '@/pages/driver/driverUi';
import { RideCalendar } from '@/pages/driver/RideCalendar';
import { PartnerBoard } from '@/pages/driver/PartnerBoard';
import { Consent } from '@/pages/driver/Consent';
import '@/styles/driver-home.css';

interface Summary { date: string; lastDay: string; time: string; afterShow: boolean; pax: number; from: string; to: string }
interface Offer { id: string; state: 'open' | 'accepted' | 'cancelled'; msLeft: number; summary: Summary; sender?: string }
/** consent = 아직 개인정보 글에 동의하지 않았다. 배차는 오지 않는다 */
type Gate = 'loading' | 'failed' | 'off' | 'login' | 'stranger' | 'other' | { name: string; company?: string; phones: string[]; offers: Offer[]; consent?: undefined } | { name: string; company?: string; consent: { text: string; declined: boolean; code?: boolean } };
interface InstallPrompt extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

const timeOf = ({ time, afterShow }: Summary) => (afterShow ? '공연이 끝난 뒤' : /^\d{2}:\d{2}$/.test(time) ? clock(time) : '시간은 운영자에게');

const ua = () => navigator.userAgent;
const isKakao = () => /KAKAOTALK/i.test(ua());
const isInApp = () => /KAKAOTALK|Instagram|FBAN|FBAV|FB_IAB|Line\/|NAVER\(inapp/i.test(ua());
const isIPhone = () => /iphone|ipad|ipod/i.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1); // 새 아이패드는 맥이라고 적는다
const isShortcut = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
/** 카카오톡 같은 앱 안의 창에서 폰의 브라우저로 넘긴다. 아이폰의 다른 앱은 넘기는 주소가 없어 말로 안내한다. */
const outsideUrl = () => {
  const here = `${window.location.origin}/driver`;
  if (isKakao()) return `kakaotalk://web/openExternal?url=${encodeURIComponent(here)}`;
  return isIPhone() ? '' : `intent://${here.replace(/^https?:\/\//, '')}#Intent;scheme=https;package=com.android.chrome;end`;
};

const Shell = ({ side, children }: { side?: string; children: ReactNode }) => (
  <main className="dh" lang="ko" translate="no">
    <div className="dh-in">
      <p className="dh-top"><img src="/brand/flower-mark-512.png" alt="" width="24" height="24" />CocoTrip{side && <span>{side}</span>}</p>
      {children}
    </div>
  </main>
);

export default function DriverHome() {
  usePageMeta({ title: '배차 | CocoTrip', description: '초대한 기사님이 배차 알림을 받는 화면' });
  const { user, loading } = useAuth();
  // 계정이 바뀌면 화면을 통째로 새로 만든다 — 앞 분의 배차도, 앞 분 이름으로 물어 늦게 온 답도 남지 않는다
  return <Account key={user?.uid || ''} email={user?.email || ''} loading={loading} />;
}

function Account({ email, loading }: { email: string; loading: boolean }) {
  const [gate, setGate] = useState<Gate>('loading');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { phoneId } = usePushSubscription();

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/driver-home');
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok) return setGate(json.data);
      setGate(json.code === 'OFF' ? 'off' : res.status === 401 ? 'login' : json.code === 'NOT_INVITED' ? 'stranger' : json.code === 'OTHER_ACCOUNT' ? 'other' : (now) => (typeof now === 'object' ? now : 'failed'));
    } catch {
      setGate((now) => (typeof now === 'object' ? now : 'failed')); // 터널에서 끊겨도 보던 배차는 남긴다
    }
  }, []);
  // 화면을 다시 볼 때마다, 그리고 보고 있는 동안 1분마다 새 배차를 읽는다
  useEffect(() => {
    if (loading) return undefined;
    const read = () => { if (document.visibilityState === 'visible') void load(); };
    read();
    const timer = window.setInterval(read, 60_000);
    document.addEventListener('visibilitychange', read);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [loading, load]);

  const login = async () => {
    setBusy(true); setError('');
    try { await signInWithGoogle(); } catch { setError('로그인하지 못했어요. 다시 눌러 주세요.'); } finally { setBusy(false); }
  };

  /** 들어온 화면이 없을 때의 로그아웃(꺼진 뒤). 이 브라우저의 로그인 표시와, 앞서 이 폰에서 켠 배차 알림도 함께 지운다 */
  const signOff = async () => {
    setBusy(true); setError('');
    try {
      const res = await authFetch('/api/driver-home', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', phone: await phoneId().catch(() => '') }) });
      if (!res.ok && res.status !== 403) throw new Error('failed');
      await signOutUser();
    } catch { setError('로그아웃하지 못했어요. 다시 눌러 주세요.'); } finally { setBusy(false); }
  };

  if (gate === 'loading') return <Shell><p className="dh-note" role="status">불러오는 중이에요.</p></Shell>;
  if (gate === 'off') return <Shell><h1>아직 열지 않았어요</h1><p className="dh-note">배차는 지금처럼 카카오톡 링크로 보내 드려요.</p>{email && <button type="button" className="dh-text" disabled={busy} onClick={() => void signOff()}>로그아웃</button>}{error && <p className="dh-err" role="alert">{error}</p>}</Shell>;
  if (gate === 'failed') return <Shell><h1>불러오지 못했어요</h1><p className="dh-note">인터넷 연결을 확인하고 다시 눌러 주세요.</p><button type="button" className="dh-go" onClick={() => { setGate('loading'); void load(); }}>다시 불러오기</button></Shell>;
  if (gate === 'stranger') {
    return (
      <Shell>
        <h1>초대한 분만<br />들어올 수 있어요</h1>
        <p className="dh-note">{email} 계정은 명단에 없어요. 운영자에게 이 이메일을 알려 주시거나, 다른 구글 계정으로 들어와 주세요.</p>
        <button type="button" className="dh-go" onClick={() => void signOutUser()}>다른 계정으로 들어오기</button>
      </Shell>
    );
  }
  if (gate === 'other') {
    return (
      <Shell>
        <h1>초대를 다시<br />받아야 해요</h1>
        <p className="dh-note">{email} 주소로 먼저 들어온 분과 구글 계정이 달라요. 운영자에게 초대를 지우고 다시 해 달라고 말해 주세요.</p>
        <button type="button" className="dh-go" onClick={() => void signOutUser()}>다른 계정으로 들어오기</button>
      </Shell>
    );
  }
  if (gate === 'login') return <Login busy={busy} error={error} onLogin={login} />;
  if (gate.consent) {
    return (
      <Shell side={gate.company || (gate.name && `${gate.name} 기사님`)}>
        <Consent {...gate.consent} onDone={load} onLeave={() => void signOff()} />
        {error && <p className="dh-err" role="alert">{error}</p>}
      </Shell>
    );
  }
  return <Home name={gate.name} phones={gate.phones} offers={gate.offers} company={gate.company} onReload={load} />;
}

function Login({ busy, error, onLogin }: { busy: boolean; error: string; onLogin: () => void }) {
  const [skip, setSkip] = useState(false);
  const title = <h1>처음 한 번만<br />켜 두면 돼요</h1>;
  const who = <p className="dh-note">코코트립이 초대한 기사님만 들어올 수 있어요.</p>;
  if (isInApp()) {
    const outside = outsideUrl();
    const browser = isIPhone() ? '사파리' : '크롬';
    return (
      <Shell>
        {title}{who}
        <ol className="dh-steps">
          <Step mark={1} title={`${browser}${isIPhone() ? '로' : '으로'} 열기`}><p>{isKakao() ? '카톡' : '이 앱'} 창에서는 구글 로그인이 안 돼요.</p></Step>
          <Step mark={2} title="구글로 로그인" /><Step mark={3} title="알림 켜기" />
        </ol>
        {outside && <a className="dh-go" href={outside}>{browser}{isIPhone() ? '로' : '으로'} 열기</a>}
        <p className="dh-note">{outside ? '눌러도 안 열리면 ' : ''}화면의 메뉴에서 "다른 브라우저로 열기"를 골라 주세요.</p>
      </Shell>
    );
  }
  if (isIPhone() && !isShortcut() && !skip) {
    return (
      <Shell>
        {title}{who}
        <ol className="dh-steps">
          <Step mark={1} title="공유 단추 누르기"><p>네모에서 화살표가 위로 나온 단추예요. 안 보이면 점 세 개(⋯)를 먼저 눌러 주세요.</p></Step>
          <Step mark={2} title={'"홈 화면에 추가" 고르기'}><p>목록을 아래로 내리면 있어요.</p></Step>
          <Step mark={3} title={'홈 화면의 "배차" 열기'}><p>거기서 로그인하고 알림을 켜요.</p></Step>
        </ol>
        <p className="dh-note">아이폰은 홈 화면에 추가한 바로가기에서만 알림이 와요.</p>
        <button type="button" className="dh-text" onClick={() => setSkip(true)}>알림 없이 배차만 보기</button>
      </Shell>
    );
  }
  return (
    <Shell>
      {title}{who}
      <ol className="dh-steps">
        <Step mark={1} title="구글로 로그인"><p>비밀번호를 새로 만들지 않아요.</p></Step>
        {!skip && <Step mark={2} title="알림 켜기" />}
        {!isIPhone() && <Step mark={3} title="홈 화면에 바로가기 만들기" />}
      </ol>
      {error && <p className="dh-err" role="alert">{error}</p>}
      <button type="button" className="dh-go" disabled={busy} onClick={onLogin}>구글로 로그인</button>
    </Shell>
  );
}

function Home({ name, phones, offers, company, onReload }: { name: string; phones: string[]; offers: Offer[]; company?: string; onReload: () => Promise<void> }) {
  const push = usePushSubscription();
  const { phoneId } = push;
  const saved = phones.join(' '); // 배차 알림을 켠 폰. 서버의 초대 문서에만 있다
  const [alarm, setAlarm] = useState<'loading' | 'on' | 'off'>('loading');
  const [shortcut, setShortcut] = useState(isShortcut);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [say, setSay] = useState('');
  const [busy, setBusy] = useState('');
  const [full, setFull] = useState(false); // 사장님이 올리거나 자세히 보는 중
  const canAlarm = push.state !== 'unsupported';

  useEffect(() => {
    let live = true;
    phoneId().then((id) => { if (live) setAlarm(id && Notification.permission === 'granted' && saved.split(' ').includes(id) ? 'on' : 'off'); }, () => { if (live) setAlarm('off'); });
    return () => { live = false; };
  }, [phoneId, saved]);
  // 이 화면이 뜬 뒤에 온 설치 물음만 쓴다 — 그 전에 잡힌 것은 손님용 앱을 설치하는 물음일 수 있다(ManifestSwitcher)
  useEffect(() => {
    const ready = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPrompt); };
    const done = () => { setPrompt(null); setShortcut(true); };
    window.addEventListener('beforeinstallprompt', ready);
    window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('beforeinstallprompt', ready); window.removeEventListener('appinstalled', done); };
  }, []);

  const run = async (what: string, work: () => Promise<void>, failed: string | ((err: Error) => string)) => {
    if (busy) return;
    setBusy(what); setSay('');
    try { await work(); } catch (err) { setSay(typeof failed === 'string' ? failed : failed(err as Error)); } finally { setBusy(''); }
  };
  const open = (id: string) => run(id, async () => {
    try { window.location.assign((await askServer<{ url: string }>('/api/driver-home', { action: 'open', offerId: id })).url); } catch (err) { await onReload(); throw err; }
  }, '배차를 열지 못했어요. 그 사이 닫혔을 수 있어요.');
  const turnOn = () => run('alarm', async () => {
    const phone = await push.subscribe();
    if (!phone) throw new Error('blocked');
    await askServer('/api/driver-home', { action: 'alerts', phone: { endpoint: phone.endpoint, keys: phone.keys } });
    await onReload(); // 서버의 목록에 이 폰이 들어왔는지로 켜짐을 정한다
  }, (err) => (err.message === 'PUSH_NOT_SUPPORTED' ? '이 브라우저의 알림은 쓸 수 없어요. 크롬이나 사파리로 열어 주세요.' : '알림을 켜지 못했어요. 폰 설정에서 이 화면의 알림을 허용해 주세요.'));
  const turnOff = () => run('alarm', async () => {
    await askServer('/api/driver-home', { action: 'quiet', phone: await push.phoneId() }); // 이 폰의 다른 알림은 그대로 둔다
    await onReload();
  }, '알림을 끄지 못했어요. 다시 눌러 주세요.');
  const test = () => run('test', async () => {
    const { sent } = await askServer<{ sent: number }>('/api/driver-home', { action: 'test' });
    setSay(sent ? '시험 알림을 보냈어요. 안 보이면 폰의 방해 금지와 소리를 확인해 주세요.' : '알림이 가지 않았어요. 알림을 껐다가 다시 켜 주세요.');
  }, '시험 알림을 보내지 못했어요. 다시 눌러 주세요.');
  const leave = () => run('leave', async () => {
    // 이 폰의 배차 알림을 끄고, 이 브라우저에서는 받은 알림의 주소도 더 열리지 않는다
    await askServer('/api/driver-home', { action: 'leave', phone: await push.phoneId() });
    await signOutUser();
  }, '로그아웃하지 못했어요. 다시 눌러 주세요.');
  const install = () => run('install', async () => {
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    setPrompt(null);
    if (outcome === 'accepted') setShortcut(true);
  }, '바로가기를 만들지 못했어요.');

  const waiting = offers.filter((one) => one.state === 'open').length;
  const setup = alarm === 'off' || !shortcut;
  const rides = offers.filter((one) => one.state === 'accepted').sort((a, b) => `${a.summary.date} ${a.summary.time}`.localeCompare(`${b.summary.date} ${b.summary.time}`));
  const row = ({ id, state, msLeft, summary, sender }: Offer) => {
    const same = state === 'open' ? rides.filter((ride) => summary.date && ride.summary.date <= (summary.lastDay || summary.date) && (ride.summary.lastDay || ride.summary.date) >= summary.date) : [];
    return (
      <li key={id}>
        <button type="button" disabled={!!busy} onClick={() => void open(id)}>
          <SmallSign to={summary.to || '가는 곳 확인'} from={summary.from} />
          <span className="dh-when">
            <b>{summary.date ? day(summary.date) : '날짜 확인'}{summary.lastDay && ` ~ ${day(summary.lastDay)}`}<br />{timeOf(summary)}</b>{sender && <small>{sender}</small>}
            <em className={state === 'cancelled' ? 'no' : state}>{state === 'open' ? `${minutesLeft(msLeft)} 안에 답하기` : state === 'cancelled' ? '취소됐어요' : '수락했어요'}</em>
          </span>
        </button>
        {same.map((ride) => <p key={ride.id} className="dh-same">같은 날 운행이 있어요: {timeOf(ride.summary)}, {ride.summary.to}</p>)}
      </li>
    );
  };
  return (
    <Shell side={company || `${name} 기사님`}>
      {company && <PartnerBoard onFull={setFull} onGone={onReload} />}
      {!full && <>
      {(!company || offers.length > 0) && (company ? <h2>나에게 온 배차</h2> : <h1>{waiting ? `답을 기다리는 배차 ${waiting}건` : '새 배차가 없어요'}</h1>)}
      {!waiting && !company && <p className="dh-note">{alarm === 'on' ? '새 배차가 오면 알림이 울려요. 30일 동안 안 쓰면 꺼져요.' : '알림을 켜 두면 새 배차가 올 때 폰이 울려요.'}</p>}
      {say && <p className="dh-err" role="status">{say}</p>}
      {waiting > 0 && <ul className="dh-list">{offers.filter((one) => one.state === 'open').map(row)}</ul>}
      {offers.some((one) => one.state === 'cancelled') && <><h2>취소된 배차</h2><ul className="dh-list">{offers.filter((one) => one.state === 'cancelled').map(row)}</ul></>}
      {rides.length > 0 && (
        <>
          <h2>내 일정</h2>
          <RideCalendar rides={rides.map((one) => one.summary)} today={koreanDate()} />
          <ul className="dh-list">{rides.map(row)}</ul>
        </>
      )}
      {setup && alarm !== 'loading' && (
        <ol className="dh-steps">
          <Step mark="done" title="구글로 로그인" />
          {alarm === 'on' ? <Step mark="done" title="알림 켜기" /> : (
            <Step mark={2} title="알림 켜기">
              <p>{canAlarm ? push.state === 'denied' ? '알림이 막혀 있어요. 폰 설정에서 이 화면의 알림을 허용한 뒤 다시 열어 주세요.' : '누르고 허용을 고르면 돼요.'
                : isIPhone() && !shortcut ? '아이폰은 홈 화면에 추가한 "배차"에서만 켤 수 있어요.' : '이 브라우저는 알림을 받지 못해요. 크롬으로 열어 주세요.'}</p>
              {canAlarm && push.state !== 'denied' && <button type="button" className="dh-go" disabled={!!busy} onClick={() => void turnOn()}>알림 켜기</button>}
            </Step>
          )}
          {shortcut ? <Step mark="done" title="홈 화면에 바로가기 만들기" /> : (
            <Step mark={3} title="홈 화면에 바로가기 만들기">
              <p>{prompt ? '다음부터 여기를 눌러 들어와요.' : isIPhone() ? '공유 단추에서 "홈 화면에 추가"를 골라 주세요.' : '크롬 오른쪽 위 점 세 개를 누르고 "홈 화면에 추가"를 골라 주세요.'}</p>
              {prompt && <button type="button" className={alarm === 'on' ? 'dh-go' : 'dh-line'} disabled={!!busy} onClick={() => void install()}>바로가기 만들기</button>}
            </Step>
          )}
        </ol>
      )}
      {alarm !== 'on' && alarm !== 'loading' && <p className="dh-note">{company ? '알림을 켜면 기사님이 답할 때 폰이 울려요.' : '알림을 안 켜도 배차는 카카오톡으로 보내 드려요.'}</p>}
      <div className="dh-foot">
        {alarm === 'on' && <button type="button" className="dh-text" disabled={!!busy} onClick={() => void test()}>시험 알림 보내기</button>}
        {alarm === 'on' && <button type="button" className="dh-text" disabled={!!busy} onClick={() => void turnOff()}>알림 끄기</button>}
        <button type="button" className="dh-text" disabled={!!busy} onClick={() => void leave()}>로그아웃</button>
      </div>
      </>}
    </Shell>
  );
}
