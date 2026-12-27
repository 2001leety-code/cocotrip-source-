import { useState } from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { ReadSheet, Sheet } from '@/components/glance/Sheet';
import { ActStep, ShortFacts, ShortNote } from '@/components/short/ShortParts';
import type { Did } from '@/lib/didIt';
import { isGoing, useJob } from '@/lib/jobs';

export interface CouponKind { key: string; name: string }
export interface SentCoupon { couponId: string; name: string; targetEmail: string; expiresAt: number }

const badDays = (text: string) => { const n = Number(text); return !Number.isInteger(n) || n < 1 || n > 3650; };

/** 쿠폰 보내기: 화면이 쿠폰 한 장이다. 적는 대로 쿠폰이 바뀌고, 보내면 그 위에 도장이 찍힌다. */
export function ShortCoupon({ kinds, sent, onSend }: { kinds: CouponKind[]; sent: SentCoupon[]; onSend: (target: string, kind: string, days: number) => Promise<Did & { coupon?: SentCoupon }> }) {
  const [target, setTarget] = useState('');
  const [kind, setKind] = useState(kinds[0].key);
  const [days, setDays] = useState('90');
  const [asking, setAsking] = useState(false);
  const [looking, setLooking] = useState(false);
  /** 방금 보낸 쿠폰. 다음 손님을 적기 시작하면 도장이 걷힌다. */
  const [last, setLast] = useState<SentCoupon | null>(null);
  /** 손님마다 하나. 들어갔는지 답을 못 받은 손님께는, 다른 손님을 적었다가 돌아와도 단추를 다시 내지 않는다. */
  const job = `coupon:${target.trim().toLowerCase()}`;
  const unsure = useJob(job)?.state === 'unsure';
  const close = () => { if (!isGoing(job)) setAsking(false); };
  const name = kinds.find((item) => item.key === kind)?.name || '';
  const until = (ms: number) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
  const wrong = badDays(days);
  const cannot = !target.trim() || wrong || unsure;
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="쿠폰 보내기" />
      <main className="cs-main">
        <div className={`cs-paper cs-coupon ${last ? 'is-done' : ''}`}>
          <p className="cs-tag">코코트립 쿠폰</p>
          <p className="cs-big">{last ? last.name : name}</p>
          <hr />
          <p className="cs-say break-all">{last ? last.targetEmail : target.trim() || '받을 손님을 적어 주세요'}</p>
          <p className="cs-tag">{last ? `${until(last.expiresAt)}까지` : wrong ? '며칠 동안 쓸지 적어 주세요' : `보낸 날부터 ${Number(days)}일 동안`}</p>
          {last && <Stamp text="보냄" />}
        </div>
        {/* 자판이 단추를 가려도 자판의 "이동"으로 이어진다. 보내는 것은 그다음 창에서 꾹 눌러야 된다. */}
        <form onSubmit={(event) => { event.preventDefault(); if (cannot) return; (document.activeElement as HTMLElement | null)?.blur(); setAsking(true); }}>
        <label className="cs-input">받을 손님 (가입한 이메일이나 회원 번호)<input type="text" value={target} autoComplete="off" autoCapitalize="none" enterKeyHint="go" placeholder="guest@example.com" onChange={(event) => { setLast(null); setTarget(event.target.value); }} /></label>
        <div className="cs-choice" role="group" aria-label="쿠폰 종류">{kinds.map((item) => <button key={item.key} type="button" aria-pressed={item.key === kind} onClick={() => { setLast(null); setKind(item.key); }}>{item.name}</button>)}</div>
        <label className="cs-input">며칠 동안 쓸 수 있나요<input inputMode="numeric" enterKeyHint="go" value={days} aria-invalid={wrong} onChange={(event) => { setLast(null); setDays(event.target.value); }} /></label>
        {wrong && <p role="alert" className="cs-warns">1일에서 3650일 사이로 적어 주세요.</p>}
        {unsure && <p role="alert" className="cs-warns">{target.trim()} 님께 쿠폰이 들어갔는지 답을 못 받았어요. 두 장이 가지 않게 잠가 뒀어요. 손님께 들어갔는지 물어보시고, 안 들어갔으면 앱을 껐다 켜면 다시 보낼 수 있어요.</p>}
        <div className="cs-acts"><GoButton type="submit" disabled={cannot}>이 쿠폰 보내기</GoButton></div>
        </form>
        <div className="cs-bar mt-auto border-t border-white/[0.09]">
          <ShortNote title="쿠폰 보내기" label="알아 둘 것"><p>가입할 때 쓴 이메일을 적으면 회원을 찾아 넣어요. 이메일이나 문자는 나가지 않고, 손님이 로그인하면 쿠폰함에 보여요.</p><p>보낸 쿠폰은 모두 기록으로 남아요. 내 계정에 보낸 쿠폰은 써도 없어지지 않아요.</p></ShortNote>
          {sent.length > 0 && <button type="button" className="min-h-[44px] shrink-0 text-[14px] font-semibold text-violet-200" aria-haspopup="dialog" onClick={() => setLooking(true)}>방금 보낸 {sent.length}장</button>}
        </div>
      </main>
      {asking && (
        <Sheet title="쿠폰 보내기" onClose={close}>
          <ActStep job={job} hold ask={`${name} 쿠폰을 줄까요?`} why={`${target.trim()}, ${Number(days)}일 동안`} warns={['누르면 손님 쿠폰함에 바로 들어가고, 손님은 그만큼 덜 내요.', '여기에는 되돌리는 단추가 없어요.']}
            unsureText="들어갔는지 답을 못 받았어요. 두 장이 가지 않게 이 손님께는 잠가 뒀어요." label="꾹 눌러 보내기" busyText="보내는 중" onBack={() => setAsking(false)}
            onDo={async () => { const to = target.trim(); const did = await onSend(to, kind, Number(days)); if (did.ok && did.coupon) { setLast(did.coupon); setTarget((now) => (now.trim() === to ? '' : now)); setAsking(false); } return did; }} />
        </Sheet>
      )}
      {looking && <ReadSheet title="방금 보낸 쿠폰" note="이 화면을 연 뒤에 보낸 것만 보여요." onClose={() => setLooking(false)}>{sent.map((coupon) => <ShortFacts key={coupon.couponId} rows={[[coupon.name, `${coupon.targetEmail}, ${until(coupon.expiresAt)}까지`]]} />)}</ReadSheet>}
    </div>
  );
}
