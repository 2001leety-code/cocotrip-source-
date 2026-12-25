import { useState } from 'react';
import type { ReactNode } from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortRow, ShortTabs, ShortWarn } from '@/components/short/ShortParts';

type Tab = 'queue' | 'reports' | 'hidden';
export interface ModerationRow { key: string; title: string; sub: string; word: string; /** 지금까지의 카드 그대로(승인, 숨김, 되돌리기 단추 포함) */ card: ReactNode }

/** 커뮤니티 안전 관리 짧게 보기: 검토할 글, 신고, 신고로 숨긴 글을 갈래로. 처리하면 줄이 사라지고 창도 닫힌다. */
export function ShortModeration({ title, busy, failed, notice, onReload, words, more, moreBusy, counts, frame, queue, reports, hidden }: {
  title: string; busy: boolean; failed: boolean; notice: string; onReload: () => void; more: (() => void) | null; moreBusy: boolean; counts: { pendingReview: number; openReports: number } | null;
  /** 카드의 모양은 커뮤니티 화면이 가진 CSS 가 정한다. */
  frame: (card: ReactNode) => ReactNode;
  words: { pending: string; reportsTitle: string; autoHidden: string; autoHiddenDetail: string; empty: string; loadFailed: string; more: string }; queue: ModerationRow[]; reports: ModerationRow[]; hidden: ModerationRow[];
}) {
  const [picked, setPicked] = useState<Tab | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const lists = { queue, reports, hidden };
  const tab = picked ? picked : queue.length ? 'queue' : 'reports';
  const open = lists[tab].find((row) => row.key === openKey);
  return (
    <div className="cs min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title={title} onRefresh={onReload} refreshing={busy} />
      <div className="cs-main">
        <ShortTabs<Tab> label={title} value={tab} onChange={(next) => { setPicked(next); setOpenKey(null); }} tabs={[
          { key: 'queue', label: words.pending, count: counts ? counts.pendingReview : null }, { key: 'reports', label: words.reportsTitle, count: counts ? counts.openReports : null },
          { key: 'hidden', label: words.autoHidden, count: counts ? `${hidden.length}${more ? '+' : ''}` : null },
        ]} />
        {failed && <ShortWarn onRetry={onReload}>{words.loadFailed}</ShortWarn>}
        {notice && <ShortWarn>{notice}</ShortWarn>}
        <PagedRows label={title} items={lists[tab]} keyOf={(row) => row.key} empty={busy ? '…' : failed ? words.loadFailed : words.empty} render={(row) => <ShortRow title={row.title} sub={row.sub} word={row.word} tone="warn" onOpen={() => setOpenKey(row.key)} />} />
        {tab === 'hidden' && (
          <div className="cs-bar border-t border-white/[0.09]">
            <p className="text-[13px] leading-5 text-slate-400">{words.autoHiddenDetail}</p>
            {more && <button type="button" className="min-h-[44px] shrink-0 text-[14px] font-semibold text-violet-200" disabled={moreBusy} onClick={more}>{words.more}</button>}
          </div>
        )}
      </div>
      {open && <ReadSheet title={open.title} onClose={() => setOpenKey(null)}>{frame(open.card)}</ReadSheet>}
    </div>
  );
}
