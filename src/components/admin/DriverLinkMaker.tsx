/**
 * DriverLinkMaker — 배차 창의 "링크 만들기" (2026-12-23).
 * 기사님 한 분께 카카오톡으로 붙여 보낼 수락 링크를 만든다. 아무에게도 보내지 않는다 — 운영자가 글을 복사해 직접 보낸다.
 * 텔레그램 배차 폼(<form>) 바깥에 둔다: 안에 두면 칸에서 Enter 를 눌렀을 때 텔레그램 배차가 나간다.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';

const ERRORS: Record<string, string> = {
  INVALID_DRIVERS: '기사 이름을 적어 주세요.',
  DRIVER_PHONE_REQUIRED: '기사님 휴대폰 번호를 010부터 끝까지 적어 주세요.',
  PAY_REQUIRED: '기사님이 받는 금액을 1만원에서 1,000만원 사이로 적어 주세요.',
  LAST_DAY_REQUIRED: '여러 날 운행입니다. 마지막 날을 적어 주세요.',
  INVALID_LAST_DAY: '마지막 날을 다시 확인해 주세요.',
  NOT_FOUND: '예약을 찾지 못했습니다. 창을 닫고 다시 열어 주세요.',
  NOT_DISPATCHABLE: '취소, 환불, 확인 중이거나 끝난 예약이라 링크를 만들 수 없습니다.',
  ALREADY_ACCEPTED: '이미 수락한 기사님이 있습니다. 바꾸려면 아래 "기사를 바꿉니다"를 체크한 뒤 다시 눌러 주세요.',
  MEMBER_CHANGED: '그 사이 초대 명단이 바뀌었습니다. 창을 닫고 다시 열어 알림 받을 기사님을 다시 골라 주세요.',
  DISPATCH_CHANGED: '그 사이 배차가 바뀌었습니다. 아래에서 지금 기사님을 확인한 뒤 다시 눌러 주세요.',
};
const INPUT = 'w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400';

/** 손님이 직접 적은 글. 운영자가 고른 것만 수락한 기사님께 보인다(api/_shared/driver-guest-text.js). price = 금액이 섞인 것 같다 */
interface GuestText { label: string; text: string; key: string; price: boolean }
/** 운영자가 끈 글. 기사를 바꾸거나 창을 닫았다 열어도 저절로 다시 켜지지 않게 이 화면을 쓰는 동안 기억한다. */
const turnedOff = new Set<string>();
/** 이미 수락한 기사님. key = 운영자가 본 그 배차만 풀게 하는 값(api/_shared/driver-offer.js dispatchKey) */
interface Accepted { driverName: string; key: string }
/** 예약에 적혀 있지 않아 기사님 화면에 "운영자에게 확인해 주세요"로 보이는 것 */
interface Preview { summary: { time: string; from: string; to: string; afterShow: boolean }; details: { missing: string[] } }
const blanksOf = ({ summary, details }: Preview) => [
  summary.time || summary.afterShow ? '' : '시간', summary.from ? '' : '타는 지역', summary.to ? '' : '가는 지역', ...details.missing,
].filter(Boolean);
/** 배차 바로가기에 초대한 기사님(api/admin-dispatch-members.js). joined = 구글로 로그인한 적이 있다. 스위치가 꺼져 있으면 빈 목록이다. */
interface Member { id: string; name: string; email: string; joined: boolean; declined?: boolean }
/** alerted: 알림이 간 폰이 있다. undefined = 알림 받을 기사님을 고르지 않았다 */
interface Made { alerted?: boolean; id: string; name: string; text: string; url: string; until: string }

/**
 * 답을 받은 뒤 복사한다. 아이폰은 누른 바로 그때 복사를 시작해야 해서 답(약속)을 통째로 넘긴다.
 * 답이 거절되면 클립보드는 그대로다.
 */
const copyWhenReady = async (text: Promise<string>) => {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard.write) return navigator.clipboard.writeText(await text);
  return navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })]);
};

interface Props { orderID: string; driver?: { name: string; vehicle?: string; chatId: string }; disabled: boolean }

/** 예약이나 기사가 바뀌면 처음부터 다시 적는다. 이름이 같은 다른 기사일 수 있어 이름이 아니라 등록 번호로 가른다 — 앞 기사님의 번호, 금액, 만든 글이 남지 않게. */
export const DriverLinkMaker = (props: Props) => <LinkForm key={`${props.orderID}:${props.driver?.chatId || ''}`} {...props} />;

function LinkForm({ orderID, driver, disabled }: Props) {
  const { user } = useAuth();
  const [typedName, setTypedName] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [pay, setPay] = useState('');
  const [lastDay, setLastDay] = useState('');
  const [asked, setAsked] = useState<{ firstDay: string; trip: string } | null>(null); // 마지막 날을 물을 때 서버가 알려 준 첫날과 여행 날짜. null = 묻지 않았다
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<Made | null>(null);
  const [copied, setCopied] = useState('');
  const [guest, setGuest] = useState<{ texts: GuestText[]; okay: string[] } | 'loading' | 'failed'>('loading');
  const [again, setAgain] = useState(0);
  const [blanks, setBlanks] = useState<string[]>([]);
  const [accepted, setAccepted] = useState<Accepted | null>(null);
  const [swap, setSwap] = useState(false); // 수락한 기사님을 풀고 새로 보내겠다고 운영자가 체크했다
  const [members, setMembers] = useState<Member[]>([]);
  const [memberId, setMemberId] = useState('');
  const open = useRef(true); // 창을 닫거나 다른 예약, 다른 기사로 넘어가면 늦게 온 답은 버린다
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  // 기사님께 보일 손님 글을 불러온다. 금액이 섞인 것 같은 글은 처음부터 꺼 둔다.
  useEffect(() => {
    if (!user) return;
    let live = true;
    (async () => {
      const res = await fetch(`/api/admin-driver-offers?${new URLSearchParams({ orderID })}`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error('failed');
      return json.data as { guestTexts: GuestText[]; preview?: Preview; accepted?: Accepted | null; members?: Member[] };
    })().then(
      // 한 번 불러온 뒤에는 다시 채우지 않는다 — 운영자가 끈 글이 저절로 켜지지 않게
      ({ guestTexts: texts, preview, accepted: held, members: invited }) => {
        if (!live) return;
        setGuest((now) => (typeof now === 'object' ? now : { texts, okay: texts.filter((item) => !item.price && !turnedOff.has(item.key)).map((item) => item.key) }));
        setBlanks(preview ? blanksOf(preview) : []);
        setMembers(invited || []);
        setAccepted(held || null); setSwap(false); // 다른 배차가 됐을 수 있어 다시 체크하게 한다
      },
      () => { if (live) setGuest((now) => (typeof now === 'object' ? now : 'failed')); },
    );
    return () => { live = false; };
  }, [user, orderID, again]);
  const member = members.find((one) => one.id === memberId);
  const name = member ? member.name : typedName === null ? driver?.name || '' : typedName;
  /** 칸을 고치면 앞에 만든 글은 치운다 — 다른 기사님이나 옛 금액의 글을 잘못 보내지 않게. */
  const edit = (set: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value); setMade(null); setError(''); setCopied(''); };

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || busy || disabled || typeof guest === 'string') return;
    if (accepted && !swap) { setError(ERRORS.ALREADY_ACCEPTED); return; }
    setBusy(true); setError(''); setMade(null); setCopied('');
    try {
      const same = !member && driver && driver.name === name.trim();
      const res = await fetch('/api/admin-driver-offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({
          orderID,
          drivers: [{ name: name.trim(), phone, ...(same ? { vehicle: driver.vehicle || '', chatId: driver.chatId } : {}), ...(member ? { memberId: member.id } : {}) }],
          shown: guest.okay,
          payKrw: Number(pay.replace(/[,\s원]/g, '')),
          ...(lastDay && asked ? { lastDay, trip: asked.trip } : {}),
          ...(accepted && swap ? { replace: accepted.key } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        if (json.code === 'LAST_DAY_REQUIRED') { setAsked({ firstDay: json.firstDay || '', trip: json.trip || '' }); setLastDay(''); } // 그 사이 여행 날짜가 바뀌었으면 옛 마지막 날을 지운다
        if (json.code === 'ALREADY_ACCEPTED' || json.code === 'DISPATCH_CHANGED') setAgain((n) => n + 1); // 지금 누가 맡고 있는지 다시 읽는다
        setError(ERRORS[json.code] || '링크를 만들지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
        return;
      }
      setAccepted(null); setSwap(false); // 앞 배차는 풀렸다. 이제 이 링크를 수락하는 분이 맡는다
      if (asked) setAsked({ ...asked, trip: json.data.trip || '' }); // 방금 적은 마지막 날까지가 지금 예약의 날짜다
      setMade({
        id: json.data.offers[0].id,
        alerted: json.data.offers[0].alerted,
        name,
        text: json.data.offers[0].message.replace(json.data.offers[0].url, '').trim(),
        url: json.data.offers[0].url,
        until: new Date(json.data.expiresAtMs).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' }),
      });
    } catch {
      setError('링크를 만들지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.');
    } finally {
      setBusy(false);
    }
  };
  /** 다른 기기에서 기사나 예약을 바꿨을 수 있어, 누를 때마다 서버에서 지금 보낼 글을 새로 받아 복사한다. */
  const copy = async () => {
    if (!made || !user || busy || disabled) return;
    setBusy(true); setError(''); setCopied('');
    let fresh = '';
    let why = '지금 배차를 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';
    const ask = async () => {
      const res = await fetch(`/api/admin-driver-offers?${new URLSearchParams({ orderID, offer: made.id })}`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } }).catch(() => null);
      const json = res && res.ok ? await res.json().catch(() => null) : null;
      if (!open.current) throw new Error('closed');
      if (!json || !json.ok || typeof json.data.text !== 'string') throw new Error('unknown');
      if (!json.data.text) {
        setMade(null);
        why = '그 사이 배차가 바뀌었거나 링크가 닫혔습니다. 예약을 다시 확인한 뒤 링크를 새로 만들어 주세요.';
        throw new Error('changed');
      }
      fresh = json.data.text;
      return `${fresh}\n${made.url}`;
    };
    const asked = ask();
    asked.catch(() => {});
    let copiedNow = true;
    await copyWhenReady(asked).catch(() => { copiedNow = false; });
    await asked.catch(() => {});
    if (!open.current) return;
    setBusy(false);
    if (!fresh) { setError(why); return; }
    setMade({ ...made, text: fresh });
    // 링크를 화면에 꺼내 손으로 복사하게 하지 않는다 — 그 뒤에 기사가 바뀌어도 앞 기사님의 링크가 남아 있게 된다
    if (!copiedNow) { setError('복사하지 못했습니다. 브라우저에서 복사를 허용한 뒤 글 복사를 다시 눌러 주세요.'); return; }
    setCopied(`${fresh === made.text ? '' : '예약 내용이 바뀌어 글을 새로 고쳤습니다. '}복사했습니다. 카카오톡에 붙여 보내 주세요.`);
  };

  return (
    <form onSubmit={make} className="mt-6 space-y-3 border-t border-white/[0.08] pt-5">
      <h3 className="text-base font-bold text-white">카카오톡으로 보낼 링크</h3>
      <fieldset disabled={busy} className="space-y-3">
      {members.length > 0 && (
        <label className="block text-sm text-gray-300">알림 받을 기사님
          <select className={`${INPUT} mt-1.5 min-h-[50px]`} value={member ? memberId : ''} onChange={(e) => { setMemberId(e.target.value); setPhone(''); setMade(null); setError(''); setCopied(''); }}>
            <option value="">알림 없이 카카오톡으로만</option>
            {members.map((one) => <option key={one.id} value={one.id}>{one.name}, {one.email}{one.joined ? '' : one.declined ? ' (카카오톡 링크로 받음)' : ' (아직 로그인 전)'}</option>)}
          </select>
        </label>
      )}
      {member && <p className="text-sm leading-6 text-amber-200">알림을 누른 분은 번호 없이 수락하고 손님 정보를 봅니다. {member.email} 계정이 이 배차를 맡길 분이 맞는지 확인해 주세요.{driver && driver.name === member.name ? ' 텔레그램에 등록된 같은 이름의 기사님과 다른 분일 수 있습니다.' : ''}</p>}
      <label className="block text-sm text-gray-300">기사 이름<input className={`${INPUT} mt-1.5`} value={name} onChange={edit(setTypedName)} maxLength={40} readOnly={!!member} /></label>
      <label className="block text-sm text-gray-300">기사 휴대폰 번호<input className={`${INPUT} mt-1.5`} type="tel" autoComplete="off" value={phone} onChange={edit(setPhone)} maxLength={20} /></label>
      <label className="block text-sm text-gray-300">기사님이 받는 금액 (원, 기름값과 통행료 포함)<input className={`${INPUT} mt-1.5`} inputMode="numeric" autoComplete="off" value={pay} onChange={edit(setPay)} maxLength={12} /></label>
      {asked && <label className="block text-sm text-gray-300">마지막 운행일{asked.firstDay && ` (첫날 ${asked.firstDay})`}<input className={`${INPUT} mt-1.5`} type="date" value={lastDay} onChange={edit(setLastDay)} /></label>}
      {typeof guest === 'object' && guest.texts.length > 0 && (
        <fieldset className="space-y-2 rounded-lg border border-white/[0.08] p-3">
          <legend className="px-1 text-sm font-bold text-white">수락한 기사님께 보일 손님 글</legend>
          <p className="text-[13px] leading-5 text-slate-300">손님이 적은 그대로 보입니다. 손님이 낸 금액이 섞여 있으면 체크를 풀어 주세요.</p>
          {guest.texts.map((item) => (
            <label key={item.key} className="flex min-h-[44px] items-start gap-3 py-1 text-sm leading-6 text-gray-200">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-500" checked={guest.okay.includes(item.key)}
                onChange={(e) => { if (e.target.checked) turnedOff.delete(item.key); else turnedOff.add(item.key); setGuest({ ...guest, okay: e.target.checked ? [...guest.okay, item.key] : guest.okay.filter((key) => key !== item.key) }); setMade(null); setCopied(''); }} />
              <span className="min-w-0 break-words"><b className="text-white">{item.label}</b> {item.text}{item.price && <span className="block text-amber-200">금액이 섞인 것 같습니다. 확인해 주세요.</span>}</span>
            </label>
          ))}
        </fieldset>
      )}
      {accepted && (
        <div className="space-y-2 rounded-lg border border-amber-300/40 p-3 text-sm leading-6 text-amber-100">
          <p>지금 {accepted.driverName ? `${accepted.driverName} 기사님` : '다른 기사님'}으로 정해져 있습니다. 링크를 새로 만들면 그 배차는 바로 풀리고, 새 기사님이 수락할 때까지 기사가 없습니다. 앞 기사님께는 자동으로 알리지 않으니 직접 말씀해 주세요.</p>
          <label className="flex min-h-[44px] items-center gap-3 font-bold text-white">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-500" checked={swap} onChange={(e) => { setSwap(e.target.checked); setError(''); }} />기사를 바꿉니다
          </label>
        </div>
      )}
      </fieldset>
      {blanks.length > 0 && <p className="text-sm leading-6 text-amber-200">예약에 없는 것: {blanks.join(', ')}. 기사님 화면에 "운영자에게 확인해 주세요"로 보입니다. 기사님께 따로 알려 주세요.</p>}
      {guest === 'loading' && <p className="text-sm text-slate-300">기사님께 보일 손님 글을 불러오는 중입니다.</p>}
      {guest === 'failed' && <p role="alert" className="text-sm leading-6 text-rose-200">손님 글을 불러오지 못했습니다. <button type="button" className="min-h-[44px] underline" onClick={() => { setGuest('loading'); setAgain(again + 1); }}>다시 불러오기</button></p>}
      {error && <p role="alert" className="text-sm leading-6 text-rose-200">{error}</p>}
      <button type="submit" disabled={busy || disabled || typeof guest === 'string'} className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-emerald-400/50 py-3 font-bold text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}{member ? '링크 만들고 알림 보내기' : '링크 만들기'}
      </button>
      {made && (
        <div className="space-y-2">
          <textarea readOnly rows={6} aria-label="기사님께 보낼 글" value={`${made.text}\n(링크는 복사할 때 들어갑니다)`} className={`${INPUT} text-sm`} />
          <p className="text-[13px] leading-5 text-slate-300">{made.alerted ? `${made.name.trim()} 기사님 폰에 알림을 보냈습니다. 답이 없으면 이 글을 카카오톡으로도 보내 주세요.` : `${made.alerted === false ? '알림이 가지 않았습니다. 카카오톡으로 보내 주세요.' : '아직 아무에게도 보내지 않았습니다.'} ${made.name.trim()} 기사님께만 보내 주세요.`} {made.until}까지 수락할 수 있습니다.</p>
          <button type="button" onClick={copy} disabled={busy || disabled} className="min-h-[44px] w-full rounded-lg bg-emerald-500 py-3 font-bold text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-50">글 복사</button>
          {copied && <p role="status" className="text-[13px] leading-5 text-emerald-200">{copied}</p>}
        </div>
      )}
    </form>
  );
}
