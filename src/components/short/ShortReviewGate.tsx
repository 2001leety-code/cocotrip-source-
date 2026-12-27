import { useMemo, useState } from 'react';
import type { ReportedReview } from '@/pages/AdminReviews';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { KoreanFirst } from '@/components/admin/KoreanReply';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { dayTime, useOpened } from '@/lib/openedRow';
import { ActStep, AllClear, NotSure, PagedRows, ShortFacts, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { productName } from '@/lib/controlGlance';
import type { Did } from '@/lib/didIt';
import { isGoing, useAct } from '@/lib/jobs';
import { useKorean, useReplyKoreanEnabled, type TokenSource } from '@/lib/replyKorean';

type Filter = 'reported' | 'hidden' | 'all';
type Decision = 'keep' | 'hide' | 'delete';
const STATUS: Record<string, { word: string; tone: ShortTone }> = { reported: { word: '신고됨', tone: 'bad' }, hidden: { word: '숨김', tone: 'quiet' }, published: { word: '공개 중', tone: 'good' } };
const stars = (n: number) => '★'.repeat(Math.max(0, Math.min(5, Math.round(n))));
const EMPTY: Record<Filter, string> = { reported: '신고된 후기가 없어요.', hidden: '숨긴 후기가 없어요.', all: '후기가 아직 없어요.' };
const WHY: Record<string, string> = { spam: '광고 같음', offensive: '기분 나쁜 말', inappropriate: '맞지 않는 글', fake: '가짜 같음', other: '그 밖' };
const about = (review: ReportedReview) => (review.targetType === 'plan' ? 'AI 플랜' : review.targetType === 'driver' ? '기사님' : productName(review.targetId));

/** 처리방침의 '번역' 목록에 후기는 아직 없다(문의, 상담, 커뮤니티 글만 있다). 새 처리방침에 적혀 사이트에 올라간 뒤에 true 로 바꾼다. */
const REVIEWS_IN_POLICY: boolean = false;

function Words({ text, token }: { text: string; token: TokenSource | null }) {
  const on = useReplyKoreanEnabled(token) && REVIEWS_IN_POLICY;
  const texts = useMemo(() => [text], [text]);
  const { of, retry } = useKorean(texts, on ? token : null);
  return on ? <KoreanFirst text={text} meaning={of(text)} onRetry={retry} className="cs-say whitespace-pre-wrap break-words" /> : <p className="cs-say whitespace-pre-wrap break-words">{text}</p>;
}

/** 후기 관리 짧게 보기: 신고된 후기는 종이로. 그대로 두기와 숨기기는 언제든 되돌리고, 지우기만 꾹 눌러야 된다. */
export function ShortReviewGate({ reviews, loading, error, filter, onFilter, onReload, onCheck, onDecide, token }: {
  reviews: ReportedReview[]; loading: boolean; error: string | null; filter: Filter; onFilter: (filter: Filter) => void; onReload: () => void; onCheck: () => Promise<boolean>;
  onDecide: (review: ReportedReview, decision: Decision) => Promise<Did>; token: TokenSource | null;
}) {
  const { open: picked, show, done, stamp } = useOpened<ReportedReview>((review) => review.id);
  /** 다시 읽으면 창도 새 상태로 바뀐다. */
  const open = picked && !stamp ? reviews.find((review) => review.id === picked.id) || picked : picked;
  const gone = open !== null && !stamp && !loading && !error && !reviews.some((review) => review.id === open.id);
  const [step, setStep] = useState<Decision | null>(null);
  /** 누른 단추가 스스로 '적는 중'이 된다. 다른 단추가 바뀌면 잘못 누른 줄 안다. */
  const [going, setGoing] = useState<Decision>('keep');
  const press = (review: ReportedReview, decision: Decision) => { setGoing(decision); void run(() => decide(review, decision)); };
  const job = open ? `review:${open.id}:${open.status}` : '';
  const { busy, unsure, error: problem, run, forget } = useAct(job);
  const look = (review: ReportedReview | null) => { if (isGoing(job)) return; setStep(null); forget(); show(review); };
  const decide = async (review: ReportedReview, decision: Decision) => {
    const did = await onDecide(review, decision);
    if (did.ok) done(review, decision === 'keep' ? '공개' : decision === 'hide' ? '숨김' : '지움', decision === 'keep' ? 'done' : 'back');
    return did;
  };
  const wordOf = (review: ReportedReview) => (STATUS[review.status] ? STATUS[review.status] : { word: review.status, tone: 'plain' as ShortTone });
  const why = open ? (open.reports?.length ? open.reports.map((report) => WHY[report.reason] || (report.reason ? report.reason : '안 적음')) : open.reportReason ? [WHY[open.reportReason] || open.reportReason] : open.status === 'reported' ? ['안 적음'] : []) : [];
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="후기 관리" onRefresh={onReload} refreshing={loading} />
      <main className="cs-main">
        <ShortTabs<Filter> label="후기 갈래" value={filter} onChange={onFilter} tabs={[{ key: 'reported', label: '신고됨' }, { key: 'hidden', label: '숨김' }, { key: 'all', label: '모두' }]} />
        {!loading && error && <ShortWarn onRetry={onReload}>후기를 못 읽었어요. 신고가 없다는 뜻이 아니에요.</ShortWarn>}
        <PagedRows key={filter} label="후기" items={reviews} rowHeight={reviews.some((review) => review.status === 'reported') ? 88 : 62} grow={filter === 'reported' ? 118 : 0} keyOf={(review) => review.id}
          empty={loading ? '서버에 확인하는 중이에요.' : error ? '못 읽었어요.' : filter === 'reported' ? <AllClear>{EMPTY.reported}</AllClear> : EMPTY[filter]}
          render={(review) => <ShortRow todo={review.status === 'reported'} when={dayTime(review.createdAt).split('\n')[0]} title={review.text ? review.text : '글 없이 별점만'} sub={`${review.authorName ? review.authorName : '이름 없음'}, ${about(review)}`} value={stars(review.rating)} {...wordOf(review)} onOpen={() => look(review)} />} />
      </main>
      {open && (
        <Sheet key={open.id} title="후기" onClose={() => look(null)}>
          {step === 'delete' && !stamp && !gone ? (
            <ActStep job={job} onCheck={onCheck} hold ask="이 후기를 지울까요?" why={(open.text ? open.text : '글 없이 별점만').slice(0, 80)} warns={['지우면 되돌릴 수 없어요. 안 보이게만 하시려면 숨기기를 써 주세요.']} label="꾹 눌러 지우기" busyText="지우는 중" onBack={() => setStep(null)} onDo={() => decide(open, 'delete')} />
          ) : (
            <>
              <h2 className="cg-sheet-title">{open.authorName ? open.authorName : '이름 없음'}<span className="ml-2 text-[14px] font-semibold text-slate-300">{stamp ? '' : wordOf(open).word}</span></h2>
              <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
                <p className="cs-tag" aria-label={`별 ${open.rating}개`}>{stars(open.rating)} {about(open)}</p>
                {open.text ? <Words text={open.text} token={token} /> : <p className="cs-say">글 없이 별점만 남겼어요.</p>}
                {Boolean(open.photos?.length) && <div className="mt-2 flex flex-wrap gap-2">{open.photos?.map((url) => <img key={url} src={url} alt="후기 사진" className="h-20 w-20 rounded-lg object-cover" />)}</div>}
                <hr />
                <ShortFacts rows={[['신고 이유', why.join(', ')], ['남긴 때', dayTime(open.createdAt).replace('\n', ' ')], ['플랜', open.targetType === 'plan' ? <a key="plan" href={`/my-plans/${open.targetId}`} target="_blank" rel="noopener" className="underline underline-offset-4">열어 보기</a> : '']]} />
                {stamp && <Stamp text={stamp.text} tone={stamp.tone} />}
              </div>
              {unsure && <NotSure job={job} onCheck={onCheck}>됐는지 답을 못 받았어요. 이 후기는 잠가 뒀어요. 목록을 다시 읽어 먼저 봐 주세요.</NotSure>}
              {problem && <div role="alert" className="cs-warns"><p>안 됐어요. {problem}</p></div>}
              {gone && <div role="status" className="cs-warns"><p>다시 읽어 보니 이 갈래에 없어요. 이미 처리됐어요. 모두 갈래에서 지금 상태를 볼 수 있어요.</p></div>}
              {!stamp && !unsure && !gone && (
                <div className="cs-acts">
                  <button type="button" className="cg-button is-minor" disabled={busy} onClick={() => { forget(); setStep('delete'); }}>지우기</button>
                  {open.status !== 'hidden' && (busy && going === 'hide' ? <GoButton className="flex-[1.5]" busy busyText="적는 중" /> : <button type="button" className="cg-button" disabled={busy} onClick={() => press(open, 'hide')}>숨기기</button>)}
                  {open.status !== 'published' && <GoButton className={busy && going === 'hide' ? '' : 'flex-[1.5]'} disabled={busy} busy={busy && going === 'keep'} busyText="적는 중" onClick={() => press(open, 'keep')}>{open.status === 'hidden' ? '다시 보이기' : '그대로 두기'}</GoButton>}
                </div>
              )}
              <button type="button" className="cg-button mt-3 w-full" disabled={busy} onClick={() => look(null)}>닫기</button>
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}
