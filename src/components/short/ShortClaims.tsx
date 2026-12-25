import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ClaimRow } from '@/pages/AdminClaims';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StaleNote } from '@/components/admin/StaleNote';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { inquiryContact, inquiryKind, type InquiryKind } from '@/lib/inquiryAdmin';
import type { LiveState } from '@/lib/watchFresh';

type Kind = 'inquiries' | 'claims';
type Tab = `${Kind}-${'new' | 'past'}`;
const received = (row: ClaimRow) => { const ms = row.createdAt?.toMillis(); if (!ms) return '때\n모름'; const iso = new Date(ms + 9 * 3_600_000).toISOString(); return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}\n${iso.slice(11, 16)}`; };
/** 메일이 갔는지 모르는 문의. 다시 보내기 전에 사람이 확인해야 한다. */
const unsure = (row: ClaimRow) => row.responseWorkflow?.deliveryStatus === 'outcome_unknown';

/** 신청과 문의 짧게 보기: 새 것이 몇 건인지 먼저. 한 건을 누르면 내용과 답장이 창에서 나뉘어 보인다. */
export function ShortClaims({ rows, other, tab: kindTab, onTab, live, onRetry, kind, onKind, kindLabels, statusLabels, opened, onOpen, info, decision, answer, settings }: {
  rows: ClaimRow[]; other: ClaimRow[]; tab: Kind; onTab: (tab: Kind) => void; live: Record<Kind, LiveState>; onRetry: () => void;
  kind: InquiryKind | 'all'; onKind: (kind: InquiryKind | 'all') => void; kindLabels: Record<InquiryKind | 'all', string>; statusLabels: Record<string, string>;
  opened: ClaimRow | undefined; onOpen: (id: string | null) => void;
  info: (row: ClaimRow) => ReactNode; decision: (row: ClaimRow) => ReactNode; answer: (row: ClaimRow) => ReactNode; settings: ReactNode;
}) {
  const [past, setPast] = useState(false);
  const [status, setStatus] = useState('all');
  const [side, setSide] = useState<'info' | 'answer'>('info');
  const [more, setMore] = useState(false);
  const [looking, setLooking] = useState(false);
  const of = (which: Kind) => (which === kindTab ? rows : other);
  const count = (which: Kind, old: boolean) => (live[which] === 'live' ? of(which).filter((row) => (row.status !== 'pending') === old).length : null);
  const now = live[kindTab];
  // 다시 읽지 못했거나 신청 갈래를 보고 있어도 이 경고는 남긴다. 앞서 읽은 것이라도 사라지면 두 번 보낼 수 있다.
  const doubtful = of('inquiries').filter(unsure);
  const check = (row: ClaimRow) => { setLooking(false); setSide('answer'); if (kindTab !== 'inquiries') onTab('inquiries'); onOpen(row.id); };
  const list = rows.filter((row) => (row.status !== 'pending') === past && (!past || status === 'all' || row.status === status) && (kindTab === 'claims' || kind === 'all' || inquiryKind(row) === kind));
  const word = (row: ClaimRow): { word: string; tone: ShortTone } => {
    if (unsure(row)) return { word: '갔는지 모름', tone: 'warn' };
    if (row.status !== 'pending') return { word: statusLabels[row.status] ? statusLabels[row.status] : row.status, tone: row.status === 'rejected' ? 'bad' : 'quiet' };
    if (kindTab === 'claims') return { word: '정할 것', tone: 'warn' };
    return row.responseWorkflow?.draftRevision ? { word: '초안 있음', tone: 'good' } : { word: '초안 없음', tone: 'warn' };
  };
  const sub = (row: ClaimRow) => (kindTab === 'claims' ? [row.tripDates, row.receipts?.length ? `영수증 ${row.receipts.length}건` : ''] : [kindLabels[inquiryKind(row)], row.startDate || row.eventDate, row.pax != null ? `${row.pax}명` : '']).filter(Boolean).join(' · ');
  /** 이번에 열어 본 문의. 창을 닫아도 답장 칸을 없애지 않는다. */
  const [seen, setSeen] = useState<string[]>([]);
  if (opened && kindTab === 'inquiries' && !seen.includes(opened.id)) setSeen([...seen, opened.id]);
  const note = (row: ClaimRow) => `${received(row).replace('\n', ' ')}에 받음 · ${statusLabels[row.status] ? statusLabels[row.status] : row.status}`;
  const name = kindTab === 'claims' ? '무료 신청' : '문의';
  return (
    <div className="cs min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="신청과 문의" />
      <main className="cs-main">
        <ShortTabs<Tab> label="신청과 문의 갈래" value={`${kindTab}-${past ? 'past' : 'new'}`} onChange={(next) => { const [to, when] = next.split('-') as [Kind, string]; setPast(when === 'past'); setStatus('all'); onKind('all'); if (to !== kindTab) onTab(to); }} tabs={[
          { key: 'inquiries-new', label: '새 문의', count: count('inquiries', false) }, { key: 'inquiries-past', label: '지난 문의', count: count('inquiries', true) },
          { key: 'claims-new', label: '무료 신청', count: count('claims', false) }, { key: 'claims-past', label: '지난 신청', count: count('claims', true) },
        ]} />
        {now === 'failed' && <ShortWarn onRetry={onRetry}>{name} 목록을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
        {doubtful.length > 0 && <ShortWarn onOpen={() => { if (doubtful.length === 1) check(doubtful[0]); else setLooking(true); }}>{live.inquiries === 'live' ? '' : '앞서 읽었을 때 '}답장이 갔는지 모르는 문의가 {doubtful.length}건 {live.inquiries === 'live' ? '있어요' : '있었어요'}. 보낸편지함을 먼저 봐 주세요</ShortWarn>}
        <StaleNote state={now} hasOld={rows.length > 0} />
        <PagedRows label={name} items={list} keyOf={(row) => row.id} empty={now === 'failed' ? '못 읽었어요.' : now !== 'live' ? '서버에 확인하는 중이에요.' : kindTab === 'claims' ? (past ? '지난 신청이 없어요.' : '새 신청이 없어요.') : past ? '지난 문의가 없어요.' : '답할 문의가 없어요.'}
          render={(row) => <ShortRow when={received(row)} title={kindTab === 'claims' ? row.email : inquiryContact(row)} sub={sub(row)} flag={unsure(row)} {...word(row)} onOpen={() => { setSide('info'); onOpen(row.id); }} />} />
        <div className="cs-bar border-t border-white/[0.09]">
          <div className="flex min-w-0 gap-2">
          {past && (
            <select aria-label="상태" className="cs-pickbox" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="all">모든 상태</option>
              {Object.entries(statusLabels).filter(([key]) => key !== 'pending').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          )}
          {kindTab === 'inquiries' && (
            <select aria-label="문의 종류" className="cs-pickbox" value={kind} onChange={(event) => onKind(event.target.value as InquiryKind | 'all')}>
              {Object.entries(kindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          )}
          </div>
          <button type="button" className="min-h-[44px] shrink-0 text-[14px] font-semibold text-violet-200" aria-haspopup="dialog" onClick={() => setMore(true)}>접수 메일과 쿠폰</button>
        </div>
      </main>
      {opened && kindTab === 'claims' && (
        <ReadSheet key={opened.id} title={opened.email} note={note(opened)} onClose={() => onOpen(null)}><div className="space-y-3">{info(opened)}{decision(opened)}</div></ReadSheet>
      )}
      {/* 문의마다 창과 답장 칸이 따로 있다. 닫거나 다른 문의로 넘어가도 고치던 답장이 남고, 다른 문의에 섞이지 않는다. */}
      {kindTab === 'inquiries' && rows.filter((row) => seen.includes(row.id)).map((row) => (
        <ReadSheet key={row.id} show={row.id === opened?.id} title={inquiryContact(row)} note={note(row)} onClose={() => onOpen(null)}>
          {row.status !== 'rejected' ? (
            <>
              <ShortTabs label="문의와 답장" value={side} onChange={setSide} tabs={[{ key: 'info', label: '문의 내용' }, { key: 'answer', label: '답장' }]} />
              <div hidden={side !== 'info'} className="space-y-3 pt-3">{info(row)}{decision(row)}</div>
              <div hidden={side !== 'answer'}>{answer(row)}</div>
            </>
          ) : <div className="space-y-3">{info(row)}{decision(row)}</div>}
        </ReadSheet>
      ))}
      {looking && !opened && (
        <ReadSheet title="답장이 갔는지 모르는 문의" note="보낸편지함에 있는지 먼저 봐 주세요. 확인하기 전에 다시 보내면 손님이 두 번 받을 수 있어요." onClose={() => setLooking(false)}>
          {doubtful.map((row) => <ShortRow key={row.id} when={received(row)} title={inquiryContact(row)} sub={[kindLabels[inquiryKind(row)], row.startDate || row.eventDate].filter(Boolean).join(' · ')} flag onOpen={() => check(row)} />)}
        </ReadSheet>
      )}
      {more && <ReadSheet title="접수 메일과 쿠폰" onClose={() => setMore(false)}>{settings}</ReadSheet>}
    </div>
  );
}
