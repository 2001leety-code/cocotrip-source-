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
  const of = (which: Kind) => (which === kindTab ? rows : other);
  const count = (which: Kind, old: boolean) => (live[which] === 'live' ? of(which).filter((row) => (row.status !== 'pending') === old).length : null);
  const now = live[kindTab];
  const doubtful = now === 'live' && kindTab === 'inquiries' ? rows.filter(unsure) : [];
  const list = rows.filter((row) => (row.status !== 'pending') === past && (!past || status === 'all' || row.status === status) && (kindTab === 'claims' || kind === 'all' || inquiryKind(row) === kind));
  const word = (row: ClaimRow): { word: string; tone: ShortTone } => {
    if (unsure(row)) return { word: '갔는지 모름', tone: 'warn' };
    if (row.status !== 'pending') return { word: statusLabels[row.status] ? statusLabels[row.status] : row.status, tone: row.status === 'rejected' ? 'bad' : 'quiet' };
    if (kindTab === 'claims') return { word: '정할 것', tone: 'warn' };
    return row.responseWorkflow?.draftRevision ? { word: '초안 있음', tone: 'good' } : { word: '초안 없음', tone: 'warn' };
  };
  const sub = (row: ClaimRow) => (kindTab === 'claims' ? [row.tripDates, row.receipts?.length ? `영수증 ${row.receipts.length}건` : ''] : [kindLabels[inquiryKind(row)], row.startDate || row.eventDate, row.pax != null ? `${row.pax}명` : '']).filter(Boolean).join(' · ');
  const name = kindTab === 'claims' ? '무료 신청' : '문의';
  return (
    <div className="cs min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="신청과 문의" />
      <main className="cs-main">
        <ShortTabs<Tab> label="신청과 문의 갈래" value={`${kindTab}-${past ? 'past' : 'new'}`} onChange={(next) => { const [to, when] = next.split('-') as [Kind, string]; setPast(when === 'past'); setStatus('all'); if (to !== kindTab) onTab(to); }} tabs={[
          { key: 'inquiries-new', label: '새 문의', count: count('inquiries', false) }, { key: 'inquiries-past', label: '지난 문의', count: count('inquiries', true) },
          { key: 'claims-new', label: '무료 신청', count: count('claims', false) }, { key: 'claims-past', label: '지난 신청', count: count('claims', true) },
        ]} />
        {now === 'failed' && <ShortWarn onRetry={onRetry}>{name} 목록을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
        {doubtful.length > 0 && <ShortWarn onOpen={() => { setSide('answer'); onOpen(doubtful[0].id); }}>답장이 갔는지 모르는 문의가 {doubtful.length}건 있어요. 보낸편지함을 먼저 봐 주세요</ShortWarn>}
        <StaleNote state={now} hasOld={rows.length > 0} />
        <PagedRows label={name} items={list} keyOf={(row) => row.id} empty={now === 'failed' ? '못 읽었어요.' : now !== 'live' ? '서버에 확인하는 중이에요.' : kindTab === 'claims' ? (past ? '지난 신청이 없어요.' : '새 신청이 없어요.') : past ? '지난 문의가 없어요.' : '답할 문의가 없어요.'}
          render={(row) => <ShortRow when={received(row)} title={kindTab === 'claims' ? row.email : inquiryContact(row)} sub={sub(row)} flag={unsure(row)} {...word(row)} onOpen={() => { setSide('info'); onOpen(row.id); }} />} />
        <div className="cs-bar border-t border-white/[0.09]">
          {past ? (
            <select aria-label="상태" className="cs-pickbox" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="all">모든 상태</option>
              {Object.entries(statusLabels).filter(([key]) => key !== 'pending').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          ) : kindTab === 'inquiries' ? (
            <select aria-label="문의 종류" className="cs-pickbox" value={kind} onChange={(event) => onKind(event.target.value as InquiryKind | 'all')}>
              {Object.entries(kindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          ) : <span />}
          <button type="button" className="min-h-[44px] shrink-0 text-[14px] font-semibold text-violet-200" aria-haspopup="dialog" onClick={() => setMore(true)}>접수 메일과 쿠폰</button>
        </div>
      </main>
      {opened && (
        <ReadSheet title={kindTab === 'claims' ? opened.email : inquiryContact(opened)} note={`${received(opened).replace('\n', ' ')}에 받음 · ${statusLabels[opened.status] ? statusLabels[opened.status] : opened.status}`} onClose={() => onOpen(null)}>
          {kindTab === 'inquiries' && opened.status !== 'rejected' ? (
            <>
              <ShortTabs label="문의와 답장" value={side} onChange={setSide} tabs={[{ key: 'info', label: '문의 내용' }, { key: 'answer', label: '답장' }]} />
              {/* 답장을 고치다가 문의 내용을 보러 가도 고친 글이 남게 둘 다 붙여 둔다. */}
              <div hidden={side !== 'info'} className="space-y-3 pt-3">{info(opened)}{decision(opened)}</div>
              <div hidden={side !== 'answer'}>{answer(opened)}</div>
            </>
          ) : <div className="space-y-3">{info(opened)}{decision(opened)}</div>}
        </ReadSheet>
      )}
      {more && <ReadSheet title="접수 메일과 쿠폰" onClose={() => setMore(false)}>{settings}</ReadSheet>}
    </div>
  );
}
