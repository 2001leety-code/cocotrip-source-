import { useState } from 'react';
import type { CSTicket, CSTicketStatus, DriverRating, ReviewEntry, TargetRating } from '@/components/admin/ReviewManagement';
import { ReadSheet } from '@/components/glance/Sheet';
import { StaleNote } from '@/components/admin/StaleNote';
import { PagedRows, ShortFacts, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { productName } from '@/lib/controlGlance';
import type { LiveState } from '@/lib/watchFresh';

type Tab = CSTicketStatus | 'review' | 'rating';
const URGENT: Record<CSTicket['priority'], { word: string; tone: ShortTone }> = {
  critical: { word: '매우 급함', tone: 'bad' }, high: { word: '급함', tone: 'warn' }, medium: { word: '보통', tone: 'plain' }, low: { word: '낮음', tone: 'quiet' },
};
const day = (ms?: number) => { if (!ms) return ''; const iso = new Date(ms + 9 * 3_600_000).toISOString(); return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`; };
const stars = (n: number) => `★ ${n}`;
const BADGE = { gold: '금', silver: '은', none: '' };

const DRIVER = 'driver';
/** 후기를 받은 쪽. 기사님 후기를 상품 후기처럼 보이지 않는다. */
const about = (item: ReviewEntry) => (item.targetType === DRIVER ? `기사님 ${item.driverName ? item.driverName : '이름 없음'}` : productName(item.targetId));

interface Rated { key: string; name: string; kind: string; count: number; average: number; badge: string }

/** 리뷰와 문의 짧게 보기: 끝나지 않은 문의가 먼저, 후기와 평점은 옆 갈래. */
export function ShortReviews({ tickets, csLive, onReload, onNew, onAdvance, reviews, reviewsLive, reviewsError, average, drivers, targets }: {
  tickets: CSTicket[]; csLive: LiveState; onReload: () => void; onNew: () => void; onAdvance: (ticket: CSTicket) => Promise<void>;
  reviews: ReviewEntry[]; reviewsLive: LiveState; reviewsError: string | null; average: string; drivers: DriverRating[]; targets: TargetRating[];
}) {
  const [tab, setTab] = useState<Tab>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const inTab = tickets.filter((ticket) => ticket.status === tab);
  const open = tickets.find((ticket) => ticket.id === openId);
  const count = (status: CSTicketStatus) => (csLive === 'live' ? tickets.filter((ticket) => ticket.status === status).length : null);
  const isTicket = tab !== 'review' && tab !== 'rating';
  const waiting = (live: LiveState) => (live === 'failed' ? '못 읽었어요.' : '서버에 확인하는 중이에요.');
  const rated: Rated[] = [
    ...drivers.map((d) => ({ key: `d${d.driverChatId}`, name: d.driverName, kind: '기사님', count: d.totalReviews, average: d.averageRating, badge: BADGE[d.badge] })),
    // 기사님께 바로 쓴 후기는 위의 기사님 평점에 들어 있다. 여기서 상품으로 한 번 더 세지 않는다.
    ...targets.filter((t) => t.targetType !== DRIVER || !reviews.some((r) => r.targetId === t.targetId && r.driverChatId)).map((t) => ({ key: `t${t.targetId}`, name: t.targetId === 'unknown' ? '기록 없음' : t.targetType === DRIVER ? t.targetId : productName(t.targetId), kind: t.targetType === DRIVER ? '기사님' : '상품', count: t.totalReviews, average: t.averageRating, badge: BADGE[t.badge] })),
  ];
  return (
    <>
      <ShortTabs label="리뷰와 문의 갈래" value={tab} onChange={setTab} tabs={[
        { key: 'open', label: '새 문의', count: count('open') }, { key: 'in_progress', label: '하는 중', count: count('in_progress') }, { key: 'resolved', label: '끝난 문의', count: count('resolved') },
        { key: 'review', label: '후기', count: reviewsLive === 'live' ? reviews.length : null }, { key: 'rating', label: '평점', count: reviewsLive === 'live' ? average : null },
      ]} />
      {csLive === 'failed' && isTicket && <ShortWarn onRetry={onReload}>{tickets.length > 0 ? '문의를 새로 못 읽었어요. 예전에 받은 것이에요.' : '문의를 못 읽었어요. 없다는 뜻이 아니에요.'}</ShortWarn>}
      {(reviewsLive === 'failed' || reviewsError) && !isTicket && <ShortWarn>후기를 못 읽었어요. 없다는 뜻이 아니에요. {reviewsError}</ShortWarn>}
      <StaleNote state={isTicket ? csLive : reviewsLive} hasOld={(isTicket ? tickets : reviews).length > 0} />
      {isTicket && (
        <PagedRows label="예약 손님 문의" items={inTab} keyOf={(ticket) => ticket.id} empty={csLive !== 'live' ? waiting(csLive) : tab === 'open' ? '새 문의가 없어요.' : tab === 'in_progress' ? '하는 중인 문의가 없어요.' : '끝난 문의가 없어요.'} render={(ticket) => (
          <ShortRow when={day(ticket.createdAt)} title={ticket.issue} sub={`${ticket.customer ? `${ticket.customer} · ` : ''}${ticket.bookingId}`} word={URGENT[ticket.priority].word} tone={URGENT[ticket.priority].tone} onOpen={() => setOpenId(ticket.id)} />
        )} />
      )}
      {tab === 'review' && (
        <PagedRows label="최근 후기" items={reviews} keyOf={(item) => item.id} empty={reviewsLive === 'live' ? '아직 후기가 없어요.' : waiting(reviewsLive)} render={(item) => (
          <ShortRow when={day(item.createdAt)} title={item.text ? item.text : '글 없이 별점만'} sub={`${item.authorName ? item.authorName : '이름 없음'} · ${about(item)}`} value={stars(Number(item.rating || 0))} onOpen={() => setReview(item)} />
        )} />
      )}
      {tab === 'rating' && (
        <PagedRows label="평점" items={rated} keyOf={(item) => item.key} rowHeight={54} empty={reviewsLive === 'live' ? '아직 후기가 없어요.' : waiting(reviewsLive)} render={(item) => (
          <div className="cs-share"><span><strong>{item.kind} · {item.name}</strong><span className="shrink-0 tabular-nums">{item.badge ? `${item.badge} · ` : ''}{item.count}개 · {stars(item.average)}</span></span><i style={{ width: `${(item.average / 5) * 100}%` }} /></div>
        )} />
      )}
      <div className="cs-bar border-t border-white/[0.09]">
        <span className="text-[13px] text-slate-400">{tab === 'review' ? '최근 50개까지 보여요' : tab === 'rating' ? '기사님은 모두, 상품은 위에서 10개' : tab === 'resolved' ? '최근 50건까지 보여요' : ''}</span>
        <button type="button" className="min-h-[44px] shrink-0 text-[15px] font-semibold text-violet-200" onClick={onNew}>문의 적어 넣기</button>
      </div>
      {open && (
        <ReadSheet title={open.issue} onClose={() => setOpenId(null)}>
          <ShortFacts rows={[['급한 정도', URGENT[open.priority].word], ['손님', open.customer], ['예약번호', open.bookingId], ['적은 때', open.createdAt ? new Date(open.createdAt).toLocaleString('ko-KR') : ''], ['끝낸 때', open.resolvedAt ? new Date(open.resolvedAt).toLocaleString('ko-KR') : ''], ['메모', open.notes],
            ['플랜', open.planId ? <a href={`/my-plans/${open.planId}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center text-violet-200 underline">{open.planId}</a> : '']]} />
          {open.status !== 'resolved' && (
            <button type="button" className="cg-button is-filled mt-3 w-full" disabled={busy || csLive !== 'live'} onClick={() => { setBusy(true); void onAdvance(open).finally(() => { setBusy(false); setOpenId(null); }); }}>
              {open.status === 'open' ? '처리 시작' : '해결 완료'}
            </button>
          )}
        </ReadSheet>
      )}
      {review && (
        <ReadSheet title={`${review.authorName ? review.authorName : '이름 없음'} · ${stars(Number(review.rating || 0))}`} onClose={() => setReview(null)}>
          {review.text && <p className="cs-read whitespace-pre-wrap pb-3">{review.text}</p>}
          <ShortFacts rows={[review.targetType === DRIVER ? ['받은 분', about(review)] : ['상품', productName(review.targetId)], ['기사님', review.targetType === DRIVER ? '' : review.driverName], ['언어', review.language], ['쓴 날', review.createdAt ? new Date(review.createdAt).toLocaleDateString('ko-KR') : ''], ['예약번호', review.bookingId]]} />
        </ReadSheet>
      )}
    </>
  );
}
