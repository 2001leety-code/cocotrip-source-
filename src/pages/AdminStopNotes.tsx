/**
 * AdminStopNotes — /admin/stop-notes "들르는 곳 안내" (2026-12-23).
 * 배차 글에 붙는 주차·내려 줄 곳·쉬는 날을 운영자가 직접 고친다. 고친 말이 기본 표보다 앞선다.
 * 읽기·저장: /api/admin-stop-notes (관리자 인증). 기사님께 바로 가지 않고, 다음 배차부터 붙는다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Search } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { BackToAdminHome } from '@/components/admin/BackToAdminHome';

type Van = 'ok' | 'tight' | 'no' | 'unknown';
interface Stop {
  id: string; name: string; van: Van; added?: boolean; edited?: string[]; savedOn?: string; checkedOn?: string;
  tell?: string; parking?: string; vanWhy?: string; dropoff?: string; closed?: string; works?: string; limits?: string;
  shut?: { from?: string; to?: string } | null; ask?: string[]; src?: string[]; aliases?: string[];
}
type TextKey = 'tell' | 'parking' | 'vanWhy' | 'dropoff' | 'closed' | 'works' | 'limits';

const FIELDS: { key: TextKey; label: string; hint: string }[] = [
  { key: 'tell', label: '기사님께 꼭 알릴 말', hint: '배차 글에 맨 먼저 보여요. 예: 주차장이 아주 좁아요. 내려만 주고 큰길에서 기다려 주세요' },
  { key: 'parking', label: '주차', hint: '어디에, 몇 대, 얼마' },
  { key: 'vanWhy', label: '큰 차', hint: '스타리아나 스프린터가 들어갈 때 조심할 것' },
  { key: 'dropoff', label: '내려 줄 곳', hint: '손님을 내리고 태우는 자리' },
  { key: 'closed', label: '쉬는 날과 시간', hint: '' },
  { key: 'works', label: '공사', hint: '' },
  { key: 'limits', label: '그 밖에', hint: '' },
];
const VAN: Record<Van, { label: string; cls: string }> = {
  no: { label: '큰 차 못 댐', cls: 'border-red-400/40 bg-red-500/10 text-red-200' },
  tight: { label: '큰 차 빠듯', cls: 'border-amber-400/40 bg-amber-500/10 text-amber-200' },
  unknown: { label: '큰 차 확인 못 함', cls: 'border-gray-600 bg-gray-800 text-gray-300' },
  ok: { label: '큰 차 됨', cls: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200' },
};
const input = 'w-full rounded-lg border border-gray-700 bg-[#0a0b14] p-3 text-base text-white placeholder:text-gray-500 focus:border-emerald-400 focus:outline-none';

type Draft = Record<TextKey, string> & { van: Van; from: string; to: string; name: string; aliases: string };
const draftOf = (s?: Stop): Draft => ({
  tell: s?.tell || '', parking: s?.parking || '', vanWhy: s?.vanWhy || '', dropoff: s?.dropoff || '', closed: s?.closed || '', works: s?.works || '', limits: s?.limits || '',
  van: s?.van || 'unknown', from: s?.shut?.from || '', to: s?.shut?.to || '', name: s?.name || '', aliases: (s?.aliases || []).filter((a) => a !== s?.name).join(', '),
});

/** 목록에 보이는 한 줄: 배차 글에 맨 먼저 갈 말. */
const summaryOf = (s: Stop) => {
  const line = [s.tell, s.van === 'no' || s.van === 'tight' ? s.vanWhy : '', s.parking].find(Boolean);
  return line ? line : '주차 안내를 아직 못 찾았어요';
};

/** 바뀐 칸만 보낸다. 안 건드린 칸은 기본 표가 나중에 고쳐지면 따라간다. */
function changes(before: Draft, now: Draft, isNew: boolean) {
  const out: Record<string, unknown> = {};
  for (const { key } of FIELDS) if (now[key].trim() !== before[key].trim()) out[key] = now[key];
  if (now.van !== before.van || isNew) out.van = now.van;
  if (now.from !== before.from || now.to !== before.to) out.shut = { from: now.from, to: now.to };
  return out;
}

export default function AdminStopNotes() {
  const { user } = useAuth();
  const [stops, setStops] = useState<Stop[] | null>(null);
  const [problem, setProblem] = useState('');
  const [stale, setStale] = useState(false);
  const [query, setQuery] = useState('');
  const [hardOnly, setHardOnly] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(draftOf());
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  const call = useCallback(async (init?: RequestInit) => {
    if (!user) throw new Error('로그인이 필요해요.');
    const res = await fetch('/api/admin-stop-notes', {
      ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) throw new Error(json?.error || `읽지 못했어요 (${res.status}).`);
    return json;
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let gone = false;
    call().then((json) => { if (!gone) { setStops(json.stops); setStale(!!json.stale); setProblem(''); } })
      .catch((err: Error) => { if (!gone) setProblem(err.message); });
    return () => { gone = true; };
  }, [user, call]);

  const shown = useMemo(() => (stops || []).filter((s) => (!hardOnly || s.van === 'no' || s.van === 'tight')
    && (!query.trim() || [s.name, ...(s.aliases || [])].some((n) => n.toLowerCase().includes(query.trim().toLowerCase())))), [stops, query, hardOnly]);
  const openStop = stops?.find((s) => s.id === openId);

  const open = (stop?: Stop) => { setOpenId(stop ? stop.id : 'new'); setDraft(draftOf(stop)); setSaid(null); };
  const post = async (body: object, done: string) => {
    setSaving(true); setSaid(null);
    try {
      const { stop, id } = await call({ method: 'POST', body: JSON.stringify(body) });
      setStops((list) => {
        const rest = (list || []).filter((s) => s.id !== id);
        if (!stop) return rest;
        return (list || []).some((s) => s.id === id) ? (list || []).map((s) => (s.id === id ? stop : s)) : [stop, ...rest];
      });
      if (stop) { setOpenId(stop.id); setDraft(draftOf(stop)); } else setOpenId(null);
      setSaid({ ok: true, text: done });
    } catch (err) {
      setSaid({ ok: false, text: err instanceof Error ? err.message : '저장하지 못했어요.' });
    } finally { setSaving(false); }
  };
  const save = () => {
    const isNew = openId === 'new';
    const fields = changes(draftOf(openStop), draft, isNew);
    if (isNew) { fields.name = draft.name; }
    if (isNew || openStop?.added) { fields.name = draft.name; fields.aliases = draft.aliases.split(','); }
    if (!Object.keys(fields).length) { setSaid({ ok: true, text: '바뀐 것이 없어요.' }); return; }
    void post(isNew ? { create: true, fields } : { id: openId, fields }, '저장했어요. 다음 배차부터 이 말이 붙어요.');
  };
  const reset = () => {
    if (!openStop) return;
    if (!window.confirm(openStop.added ? `${openStop.name}을(를) 목록에서 없앨까요?` : '적어 두신 말을 지우고 처음 안내로 되돌릴까요?')) return;
    void post({ id: openStop.id, reset: true }, openStop.added ? '없앴어요.' : '처음 안내로 되돌렸어요.');
  };

  const editor = (
    <div className="space-y-4 border-t border-gray-800 p-4">
      {(openId === 'new' || openStop?.added) && (
        <>
          <label className="block text-sm font-medium text-gray-200">장소 이름
            <input className={`${input} mt-1.5`} value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="block text-sm font-medium text-gray-200">다르게 부르는 이름
            <input className={`${input} mt-1.5`} value={draft.aliases} placeholder="영어 이름처럼 손님이 적을 만한 말. 쉼표로 나눠요" onChange={(e) => setDraft({ ...draft, aliases: e.target.value })} />
          </label>
        </>
      )}
      {FIELDS.map(({ key, label, hint }) => (
        <label key={key} className="block text-sm font-medium text-gray-200">{label}
          {openStop?.edited?.includes(key) && <span className="ml-2 text-xs font-normal text-emerald-300">직접 고침</span>}
          <textarea className={`${input} mt-1.5 resize-y`} rows={2} maxLength={300} placeholder={hint} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
        </label>
      ))}
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-gray-200">큰 차 자리</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(VAN) as Van[]).map((v) => (
            <button key={v} type="button" aria-pressed={draft.van === v} onClick={() => setDraft({ ...draft, van: v })}
              className={`min-h-[44px] rounded-lg border px-3 text-sm ${draft.van === v ? VAN[v].cls : 'border-gray-700 text-gray-400'}`}>{VAN[v].label}</button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-gray-200">잠시 닫는 기간 <span className="text-xs font-normal text-gray-400">그 사이 날짜면 배차 전에 알려 드려요</span></legend>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="닫는 첫날" className={`${input} max-w-[180px]`} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          <span className="text-gray-400">부터</span>
          <input type="date" aria-label="닫는 마지막 날" className={`${input} max-w-[180px]`} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          <span className="text-gray-400">까지</span>
        </div>
      </fieldset>
      {!!openStop?.ask?.length && (
        <div className="rounded-lg bg-white/[0.04] p-3 text-sm text-gray-300">
          <p className="mb-1 font-medium text-gray-100">아직 모르는 것</p>
          <ul className="list-disc space-y-0.5 pl-5">{openStop.ask.map((a) => <li key={a}>{a}</li>)}</ul>
          <p className="mt-2 text-xs text-gray-400">기사님 글에는 안 들어가요.</p>
        </div>
      )}
      {!!openStop?.src?.length && (
        <p className="text-xs text-gray-400">{openStop.checkedOn}에 본 안내: {openStop.src.map((u, i) => (
          <a key={u} href={u} target="_blank" rel="noreferrer" className="mr-2 underline hover:text-gray-200">{i + 1}. {new URL(u).hostname}</a>))}</p>
      )}
      {said && <p role="status" className={`rounded-lg border p-3 text-sm ${said.ok ? 'border-emerald-500/30 text-emerald-300' : 'border-red-500/30 text-red-300'}`}>{said.text}</p>}
      <div className="flex gap-2">
        {(openStop?.added || !!openStop?.edited?.length) && (
          <button type="button" disabled={saving} onClick={reset} className="min-h-[48px] flex-1 rounded-lg bg-gray-800 font-medium text-white disabled:opacity-50">{openStop?.added ? '없애기' : '처음 안내로'}</button>
        )}
        <button type="button" disabled={saving} onClick={save} className="flex min-h-[48px] flex-[2] items-center justify-center gap-2 rounded-lg bg-emerald-500 font-bold text-black disabled:opacity-50">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}저장
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0a0b14] px-4 pb-16 pt-20 text-white" translate="no">
      <div className="mx-auto max-w-2xl">
        <BackToAdminHome />
        <h1 className="mt-4 text-2xl font-bold">들르는 곳 안내</h1>
        <p className="mt-1 text-sm text-gray-300">배차하면 기사님 글에 자동으로 붙어요. 직접 아시는 것을 적으면 그 말이 먼저 가요.</p>
        <div className="mt-4 flex gap-2">
          <label className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            <input aria-label="장소 찾기" placeholder="장소 찾기" value={query} onChange={(e) => setQuery(e.target.value)} className={`${input} pl-9`} />
          </label>
          <button type="button" onClick={() => open()} className="flex min-h-[48px] items-center gap-1 rounded-lg border border-emerald-500/40 px-3 text-sm text-emerald-300"><Plus className="h-4 w-4" />새 장소</button>
        </div>
        <label className="mt-3 inline-flex min-h-[44px] items-center gap-2 text-sm text-gray-200">
          <input type="checkbox" className="h-5 w-5 accent-emerald-500" checked={hardOnly} onChange={(e) => setHardOnly(e.target.checked)} />큰 차를 대기 어려운 곳만
        </label>
        {stale && <p className="mt-2 rounded-lg border border-amber-500/30 p-3 text-sm text-amber-200">적어 두신 말을 지금 못 읽었어요. 아래는 처음 안내예요. 새로고침한 뒤 고쳐 주세요.</p>}
        {problem && <p role="alert" className="mt-4 rounded-lg border border-red-500/30 p-3 text-sm text-red-300">{problem}</p>}
        {!stops && !problem && <p className="mt-8 flex items-center justify-center gap-2 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" />불러오는 중</p>}
        {openId === 'new' && <div className="mt-4 rounded-xl border border-emerald-500/40 bg-[#12131C]"><p className="p-4 font-bold">새 장소</p>{editor}</div>}
        {openId === null && said && <p role="status" className="mt-3 text-sm text-emerald-300">{said.text}</p>}
        <ul className="mt-4 space-y-2">
          {shown.map((s) => (
            <li key={s.id} className="rounded-xl border border-gray-800 bg-[#12131C]">
              <button type="button" aria-expanded={openId === s.id} onClick={() => (openId === s.id ? setOpenId(null) : open(s))} className="w-full p-4 text-left">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{s.name}</span>
                  <span className={`rounded-full border px-2 py-0.5 text-xs ${VAN[s.van].cls}`}>{VAN[s.van].label}</span>
                  {!!s.edited?.length && <span className="text-xs text-emerald-300">직접 고침{s.savedOn ? ` ${s.savedOn.slice(5).replace('-', '/')}` : ''}</span>}
                </span>
                <span className="mt-1 block text-sm text-gray-300">{summaryOf(s)}</span>
              </button>
              {openId === s.id && editor}
            </li>
          ))}
        </ul>
        {stops && !shown.length && <p className="mt-8 text-center text-gray-400">그런 장소가 없어요. "새 장소"로 넣을 수 있어요.</p>}
      </div>
    </div>
  );
}
