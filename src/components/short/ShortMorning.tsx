import type { ReactNode } from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortLead, ShortLines, ShortNote, ShortWarn } from '@/components/short/ShortParts';
import type { NumberLine } from '@/components/short/ShortParts';

export type MorningNumber = NumberLine;

/** 어제 회사 한 장: 어제 번 돈이 크게, 그다음 숫자들. 못 읽은 것은 0이 아니라 모른다고 적는다. */
export function ShortMorning({ yesterday, four, lines, missing, state, loading, onReload, note }: {
  /** 어제 매출. 못 읽었으면 null */ yesterday: { usd: number; note: string } | null; four: MorningNumber[]; lines: MorningNumber[]; missing: boolean;
  /** 아직 보여 줄 것이 없을 때의 말 */ state: string | null; loading: boolean; onReload: () => void; note: ReactNode;
}) {
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="어제 회사 한 장" detail="한국 시간 기준" onRefresh={onReload} refreshing={loading} />
      <main className="cs-main">
        {state ? <div className="cs-empty">{state}</div> : (
          <>
            {missing && <ShortWarn onRetry={onReload}>일부 숫자를 못 읽었어요. 0이라는 뜻이 아니에요.</ShortWarn>}
            {yesterday ? <ShortLead value={Math.round(yesterday.usd * 100)} format={(cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0 })}`} note={yesterday.note} /> : <p className="cs-lead"><b>모름</b><span>어제 매출을 못 읽었어요</span></p>}
            <div className="cs-four border-t border-white/[0.13]">{four.map((item) => <div key={item.name}><span>{item.name}</span><b>{item.value}</b><span>{item.note || ' '}</span></div>)}</div>
            <ShortLines rows={lines} />
            <div className="cs-bar border-t border-white/[0.09]"><ShortNote title="세는 법" label="세는 법">{note}</ShortNote></div>
          </>
        )}
      </main>
    </div>
  );
}
