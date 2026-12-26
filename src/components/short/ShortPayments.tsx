import { useState } from 'react';
import type { ReactNode } from 'react';
import type { PendingBooking, StatusFilter } from '@/pages/AdminPayments';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StaleNote } from '@/components/admin/StaleNote';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortNote, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { productName } from '@/lib/controlGlance';
import type { LiveState } from '@/lib/watchFresh';

const WORD: Record<string, { word: string; tone: ShortTone }> = {
  AWAITING_VERIFICATION: { word: '입금 대기', tone: 'warn' }, CONFIRMED: { word: '결제 완료', tone: 'plain' }, REFUNDED: { word: '환불', tone: 'quiet' }, REFUND_FAILED: { word: '환불 실패', tone: 'bad' }, CANCELED: { word: '취소', tone: 'quiet' },
};
const day = (ts?: { toMillis(): number }) => { const ms = ts?.toMillis(); if (!ms) return '때\n모름'; const iso = new Date(ms + 9 * 3_600_000).toISOString(); return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}\n${iso.slice(11, 16)}`; };

/** 취소는 됐는데 돈은 태윤 님이 직접 보내야 하는 예약. 취소 갈래에 묻히지 않게 말을 다르게 한다. */
const owed = (b: PendingBooking) => b.status === 'CANCELED' && b.refundSource === 'manual-pending';
const wordOf = (b: PendingBooking) => (owed(b) ? { word: '직접 송금할 것', tone: 'bad' as ShortTone } : WORD[b.status] ? WORD[b.status] : { word: b.status, tone: 'plain' as ShortTone });

/** 결제 짧게 보기: 기다리는 입금이 먼저. 입금 확인과 환불은 그 예약의 창에서만 누르고, 확인 창은 지금 것이 그대로 뜬다. */
export function ShortPayments({ rows, counts, filter, onFilter, state, onRetry, tests, hideTest, onHideTest, isTest, isFree, card, guide, settings }: {
  rows: PendingBooking[]; counts: Record<string, number>; filter: StatusFilter; onFilter: (filter: StatusFilter) => void; state: LiveState; onRetry: () => void;
  tests: number; hideTest: boolean; onHideTest: () => void; isTest: (b: PendingBooking) => boolean; isFree: (b: PendingBooking) => boolean;
  /** 지금까지의 카드 그대로(입금 확인, 취소, 환불 단추와 잠금 포함). */
  card: (b: PendingBooking) => ReactNode; guide: ReactNode; settings: ReactNode;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const open = rows.find((b) => b.id === openId);
  const count = (key: string) => (state === 'live' ? counts[key] || 0 : null);
  return (
    <div className="cs min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="결제" />
      <main className="cs-main">
        <ShortTabs<StatusFilter> label="결제 갈래" value={filter} onChange={onFilter} tabs={[
          { key: 'AWAITING_VERIFICATION', label: '입금 대기', count: count('AWAITING_VERIFICATION') }, { key: 'CONFIRMED', label: '결제 완료', count: count('CONFIRMED') },
          { key: 'REFUNDED', label: '환불', count: count('REFUNDED') }, { key: 'CANCELED', label: '취소', count: count('CANCELED') }, { key: 'all', label: '모두', count: count('all') },
        ]} />
        {state === 'failed' && <ShortWarn onRetry={onRetry}>{rows.length > 0 ? '새로 못 읽어 예전 목록이에요. 그동안 입금 확인과 환불은 잠가 둬요.' : '입금 목록을 못 읽었어요. 기다리는 입금이 없다는 뜻이 아니에요.'}</ShortWarn>}
        <StaleNote state={state} hasOld={rows.length > 0} />
        <PagedRows key={`${filter}:${hideTest}`} label="결제" items={rows} keyOf={(b) => b.id} empty={state === 'failed' ? '못 읽었어요.' : state === 'checking' ? '서버에 확인하는 중이에요.' : filter === 'AWAITING_VERIFICATION' ? '확인할 입금이 없어요.' : '이 갈래에는 예약이 없어요.'} render={(b) => (
          <ShortRow when={day(b.createdAt)} title={productName(b.productType)} sub={b.customerEmail} value={`₩${b.priceKRW.toLocaleString('ko-KR')}`}
            word={isTest(b) ? '시험' : isFree(b) ? '무료 쿠폰' : wordOf(b).word} tone={isTest(b) ? 'quiet' : wordOf(b).tone} onOpen={() => setOpenId(b.id)} />
        )} />
        <div className="cs-bar border-t border-white/[0.09]">
          <ShortNote title="입금 확인하는 방법" label="확인하는 방법">{guide}</ShortNote>
          <button type="button" className="min-h-[44px] shrink-0 text-[14px] font-semibold text-slate-200" aria-pressed={!hideTest} onClick={onHideTest}>{state === 'live' ? `시험 ${tests}건 ` : '시험 '}{hideTest ? '보기' : '숨기기'}</button>
          <button type="button" className="min-h-[44px] min-w-[44px] shrink-0 text-right text-[14px] font-semibold text-violet-200" aria-haspopup="dialog" onClick={() => setMore(true)}>설정</button>
        </div>
      </main>
      {open && <ReadSheet title={productName(open.productType)} onClose={() => setOpenId(null)}>{open.status === 'AWAITING_VERIFICATION' && <p className="pb-3 text-sm font-semibold text-amber-200">입금 확인을 누르면 예약이 확정되고 손님께 영수증과 플랜 메일이 바로 나가요.</p>}{open.status === 'CONFIRMED' && <div className="space-y-1 pb-3 text-sm font-semibold text-amber-200"><p>PayPal 결제 번호가 있으면: 환불하기를 누르는 즉시 돈이 실제로 돌아가요. PayPal에서 따로 환불하지 마세요.</p><p>결제 번호가 없으면: 기록과 손님 메일만 나가요. 돈은 PayPal에서 직접 돌려주셔야 해요.</p></div>}{owed(open) && <p className="pb-3 text-sm font-semibold text-amber-200">손님께 돈을 아직 안 보냈어요. 직접 송금한 뒤에 눌러 주세요. 누르면 손님께 환불 완료 메일이 나가요.</p>}<div className="-mx-2">{card(open)}</div></ReadSheet>}
      {more && <ReadSheet title="설정" onClose={() => setMore(false)}>{settings}</ReadSheet>}
    </div>
  );
}
