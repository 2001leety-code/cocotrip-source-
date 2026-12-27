// /admin/keys: 운영자 화면을 열 수 있는 기기와 비상 번호. 지문으로 잠그는 일은 모두 여기서 한다.
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Check, ChevronRight, FileText, Fingerprint, LockKeyhole, LockOpen, Monitor, MonitorSmartphone, Smartphone, TriangleAlert } from 'lucide-react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, HoldButton } from '@/components/glance/Feel';
import { ReadSheet } from '@/components/glance/Sheet';
import { useAuth } from '@/hooks/useAuth';
import { usePageMeta } from '@/hooks/usePageMeta';
import { freeControl, knowLock, openControl, rememberLock } from '@/lib/controlLockState';
import { keyTroubleText, provenOp, readKeyStatus, registerThisDevice, unlockWithKey, type KeyDevice, type KeyStatus } from '@/lib/controlKeys';
import '@/styles/control-glance.css';
import '@/styles/control-short.css';
import '@/styles/control-lock.css';

const when = (ms: number) => new Date(ms).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const spaced = (code: string) => code.replace(/(\d{4})(?=\d)/g, '$1 ');
type Open = { kind: 'pair'; code: string } | { kind: 'codes'; codes: string[]; again: boolean } | { kind: 'device'; device: KeyDevice } | { kind: 'on' } | { kind: 'off' } | { kind: 'number' } | null;

export default function AdminKeys() {
  const { user } = useAuth();
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [trouble, setTrouble] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<Open>(null);
  usePageMeta({ title: '들어올 수 있는 기기', description: '들어올 수 있는 기기', robots: 'noindex, nofollow' });

  const load = useCallback(() => (user
    ? readKeyStatus(user).then(setStatus, (error) => setTrouble(keyTroubleText(error)))
    : Promise.resolve()), [user]);
  useEffect(() => { void load(); }, [load]);

  /** 한 번에 하나. 끝나면 서버에서 다시 읽어 보인다. */
  const act = async (name: string, work: () => Promise<void>) => {
    if (busy) return false;
    setBusy(name); setTrouble('');
    try { await work(); return true; } catch (error) { setTrouble(keyTroubleText(error)); return false; } finally { await load(); setBusy(''); }
  };
  if (!user) return null;

  const pair = () => act('pair', async () => { const { code } = await provenOp<{ code: string }>(user, { op: 'pair' }); setOpen({ kind: 'pair', code }); });
  const makeCodes = () => act('codes', async () => { const again = Boolean(status?.codesLeft); const made = await provenOp<{ codes: string[] }>(user, { op: 'make-codes' }); setOpen({ kind: 'codes', codes: made.codes, again }); });
  const flip = (on: boolean) => act(on ? 'on' : 'off', async () => {
    await provenOp(user, { op: on ? 'turn-on' : 'turn-off' });
    knowLock(on);
    if (on) { rememberLock(); openControl(); } else freeControl();
    setOpen(null);
  });

  const devices = status?.devices || [];
  const codes = status?.codesLeft || 0;
  const first = status?.enabled && !status.open && status.deviceCount === 0;
  const alert = trouble && <p role="alert" className="ck-trouble"><TriangleAlert aria-hidden="true" />{trouble}</p>;

  let body: ReactNode;
  if (!status) body = trouble ? <div className="ck-say">{alert}<button type="button" className="cg-button" onClick={() => { setTrouble(''); void load(); }}>다시 읽기</button></div> : <p className="ck-say">읽는 중이에요.</p>;
  else if (!status.enabled) body = <p className="ck-say">지문으로 열기는 아직 켜지 않았어요. 지금은 구글 로그인으로 열려요.</p>;
  else if (first) body = (
    <>
      <h2 className="ck-head">이 기기를{'\n'}열쇠로 정할게요</h2>
      <p className="ck-note">지문은 기기 안에만 있어요. 사이트로 보내지 않아요.</p>
      <ul className="ck-steps">
        <Step icon={<Fingerprint />} name="1. 이 기기" note={status.setup ? '지금 할 일' : '정한 시간에만 할 수 있어요'} now />
        <Step icon={<Monitor />} name="2. 다른 기기" note="잃어버렸을 때 쓸 열쇠" />
        <Step icon={<FileText />} name="3. 비상 번호" note="종이에 적어 집에 두세요" />
      </ul>
      <p className="ck-note">이 폰에 있는 다른 지문이나 화면 잠금 번호로도 열려요. 다른 분 지문이 있으면 먼저 지워 주세요.</p>
      {alert}
      <GoButton className="ck-go" busy={busy === 'first'} busyText="지문을 기다려요" disabled={!status.setup} onClick={() => act('first', () => registerThisDevice(user))}>지문으로 등록</GoButton>
    </>
  );
  else if (!status.open) body = (
    <>
      <h2 className="ck-head">지문을 대면{'\n'}볼 수 있어요</h2>
      <p className="ck-note">들어올 수 있는 기기와 비상 번호는 등록한 기기에서만 보여요.</p>
      <ul className="ck-ways"><li><button type="button" onClick={() => { setTrouble(''); setOpen({ kind: 'number' }); }}><MonitorSmartphone aria-hidden="true" /><span><b>이 기기를 새로 등록</b><small>이미 등록한 기기에서 받은 번호로</small></span><ChevronRight aria-hidden="true" /></button></li></ul>
      {!open && alert}
      <GoButton className="ck-go" busy={busy === 'see'} busyText="지문을 기다려요" onClick={() => act('see', () => unlockWithKey(user))}>지문으로 보기</GoButton>
    </>
  );
  else {
    const byCode = status.here === 'recovery';
    const next = byCode ? '' : devices.length < 2 ? 'pair' : !codes ? 'codes' : !status.on ? 'on' : '';
    body = (
      <>
        <p className={`ck-state ${status.on ? 'is-on' : ''}`}>{status.on ? <LockKeyhole aria-hidden="true" /> : <LockOpen aria-hidden="true" />}<span><b>{status.on ? '지문으로 잠가 뒀어요' : '아직 안 잠갔어요'}</b><small>{status.on ? '아래 기기에서 지문을 대야 열려요' : '구글 로그인만으로 열려요'}</small></span></p>
        {alert}
        <ul className="ck-ways">
          {devices.map((item) => (
            <li key={item.id}><button type="button" onClick={() => setOpen({ kind: 'device', device: item })}>
              {item.kind === 'pc' ? <Monitor aria-hidden="true" /> : <Smartphone aria-hidden="true" />}
              <span><b>{item.name}</b><small className={item.id === status.here ? 'is-here' : ''}>{item.id === status.here ? '지금 이 기기' : `마지막으로 연 때 ${when(item.lastUsedAt)}`}</small></span><ChevronRight aria-hidden="true" />
            </button></li>
          ))}
          <li><button type="button" disabled={Boolean(busy)} onClick={makeCodes}><FileText aria-hidden="true" /><span><b>비상 번호</b><small className={codes ? '' : 'is-missing'}>{codes ? `${codes}개 남음. 누르면 새로 만들어요` : '아직 없어요. 누르면 만들어요'}</small></span><ChevronRight aria-hidden="true" /></button></li>
        </ul>
        {byCode && <p className="ck-note">비상 번호로 들어왔어요. 지금 이 기기를 등록해 두면 다음부터 지문으로 열려요. {codes ? `남은 비상 번호는 ${codes}개예요.` : '마지막 비상 번호를 썼으니 새로도 만들어 주세요. 그전까지는 종이를 버리지 마세요. 이 기기를 등록하기 전에 화면이 잠기면 그 번호로 한 번 더 들어올 수 있어요.'} 잃어버린 기기는 위에서 눌러 빼 주세요.</p>}
        {next === 'pair' && <p className="ck-note">기기가 하나뿐이면 잃어버렸을 때 비상 번호만 남아요. PC도 등록해 두세요.</p>}
        {byCode && <GoButton className="ck-go" busy={busy === 'first'} busyText="지문을 기다려요" onClick={() => act('first', () => registerThisDevice(user))}>이 기기를 열쇠로 등록</GoButton>}
        <div className={`ck-go flex gap-2 ${byCode ? 'is-after' : ''}`}>
          <button type="button" className={`cg-button ${next === 'pair' ? 'is-filled' : ''}`} disabled={Boolean(busy)} onClick={pair}>새 기기 더하기</button>
          {next === 'codes' && <button type="button" className="cg-button is-filled" disabled={Boolean(busy)} onClick={makeCodes}>비상 번호 만들기</button>}
          {!status.on && codes > 0 && <button type="button" className={`cg-button ${next === 'on' ? 'is-filled' : ''}`} disabled={Boolean(busy)} onClick={() => setOpen({ kind: 'on' })}>잠금 켜기</button>}
          {status.on && <button type="button" className="cg-button is-minor" disabled={Boolean(busy)} onClick={() => setOpen({ kind: 'off' })}>잠금 끄기</button>}
        </div>
      </>
    );
  }

  return (
    <div className="cs min-h-screen bg-[#111318] text-slate-100" translate="no">
      <AdminPageHeader title="들어올 수 있는 기기" />
      <main className="cs-main ck-page">{body}</main>
      {open?.kind === 'pair' && <ReadSheet title="새 기기에서 이 번호를 쳐 주세요" note="10분 안에, 한 번만 쓸 수 있어요." onClose={() => { setOpen(null); void load(); }}>
        <p className="ck-code">{spaced(open.code)}</p>
        <ol className="ck-how"><li>새 기기에서 cocotripkr.com/admin 을 열고 구글로 로그인해요.</li><li>{status?.on ? '"받은 번호 넣기"를 누르고 이 번호를 쳐요.' : '전체 메뉴의 "들어올 수 있는 기기"에서 "이 기기를 새로 등록"을 누르고 이 번호를 쳐요.'}</li><li>새 기기의 지문이나 화면 잠금을 대요.</li></ol>
      </ReadSheet>}
      {open?.kind === 'number' && <NumberSheet busy={busy === 'number'} trouble={trouble} onClose={() => setOpen(null)} onSubmit={(code) => act('number', () => registerThisDevice(user, code))} />}
      {open?.kind === 'codes' && <CodesSheet codes={open.codes} again={open.again} onClose={() => { setOpen(null); void load(); }} onConfirm={async (code) => { await provenOp(user, { op: 'confirm-codes', code }); }} />}
      {open?.kind === 'device' && <ReadSheet title={open.device.name} onClose={() => setOpen(null)}>
        <dl className="cs-facts">
          <div><dt>등록한 날</dt><dd>{when(open.device.createdAt)}</dd></div>
          <div><dt>마지막으로 연 때</dt><dd>{when(open.device.lastUsedAt)}</dd></div>
          <div><dt>열쇠가 있는 곳</dt><dd>{open.device.synced ? '같은 계정의 다른 기기로 옮겨질 수 있어요' : '이 기기 안에만 있어요'}</dd></div>
        </dl>
        {alert}
        <p className="ck-note">빼면 바로 막혀요. 다시 쓰려면 새로 등록해야 해요.</p>
        <HoldButton busy={busy === 'remove'} busyText="빼는 중" onDone={() => { const { id } = open.device; void act('remove', async () => { await provenOp(user, { op: 'remove', deviceId: id }); setOpen(null); }); }}>꾹 눌러 이 기기 빼기</HoldButton>
      </ReadSheet>}
      {open?.kind === 'on' && <ReadSheet title="잠금을 켤까요?" onClose={() => setOpen(null)}>
        <div className="cs-read"><p>이제부터 등록한 기기 {devices.length}대에서 지문을 대야 열려요. 앱을 새로 열 때와 10분 넘게 안 쓴 뒤에 물어요.</p>{devices.length < 2 && <p><b>기기가 하나뿐이에요.</b> 이 기기를 잃어버리면 종이에 적은 비상 번호로만 들어올 수 있어요.</p>}</div>
        {alert}
        <GoButton className="mt-3 w-full" busy={busy === 'on'} busyText="켜는 중" onClick={() => flip(true)}>잠금 켜기</GoButton>
      </ReadSheet>}
      {open?.kind === 'off' && <ReadSheet title="잠금을 끌까요?" onClose={() => setOpen(null)}>
        <div className="cs-read"><p>끄면 구글 로그인만으로 열려요. 등록한 기기와 비상 번호는 그대로 남아요.</p></div>
        {alert}
        <GoButton className="mt-3 w-full" busy={busy === 'off'} busyText="끄는 중" onClick={() => flip(false)}>잠금 끄기</GoButton>
      </ReadSheet>}
    </div>
  );
}

function Step({ icon, name, note, now = false }: { icon: ReactNode; name: string; note: string; now?: boolean }) {
  return <li className={now ? 'is-now' : ''}><i aria-hidden="true">{icon}</i><span><b>{name}</b><small>{note}</small></span></li>;
}

function NumberSheet({ busy, trouble, onSubmit, onClose }: { busy: boolean; trouble: string; onSubmit: (code: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const code = typed.replace(/\D/g, '');
  return (
    <ReadSheet title="받은 번호를 쳐 주세요" note={'이미 등록한 기기에서 "새 기기 더하기"를 누르면 숫자 8개가 나와요.'} onClose={onClose}>
      <form className="ck-form" onSubmit={(event) => { event.preventDefault(); onSubmit(code); }}>
        <input value={typed} onChange={(event) => setTyped(event.target.value.replace(/[^\d\s-]/g, '').slice(0, 12))} inputMode="numeric" autoComplete="off" autoFocus aria-label="새 기기 번호 8자리" placeholder="0000 0000" />
        {trouble && <p role="alert" className="ck-trouble"><TriangleAlert aria-hidden="true" />{trouble}</p>}
        <GoButton className="w-full" type="submit" busy={busy} busyText="지문을 기다려요" disabled={code.length !== 8}>이 기기 등록하기</GoButton>
      </form>
    </ReadSheet>
  );
}

/** 번호는 이때 한 번만 보인다. 하나를 다시 쳐 봐야 끝난다(적지 않고 닫는 일을 막는다). */
function CodesSheet({ codes, again, onConfirm, onClose }: { codes: string[]; again: boolean; onConfirm: (code: string) => Promise<void>; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  const [step, setStep] = useState<'write' | 'check' | 'done'>('write');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setTrouble('');
    try { await onConfirm(typed.replace(/\D/g, '')); setStep('done'); } catch (error) { setTrouble(keyTroubleText(error)); } finally { setBusy(false); }
  };
  if (step === 'done') return <ReadSheet title="비상 번호를 만들었어요" onClose={onClose}><p className="ck-note"><Check className="inline h-4 w-4" aria-hidden="true" /> 종이는 폰과 다른 곳에 두세요.{again && ' 전에 적은 번호는 이제 안 돼요.'}</p></ReadSheet>;
  return (
    <ReadSheet title={step === 'write' ? '종이에 적어 주세요' : '적은 번호 하나를 쳐 보세요'} note={step === 'write' ? '지금 한 번만 보여요. 사진으로 찍지 마세요.' : '맞게 적었는지 보려는 거예요. 이 번호는 그대로 쓸 수 있어요.'} onClose={onClose}>
      {step === 'write' ? (
        <>
          <ol className="ck-codes">{codes.map((code) => <li key={code}>{spaced(code)}</li>)}</ol>
          <GoButton className="mt-3 w-full" onClick={() => setStep('check')}>다 적었어요</GoButton>
        </>
      ) : (
        <form onSubmit={submit} className="ck-form">
          <input value={typed} onChange={(event) => setTyped(event.target.value.replace(/[^\d\s-]/g, '').slice(0, 20))} inputMode="numeric" autoComplete="off" autoFocus aria-label="적은 비상 번호 하나" placeholder="0000 0000 0000" />
          {trouble && <p role="alert" className="ck-trouble"><TriangleAlert aria-hidden="true" />{trouble}</p>}
          <GoButton className="w-full" type="submit" busy={busy} busyText="확인하는 중" disabled={typed.replace(/\D/g, '').length !== 12}>확인</GoButton>
          <button type="button" className="cg-button w-full" onClick={() => setStep('write')}>번호 다시 보기</button>
        </form>
      )}
    </ReadSheet>
  );
}
