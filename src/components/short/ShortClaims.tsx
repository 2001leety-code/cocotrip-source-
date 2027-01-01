import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ClaimRow } from '@/pages/AdminClaims';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StaleNote } from '@/components/admin/StaleNote';
import { MakeQuoteLink } from '@/components/short/MakeQuoteLink';
import { HoldButton, Stamp } from '@/components/glance/Feel';
import { ReadSheet, Sheet } from '@/components/glance/Sheet';
import { AllClear, PagedRows, ShortFacts, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { inquiryContact, inquiryKind, isServerVerifiedInquiryQuote, REGION_LABELS, type InquiryKind } from '@/lib/inquiryAdmin';
import type { LiveState } from '@/lib/watchFresh';

type Kind = 'inquiries' | 'claims';
type Tab = `${Kind}-${'new' | 'past'}`;
const received = (row: ClaimRow) => { const ms = row.createdAt?.toMillis(); if (!ms) return '때\n모름'; const iso = new Date(ms + 9 * 3_600_000).toISOString(); return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}\n${iso.slice(11, 16)}`; };
/** 메일이 갔는지 모르는 문의. 다시 보내기 전에 사람이 확인해야 한다. */
const unsure = (row: ClaimRow) => row.responseWorkflow?.deliveryStatus === 'outcome_unknown';

const THEMES: Record<string, string> = { 'K-pop': '케이팝', Food: '음식', History: '역사', Nature: '자연', Shopping: '쇼핑', Photo: '사진' };
/** 문의 종이의 이름과 값. 읽는 순서대로: 언제, 몇 명, 어디, 얼마, 누구. */
const factsOf = (row: ClaimRow): [string, ReactNode][] => [
  ['여행', [row.startDate || row.eventDate, row.pax != null ? `${row.pax}명` : '', row.dayCount != null ? `${row.dayCount}일` : ''].filter(Boolean).join(', ')],
  ['지역', row.region ? REGION_LABELS[row.region] || row.region : ''], ['테마', row.theme && THEMES[row.theme] ? THEMES[row.theme] : row.theme], ['예산', row.budget],
  ['투어', typeof row.recommendedTour === 'string' && typeof row.quotedKRW === 'number' && Number.isFinite(row.quotedKRW) ? `${row.recommendedTour}, ₩${row.quotedKRW.toLocaleString()}${row.hours ? `, ${row.hours}시간` : ''} (${isServerVerifiedInquiryQuote(row) ? '서버 계산 참고견적' : '과거 앱 예상가, 다시 확인 필요'})` : ''],
  ['손님', row.name], ['전화', row.phone], ['왓츠앱', row.whatsapp], ['거절 이유', row.status === 'rejected' ? row.rejectReason : ''],
  ['플랜', row.planId ? <a key="plan" href={`/my-plans/${row.planId}`} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-4">{row.planId}</a> : ''],
];

function Reject({ row, busy, onBack, onReject }: { row: ClaimRow; busy: boolean; onBack: () => void; onReject: (row: ClaimRow, reason: string | null) => Promise<string> }) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState(false);
  const gone = row.status !== 'pending';
  return (
    <div className="cs-step-in">
      <h2 className="cs-ask">이 문의를 거절할까요?</h2>
      <p className="cg-why mt-1 break-all">{inquiryContact(row)}</p>
      {done ? <div className="cs-paper h-24"><Stamp text="거절" tone="back" /></div> : gone ? (
        <div role="alert" className="cs-warns"><p>그사이 이 문의의 상태가 바뀌었어요. 거절하지 않았어요. 뒤로 가서 지금 상태를 봐 주세요.</p></div>
      ) : (
        <>
          <label className="cs-input">거절 이유 (안 적어도 돼요)<input value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} /></label>
          <p className="cg-why mt-3">기록에만 남아요. 손님께는 아무것도 안 나가요.</p>
          {problem && <div role="alert" className="cs-warns"><p>{/못 받|확인하지 못|연결|응답/.test(problem) ? '' : '안 됐어요. '}{problem}</p></div>}
        </>
      )}
      <div className="cs-acts">
        <button type="button" className="cg-button" onClick={onBack}>뒤로</button>
        {!done && !gone && <HoldButton busy={busy} disabled={busy} onDone={() => { void onReject(row, reason.trim() || null).then((bad) => { setProblem(bad); setDone(!bad); }); }}>꾹 눌러 거절</HoldButton>}
      </div>
    </div>
  );
}

/** 신청과 문의 짧게 보기: 새 것이 몇 건인지 먼저. 한 건을 누르면 내용과 답장이 창에서 나뉘어 보인다. */
export function ShortClaims({ rows, other, tab: kindTab, onTab, live, onRetry, kind, onKind, kindLabels, statusLabels, opened, onOpen, info, decision, answer, words, busy, onReject, settings }: {
  rows: ClaimRow[]; other: ClaimRow[]; tab: Kind; onTab: (tab: Kind) => void; live: Record<Kind, LiveState>; onRetry: () => void;
  kind: InquiryKind | 'all'; onKind: (kind: InquiryKind | 'all') => void; kindLabels: Record<InquiryKind | 'all', string>; statusLabels: Record<string, string>;
  opened: ClaimRow | undefined; onOpen: (id: string | null) => void;
  info: (row: ClaimRow) => ReactNode; decision: (row: ClaimRow) => ReactNode; answer: (row: ClaimRow, onBack: () => void) => ReactNode;
  /** 손님이 쓴 글(한국어 먼저). */
  words: (row: ClaimRow) => ReactNode; busy: boolean;
  /** 거절로 적는다. 안 되면 까닭을 돌려준다. 손님께는 아무것도 나가지 않는다. */
  onReject: (row: ClaimRow, reason: string | null) => Promise<string>; settings: ReactNode;
}) {
  const [past, setPast] = useState(false);
  const [status, setStatus] = useState('all');
  // 어느 문의의 쪽인지 함께 둔다. 알림을 눌러 다른 문의로 바뀌면 거절 쪽이 따라가지 않는다.
  const [page, setPage] = useState<{ id: string; side: 'info' | 'answer' | 'no' }>({ id: '', side: 'info' });
  const side = opened && page.id === opened.id ? page.side : 'info';
  const [more, setMore] = useState(false);
  const [looking, setLooking] = useState(false);
  const of = (which: Kind) => (which === kindTab ? rows : other);
  const count = (which: Kind, old: boolean) => (live[which] === 'live' ? of(which).filter((row) => (row.status !== 'pending') === old).length : null);
  const now = live[kindTab];
  // 다시 읽지 못했거나 신청 갈래를 보고 있어도 이 경고는 남긴다. 앞서 읽은 것이라도 사라지면 두 번 보낼 수 있다.
  const doubtful = of('inquiries').filter(unsure);
  const check = (row: ClaimRow) => { setLooking(false); setPage({ id: row.id, side: 'answer' }); if (kindTab !== 'inquiries') onTab('inquiries'); onOpen(row.id); };
  const list = rows.filter((row) => (row.status !== 'pending') === past && (!past || status === 'all' || row.status === status) && (kindTab === 'claims' || kind === 'all' || inquiryKind(row) === kind));
  const word = (row: ClaimRow): { word: string; tone: ShortTone } => {
    if (unsure(row)) return { word: '갔는지 모름', tone: 'warn' };
    if (row.status !== 'pending') return { word: statusLabels[row.status] ? statusLabels[row.status] : row.status, tone: row.status === 'rejected' ? 'bad' : 'quiet' };
    if (kindTab === 'claims') return { word: '정할 것', tone: 'warn' };
    return row.responseWorkflow?.draftRevision ? { word: '초안 있음', tone: 'good' } : { word: '초안 없음', tone: 'warn' };
  };
  const sub = (row: ClaimRow) => [row.tripDates, row.receipts?.length ? `영수증 ${row.receipts.length}건` : ''].filter(Boolean).join(', ');
  /** 문의 한 줄은 주소가 아니라 무슨 여행인지가 먼저. */
  const what = (row: ClaimRow) => [kindLabels[inquiryKind(row)], row.pax != null ? `${row.pax}명` : ''].filter(Boolean).join(' ');
  const tripDay = (row: ClaimRow) => { const date = /^\d{4}-(\d{2})-(\d{2})/.exec(row.startDate || row.eventDate || ''); return date ? `${Number(date[1])}월 ${Number(date[2])}일 여행` : ''; };
  /** 이번에 열어 본 문의. 창을 닫아도 답장 칸을 없애지 않는다. */
  const [seen, setSeen] = useState<string[]>([]);
  if (opened && kindTab === 'inquiries' && !seen.includes(opened.id)) setSeen([...seen, opened.id]);
  const note = (row: ClaimRow) => `${received(row).replace('\n', ' ')}에 받음 · ${statusLabels[row.status] ? statusLabels[row.status] : row.status}`;
  const name = kindTab === 'claims' ? '무료 신청' : '문의';
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="신청과 문의" />
      <main className="cs-main">
        <ShortTabs<Tab> label="신청과 문의 갈래" value={`${kindTab}-${past ? 'past' : 'new'}`} onChange={(next) => { const [to, when] = next.split('-') as [Kind, string]; setPast(when === 'past'); setStatus('all'); onKind('all'); if (to !== kindTab) onTab(to); }} tabs={[
          { key: 'inquiries-new', label: '새 문의', count: count('inquiries', false) }, { key: 'inquiries-past', label: '지난 문의', count: count('inquiries', true) },
          { key: 'claims-new', label: '무료 신청', count: count('claims', false) }, { key: 'claims-past', label: '지난 신청', count: count('claims', true) },
        ]} />
        {now === 'failed' && <ShortWarn onRetry={onRetry}>{name} 목록을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
        {doubtful.length > 0 && <ShortWarn onOpen={() => { if (doubtful.length === 1) check(doubtful[0]); else setLooking(true); }}>{live.inquiries === 'live' ? '' : '앞서 읽었을 때 '}답장이 갔는지 모르는 문의가 {doubtful.length}건 {live.inquiries === 'live' ? '있어요' : '있었어요'}. 보낸편지함을 먼저 봐 주세요</ShortWarn>}
        <StaleNote state={now} hasOld={rows.length > 0} />
        <PagedRows key={`${kindTab}:${past}`} label={name} items={list} rowHeight={past ? 62 : 88} grow={past ? 0 : 118} keyOf={(row) => row.id} empty={now === 'failed' ? '못 읽었어요.' : now !== 'live' ? '서버에 확인하는 중이에요.' : kindTab === 'claims' ? (past ? '지난 신청이 없어요.' : '새 신청이 없어요.') : past ? '지난 문의가 없어요.' : <AllClear>답할 문의가 없어요.</AllClear>}
          render={(row) => <ShortRow when={received(row)} title={kindTab === 'claims' ? row.email : what(row)} sub={kindTab === 'claims' ? sub(row) : [tripDay(row), inquiryContact(row)].filter(Boolean).join(', ')} flag={unsure(row)} todo={!past} {...word(row)} onOpen={() => { setPage({ id: row.id, side: 'info' }); onOpen(row.id); }} />} />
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
        <Sheet key={row.id} show={row.id === opened?.id} title={inquiryContact(row)} onClose={() => onOpen(null)}>
          <div hidden={side !== 'info'}>
            <h2 className="cg-sheet-title">{what(row)}</h2>
            <p className="cg-why mt-1 break-all">{inquiryContact(row)}, {note(row)}</p>
            {unsure(row) && <div role="alert" className="cs-warns"><p>답장이 갔는지 몰라요. 보낸편지함을 먼저 봐 주세요.</p></div>}
            <div className="cs-paper">
              {words(row)}
              <hr />
              <ShortFacts rows={factsOf(row)} />
            </div>
            {row.status !== 'rejected' && <MakeQuoteLink seed={{ guestName: row.name || '', guestEmail: row.email || '', date: row.startDate || row.eventDate || '', pax: row.pax == null ? 0 : row.pax }} />}
            <div className="cs-acts">
              <button type="button" className="cg-button" onClick={() => onOpen(null)}>닫기</button>
              {row.status === 'pending' && <button type="button" className="cg-button" disabled={busy || now !== 'live'} onClick={() => setPage({ id: row.id, side: 'no' })}>거절</button>}
              {row.status !== 'rejected' && <button type="button" className="cg-button is-filled flex-[1.7]" onClick={() => setPage({ id: row.id, side: 'answer' })}>{row.responseWorkflow?.deliveryStatus === 'sent' ? '보낸 답장 보기' : '답장 쓰기'}</button>}
            </div>
          </div>
          {row.status !== 'rejected' && <div hidden={side !== 'answer'}>{answer(row, () => setPage({ id: row.id, side: 'info' }))}</div>}
          {/* 거절하면 상태가 바로 바뀐다. 도장을 보고 뒤로 갈 때까지 이 칸을 남긴다. */}
          {row.id === opened?.id && side === 'no' && <Reject row={row} busy={busy || now !== 'live'} onBack={() => setPage({ id: row.id, side: 'info' })} onReject={onReject} />}
        </Sheet>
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
