/**
 * DispatchMembersManager — 배차 바로가기(/driver)에 들어올 기사님과 사장님을 초대하고 지우는 창 (2026-12-25).
 * 초대해도 메일이나 문자가 가지 않는다. 주소와 확인 번호는 운영자가 카카오톡으로 직접 보낸다. 번호는 서버에 해시로만 있어 이 창을 닫으면 다시 볼 수 없고, 새로 만들 수 있다. 운영자만 보는 화면이라 한국어만 쓴다.
 */
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { authFetch } from '@/lib/authFetch';

/** company = 배차를 올리는 사장님, from = 이 기사님이 배차를 받는 사장님들의 id */
interface Member { id: string; email: string; name: string; joined: boolean; known?: boolean; declined?: boolean; company?: string; from?: string[]; sent?: number }
const ERRORS: Record<string, string> = {
  INVALID_EMAIL: '구글 이메일을 다시 확인해 주세요.',
  INVALID_NAME: '이름을 적어 주세요.',
  ALREADY_INVITED: '이미 초대한 이메일입니다.',
  SAME_NAME: '같은 이름이 이미 있습니다. 배차할 때 헷갈리지 않게 "김기사 인천"처럼 다르게 적어 주세요.',
  OFF: '꺼져 있는 동안에는 초대할 수 없습니다.',
};
const INPUT = 'mt-1.5 w-full rounded-lg border border-white/[0.12] bg-[#111318] p-3 text-base text-white focus:border-emerald-400 focus:outline-none';

export function DispatchMembersManager({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<{ on: boolean; partnerOn?: boolean; members: Member[] } | null>(null);
  const [company, setCompany] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState<{ id: string; number: string } | null>(null); // 방금 만든 확인 번호
  const [copied, setCopied] = useState('');
  const [removing, setRemoving] = useState(''); // 한 번 더 물어본다

  const send = useCallback(async (body?: object) => {
    setBusy(true); setError('');
    try {
      const res = await authFetch('/api/admin-dispatch-members', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) { setError(ERRORS[json.code] || '처리하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); return false; }
      setData(json.data);
      setCode(json.data.code || null); setCopied('');
      return true;
    } catch {
      setError('인터넷 연결을 확인하고 다시 눌러 주세요.');
      return false;
    } finally { setBusy(false); }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => { void send(); }, 0); return () => window.clearTimeout(timer); }, [send]);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (await send({ action: 'add', email, name, ...(company.trim() ? { company } : {}) })) { setName(''); setEmail(''); setCompany(''); }
  };

  const letter = (one: Member) => `[코코트립 배차] ${one.name} ${one.company ? '사장님' : '기사님'}, 아래 주소에서 구글(${one.email})로 로그인해 주세요.\nhttps://cocotripkr.com/driver\n확인 번호: ${code?.number}\n처음 한 번만 적으시면 돼요.`;
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied('복사했습니다. 카카오톡으로 본인께만 보내 주세요.'); } catch { setCopied('복사하지 못했습니다. 위 글을 길게 눌러 복사해 주세요.'); }
  };
  const owners = data ? data.members.filter((one) => one.company) : [];
  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 p-3 sm:items-center" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="dispatch-members-title" translate="no">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-white/[0.12] bg-[#181b22] p-5 text-gray-200" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 id="dispatch-members-title" className="text-base font-bold text-white">배차 바로가기에 초대한 분</h2>
          <button type="button" onClick={onClose} aria-label="닫기" className="flex h-11 w-11 items-center justify-center text-slate-300 hover:text-white"><X className="h-5 w-5" /></button>
        </div>
        <p className="mt-1 text-sm leading-6 text-slate-300">초대한 구글 계정만 cocotripkr.com/driver 에 들어옵니다. 초대해도 자동으로 알리지 않으니, 초대한 뒤 나오는 글을 카카오톡으로 직접 보내 주세요.</p>
        {data && !data.on && <p className="mt-3 text-sm leading-6 text-amber-200">지금은 꺼져 있습니다. 켜기 전에는 개인정보를 모으지 않아 초대할 수 없습니다. 관리자 결제 화면의 "기능 켜고 끄기"에서 켠 뒤 초대해 주세요.</p>}
        {data && data.on && owners.length > 0 && !data.partnerOn && <p className="mt-3 text-sm leading-6 text-amber-200">사장님 배차 올리기는 꺼져 있습니다. 켜기 전에는 사장님이 올리지 못합니다.</p>}
        {data && (
          <ul className="mt-4">
            {data.members.length === 0 && <li className="border-t border-white/[0.08] py-3 text-sm text-slate-300">아직 초대한 분이 없습니다.</li>}
            {data.members.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 border-t border-white/[0.08] py-2">
                <span className="min-w-0 flex-1 text-sm leading-6"><b className="text-white">{one.name}</b>{one.company ? `, ${one.company} 사장님. 최근 배차 ${one.sent || 0}건.` : ''} {one.joined ? '로그인함' : one.declined ? '카카오톡 링크로 받기로 함' : '아직 로그인 전'}<span className="block truncate text-slate-300">{one.email}</span></span>
                <button type="button" disabled={busy} onClick={() => { if (removing !== one.id) { setRemoving(one.id); return; } setRemoving(''); void send({ action: 'remove', id: one.id }); }}
                  aria-label={`${one.name} ${removing === one.id ? '정말 지우기' : '지우기'}`}
                  className={`min-h-[44px] shrink-0 px-2 text-sm font-bold disabled:opacity-50 ${removing === one.id ? 'text-rose-200 underline' : 'text-slate-200'}`}>{removing === one.id ? '정말 지우기' : '지우기'}</button>
                {!one.known && data.on && code?.id !== one.id && <button type="button" disabled={busy} onClick={() => void send({ action: 'code', id: one.id })} aria-label={`${one.name} 확인 번호 새로 만들기`} className="min-h-[44px] w-full text-left text-sm text-emerald-200 underline disabled:opacity-50">확인 번호 새로 만들기</button>}
                {code?.id === one.id && (
                  <div className="w-full space-y-2 pb-2">
                    <textarea readOnly rows={5} aria-label={`${one.name} 님께 보낼 글`} value={letter(one)} className={`${INPUT} text-sm`} />
                    <p className="text-sm leading-6 text-slate-300">번호는 지금만 보입니다. 메일 말고 본인 카카오톡으로 보내 주세요. 메일 주소를 다른 분이 이어받았어도 이 번호가 없으면 들어오지 못합니다.</p>
                    <button type="button" onClick={() => void copy(letter(one))} className="min-h-[48px] w-full rounded-lg bg-emerald-600 font-bold text-white hover:bg-emerald-700">글 복사</button>
                    {copied && <p role="status" className="text-sm leading-6 text-emerald-200">{copied}</p>}
                  </div>
                )}
                {removing === one.id && one.company && <p className="w-full text-sm leading-6 text-amber-200">지우면 이 회사가 올린 지난 배차와 답을 기다리는 배차도 바로 지워지고 되돌릴 수 없습니다. 확정된 운행만 그 운행 날이 끝날 때까지 남습니다.</p>}
                {removing === one.id && !one.company && data.partnerOn && <p className="w-full text-sm leading-6 text-amber-200">지우면 배차 바로가기에 들어오지 못합니다. 다른 회사 사장님이 번호를 직접 적어 카톡 링크로 보내는 것까지 막지는 못합니다.</p>}
                {!one.company && owners.length > 0 && (
                  <fieldset disabled={busy} className="w-full"><legend className="sr-only">{one.name} 기사님이 배차를 받을 사장님</legend>
                    {owners.map((owner) => (
                      <label key={owner.id} className="flex min-h-[44px] items-center gap-3 text-sm">
                        <input type="checkbox" className="h-5 w-5 accent-emerald-500" checked={(one.from || []).includes(owner.id)} onChange={(e) => void send({ action: 'link', id: one.id, ownerId: owner.id, on: e.target.checked })} />{owner.company} 배차도 받기
                      </label>
                    ))}
                  </fieldset>
                )}
              </li>
            ))}
          </ul>
        )}
        {!data && !error && <p role="status" className="mt-4 text-sm text-slate-300">불러오는 중입니다.</p>}
        {error && <p role="alert" className="mt-3 text-sm leading-6 text-rose-200">{error}</p>}
        {data?.on && <form onSubmit={add} className="mt-4 space-y-3 border-t border-white/[0.08] pt-4">
          <label className="block text-sm">이름<input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
          <label className="block text-sm">구글 이메일<input className={INPUT} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} /></label>
          <label className="block text-sm">회사 이름 (배차를 올리는 사장님만)<input className={INPUT} value={company} onChange={(e) => setCompany(e.target.value)} maxLength={40} /></label>
          <p className="text-sm leading-6 text-slate-300">초대하기 전에 본인께 이름과 구글 이메일을 넣는다고 알려 주세요. 처음 로그인할 때 개인정보 글을 보고 동의해야 배차가 보입니다. 1년 동안 들어오지 않으면 초대가 지워집니다.</p>
          <button type="submit" disabled={busy || !name.trim() || !email.trim()} className="min-h-[48px] w-full rounded-lg bg-emerald-600 font-bold text-white hover:bg-emerald-700 disabled:opacity-50">초대하기</button>
        </form>}
      </div>
    </div>
  );
}
