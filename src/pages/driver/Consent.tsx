/**
 * 처음 들어온 분께 보이는 개인정보 글 (2026-12-25). 동의하기 전에는 서버가 배차도 보내지 않고 계정 번호도 적지 않는다(api/driver-home.js).
 * 글을 바꾸면 TEXT 의 판과 api/_shared/dispatch-member-keys.js 의 CONSENT_TEXT 를 함께 올린다. 처리방침 제1조, 제3조와 같은 말이어야 한다.
 */
import { useState } from 'react';
import { askServer } from '@/pages/driver/driverText';

export const TEXT = { driver: 'driver-20261225', partner: 'partner-20261225' };

const DRIVER = [
  ['받는 것', '이름, 구글 이메일과 계정 번호, 배차에 답한 때, 운행 상황, 받기로 한 금액. 알림을 켜면 알림 받을 주소'],
  ['쓰는 곳', '배차를 알리고 답을 받는 데만 써요'],
  ['두는 기간', '초대가 끝날 때까지. 그만두신다고 하면 바로 지워요. 우리 배차 금액 기록만 세금 때문에 5년'],
  ['안 받는 것', '위치, 휴대폰 번호 그대로'],
];
const PARTNER = [
  ['받는 것', '이름, 구글 이메일과 계정 번호, 회사 이름, 올린 배차와 받은 배차, 답한 때, 운행 상황, 금액. 알림을 켜면 알림 받을 주소'],
  ['쓰는 곳', '배차를 올리고, 알리고, 답을 받는 데만 써요'],
  ['두는 기간', '초대가 끝날 때까지. 올린 배차는 운행 30일 뒤에 지워요. 코코트립 배차를 받으면 그 금액 기록만 세금 때문에 5년'],
  ['안 받는 것', '위치, 손님 이름과 전화번호, 기사님 휴대폰 번호 그대로'],
];

const ERRORS: Record<string, string> = {
  TEXT_CHANGED: '글이 새로 바뀌었어요. 화면을 닫았다가 다시 열어 주세요.',
  WRONG_CODE: '번호가 달라요. 카카오톡을 보고 다시 적어 주세요.',
  CODE_LOCKED: '이 번호로는 더 들어올 수 없어요. 코코트립에 새 확인 번호를 달라고 말해 주세요.',
};

/** needCode = 처음이라 운영자가 카카오톡으로 알려 드린 확인 번호를 적어야 한다(초대한 그 분인지). 번호부터 한 화면에서 받고 글은 그다음 화면에 보인다. 맞는지는 답을 누를 때 서버가 본다. 글의 판이 기사님 글인지 사장님 글인지도 정한다 */
export function Consent({ text, declined, code: needCode, onDone, onLeave }: { text: string; declined: boolean; code?: boolean; onDone: () => Promise<void>; onLeave: () => void }) {
  const company = text === TEXT.partner;
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState(false); // 번호를 적고 다음을 눌렀다
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const answer = async (action: 'agree' | 'decline') => {
    setBusy(true); setError('');
    try {
      // 옛 화면을 켜 둔 채 글이 바뀌었으면 TEXT_CHANGED 가 온다 — 새 글을 보고 누르게 한다
      await askServer('/api/driver-home', { action, ...(action === 'agree' ? { text } : {}), ...(needCode ? { code } : {}) });
      setAgain(false);
      await onDone();
    } catch (err) {
      const why = (err as Error).message;
      if (why === 'WRONG_CODE' || why === 'CODE_LOCKED') { setTyped(false); setCode(''); } // 번호 화면으로 돌아간다
      setError(ERRORS[why] || '저장하지 못했어요. 다시 눌러 주세요.');
    } finally { setBusy(false); }
  };
  const leave = <button type="button" className="dh-text" disabled={busy} onClick={onLeave}>로그아웃</button>;

  if (!Object.values(TEXT).includes(text)) {
    return <><h1>화면이 새로 바뀌었어요</h1><p className="dh-note">새 화면으로 다시 열어 주세요.</p><button type="button" className="dh-go" onClick={() => window.location.reload()}>다시 열기</button></>;
  }
  if (declined && !again) {
    return (
      <>
        <h1>{company ? <>이 화면을{' '}<br />쓰지 않기로 하셨어요</> : <>카카오톡 링크로{' '}<br />보내 드릴게요</>}</h1>
        <p className="dh-note">{company ? '다시 쓰시려면 아래 단추를 눌러 주세요.' : '배차가 있으면 지금처럼 카카오톡으로 연락드려요. 여기서 더 하실 일은 없어요.'}</p>
        <button type="button" className="dh-line" onClick={() => setAgain(true)}>{company ? '이 화면 쓰기' : '이 화면에서 받기'}</button>
        <div className="dh-foot">{leave}</div>
      </>
    );
  }
  if (needCode && !typed) {
    return (
      <form onSubmit={(event) => { event.preventDefault(); setError(''); setTyped(true); }}>
        <h1>카톡으로 받은{' '}<br />숫자를 적어 주세요</h1>
        <label className="dh-field">확인 번호
          <input className="dh-won" inputMode="numeric" autoComplete="off" placeholder="숫자 여섯 자리" value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }} />
        </label>
        <p className="dh-note">코코트립이 보내 드렸어요. 처음 한 번만 적어요.</p>
        {error && <p className="dh-err" role="alert">{error}</p>}
        <button type="submit" className="dh-go" disabled={code.length !== 6}>다음</button>
        <div className="dh-foot">{leave}</div>
      </form>
    );
  }
  return (
    <>
      <h1>{company ? '배차를 올리려면' : '배차를 받으려면'}{' '}<br />이 정보가 필요해요</h1>
      <dl className="dh-terms">{(company ? PARTNER : DRIVER).map(([name, words]) => <div key={name}><dt>{name}</dt><dd>{words}</dd></div>)}</dl>
      <p className="dh-note">{company ? '동의하지 않으셔도 괜찮아요. 그때는 이 화면을 쓰지 않고 지금처럼 하시면 돼요.' : '동의하지 않으셔도 괜찮아요. 그때는 지금처럼 카카오톡 링크로 보내 드려요.'}</p>
      {error && <p className="dh-err" role="alert">{error}</p>}
      <button type="button" className="dh-go" disabled={busy} onClick={() => void answer('agree')}>확인했고 동의해요</button>
      <button type="button" className="dh-line" disabled={busy} onClick={() => void answer('decline')}>{company ? '쓰지 않을게요' : '카카오톡 링크로 받을게요'}</button>
      <div className="dh-foot"><a className="dh-text" href="/privacy" target="_blank" rel="noreferrer">개인정보처리방침 보기</a>{leave}</div>
    </>
  );
}
